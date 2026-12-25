// JSON-file store: review files never collide across repositories, reviews saved under the old names stay readable, and setting updates run under a lock.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("JSON-file store: review file names and setting updates",async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-review-files-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath) });
  delete process.env.PB_URL;
  ctx.after(() => rmSync(home, { recursive: true, force: true }));
  const { store, SCORES } = await import("../core/store.net.ts");
  type Review = Parameters<typeof store.put>[0];
  const review = (url: string, title: string) => ({ pr: { url, number: 1, title }, review: { verdict: "comment", scores: { quality: 50 }, findings: [] }, blast: { score: 1 }, at: "2026-12-01T00:00:00Z" }) as unknown as Review;

  const a = "https://github.com/a-b/c/pull/1", b = "https://github.com/a/b-c/pull/1";
  mkdirSync(SCORES, { recursive: true });
  writeFileSync(join(SCORES, "acme-api-pull-7.json"), JSON.stringify(review("https://github.com/acme/api/pull/7", "old name")));
  writeFileSync(join(SCORES, "a-b-c-pull-1.json"), JSON.stringify(review(a, "old a")));
  assert.equal((await store.get("https://github.com/acme/api/pull/7"))?.pr.title, "old name");
  assert.equal(await store.get(b), null, "a file holding another repository's review is not returned");
  ctx.diagnostic("before migration, old file names are read and checked against the URL");

  await store.init();
  assert.deepEqual(readdirSync(SCORES).sort(), ["a-b~c~1.json", "acme~api~7.json"]);
  assert.equal((await store.get("https://github.com/acme/api/pull/7"))?.pr.title, "old name");
  ctx.diagnostic("init renames old review files to the new names");

  await store.put(review(b, "b"));
  await store.put(review(a, "a"));
  assert.equal((await store.get(a))?.pr.title, "a");
  assert.equal((await store.get(b))?.pr.title, "b");
  assert.equal((await store.all()).length, 3);
  ctx.diagnostic("a-b/c and a/b-c keep separate reviews");

  writeFileSync(join(SCORES, "acme-web-pull-2.json"), JSON.stringify(review("https://github.com/acme/web/pull/2", "legacy")));
  await store.put(review("https://github.com/acme/web/pull/2", "new"));
  assert.ok(!existsSync(join(SCORES, "acme-web-pull-2.json")));
  assert.deepEqual((await store.all()).filter((r) => r.pr.url === "https://github.com/acme/web/pull/2").map((r) => r.pr.title), ["new"]);
  ctx.diagnostic("saving a review replaces its old-name file instead of duplicating it");

  const urls = Array.from({ length: 20 }, (_, i) => `https://github.com/acme/app/pull/${i + 1}`);
  await Promise.all(urls.map((u) => store.updateSetting("autoReviewed", (r) => ({ ...(r || {}), [u]: "a".repeat(40) }))));
  assert.deepEqual(Object.keys((await store.getSetting("autoReviewed")) || {}).sort(), [...urls].sort());
  ctx.diagnostic("concurrent updates of one setting all land");

  const before = await store.getSetting("autoReviewed");
  assert.deepEqual(await store.updateSetting("autoReviewed", (r) => r), before);
  assert.equal(await store.updateSetting("commandsSeen", (r) => r), null);
  assert.equal(await store.getSetting("commandsSeen"), null);
  ctx.diagnostic("an unchanged value is returned and not written");
});
