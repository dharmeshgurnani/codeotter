// An incremental re-review after a rebase, a force push, a merge or on the same commit reviews the full diff, not the base branch's commits.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("a re-review after a rebase, force push or merge gets no head-to-head delta", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-incremental-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  ctx.after(() => rmSync(home, { recursive: true, force: true }));

  const { commitsSince } = await import("../core/context.ts");
  const { formatReviewComment, formatScoresComment } = await import("../core/comments.ts");

  const a = { sha: "aaaaaaa1111111", message: "first" };
  const b = { sha: "bbbbbbb2222222", message: "second" };
  const c = { sha: "ccccccc3333333", message: "third" };

  assert.deepEqual(commitsSince([a, b, c], a.sha, c.sha), { newCommits: [b, c], rewritten: false, merged: false });
  assert.deepEqual(commitsSince([a, b], b.sha, b.sha), { newCommits: [], rewritten: false, merged: false });
  assert.deepEqual(commitsSince([a], "", a.sha), { newCommits: [], rewritten: false, merged: false });
  ctx.diagnostic("a push on top of the reviewed head lists only the commits after it");

  const rebased = { sha: "ddddddd4444444", message: "second" };
  assert.deepEqual(commitsSince([rebased], b.sha, rebased.sha), { newCommits: [rebased], rewritten: true, merged: false });
  ctx.diagnostic("a reviewed head missing from the new history is a rewrite");

  const merge = { sha: "eeeeeee5555555", message: "Merge branch 'main' into bump", parents: 2 };
  assert.deepEqual(commitsSince([{ ...a, parents: 1 }, merge], a.sha, merge.sha), { newCommits: [merge], rewritten: false, merged: true });
  assert.equal(commitsSince([a, { ...b, parents: 1 }], a.sha, b.sha).merged, false);
  ctx.diagnostic("a merge commit among the new commits means no delta");

  const url = "https://github.com/acme/shop/pull/7";
  const record = (incremental: { prevSha: string; headSha: string; newCommits: { sha: string; message: string }[]; rewritten?: boolean; merged?: boolean; rerun?: boolean; resolvedFindings: [] }) => ({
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
  const afterMerge = record({ prevSha: "aaaaaaa", headSha: "eeeeeee", newCommits: [merge], merged: true, resolvedFindings: [] });
  assert.match(formatScoresComment(afterMerge), /Re-review after merge:\*\* `aaaaaaa` → `eeeeeee` \(full diff\)/);
  const pushed = record({ prevSha: "aaaaaaa", headSha: "ccccccc", newCommits: [b, c], resolvedFindings: [] });
  assert.match(formatScoresComment(pushed), /Incremental delta:\*\* `aaaaaaa` → `ccccccc` \(2 new commits\)/);
  const rerun = record({ prevSha: "ccccccc", headSha: "ccccccc", newCommits: [], rerun: true, resolvedFindings: [] });
  for (const body of [formatScoresComment(rerun), formatReviewComment(rerun)]) {
    assert.match(body, /Re-run on the same commit:\*\* `ccccccc` \(full diff\)/);
    assert.doesNotMatch(body, /Incremental delta|new commits/);
  }
  ctx.diagnostic("posted comments say a rebased re-review or a same-commit re-run covers the full diff");
});
