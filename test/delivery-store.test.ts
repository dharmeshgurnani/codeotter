// Webhook delivery ids in file storage.
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("delivery ids are kept in deliveries.jsonl, by age and count", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-deliveries-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), PB_URL: "" });
  ctx.after(() => rmSync(home, { recursive: true, force: true }));
  const { deliveryStore } = await import("../core/store.net.ts");
  const second = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
  const keys = async (from: number) => (await deliveryStore.since(second(from))).map((d) => d.key);

  assert.deepEqual(await keys(0), [], "nothing saved yet");
  for (let n = 0; n < 6; n++) await deliveryStore.add({ at: second(n), key: `github:${n}` });
  appendFileSync(join(home, "deliveries.jsonl"), "{half a line");
  assert.deepEqual(await keys(4), ["github:4", "github:5"]);
  assert.equal(await deliveryStore.trim(3, second(1)), 3, "one too old, two above the limit");
  assert.deepEqual(await keys(0), ["github:3", "github:4", "github:5"]);
  assert.equal(readFileSync(join(home, "deliveries.jsonl"), "utf8").trim().split("\n").length, 3);
});
