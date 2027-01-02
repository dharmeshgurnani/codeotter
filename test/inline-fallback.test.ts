// GitHub inline suggestions and their fallback.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

type Sent = { commit_id?: string; comments?: { path: string; line?: number; start_line?: number; body: string }[] };
const sentBody = (args: string[]): Sent => (args.includes("--input") ? JSON.parse(readFileSync(args[args.indexOf("--input") + 1], "utf8")) : {});

test("inline suggestions fall back per comment, not per review", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-inline-fallback-"));
  const saved = { CODEOTTER_HOME: process.env.CODEOTTER_HOME, CODEOTTER_UPDATE_CHECK: process.env.CODEOTTER_UPDATE_CHECK, GH_TOKEN: process.env.GH_TOKEN, PB_URL: process.env.PB_URL };
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", GH_TOKEN: "test-token" });
  delete process.env.PB_URL;
  const { spawn } = childProcess;
  const calls: string[][] = [];
  childProcess.spawn = ((bin: string, args: string[]) => {
    assert.equal(bin, "gh", "only gh is spawned");
    calls.push([...args, JSON.stringify(sentBody(args))]);
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    const review = args.some((a) => a.endsWith("/reviews"));
    const error = !review ? "" : sentBody(args).comments?.some((c) => c.path === "bad.js") ? "HTTP 422: Unprocessable Entity (Line could not be resolved)" : sentBody(args).comments?.some((c) => c.path === "limit.js") ? "HTTP 403: You have exceeded a secondary rate limit" : "";
    process.nextTick(() => {
      if (error) { p.stderr.emit("data", error); p.emit("close", 1); }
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
  const sent = (a: string[]): Sent => JSON.parse(a.at(-1) || "{}");
  const sentPaths = (a: string[]) => (sent(a).comments || []).map((c) => c.path);
  const reviews = () => calls.filter((a) => a.some((x) => x.endsWith("/reviews")));
  const prComments = () => calls.filter((a) => a[0] === "pr" && a[1] === "comment");
  const reset = () => { calls.length = 0; warnings.length = 0; };

  reset();
  let res = await post(["a.js", "b.js"]);
  assert.equal(res.mode, "inline_review");
  assert.equal(reviews().length, 1);
  assert.deepEqual(sentPaths(reviews()[0]), ["a.js", "b.js"], "every comment goes in one JSON body");
  assert.ok(sent(reviews()[0]).commit_id === "a".repeat(40), "pinned to the head commit");
  assert.equal(prComments().length, 0);
  ctx.diagnostic("a placeable batch is one review");

  reset();
  res = await post(["a.js", "bad.js", "b.js"]);
  assert.equal(res.mode, "mixed");
  assert.equal(res.posted, 3);
  const single = reviews().filter((a) => sentPaths(a).length === 1);
  const posted = single.map(sentPaths).filter((p) => p[0] !== "bad.js").map((p) => p[0]);
  assert.deepEqual(posted, ["a.js", "b.js"]);
  assert.equal(reviews().length, 2 + 3, "batch pinned and unpinned, then each comment once");
  assert.ok(single.every((a) => sent(a).commit_id === "a".repeat(40)), "per-comment reviews are pinned");
  assert.equal(prComments().length, 1);
  const body = prComments()[0][prComments()[0].indexOf("--body") + 1];
  assert.ok(body.includes("bad.js:L11") && !body.includes("a.js:L10") && !body.includes("b.js:L12"), "the PR comment carries only the rejected finding");
  assert.ok(body.startsWith("<!-- codeotter:suggestion-comment -->"));
  assert.ok(warnings.some((w) => w.includes("Line could not be resolved") && w.includes("bad.js:11")), "GitHub's error is logged");
  ctx.diagnostic("a rejected batch is retried per comment; only rejected comments fall back");

  reset();
  res = await post(["bad.js"]);
  assert.equal(res.mode, "pr_comment_fallback");
  assert.equal(reviews().length, 2, "a single comment is not retried on its own again");
  assert.equal(prComments().length, 1);
  ctx.diagnostic("a lone rejected comment falls back after the pinned and unpinned tries");

  reset();
  res = await post(["a.js", "limit.js", "b.js"]);
  assert.equal(res.mode, "pr_comment_fallback");
  assert.equal(reviews().length, 1, "no further review writes after a rate limit");
  assert.equal(prComments().length, 1, "at most one write after the failure");
  ctx.diagnostic("a rate-limited batch is not fanned out");

  reset();
  res = await post(["a.js", "bad.js", "limit.js", "b.js"]);
  assert.equal(res.mode, "mixed");
  assert.equal(reviews().length, 2 + 3, "batch twice, then a.js, bad.js and limit.js; b.js is not tried");
  const fallback = prComments()[0][prComments()[0].indexOf("--body") + 1];
  assert.ok(["bad.js:L11", "limit.js:L12", "b.js:L13"].every((s) => fallback.includes(s)) && !fallback.includes("a.js:L10"));
  ctx.diagnostic("a rate limit mid fan-out sends the remaining comments to the PR comment");

  const readme = "Run:\n```sh\nnpm test\n```";
  const fenced = (files: string[]) => postInlineSuggestionsOnPr({ ...target(files), review: { findings: target(files).review.findings.map((f) => ({ ...f, startLine: f.line, suggestion: readme })) } } as unknown as Parameters<typeof postInlineSuggestionsOnPr>[0], repo, { agentPrompts: false });
  const block = `\`\`\`\`suggestion\n${readme}\n\`\`\`\``;
  reset();
  await fenced(["README.md"]);
  const inline = sent(reviews()[0]).comments?.[0]?.body;
  assert.ok(inline?.endsWith(block), "the inline suggestion fence is longer than any backtick run inside it");
  reset();
  await fenced(["bad.js"]);
  assert.ok(prComments()[0][prComments()[0].indexOf("--body") + 1].endsWith(block), "so is the fallback comment's");
  reset();
  await postInlineSuggestionsOnPr({ ...target([]), review: { findings: [{ ...target(["a.js"]).review.findings[0], suggestion: "x = 1\ny = 2" }, { ...target(["b.js"]).review.findings[0], startLine: 8, suggestion: "x = 1\ny = 2" }] } } as unknown as Parameters<typeof postInlineSuggestionsOnPr>[0], repo, { agentPrompts: false });
  const [unknown, ranged] = sent(reviews()[0]).comments || [];
  assert.ok(unknown.body?.endsWith("```\nx = 1\ny = 2\n```") && !unknown.body.includes("```suggestion"), "several lines without a range are shown, not offered as a commit");
  assert.ok(ranged.body?.endsWith("```suggestion\nx = 1\ny = 2\n```"));
  assert.deepEqual([ranged.start_line, ranged.line], [8, 10]);
  ctx.diagnostic("a suggestion of several lines is committable only with its range");
  const { formatReviewComment } = await import("../core/comments.ts");
  const comment = formatReviewComment({ pr: { url: target([]).pr.url, number: 3, title: "t", author: { login: "dev" }, baseRefName: "main", headRefName: "f", changedFiles: 1, additions: 1, deletions: 0, files: [] }, blast: { score: 1, files: 1, lines: 1, dirs: 1, hotspots: [], testFiles: 0, outsideCallers: 0, outsideFiles: 0 }, review: { summary: "s", verdict: "comment", scores: { quality: 80, correctness_risk: 10, test_coverage: 50, readability: 80, pr_hygiene: 80 }, findings: [{ file: "README.md", line: 4, title: "Docs", severity: "low", detail: "d", suggestion: readme }], walkthrough: [] } } as unknown as Parameters<typeof formatReviewComment>[0]);
  assert.ok(comment.includes(block), "and the review comment's");
  ctx.diagnostic("suggestions containing ``` get a longer fence everywhere they are posted");
});
