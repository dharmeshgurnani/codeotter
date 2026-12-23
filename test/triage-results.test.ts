// Stored triage results stay under PocketBase's 100 KB settings value limit.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("triage results fit one settings value", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-triage-results-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath) });
  delete process.env.PB_URL;
  ctx.after(() => rmSync(home, { recursive: true, force: true }));
  const { keptTriage } = await import("../core/review.ts");
  type Stored = Parameters<typeof keptTriage>[0][string];

  const entry = (n: number): Stored => {
    const url = `https://github.com/acme/service-${n % 7}/pull/${n}`;
    return { url, repo: `acme/service-${n % 7}`, number: n, title: `Refactor the payment retry handling ✨ ${n}`, headSha: n.toString(16).padStart(40, "0"), at: new Date(Date.UTC(2026, 0, 1) + n * 60e3).toISOString(), risk: 50, blast: 25, verdict: "ok", stopAt: 75, model: "jev/jev-latest", seconds: 12 } as Stored;
  };
  const all = Object.fromEntries(Array.from({ length: 600 }, (_, i) => entry(i + 1)).map((t) => [t.url, t]));
  assert.ok(Buffer.byteLength(JSON.stringify(all)) > 100_000);
  const kept = keptTriage(all);
  assert.ok(Buffer.byteLength(JSON.stringify(kept)) <= 100_000, `${Buffer.byteLength(JSON.stringify(kept))} bytes`);
  const numbers = Object.values(kept).map((t) => Number(t.url.split("/").pop())).sort((a, b) => b - a);
  assert.ok(numbers.length > 150, `${numbers.length} kept`);
  assert.deepEqual(numbers, Array.from({ length: numbers.length }, (_, i) => 600 - i), "the newest results are kept");
  ctx.diagnostic("600 results are cut to the newest that fit under 100 KB");

  const few = Object.fromEntries([entry(1), entry(2)].map((t) => [t.url, t]));
  assert.deepEqual(keptTriage(few), few);
  ctx.diagnostic("a small set is kept whole");
});
