// A local model endpoint, Sarvam's translation and language identification APIs and Gitea server for verification runs: node stub.ts <port> <request log>.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { openAiStream } from "../../../test/helpers/llm-stream.ts";
import { ACCESS_TOKEN, CHANGE, DIFF, FINDING, PR, SARVAM_KEY, SUMMARY } from "./fixture.ts";

const [port, log] = [Number(process.argv[2]), process.argv[3]];
const origin = `http://127.0.0.1:${port}`;
const base = "export function total(prices: number[], discount: number): number {\n  const sum = prices.reduce((a, b) => a + b, 0);\n  return sum;\n}\n";
const head = base.replace("return sum;", "return sum - sum * discount / 10;");
const user = (login: string) => ({ id: [...login].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) % 1e6, login, username: login, full_name: login, email: `${login}@example.test`, avatar_url: "", active: true });
const at = "2026-01-05T10:00:00Z";
const pull = { number: PR.number, title: PR.title, body: "Applies the discount to the order total.", state: "open", user: user("mira"), created_at: at, updated_at: at, additions: 1, deletions: 1, changed_files: 1, base: { ref: "main" }, head: { ref: "discount", sha: PR.sha, repo: { full_name: PR.repo } }, labels: [] };
const files: Record<string, string> = { "AGENTS.md": "Percentages are whole numbers from 0 to 100.\n", [PR.file]: head };
const comments: Record<string, unknown>[] = [];
let nextId = 100;
let signInAs = "olive";

let outOfCredits = false;

type Reply = { status?: number; body?: unknown; text?: string; type?: string; location?: string };
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (u: URL, rows: unknown[]): Reply => ({ body: Number(u.searchParams.get("page") || 1) > 1 ? [] : rows });

