// Pull request comment bodies.
import { attribution } from "./config.ts";
import { HOTSPOTS } from "./diff.ts";
import { beforeHunk } from "./diff-parse.ts";
import { issueLabel } from "./context.ts";
import { deriveSuggestionFromDetail, S1_SCORES } from "./engines.ts";
import { allFindingsPrompt, fence, promptDetails } from "./fix.ts";
import { repoLabel } from "./git.ts";
import { sayer, shownFinding } from "./language.ts";
import { cell, detailsUrl, gateRow, SCORE_ROWS } from "./merge-checks.ts";
import { relatedCount } from "./related.ts";
import { effort, gateStatus, repoOf, VERDICT } from "./views.ts";
import type { LinkedIssue } from "./context.ts";
import type { Say } from "./language.ts";
import type { BlastRadius, ChangedFile, OutsideImpact } from "./diff.ts";
import type { Gate, ScoreKey } from "./engines.ts";
import type { ReviewBody, ReviewRecord } from "./review.ts";
import { isTestFile } from "./test-files.ts";

type ScoresCommentInput = Pick<ReviewRecord, "pr" | "blast" | "review"> & Partial<Pick<ReviewRecord, "gates" | "linkedIssues" | "headSha" | "incremental">>;
type MermaidInput = { pr: ReviewRecord["pr"]; blast?: Partial<BlastRadius>; review?: Partial<ReviewBody>; outsideDiffImpact?: OutsideImpact };
type ReviewCommentInput = ScoresCommentInput & MermaidInput & Partial<Pick<ReviewRecord, "rulesFromHead">> & { guide?: string | null };

const issueLink = (i: LinkedIssue): string => (i.url ? `[${issueLabel(i)} ${i.title}](${i.url})` : `${issueLabel(i)} ${i.title}`);
const deltaNote = (i: NonNullable<ReviewRecord["incremental"]>, t: Say): string => i.rerun
  ? `⚡ **${t("Re-run on the same commit")}:** \`${i.headSha.slice(0, 7)}\` (${t("full diff")})`
  : i.rewritten || i.merged
  ? `⚡ **${t(i.rewritten ? "Re-review after rebase" : "Re-review after merge")}:** \`${i.prevSha.slice(0, 7)}\` → \`${i.headSha.slice(0, 7)}\` (${t("full diff")})`
  : `⚡ **${t("Incremental delta")}:** \`${i.prevSha.slice(0, 7)}\` → \`${i.headSha.slice(0, 7)}\` (${i.newCommits.length} ${t(i.newCommits.length === 1 ? "new commit" : "new commits")})`;
const checksTable = (t: Say, column: string, rows: string[]): string[] => (rows.length ? ["", `#### ${t("Pre-merge checks")}`, `| ${t(column)} | ${t("Status")} |`, "| :--- | :--- |", ...rows] : []);
const footer = (prUrl: string, t: Say): string[] => ["", "---", `🔗 **[${t("View full review details on CodeOtter")} →](${detailsUrl(prUrl)})**${attribution()}`];
const scoreRow = (t: Say, key: ScoreKey, label: string, val: number): string => {
  const assessment = S1_SCORES[key]?.[Math.min(4, Math.max(0, Math.round((Number(val) || 0) / 25)))];
  return `| **${t(label)}** | **${val}** / 100 | ${assessment ? t(assessment) : ""} |`;
};
const statusText = (t: Say, g: Gate): string => gateStatus(g).replace(/[A-Z]\w*$/, (word) => t(word));

export function formatScoresComment(r: ScoresCommentInput): string {
  const { pr, blast, review: v, gates = [], linkedIssues = [], headSha, incremental } = r;
  const t = sayer(v);
  const [quality, ...otherScores] = SCORE_ROWS.map(([key, label]) => scoreRow(t, key, label, v.scores[key]));
  const shaNote = incremental ? deltaNote(incremental, t) : headSha ? `**${t("Reviewed commit")}:** \`${headSha.slice(0, 7)}\`` : "";
  return [
    `<!-- codeotter:scores -->`,
    `### 🦦 CodeOtter — ${t("Review Scores")}`,
    ...(shaNote ? ["", shaNote] : []),
    ...(linkedIssues.length ? ["", `**${t("Linked issue(s)")}:** ${linkedIssues.map(issueLink).join(" · ")}`] : []),
    "",
    `| ${t("Metric")} | ${t("Score")} | ${t("Assessment")} |`,
    `| :--- | :---: | :--- |`,
    quality,
    scoreRow(t, "blast_radius", "Blast radius", blast.score),
    ...otherScores,
    ...checksTable(t, "Gate", gates.map((g) => gateRow(g, `${statusText(t, g)} (${Math.round(g.yes * 100)}% ${t("yes")})`, t))),
    ...footer(pr.url, t),
  ].join("\n");
}

