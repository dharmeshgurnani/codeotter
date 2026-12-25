// Text placed in served HTML is escaped.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("esc escapes untrusted text", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-views-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PB_URL: "", CODEOTTER_UPDATE_CHECK: "0" });
  ctx.after(() => rmSync(home, { recursive: true, force: true }));
  const { esc } = await import("../core/views.ts");

  assert.equal(esc(`<a href="x">Tom & Jerry</a>`), "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&lt;/a&gt;");
  assert.equal(esc("&lt;"), "&amp;lt;", "already-escaped text is escaped again");
  assert.deepEqual([esc(null), esc(undefined), esc(0), esc(42)], ["", "", "0", "42"]);
  ctx.diagnostic("esc: & < > \" escaped, null and undefined empty, numbers as text");
});
