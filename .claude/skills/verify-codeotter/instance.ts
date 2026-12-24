// Starts, checks and stops one throwaway CodeOtter.
import { execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { SERVER, serverEnv } from "../../../web/e2e/server.ts";

export const ROOT = resolve(import.meta.dirname, "..", "..", "..");
export const RUNS = join(ROOT, ".local", "verify");
export const LIVE_PORTS = [3000, 4747, 4748, 5173, 8090];
const HOME_PREFIX = "codeotter-verify-";
const WIN = process.platform === "win32";
export const OFFLINE = ["--import", pathToFileURL(join(import.meta.dirname, "offline.ts")).href];
const PB_EMAIL = "verify@example.test";

export interface Proc { name: string; pid: number }
export interface Run { id: string; startedAt: number; commit: string; home: string; evidence: string; url: string; stub: string; pb: string; procs: Proc[]; stoppedAt?: number }
export interface Check { name: string; ok: boolean; detail: string }

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const runFile = (id: string) => join(RUNS, id, "run.json");
const save = (run: Run) => writeFileSync(runFile(run.id), `${JSON.stringify(run, null, 2)}\n`);
const portOf = (url: string) => Number(new URL(url).port);
const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const revision = () => `${git("rev-parse", "--short", "HEAD")}${git("status", "--porcelain") ? " with local changes" : ""}`;

/** Newest modification time under dir, in ms. */
function newest(dir: string): number {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).reduce((at, f) => Math.max(at, statSync(join(f.parentPath, f.name)).mtimeMs), 0);
}
const distAt = () => { const file = join(ROOT, "web", "dist", "index.html"); return existsSync(file) ? statSync(file).mtimeMs : 0; };
const distStale = () => distAt() < newest(join(ROOT, "web", "src"));

async function freePort(taken: number[]): Promise<number> {
  for (;;) {
    const probe = createServer();
    await new Promise<void>((ok, fail) => { probe.once("error", fail); probe.listen(0, ok); });
    const { port } = probe.address() as AddressInfo;
    await new Promise((ok) => probe.close(ok));
    if (![...LIVE_PORTS, ...taken].includes(port)) return port;
  }
}

/** True only when pid still runs the command this run started. */
function owns(run: Run, pid: number): boolean {
  const line = WIN
    ? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: "utf8", windowsHide: true }).stdout
    : spawnSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8" }).stdout;
  return String(line || "").includes(basename(run.home));
}

