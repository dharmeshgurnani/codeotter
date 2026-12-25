#!/usr/bin/env node
// The dev launcher: backend, Vite and PocketBase together.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";
import { join } from "node:path";
import { existsSync } from "node:fs";

const root = join(import.meta.dirname, "..");
const webDir = join(root, "web");
const isWin = process.platform === "win32";

const clientRunner = isWin ? "pnpm.cmd" : "pnpm";
const webPort = process.env.PORT || "3000";
const apiPort = process.env.API_PORT || (webPort === "4747" ? "4748" : "4747");

console.log("\x1b[36m%s\x1b[0m", "\n🦦 Starting CodeOtter dev environment...");
console.log("\x1b[90m%s\x1b[0m", `• Backend API on http://localhost:${apiPort}`);
console.log("\x1b[90m%s\x1b[0m", `• Frontend Vite Dev Server on http://localhost:${webPort} (via ${clientRunner})\n`);

const clientCommand = (args: string[]): [string, string[]] => isWin ? ["cmd.exe", ["/d", "/s", "/c", clientRunner, ...args]] : [clientRunner, args];

if (!existsSync(join(webDir, "node_modules"))) {
  console.log("\x1b[33m%s\x1b[0m", `Installing web dependencies with ${clientRunner}...`);
  const [command, args] = clientCommand(["-C", webDir, "install"]);
  try {
    execFileSync(command, args, { stdio: "inherit" });
  } catch (err) {
    console.error(`\x1b[31mCould not install web dependencies with ${clientRunner}: ${err instanceof Error ? err.message : String(err)}\x1b[0m`);
    process.exit(1);
  }
}

const server = spawn(process.execPath, [join(root, "core", "server.ts")], {
  cwd: root,
  stdio: ["inherit", "pipe", "pipe"],
  env: { ...process.env, PORT: apiPort },
});

const viteFlags = ["--host", "0.0.0.0", "--port", webPort, "--strictPort"];
const webArgs = ["-C", webDir, "dev", ...viteFlags];
const [webCommand, webCommandArgs] = clientCommand(webArgs);
const web = spawn(webCommand, webCommandArgs, {
  cwd: root,
  stdio: ["inherit", "pipe", "pipe"],
  env: { ...process.env, PORT: webPort, API_PORT: apiPort },
});

function pipePrefixed(stream: Readable, prefix: string, color: string) {
  let buf = "";
  stream.on("data", (chunk: Buffer | string) => {
    buf += chunk.toString();
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim()) console.log(`${color}${prefix}\x1b[0m ${line}`);
    }
  });
}

pipePrefixed(server.stdout, "[server]", "\x1b[35m");
pipePrefixed(server.stderr, "[server:err]", "\x1b[31m");
pipePrefixed(web.stdout, "[vite]", "\x1b[32m");
pipePrefixed(web.stderr, "[vite:err]", "\x1b[33m");

function killTree(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (isWin) {
    spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore" });
  } else {
    try { child.kill(); } catch {}
  }
}

let cleaningUp = false;
const cleanup = (code: number | null | undefined) => {
  if (cleaningUp) return;
  cleaningUp = true;
  killTree(server);
  killTree(web);
  process.exit(typeof code === "number" ? code : 0);
};

process.once("SIGINT", () => cleanup(0));
process.once("SIGTERM", () => cleanup(0));
process.once("exit", (code) => cleanup(code));

function watch(name: string, child: ChildProcess, command: string) {
  child.on("error", (err) => {
    console.error(`\x1b[31m[${name}] failed to start: ${err.message}\x1b[0m`);
    console.error(`\x1b[31mCould not run ${command}.\x1b[0m`);
    cleanup(1);
  });
  child.on("exit", (code) => {
    if (!cleaningUp && code !== 0 && code !== null) {
      console.error(`\x1b[31m[${name}] exited with code ${code}\x1b[0m`);
    }
  });
}

watch("server", server, process.execPath);
watch("vite", web, clientRunner);
