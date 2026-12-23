// The reviewed diff and the PR metadata describe the same head commit.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("a push while the diff is read re-reads the diff at the new head", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-diff-at-head-"));
  const saved = { CODEOTTER_HOME: process.env.CODEOTTER_HOME, CODEOTTER_UPDATE_CHECK: process.env.CODEOTTER_UPDATE_CHECK, GH_TOKEN: process.env.GH_TOKEN, PB_URL: process.env.PB_URL };
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", GH_TOKEN: "test-token" });
  delete process.env.PB_URL;
  const { spawn } = childProcess;
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  let head = A;
  let onDiff = () => {};
  const calls: string[] = [];
  childProcess.spawn = ((bin: string, args: string[]) => {
    assert.equal(bin, "gh", "only gh is spawned");
    calls.push(`${args[0]} ${args[1]}`);
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    const out = args[1] === "diff" ? `diff at ${head}` : JSON.stringify({ number: 7, url: "https://github.com/acme/shop/pull/7", headRefOid: head });
    if (args[1] === "diff") onDiff();
    process.nextTick(() => { p.stdout.emit("data", out); p.emit("close", 0); });
    return p;
  }) as unknown as typeof spawn;
  syncBuiltinESMExports();
  ctx.after(() => {
    childProcess.spawn = spawn; syncBuiltinESMExports();
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(home, { recursive: true, force: true });
  });

  const { readPrDiffAtHead } = await import("../core/git.ts");
  const url = "https://github.com/acme/shop/pull/7";
  const spec = ["-R", "acme/shop", "7"];

  const stable = await readPrDiffAtHead(url, spec, { headRefOid: A, title: "kept" });
  assert.equal(stable.diff, `diff at ${A}`);
  assert.deepEqual(stable.pr, { headRefOid: A, title: "kept" });
  assert.deepEqual(calls, ["pr diff", "pr view"]);
  ctx.diagnostic("an unchanged head keeps the PR as read");

  calls.length = 0;
  onDiff = () => { head = B; onDiff = () => {}; };
  const moved = await readPrDiffAtHead(url, spec, { headRefOid: A });
  assert.equal(moved.pr.headRefOid, B);
  assert.equal(moved.diff, `diff at ${B}`);
  assert.deepEqual(calls, ["pr diff", "pr view", "pr diff", "pr view"]);
  ctx.diagnostic("a moved head re-reads the diff");

  let n = 0;
  onDiff = () => { head = String(++n).repeat(40); };
  await assert.rejects(readPrDiffAtHead(url, spec, { headRefOid: A }), /kept moving/);
  ctx.diagnostic("a head that keeps moving fails the review");
});
