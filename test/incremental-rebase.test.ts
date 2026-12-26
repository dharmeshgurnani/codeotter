// An incremental re-review after a rebase or force push reviews the full diff, not the base branch's commits.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("a rebased pull request gets no head-to-head delta", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-incremental-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  ctx.after(() => rmSync(home, { recursive: true, force: true }));

  const { commitsSince } = await import("../core/context.ts");
  const { formatReviewComment, formatScoresComment } = await import("../core/comments.ts");

  const a = { sha: "aaaaaaa1111111", message: "first" };
  const b = { sha: "bbbbbbb2222222", message: "second" };
  const c = { sha: "ccccccc3333333", message: "third" };

  assert.deepEqual(commitsSince([a, b, c], a.sha, c.sha), { newCommits: [b, c], rewritten: false });
  assert.deepEqual(commitsSince([a, b], b.sha, b.sha), { newCommits: [], rewritten: false });
  assert.deepEqual(commitsSince([a], "", a.sha), { newCommits: [], rewritten: false });
  ctx.diagnostic("a push on top of the reviewed head lists only the commits after it");

  const rebased = { sha: "ddddddd4444444", message: "second" };
  assert.deepEqual(commitsSince([rebased], b.sha, rebased.sha), { newCommits: [rebased], rewritten: true });
  ctx.diagnostic("a reviewed head missing from the new history is a rewrite");

  const url = "https://github.com/acme/shop/pull/7";
  const record = (incremental: { prevSha: string; headSha: string; newCommits: { sha: string; message: string }[]; rewritten?: boolean; resolvedFindings: [] }) => ({
    pr: { url, number: 7, title: "bump", author: { login: "dev" }, baseRefName: "main", headRefName: "bump", changedFiles: 1, additions: 1, deletions: 1, files: [] },
    blast: { score: 10, files: 1, lines: 2, dirs: 1, hotspots: [], testFiles: 0, outsideCallers: 0, outsideFiles: 0 },
    review: { summary: "ok", verdict: "comment" as const, scores: { quality: 80, correctness_risk: 10, test_coverage: 50, readability: 80, pr_hygiene: 80 }, findings: [], walkthrough: [] },
    incremental,
  });
  const after = record({ prevSha: "bbbbbbb", headSha: "ddddddd", newCommits: [rebased], rewritten: true, resolvedFindings: [] });
  for (const body of [formatScoresComment(after), formatReviewComment(after)]) {
    assert.match(body, /Re-review after rebase:\*\* `bbbbbbb` → `ddddddd` \(full diff\)/);
    assert.doesNotMatch(body, /Incremental delta/);
  }
  const pushed = record({ prevSha: "aaaaaaa", headSha: "ccccccc", newCommits: [b, c], resolvedFindings: [] });
  assert.match(formatScoresComment(pushed), /Incremental delta:\*\* `aaaaaaa` → `ccccccc` \(2 new commits\)/);
  ctx.diagnostic("posted comments say a rebased re-review covers the full diff");
});
