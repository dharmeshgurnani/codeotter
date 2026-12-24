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
    const features = readdirSync(join(skill, "features")).filter((f) => f !== "README.md").map((f) => f.replace(/\.md$/, ""));
    for (const journey of Object.keys(JOURNEYS)) assert(features.includes(journey), `journey ${journey} has no features/${journey}.md`);
    for (const feature of features) {
      assert(map.includes(`(./${feature}.md)`), `${feature} is not in features/README.md`);
      const text = readFileSync(join(skill, "features", `${feature}.md`), "utf8");
      const headings = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
      assert.deepEqual(headings, ["Sub-features", "How to get to it (user POV)", "Where it lives", "Driving it with control", "Gotchas"], feature);
      const section = (name: string) => text.split(`## ${name}\n`)[1]?.split("\n## ")[0] ?? "";
      const where = [...section("Where it lives").matchAll(/^- `([^`]+)`/gm)].map((m) => m[1]);
      assert(where.length, `${feature}: Where it lives lists no file`);
      for (const path of where) assert(existsSync(join(ROOT, path)), `${feature}: ${path} does not exist; update Where it lives`);
      const driving = section("Driving it with control").trimStart();
      assert.equal(driving.startsWith("No journey yet."), !(feature in JOURNEYS), `${feature}: "No journey yet." must open Driving it with control exactly when journeys.ts has no ${feature} journey`);
    }
    const help = spawnSync(process.execPath, [join(skill, "control.ts"), "help"], { encoding: "utf8" });
    assert.equal(help.status, 0, help.stderr);
    ctx.diagnostic("every journey has a feature file, every feature file is indexed and names files that exist");
  } finally {
    bystander.kill();
    server.close();
    rmSync(home, { recursive: true, force: true });
  }
});
