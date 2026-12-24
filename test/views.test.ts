// Server-rendered pages escape everything that comes from a pull request, a model or a git server.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ReviewRecord } from "../core/review.ts";

test("server-rendered pages escape untrusted text", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-views-"));
  mkdirSync(join(home, "scores"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PB_URL: "", CODEOTTER_UPDATE_CHECK: "0", REPO: "acme/shop", GH_TOKEN: "test-token" });
  const { spawn } = childProcess;
  const open = [{ number: 8, title: "<x-evil-open-title>", author: { login: "<x-evil-open-author>" }, url: 'https://github.com/acme/shop/pull/8"><x-evil-open-url>', additions: 2, deletions: 1, changedFiles: 1, headRefName: "f", baseRefName: "main", body: "" }];
  childProcess.spawn = ((bin: string, args: string[]) => {
    assert.equal(bin, "gh", "only gh is spawned");
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    const list = args[0] === "pr" && args[1] === "list";
    process.nextTick(() => { if (list) p.stdout.emit("data", JSON.stringify(open)); p.emit("close", list ? 0 : 1); });
    return p;
  }) as unknown as typeof spawn;
  syncBuiltinESMExports();
  ctx.after(() => {
    childProcess.spawn = spawn; syncBuiltinESMExports();
    rmSync(home, { recursive: true, force: true });
  });
  const { esc, renderHome, renderScore } = await import("../core/views.ts");
  const { store } = await import("../core/store.net.ts");

  assert.equal(esc(`<a href="x">Tom & Jerry</a>`), "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&lt;/a&gt;");
  assert.equal(esc("&lt;"), "&amp;lt;", "already-escaped text is escaped again");
  assert.deepEqual([esc(null), esc(undefined), esc(0), esc(42)], ["", "", "0", "42"]);
  ctx.diagnostic("esc: & < > \" escaped, null and undefined empty, numbers as text");

  const record = {
    pr: {
      number: 7, url: "https://github.com/acme/shop/pull/7", title: "<x-evil-title> & co", body: "", author: { login: "<x-evil-author>" },
      headRefName: "feat/<x-evil-head>", baseRefName: 'main"<x-evil-base>', additions: 3, deletions: 1, changedFiles: 1,
      files: [{ path: "src/<x-evil-path>.ts", additions: 3, deletions: 1 }],
    },
    blast: { score: 30, files: 1, lines: 4, dirs: 1, hotspots: ["<x-evil-hotspot>"], testFiles: 0, outsideCallers: 0, outsideFiles: 0 },
    review: {
      summary: "<x-evil-summary>", verdict: "request_changes",
      scores: { quality: 50, correctness_risk: 40, test_coverage: 30, readability: 60, pr_hygiene: 70 },
      findings: [
        { file: "src/<x-evil-file>.ts", line: 3, severity: "high", title: "<x-evil-finding>", detail: '"><x-evil-detail>' },
        { file: "src/a.ts", severity: "nit", title: "<x-evil-nit>", detail: "n" },
      ],
      walkthrough: [{ file: "src/<x-evil-cohort>/a.ts", change: "<x-evil-change>" }],
    },
    gates: [{ id: "g", label: "<x-evil-gate>", yes: 0.5, pass: false, mode: "block" }],
    at: new Date().toISOString(),
  } as unknown as ReviewRecord;
  const injected = (html: string) => [...html.matchAll(/<x-evil[\w-]*/g)].map((m) => m[0]);

  const score = renderScore(record);
  assert.deepEqual(injected(score), [], "no element from review data survives");
  for (const name of ["title", "author", "head", "base", "path", "hotspot", "summary", "finding", "detail", "nit", "cohort", "change", "gate"]) assert.ok(score.includes(`&lt;x-evil-${name}&gt;`), `${name} is shown escaped`);
  const hostileUrl = renderScore({ ...record, pr: { ...record.pr, url: 'https://github.com/acme/shop/pull/7"><x-evil-url>' } });
  assert.deepEqual(injected(hostileUrl), [], "a pull request URL cannot close its href");
  assert.ok(hostileUrl.includes('href="https://github.com/acme/shop/pull/7&quot;&gt;&lt;x-evil-url&gt;"'));
  ctx.diagnostic("renderScore: title, author, branches, files, summary, findings, walkthrough, hotspots, gates and the PR link escaped");

  await store.put(record);
  const page = await renderHome({ role: "owner" });
  assert.ok(page.includes("&lt;x-evil-title&gt; &amp; co"), "the stored review is listed, escaped");
  assert.ok(page.includes("&lt;x-evil-open-title&gt;") && page.includes("&lt;x-evil-open-author&gt;"), "the open pull request is listed, escaped");
  assert.deepEqual(injected(page), [], "nothing from stored reviews or the git server becomes markup");
  assert.ok(page.includes(`href="/score?pr=${encodeURIComponent(record.pr.url)}"`));
  ctx.diagnostic("renderHome: stored reviews and open pull requests from the git server escaped, including the open PR link");
});
