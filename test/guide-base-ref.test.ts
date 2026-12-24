// Repository guides come from the base branch only.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("guides are never read from the default branch when a base ref is given", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-guide-base-ref-"));
  const saved = { CODEOTTER_HOME: process.env.CODEOTTER_HOME, CODEOTTER_UPDATE_CHECK: process.env.CODEOTTER_UPDATE_CHECK, GH_TOKEN: process.env.GH_TOKEN, PB_URL: process.env.PB_URL };
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", GH_TOKEN: "test-token" });
  delete process.env.PB_URL;
  const { spawn } = childProcess;
  const calls: string[][] = [];
  let files: Record<string, string> = {};
  childProcess.spawn = ((bin: string, args: string[]) => {
    assert.equal(bin, "gh", "only gh is spawned");
    calls.push(args);
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    const m = String(args[1]).match(/^repos\/[^/]+\/[^/]+\/contents\/([^?]+)(?:\?ref=(.*))?$/);
    const key = m ? `${decodeURIComponent(m[2] || "")}:${m[1]}` : "";
    const raw = args.includes("Accept: application/vnd.github.raw");
    process.nextTick(() => {
      if (key in files && !(raw && files[key] === "")) { p.stdout.emit("data", raw ? files[key] : m?.[1]); p.emit("close", 0); }
      else { p.stderr.emit("data", raw && key in files ? "HTTP 502: Bad Gateway" : "HTTP 404: Not Found"); p.emit("close", 1); }
    });
    return p;
  }) as unknown as typeof spawn;
  syncBuiltinESMExports();
  ctx.after(() => {
    childProcess.spawn = spawn; syncBuiltinESMExports();
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(home, { recursive: true, force: true });
  });

  const { guideFor, clearGuideCache, clearRepoConfigCache } = await import("../core/context.ts");
  const repo = "acme/shop";
  const reset = (f: Record<string, string>) => { clearGuideCache(); clearRepoConfigCache(); calls.length = 0; files = f; };
  const unpinned = () => calls.filter((a) => /\/contents\/[^?]+$/.test(String(a[1])));

  reset({ ":AGENTS.md": "Main rules." });
  assert.equal(await guideFor(repo, "release/1.x"), null);
  assert.equal(unpinned().length, 0, "no default-branch lookup");
  ctx.diagnostic("a base branch without guides gets none");

  reset({ "release/1.x:AGENTS.md": "", ":AGENTS.md": "Main rules." });
  const guide = await guideFor(repo, "release/1.x");
  assert.equal(guide?.file, "AGENTS.md");
  assert.doesNotMatch(guide?.text || "", /Main rules/);
  assert.equal(unpinned().length, 0, "no default-branch read");
  ctx.diagnostic("a failed read at the base branch does not fall back");

  reset({ "release/1.x:AGENTS.md": "Release rules.", ":AGENTS.md": "Main rules." });
  assert.match((await guideFor(repo, "release/1.x"))?.text || "", /Release rules\./);
  reset({ ":AGENTS.md": "Main rules." });
  assert.match((await guideFor(repo))?.text || "", /Main rules\./);
  ctx.diagnostic("base and default branch reads");
});
