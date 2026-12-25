// Requests checked by the strict OpenAI stand-in.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promptOf, reviewAnswer, startStrictOpenAI } from "./helpers/openai-strict.ts";
import type { SeenRequest } from "./helpers/openai-strict.ts";

const line = (r: SeenRequest) => `${String(r.body.model)} [${Object.keys(r.body).sort().join(",")}] ${r.status}${r.error ? ` ${r.error}` : ""}`;

test("the CLI against the strict OpenAI stand-in", async (ctx) => {
  const problems: string[] = [];
  const bin = process.env.CODEOTTER_TEST_BIN || resolve("bin/codeotter.mjs");
  const temp = mkdtempSync(join(tmpdir(), "codeotter-strict-"));
  try {
    const home = join(temp, "home");
    const repo = join(temp, "repo");
    mkdirSync(home);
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
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: temp, USERPROFILE: temp, CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", PB_URL: "" };

    const run = (baseUrl: string, model?: string) => new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
      const args = [bin, "review", "--json", "--provider", "openai", ...(model ? ["--model", model] : []), "--base-url", baseUrl, "--key", "test"];
      execFile(process.execPath, args, { cwd: repo, env, encoding: "utf8", timeout: 120000 }, (error, stdout, stderr) => done({ code: error ? (typeof error.code === "number" ? error.code : -1) : 0, stdout, stderr }));
    });

    for (const [name, model] of [["A (--model gpt-6.2-sol)", "gpt-6.2-sol"], ["B (no --model)", undefined]] as const) {
      const mock = await startStrictOpenAI(reviewAnswer("app.js"));
      let result: Awaited<ReturnType<typeof run>>;
      try {
        result = await run(mock.baseUrl, model);
      } finally {
        await mock.close();
      }
      ctx.diagnostic(`case ${name}: exit ${result.code}, ${mock.requests.length} request(s): ${mock.requests.map(line).join("; ") || "none"}`);
      const mine: string[] = [];
      if (!mock.requests.length) mine.push("no request reached the stand-in");
      for (const r of mock.requests) {
        if (r.status !== 200) mine.push(`stand-in answered ${r.status}: ${r.error}`);
        const keys = Object.keys(r.body).sort().join();
        const want = promptOf(r.body).includes("checking another reviewer") ? "messages,model,stream,stream_options" : "messages,model,stream,stream_options,tools";
        if (keys !== want) mine.push(`body keys were ${keys}, expected ${want} (${line(r)})`);
        if (model && r.body.model !== model) mine.push(`request model was ${String(r.body.model)}, expected ${model}`);
      }
      if (!model && mock.requests[0] && mock.requests[0].body.model !== "gpt-6.2-sol") mine.push(`default model was ${String(mock.requests[0].body.model)}, expected gpt-6.2-sol`);
      if (result.code !== 0) mine.push(`exit code ${result.code}: ${result.stderr.trim().slice(-400)}`);
      else {
        let scores: unknown;
        try { scores = (JSON.parse(result.stdout) as { scores?: unknown }).scores; } catch { }
        if (!scores) mine.push(`stdout is not JSON with scores: ${result.stdout.slice(0, 200)}`);
      }
      for (const p of mine) problems.push(`case ${name}: ${p}`);
    }
    assert.deepEqual(problems, [], "CLI request differs:\n" + problems.join("\n"));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
