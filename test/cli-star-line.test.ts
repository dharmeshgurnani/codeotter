// The one-time GitHub line after the first terminal review.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { reviewAnswer, startStrictOpenAI } from "./helpers/openai-strict.ts";
import { tempHome } from "./helpers/home.ts";

tempHome("codeotter-cli-star-line-");
const { inCi, STAR_LINE, STAR_LINE_MARKER } = await import("../tui/star-line.ts");

const PRELOAD = `data:text/javascript,${encodeURIComponent([
  'import { appendFileSync } from "node:fs";',
  'import net from "node:net";',
  'if (process.env.CODEOTTER_TEST_TTY === "1") Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });',
  "const connect = net.Socket.prototype.connect;",
  "net.Socket.prototype.connect = function (...args) {",
  "  const o = Array.isArray(args[0]) ? args[0][0] : args[0];",
  '  appendFileSync(process.env.CODEOTTER_TEST_CONNECTIONS, `${o && typeof o === "object" ? o.path || `${o.host || "localhost"}:${o.port}` : o}\\n`);',
  "  return connect.apply(this, args);",
  "};",
].join("\n"))}`;

type Run = { code: number | null; out: string; err: string; connections: string[] };
type McpReply = { jsonrpc?: string; id?: unknown; result?: { isError?: boolean; content?: unknown }; error?: unknown };

const strip = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");
const shown = (run: Run) => `${run.out}\n${run.err}`.split(/\r?\n/).filter((line) => line.includes(STAR_LINE)).length;
const files = (dir: string) => (existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }).sort() : []);

