// Inline suggestions already on the pull request are not posted again.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

type Sent = { comments?: { path: string }[] };
const sentBody = (args: string[]): Sent => (args.includes("--input") ? JSON.parse(readFileSync(args[args.indexOf("--input") + 1], "utf8")) : {});

test("inline suggestions already posted are skipped and the fallback comment is updated in place", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-inline-dedupe-"));
  const saved = { CODEOTTER_HOME: process.env.CODEOTTER_HOME, CODEOTTER_UPDATE_CHECK: process.env.CODEOTTER_UPDATE_CHECK, GH_TOKEN: process.env.GH_TOKEN, PB_URL: process.env.PB_URL, FORGEJO_URL: process.env.FORGEJO_URL, FORGEJO_TOKEN: process.env.FORGEJO_TOKEN };
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", GH_TOKEN: "test-token", FORGEJO_URL: "https://forgejo.test", FORGEJO_TOKEN: "test-token" });
  delete process.env.PB_URL;
  const mark = (file: string, line: number) => `<!-- codeotter:suggestion:${file}:${line} -->`;
  const reviewComments = [
    { id: 1, body: `${mark("a.js", 10)}\nold text — **Finding in a.js**`, user: { login: "otter-bot" } },
    { id: 2, body: `${mark("b.js", 11)}\n— **Finding in b.js**`, user: { login: "mallory" } },
  ];
  const issueComments = [{ id: 7, body: `<!-- codeotter:suggestion-comment -->\n### 🦦 CodeOtter — Inline Suggestion\n\n${mark("old.js", 3)}\n#### \`old.js:L3\` — **Earlier**`, user: { login: "Otter-Bot" } }];
  const { spawn } = childProcess;
  const calls: string[][] = [];
  childProcess.spawn = ((bin: string, args: string[]) => {
    assert.equal(bin, "gh", "only gh is spawned");
    calls.push([...args, JSON.stringify(sentBody(args))]);
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    const path = args.find((a) => a.startsWith("repos/")) || "";
    const out = args[1] === "user" ? { login: "Otter-Bot" }
      : path.includes("/pulls/3/comments") ? [reviewComments]
      : path.includes("/issues/3/comments") && !args.includes("PATCH") ? [issueComments]
      : {};
    const error = args.some((a) => a.endsWith("/reviews")) && (sentBody(args).comments || []).some((c) => c.path === "bad.js") ? "HTTP 422: Unprocessable Entity" : "";
    process.nextTick(() => {
      if (error) { p.stderr.emit("data", error); p.emit("close", 1); }
      else { p.stdout.emit("data", JSON.stringify(out)); p.emit("close", 0); }
    });
    return p;
  }) as unknown as typeof spawn;
  syncBuiltinESMExports();
  const warn = console.warn;
  console.warn = () => {};
  const realFetch = globalThis.fetch;
  ctx.after(() => {
    childProcess.spawn = spawn; syncBuiltinESMExports();
    console.warn = warn;
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(home, { recursive: true, force: true });
  });

  const { postInlineSuggestionsOnPr } = await import("../core/review.ts");
  type Target = Parameters<typeof postInlineSuggestionsOnPr>[0];
  const target = (url: string, files: string[]) => ({
    pr: { number: 3, url, headRefOid: "a".repeat(40) },
    review: { findings: files.map((file, i) => ({ file, line: 10 + i, title: `Finding in ${file}`, severity: "medium", detail: `Detail for ${file}.`, suggestion: "x = 1" })) },
  }) as unknown as Target;
  const gh = (files: string[]) => postInlineSuggestionsOnPr(target("https://github.com/acme/shop/pull/3", files), "acme/shop", { agentPrompts: false });
  const reviews = () => calls.filter((a) => a.some((x) => x.endsWith("/reviews")));
  const paths = (a: string[]) => ((JSON.parse(a.at(-1) || "{}") as Sent).comments || []).map((c) => c.path);

  let res = await gh(["a.js", "b.js"]);
  assert.equal(res.posted, 1);
  assert.deepEqual(reviews().map(paths), [["b.js"]], "a.js:10 is already on the PR; a marker in someone else's comment does not count");
  ctx.diagnostic("GitHub: a marker and heading CodeOtter already posted are skipped");

  calls.length = 0;
  res = await gh(["a.js"]);
  assert.deepEqual(res, { posted: 0, mode: "none", comments: [] });
  assert.equal(reviews().length, 0, "nothing new, no review");
  ctx.diagnostic("GitHub: a rerun with only posted findings writes nothing");

  calls.length = 0;
  res = await gh(["x.js", "bad.js"]);
  assert.equal(res.mode, "mixed");
  const patch = calls.find((a) => a.includes("PATCH"));
  assert.ok(patch?.includes("repos/acme/shop/issues/comments/7"), "the existing fallback comment is edited");
  const body = String(patch?.find((x) => x.startsWith("body="))).slice(5);
  assert.ok(body.includes("old.js:L3") && body.includes(mark("bad.js", 11)) && body.includes("bad.js:L11"), "earlier fallback entries are kept and the new one added");
  assert.ok(!calls.some((a) => a[0] === "pr" && a[1] === "comment"), "no second fallback comment");
  ctx.diagnostic("GitHub: the fallback comment is updated in place");

  calls.length = 0;
  res = await gh(["old.js"]);
  assert.equal(res.posted, 1, "old.js:L10 is a different line from the fallback's old.js:L3");
  ctx.diagnostic("GitHub: only the same file, line and title count as posted");

  const sent: { method: string; url: string; body: string }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method || "GET";
    sent.push({ method, url, body: String(init.body || "") });
    const json = url.includes("/api/v1/user") ? { id: 1, login: "bot" }
      : method === "GET" && /\/pulls\/3\/reviews\?/.test(url) ? (url.includes("page=1") ? [{ id: 40, state: "COMMENT" }] : [])
      : method === "GET" && url.includes("/pulls/3/reviews/40/comments") ? [{ id: 41, path: "a.js", position: 10, body: `${mark("a.js", 10)}\n— **Finding in a.js**`, user: { id: 1, login: "bot" }, created_at: "2026-12-01T00:00:00Z" }]
      : method === "GET" && url.includes("/issues/3/comments") ? []
      : { id: 9 };
    return new Response(JSON.stringify(json), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  res = await postInlineSuggestionsOnPr(target("https://forgejo.test/acme/shop/pulls/3", ["a.js", "b.js"]), "forgejo~acme/shop", { agentPrompts: false });
  assert.equal(res.posted, 1);
  const post = sent.find((s) => s.method === "POST" && s.url.endsWith("/pulls/3/reviews"));
  assert.ok(post && post.body.includes("b.js") && !post.body.includes("a.js"), "one review, with b.js only");
  ctx.diagnostic("Forgejo: suggestions already in CodeOtter's review threads are skipped");
});
