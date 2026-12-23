#!/usr/bin/env node
// Turns each real bug-fix commit in cases.json into a diff that puts the bug back.
// Writes cases/<id>/bug.diff and cases/<id>/meta.json. Needs the GitHub CLI (gh).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const gh = (path, raw = false) => {
  const out = execFileSync("gh", ["api", ...(raw ? ["-H", "Accept: application/vnd.github.raw"] : []), path], { encoding: "utf8", maxBuffer: 1 << 28 });
  return raw ? out : JSON.parse(out);
};

/** Line ranges, in the buggy file, that the reversed fix touches. */
function changedLines(diff) {
  const ranges = [];
  let line = 0;
  let start = null;
  const close = () => { if (start !== null) { ranges.push([start, Math.max(start, line - 1)]); start = null; } };
  for (const l of diff.split("\n")) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
    if (h) { close(); line = Number(h[1]); continue; }
    if (!line || l.startsWith("+++") || l.startsWith("---")) continue;
    if (l.startsWith("+")) { if (start === null) start = line; line++; }
    else if (l.startsWith("-")) { if (start === null) start = line; }
    else { close(); line++; }
  }
  close();
  return ranges;
}

const cases = JSON.parse(readFileSync(join(here, "cases.json"), "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "co-bench-"));
for (const c of cases) {
  const commit = gh(`repos/${c.repo}/commits/${c.sha}`);
  const parent = commit.parents[0].sha;
  const id = `${c.repo.replace("/", "__")}__${c.sha.slice(0, 7)}`;
  const fixed = join(tmp, `${id}.fixed`);
  const buggy = join(tmp, `${id}.buggy`);
  writeFileSync(fixed, gh(`repos/${c.repo}/contents/${c.file}?ref=${commit.sha}`, true));
  writeFileSync(buggy, gh(`repos/${c.repo}/contents/${c.file}?ref=${parent}`, true));
  const r = spawnSync("git", ["diff", "--no-index", "--no-color", "-U8", fixed, buggy], { encoding: "utf8", maxBuffer: 1 << 28 });
  const body = r.stdout.split("\n").filter((l) => !/^(diff --git|index |--- |\+\+\+ )/.test(l)).join("\n");
  const diff = `diff --git a/${c.file} b/${c.file}\n--- a/${c.file}\n+++ b/${c.file}\n${body}`;
  const dir = join(here, "cases", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "bug.diff"), diff);
  const meta = {
    id,
    repo: c.repo,
    file: c.file,
    fixCommit: commit.sha,
    fixUrl: commit.html_url,
    fixTitle: commit.commit.message.split("\n")[0],
    bugLines: changedLines(diff),
  };
  writeFileSync(join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`${id}\t${meta.bugLines.map((x) => x.join("-")).join(",")}\t${meta.fixTitle}`);
}
