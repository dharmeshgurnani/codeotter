// GitHub inline suggestions: GitHub rejects a whole review when any one comment can't be placed (a line outside the
// diff), so a rejected batch is retried one comment per review and only the comments still rejected become a PR comment.
// gh is stubbed at spawn; it rejects any review that carries a comment on bad.js.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("inline suggestions fall back per comment, not per review", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-inline-fallback-"));
  const saved = { CODEOTTER_HOME: process.env.CODEOTTER_HOME, CODEOTTER_UPDATE_CHECK: process.env.CODEOTTER_UPDATE_CHECK, GH_TOKEN: process.env.GH_TOKEN, PB_URL: process.env.PB_URL };
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", GH_TOKEN: "test-token" });
  delete process.env.PB_URL;
  const { spawn } = childProcess;
  const calls: string[][] = [];
  childProcess.spawn = ((bin: string, args: string[]) => {
    assert.equal(bin, "gh", "only gh is spawned");
    calls.push(args);
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    const rejected = args.some((a) => a.endsWith("/reviews")) && args.includes("comments[][path]=bad.js");
    process.nextTick(() => {
      if (rejected) { p.stderr.emit("data", "HTTP 422: Unprocessable Entity (Line could not be resolved)"); p.emit("close", 1); }
      else { p.stdout.emit("data", "{}"); p.emit("close", 0); }
    });
    return p;
  }) as unknown as typeof spawn;
  syncBuiltinESMExports();
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (...a: unknown[]) => { warnings.push(a.join(" ")); };
  ctx.after(() => {
    childProcess.spawn = spawn; syncBuiltinESMExports();
    console.warn = warn;
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(home, { recursive: true, force: true });
  });

  const { postInlineSuggestionsOnPr } = await import("../core/review.ts");
  const repo = "acme/shop";
  const target = (files: string[]) => ({
    pr: { number: 3, url: "https://github.com/acme/shop/pull/3", headRefOid: "a".repeat(40) },
    review: { findings: files.map((file, i) => ({ file, line: 10 + i, title: `Finding in ${file}`, severity: "medium", detail: `Detail for ${file}.`, suggestion: "x = 1" })) },
  });
  const post = (files: string[]) => postInlineSuggestionsOnPr(target(files) as unknown as Parameters<typeof postInlineSuggestionsOnPr>[0], repo, { agentPrompts: false });
  const reviews = () => calls.filter((a) => a.some((x) => x.endsWith("/reviews")));
  const prComments = () => calls.filter((a) => a[0] === "pr" && a[1] === "comment");
  const reset = () => { calls.length = 0; warnings.length = 0; };

  // Every comment placeable: one review, nothing else.
  reset();
  let res = await post(["a.js", "b.js"]);
  assert.equal(res.mode, "inline_review");
  assert.equal(reviews().length, 1);
  assert.ok(reviews()[0].includes(`commit_id=${"a".repeat(40)}`), "pinned to the head commit");
  assert.equal(prComments().length, 0);
  ctx.diagnostic("a placeable batch is one review");

  // One comment GitHub can't place: the batch fails (pinned, then unpinned), the good ones post on their own, and only
  // the rejected one goes into the PR comment.
  reset();
  res = await post(["a.js", "bad.js", "b.js"]);
  assert.equal(res.mode, "mixed");
  assert.equal(res.posted, 3);
  const single = reviews().filter((a) => a.filter((x) => x.startsWith("comments[][path]=")).length === 1);
  const posted = single.filter((a) => !a.includes("comments[][path]=bad.js")).map((a) => a.find((x) => x.startsWith("comments[][path]=")));
  assert.deepEqual(posted, ["comments[][path]=a.js", "comments[][path]=b.js"]);
  assert.equal(reviews().length, 2 + 2 + 2, "batch twice, each good comment once, the bad one pinned and unpinned");
  assert.equal(prComments().length, 1);
  const body = prComments()[0][prComments()[0].indexOf("--body") + 1];
  assert.ok(body.includes("bad.js:L11") && !body.includes("a.js:L10") && !body.includes("b.js:L12"), "the PR comment carries only the rejected finding");
  assert.ok(body.startsWith("<!-- codeotter:suggestion-comment -->"));
  assert.ok(warnings.some((w) => w.includes("Line could not be resolved") && w.includes("bad.js:11")), "GitHub's error is logged");
  ctx.diagnostic("a rejected batch is retried per comment; only rejected comments fall back");

  // Nothing placeable: every finding in one PR comment.
  reset();
  res = await post(["bad.js"]);
  assert.equal(res.mode, "pr_comment_fallback");
  assert.equal(reviews().length, 2, "a single comment is not retried on its own again");
  assert.equal(prComments().length, 1);
  ctx.diagnostic("a lone rejected comment falls back after the pinned and unpinned tries");
});
