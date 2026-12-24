// Sandbox containers on exit and at the next start.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";

test("sandbox containers are removed on every exit path", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-sandbox-exit-"));
  process.env.CODEOTTER_HOME = home;
  process.env.PR_SCORER_DATA = join(home, "data");
  const root = join(home, "trees");
  mkdirSync(root);
  process.env.CODEOTTER_SANDBOX_DIR = root;
  const SHA = "a".repeat(40);
  const events: { what: string; args: string[]; at: number }[] = [];
  const note = (what: string, args: string[]) => { events.push({ what, args, at: Date.now() }); };
  const of = (what: string) => events.filter((e) => e.what === what);
  let found: (names: string[]) => string[] = (names) => names;
  const { spawnSync, execFileSync } = childProcess;
  const syncDocker = (_cmd: string, args: string[]) => {
    note("exit rm", args);
    const stdout = found(args.slice(2)).map((n) => `${n}\n`).join("");
    return { pid: 1, output: [null, stdout, ""], stdout, stderr: "", status: 0, signal: null };
  };
  childProcess.spawnSync = syncDocker as unknown as typeof spawnSync;
  childProcess.execFileSync = ((cmd: string, args: string[]) => syncDocker(cmd, args).stdout) as unknown as typeof execFileSync;
  syncBuiltinESMExports();
  const S = await import("../core/sandbox.ts");
  const { store } = await import("../core/store.net.ts");

  let holdRemovals = false;
  const held: (() => void)[] = [];
  let ps: { code: number; out: string } | "ENOENT" = { code: 0, out: "" };
  S.setSandboxSpawn((cmd: string, args: string[], _opts: SpawnOptions): ChildProcess => {
    const p = new EventEmitter() as ChildProcess & EventEmitter;
    const stdout = new PassThrough(), stderr = new PassThrough();
    const what = cmd === "docker" ? args[0] : "git";
    note(what, args);
    Object.assign(p, { stdout, stderr, kill: () => { note(`kill ${what}`, args); return true; } });
    const end = (code: number, out = "") => { stdout.end(out); stderr.end(); setImmediate(() => p.emit("close", code)); };
    if (what === "run") return p;
    if (what === "rm" && holdRemovals) { held.push(() => end(0)); return p; }
    if (what === "ps" && ps === "ENOENT") { setImmediate(() => p.emit("error", Object.assign(new Error("spawn docker ENOENT"), { code: "ENOENT" }))); return p; }
    const reply = what === "version" ? "27.3.1\n" : what === "info" ? "true true true\n" : args.includes("rev-parse") ? `${SHA}\n` : "";
    setImmediate(() => { if (what === "ps" && ps !== "ENOENT") end(ps.code, ps.out); else end(0, reply); });
    return p;
  });
  const until = async (ready: () => boolean) => { for (let i = 0; !ready(); i++) { assert(i < 1000, "timed out waiting"); await new Promise((r) => setTimeout(r, 5)); } };
  const flag = (args: string[], f: string) => args[args.indexOf(f) + 1];
  const open: (() => Promise<unknown>)[] = [];
  const start = async () => {
    events.length = 0;
    const ac = new AbortController();
    const done = S.runSandbox({ settings: { ...S.SANDBOX_DEFAULTS, enabled: true, image: "node:22", test: "npm test" }, sha: SHA, source: { url: "https://github.com/acme/app.git", header: "", ref: "refs/pull/7/head" }, files: [], signal: ac.signal });
    open.push(() => { ac.abort(); return done; });
    await until(() => of("run").length === 1);
    return { ac, done, name: flag(of("run")[0].args, "--name") };
  };

  try {
    const { getSetting } = store;
    store.getSetting = (async () => { throw new Error("PocketBase auth 400"); }) as typeof getSetting;
    const unsaved = await start();
    store.getSetting = getSetting;
    assert.match(of("run")[0].args.find((a) => a.startsWith("codeotter.owner=")) || "", /^codeotter\.owner=[0-9a-f]{16}-cli$/);
    unsaved.ac.abort();
    await unsaved.done;
    assert.equal(await store.getSetting("sandboxOwner"), null, "nothing saved while the store fails");
    ctx.diagnostic("store unreadable: the run still starts, labelled with this process's own id");

    holdRemovals = true;
    const cancelled = await start();
    cancelled.ac.abort();
    await until(() => of("rm").length === 1);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(S.liveSandboxes(), [cancelled.name], "still known while its docker rm runs");
    S.stopSandboxes();
    assert.deepEqual(of("exit rm").map((e) => e.args), [["rm", "-f", cancelled.name]], "removed again by the exit, which kills the first docker rm");
    held.shift()!();
    await until(() => held.length === 1);
    held.shift()!();
    assert.match((await cancelled.done).error || "", /Cancelled/);
    assert.equal(of("rm").length, 2);
    ctx.diagnostic("exit right after a cancel: the container is removed by the exit");

    const twice = await start();
    twice.ac.abort();
    await until(() => held.length === 1);
    held.shift()!();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(S.liveSandboxes(), [twice.name], "still known between the two removals");
    await until(() => held.length === 1);
    held.shift()!();
    await twice.done;
    assert.deepEqual(S.liveSandboxes(), [], "forgotten once it is gone");
    holdRemovals = false;
    ctx.diagnostic("a removal keeps the name until it has finished");

    const running = await start();
    S.stopSandboxes();
    assert.deepEqual(events.filter((e) => /^kill run|^exit rm/.test(e.what)).map((e) => e.what), ["kill run", "exit rm"], "client killed first; found at once, so no second removal");
    running.ac.abort();
    await running.done;
    ctx.diagnostic("exit while a container runs: docker client killed, then one docker rm");

    found = () => [];
    const creating = await start();
    S.stopSandboxes();
    const tries = of("exit rm");
    assert.deepEqual(tries.map((e) => e.args), [["rm", "-f", creating.name], ["rm", "-f", creating.name]]);
    assert(tries[1].at - tries[0].at >= 900, "a pause for the daemon to finish the create");
    creating.ac.abort();
    await creating.done;
    events.length = 0;
    S.stopSandboxes();
    assert.deepEqual(events, [], "nothing to do without a sandbox");
    ctx.diagnostic("exit while Docker creates the container: removed again after a pause");

    const live = await start();
    const owner = of("run")[0].args.find((a) => a.startsWith("codeotter.owner="))!;
    assert.equal(owner, `codeotter.owner=${await store.getSetting("sandboxOwner")}-cli`, "the id is kept in the settings; only the server's own label has no suffix");
    const old = ["codeotter-sbx-0123456789ab", "codeotter-sbx-ba9876543210"];
    ps = { code: 0, out: `WARNING: something\n${old[0]}\n${live.name}\n${old[1]}\n` };
    const id = owner.slice("codeotter.owner=".length);
    const liveTree = readdirSync(root);
    assert.equal(liveTree.length, 1);
    assert.ok(liveTree[0].startsWith(`codeotter-sandbox-${id}-`), "the tree is named after its owner");
    const tree = (name: string) => { mkdirSync(join(root, name, "work"), { recursive: true }); return name; };
    const leftovers = [tree(`codeotter-sandbox-${id}-Ab12Cd`), tree(`codeotter-sandbox-${id}-zz99YY`)];
    const kept = [tree(`codeotter-sandbox-${id.replace(/-cli$/, "")}-Ab12Cd`), tree("codeotter-sandbox-fedcba9876543210-Ab12Cd"), tree(`codeotter-sandbox-${id}-Ab12Cd-x`), tree("codeotter-sandbox-Ab12Cd"), ...liveTree];
    ps = { code: 1, out: "Cannot connect to the Docker daemon\n" };
    await assert.rejects(S.sweepSandboxes(), /Cannot connect/);
    assert.ok(leftovers.every((d) => existsSync(join(root, d))), "no tree goes while its container may still run");
    events.length = 0;
    ps = { code: 0, out: `WARNING: something\n${old[0]}\n${live.name}\n${old[1]}\n` };
    await S.sweepSandboxes();
    assert.deepEqual(of("ps")[0].args.filter((_, i, a) => a[i - 1] === "--filter"), ["label=codeotter.sandbox=1", `label=${owner}`]);
    assert.deepEqual(of("rm").map((e) => e.args), [["rm", "-f", ...old]], "every leftover, not the container of a running review");
    assert.deepEqual(readdirSync(root).sort(), [...kept].sort(), "this owner's leftover trees go; the running review's, the other process's, another installation's and unnamed ones stay");
    live.ac.abort();
    await live.done;
    ctx.diagnostic("start: this installation's leftovers removed, running and foreign containers and trees kept");

    const orphan = tree(`codeotter-sandbox-${id}-Qq77Rr`);
    ps = "ENOENT";
    await S.sweepSandboxes();
    assert.ok(!existsSync(join(root, orphan)), "without a docker CLI no container can hold it");
    for (const d of readdirSync(root)) rmSync(join(root, d), { recursive: true, force: true });

    events.length = 0;
    ps = { code: 0, out: "" };
    await S.sweepSandboxes();
    assert.equal(of("rm").length, 0);
    ps = "ENOENT";
    await S.sweepSandboxes();
    ps = { code: 1, out: "Cannot connect to the Docker daemon\n" };
    await assert.rejects(S.sweepSandboxes(), /Cannot connect to the Docker daemon/);
    ctx.diagnostic("start: quiet without docker, an error when its daemon does not answer");
  } finally {
    holdRemovals = false;
    for (const end of held.splice(0)) end();
    await Promise.all(open.map((stop) => stop()));
    S.setSandboxSpawn(null);
    Object.assign(childProcess, { spawnSync, execFileSync });
    syncBuiltinESMExports();
    rmSync(home, { recursive: true, force: true });
  }
});
