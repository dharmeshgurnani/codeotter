import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

Object.assign(process.env, { CODEOTTER_HOME: mkdtempSync(join(tmpdir(), "codeotter-split-hunks-")), CODEOTTER_UPDATE_CHECK: "0", PB_URL: "" });
const { splitHunks } = await import("../core/diff.ts");

test("splitHunks keeps '--- ' and '++ ' content lines inside hunks", () => {
  const diff = [
    "diff --git a/schema.sql b/schema.sql",
    "index 1111111..2222222 100644",
    "--- a/schema.sql",
    "+++ b/schema.sql",
    "@@ -1,2 +1,2 @@",
    "--- old note",
    "+-- new note",
    " SELECT 1;",
    "diff --git a/counter.c b/counter.c",
    "index 3333333..4444444 100644",
    "--- a/counter.c",
    "+++ b/counter.c",
    "@@ -1,2 +1,3 @@",
    " void step(void) {",
    "+++ count;",
    " }",
    "@@ -10,1 +11,2 @@",
    " int x = 1;",
    "+int y = 2;",
    "",
  ].join("\n");

  const hunks = splitHunks(diff);
  const sql = hunks.find((h) => h.file === "schema.sql");
  assert.ok(sql);
  assert.match(sql.diff, /^--- old note$/m);
  assert.match(sql.diff, /^\+-- new note$/m);

  const counterHunks = hunks.filter((h) => h.file === "counter.c");
  assert.equal(counterHunks.length, 2);
  assert.ok(counterHunks.some((h) => h.diff.includes("+++ count;\n")));
  assert.ok(!hunks.some((h) => h.file === "count;"));
});
