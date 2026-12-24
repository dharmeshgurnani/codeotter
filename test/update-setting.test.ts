// store.updateSetting reads and writes one setting under the settings lock.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("updateSetting", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-update-setting-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath) });
  delete process.env.PB_URL;
  ctx.after(() => rmSync(home, { recursive: true, force: true }));
  const { store } = await import("../core/store.net.ts");

  const urls = Array.from({ length: 20 }, (_, i) => `https://github.com/acme/app/pull/${i + 1}`);
  await Promise.all(urls.map((u) => store.updateSetting("autoReviewed", (r) => ({ ...(r || {}), [u]: "a".repeat(40) }))));
  assert.deepEqual(Object.keys((await store.getSetting("autoReviewed")) || {}).sort(), [...urls].sort());
  ctx.diagnostic("concurrent updates of one setting all land");

  const before = await store.getSetting("autoReviewed");
  const same = await store.updateSetting("autoReviewed", (r) => r);
  assert.deepEqual(same, before);
  assert.equal(await store.updateSetting("commandsSeen", (r) => r), null);
  assert.equal(await store.getSetting("commandsSeen"), null);
  ctx.diagnostic("an unchanged value is returned and not written");
});