/** The whole environment of the app under test; nothing else is inherited. */
export function appEnv(run: Run): Record<string, string> {
  const keep = ["SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "LANG"].flatMap((k): [string, string][] => { const v = process.env[k]; return v ? [[k, v]] : []; });
  return {
    ...Object.fromEntries(keep), ...serverEnv(run.home, portOf(run.url)),
    REPO: "", APP_URL: run.url, PATH: join(run.home, "bin"), HOME: run.home, USERPROFILE: run.home, GH_CONFIG_DIR: join(run.home, "gh"),
    CODEOTTER_CONNECTION_FILE: join(run.home, "connection.json"), PR_SCORER_DATA: join(run.home, "local"),
    ...(run.pb ? { PB_URL: run.pb, PB_ADMIN_EMAIL: PB_EMAIL, PB_ADMIN_PASSWORD: `verify-${run.id}` } : {}),
  };
}

export function findPocketBase(): string {
  const name = WIN ? "pocketbase.exe" : "pocketbase";
  const main = dirname(resolve(ROOT, git("rev-parse", "--git-common-dir")));
  return [join(ROOT, ".pb"), join(main, ".pb"), ...(process.env.PATH || "").split(delimiter).filter(Boolean)].map((dir) => join(dir, name)).find(existsSync) || "";
}

function start(run: Run, name: string, command: string, args: string[], env: Record<string, string>) {
  const log = openSync(join(run.evidence, `${name}.log`), "a");
  const child = spawn(command, args, { cwd: run.home, env, detached: true, windowsHide: true, stdio: ["ignore", log, log] });
  closeSync(log);
  child.on("error", () => {});
  child.unref();
  if (!child.pid) throw new Error(`Could not start ${name}: ${command}`);
  run.procs.push({ name, pid: child.pid });
  save(run);
}
async function ready(what: string, check: () => Promise<boolean>) {
  for (const until = Date.now() + 30_000; Date.now() < until; await sleep(150)) if (await check().catch(() => false)) return;
  throw new Error(`${what} was not ready within 30 s`);
}
const answers = (url: string) => async () => (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
export interface Health { version?: string; storage?: { kind?: string; ok?: boolean } }
const health = async (run: Run) => (await (await fetch(`${run.url}/healthz`, { signal: AbortSignal.timeout(5000) })).json()) as Health;

export async function launch({ pocketbase = false } = {}): Promise<Run> {
  const pbBin = pocketbase ? findPocketBase() : "";
  if (pocketbase && !pbBin) throw new Error("PocketBase binary not found in .pb/ of this checkout, .pb/ of the main checkout or PATH");
  if (distStale()) {
    console.log("web/dist is older than web/src: building");
    execSync("npm --prefix web run build", { cwd: ROOT, stdio: "inherit" });
  }
  const id = `${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${process.pid}`;
  const evidence = join(RUNS, id, "evidence");
  mkdirSync(evidence, { recursive: true });
  const home = mkdtempSync(join(tmpdir(), `${HOME_PREFIX}${id}-`));
  mkdirSync(join(home, "bin"));
  const ports: number[] = [];
  while (ports.length < 3) ports.push(await freePort(ports));
  const [port, stubPort, pbPort] = ports;
  const run: Run = { id, startedAt: Date.now(), commit: revision(), home, evidence, url: `http://127.0.0.1:${port}`, stub: `http://127.0.0.1:${stubPort}`, pb: pocketbase ? `http://127.0.0.1:${pbPort}` : "", procs: [] };
  save(run);
  try {
    const env = appEnv(run);
    start(run, "stub", process.execPath, [join(import.meta.dirname, "stub.ts"), String(stubPort), join(evidence, "stub-requests.jsonl"), home], env);
    if (run.pb) {
      const migrations = join(home, "pb_migrations");
      cpSync(join(ROOT, "core", "pb_migrations"), migrations, { recursive: true });
      const dirs = ["--dir", join(home, "pb_data"), "--migrationsDir", migrations];
      execFileSync(pbBin, ["superuser", "upsert", PB_EMAIL, env.PB_ADMIN_PASSWORD, ...dirs], { cwd: home, env, stdio: "ignore", windowsHide: true });
      start(run, "pocketbase", pbBin, ["serve", `--http=127.0.0.1:${pbPort}`, ...dirs], env);
      await ready("PocketBase", answers(`${run.pb}/api/health`));
    }
    start(run, "server", process.execPath, [...OFFLINE, SERVER, home], env);
    await ready("Model and git server stub", answers(`${run.stub}/v1/models`));
    await ready("CodeOtter", async () => (await health(run)).storage?.ok === true && (await answers(`${run.url}/`)()) && (await answers(`${run.url}/api/login`)()));
    return run;
  } catch (e) {
    const log = join(evidence, "server.log");
    const tail = existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(-15).join("\n") : "";
    await cleanup(run);
    throw new Error(`${errorText(e)}\n${tail}`, { cause: e });
  }
}

/** The named run, or the only one still up. */
export function openRun(id = ""): Run {
  const read = (name: string) => JSON.parse(readFileSync(runFile(name), "utf8")) as Run;
  if (id) {
    if (!/^[\d-]+$/.test(id) || !existsSync(runFile(id))) throw new Error(`No run ${id} in ${RUNS}`);
    return read(id);
  }
  const up = existsSync(RUNS) ? readdirSync(RUNS).filter((name) => existsSync(runFile(name))).map(read).filter((run) => !run.stoppedAt) : [];
  if (up.length !== 1) throw new Error(up.length ? `Several runs are up, pass --run <id>: ${up.map((run) => run.id).join(", ")}` : "No run is up: launch one first");
  return up[0];
}

export async function doctor(run: Run): Promise<Check[]> {
  const checks: Check[] = [];
  const check = async (name: string, test: () => Promise<[boolean, string]> | [boolean, string]) => {
    const [ok, detail] = await Promise.resolve().then(test).catch((e: unknown): [boolean, string] => [false, errorText(e)]);
    checks.push({ name, ok, detail });
  };
  const version = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version;
  for (const p of run.procs) await check(`${p.name} process`, () => (owns(run, p.pid) ? [true, `pid ${p.pid}, started by this run`] : [false, `pid ${p.pid} is gone or not ours`]));
  await check("isolation", () => {
    const ports = [run.url, run.stub, run.pb].filter(Boolean).map(portOf);
    return [ports.every((p) => !LIVE_PORTS.includes(p)) && isScratch(run.home), `ports ${ports.join(", ")}, home ${run.home}`];
  });
  await check("health", async () => {
    const h = await health(run);
    return [h.version === version && h.storage?.ok === true && h.storage.kind === (run.pb ? "pocketbase" : "files"), `version ${h.version}, storage ${h.storage?.kind} ${h.storage?.ok ? "ok" : "down"}`];
  });
  await check("identity", async () => {
    const res = await fetch(`${run.url}/api/onboarding/status`);
    if (res.status === 403) return [!!run.pb, "an account exists, anonymous access refused"];
    const { appUrl } = (await res.json()) as { appUrl?: string };
    return [appUrl === run.url, `answers as ${appUrl}, anonymous visitor is owner`];
  });
  await check("build", () => {
    if (newest(join(ROOT, "core")) > run.startedAt) return [false, "core/ changed after launch: clean up and launch again"];
    if (distStale()) return [false, "web/src is newer than web/dist: clean up and launch again"];
    return [true, `revision ${run.commit}, web/dist up to date`];
  });
  await check("stub", async () => [await answers(`${run.stub}/v1/models`)(), run.stub]);
  return checks;
}

export const isScratch = (home: string) => dirname(resolve(home)) === resolve(tmpdir()) && basename(home).startsWith(HOME_PREFIX);

export async function cleanup(run: Run): Promise<string[]> {
  const notes: string[] = [];
  for (const p of [...run.procs].reverse()) {
    if (!owns(run, p.pid)) { notes.push(`${p.name}: pid ${p.pid} already gone or not ours, left alone`); continue; }
    process.kill(p.pid, "SIGTERM");
    for (let i = 0; i < 40 && owns(run, p.pid); i++) { if (i === 20) process.kill(p.pid, "SIGKILL"); await sleep(100); }
    if (owns(run, p.pid)) throw new Error(`${p.name} (pid ${p.pid}) did not stop`);
    notes.push(`${p.name}: stopped pid ${p.pid}`);
  }
  if (!isScratch(run.home)) throw new Error(`Refusing to delete ${run.home}: not a verification home`);
  rmSync(run.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  notes.push(`removed ${run.home}`);
  save({ ...run, stoppedAt: Date.now() });
  if (!existsSync(run.evidence) || !readdirSync(run.evidence).length) throw new Error(`Evidence is missing from ${run.evidence}`);
  notes.push(`kept ${run.evidence}`);
  return notes;
}
