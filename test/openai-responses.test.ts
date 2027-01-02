// Requests to OpenAI's own API use Responses, where every model takes tools.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openAiStream, responsesStream } from "./helpers/llm-stream.ts";

const home = mkdtempSync(join(tmpdir(), "codeotter-responses-"));
Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", PB_URL: "" });
const { judge } = await import("../core/engines.ts");
const { REVIEW_DEFAULTS } = await import("../core/context.ts");
const { askModel, metered, newUsage } = await import("../core/models.ts");
const { openCommit } = await import("../core/repo-files.ts");
type PullRequest = import("../core/context.ts").PullRequest;
type LlmConfig = import("../core/models.ts").LlmConfig;
type Body = Record<string, unknown> & { input?: Record<string, unknown>[]; tools?: { name: string }[] };

const openai: LlmConfig = { provider: "openai", api: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-6.2-astra", apiKey: "sk-test", source: "settings" };
const pr = { number: 7, title: "Change add", body: "why", author: { login: "dev" }, baseRefName: "main", headRefName: "f", changedFiles: 1, additions: 1, deletions: 1, files: [{ path: "src/math.ts", additions: 1, deletions: 1 }] } as unknown as PullRequest;
const diff = "diff --git a/src/math.ts b/src/math.ts\n--- a/src/math.ts\n+++ b/src/math.ts\n@@ -1 +1 @@\n-export const add = (a, b) => a + b;\n+export const add = (a, b) => a - b;\n";
const review = { summary: "Subtracts instead of adding.", verdict: "request_changes", findings: [{ severity: "high", file: "src/math.ts", line: 1, title: "Wrong operator", detail: "add() subtracts" }], walkthrough: [{ file: "src/math.ts", change: "Operator" }] };

let sent: { url: string; body: Body }[] = [];
const realFetch = globalThis.fetch;
const serve = (...replies: (() => Response)[]) => {
  sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url instanceof Request ? url.url : url), body: JSON.parse(String(init?.body)) as Body });
    return replies[Math.min(sent.length, replies.length) - 1]();
  };
};
test.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true, maxRetries: 3 }); });

test("a review and its self-check read the repository with tools on OpenAI's Responses API", async () => {
  const repo = join(home, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "math.ts"), "export const add = (a, b) => a - b;\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=T", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "one");
  const files = await openCommit(repo, git("rev-parse", "HEAD"), { pathInclude: [], pathExclude: [] });
  serve(
    () => responsesStream("", [{ name: "read", arguments: { path: "src/math.ts" } }], "secret-thought"),
    () => responsesStream("", [{ name: "submit_review", arguments: review }]),
    () => responsesStream("", [{ name: "submit_check", arguments: { scores: [{ index: 0, score: 9, why: "The operator is minus." }] } }]),
  );
  const usage = newUsage();
  const j = await metered(usage, () => judge(pr, diff, openai, { ...REVIEW_DEFAULTS, reflectMin: 5 }, null, false, null, [], [], null, null, [], [], [], null, { files }));
  assert.deepEqual(j.findings.map((f) => [f.title, f.confidence]), [["Wrong operator", 0.9]]);
  assert.deepEqual([...new Set(sent.map((s) => s.url))], ["https://api.openai.com/v1/responses"]);
  assert.deepEqual(sent.map((s) => s.body.tools?.map((t) => t.name).at(-1)), ["submit_review", "submit_review", "submit_check"]);
  for (const { body } of sent) {
    assert.equal(body.store, false, "OpenAI does not keep the code");
    assert.deepEqual(body.include, ["reasoning.encrypted_content"]);
    assert.ok(!("temperature" in body) && !("max_output_tokens" in body));
  }
  const second = sent[1].body.input || [];
  assert.equal(second.find((x) => x.type === "reasoning")?.encrypted_content, "secret-thought", "the model gets its reasoning back with the tool result");
  assert.match(JSON.stringify(second.find((x) => x.type === "function_call_output")), /a - b/);
  assert.deepEqual(usage, { calls: 3, input: 30, output: 15, cost: null });
});

test("only OpenAI's own hosts get the Responses API", async () => {
  const pathFor = async (c: Partial<LlmConfig>) => {
    serve(() => (sent[0].url.endsWith("/responses") ? responsesStream("OK") : openAiStream(["OK"])));
    assert.equal(await askModel("Say OK", { ...openai, ...c }), "OK");
    return new URL(sent[0].url).pathname;
  };
  assert.equal(await pathFor({}), "/v1/responses");
  assert.equal(await pathFor({ baseUrl: "https://eu.api.openai.com/v1/" }), "/v1/responses");
  assert.equal(await pathFor({ provider: "custom" }), "/v1/responses");
  assert.equal(await pathFor({ baseUrl: "https://gateway.example.test/v1" }), "/v1/chat/completions");
  assert.equal(await pathFor({ provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-6.2-sol" }), "/api/v1/chat/completions");
  assert.equal(await pathFor({ baseUrl: "https://api.openai.com.example.test/v1" }), "/v1/chat/completions");
  await pathFor({ model: "gpt-4.1" });
  assert.equal(sent[0].body.temperature, 0.2);
});

test("an OpenAI refusal shows OpenAI's message", async () => {
  serve(() => Response.json({ error: { message: "Missing scopes: api.responses.write" } }, { status: 401 }));
  await assert.rejects(askModel("Say OK", openai), /refused the API key \(401\): Missing scopes: api\.responses\.write/);
});
