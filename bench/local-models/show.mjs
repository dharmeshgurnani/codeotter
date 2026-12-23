#!/usr/bin/env node
// Prints each case's fix and one model's findings, for judging by hand.
// Usage: node bench/local-models/show.mjs <model-name>
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { nearBug } from "./score.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const model = process.argv[2];
for (const id of readdirSync(join(here, "cases")).sort()) {
  const meta = JSON.parse(readFileSync(join(here, "cases", id, "meta.json"), "utf8"));
  const file = join(here, "results", model, `${id}.json`);
  if (!existsSync(file)) { console.log(`\n## ${id}  (not run)`); continue; }
  const res = JSON.parse(readFileSync(file, "utf8"));
  console.log(`\n## ${id}  [bug ${meta.bugLines.map((r) => r.join("-")).join(",")}]  ${meta.fixTitle}`);
  for (const f of res.review?.findings || []) {
    console.log(`  - ${nearBug(meta, f) ? "NEAR" : "far "} ${f.file}:${f.line} [${f.severity}] ${f.title} :: ${String(f.detail || "").replace(/\s+/g, " ").slice(0, 260)}`);
  }
}
