#!/usr/bin/env node
// Scores every model in results/ against judgments.json and writes RESULTS.md.
// A case counts as caught only when a judge marked one of the model's findings as
// describing the real bug (judgments.json). "Inside the changed hunk" is the automatic check:
// a finding in the right file within 8 lines of a changed line.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// Where each model ran. The two larger open-weight models do not fit in this machine's
// 16 GB of RAM next to everything else, so they ran on Groq's hosted copies of the same weights.
const RAN_ON = {
  "qwen2.5-coder-0.5b": "llama.cpp, laptop CPU",
  "llama-3.2-1b": "llama.cpp, laptop CPU",
  "qwen2.5-coder-1.5b": "llama.cpp, laptop CPU",
  "gpt-oss-20b": "Groq (open weights)",
};
const SLACK = 8; // the diffs carry 8 lines of context, so this means "inside a changed hunk"

export function nearBug(meta, f) {
  if (!f || !String(f.file || "").endsWith(meta.file.split("/").pop())) return false;
  const line = Number(f.line);
  return meta.bugLines.some(([a, b]) => line >= a - SLACK && line <= b + SLACK);
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/").replace(/^(?=[A-Za-z]:)/, "/")}`) {
  const ids = readdirSync(join(here, "cases")).sort();
  const metas = Object.fromEntries(ids.map((id) => [id, JSON.parse(readFileSync(join(here, "cases", id, "meta.json"), "utf8"))]));
  const judged = existsSync(join(here, "judgments.json")) ? JSON.parse(readFileSync(join(here, "judgments.json"), "utf8")) : {};
  const models = readdirSync(join(here, "results")).sort();
  const rows = models.map((m) => {
    let caught = 0, near = 0, noisy = 0, empty = 0, failed = 0, seconds = 0, findings = 0, runs = 0;
    for (const id of ids) {
      const p = join(here, "results", m, `${id}.json`);
      if (!existsSync(p)) continue;
      const r = JSON.parse(readFileSync(p, "utf8"));
      runs++;
      seconds += r.seconds;
      const fs = r.review?.findings || [];
      findings += fs.length;
      if (!r.ok) failed++;
      else if (!fs.length) empty++;
      if (fs.some((f) => nearBug(metas[id], f))) near++;
      if ((judged[m] || {})[id]) caught++;
      else if (fs.length) noisy++;
    }
    return { m, runs, caught, near, noisy, empty, failed, findings, avg: runs ? seconds / runs : 0 };
  });
  const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : "-");
  const lines = [
    "# Open-model bug-catch benchmark: results",
    "",
    `${ids.length} real bug fixes from express, axios, requests, flask, ky, lodash and koa. Each fix is reversed, so the model reviews the diff that puts the bug back. Only the diff is given; no repository, title or description.`,
    "",
    "| Model | Ran on | Caught the real bug | Finding inside the changed hunk | Findings that missed the bug | No findings | Review failed |",
    "|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.m} | ${RAN_ON[r.m] || "?"} | **${r.caught} / ${r.runs} (${pct(r.caught, r.runs)})** | ${r.near} / ${r.runs} | ${r.noisy} | ${r.empty} | ${r.failed} |`),
    "",
    "\"Caught\" means a finding describes the actual defect that the upstream fix corrected (judged by hand, see `judgments.json`). \"Inside the changed hunk\" is the automatic check: a finding in the right file within 8 lines of a changed line, whatever it says. \"Review failed\" means CodeOtter could not finish the review in two attempts, usually because the model did not return the JSON the review needs. gpt-oss-20b ran on 20 of the 24 cases before Groq's daily free limit ran out.",
    "",
  ];
  writeFileSync(join(here, "RESULTS.md"), lines.join("\n"));
  console.log(lines.join("\n"));
}
