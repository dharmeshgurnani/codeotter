// AGENTS.md rules that need the whole program: test homes and gated endpoints.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PB = "http://pb.test";
const PUBLIC = new Set([
  "GET /api/auth/start",
  "GET /api/login",
  "GET /api/me",
  "GET /api/me/avatar",
  "POST /api/auth/logout",
  "POST /mcp",
  "POST /webhooks/:source",
]);

const valueImports = (src: string) => [...src.matchAll(/^import (?!type )[^;]*?from "(\.[^"]+\.ts)"/gm)].map((m) => m[1]);

test("AGENTS.md whole-program rules", async (ctx) => {
  const reachesConfig = new Map<string, boolean>();
  const reaches = (file: string): boolean => {
    const known = reachesConfig.get(file);
    if (known !== undefined) return known;
    reachesConfig.set(file, false);
    const hit = normalize(file) === normalize(join(ROOT, "core", "config.ts")) || valueImports(readFileSync(file, "utf8")).some((i) => reaches(join(dirname(file), i)));
    reachesConfig.set(file, hit);
    return hit;
  };
  const early: string[] = [];
  for (const name of readdirSync(join(ROOT, "test")).filter((f) => f.endsWith(".test.ts"))) {
    const file = join(ROOT, "test", name);
    const src = readFileSync(file, "utf8");
    for (const spec of valueImports(src)) if (reaches(join(dirname(file), spec))) early.push(`${name}: import from "${spec}" loads core/config.ts before CODEOTTER_HOME is set`);
    const homeAt = src.search(/CODEOTTER_HOME\s*[:=]/);
    for (const m of src.matchAll(/(?<!typeof )import\(\s*"(\.[^"]+\.ts)"\s*\)/g)) {
      if (reaches(join(dirname(file), m[1])) && (homeAt < 0 || (m.index ?? 0) < homeAt)) early.push(`${name}: import("${m[1]}") runs before CODEOTTER_HOME is set`);
    }
  }
  assert.deepEqual(early, [], `Tests never touch the live installation. Fix: set process.env.CODEOTTER_HOME to a mkdtempSync() dir, then await import() the core module. See AGENTS.md (Tests never touch the live installation).\n${early.join("\n")}`);
  ctx.diagnostic("every test sets a temp CODEOTTER_HOME before it loads core/config.ts");

  const coreFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (["pb_migrations", "runtimes"].includes(e.name) ? [] : coreFiles(join(dir, e.name))) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []);
  const foreign: string[] = [];
  for (const file of coreFiles(join(ROOT, "core"))) {
    for (const m of readFileSync(file, "utf8").matchAll(/(?:^import [^;]*?from |import\()\s*"([^".][^"]*)"/gm)) {
      if (!/^(node:|hono$|hono\/|@hono\/|@earendil-works\/pi-(ai|agent-core)(\/|$))/.test(m[1])) foreign.push(`${file.slice(ROOT.length + 1)}: ${m[1]}`);
    }
  }
  assert.deepEqual(foreign, [], `Backend dependencies: Hono and Pi only. Fix: use the standard library (node:*) instead. See AGENTS.md (Backend dependencies).\n${foreign.join("\n")}`);
  const pkg: unknown = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const deps = typeof pkg === "object" && pkg !== null && "dependencies" in pkg && typeof pkg.dependencies === "object" && pkg.dependencies !== null ? Object.entries(pkg.dependencies) : [];
  const loose = deps.filter(([name, v]) => name.startsWith("@earendil-works/") && !/^\d+\.\d+\.\d+$/.test(String(v))).map(([name, v]) => `${name}@${String(v)}`);
  assert.deepEqual(loose, [], `Pi versions are exact, upgraded on purpose. Fix: pin the version without ^ or ~. See AGENTS.md (Backend dependencies).`);
  ctx.diagnostic("core/ imports only node:, Hono and Pi, and Pi is pinned");

  const webPkg: unknown = JSON.parse(readFileSync(join(ROOT, "web", "package.json"), "utf8"));
  const twoCopies = typeof webPkg === "object" && webPkg !== null && Object.values(webPkg).some((v) => typeof v === "object" && v !== null && "playwright" in v);
  assert.equal(twoCopies, false, "web/package.json lists playwright beside @playwright/test; when a bump moves only one, Playwright refuses test(). Fix: remove playwright and import from @playwright/test, which brings its own copy. See AGENTS.md (One Playwright).");
  ctx.diagnostic("web/ depends on one Playwright package");

  const home = mkdtempSync(join(tmpdir(), "codeotter-agents-md-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", PB_URL: PB, PB_ADMIN_PASSWORD: "test-only" });
  delete process.env.PR_SCORER_RECOVERY;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.origin !== PB) throw new Error(`unexpected fetch ${url.href}`);
    const path = url.pathname.replace(/^\/api\//, "");
    if (path === "health") return Response.json({ code: 200 });
    if (path === "collections/_superusers/auth-with-password") return Response.json({ token: "superuser" });
    if (path === "collections/users/records") return Response.json({ items: [{ id: "owner1", role: "owner", username: "owner", email: "" }], page: 1, totalItems: 1 });
    if (path === "collections/users/auth-methods") return Response.json({ oauth2: { enabled: false, providers: [] } });
    if (path.endsWith("/records")) return Response.json({ items: [], page: 1, totalItems: 0 });
    return Response.json({ message: "not found" }, { status: 404 });
  }) as typeof fetch;
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { app } = await import("../core/app.http.ts");
  const { SETTINGS_PAGES } = await import("../core/settings-pages.ts");
  const pages = Object.keys(SETTINGS_PAGES);
  const routes = new Map<string, { method: string; path: string }>();
  for (const r of app.routes) {
    if (r.method === "ALL" || !/^\/(api|mcp|webhooks)(\/|$)/.test(r.path)) continue;
    routes.set(`${r.method} ${r.path.replace(/\{[^}]*\}/g, "")}`, { method: r.method, path: r.path });
  }
  const open: string[] = [];
  for (const [key, r] of routes) {
    if (PUBLIC.has(key)) continue;
    const bare = r.path.replace(/\{[^}]*\}/g, "");
    const urls = bare.includes(":page") ? pages.map((p) => bare.replace(":page", p).replace(":action", "save")) : [bare.replace(/:[a-z]+/g, "x")];
    for (const url of urls) {
      const res = await app.request(url, { method: r.method, headers: { "content-type": "application/json" }, body: r.method === "GET" ? undefined : "{}" });
      if (res.status !== 403 && !(bare.includes(":action") && res.status === 404)) open.push(`${r.method} ${url} answered ${res.status}`);
    }
  }
  assert.deepEqual(open, [], `Every data endpoint is gated. Fix: add gate(level) from core/routes/middleware.http.ts to the route, or add it to PUBLIC in this test with a reason in the PR. See AGENTS.md (Every data endpoint is gated).\n${open.join("\n")}`);
  ctx.diagnostic(`${routes.size - PUBLIC.size} endpoints refuse an anonymous visitor once an account exists`);
});
