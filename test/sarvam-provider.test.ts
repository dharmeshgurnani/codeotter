// Sarvam Token Factory as a language model and System One provider.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

type Json = Record<string, unknown>;

test("sarvam: chat request, model list and System One wire", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-sarvam-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  delete process.env.SARVAM_API_KEY;
  const sent: { url: string; auth: string; body: Json }[] = [];
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init.body === "string" && init.body ? (JSON.parse(init.body) as Json) : {};
    sent.push({ url, auth: new Headers(init.headers).get("authorization") || "", body });
    if (url === "https://api.sarvam.ai/v2/chat/completions") return ok({ choices: [{ message: { content: "hi" } }], usage: { prompt_tokens: 5, completion_tokens: 1 } });
    if (url === "https://api.sarvam.ai/v2/models") return ok({ object: "list", data: [{ id: "sarvam-105b", type: "chat" }, { id: "sarvam-prism", type: "decision" }, { id: "clef", type: "decision" }, { id: "embeddinggemma-2", type: "embedding" }, { id: "glm5.3" }] });
    if (url === "https://api.sarvam.ai/v2/systemone") {
      const questions = body.questions as Record<string, { type: string }>;
      return ok({ model: body.model, answers: Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, q.type === "score" ? { type: "score", score: 3, confidence: 0.9 } : { type: "noul", noul: 0.9 }])), usage: { input_tokens: 10, output_tokens: 0 } });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { PROVIDERS, S1_PROVIDERS, SARVAM_ICON, listModels, modelIcon, providerIcon } = await import("../core/providers.ts");
  const { askModel, askSystemOne, s1ConfigFrom } = await import("../core/models.ts");
  const { resolveModelConfig } = await import("../tui/codeotter.ts");

  const cli = resolveModelConfig({ provider: "sarvam" });
  assert.equal(PROVIDERS.sarvam.baseUrl, cli.baseUrl);
  assert.equal(PROVIDERS.sarvam.models[0], cli.model);
  assert.equal(cli.keyEnv, "SARVAM_API_KEY");
  ctx.diagnostic("the server and the CLI agree on base URL, default model and key variable");

  assert.equal(SARVAM_ICON, "https://assets.sarvam.ai/assets/brand/sarvam_logo_pack/logomark-dark.svg");
  assert.equal(providerIcon("sarvam"), SARVAM_ICON);
  assert.equal(modelIcon("sarvam-105b"), SARVAM_ICON);
  assert.equal(modelIcon("sarvam-prism", "sarvam"), SARVAM_ICON);
  ctx.diagnostic("the provider and Sarvam's own models show Sarvam's official mark");

  const reply = await askModel("x", { provider: "sarvam", api: "openai", baseUrl: PROVIDERS.sarvam.baseUrl, model: "glm5.3", apiKey: "sk-test", source: "settings" });
  assert.equal(reply, "hi");
  const chat = sent.find((s) => s.url.endsWith("/chat/completions"));
  assert.ok(chat);
  assert.equal(chat.auth, "Bearer sk-test");
  assert.equal(chat.body.max_tokens, 16000, "Sarvam defaults glm5.3 to 2048 output tokens, so max_tokens is sent");
  assert.equal(chat.body.max_completion_tokens, undefined);
  ctx.diagnostic("chat completions go to /v2 with a bearer key and an explicit max_tokens");

  const models = await listModels("openai", { provider: "sarvam", baseUrl: PROVIDERS.sarvam.baseUrl, apiKey: "sk-test" });
  assert.deepEqual(models.map((m) => m.value), ["glm5.3", "sarvam-105b"]);
  ctx.diagnostic("the model list keeps chat models and drops decision and embedding models");

  const s1 = s1ConfigFrom({ provider: "sarvam", apiKey: "sk-test" });
  assert.equal(s1.model, S1_PROVIDERS.sarvam.models[0]);
  assert.equal(s1.contextChars, 60000);
  assert.ok(s1.enabled);
  const answers = await askSystemOne({ document: "adds two numbers" }, { ok: { type: "noul", instructions: "Describes addition." }, quality: { type: "score", instructions: "Rate it.", criteria: ["bad", "ok", "good"] } }, s1);
  const call = sent.find((s) => s.url.endsWith("/systemone"));
  assert.ok(call);
  assert.equal(call.url, "https://api.sarvam.ai/v2/systemone", "a base URL ending in a version is not given another /v1");
  assert.equal(call.auth, "Bearer sk-test");
  assert.deepEqual(Object.keys(call.body).sort(), ["model", "questions", "state"]);
  for (const q of Object.values(call.body.questions as Record<string, Json>)) assert.ok(Object.keys(q).every((k) => ["type", "instructions", "criteria"].includes(k)), "Sarvam refuses any other question key");
  assert.equal((call.body.questions as Record<string, Json>).ok.type, "noul");
  assert.equal(answers.ok.noul, 0.9);
  assert.equal(answers.quality.score, 3);
  ctx.diagnostic("System One posts state + questions to /v2/systemone and reads noul and score answers");
});
