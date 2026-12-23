// Fuzz tests for the parsers that read untrusted input.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test("parser fuzz", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-fuzz-"));
  Object.assign(process.env, {
    CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", PB_URL: "",
    FORGEJO_URL: "https://forgejo.example.test", GITEA_URL: "https://gitea.example.test", GITLAB_URL: "https://gitlab.example.test", BITBUCKET_DC_URL: "https://bitbucket.example.test",
  });
  const { parseDiff } = await import("../core/diff-parse.ts");
  const { compressDiff, extendDiffContext } = await import("../core/diff.ts");
  const { parsePrUrl, prUrlFor } = await import("../core/git.ts");
  const { parseRepoConfig, filterDiff, pathAllowed } = await import("../core/repo-rules.ts");
  const { REPO_RE } = await import("../core/config.ts");

  const seed = Number(process.env.CODEOTTER_FUZZ_SEED) || 235;
  const runs = Number(process.env.CODEOTTER_FUZZ_RUNS) || 300;
  const rand = rng(seed);
  const int = (n: number) => Math.floor(rand() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)];
  ctx.diagnostic(`seed ${seed}, ${runs} runs each (CODEOTTER_FUZZ_SEED=<n> tries another)`);

  const CHARS = [..."ab/._-~ +-@\\:{}[]\"',*?%#\t\r\n0123456789éß\u0000\u2028😀"];
  const noise = (max: number) => Array.from({ length: int(max) }, () => pick(CHARS)).join("");
  const num = () => pick(["0", "1", String(int(5000)), "4294967296", "9007199254740993", "9".repeat(20 + int(300)), ""]);
  const path = () => pick(["src/a.ts", "README.md", "package-lock.json", "dist/x.min.js", "a b/c.py", "", "x/../y.go", noise(30)]);
  const DIFF_LINES = [
    () => { const p = path(); return `diff --git a/${p} b/${p}`; },
    () => `--- a/${path()}`, () => `+++ b/${path()}`, () => "+++ /dev/null", () => "--- /dev/null",
    () => "deleted file mode 100644", () => "new file mode 100644", () => `index ${noise(8)}..${noise(8)} 100644`,
    () => `@@ -${num()},${num()} +${num()},${num()} @@${pick(["", " function f() {", noise(20)])}`,
    () => `@@ -${num()} +${num()} @@`, () => `@@ ${noise(12)}`,
    () => `+${pick(["export function f() {", "const x = 1;", "}", noise(40)])}`,
    () => `-${pick(["class A {", "return 1;", noise(40)])}`,
    () => ` ${pick(["function g() {", "  x++;", noise(40)])}`,
    () => "\\ No newline at end of file", () => "", () => noise(80), () => "+".repeat(int(5000)),
  ];
  const diffText = () => {
    const lines = Array.from({ length: int(120) }, () => pick(DIFF_LINES)());
    return lines.join(pick(["\n", "\n", "\n", "\r\n", "\r"]));
  };
  const quote = (v: string) => JSON.stringify(v.length > 1000 ? `${v.slice(0, 1000)}…(${v.length} chars)` : v);
  const SLOW_MS = 2000;
  const check = <T>(name: string, input: string, fn: () => T): T => {
    const started = performance.now();
    let out: T;
    try {
      out = fn();
    } catch (e) {
      assert.fail(`${name} threw ${(e as Error).message} (seed ${seed}) on ${quote(input)}`);
    }
    const ms = performance.now() - started;
    assert.ok(ms < SLOW_MS, `${name} took ${Math.round(ms)} ms (seed ${seed}) on ${quote(input)}`);
    return out;
  };

  const hugeHunk = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -100000000000000000000,1 +100000000000000000000,1 @@\n-x\n+y";
  check("extendDiffContext", hugeHunk, () => extendDiffContext(hugeHunk, new Map([["src/a.ts", "a\nb"]])));
  assert.equal(parsePrUrl("https://github.com/acme/shop/pull/9007199254740993"), null);
  ctx.diagnostic("found by fuzzing: hunk numbers past 2^53 and PR numbers past 2^53");

  for (let i = 0; i < runs; i++) {
    const diff = diffText();
    const parsed = check("parseDiff", diff, () => parseDiff(diff));
    const lineCount = diff.replace(/\r\n?/g, "\n").split("\n").length;
    let placed = 0;
    for (const f of parsed) for (const p of f.parts) {
      if (typeof p === "string") { placed++; continue; }
      placed += 1 + p.lines.length;
      assert.ok(p.lines.every((l) => /^[ +\-\\]/.test(l)), `hunk lines keep their prefix (seed ${seed}) on ${quote(diff)}`);
      assert.ok([p.old, p.oldN, p.new, p.newN].every(Number.isSafeInteger), `hunk numbers are safe integers (seed ${seed}) on ${quote(diff)}`);
    }
    assert.equal(placed, lineCount, `parseDiff keeps every line once (seed ${seed}) on ${quote(diff)}`);

    const max = pick([0, 1, 50, 500, 3000, diff.length, diff.length + 1, 1 + int(diff.length + 1)]);
    const c = check("compressDiff", diff, () => compressDiff(diff, max));
    assert.ok(c.diff.length <= max, `compressDiff stays within ${max} chars (seed ${seed}) on ${quote(diff)}`);
    if (diff.length <= max) assert.equal(c.diff, diff, `compressDiff leaves a diff within budget unchanged (seed ${seed})`);

    const sources = new Map(parsed.filter((f) => f.file && rand() < 0.8).map((f) => [f.file, Array.from({ length: int(60) }, () => pick(["function h() {", "class K {", "  y();", "}", noise(30)])).join("\n")]));
    const ext = check("extendDiffContext", diff, () => extendDiffContext(diff, sources, { before: int(20), after: int(3) }));
    assert.ok(ext.stats.extended >= 0 && ext.stats.added >= 0 && ext.stats.trimmed >= 0, `extendDiffContext stats (seed ${seed})`);

    const rules = { pathInclude: rand() < 0.5 ? [] : [pick(["src/**", "*.ts", "**/*.md", "/docs/", noise(10)])], pathExclude: rand() < 0.5 ? [] : [pick(["dist/**", "*.lock", "a b/*", noise(10)])] };
    const filtered = check("filterDiff", diff, () => filterDiff(diff, rules));
    assert.ok(filtered.diff.length <= diff.length, `filterDiff never grows the diff (seed ${seed})`);
    assert.ok(filtered.excluded.every((p) => !pathAllowed(p, rules)), `filterDiff excludes only disallowed paths (seed ${seed}) on ${quote(diff)}`);
  }
  ctx.diagnostic("parseDiff, compressDiff, extendDiffContext and filterDiff");

  const ORIGINS = ["https://github.com", "https://forgejo.example.test", "https://gitea.example.test", "https://gitlab.example.test", "https://bitbucket.example.test", "https://bitbucket.org", "https://dev.azure.com", "http://github.com", "https://evil.test", noise(20)];
  const seg = () => pick(["acme", "shop", "a.b", "-x", "_y", "Web%20Shop", "%2e%2e", "..", "", "a b", "é", noise(10)]);
  const PATHS = [
    () => `/${seg()}/${seg()}/pull/${num()}`, () => `/${seg()}/${seg()}/pulls/${num()}`,
    () => `/${seg()}/${seg()}/${seg()}/-/merge_requests/${num()}`, () => `/${seg()}/${seg()}/pull-requests/${num()}`,
    () => `/projects/${seg()}/repos/${seg()}/pull-requests/${num()}`, () => `/${seg()}/${seg()}/_git/${seg()}/pullrequest/${num()}`,
    () => `/${noise(40)}`,
  ];
  const name = () => pick(["acme", "shop", "a.b", "_y", "x-1", "Web Shop"]);
  const WELL_FORMED = [
    () => `https://github.com/${name()}/${name()}/pull/${num()}`,
    () => `https://${pick(["forgejo", "gitea"])}.example.test/${name()}/${name()}/pulls/${num()}`,
    () => `https://gitlab.example.test/${name()}/${name()}/${name()}/-/merge_requests/${num()}`,
    () => `https://bitbucket.org/${name()}/${name()}/pull-requests/${num()}`,
    () => `https://bitbucket.example.test/projects/${name()}/repos/${name()}/pull-requests/${num()}`,
    () => `https://dev.azure.com/${name()}/${encodeURIComponent(name())}/_git/${name()}/pullrequest/${num()}`,
  ];
  const urlText = () => {
    const u = rand() < 0.5 ? pick(WELL_FORMED)() : `${pick(ORIGINS)}${pick(PATHS)()}${pick(["", "", "", "/", "?x=1", "#a", noise(4)])}`;
    return rand() < 0.2 ? u.replace(/./g, (ch) => (rand() < 0.05 ? pick(CHARS) : ch)) : u;
  };
  let valid = 0;
  for (let i = 0; i < runs * 4; i++) {
    const url = urlText();
    const r = check("parsePrUrl", url, () => parsePrUrl(url));
    if (!r) continue;
    valid++;
    assert.ok(REPO_RE.test(r.repo), `parsePrUrl returns a valid repository id (seed ${seed}) on ${quote(url)}`);
    assert.ok(Number.isSafeInteger(r.number) && r.number > 0, `parsePrUrl returns a positive integer (seed ${seed}) on ${quote(url)}`);
    assert.deepEqual(parsePrUrl(prUrlFor(r.repo, r.number)), r, `parsePrUrl round-trips through prUrlFor (seed ${seed}) on ${quote(url)}`);
  }
  ctx.diagnostic(`parsePrUrl (${valid} accepted)`);

  const KEYS = ["pathInclude", "pathExclude", "pathInstructions", "reviewDrafts", "skipAuthors", "skipBaseBranches", "onlyBaseBranches", "skipTitleKeywords", "skipLabels", "__proto__", "constructor", "other"];
  const value = (depth: number): unknown => {
    const k = int(depth > 2 ? 5 : 8);
    if (k === 0) return noise(30);
    if (k === 1) return rand() * 1e6 - 5e5;
    if (k === 2) return rand() < 0.5;
    if (k === 3) return null;
    if (k === 4) return Array.from({ length: int(80) }, () => pick(["src/**", "x: y", "a:b", "", "  ", noise(300)]));
    if (k === 5) return Array.from({ length: int(6) }, () => value(depth + 1));
    return Object.fromEntries(Array.from({ length: int(5) }, () => [pick(["path", "instructions", ...KEYS]), value(depth + 1)]));
  };
  for (let i = 0; i < runs; i++) {
    const obj = Object.fromEntries(Array.from({ length: int(8) }, () => [pick(KEYS), value(0)]));
    let text = JSON.stringify(obj);
    if (rand() < 0.25) text = text.slice(0, int(text.length + 1)) + noise(5);
    if (rand() < 0.1) text = pick(["[]", "null", "1", "\"x\"", "", "{", noise(50)]);
    let cfg: ReturnType<typeof parseRepoConfig> | null = null;
    const started = performance.now();
    try { cfg = parseRepoConfig(text); } catch (e) {
      assert.match((e as Error).message, /^\.codeotter\.json: /, `parseRepoConfig only throws its own error (seed ${seed}) on ${quote(text)}`);
    }
    assert.ok(performance.now() - started < SLOW_MS, `parseRepoConfig is fast (seed ${seed}) on ${quote(text)}`);
    if (!cfg) continue;
    assert.equal(Object.getPrototypeOf(cfg), Object.prototype, `parseRepoConfig returns a plain object (seed ${seed})`);
    for (const [k, v] of Object.entries(cfg)) {
      if (k === "reviewDrafts") { assert.equal(typeof v, "boolean"); continue; }
      assert.ok(Array.isArray(v) && v.length <= 50, `${k} is a bounded list (seed ${seed}) on ${quote(text)}`);
      for (const x of v as unknown[]) {
        if (k === "pathInstructions") {
          const p = x as { path: unknown; instructions: unknown };
          assert.ok(typeof p.path === "string" && p.path.length <= 200 && typeof p.instructions === "string" && p.instructions.length <= 2000, `pathInstructions entry (seed ${seed}) on ${quote(text)}`);
        } else assert.ok(typeof x === "string" && x.length > 0 && x.length <= 200, `${k} entry (seed ${seed}) on ${quote(text)}`);
      }
    }
  }
  ctx.diagnostic("parseRepoConfig");
});
