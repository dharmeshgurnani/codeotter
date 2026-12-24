// CodeReviewer as a Pi model: hunk batches, comment matching, de-duplication and submit_review.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { AssistantMessageEvent } from "@earendil-works/pi-ai";

type Sent = { file: string; diff: string }[];
type Reply = (hunks: Sent) => Response;

test("CodeReviewer batches hunks and hands its comments to submit_review", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-codereviewer-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PR_SCORER_DATA: join(home, "data"), PB_URL: "", CODEOTTER_UPDATE_CHECK: "0", LLM_DEVICE: "cpu" });
  const { spawn, spawnSync } = childProcess;
  const realFetch = globalThis.fetch;
  let spawned = 0;
  childProcess.spawn = (() => {
    spawned++;
    return Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
  }) as unknown as typeof spawn;
  childProcess.spawnSync = (() => ({ status: 0, stdout: "", stderr: "" })) as unknown as typeof spawnSync;
  syncBuiltinESMExports();
  const batches: Sent[] = [];
  let reply: Reply = () => Response.json({ comments: [] });
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u === "http://127.0.0.1:47120/health") return Response.json({ status: "ok", device: "cpu" });
    assert.equal(u, "http://127.0.0.1:47120/v1/review");
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    const sent = (JSON.parse(String(init?.body)) as { hunks: Sent }).hunks;
    batches.push(sent);
    return reply(sent);
  }) as typeof fetch;

  const { LOCAL, modelPath } = await import("../core/providers.ts");
  const { stopSidecars, venvPython } = await import("../core/local-models.net.ts");
  const { codeReviewerStream, hunkComments } = await import("../core/codereviewer.pi.ts");
  ctx.after(() => {
    stopSidecars();
    childProcess.spawn = spawn; childProcess.spawnSync = spawnSync; syncBuiltinESMExports();
    globalThis.fetch = realFetch;
    rmSync(home, { recursive: true, force: true });
  });
  const model = LOCAL.codereviewer;
  assert.ok(model && model.api === "codereviewer" && model.kind === "llm");
  const touch = (path: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, ""); };
  touch(venvPython(model.runtime));
  for (const f of model.files || []) touch(join(modelPath(model), f));
  const c = { provider: "local_codereviewer", api: "codereviewer", baseUrl: "", model: model.modelId, apiKey: "", local: model, source: "settings" as const };
  const hunk = (file: string, n: number) => ({ file, header: `@@ -${n},2 +${n},3 @@`, diff: `-old ${n}\n+new ${n}\n` });

  reply = () => Response.json({ comments: [{ index: 2, comment: "  third  " }, { comment: "first, no index" }, null, { index: 1, comment: 7 }] });
  assert.deepEqual(await hunkComments([hunk("a.ts", 1), hunk("a.ts", 9), hunk("b.ts", 3)], c), ["first, no index", "7", "third"]);
  assert.deepEqual(batches[0], [{ file: "a.ts", diff: "-old 1\n+new 1\n" }, { file: "a.ts", diff: "-old 9\n+new 9\n" }, { file: "b.ts", diff: "-old 3\n+new 3\n" }], "only file and diff go to the sidecar");
  assert.equal(spawned, 1, "the sidecar is started once");
  reply = () => Response.json({});
  assert.deepEqual(await hunkComments([hunk("a.ts", 1)], c), [""], "no comments: empty per hunk");
  reply = () => new Response("model crashed", { status: 500 });
  await assert.rejects(hunkComments([hunk("a.ts", 1)], c), /CodeReviewer 500: model crashed/);
  ctx.diagnostic("hunkComments: comments matched by index (missing index is 0), trimmed, a sidecar error thrown");

  const long = "Use a parameterised query here instead of string concatenation so a crafted id cannot inject SQL into the lookup and leak other rows. Rest.";
  const comments: Record<string, string> = {
    "-old 1\n+new 1\n": "This can return null when the cart is empty. Check it first.",
    "-old 2\n+new 2\n": "LGTM",
    "-old 3\n+new 3\n": "this can return NULL when the cart is empty. check it first.",
    "-old 4\n+new 4\n": "Consider renaming this variable to something clearer.",
    "-old 5\n+new 5\n": long,
    "-old 6\n+new 6\n": "Prefer a const here; it is never reassigned.",
  };
  batches.length = 0;
  reply = (sent) => Response.json({ comments: sent.map((h, index) => ({ index, comment: comments[h.diff] || "" })) });
  const hunks = [hunk("src/cart.ts", 1), hunk("src/cart.ts", 2), hunk("src/cart.ts", 3), hunk("src/util.ts", 4), hunk("src/db.ts", 5), hunk("src/db.ts", 6)];
  const learnings = ["[src/db.ts] Prefer a const here; it is a let on purpose"];
  const events: AssistantMessageEvent[] = [];
  for await (const e of codeReviewerStream(c, { hunks, learnings })) events.push(e);
  assert.deepEqual(batches.map((b) => b.length), [4, 2], "hunks go in batches of four");
  assert.deepEqual(events.map((e) => e.type), ["start", "text_start", ...hunks.map(() => "text_delta"), "text_end", "toolcall_start", "toolcall_end", "done"]);
  const deltas = events.flatMap((e) => (e.type === "text_delta" ? [e.delta] : []));
  assert.equal(deltas[0], "src/cart.ts @@ -1,2 +1,3 @@\nThis can return null when the cart is empty. Check it first.\n\n");
  assert.equal(deltas[1], "src/cart.ts @@ -2,2 +2,3 @@\nLGTM\n\n", "every comment shows in the transcript");
  ctx.diagnostic("stream: one text delta per hunk across batches, then a submit_review tool call");

  const end = events.find((e) => e.type === "toolcall_end");
  assert.ok(end && end.type === "toolcall_end");
  assert.equal(end.toolCall.name, "submit_review");
  const args = end.toolCall.arguments as { summary: string; verdict: string; findings: { file: string; title: string; detail: string; severity: string }[]; walkthrough: { file: string; change: string }[] };
  assert.deepEqual(args.findings.map((f) => [f.file, f.severity, f.title]), [
    ["src/cart.ts", "medium", "This can return null when the cart is empty."],
    ["src/util.ts", "low", "Consider renaming this variable to something clearer."],
    ["src/db.ts", "medium", `${long.slice(0, 87)}…`],
  ], "short comments, case-insensitive repeats and dismissed learnings are dropped");
  assert.equal(args.findings[0].detail, "This can return null when the cart is empty. Check it first.\n\n@@ -1,2 +1,3 @@\n-old 1\n+new 1");
  assert.equal(args.verdict, "comment");
  assert.equal(args.summary, "CodeOtter reviewed 6 diff hunks across 3 changed files. Found 3 actionable observation(s).");
  assert.deepEqual(args.walkthrough, [{ file: "src/cart.ts", change: "3 hunk(s) reviewed" }, { file: "src/util.ts", change: "1 hunk(s) reviewed" }, { file: "src/db.ts", change: "2 hunk(s) reviewed" }]);
  const done = events.at(-1);
  assert.ok(done && done.type === "done" && done.reason === "toolUse");
  ctx.diagnostic("findings: first sentence as title (cut at 90), comment plus hunk as detail, medium for bug words; verdict and walkthrough");

  reply = (sent) => Response.json({ comments: sent.map((_, index) => ({ index, comment: "ok" })) });
  const quiet: AssistantMessageEvent[] = [];
  for await (const e of codeReviewerStream(c, { hunks: hunks.slice(0, 2), learnings: [] })) quiet.push(e);
  const quietEnd = quiet.find((e) => e.type === "toolcall_end");
  assert.ok(quietEnd && quietEnd.type === "toolcall_end");
  assert.equal((quietEnd.toolCall.arguments as { verdict: string }).verdict, "approve", "no findings: approve");

  reply = () => new Response("out of memory", { status: 503 });
  const failed: AssistantMessageEvent[] = [];
  for await (const e of codeReviewerStream(c, { hunks, learnings: [] })) failed.push(e);
  const err = failed.at(-1);
  assert.ok(err && err.type === "error");
  assert.equal(err.reason, "error");
  assert.match(err.error.errorMessage || "", /CodeReviewer 503: out of memory/);
  assert.ok(!failed.some((e) => e.type === "toolcall_end"), "a failed run never submits");

  const abort = new AbortController();
  reply = () => { abort.abort(); throw new DOMException("aborted", "AbortError"); };
  const stopped: AssistantMessageEvent[] = [];
  for await (const e of codeReviewerStream(c, { hunks, learnings: [] }, abort.signal)) stopped.push(e);
  const stop = stopped.at(-1);
  assert.ok(stop && stop.type === "error" && stop.reason === "aborted");
  ctx.diagnostic("no findings approves; a sidecar error or cancel ends the stream with an error and no submit_review");
});