test("one-time GitHub line after a terminal review", async (ctx) => {
  assert.equal(STAR_LINE, "CodeOtter is free and open source. Star it to follow releases: https://github.com/dharmeshgurnani/CodeOtter");
  const ciRows: [NodeJS.ProcessEnv, boolean][] = [
    [{}, false], [{ CI: "true" }, true], [{ CI: "1" }, true], [{ CI: "false" }, false], [{ CI: "0" }, false], [{ CI: " " }, false],
    [{ CONTINUOUS_INTEGRATION: "true" }, true], [{ TF_BUILD: "True" }, true], [{ BUILD_NUMBER: "42" }, true], [{ JENKINS_URL: "http://jenkins:8080/" }, true],
    [{ TEAMCITY_VERSION: "2025.07" }, true], [{ CODEBUILD_BUILD_ID: "app:1" }, true], [{ CI: "false", BUILD_ID: "7" }, true],
  ];
  for (const [env, want] of ciRows) assert.equal(inCi(env), want, `inCi(${JSON.stringify(env)})`);
  ctx.diagnostic(`inCi: ${ciRows.length} environments, CI=false/0/blank and no variable count as a terminal.`);

  const bin = resolve("bin/codeotter.mjs");
  const temp = mkdtempSync(join(tmpdir(), "codeotter-star-line-"));
  const mock = await startStrictOpenAI(reviewAnswer("app.js"));
  try {
    const repo = join(temp, "repo");
    mkdirSync(repo);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    git("init", "-b", "main");
    git("config", "core.autocrlf", "false");
    git("config", "user.email", "test@example.test");
    git("config", "user.name", "Test");
    git("config", "commit.gpgsign", "false");
    writeFileSync(join(repo, "app.js"), "const value = 1;\n");
    git("add", ".");
    git("commit", "-m", "initial");
    writeFileSync(join(repo, "app.js"), "const value = 2;\n");

    const model = `127.0.0.1:${new URL(mock.baseUrl).port}`;
    const review = ["review", "--provider", "openai", "--base-url", mock.baseUrl, "--key", "test"];
    const base = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: temp, USERPROFILE: temp, PB_URL: "" };
    let runs = 0;
    const cli = (home: string, args: string[], options: { tty?: boolean; env?: Record<string, string>; input?: string } = {}) => new Promise<Run>((done, fail) => {
      const log = join(temp, `connections-${++runs}.log`);
      writeFileSync(log, "");
      const env = { ...base, CODEOTTER_HOME: home, CODEOTTER_TEST_CONNECTIONS: log, CODEOTTER_TEST_TTY: options.tty === false ? "0" : "1", ...options.env };
      const child = spawn(process.execPath, ["--import", PRELOAD, bin, ...args], { cwd: repo, env, timeout: 120000 });
      let out = "";
      let err = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => { out += chunk; });
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => { err += chunk; });
      child.on("error", fail);
      child.on("close", (code) => done({ code, out: strip(out), err: strip(err), connections: readFileSync(log, "utf8").split("\n").filter(Boolean) }));
      child.stdin.end(options.input ?? "");
    });
    const reviewed = (run: Run, label: string, code = 0) => {
      assert.equal(run.code, code, `${label}: exit code (stderr: ${run.err.slice(-600)})`);
      assert.deepEqual(run.connections.filter((target) => target !== model), [], `${label}: only the model stand-in is contacted`);
    };

    const homeA = join(temp, "home-a");
    const pipe = await cli(homeA, review, { tty: false });
    reviewed(pipe, "piped stdout");
    assert.ok(pipe.connections.length > 0, `piped stdout: the connection log sees the model stand-in (${model})`);
    assert.equal(shown(pipe), 0, `piped stdout: no line\n${pipe.out}`);
    assert.equal(existsSync(join(homeA, STAR_LINE_MARKER)), false, "piped stdout: nothing recorded");
    const before = files(homeA);

    const first = await cli(homeA, review);
    reviewed(first, "first terminal review");
    const lines = first.out.split(/\r?\n/).filter((line) => line.trim());
    assert.equal(lines.filter((line) => line === STAR_LINE).length, 1, `first terminal review: the line once\n${first.out}`);
    assert.equal(lines.at(-1), STAR_LINE, "first terminal review: the line comes after the scorecard");
    assert.equal(shown(first), 1, "first terminal review: nothing on stderr");
    assert.deepEqual(files(homeA).filter((name) => !before.includes(name)), [STAR_LINE_MARKER], "first terminal review: the only new file is the marker");
    assert.equal(statSync(join(homeA, STAR_LINE_MARKER)).size, 0, "first terminal review: the marker is empty");
    assert.deepEqual([...new Set(first.connections)], [...new Set(pipe.connections)], "first terminal review: the same connections as a review without the line");
    ctx.diagnostic(`first terminal review: "${STAR_LINE}" printed once as the last line; ${first.connections.length} connection(s), all to the model stand-in; new file: ${STAR_LINE_MARKER} (0 bytes).`);

    const second = await cli(homeA, review);
    reviewed(second, "second terminal review");
    assert.equal(shown(second), 0, `second terminal review: no line\n${second.out}`);
    ctx.diagnostic("piped stdout and the second terminal review print no line.");

    const homeB = join(temp, "home-b");
    const diff = ["diff --git a/app.js b/app.js", "--- a/app.js", "+++ b/app.js", "@@ -1 +1 @@", "-const value = 1;", "+const value = 2;", ""].join("\n");
    const input = [
      { jsonrpc: "2.0", id: 1, method: "initialize" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "codeotter_review_diff", arguments: { diff, title: "Star line" } } },
    ].map((message) => JSON.stringify(message)).join("\n") + "\n";
    const quiet: [string, string[], { env?: Record<string, string>; input?: string }][] = [
      ["CODEOTTER_HIDE_ATTRIBUTION=1", review, { env: { CODEOTTER_HIDE_ATTRIBUTION: "1" } }],
      ["CI=true", review, { env: { CI: "true" } }],
      ["codeotter ci", ["ci", ...review.slice(1), "--min-score", "0"], {}],
      ["--fail-on-gate", [...review, "--fail-on-gate", "--min-score", "0"], {}],
      ["--json", [...review, "--json"], {}],
      ["codeotter mcp", ["mcp"], { input, env: { LLM_BASE_URL: mock.baseUrl, LLM_MODEL: "gpt-4.1", LLM_API_KEY: "test" } }],
    ];
    for (const [label, args, options] of quiet) {
      const run = await cli(homeB, args, options);
      reviewed(run, label);
      assert.equal(shown(run), 0, `${label}: no line\n${run.out}\n${run.err}`);
      assert.equal(existsSync(join(homeB, STAR_LINE_MARKER)), false, `${label}: nothing recorded`);
      if (label === "--json") assert.ok((JSON.parse(run.out) as { scores?: unknown }).scores, "--json: stdout is one JSON document with scores");
      if (label === "codeotter mcp") {
        const replies = run.out.trim().split("\n").map((line): McpReply => JSON.parse(line));
        assert.ok(replies.every((reply) => reply.jsonrpc === "2.0"), `codeotter mcp: stdout holds only JSON-RPC\n${run.out}`);
        const reply = replies.find((r) => r.id === 2);
        assert.ok(reply?.result && reply.result.isError !== true, `codeotter mcp: codeotter_review_diff returned a review\n${run.out}`);
      }
    }
    mkdirSync(homeB, { recursive: true });
    writeFileSync(join(homeB, ".env"), "CODEOTTER_HIDE_ATTRIBUTION=1\n");
    const dotenv = await cli(homeB, review);
    reviewed(dotenv, "CODEOTTER_HIDE_ATTRIBUTION=1 in $CODEOTTER_HOME/.env");
    assert.equal(shown(dotenv), 0, "CODEOTTER_HIDE_ATTRIBUTION=1 in $CODEOTTER_HOME/.env: no line");
    rmSync(join(homeB, ".env"));
    assert.equal(existsSync(join(homeB, STAR_LINE_MARKER)), false, "nothing recorded by the runs that print no line");
    const later = await cli(homeB, review);
    reviewed(later, "terminal review after the quiet runs");
    assert.equal(shown(later), 1, `terminal review after the quiet runs: the line is still due\n${later.out}`);
    ctx.diagnostic(`no line and nothing recorded for: ${quiet.map(([label]) => label).join(", ")}, $CODEOTTER_HOME/.env; the next terminal review still prints it.`);

    const homeC = join(temp, "home-c");
    const pair = await Promise.all([cli(homeC, review), cli(homeC, review)]);
    pair.forEach((run, i) => reviewed(run, `concurrent terminal review ${i + 1}`));
    assert.equal(pair.reduce((sum, run) => sum + shown(run), 0), 1, "two concurrent terminal reviews print the line once between them");

    const server = createServer();
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
    const closed = (server.address() as AddressInfo).port;
    await new Promise<void>((ok) => server.close(() => ok()));
    const homeD = join(temp, "home-d");
    const failed = await cli(homeD, ["review", "--provider", "openai", "--base-url", `http://127.0.0.1:${closed}/v1`, "--key", "test"]);
    assert.equal(failed.code, 1, `failed review: exit code (stderr: ${failed.err.slice(-600)})`);
    assert.match(failed.err, /Review failed/);
    assert.equal(shown(failed), 0, "failed review: no line");
    assert.equal(existsSync(join(homeD, STAR_LINE_MARKER)), false, "failed review: nothing recorded");
    ctx.diagnostic("two concurrent terminal reviews print it once; a failed review prints nothing and records nothing.");
  } finally {
    await mock.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
