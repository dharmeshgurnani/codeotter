// The verify-codeotter skill: an isolated environment, a cleanup that only touches its own run, a complete feature map.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appEnv, cleanup, isScratch, OFFLINE, ROOT } from "../.claude/skills/verify-codeotter/instance.ts";
import type { Run } from "../.claude/skills/verify-codeotter/instance.ts";
import { JOURNEYS } from "../.claude/skills/verify-codeotter/journeys.ts";

test("verify-codeotter: isolation, cleanup and feature map", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-verifytest-"));
  const bystander = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  const server = createServer((_, res) => res.end("local"));
  try {
    const run: Run = { id: "0", startedAt: 0, commit: "", home, evidence: home, url: "http://127.0.0.1:50001", stub: "http://127.0.0.1:50002", pb: "", procs: [{ name: "bystander", pid: Number(bystander.pid) }] };

    for (const name of ["GH_TOKEN", "LLM_API_KEY", "ANTHROPIC_API_KEY", "GITEA_TOKEN", "PB_URL"]) process.env[name] = "leaked";
    const env = appEnv(run);
    assert(!Object.values(env).includes("leaked"));
    assert.deepEqual([env.PATH, env.CODEOTTER_HOME, env.HOME, env.PB_URL], [join(home, "bin"), home, home, ""]);
    ctx.diagnostic("the app inherits no secrets, no PATH and no PocketBase");

    assert(isScratch(join(tmpdir(), "codeotter-verify-1-abc")));
    for (const dir of [homedir(), ROOT, tmpdir(), home, join(tmpdir(), "codeotter-verify-1-abc", "nested")]) assert(!isScratch(dir), dir);
    writeFileSync(join(home, "keep.txt"), "keep");
    await assert.rejects(cleanup(run), /Refusing to delete/);
    assert(existsSync(join(home, "keep.txt")));
    assert.equal(bystander.exitCode ?? bystander.signalCode, null);
    ctx.diagnostic("cleanup leaves foreign processes and directories alone");

    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const probe = "const [out, local] = process.argv.slice(1); await fetch(out).then(() => console.log('left'), (e) => console.log(e.message)); console.log(await (await fetch(local)).text());";
    const child = spawn(process.execPath, [...OFFLINE, "--input-type=module", "-e", probe, "https://codeotter.invalid/x", local], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (s: string) => { out += s; });
    await new Promise((done) => child.once("close", done));
    assert.deepEqual(out.trim().split("\n"), ["Verification runs are offline: https://codeotter.invalid", "local"]);
    ctx.diagnostic("requests that leave the machine are refused");

    const skill = join(ROOT, ".claude", "skills", "verify-codeotter");
    const map = readFileSync(join(skill, "features", "README.md"), "utf8");
    assert.deepEqual(readdirSync(join(skill, "features")).filter((f) => f !== "README.md").sort(), Object.keys(JOURNEYS).map((f) => `${f}.md`).sort());
    for (const feature of Object.keys(JOURNEYS)) {
      assert(map.includes(`(./${feature}.md)`), `${feature} is not in the index`);
      const headings = [...readFileSync(join(skill, "features", `${feature}.md`), "utf8").matchAll(/^## (.+)$/gm)].map((m) => m[1]);
      assert.deepEqual(headings, ["Sub-features", "How to get to it (user POV)", "Driving it with control", "Gotchas"], feature);
    }
    const help = spawnSync(process.execPath, [join(skill, "control.ts"), "help"], { encoding: "utf8" });
    assert.equal(help.status, 0, help.stderr);
    ctx.diagnostic("every journey has a feature file");
  } finally {
    bystander.kill();
    server.close();
    rmSync(home, { recursive: true, force: true });
  }
});
