#!/usr/bin/env node
// Runs `codeotter review` on every case with one local GGUF model served by llama-server.
// Usage: node bench/local-models/run.mjs --name qwen2.5-coder-1.5b --gguf <path> [--server <llama-server>] [--port 8091]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { freemem, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const { values: a } = parseArgs({
  options: {
    name: { type: "string" },
    gguf: { type: "string" },
    server: { type: "string", default: join(root, ".local/runtime/llama", process.platform === "win32" ? "llama-server.exe" : "llama-server") },
    port: { type: "string", default: "8091" },
    ctx: { type: "string", default: "16384" },
    "min-free-mb": { type: "string", default: "1000" },
    "base-url": { type: "string" },
    model: { type: "string" },
    // Minutes to keep waiting out rate limits on one case before stopping. Groq's free tier refills
    // its 100 requests a day at one every 14.4 minutes, so a run that hits the cap needs hours.
    "max-wait-min": { type: "string", default: "20" },
  },
});
if (!a.name || !(a.gguf || a["base-url"])) throw new Error("--name and --gguf (or --base-url) are required");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// --base-url points at an already running OpenAI-compatible server instead of starting llama-server
// (used for the open-weight reference models that do not fit in this machine's RAM). Key: BENCH_API_KEY.
const remote = a["base-url"];
const base = remote ? remote.replace(/\/v1\/?$/, "") : `http://127.0.0.1:${a.port}`;
let server = null;
const stop = () => { try { server?.kill(); } catch {} };
process.on("exit", stop);
if (!remote) {
  server = spawn(a.server, ["-m", a.gguf, "--host", "127.0.0.1", "--port", a.port, "-c", a.ctx, "--no-webui"], { stdio: "ignore" });
  for (let i = 0; ; i++) {
    if (i > 120) throw new Error("llama-server did not become ready");
    try { if ((await fetch(`${base}/health`)).ok) break; } catch {}
    await sleep(1000);
  }
}

const outDir = join(here, "results", a.name);
mkdirSync(outDir, { recursive: true });
const cli = join(root, "bin/codeotter.mjs");
// Run from an empty folder outside any git repository, so the CLI finds no AGENTS.md or
// CLAUDE.md to add to the prompt: the model sees only the diff.
const empty = mkdtempSync(join(tmpdir(), "codeotter-bench-"));
for (const id of readdirSync(join(here, "cases")).sort()) {
  const out = join(outDir, `${id}.json`);
  if (existsSync(out)) continue;
  const freeMb = freemem() / 2 ** 20;
  if (freeMb < Number(a["min-free-mb"])) { console.error(`Stopping: only ${freeMb.toFixed(0)} MB RAM free`); process.exit(2); }
  // Every model gets two attempts at a review. Rate limits (HTTP 429) on the hosted
  // reference models, and gateway errors (HTTP 5xx), are waited out and do not use up an attempt.
  let review = null, error = "", seconds = 0, attempts = 0, waits = 0;
  while (!review && attempts < 2) {
    const started = Date.now();
    const r = spawnSync(process.execPath, [cli, "review", "--diff", join(here, "cases", id, "bug.diff"), "--provider", "custom", "--base-url", `${base}/v1`, "--model", a.model || a.name, ...(process.env.BENCH_API_KEY ? ["--key", process.env.BENCH_API_KEY] : []), "--json"], { cwd: empty, encoding: "utf8", maxBuffer: 1 << 26, timeout: 15 * 60_000 });
    seconds = Math.round((Date.now() - started) / 100) / 10;
    try { review = JSON.parse(r.stdout.slice(r.stdout.indexOf("{"))); } catch {}
    if (review) break;
    error = (r.stderr || r.stdout).slice(-800);
    if (/LLM (429|5\d\d)\b/.test(error)) {
      // A provider that is still refusing after --max-wait-min minutes is out of quota:
      // stop without recording the case, so a rerun picks it up.
      if (waits >= Number(a["max-wait-min"])) { console.error(`Stopping at ${id}: provider still rate-limited or failing`); process.exit(3); }
      waits++; await sleep(60_000); continue;
    }
    attempts++;
  }
  writeFileSync(out, `${JSON.stringify({ id, model: a.name, seconds, ok: Boolean(review), error: review ? undefined : error, review }, null, 2)}\n`);
  console.log(`${a.name}\t${id}\t${seconds}s\t${review ? `${review.findings?.length ?? 0} findings` : "FAILED"}`);
  if (remote) await sleep(15_000);
}
stop();
