// Audit log access.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { PB, fakePocketBase } from "./helpers/pocketbase.ts";

type Rec = Record<string, unknown>;

test("audit log access", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-audit-gate-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), REPO: "acme/api", CODEOTTER_UPDATE_CHECK: "0", PB_URL: PB, PB_ADMIN_PASSWORD: "fixture" });
  delete process.env.PR_SCORER_RECOVERY;
  const users: Rec[] = [
    { id: "u1", name: "Olive", role: "owner" },
    { id: "u2", name: "Ada", role: "admin" },
    { id: "u3", name: "Dev", role: "developer" },
  ];
  const tokens: Record<string, string> = { "owner-token": "u1", "admin-token": "u2", "dev-token": "u3" };
  const audit: Rec[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakePocketBase({ users, tokens, collections: { reviews: [] } }, ({ method, path, filter, body }) => {
    if (path !== "collections/audit/records") return;
    if (method === "POST") { audit.push(body); return Response.json({}); }
    const items = filter.startsWith("at<") ? [] : [...audit].reverse();
    return Response.json({ items, totalItems: items.length, totalPages: 1 });
  });
  ctx.after(() => { globalThis.fetch = realFetch; delete process.env.PB_URL; rmSync(home, { recursive: true, force: true }); });

  const { app } = await import("../core/app.http.ts");
  const { settingsPages } = await import("../core/settings-pages.ts");
  const as = (token: string, path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { ...(token ? { cookie: `pr_auth=${token}` } : {}), "content-type": "application/json" } });

  for (const [token, who] of [["admin-token", "admin"], ["dev-token", "developer"], ["", "signed out"]]) {
    const page = await as(token, "/api/settings/audit");
    assert.equal(page.status, 403, `${who}: page`);
    assert.deepEqual(await page.json(), token ? { error: "This needs the owner role", login: false } : { error: "Sign in to continue", login: true });
    assert.equal((await as(token, "/api/settings/audit", { method: "POST", body: JSON.stringify({ filter: {} }) })).status, 403, `${who}: apply`);
    assert.equal((await as(token, "/api/audit/export")).status, 403, `${who}: export`);
  }
  ctx.diagnostic("admins, developers and signed-out visitors are refused the page, its filter and the export");

  {
    const page = await as("owner-token", "/api/settings/audit");
    assert.equal(page.status, 200);
    assert.ok(Array.isArray(((await page.json()) as { sections?: unknown }).sections));
    const csv = await as("owner-token", "/api/audit/export");
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /^"time","actor_id","actor","action","target","org","detail"\r\n/);
  }
  ctx.diagnostic("the owner gets the page and the CSV");

  {
    assert.ok((await settingsPages({ role: "owner" })).some((p) => p.id === "audit"));
    assert.ok(!(await settingsPages({ role: "admin" })).some((p) => p.id === "audit"));
    assert.equal((await settingsPages({ role: "owner" })).find((p) => p.id === "audit")?.group, "workspace");
  }
  ctx.diagnostic("the sidebar lists Audit log under Workspace for owners only");

  {
    const res = await as("owner-token", "/api/settings/accounts", { method: "POST", body: JSON.stringify({ accounts: { rows: [{ id: "u3", edited: true, settings: { values: { role: "developer", repos: ["acme/api"] } } }] } }) });
    assert.equal(res.status, 200);
    const e = audit.find((x) => x.action === "account.update");
    assert.ok(e, "account change recorded");
    assert.deepEqual([e.actor, e.actorName, e.target], ["u1", "Olive", "u3"]);
    assert.deepEqual(e.detail, { page: "accounts", fields: { "accounts.u3.role": "developer", "accounts.u3.repos": "acme/api" } });
  }
  ctx.diagnostic("a gated save is recorded under the signed-in account");
});
