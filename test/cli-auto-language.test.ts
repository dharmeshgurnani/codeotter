// codeotter review --lang auto: the latest commit message of the reviewed range picks the review language.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openAiStream } from "./helpers/llm-stream.ts";

type Json = Record<string, unknown>;
const HINDI = "छूट की गणना ठीक की\n\nयह बदलाव छूट को सौ से भाग देता है।";

test("--lang auto reviews in the language of the latest commit message", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-cli-auto-"));
  const repo = mkdtempSync(join(tmpdir(), "codeotter-cli-auto-repo-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", SARVAM_API_KEY: "sk-sarvam" });
  for (const k of ["PB_URL", "TYPESAFE_API_KEY", "LLM_BASE_URL", "LLM_MODEL", "LLM_API_KEY", "LLM_PROVIDER", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "MINIMAX_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY", "DEEPSEEK_API_KEY"]) delete process.env[k];
  const cwd = process.cwd();
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  writeFileSync(join(repo, "cart.js"), "export const total = (items) => items.length;\n");
  git("add", ".");
  git("commit", "-q", "-m", "Add the cart");
  writeFileSync(join(repo, "cart.js"), "export const total = (items) => items.length + 1;\n");
  git("commit", "-q", "-am", HINDI);
  process.chdir(repo);

  const sent: { url: string; body: Json }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const body = typeof init.body === "string" && init.body ? (JSON.parse(init.body) as Json) : {};
    sent.push({ url, body });
    if (url === "https://api.sarvam.ai/text-lid") return Response.json({ request_id: "r", language_code: /[\u0900-\u097F]/.test(String(body.input)) ? "hi-IN" : "en-IN", script_code: "Deva" });
    if (url === "https://api.sarvam.ai/translate") return Response.json({ translated_text: String(body.input).replace(/^/gm, "[hi] ") });
    if (url === "https://api.sarvam.ai/v2/systemone") {
      const questions = body.questions as Record<string, { type: string }>;
      return Response.json({ model: body.model, answers: Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, q.type === "score" ? { type: "score", score: 3, confidence: 0.9 } : { type: "noul", noul: 0.9 }])) });
    }
    if (url === "https://api.sarvam.ai/v2/chat/completions") {
      const tools = Array.isArray(body.tools) && body.tools.length;
      return tools ? openAiStream([], [{ name: "submit_review", arguments: { summary: "Counts one item too many.", verdict: "request_changes", findings: [], walkthrough: [{ file: "cart.js", change: "Adds one to the count." }], checks: {} } }]) : openAiStream(["OK"]);
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  ctx.after(() => { globalThis.fetch = realFetch; process.chdir(cwd); delete process.env.SARVAM_API_KEY; rmSync(home, { recursive: true, force: true }); rmSync(repo, { recursive: true, force: true }); });

  const { latestCommitMessage, runReview } = await import("../tui/codeotter.ts");
  assert.equal(latestCommitMessage(), HINDI);
  assert.equal(latestCommitMessage({ base: "HEAD~1" }), HINDI);
  assert.equal(latestCommitMessage({ base: "HEAD" }), "");
  assert.equal(latestCommitMessage({ base: "--output=x" }), "");
  ctx.diagnostic("the subject and body of the newest commit in the range, nothing for an empty range or an option-shaped base");

  const diff = git("diff", "HEAD~1");
  const files = [{ path: "cart.js", additions: 1, deletions: 1 }];
  const hindi = await runReview(diff, { files, guide: null, lang: "auto", detectFrom: { body: latestCommitMessage() } });
  const lid = sent.filter((s) => s.url.endsWith("/text-lid"));
  assert.deepEqual(lid.map((s) => s.body), [{ input: HINDI.replace(/\s+/g, " ") }]);
  assert.deepEqual(hindi.detection, { language: "hi-IN", detected: "hi-IN", script: "Deva", reason: "detected" });
  assert.equal(hindi.summary, "[hi] Counts one item too many.");
  ctx.diagnostic("a Hindi commit message: the review is translated to Hindi");
  const { prCommentBody } = await import("../tui/codeotter.ts");
  const posted = await prCommentBody(hindi);
  assert.match(posted, /### 🦦 CodeOtter — \[hi\] AI Review & Scorecard/);
  assert.match(posted, /\| \[hi\] Metric \| \[hi\] Score \| \[hi\] Assessment \|/);
  assert.match(posted, /#### 📝 \[hi\] Summary/);
  ctx.diagnostic("the scorecard the CLI posts carries the translated headings, not only the summary");

  sent.length = 0;
  const english = await runReview(diff, { files, guide: null, lang: "auto", detectFrom: { body: "" } });
  assert.deepEqual(english.detection, { language: "en-IN", detected: null, script: null, reason: "empty" });
  assert.equal(english.summary, "Counts one item too many.");
  assert.ok(!sent.some((s) => s.url.endsWith("/text-lid") || s.url.endsWith("/translate")));
  ctx.diagnostic("no commit message (--diff): English, and Sarvam is not asked");

  delete process.env.SARVAM_API_KEY;
  await assert.rejects(runReview(diff, { files, guide: null, provider: "sarvam", key: "sk-flag", lang: "auto" }), /Auto review language needs a Sarvam API key: set SARVAM_API_KEY/);
  ctx.diagnostic("auto without a Sarvam key is refused before any model call");
});
