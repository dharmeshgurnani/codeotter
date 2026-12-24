// Onboarding model saves keep stored keys and reject what the Model provider page rejects.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("onboarding save-models", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-onboarding-models-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => { throw new Error(`unexpected fetch ${String(input)}`); }) as typeof fetch;
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { app } = await import("../core/app.http.ts");
  const { store } = await import("../core/store.net.ts");
  const save = (body: unknown) => app.request("/api/onboarding/save-models", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  await store.setSetting("llm", { provider: "anthropic", model: "claude-sonnet-5-5", apiKey: "llm-key", baseUrl: "" });
  await store.setSetting("s1", { provider: "jev", model: "jev-latest", apiKey: "s1-key", baseUrl: "", contextChars: 50000 });
  const again = await save({ s1: { provider: "jev", apiKey: "", baseUrl: "" }, llm: { provider: "anthropic", model: "claude-sonnet-5-5", apiKey: "", baseUrl: "" } });
  assert.equal(again.status, 200, await again.text());
  assert.equal((await store.getSetting("llm"))?.apiKey, "llm-key");
  assert.deepEqual(await store.getSetting("s1"), { provider: "jev", model: "jev-latest", baseUrl: "", apiKey: "s1-key", contextChars: 50000 });
  ctx.diagnostic("saving step 2 again with blank keys keeps the stored keys");

  const typed = await save({ llm: { provider: "anthropic", model: "claude-sonnet-5-5", apiKey: "new-key", baseUrl: "" } });
  assert.equal(typed.status, 200);
  assert.equal((await store.getSetting("llm"))?.apiKey, "new-key");
  const moved = await save({ llm: { provider: "openai", model: "gpt-5", apiKey: "", baseUrl: "" } });
  assert.equal(moved.status, 200);
  assert.equal((await store.getSetting("llm"))?.apiKey, "");
  ctx.diagnostic("a typed key replaces the stored one; another provider never inherits it");

  const before = await store.getSetting("s1");
  for (const body of [{ s1: { provider: "nope", apiKey: "k" } }, { s1: { provider: "custom", apiKey: "k", baseUrl: "" } }, { llm: { provider: "nope", model: "m" } }]) {
    const res = await save(body);
    assert.notEqual(res.status, 200, JSON.stringify(body));
  }
  assert.deepEqual(await store.getSetting("s1"), before);
  assert.equal((await store.getSetting("llm"))?.provider, "openai");
  ctx.diagnostic("unknown providers and a custom endpoint without a base URL are refused");
});
