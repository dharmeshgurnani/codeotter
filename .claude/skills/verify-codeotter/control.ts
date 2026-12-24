#!/usr/bin/env node
// Launches, checks, drives and cleans up a throwaway CodeOtter: node control.ts help.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { act, capture, withPage } from "./browser.ts";
import { cleanup, doctor, errorText, launch, openRun, ROOT } from "./instance.ts";
import type { Run } from "./instance.ts";
import { api, cli, drive, JOURNEYS } from "./journeys.ts";

const USAGE = `node .claude/skills/verify-codeotter/control.ts <command> [--run <id>]

  prove <feature...> [--pocketbase]   launch, doctor, drive, evidence and cleanup in one go
  launch [--pocketbase]               start a throwaway instance and print its URL
  doctor                              read-only check that the instance is worth driving
  drive <feature...>                  run mapped journeys: ${Object.keys(JOURNEYS).join(", ")}
  api <METHOD> <path> [json]          call the running server
  cli [--input <file>] -- <args...>   run the codeotter CLI against the run's home
  page <path> [action...] [--name n]  open a page, act, save a screenshot and the accessibility tree
                                      actions: click:<role>:<name>  fill:<role>:<name>:<value>  see:<text>
  evidence                            write and print evidence/summary.md
  cleanup                             stop what this run started, delete its home, keep the evidence`;

async function check(run: Run) {
  const checks = await doctor(run);
  const text = checks.map((c) => `${c.ok ? "ok  " : "FAIL"} ${c.name}: ${c.detail}`).join("\n");
  writeFileSync(join(run.evidence, "doctor.txt"), `${text}\n`);
  console.log(text);
  if (checks.some((c) => !c.ok)) throw new Error("Doctor failed: do not drive this instance");
}
async function driveAll(run: Run, features: string[]) {
  const unknown = features.filter((f) => !Object.hasOwn(JOURNEYS, f));
  if (unknown.length || !features.length) throw new Error(`Name features to drive: ${Object.keys(JOURNEYS).join(", ")}${unknown.length ? ` (not ${unknown.join(", ")})` : ""}`);
  const failed: string[] = [];
  for (const feature of features) if (!(await drive(run, feature))) failed.push(feature);
  if (failed.length) throw new Error(`Failed: ${failed.join(", ")}`);
}
function summary(run: Run): string {
  const files = readdirSync(run.evidence, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== "summary.md").map((f) => relative(run.evidence, join(f.parentPath, f.name)).replaceAll("\\", "/")).sort();
  const read = (name: string) => (files.includes(name) ? readFileSync(join(run.evidence, name), "utf8").trim() : "");
  const text = [
    `# CodeOtter verification ${run.id}`, "", `Revision ${run.commit}, ${run.pb ? "PocketBase" : "file"} storage, Node ${process.version} on ${process.platform}.`, "",
    "```text", read("doctor.txt") || "doctor was not run", "```", "",
    ...files.filter((f) => f.endsWith("/steps.md")).flatMap((f) => [read(f), ""]),
    "## Files", "", ...files.map((f) => `- ${f}`), "",
  ].join("\n");
  writeFileSync(join(run.evidence, "summary.md"), text);
  return text;
}
async function finish(run: Run) { for (const line of await cleanup(run)) console.log(line); }

const route = (path = "") => {
  if (/^[A-Za-z]:/.test(path)) throw new Error("Git Bash rewrote the path: write it without the leading slash, for example settings/model");
  return `/${path.replace(/^\/+/, "")}`;
};

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { run: { type: "string" }, pocketbase: { type: "boolean" }, name: { type: "string" }, input: { type: "string" }, help: { type: "boolean", short: "h" } } });
  const [command, ...rest] = positionals;
  const run = () => openRun(values.run);
  if (!command || command === "help" || values.help) return console.log(USAGE);
  if (command === "prove") {
    const started = await launch({ pocketbase: values.pocketbase || rest.includes("sign-in") });
    try {
      console.log(`${started.url} (run ${started.id})`);
      await check(started);
      await driveAll(started, rest);
    } finally {
      summary(started);
      await finish(started);
      console.log(`Summary: ${relative(ROOT, join(started.evidence, "summary.md"))}`);
    }
    return;
  }
  if (command === "launch") {
    const started = await launch({ pocketbase: values.pocketbase });
    return console.log(`${started.url} (run ${started.id})\nstub ${started.stub}\nhome ${started.home}\nevidence ${started.evidence}`);
  }
  if (command === "doctor") return check(run());
  if (command === "drive") return driveAll(run(), rest);
  if (command === "evidence") return console.log(summary(run()));
  if (command === "cleanup") { const r = run(); summary(r); return finish(r); }
  if (command === "api") {
    const res = await api(run(), rest[0]?.toUpperCase() || "GET", route(rest[1] || "healthz"), rest[2] === undefined ? undefined : JSON.parse(rest[2]));
    console.log(`HTTP ${res.status}\n${typeof res.body === "string" ? res.body : JSON.stringify(res.body, null, 2)}`);
    return;
  }
  if (command === "cli") {
    const out = await cli(run(), rest, values.input ? readFileSync(values.input, "utf8") : "");
    process.stdout.write(out.stdout);
    process.stderr.write(out.stderr);
    process.exitCode = out.status;
    return;
  }
  if (command === "page") {
    const r = run(), dir = join(r.evidence, "pages");
    const name = values.name || (rest[0] || "home").replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home";
    if (!/^[\w-]+$/.test(name)) throw new Error("--name takes letters, digits, - and _");
    mkdirSync(dir, { recursive: true });
    return withPage(r, async (page) => {
      await page.goto(route(rest[0]), { waitUntil: "networkidle" });
      for (const action of rest.slice(1)) await act(page, action);
      for (const file of await capture(page, dir, name)) console.log(join(dir, file));
    });
  }
  throw new Error(`Unknown command: ${command}\n${USAGE}`);
}

main().catch((e: unknown) => { console.error(errorText(e)); process.exitCode = 1; });
