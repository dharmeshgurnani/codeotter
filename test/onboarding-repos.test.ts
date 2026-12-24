// Onboarding repository saves validate like Manage repositories and clean up removed repositories.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("onboarding save-repos", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-onboarding-repos-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => { throw new Error(`unexpected fetch ${String(input)}`); }) as typeof fetch;
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { app } = await import("../core/app.http.ts");
  const { store } = await import("../core/store.net.ts");
  const { openPrs } = await import("../core/git.ts");
  const save = (repos: unknown) => app.request("/api/onboarding/save-repos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ repos }) });

  await store.setSetting("repos", ["acme/api", "acme/old"]);
  await store.setSetting("access", { u1: ["acme/api", "acme/old"] });
  await store.setSetting("invites", [{ id: "i1", provider: "github", pb: "github", login: "dev", role: "developer", repos: ["acme/old"] }]);
  await store.setSetting("repoSettings", { "acme/api": { learnings: ["a"] }, "acme/old": { learnings: ["b"] } });
  await store.setSetting("guides", { "acme/old": { use: true } });
  await store.setSetting("learned:acme/old", { signals: [], rules: {}, error: "kept" });

  for (const bad of [["acme/api", "--repo=evil"], ["acme/api", "acme/api;rm -rf"], ["../x"]]) {
    const res = await save(bad);
    assert.notEqual(res.status, 200, JSON.stringify(bad));
  }
  assert.deepEqual(await store.getSetting("repos"), ["acme/api", "acme/old"]);
  ctx.diagnostic("values that are not owner/name are refused and nothing is stored");

  const res = await save(["acme/api", "https://github.com/acme/web"]);
  assert.equal(res.status, 200, await res.text());
  assert.deepEqual(await store.getSetting("repos"), ["acme/api", "acme/web"]);
  assert.deepEqual(await store.getSetting("access"), { u1: ["acme/api"] });
  assert.deepEqual((await store.getSetting("invites"))?.[0]?.repos, []);
  assert.deepEqual(Object.keys((await store.getSetting("repoSettings")) || {}), ["acme/api"]);
  assert.deepEqual(await store.getSetting("guides"), {});
  assert.deepEqual(await store.getSetting("learned:acme/old"), { signals: [], rules: {} });
  ctx.diagnostic("repository URLs are cleaned and a removed repository loses its access, invites, settings, guides and learned rules");

  assert.deepEqual(await openPrs("--repo=evil"), []);
  await assert.rejects(openPrs("acme/api;x", { strict: true }), /Invalid repository/);
  ctx.diagnostic("openPrs never passes an invalid repository to gh");
});
