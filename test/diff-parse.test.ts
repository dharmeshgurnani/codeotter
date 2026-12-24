// Every diff reader keeps hunk lines that look like file headers.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("no diff reader mistakes a hunk line for a file header", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-diff-parse-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", PB_URL: "" });
  ctx.after(() => rmSync(home, { recursive: true, force: true }));
  const { addedLines, diffStats, parseDiff } = await import("../core/diff-parse.ts");
  const { extractChangedSymbols, splitHunks } = await import("../core/diff.ts");
  const { deriveSuggestionFromDetail } = await import("../core/engines.ts");
  const { hunkAt } = await import("../core/fix.ts");
  const { changedLines } = await import("../core/analyzers.ts");
  const { diffFiles } = await import("../core/repo-rules.ts");
  const cli = await import("../tui/codeotter.ts");

  const body = ["@@ -1,3 +1,4 @@", "--- function oldName()", "+++ function newName()", " SELECT 1;", "+++ b/other.sql", " SELECT 2;"];
  const git = ["diff --git a/q.sql b/q.sql", "index 1..2 100644", "--- a/q.sql", "+++ b/q.sql", ...body, "diff --git a/z.sql b/z.sql", "--- a/z.sql", "+++ b/z.sql", "@@ -1 +1 @@", "-a", "+b", ""].join("\n");
  const stats = [{ path: "q.sql", additions: 2, deletions: 1 }, { path: "z.sql", additions: 1, deletions: 1 }];
  assert.deepEqual(diffStats(git), stats);
  assert.deepEqual(cli.parseDiff(git), stats);
  assert.deepEqual(splitHunks(git).find((h) => h.file === "q.sql")?.diff.trimEnd().split("\n"), body.slice(1));
  assert.deepEqual(hunkAt(git, "q.sql", 1).split("\n"), body);
  assert.deepEqual([...(changedLines(git).get("q.sql")?.lines || [])], [1, 3]);
  assert.deepEqual(extractChangedSymbols(git).sort(), ["newName", "oldName"]);
  assert.deepEqual(diffFiles(git), ["q.sql", "z.sql"]);
  assert.equal(deriveSuggestionFromDetail({ file: "q.sql", title: "t", detail: "d" }, git).line, 1);
  assert.equal(deriveSuggestionFromDetail({ file: "q.sql", title: "t", detail: `d\n\n${["@@ -7,2 +7,2 @@", " x", "--- y", "+z"].join("\n")}` }).line, 8);
  ctx.diagnostic("stats, hunks, prompts, analyzers, symbols and finding lines agree");

  const plain = git.replace(/^(diff --git|index) .*\n/gm, "");
  assert.deepEqual(diffStats(plain), stats);
  assert.deepEqual(parseDiff(plain).map((f) => f.file), ["q.sql", "z.sql"]);
  ctx.diagnostic("a diff without `diff --git` lines splits files by the hunk counts");

  assert.deepEqual(addedLines("--- a/q.sql\n+++ b/q.sql\n-old\n+new\n+++ x"), ["new", "++ x"]);
  ctx.diagnostic("a patch fragment drops only its file header");
});
