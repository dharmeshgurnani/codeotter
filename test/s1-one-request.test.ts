// System One question batching: one request for hosted models, chunks for local ones.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("hosted System One gets every question in one request", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-s1-batch-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  delete process.env.TYPESAFE_API_KEY;
  const realFetch = globalThis.fetch;
  const sent: { url: string; questions: number }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url !== "https://api.typesafe.ai/v1/systemone" && url !== "http://127.0.0.1:5997/v1/systemone") throw new Error(`unexpected fetch ${url}`);
    const body = JSON.parse(String(init?.body)) as { questions: Record<string, { type: string }> };
    sent.push({ url, questions: Object.keys(body.questions).length });
    const answers = Object.fromEntries(Object.entries(body.questions).map(([k, q]) => [k, q.type === "score" ? { score: 3 } : { noul: 0.8 }]));
    return new Response(JSON.stringify({ answers }), { status: 200, headers: { "content-type": "application/json" } });
  };
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { s1ConfigFrom } = await import("../core/models.ts");
  const { s1Questions, scoreWithSystemOne } = await import("../core/engines.ts");
  const { sidecars } = await import("../core/local-models.net.ts");
  type LocalModel = import("../core/local-models.net.ts").LocalModel;
  type S1Progress = import("../core/engines.ts").S1Progress;

  const pr = { url: "https://github.com/acme/api/pull/4", number: 4, title: "Add endpoint", body: "Adds /v2", author: { login: "dev" }, baseRefName: "main", headRefName: "feat", changedFiles: 1, additions: 1, deletions: 0, files: [{ path: "src/api.ts", additions: 1, deletions: 0 }] };
  const diff = "diff --git a/src/api.ts b/src/api.ts\n--- a/src/api.ts\n+++ b/src/api.ts\n@@ -1,1 +1,2 @@\n ctx\n+export const v2 = 1;\n";
  const progress: S1Progress[] = [];
  const onPartial = (p: S1Progress) => progress.push(p);

  const hosted = s1ConfigFrom({ provider: "jev", apiKey: "ts-test" });
  const total = Object.keys(s1Questions(hosted, null).questions).length;
  const typed = await scoreWithSystemOne(pr, diff, hosted, null, onPartial, null);
  assert.deepEqual(sent, [{ url: "https://api.typesafe.ai/v1/systemone", questions: total }]);
  assert.equal(typed.scores.quality, 75);
  assert.ok(progress.length >= 1 && progress.at(-1)?.done);
  ctx.diagnostic(`hosted: one request with all ${total} questions, progress still reported`);

  sent.length = 0;
  progress.length = 0;
  const local = { id: "laya-batch", kind: "s1", label: "Laya", maxQuestions: 8, contextChars: 4000 } as unknown as LocalModel;
  Object.assign(sidecars.s1, { id: local.id, starting: Promise.resolve(5997) });
  const laya = { provider: "laya", local, model: "laya", baseUrl: "", apiKey: "", contextChars: 4000, enabled: true };
  const localTotal = Object.keys(s1Questions(laya, null).questions).length;
  await scoreWithSystemOne(pr, diff, laya, null, onPartial, null);
  assert.ok(sent.length > 1 && sent.every((r) => r.questions <= 8), `local requests are chunked, got ${sent.map((r) => r.questions).join(",")}`);
  assert.equal(sent.reduce((n, r) => n + r.questions, 0), localTotal);
  assert.ok(progress.filter((p) => !p.done).length >= sent.length);
  ctx.diagnostic("local: chunked within maxQuestions, progress per chunk");
});
