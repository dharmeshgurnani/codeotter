// The CLI on SARVAM_API_KEY alone: sarvam-105b, Sarvam Prism, --lang and a refused key.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

type Json = Record<string, unknown>;

test("sarvam cli: one key picks sarvam-105b and Sarvam Prism", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-sarvam-cli-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", SARVAM_API_KEY: "sk-judge" });
  for (const k of ["PB_URL", "TYPESAFE_API_KEY", "LLM_BASE_URL", "LLM_MODEL", "LLM_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "MINIMAX_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY", "DEEPSEEK_API_KEY"]) delete process.env[k];
  const sent: { url: string; auth: string; body: Json }[] = [];
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init.body === "string" && init.body ? (JSON.parse(init.body) as Json) : {};
    sent.push({ url, auth: new Headers(init.headers).get("authorization") || "", body });
    if (url === "https://api.sarvam.ai/v2/chat/completions") return new Response(JSON.stringify({ error: { message: "Invalid or missing authentication credentials", code: "invalid_api_key_error" } }), { status: 403, headers: { "content-type": "application/json" } });
    if (url === "https://api.sarvam.ai/v2/systemone") {
      const questions = body.questions as Record<string, { type: string }>;
      return ok({ model: body.model, answers: Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, q.type === "score" ? { type: "score", score: 3, confidence: 0.9 } : { type: "noul", noul: 0.9 }])) });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  ctx.after(() => { globalThis.fetch = realFetch; delete process.env.SARVAM_API_KEY; rmSync(home, { recursive: true, force: true }); });

  const { runReview } = await import("../tui/codeotter.ts");
  const diff = "diff --git a/cart.js b/cart.js\n--- a/cart.js\n+++ b/cart.js\n@@ -1,2 +1,2 @@\n export function total(items) {\n-  return items.length;\n+  return items.length + 1;\n";
  const files = [{ path: "cart.js", additions: 1, deletions: 1 }];

  await assert.rejects(runReview(diff, { files, guide: null }), /Sarvam Token Factory refused the API key \(403\): Invalid or missing authentication credentials$/);
  const chat = sent.find((s) => s.url.endsWith("/chat/completions"));
  assert.ok(chat, "with no flags and no saved model, SARVAM_API_KEY picks Sarvam");
  assert.equal(chat.body.model, "sarvam-105b");
  assert.equal(chat.auth, "Bearer sk-judge");
  const prism = sent.find((s) => s.url.endsWith("/systemone"));
  assert.ok(prism, "Sarvam Prism scores the review");
  assert.equal(prism.body.model, "sarvam-prism");
  assert.equal(prism.auth, "Bearer sk-judge");
  ctx.diagnostic("no flags: sarvam-105b writes, Sarvam Prism scores, and a refused key names the provider");

  await assert.rejects(runReview(diff, { files, guide: null, provider: "sarvam", lang: "hindi" }), /Unknown review language hindi: use one of auto, en-IN, hi-IN/);
  delete process.env.SARVAM_API_KEY;
  await assert.rejects(runReview(diff, { files, guide: null, provider: "sarvam", key: "sk-flag", lang: "hi-IN" }), /Reviews in Hindi need a Sarvam API key: set SARVAM_API_KEY/);
  ctx.diagnostic("--lang refuses an unknown code and a missing Sarvam key before any model call");
});

test("prompt cites repository rules only when the repository has them", async () => {
  const { prompt } = await import("../core/engines.ts");
  const pr = { url: "", number: 0, title: "t", body: "", author: { login: "dev" }, baseRefName: "", headRefName: "", changedFiles: 1, additions: 1, deletions: 0, files: [] };
  const c = { provider: "sarvam", baseUrl: "", model: "sarvam-105b", apiKey: "k", source: "env" as const };
  const bare = prompt(pr, "diff", c);
  assert.doesNotMatch(bare, /AGENTS\.md \/ CLAUDE\.md|cite AGENTS\.md rule|linked issues/);
  assert.match(bare, /never cite AGENTS\.md, CLAUDE\.md or repository rules/);
  const ruled = prompt(pr, "diff", c, undefined, { file: "AGENTS.md", text: "Use for...of." });
  assert.match(ruled, /review guidelines \(AGENTS\.md\)/);
  assert.match(ruled, /cite AGENTS\.md rule/);
  assert.doesNotMatch(ruled, /never cite/);
});
