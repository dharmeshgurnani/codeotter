// Listing and guard queries on stored reviews in PocketBase.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("stored reviews: full listing, light guard queries, one-time file import", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-store-reviews-"));
  const PB = "http://pb.test";
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), CODEOTTER_UPDATE_CHECK: "0", PB_URL: PB, PB_ADMIN_PASSWORD: "fixture" });
  const record = (url: string, at: string) => ({ pr: { url, number: 1, title: "t" }, review: { verdict: "comment", scores: { quality: 50 }, findings: [] }, blast: { score: 1 }, model: "m", at });
  mkdirSync(join(home, "scores"), { recursive: true });
  writeFileSync(join(home, "scores", "acme-api-1.json"), JSON.stringify(record("https://github.com/acme/api/pull/1", "2026-01-01T00:00:00Z")));

  const TOTAL = 45 * 500;
  const settings: Record<string, unknown> = {};
  const rows = [{ id: "r1", url: "https://git.example.com/acme/api/pulls/2", repo: "gitea~acme/api" }];
  const reviewGets: URL[] = [];
  let deliveries: { id: string; at: string; key: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init.method || "GET").toUpperCase();
    const ok = (body: unknown) => Response.json(body);
    if (url.origin !== PB) throw new Error(`unexpected fetch ${url}`);
    const p = url.pathname;
    const filter = url.searchParams.get("filter") || "";
    if (p === "/api/health") return ok({});
    if (p === "/api/collections/_superusers/auth-with-password") return ok({ token: "su" });
    if (p === "/api/collections/settings/records" && method === "GET") { const k = /key="([^"]+)"/.exec(filter)?.[1] || ""; return ok({ items: k in settings ? [{ id: k, key: k, value: settings[k] }] : [] }); }
    if (p.startsWith("/api/collections/settings/records")) { const b = JSON.parse(String(init.body)) as { key: string; value: unknown }; settings[b.key] = b.value; return ok({}); }
    if (p === "/api/collections/reviews/records" && method === "POST") return ok({});
    if (p === "/api/collections/reviews/records") {
      reviewGets.push(url);
      const like = /^(url|repo)~"(.*)%"$/.exec(filter);
      if (like) return ok({ items: rows.filter((r) => r[like[1] as "url" | "repo"].startsWith(like[2])).map((r) => ({ id: r.id })) });
      if (filter.startsWith("url=")) return ok({ items: [] });
      const page = Number(url.searchParams.get("page") || 1);
      return ok({ items: Array.from({ length: 500 }, (_, i) => ({ data: record(`https://github.com/acme/api/pull/${(page - 1) * 500 + i + 1}`, "2026-01-01T00:00:00Z") })), totalPages: TOTAL / 500 });
    }
    if (p.startsWith("/api/collections/deliveries/records")) {
      if (method === "POST") { deliveries.push({ id: `d${deliveries.length}`, ...(JSON.parse(String(init.body)) as { at: string; key: string }) }); return ok({}); }
      if (method === "DELETE") { deliveries = deliveries.filter((d) => d.id !== p.split("/").at(-1)); return new Response(null, { status: 204 }); }
      const [, op, at] = /^at(>=|<)"([^"]+)"$/.exec(filter) || [];
      const hits = deliveries.filter((d) => !op || (op === "<" ? d.at < at : d.at >= at)).sort((a, b) => a.at.localeCompare(b.at));
      const per = Number(url.searchParams.get("perPage"));
      const page = Number(url.searchParams.get("page") || 1);
      return ok({ items: hits.slice((page - 1) * per, page * per), totalItems: hits.length, totalPages: Math.ceil(hits.length / per) });
    }
    if (p === "/api/collections/users/records") {
      const page = Number(url.searchParams.get("page") || 1);
      const per = Number(url.searchParams.get("perPage") || 30);
      const all = Array.from({ length: 1201 }, (_, i) => ({ id: `u${i}`, role: "developer", username: `u${i}`, email: "" }));
      return ok({ items: all.slice((page - 1) * per, page * per), totalPages: Math.ceil(all.length / per) });
    }
    return Response.json({ message: `fake pb: ${method} ${p}` }, { status: 404 });
  };
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { deliveryStore, store } = await import("../core/store.net.ts");
  await store.init();
  assert.equal(settings.fileReviewsImported, true);
  const lookups = () => reviewGets.filter((u) => (u.searchParams.get("filter") || "").startsWith("url=")).length;
  const first = lookups();
  assert.ok(first > 0, "the file-store review is imported on the first start");
  await store.init();
  assert.equal(lookups(), first, "a second start does not re-check file-store reviews");
  ctx.diagnostic("file-store reviews are imported once");

  const second = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
  for (let n = 0; n < 620; n++) await deliveryStore.add({ at: second(n), key: `github:${n}` });
  assert.equal((await deliveryStore.since(second(10))).length, 610, "delivery ids are read past the first page");
  assert.equal(await deliveryStore.trim(600, second(5)), 20, "five too old, fifteen above the limit");
  assert.equal((await deliveryStore.since(second(0)))[0].key, "github:20", "the oldest ids go first");
  ctx.diagnostic("delivery ids: every page read, trimmed by age and count");

  reviewGets.length = 0;
  assert.equal((await store.all()).length, TOTAL, "every page is read, past 40 pages");
  assert.ok(reviewGets.every((u) => u.searchParams.get("fields") === "data"));
  ctx.diagnostic("all() reads every page instead of stopping at 20,000");

  assert.equal((await store.users()).length, 1201);
  ctx.diagnostic("users() reads every page instead of stopping at 200 accounts");

  reviewGets.length = 0;
  assert.equal(await store.hasReviewUnder("repo", "gitea~"), true);
  assert.equal(await store.hasReviewUnder("repo", "forgejo~"), false);
  assert.equal(await store.hasReviewUnder("url", "https://git.example.com/"), true);
  assert.equal(await store.hasReviewUnder("url", "https://other.example.com/"), false);
  assert.ok(reviewGets.every((u) => u.searchParams.get("fields") === "id" && u.searchParams.get("perPage") === "1"), "guards ask for one id");
  await assert.rejects(store.hasReviewUnder("url", 'x"||1=1'), /Invalid url/);
  ctx.diagnostic("origin guards use a one-row server-side filter");
});
