// AGENTS.md rules that need the whole program, and AGENTS.md kept true to the repository.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, normalize } from "node:path";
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

const ROOT_ENTRIES = new Set([".agents", ".claude", ".claude-plugin", ".dockerignore", ".env.example", ".gitattributes", ".githooks", ".github", ".gitignore", ".oxlintrc.json", "AGENTS.md", "CHANGELOG.md", "CODE_OF_CONDUCT.md", "CONTRIBUTING.md", "DESIGN.md", "Dockerfile", "Dockerfile.mcp", "LICENSE", "README.md", "SECURITY.md", "action.yml", "assets", "bench", "bin", "core", "docker-compose.yml", "docs", "glama.json", "marketing", "package.json", "plugins", "pnpm-lock.yaml", "pnpm-workspace.yaml", "render.yaml", "server.json", "test", "tsconfig.json", "tui", "web"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "public", "test-results", "playwright-report", "pb_migrations", "runtimes"]);

const sourceText = (path: string): string => {
  if (!existsSync(path)) return "";
  const entries = readdirSync(path, { withFileTypes: true });
  return entries.map((e) => (e.isDirectory() ? (SKIP_DIRS.has(e.name) ? "" : sourceText(join(path, e.name))) : /\.(ts|tsx|mjs|css|html)$/.test(e.name) ? readFileSync(join(path, e.name), "utf8") : "")).join("\n");
};
const dependenciesOf = (file: string): string[] => {
  const pkg: unknown = JSON.parse(readFileSync(file, "utf8"));
  return typeof pkg === "object" && pkg !== null && "dependencies" in pkg && typeof pkg.dependencies === "object" && pkg.dependencies !== null ? Object.keys(pkg.dependencies) : [];
};
const unusedIn = (deps: string[], text: string) => deps.filter((d) => !["\"", "'"].some((q) => text.includes(`${q}${d}${q}`) || text.includes(`${q}${d}/`)));

const valueImports = (src: string) => [...src.matchAll(/^import (?!type )[^;]*?from "(\.[^"]+\.ts)"/gm)].map((m) => m[1]);

