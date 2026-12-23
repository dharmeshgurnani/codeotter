// Tests set a temp CODEOTTER_HOME before anything from core/, tui/ or bin/ loads.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TEST_DIR, "..");
const GUARDED = ["core", "tui", "bin"].map((dir) => join(ROOT, dir) + sep);
const IMPORT_RE = /^import\s+(?:([^"]*?)\s*from\s*)?"([^"]+)"/gm;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

test("no test statically imports core/, tui/ or bin/", (ctx) => {
  const files = sources(TEST_DIR);
  const offenders: string[] = [];
  for (const file of files) {
    for (const [, clause, spec] of readFileSync(file, "utf8").matchAll(IMPORT_RE)) {
      if (!spec?.startsWith(".") || clause?.startsWith("type ")) continue;
      const target = resolve(dirname(file), spec);
      if (GUARDED.some((dir) => target.startsWith(dir))) offenders.push(`${relative(ROOT, file).split(sep).join("/")} -> ${spec}`);
    }
  }
  ctx.diagnostic(`scanned ${files.length} files under test/`);
  assert.deepEqual(offenders, [], "import these with await import() after tempHome() from test/helpers/home.ts; use import type for types");
  ctx.diagnostic("every value import of core/, tui/ or bin/ is dynamic");
});
