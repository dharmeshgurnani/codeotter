// Concurrent starts of a local model runtime share one process on its fixed port.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("concurrent sidecar starts spawn one runtime", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-sidecar-start-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PR_SCORER_DATA: join(home, "data"), PB_URL: "", CODEOTTER_UPDATE_CHECK: "0", LLM_DEVICE: "cpu" });
  const { spawn } = childProcess;
  const realFetch = globalThis.fetch;
  const spawned: { bin: string; args: string[]; killed: boolean }[] = [];
  childProcess.spawn = ((bin: string, args: string[]) => {
    const entry = { bin, args, killed: false };
    spawned.push(entry);
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => { entry.killed = true; process.nextTick(() => p.emit("exit", null)); return true; } });
    return p;
  }) as unknown as typeof spawn;
  syncBuiltinESMExports();
  globalThis.fetch = (async (url: string | URL | Request) => {
    assert.match(String(url), /^http:\/\/127\.0\.0\.1:47120\/health$/);
    return new Response(JSON.stringify({ status: "ok", device: "cpu" }));
  }) as typeof fetch;

  const { LOCAL, modelPath, runtimeBin } = await import("../core/providers.ts");
  const { ensureSidecar, sidecars, stopSidecars } = await import("../core/local-models.net.ts");
  ctx.after(() => {
    stopSidecars();
    childProcess.spawn = spawn; syncBuiltinESMExports();
    globalThis.fetch = realFetch;
    rmSync(home, { recursive: true, force: true });
  });
  const small = LOCAL["qwen-coder-1.5b"];
  const large = LOCAL["qwen-coder-7b"];
  assert.ok(small && large && small.kind === "llm" && large.kind === "llm" && small.runtime === "llama" && large.runtime === "llama");
  const touch = (path: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, ""); };
  touch(runtimeBin("llama"));

  const missing = await Promise.allSettled([ensureSidecar(small), ensureSidecar(small)]);
  assert.deepEqual(missing.map((r) => r.status), ["rejected", "rejected"]);
  for (const r of missing) if (r.status === "rejected") assert.match(String(r.reason), /is not downloaded/);
  assert.equal(spawned.length, 0);
  assert.deepEqual([sidecars.llm.id, sidecars.llm.starting], [null, null], "a failed start leaves nothing claimed");
  ctx.diagnostic("model not downloaded: both callers get the error, nothing spawns, the next call can retry");

  touch(modelPath(small));
  touch(modelPath(large));
  assert.deepEqual(await Promise.all([ensureSidecar(small), ensureSidecar(small), ensureSidecar(small)]), [47120, 47120, 47120]);
  assert.equal(spawned.length, 1, "one runtime for three concurrent callers");
  assert.equal(sidecars.llm.ready, true);
  assert.equal(await ensureSidecar(small), 47120);
  assert.equal(spawned.length, 1, "a running runtime is reused");
  ctx.diagnostic("three concurrent starts of one model: one spawn, every caller gets its port");

  stopSidecars();
  spawned.length = 0;
  const [first, second] = await Promise.allSettled([ensureSidecar(small), ensureSidecar(large)]);
  assert.equal(first.status, "rejected");
  if (first.status === "rejected") assert.match(String(first.reason), /replaced by another model/);
  assert.deepEqual(second, { status: "fulfilled", value: 47120 });
  assert.equal(spawned.length, 1, "the replaced start never spawns");
  assert.ok(spawned[0].args.includes(modelPath(large)), "the runtime on the port serves the model asked for last");
  assert.equal(sidecars.llm.id, large.id);
  ctx.diagnostic("a second model asked for during start replaces the first before it spawns: no orphan on the port");
});