const workflowProblems = (name: string, src: string): string[] => {
  const lines = src.split(/\r?\n/), found: string[] = [];
  const block = (at: number, indent: number) => {
    const end = lines.findIndex((l, i) => i > at && l.trim() !== "" && l.search(/\S/) <= indent);
    return lines.slice(at, end < 0 ? undefined : end);
  };
  const isWorkflow = lines.some((l) => /^jobs:/.test(l));
  if (isWorkflow) {
    const at = lines.findIndex((l) => /^permissions:/.test(l));
    if (at < 0) found.push(`${name}: no top-level permissions. Fix: add "permissions: {}" or "contents: read"`);
    else if (block(at, 0).some((l) => /write/.test(l.replace(/#.*/, "")))) found.push(`${name}:${at + 1}: write access for every job. Fix: move it to the permissions of the job that writes`);
    const jobs = lines.findIndex((l) => /^jobs:/.test(l));
    lines.forEach((l, i) => {
      if (i > jobs && /^  [\w-]+:\s*(#.*)?$/.test(l) && !block(i, 2).some((x) => /^    timeout-minutes:/.test(x))) found.push(`${name}:${i + 1}: job ${l.trim()} can run for 6 hours. Fix: add timeout-minutes`);
    });
  }
  lines.forEach((l, i) => {
    const uses = /^\s*(?:- )?uses:\s*(\S+)/.exec(l)?.[1];
    if (!uses || uses.startsWith("./")) return;
    if (!/@[0-9a-f]{40}$/.test(uses)) found.push(`${name}:${i + 1}: ${uses} can change under us. Fix: pin the full commit SHA, with the version in a comment`);
    if (!uses.startsWith("actions/checkout@")) return;
    const start = l.includes("- uses") ? i : lines.findLastIndex((x, j) => j < i && /^\s*- /.test(x));
    if (!block(start, lines[start].search(/\S/)).some((x) => /persist-credentials: false/.test(x))) found.push(`${name}:${i + 1}: checkout leaves the token in .git/config. Fix: with: { persist-credentials: false }`);
  });
  return found;
};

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

  const workflowDir = join(ROOT, ".github", "workflows");
  const workflows = readdirSync(workflowDir).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(workflows.length > 0, "no workflow files read");
  const unsafe = [...workflows.map((f) => join(workflowDir, f)), join(ROOT, "action.yml")].flatMap((f) => workflowProblems(basename(f), readFileSync(f, "utf8")));
  assert.deepEqual(unsafe, [], `A workflow has an unsafe default. See AGENTS.md (Workflows start from nothing).\n${unsafe.join("\n")}`);
  ctx.diagnostic(`${workflows.length} workflows and action.yml: least permissions, time limits, pinned actions, no stored token`);

  const webPkg: unknown = JSON.parse(readFileSync(join(ROOT, "web", "package.json"), "utf8"));
  const twoCopies = typeof webPkg === "object" && webPkg !== null && Object.values(webPkg).some((v) => typeof v === "object" && v !== null && "playwright" in v);
  assert.equal(twoCopies, false, "web/package.json lists playwright beside @playwright/test; when a bump moves only one, Playwright refuses test(). Fix: remove playwright and import from @playwright/test, which brings its own copy. See AGENTS.md (One Playwright).");
  ctx.diagnostic("web/ depends on one Playwright package");

  const firstLine = (file: string) => {
    const [a, b = ""] = readFileSync(file, "utf8").split(/\r?\n/, 2);
    return a.startsWith("#!") ? b : a;
  };
  const modules = [...coreFiles(join(ROOT, "core")), ...["tui", "bin"].flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => f.endsWith(".ts")).map((f) => join(ROOT, d, f)))];
  const unnamed = modules.filter((f) => !/^\/\/ \S/.test(firstLine(f))).map((f) => f.slice(ROOT.length + 1));
  assert.deepEqual(unnamed, [], `The first line of a module says what it owns; those lines are the module list. Fix: start the file with one // line. See AGENTS.md (Layout).\n${unnamed.join("\n")}`);
  ctx.diagnostic(`${modules.length} modules in core/, tui/ and bin/ start with a line that says what they own`);

  const tracked = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" });
  if (tracked.status === 0 && tracked.stdout) {
    const strays = [...new Set(tracked.stdout.split("\0").filter(Boolean).map((f) => f.split("/")[0]))].filter((e) => !ROOT_ENTRIES.has(e));
    assert.deepEqual(strays, [], `The root holds only docs, deploy files and package manifests. Fix: move the file into core/, tui/, web/, bin/, test/ or docs/; a new kind of root file is added to ROOT_ENTRIES in this test. See AGENTS.md (Layout).`);
    ctx.diagnostic("the repository root holds only its listed entries");
  } else ctx.diagnostic("not a git checkout: root entries not checked");

  assert.equal(/docker\.sock/.test(readFileSync(join(ROOT, "docker-compose.yml"), "utf8")), false, "docker-compose.yml mounts the Docker socket, which is root on the host. Fix: keep the mount in bin/deploy/sandbox.yml, which an operator opts into. See AGENTS.md (Sandbox runs execute pull-request code).");
  ctx.diagnostic("docker-compose.yml does not mount the Docker socket");

  const webRoot = readdirSync(join(ROOT, "web")).filter((f) => /\.(ts|html)$/.test(f)).map((f) => readFileSync(join(ROOT, "web", f), "utf8")).join("\n");
  const unused = [
    ...unusedIn(dependenciesOf(join(ROOT, "package.json")), ["core", "tui", "bin"].map((d) => sourceText(join(ROOT, d))).join("\n")).map((d) => `package.json: ${d}`),
    ...unusedIn(dependenciesOf(join(ROOT, "web", "package.json")), `${webRoot}\n${sourceText(join(ROOT, "web", "src"))}`).map((d) => `web/package.json: ${d}`),
  ];
  assert.deepEqual(unused, [], `A dependency nothing imports. Fix: remove it from "dependencies" and update the lockfile.\n${unused.join("\n")}`);
  ctx.diagnostic("every dependency in package.json and web/package.json is imported");

  const agents = readFileSync(join(ROOT, "AGENTS.md"), "utf8");
  const rootNames = new Set(readdirSync(ROOT));
  const gone = [...new Set([...agents.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]))].filter((x) => /^[\w.@-]+(\/[\w.@-]+)+\/?$/.test(x) && rootNames.has(x.split("/")[0]) && !existsSync(join(ROOT, x)));
  assert.deepEqual(gone, [], `AGENTS.md names a path that does not exist. Fix: correct the path in AGENTS.md or delete the sentence.\n${gone.join("\n")}`);
  const lintConfig = [".oxlintrc.json", join("web", ".oxlintrc.json")].map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");
  const enabled = [...new Set([...lintConfig.matchAll(/"codeotter\/([a-z-]+)": "error"/g)].map((m) => m[1]))];
  const listed = [...new Set([...agents.matchAll(/`codeotter\/([a-z-]+)`/g)].map((m) => m[1]))];
  assert.deepEqual(listed.filter((n) => !enabled.includes(n)), [], "AGENTS.md names a lint rule that no .oxlintrc.json turns on. Fix: turn the rule on, or remove it from the table in AGENTS.md.");
  assert.deepEqual(enabled.filter((n) => !listed.includes(n)), [], "A codeotter/ lint rule is on but missing from AGENTS.md. Fix: add its row to the table (Checked by a machine).");
  const checkers = [join(ROOT, "bin", "lint-rules.ts"), join(ROOT, ".oxlintrc.json"), join(ROOT, "web", ".oxlintrc.json"), ...readdirSync(join(ROOT, "test")).filter((f) => f.endsWith(".test.ts")).map((f) => join(ROOT, "test", f))];
  const pointers = [...new Set(checkers.flatMap((f) => [...readFileSync(f, "utf8").replaceAll("\\", "").matchAll(/See AGENTS\.md \(([A-Z][^)]+)\)/g)].map((m) => m[1])))];
  const lost = pointers.filter((x) => !agents.includes(`**${x}`) && !agents.includes(`| ${x} |`));
  assert.deepEqual(lost, [], `An error message points at a part of AGENTS.md that is gone. Fix: name a bold rule or a table row that exists.\n${lost.join("\n")}`);
  ctx.diagnostic(`AGENTS.md: every path exists, ${listed.length} lint rules match the lint configuration, ${pointers.length} error-message pointers resolve`);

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
