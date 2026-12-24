// Model list and GitHub manifest calls refuse redirects and time out.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("outbound calls refuse redirects", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-outbound-redirects-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), REPO: "acme/api", CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  const realFetch = globalThis.fetch;
  const seen: { url: string; redirect?: RequestInit["redirect"]; timed: boolean }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    seen.push({ url, redirect: init.redirect, timed: init.signal instanceof AbortSignal });
    if (url.includes("/app-manifests/")) return new Response("{}", { status: 422 });
    return Response.json({ data: [{ id: "m-1" }], models: ["m-2"] });
  }) as typeof fetch;
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { listModels } = await import("../core/providers.ts");
  const { app } = await import("../core/app.http.ts");
  await listModels("anthropic", { provider: "anthropic", baseUrl: "https://api.anthropic.test", apiKey: "k" });
  await listModels("openai", { provider: "openai", baseUrl: "https://api.openai.test/v1", apiKey: "k" });
  await listModels("s1-typesafe", { provider: "jev", baseUrl: "https://api.typesafe.test", apiKey: "k" });
  await listModels("s1-openrouter", { provider: "jev_openrouter", baseUrl: "https://openrouter.test/api", apiKey: "k" });
  assert.equal(seen.length, 4);
  assert.ok(seen.every((s) => s.redirect === "error" && s.timed), JSON.stringify(seen));
  ctx.diagnostic("model lists refuse redirects, so a key is never forwarded to another origin");

  seen.length = 0;
  const res = await app.request("/github/manifest/callback?state=s1&code=abc", { headers: { cookie: "pr_manifest=s1" } });
  assert.equal(res.status, 302);
  assert.match(res.headers.get("location") || "", /GitHub%20rejected%20the%20app%20manifest%20\(422\)/);
  assert.deepEqual(seen.map((s) => [s.redirect, s.timed]), [["error", true]]);
  seen.length = 0;
  const { guardedFetch } = await import("../core/outbound.net.ts");
  await guardedFetch("github:token", "GitHub", "https://api.github.test/user", { signal: AbortSignal.timeout(1000) });
  await guardedFetch("github:token", "GitHub", "https://api.github.test/user", { redirect: "manual" });
  assert.deepEqual(seen.map((s) => s.redirect), ["error", "manual"]);
  ctx.diagnostic("guardedFetch refuses redirects when the caller says nothing");
  ctx.diagnostic("the GitHub App manifest conversion refuses redirects and has a timeout");
});