function cleanMermaidText(s: string | undefined, max = 42): string {
  const clean = String(s || "")
    .replace(/["[\]`<>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** `relatedUsages` names related repositories and their files: only for a record already passed through `forViewer()`, never for a posted comment. */
export function buildBlastMermaid(r: MermaidInput, { relatedUsages = false }: { relatedUsages?: boolean } = {}): string {
  const { pr: p, blast: b = {}, review: v = {} } = r;
  const say = sayer(v);
  const t = (text: string) => cleanMermaidText(say(text), 60);
  const walkthrough = (Array.isArray(v.walkthrough) ? v.walkthrough : []).filter((w) => typeof w?.file === "string");
  const files: ChangedFile[] = p.files?.length
    ? p.files
    : walkthrough.map((w) => ({ path: w.file, additions: 0, deletions: 0 }));
  const walkMap = new Map<string, string>();
  for (const w of walkthrough) {
    if (w.file && w.change) walkMap.set(w.file, w.translation || w.change);
  }

  const out = [
    "flowchart LR",
    "  classDef pr fill:#111c2d,stroke:#38bdf8,stroke-width:2px,color:#f8fafc",
    "  classDef cohort fill:#131b26,stroke:#64748b,stroke-width:1.5px,color:#f1f5f9",
    "  classDef file fill:#0b1017,stroke:#334155,stroke-width:1px,color:#e2e8f0",
    "  classDef hotspot fill:#291507,stroke:#f59e0b,stroke-width:2px,color:#fef3c7",
    "  classDef test fill:#072415,stroke:#22c55e,stroke-width:1.5px,color:#dcfce7",
  ];

  const prHead = cleanMermaidText(p.headRefName || "head", 20);
  const prBase = cleanMermaidText(p.baseRefName || "main", 18);
  out.push(
    `  PR["PR #${p.number}: ${prHead} -> ${prBase}<br/>${t("files")}: ${p.changedFiles} (+${p.additions} / -${p.deletions}) · ${t("Blast radius")} ${b.score ?? 0}/100"]:::pr`,
  );

  const cohortMap = new Map<string, ChangedFile[]>();
  for (const f of files) {
    const parts = f.path.split("/");
    const key = parts.length > 1 ? parts.slice(0, Math.min(2, parts.length - 1)).join("/") : "(root)";
    cohortMap.set(key, [...(cohortMap.get(key) || []), f]);
  }

  const cohortEntries = [...cohortMap.entries()].slice(0, 6);
  const firstCohort = cohortEntries.length ? "C0" : "PR";

  cohortEntries.forEach(([cohortKey, cFiles], cIdx) => {
    const cid = `C${cIdx}`;
    const add = cFiles.reduce((n, f) => n + (f.additions || 0), 0);
    const del = cFiles.reduce((n, f) => n + (f.deletions || 0), 0);
    out.push(`  ${cid}["${cleanMermaidText(cohortKey, 26)} (${cFiles.length})<br/>+${add} / -${del}"]:::cohort`);
    out.push(`  PR --> ${cid}`);
  });

  let fileCounter = 0;
  const maxFilesShown = 8;
  const hotspotLinks = new Map<string, Set<string>>();
  for (const h of b.hotspots || []) hotspotLinks.set(h, new Set());

  cohortEntries.forEach(([, cFiles], cIdx) => {
    const cid = `C${cIdx}`;
    for (const f of cFiles) {
      for (const [hName, re] of HOTSPOTS) {
        if (re.test(f.path)) {
          if (!hotspotLinks.has(hName)) hotspotLinks.set(hName, new Set());
          hotspotLinks.get(hName)!.add(cid);
        }
      }
      if (fileCounter >= maxFilesShown) continue;
      const fid = `F${fileCounter++}`;
      const base = f.path.split("/").pop() || f.path;
      const isTest = isTestFile(f.path);
      const wChange = walkMap.get(f.path);
      const summaryBit = wChange ? ` · ${cleanMermaidText(wChange, 22)}` : "";
      const role = isTest ? "test" : "file";
      const prefix = isTest ? "🧪 " : "";
      out.push(
        `  ${fid}["${prefix}${cleanMermaidText(base, 24)}<br/>+${f.additions} / -${f.deletions}${summaryBit}"]:::${role}`,
      );
      out.push(`  ${cid} --> ${fid}`);
    }
  });

  if (files.length > maxFilesShown) {
    const rem = files.length - maxFilesShown;
    out.push(`  FMORE["${t("more modified files")}: +${rem}<br/>${t("Cohorts")}: ${cohortMap.size}"]:::file`);
    out.push(`  ${firstCohort} --> FMORE`);
  }

  let hIdx = 0;
  for (const [hName, fromIds] of hotspotLinks.entries()) {
    const hid = `H${hIdx++}`;
    out.push(`  ${hid}["⚠️ ${t("Hotspot")}: ${cleanMermaidText(hName, 24)}<br/>${t("Blast radius impact")}"]:::hotspot`);
    if (fromIds.size) {
      for (const src of fromIds) out.push(`  ${src} -.-> ${hid}`);
    } else {
      out.push(`  PR -.-> ${hid}`);
    }
  }

  const testCount = b.testFiles ?? files.filter((f) => isTestFile(f.path)).length;
  if (testCount > 0) {
    out.push(`  TVERIFY["🧪 ${t("Test files")}: ${testCount}<br/>${t("Verifying cohort changes")}"]:::test`);
    out.push(`  ${firstCohort} --> TVERIFY`);
  } else {
    out.push(`  TNONE["⚠️ ${t("Test files")}: 0<br/>${t("No test coverage in diff")}"]:::hotspot`);
    out.push(`  PR -.-> TNONE`);
  }

  if (r.outsideDiffImpact?.callers?.length) {
    out.push("  classDef outside fill:#261205,stroke:#ea580c,stroke-width:1.5px,color:#ffedd5");
    const topCallers = r.outsideDiffImpact.callers.slice(0, 4);
    topCallers.forEach((c, idx) => {
      const ocid = `OC${idx}`;
      const baseFile = c.file.split("/").pop() || c.file;
      out.push(`  ${ocid}["🌐 ${t("Outside")}: ${cleanMermaidText(baseFile, 18)}:${c.line}<br/>${t("calls")} ${cleanMermaidText(c.symbol, 16)}()"]:::outside`);
      out.push(`  ${firstCohort} -.->|"${t("calls")} ${cleanMermaidText(c.symbol, 14)}"| ${ocid}`);
    });
  }
  const relatedClass = "  classDef related fill:#1e1033,stroke:#a855f7,stroke-width:1.5px,color:#f3e8ff";
  const rel = relatedCount(r.outsideDiffImpact);
  const usages = r.outsideDiffImpact?.relatedCallers ?? [];
  const hidden = r.outsideDiffImpact?.relatedHidden ?? 0;
  if (relatedUsages && (usages.length || hidden)) {
    out.push(relatedClass);
    usages.slice(0, 6).forEach((c, idx) => {
      const base = c.file.split("/").pop() || c.file;
      out.push(`  RC${idx}["🔗 ${cleanMermaidText(repoLabel(c.repo || ""), 26)}<br/>${cleanMermaidText(base, 18)}${c.line ? `:${c.line}` : ""} ${t("uses")} ${cleanMermaidText(c.symbol, 16)}"]:::related`);
      out.push(`  PR -.->|"${cleanMermaidText(c.symbol, 14)}"| RC${idx}`);
    });
    if (hidden) {
      out.push(`  RCH["🔗 ${t("usages in repositories not assigned to you")}: ${hidden}"]:::related`);
      out.push("  PR -.-> RCH");
    }
  } else if (!relatedUsages && rel.usages) {
    out.push(relatedClass);
    out.push(`  RR0["🔗 ${t("Related Repositories")}<br/>${t("usages of changed symbols")}: ${rel.usages} · ${t("related repositories")}: ${rel.repos}"]:::related`);
    out.push(`  PR -.->|"${t("used by")}"| RR0`);
  }

  return out.join("\n");
}

export function formatReviewComment(r: ReviewCommentInput, { agentPrompts = false, repo = "" }: { agentPrompts?: boolean; repo?: string } = {}): string {
  const { pr, blast, review: v, gates = [], linkedIssues = [], headSha, incremental } = r;
  const t = sayer(v);
  const custom = gates.filter((g) => g.mode);
  const vl = v.verdict ? t(VERDICT[v.verdict]?.[0] || "Commented") : "";
  const e = effort(blast);
  const open = (v.findings || []).filter((f) => !f.dismissed && f.severity !== "nit");
  const actionable = open.map((f) => shownFinding(deriveSuggestionFromDetail(f, "")));
  const resolved = incremental?.resolvedFindings || [];
  const related = relatedCount(r.outsideDiffImpact);
  const prompt = agentPrompts && open.length ? promptDetails(allFindingsPrompt({ repo: repo || repoOf(pr), pr, guide: r.guide }, open)) : "";
  const lines = [
    `<!-- codeotter:review -->`,
    `### 🦦 CodeOtter — ${t("PR Review Summary")}`,
    "",
    `${vl ? `**${t("Verdict")}:** ${vl} · ` : ""}**${t("Review effort")}:** 🎯 ${e.n} (${t(e.label)}, ~${e.mins} ${t("min")}) · **${t("Actionable findings")}:** ${actionable.length}${headSha ? ` · **${t("Commit")}:** \`${headSha.slice(0, 7)}\`` : ""}`,
    ...(incremental
      ? [
          "",
          `${deltaNote(incremental, t)}${resolved.length ? ` · ✅ **${resolved.length} ${t(resolved.length === 1 ? "prior finding resolved" : "prior findings resolved")}**` : ""}`,
        ]
      : []),
    ...(r.rulesFromHead?.files.length
      ? [
          "",
          `📐 **${t("Rules from head")}** \`${r.rulesFromHead.ref.slice(0, 7)}\`: ${r.rulesFromHead.files.map((f) => `\`${cell(f)}\``).join(", ")}${r.rulesFromHead.ignored.length ? ` · ${t("ignored from head, base applies")}: ${r.rulesFromHead.ignored.map((k) => `\`${cell(k)}\``).join(", ")}` : ""}`,
        ]
      : []),
    ...(linkedIssues.length
      ? [
          "",
          `#### ${t("Linked Issues & Requirements")}`,
          ...linkedIssues.map((i) => {
            const req = (i.body || "").trim().replace(/\s+/g, " ").slice(0, 220);
            return `- ${issueLink(i)}${i.state ? ` (${i.state})` : ""}${req ? ` — ${req}${(i.body || "").trim().length > 220 ? "…" : ""}` : ""}`;
          }),
        ]
      : []),
    ...checksTable(t, "Check", custom.map((g) => gateRow(g, statusText(t, g), t))),
    ...(v.summary ? ["", `#### ${t("Summary")}`, v.translation?.summary || v.summary] : []),
    ...(actionable.length
      ? [
          "",
          `#### ${t("Actionable Findings")} (${actionable.length})`,
          ...actionable.flatMap((f, idx) => {
            const explanation = beforeHunk(f.detail).trim();
            return [
              "",
              `${idx + 1}. **[${t(String(f.severity || "low").toUpperCase())}] \`${f.file}${f.line ? `:L${f.line}` : ""}\`** — **${f.title}**`,
              ...(explanation ? [`   ${explanation}`] : []),
              ...(f.suggestion ? [fence(String(f.suggestion), "suggestion")] : []),
            ];
          }),
          ...(prompt ? ["", prompt] : []),
        ]
      : []),
    ...(resolved.length
      ? [
          "",
          `#### ✅ ${t("Resolved since")} \`${incremental!.prevSha.slice(0, 7)}\` (${resolved.length})`,
          ...resolved.map(shownFinding).map((f) => `- ~~**[${t(f.severity.toUpperCase())}] \`${f.file}\`**: ${f.title}~~`),
        ]
      : []),
    ...(r.outsideDiffImpact?.callers?.length
      ? [
          "",
          `#### 🌐 ${t("Outside-Diff Call Graph Impact")} (${t("callers")}: ${r.outsideDiffImpact.outsideCallers} · ${t("un-modified files")}: ${r.outsideDiffImpact.uniqueFiles})`,
          `${t("The following un-modified files in the repository depend on symbols altered in this diff (verified for contract and exception safety)")}:`,
          ...r.outsideDiffImpact.callers.slice(0, 5).map((c) => `- \`${c.file}:${c.line}\`: ${t("calls")} \`${c.symbol}()\` — \`${c.snippet.slice(0, 100)}\``),
        ]
      : []),
    ...(related.usages
      ? ["", `#### 🔗 ${t("Related Repositories")}: ${t("usages of changed symbols")}: ${related.usages} · ${t("related repositories")}: ${related.repos} (${t("details on CodeOtter")})`]
      : []),
    "",
    `## ${t("Architecture & Blast Radius Graph")}`,
    "```mermaid",
    buildBlastMermaid(r),
    "```",
    ...footer(pr.url, t),
  ];
  return lines.join("\n");
}
