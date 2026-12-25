// System One request size: context characters and question batching.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("System One: context size setting, one compact retry, question batching", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-s1-context-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  delete process.env.TYPESAFE_API_KEY;
  const realFetch = globalThis.fetch;
  const HOSTED = "https://api.typesafe.ai/v1/systemone";
  const states: Record<string, unknown>[] = [];
  const sent: { url: string; questions: number }[] = [];
  let reject = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url !== HOSTED && url !== "http://127.0.0.1:5997/v1/systemone") throw new Error(`unexpected fetch ${url}`);
    const body = JSON.parse(String(init?.body)) as { state: Record<string, unknown>; questions: Record<string, { type: string }> };
    states.push(body.state);
    sent.push({ url, questions: Object.keys(body.questions).length });
    if (states.length <= reject) return new Response(JSON.stringify({ detail: { error_type: "max_tokens_exceeded" } }), { status: 400 });
    const answers = Object.fromEntries(Object.entries(body.questions).map(([k, q]) => [k, q.type === "score" ? { score: 3 } : { noul: 0.8 }]));
    return new Response(JSON.stringify({ answers }), { status: 200, headers: { "content-type": "application/json" } });
  };
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { SETTINGS_PAGES } = await import("../core/settings-pages.ts");
  const { s1Config, s1ConfigFrom } = await import("../core/models.ts");
  const { s1Questions, scoreWithSystemOne } = await import("../core/engines.ts");
  const { sidecars } = await import("../core/local-models.net.ts");
  type LocalModel = import("../core/local-models.net.ts").LocalModel;
  type S1Progress = import("../core/engines.ts").S1Progress;

  const save = SETTINGS_PAGES.model.save;
  assert.ok(save);
  await save({ s1: { provider: "jev", model: "jev-latest", baseUrl: "", apiKey: "ts-test", contextChars: "" } });
  assert.equal((await s1Config()).contextChars, undefined);
  await save({ s1: { provider: "jev", model: "jev-latest", baseUrl: "", apiKey: "", contextChars: "5000" } });
  const c = await s1Config();
  assert.equal(c.contextChars, 5000);
  assert.equal(c.apiKey, "ts-test");
  ctx.diagnostic("empty keeps the default; a saved context size reaches s1Config, the key is kept");

  const files = Array.from({ length: 40 }, (_, i) => `src/f${i}.ts`);
  const diff = files.map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1,1 +1,40 @@\n ctx\n${Array.from({ length: 40 }, (_, j) => `+export const v${j} = "${"x".repeat(40)}";`).join("\n")}\n`).join("");
  const pr = { url: "https://github.com/acme/api/pull/9", number: 9, title: "Big change", body: "Lots of files", author: { login: "dev" }, baseRefName: "main", headRefName: "big", changedFiles: files.length, additions: 1600, deletions: 0, files: files.map((path) => ({ path, additions: 40, deletions: 0 })) };

  const ok = await scoreWithSystemOne(pr, diff, c, null, null, null);
  assert.equal(states.length, 1);
  assert.equal(sent[0].url, HOSTED);
  const full = states[0] as { diff: string };
  assert.ok(diff.length > 60000 && full.diff.length <= 5000 + 2000, `diff sized to the context size, got ${full.diff.length}`);
  assert.equal(ok.scores.quality, 75);
  ctx.diagnostic("the configured context size bounds the diff sent to the hosted model");

  const plain = { ...c, contextChars: undefined };
  states.length = 0;
  reject = 1;
  const retried = await scoreWithSystemOne(pr, diff, plain, null, null, null);
  assert.equal(states.length, 2, "one retry");
  assert.ok((states[0].diff as string).length > 60000, "the first request sends the default diff budget");
  assert.ok(typeof states[1].pull_request === "string" && !("diff" in states[1]), "the retry sends the compact digest");
  assert.ok((states[1].pull_request as string).length <= 12000);
  assert.ok(JSON.stringify(states[1]).length < JSON.stringify(states[0]).length / 4);
  assert.equal(retried.scores.quality, 75);
  ctx.diagnostic("max_tokens_exceeded is retried once with changeDigest");

  states.length = 0;
  reject = 5;
  await assert.rejects(scoreWithSystemOne(pr, diff, plain, null, null, null), /System One model jev\/jev-latest failed: TypeSafe Jev 400: .*max_tokens_exceeded/);
  assert.equal(states.length, 2, "no second retry");
  ctx.diagnostic("a second max_tokens_exceeded fails the review with the model's error");

  reject = 0;
  sent.length = 0;
  const smallPr = { ...pr, changedFiles: 1, additions: 1, files: [{ path: "src/api.ts", additions: 1, deletions: 0 }] };
  const smallDiff = "diff --git a/src/api.ts b/src/api.ts\n--- a/src/api.ts\n+++ b/src/api.ts\n@@ -1,1 +1,2 @@\n ctx\n+export const v2 = 1;\n";
  const progress: S1Progress[] = [];
  const onPartial = (p: S1Progress) => progress.push(p);
  const hosted = s1ConfigFrom({ provider: "jev", apiKey: "ts-test" });
  const total = Object.keys(s1Questions(hosted, null).questions).length;
  const typed = await scoreWithSystemOne(smallPr, smallDiff, hosted, null, onPartial, null);
  assert.deepEqual(sent, [{ url: HOSTED, questions: total }]);
  assert.equal(typed.scores.quality, 75);
  assert.ok(progress.length >= 1 && progress.at(-1)?.done);
  ctx.diagnostic(`hosted: one request with all ${total} questions, progress still reported`);

  sent.length = 0;
  progress.length = 0;
  const local = { id: "laya-batch", kind: "s1", label: "Laya", maxQuestions: 8, contextChars: 4000 } as unknown as LocalModel;
  Object.assign(sidecars.s1, { id: local.id, starting: Promise.resolve(5997) });
  const laya = { provider: "laya", local, model: "laya", baseUrl: "", apiKey: "", contextChars: 4000, enabled: true };
  const localTotal = Object.keys(s1Questions(laya, null).questions).length;
  await scoreWithSystemOne(smallPr, smallDiff, laya, null, onPartial, null);
  assert.ok(sent.length > 1 && sent.every((r) => r.questions <= 8), `local requests are chunked, got ${sent.map((r) => r.questions).join(",")}`);
  assert.equal(sent.reduce((n, r) => n + r.questions, 0), localTotal);
  assert.ok(progress.filter((p) => !p.done).length >= sent.length);
  ctx.diagnostic("local: chunked within maxQuestions, progress per chunk");
});