async function model(body: Record<string, unknown>): Promise<Reply> {
  const asked = JSON.stringify(body.messages);
  const calls = Array.isArray(body.tools) && body.tools.length
    ? [{ name: "submit_review", arguments: { summary: SUMMARY, verdict: "request_changes", scores: { quality: 55, correctness_risk: 80, test_coverage: 10, readability: 85, pr_hygiene: 70, blast_radius: 35 }, findings: [{ severity: "major", file: PR.file, line: 3, ...FINDING }], walkthrough: [{ file: PR.file, change: CHANGE }], checks: {} } }]
    : [];
  const text = asked.includes("checking another reviewer's findings") ? JSON.stringify({ scores: [{ index: 0, score: 9, why: "The divisor is wrong." }] }) : "OK";
  return { text: await openAiStream(calls.length ? [] : [text], calls).text(), type: "text/event-stream" };
}
function systemOne(body: Record<string, unknown>): Reply {
  const questions = isRecord(body.questions) ? body.questions : {};
  return { body: { answers: Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, isRecord(q) && q.type === "score" ? { score: 3, confidence: 0.9 } : { noul: k === "gate_tests" ? 0.1 : 0.9, confidence: 0.9 }])) } };
}
function sarvam(body: Record<string, unknown>, key: string): Reply {
  const refuse = (status: number, code: string, message: string): Reply => ({ status, body: { error: { message, code } } });
  if (key !== SARVAM_KEY) return refuse(403, "invalid_api_key_error", "Invalid API key");
  if (outOfCredits) return refuse(402, "insufficient_quota_error", "No credits available.");
  if (!("target_language_code" in body)) return { body: { request_id: "stub", ...(/[\u0900-\u097F]/.test(String(body.input)) ? { language_code: "hi-IN", script_code: "Deva" } : { language_code: "en-IN", script_code: "Latn" }) } };
  return { body: { request_id: "stub", source_language_code: "en-IN", translated_text: String(body.input).replace(/^/gm, `[${body.target_language_code}] `) } };
}
function gitea(method: string, path: string, u: URL, body: Record<string, unknown>, auth: string): Reply {
  const signedIn = /^Bearer oauth-([\w-]+)$/i.exec(auth);
  if (path === "user" && signedIn) return { body: user(signedIn[1]) };
  if (auth !== `token ${ACCESS_TOKEN}`) return { status: 401, body: { message: "token required" } };
  if (path === "user") return { body: user("codeotter-bot") };
  if (path === "user/repos") return list(u, [{ full_name: PR.repo }, { full_name: "acme/docs" }]);
  const [, repo, rest] = /^repos\/([^/]+\/[^/]+)\/?(.*)$/.exec(path) || [];
  if (!repo) return { status: 404, body: { message: "Not found" } };
  const shop = repo === PR.repo;
  if (method !== "GET") {
    const made = { id: nextId++, user: user("codeotter-bot"), created_at: at, html_url: `${origin}/${repo}/pulls/${PR.number}`, ...body };
    if (/^issues\/\d+\/comments$/.test(rest)) comments.push(made);
    return { status: method === "POST" ? 201 : 200, body: made };
  }
  if (!rest) return { body: { full_name: repo, default_branch: "main" } };
  if (rest === "pulls") return list(u, shop && u.searchParams.get("state") === "open" ? [pull] : []);
  if (rest === "hooks" || /^issues\/comments/.test(rest)) return { body: [] };
  if (rest === "commits") return list(u, [{ sha: "b".repeat(40), commit: { message: "Add totals", author: { name: "mira", date: at } } }]);
  if (shop && rest === `pulls/${PR.number}`) return { body: pull };
  if (shop && rest === `pulls/${PR.number}.diff`) return { text: DIFF, type: "text/plain" };
  if (shop && rest === `pulls/${PR.number}/files`) return list(u, [{ filename: PR.file, additions: 1, deletions: 1 }]);
  if (shop && rest === `pulls/${PR.number}/commits`) return list(u, [{ sha: PR.sha, commit: { message: PR.title, author: { name: "mira", date: at } } }]);
  if (shop && rest === `issues/${PR.number}/comments`) return { body: comments };
  if (shop && rest === `pulls/${PR.number}/reviews`) return list(u, []);
  const file = shop && rest.startsWith("contents/") ? files[decodeURIComponent(rest.slice(9))] : undefined;
  return file === undefined ? { status: 404, body: { message: "Not found" } } : { body: { encoding: "base64", content: Buffer.from(file).toString("base64") } };
}
async function answer(method: string, u: URL, raw: string, auth: string, sarvamKey: string): Promise<Reply> {
  let body: unknown = {};
  try { body = JSON.parse(raw || "{}"); } catch { body = Object.fromEntries(new URLSearchParams(raw)); }
  const input = isRecord(body) ? body : {};
  if (u.pathname === "/v1/models") return { body: { data: [{ id: "stub-model" }] } };
  if (u.pathname === "/v1/chat/completions") return model(input);
  if (u.pathname === "/v1/systemone") return systemOne(input);
  if (u.pathname === "/stub/out-of-credits") { outOfCredits = input.on === true; return { body: { outOfCredits } }; }
  if (u.pathname === "/sarvam/translate" || u.pathname === "/sarvam/text-lid") return sarvam(input, sarvamKey);
  if (u.pathname === "/stub/pr-body") { pull.body = String(input.body); return { body: { body: pull.body } }; }
  if (u.pathname === "/stub/sign-in-as") { signInAs = String(input.login); return { body: { login: signInAs } }; }
  if (u.pathname === "/login/oauth/authorize") {
    const back = new URL(String(u.searchParams.get("redirect_uri")));
    back.searchParams.set("state", String(u.searchParams.get("state")));
    back.searchParams.set("code", `code-${signInAs}`);
    return { status: 302, location: back.href };
  }
  if (u.pathname === "/login/oauth/access_token") return { body: { access_token: String(input.code).replace(/^code-/, "oauth-"), token_type: "bearer", expires_in: 3600 } };
  if (u.pathname.startsWith("/api/v1/")) return gitea(method, u.pathname.slice(8), u, input, auth);
  return { status: 404, body: { message: "Not found" } };
}
const read = async (req: IncomingMessage) => { let raw = ""; for await (const part of req) raw += String(part); return raw; };

createServer((req, res) => {
  void (async () => {
    const u = new URL(req.url || "/", origin);
    const raw = await read(req);
    const reply = await answer(req.method || "GET", u, raw, req.headers.authorization || "", String(req.headers["api-subscription-key"] || ""));
    const status = reply.status || 200;
    appendFileSync(log, `${JSON.stringify({ method: req.method, path: u.pathname + (u.pathname.startsWith("/login/") ? "" : u.search), status, ...(req.method === "GET" || u.pathname.startsWith("/login/") ? {} : { body: raw }) })}\n`);
    res.writeHead(status, { "content-type": reply.type || "application/json", ...(reply.location ? { location: reply.location } : {}) });
    res.end(reply.text ?? JSON.stringify(reply.body ?? null));
  })().catch((e: unknown) => { console.error(e); res.writeHead(500).end(); });
}).listen(port, "127.0.0.1", () => console.log(`Stub on ${origin}`));
