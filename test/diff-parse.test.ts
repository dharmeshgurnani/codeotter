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

  const statCases: [string, string[], ReturnType<typeof diffStats>][] = [
    ["a new file", ["diff --git a/added.sql b/added.sql", "new file mode 100644", "index 0000000..1111111", "--- /dev/null", "+++ b/added.sql", "@@ -0,0 +1,2 @@", "+-- new file comment", "+SELECT 1;", ""], [{ path: "added.sql", additions: 2, deletions: 0 }]],
    ["a deleted file", ["diff --git a/removed.sql b/removed.sql", "deleted file mode 100644", "index 1111111..0000000", "--- a/removed.sql", "+++ /dev/null", "@@ -1,2 +0,0 @@", "--- old file comment", "-SELECT 1;", ""], [{ path: "removed.sql", additions: 0, deletions: 2 }]],
    ["git's octal escapes in a quoted path", ["diff --git a/app.ts b/app.ts", "index 1111111..2222222 100644", "--- a/app.ts", "+++ b/app.ts", "@@ -1 +1,2 @@", " a", "+b", 'diff --git "a/caf\\303\\251.md" "b/caf\\303\\251.md"', "new file mode 100644", "index 0000000..3333333", "--- /dev/null", '+++ "b/caf\\303\\251.md"', "@@ -0,0 +1,2 @@", "+y", "+z", ""], [{ path: "app.ts", additions: 1, deletions: 0 }, { path: "café.md", additions: 2, deletions: 0 }]],
    ["a tab in a quoted path", ['diff --git "a/tab\\there.md" "b/tab\\there.md"', '--- "a/tab\\there.md"', '+++ "b/tab\\there.md"', "@@ -1 +1,2 @@", " a", "+b", ""], [{ path: "tab\there.md", additions: 1, deletions: 0 }]],
  ];
  for (const [name, lines, want] of statCases) assert.deepEqual(cli.parseDiff(lines.join("\n")), want, name);
  ctx.diagnostic(`file names and counts: ${statCases.map(([name]) => name).join(", ")}`);

  const twoHunks = ["diff --git a/schema.sql b/schema.sql", "--- a/schema.sql", "+++ b/schema.sql", "@@ -1,2 +1,2 @@", "--- old note", "+-- new note", " SELECT 1;", "diff --git a/counter.c b/counter.c", "--- a/counter.c", "+++ b/counter.c", "@@ -1,2 +1,3 @@", " void step(void) {", "+++ count;", " }", "@@ -10,1 +11,2 @@", " int x = 1;", "+int y = 2;", ""].join("\n");
  assert.deepEqual(cli.parseDiff(twoHunks), [{ path: "schema.sql", additions: 1, deletions: 1 }, { path: "counter.c", additions: 2, deletions: 0 }]);
  const hunks = splitHunks(twoHunks);
  assert.deepEqual(hunks.map((h) => h.file), ["schema.sql", "counter.c", "counter.c"], "no phantom file from '+++ count;'");
  assert.match(hunks[0].diff, /^--- old note\n\+-- new note$/m);
  assert.ok(hunks[1].diff.includes("+++ count;\n"));
  ctx.diagnostic("two hunks of one file stay two hunks of that file");

  const plain = git.replace(/^(diff --git|index) .*\n/gm, "");
  assert.deepEqual(diffStats(plain), stats);
  assert.deepEqual(parseDiff(plain).map((f) => f.file), ["q.sql", "z.sql"]);
  ctx.diagnostic("a diff without `diff --git` lines splits files by the hunk counts");

  assert.deepEqual(addedLines("--- a/q.sql\n+++ b/q.sql\n-old\n+new\n+++ x"), ["new", "++ x"]);
  ctx.diagnostic("a patch fragment drops only its file header");
});
