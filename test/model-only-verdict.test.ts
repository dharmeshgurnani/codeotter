// Verdict, summary and severity come from a model or are absent.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("no rule-based verdict, summary or severity", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-verdict-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0" });
  for (const k of ["PB_URL", "TYPESAFE_API_KEY", "LLM_BASE_URL", "LLM_MODEL", "LLM_API_KEY", "LLM_PROVIDER"]) delete process.env[k];
  const realFetch = globalThis.fetch;
  const s1Requests: { state: Record<string, unknown>; questions: Record<string, { type: string; criteria?: string[] }> }[] = [];
  const comments = [
    "This is a bug: the null check is wrong and will crash.",
    "Rename this variable to something clearer.",
    "Maybe add a comment here about what this does.",
  ];
  const s1Answer = (state: Record<string, unknown>, questions: Record<string, { type: string }>) => {
    if (!("review_comment" in state)) return Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, q.type === "score" ? { score: 2 } : { noul: 0.4 }]));
    const i = comments.indexOf(String(state.review_comment));
    return {
      finding_valid: { noul: i === 2 ? 0.2 : 0.9 },
      severity: { score: i === 0 ? 0 : 3 },
      ...(questions.learned_rule ? { learned_rule: { noul: i === 1 ? 0.8 : 0.1 } } : {}),
    };
  };
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    let json: unknown;
    if (url === "http://127.0.0.1:5998/v1/review") json = { comments: (body.hunks as unknown[]).map((_, index) => ({ index, comment: comments[index] })) };
    else if (url === "https://api.typesafe.ai/v1/systemone") {
      const req = body as (typeof s1Requests)[number];
      s1Requests.push(req);
      json = { answers: s1Answer(req.state, req.questions) };
    } else throw new Error(`unexpected fetch ${url}`);
    return new Response(JSON.stringify(json), { status: 200, headers: { "content-type": "application/json" } });
  };
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { judge, verifyFindingsWithSystemOne } = await import("../core/engines.ts");
  const { s1ConfigFrom } = await import("../core/models.ts");
  const { sidecars } = await import("../core/local-models.net.ts");
  const { formatReviewComment } = await import("../core/comments.ts");
  const { REVIEW_DEFAULTS } = await import("../core/context.ts");
  type LocalModel = import("../core/local-models.net.ts").LocalModel;

  const files = ["src/a.ts", "src/b.ts", "src/c.ts"];
  const diff = files.map((f, i) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1,2 +1,3 @@\n ctx\n+export const v${i} = ${i};\n ctx\n`).join("");
  const pr = { url: "https://github.com/acme/api/pull/3", number: 3, title: "Add values", body: "Adds values", author: { login: "dev" }, baseRefName: "main", headRefName: "feat", changedFiles: 3, additions: 3, deletions: 0, files: files.map((path) => ({ path, additions: 1, deletions: 0 })) };
  const local = { id: "codereviewer", kind: "llm", label: "Microsoft CodeReviewer", api: "codereviewer", runtime: "codereviewer", modelId: "microsoft/codereviewer", contextChars: 4000 } as unknown as LocalModel;
  Object.assign(sidecars.llm, { id: local.id, starting: Promise.resolve(5998) });
  const c = { provider: "codereviewer", api: "codereviewer", local, model: "microsoft/codereviewer", baseUrl: "", apiKey: "", enabled: true, source: "settings" as const };

  const proposed = await judge(pr, diff, c, REVIEW_DEFAULTS, null, false);
  assert.equal(proposed.summary, "");
  assert.equal(proposed.verdict, undefined);
  assert.equal(proposed.findings.length, 3, "every comment reaches System One, none dropped by text matching");
  ctx.diagnostic("CodeReviewer hands in comments only: no canned summary or verdict");

  const s1 = s1ConfigFrom({ provider: "jev", apiKey: "ts-test" });
  const learnings = ["Do not ask to rename variables"];
  const kept = await verifyFindingsWithSystemOne(proposed.findings, s1, learnings);
  assert.equal(s1Requests.length, 3);
  for (const r of s1Requests) {
    assert.deepEqual(Object.keys(r.questions), ["finding_valid", "severity", "learned_rule"]);
    assert.equal(r.questions.severity.criteria?.length, 4);
    assert.match(String(r.state.repository_team_learnings), /Do not ask to rename variables/);
  }
  assert.deepEqual(kept.map((f) => [f.title, f.severity]), [["This is a bug: the null check is wrong and will crash.", "nit"]]);
  ctx.diagnostic("System One answers severity and the learned-rule match; no keyword severity");

  const review = { summary: "", scores: { quality: 50, correctness_risk: 50, test_coverage: 50, readability: 50, pr_hygiene: 50 }, findings: kept, walkthrough: [] };
  const body = formatReviewComment({ pr: { ...pr, headSha: "" }, blast: { files: 3, lines: 3, dirs: 1, hotspots: [], testFiles: 0, score: 10 }, review } as unknown as Parameters<typeof formatReviewComment>[0]);
  assert.doesNotMatch(body, /Verdict|#### Summary/);
  ctx.diagnostic("a review without a verdict or summary shows neither");

  const { reviewDiff } = await import("../core/server.ts");
  const { store } = await import("../core/store.net.ts");
  await store.setSetting("s1", { provider: "jev", apiKey: "ts-test" });
  const local1 = await reviewDiff({ diff, files: pr.files });
  assert.equal(local1.summary, "");
  assert.equal("verdict" in local1, false);
  assert.deepEqual(local1.findings, []);
  assert.equal(local1.engines.llm, null);
  ctx.diagnostic("System One alone: scores and gates, no verdict or summary");
});
