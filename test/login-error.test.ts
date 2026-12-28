import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "codeotter-login-error-"));
const PB = "http://pb.test";
process.env.CODEOTTER_HOME = home;
process.env.CODEOTTER_UPDATE_CHECK = "0";
process.env.PB_URL = PB;
process.env.PB_ADMIN_PASSWORD = "test-only";

const { app } = await import("../core/app.http.ts");

test("GET /api/login reports auth-methods lookup errors instead of claiming sign-in is unconfigured (#432)", async (ctx) => {
  const realFetch = globalThis.fetch;
  ctx.after(() => {
    globalThis.fetch = realFetch;
    rmSync(home, { recursive: true, force: true });
  });

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.origin !== PB) throw new Error(`unexpected fetch ${url.href}`);
    const path = url.pathname.replace(/^\/api\//, "");
    if (path === "collections/users/auth-methods") return Response.json({ message: "unavailable" }, { status: 503 });
    if (path === "collections/_superusers/auth-with-password") return Response.json({ token: "superuser" });
    if (path.endsWith("/records")) return Response.json({ items: [], page: 1, totalItems: 0 });
    return Response.json({ message: "not found" }, { status: 404 });
  }) as typeof fetch;

  const res = await app.request("/api/login");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { signInAvailable: boolean; configured: boolean; providers: unknown[]; error?: string };
  assert.equal(body.signInAvailable, true);
  assert.equal(body.configured, false);
  assert.deepEqual(body.providers, []);
  assert.match(body.error ?? "", /Storage 503/);
  ctx.diagnostic("auth-methods 503 is returned in error instead of being swallowed");

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.origin !== PB) throw new Error(`unexpected fetch ${url.href}`);
    const path = url.pathname.replace(/^\/api\//, "");
    if (path === "collections/users/auth-methods") return Response.json({ oauth2: { enabled: false, providers: [] } });
    if (path === "collections/_superusers/auth-with-password") return Response.json({ token: "superuser" });
    if (path.endsWith("/records")) return Response.json({ items: [], page: 1, totalItems: 0 });
    return Response.json({ message: "not found" }, { status: 404 });
  }) as typeof fetch;

  const okRes = await app.request("/api/login");
  assert.equal(okRes.status, 200);
  const okBody = (await okRes.json()) as { configured: boolean; providers: unknown[]; error?: string };
  assert.equal(okBody.configured, false);
  assert.deepEqual(okBody.providers, []);
  assert.equal("error" in okBody, false);
  ctx.diagnostic("when PocketBase answers with no providers, error is omitted");
});
