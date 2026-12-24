// The whole language-model prompt fits the model's context size.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("language-model prompt is sized to contextChars", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-prompt-budget-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  ctx.after(() => rmSync(home, { recursive: true, force: true }));

  const { prompt } = await import("../core/engines.ts");
  const { REVIEW_DEFAULTS } = await import("../core/context.ts");
  type IncrementalContext = import("../core/engines.ts").IncrementalContext;

  const files = Array.from({ length: 30 }, (_, i) => `src/f${i}.ts`);
  const diff = files.map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1,1 +1,40 @@\n ctx\n${Array.from({ length: 40 }, (_, j) => `+export const v${j} = "${"x".repeat(40)}";`).join("\n")}\n`).join("");
  const pr = { url: "https://github.com/acme/api/pull/5", number: 5, title: "Second push", body: "d".repeat(5000), author: { login: "dev" }, baseRefName: "main", headRefName: "feat", changedFiles: files.length, additions: 1200, deletions: 0, files: files.map((path) => ({ path, additions: 40, deletions: 0 })) };
  const guide = { file: "AGENTS.md", text: `GUIDE-START ${"g".repeat(20000)}` };
  const history = { prCommits: [], baseCommits: [], formatted: "h".repeat(4000) };
  const issues = [1, 2, 3].map((number) => ({ number, repo: "acme/api", title: `Issue ${number}`, url: `https://github.com/acme/api/issues/${number}`, state: "OPEN", labels: [], body: "i".repeat(1200) }));
  const learnings = Array.from({ length: 40 }, (_, i) => `Learning ${i}: ${"l".repeat(120)}`);
  const incremental: IncrementalContext = { prevSha: "aaaaaaa", headSha: "bbbbbbb", newCommits: [], prevFindings: [], deltaDiff: "", summaryText: "", promptBlock: `Incremental Review Delta\n${"p".repeat(24000)}` };
  const r = { ...REVIEW_DEFAULTS, pathInstructions: [{ path: "src/**", instructions: "s".repeat(5000) }] };
  const accepted = Array.from({ length: 10 }, (_, i) => `[src/f${i}.ts] ${"a".repeat(250)}`);
  const build = (contextChars: number | undefined, withFiles: boolean) => prompt(pr, diff, { provider: "qwen", api: "openai", baseUrl: "", model: "qwen", apiKey: "", contextChars, source: "settings" }, r, guide, false, history, issues, learnings, incremental, null, accepted, [], [], null, withFiles);

  const small = build(40000, false);
  assert.ok(small.length <= 40000, `prompt ${small.length} chars for a 40000-char model`);
  assert.match(small, /GUIDE-START/);
  assert.match(small, /Incremental Review Delta/);
  const shownDiff = small.slice(small.lastIndexOf("\nDiff"));
  assert.ok(shownDiff.length >= 10000, `the diff keeps most of the room, got ${shownDiff.length}`);
  ctx.diagnostic(`guide, delta, history, issues and learnings share the budget: ${small.length} chars, diff ${shownDiff.length}`);

  const agentPrompt = build(40000, true);
  assert.ok(agentPrompt.length <= 28000, `prompt ${agentPrompt.length} chars leaves room for file tools`);
  ctx.diagnostic("with file tools the prompt stays within 70% of the context");

  const hosted = build(undefined, false);
  assert.ok(hosted.includes(guide.text) && hosted.includes(incremental.promptBlock), "no context size: blocks are not cut");
  ctx.diagnostic("hosted models without a context size are unchanged");
});
