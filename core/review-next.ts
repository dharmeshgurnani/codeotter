// Review next: the open pull requests of the viewer's repositories in the active organization, ranked. The priority is
// plain arithmetic over what the engines already stored (fast triage, the last review) and the pull request's own
// timestamps, size and draft flag. Nothing here scores a pull request: one without a triage or review ranks by waiting
// time only and shows "unscored". Related pull requests (same linked issue or ticket, stacked branches, a shared branch
// prefix) form a group and sit together, ordered by the group's top priority.
// Reviewers come from the forge's pull request list (forges.ts / git.ts: pending requests, who has reviewed). The SLA is
// time to the first review: per organization (settings key reviewSla) or per repository (repoSettings[repo].queue); at
// AT_RISK of it a pull request is at risk, past it overdue, and a submitted review ends the clock.
import { openPrs, parsePrUrl, repoLabel } from "./git.ts";
import { store } from "./store.ts";
import { parseLinkedIssueRefs } from "./context.ts";
import { ticketRefs, trackerSettings } from "./trackers.ts";
import { visibleRepos } from "./access.ts";
import type { Viewer } from "./access.ts";
import type { PullRequest } from "./forges.ts";
import type { ReviewRecord } from "./review.ts";
import type { QueueSetting, TriageResult } from "./store.ts";
import type { TrackerSettings } from "./trackers.ts";
import type { Cell, ReportSection, Tone } from "./views.ts";

// What the queue reads of an open pull request (openPrs() rows; GitHub's lack files and commits).
export type OpenPr = Pick<PullRequest, "url" | "number" | "title" | "updatedAt" | "additions" | "deletions" | "changedFiles" | "isDraft" | "baseRefName" | "headRefName" | "headRefOid" | "body">
  & Partial<Pick<PullRequest, "createdAt" | "author" | "reviewRequests" | "reviewedBy">>;
// `repoQueue`: repoSettings[repo].queue per repository (SLA override, suggested reviewers).
export interface QueueInputs { reviews: ReviewRecord[]; triage: Record<string, TriageResult>; sla: Record<string, number>; repoQueue?: Record<string, QueueSetting>; tickets?: TrackerSettings; now?: number }
export type SlaState = "overdue" | "at_risk" | "";
export interface QueueItem {
  pr: OpenPr;
  repo: string;
  rank: number;
  priority: number;
  // the terms that add up to the priority, shown in the Priority cell's tooltip
  parts: [string, number][];
  scored: boolean;
  risk: number | null;
  blast: number | null;
  gates: { total: number; failed: number; blocked: number } | null;
  verdict: string;
  // scores from a commit other than the current head
  outdated: boolean;
  waitingHours: number;
  ageHours: number;
  // the SLA in force (0: none), and where the pull request stands against it
  slaHours: number;
  overdue: boolean;
  atRisk: boolean;
  // pending review requests and who has reviewed; null where the git server's list does not say
  requested: string[] | null;
  reviewedBy: string[] | null;
  // no reviewer requested and none has reviewed (never a draft); `suggested`: the repository's default reviewers then
  unassigned: boolean;
  suggested: string[];
  group: { id: string; label: string; size: number } | null;
}

// The weights, in one place so the tooltip and the docs can say exactly how the order is made.
export const WEIGHTS = {
  risk: 0.4, // × correctness risk 0-100
  blast: 0.2, // × blast radius 0-100
  failedGate: 8, // per failed warn gate, at most maxGates counted
  blockedGate: 12, // per failed block gate
  maxGates: 3,
  verdict: { request_changes: 10, comment: 0, approve: -10 } as Record<string, number>,
  waitPerDay: 6, // since the last update, capped at maxWait
  maxWait: 30,
  overdue: 15,
  atRisk: 8, // at AT_RISK of the SLA
  unassigned: 10, // no reviewer requested
  small: 5, // ≤ smallLines changed lines: a quick one
  smallLines: 50,
  large: -5, // > largeLines changed lines
  largeLines: 1000,
  draft: -40,
};

const HOUR = 36e5;
export const AT_RISK = 0.75;
// A reviewer filter value no login can take: pull requests without a reviewer.
export const NO_REVIEWER = "~none";
export const SLA_MAX = 8760;
const REVIEWERS_MAX = 20;
// A repository's queue settings from a settings body (untrusted): slaHours blank = the organization's, else whole hours
// 0..SLA_MAX; reviewers one per line (or a list), trimmed, no repeats, at most REVIEWERS_MAX of at most 100 characters.
export function queueSetting(v: Record<string, unknown>): QueueSetting {
  const out: QueueSetting = {};
  const raw = v.slaHours;
  if (raw !== "" && raw !== null && raw !== undefined) {
    const hours = Number(raw);
    if (!Number.isInteger(hours) || hours < 0 || hours > SLA_MAX) throw new Error(`Review SLA: whole hours, 0 to ${SLA_MAX}`);
    out.slaHours = hours;
  }
  const lines = Array.isArray(v.reviewers) ? v.reviewers.map(String) : String(v.reviewers ?? "").split(/[\n,]/);
  const names = lines.map((x) => x.trim().replace(/^@/, "")).filter((x, i, all) => x && all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
  if (names.some((x) => x.length > 100 || [...x].some((ch) => ch.charCodeAt(0) < 32))) throw new Error("Suggested reviewers: one login per line");
  if (names.length > REVIEWERS_MAX) throw new Error(`Suggested reviewers: at most ${REVIEWERS_MAX}`);
  if (names.length) out.reviewers = names;
  return out;
}
const orgOf = (repo: string) => repo.split("/")[0] || "";
const lower = (s: string) => s.toLowerCase();

// The SLA in hours for a repository: its own (0 switches it off there), else its organization's, else none.
export function slaHoursOf(repo: string, sla: Record<string, number>, repoQueue: Record<string, QueueSetting> = {}): number {
  const own = repoQueue[repo]?.slaHours;
  if (typeof own === "number" && Number.isFinite(own) && own >= 0) return own;
  return Number(sla[orgOf(repo)] ?? sla[""] ?? 0) || 0;
}
// Time to the first review against the SLA: drafts and reviewed pull requests are never at risk or overdue.
export function slaState(pr: Pick<OpenPr, "isDraft" | "reviewedBy" | "createdAt" | "updatedAt">, slaHours: number, now = Date.now()): SlaState {
  if (pr.isDraft || !slaHours || pr.reviewedBy?.length) return "";
  const opened = time(pr.createdAt) || time(pr.updatedAt);
  if (!Number.isFinite(opened)) return "";
  const age = (now - opened) / HOUR;
  return age >= slaHours ? "overdue" : age >= slaHours * AT_RISK ? "at_risk" : "";
}
// Overdue and at-risk counts over open pull requests (the sidebar's alert).
export function slaCounts(open: OpenPr[], { sla, repoQueue = {}, now = Date.now() }: Pick<QueueInputs, "sla" | "repoQueue" | "now">): { overdue: number; atRisk: number } {
  const out = { overdue: 0, atRisk: 0 };
  for (const pr of open) {
    const st = slaState(pr, slaHoursOf(parsePrUrl(pr.url)?.repo || "", sla, repoQueue), now);
    if (st === "overdue") out.overdue++;
    else if (st === "at_risk") out.atRisk++;
  }
  return out;
}
// No reviewer requested and none has reviewed. Unknown (the server's list does not say) is not unassigned.
export const unassigned = (pr: Pick<OpenPr, "isDraft" | "reviewRequests" | "reviewedBy">) =>
  !pr.isDraft && Array.isArray(pr.reviewRequests) && !pr.reviewRequests.length && !pr.reviewedBy?.length;
// Open pull requests waiting on one reviewer's pending request (case-insensitive), or with none (NO_REVIEWER).
export function byReviewer<P extends OpenPr>(open: P[], reviewer: string): P[] {
  if (!reviewer) return open;
  if (reviewer === NO_REVIEWER) return open.filter(unassigned);
  return open.filter((p) => (p.reviewRequests || []).some((r) => lower(r) === lower(reviewer)));
}
const time = (s: string | undefined) => { const t = Date.parse(s || ""); return Number.isFinite(t) ? t : NaN; };
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : null);
const round1 = (n: number) => Math.round(n * 10) / 10;

// The branch a stack or a series shares: feat/auth-1 and feat/auth-2 → feat/auth; a/b/c → a/b. "" when there is none.
export function branchPrefix(branch: string): string {
  const b = String(branch || "");
  const series = /^(.+\/[^/]*[a-z])[-_.]\d{1,2}$/i.exec(b);
  if (series) return series[1];
  const parts = b.split("/");
  return parts.length >= 3 ? parts.slice(0, -1).join("/") : "";
}

// Every key that ties a pull request to others: linked issues and tickets, its own head and base branch (stacks) and
// its branch prefix. Kinds rank the group label: an issue names the group before a stack, a stack before a prefix.
type Key = { kind: 0 | 1 | 2; id: string; label: string };
function keysOf(pr: OpenPr, repo: string, review: ReviewRecord | undefined, tickets: TrackerSettings): { links: Key[]; head: string; base: string } {
  const links: Key[] = [];
  for (const r of parseLinkedIssueRefs(repo, pr)) links.push({ kind: 0, id: `issue:${r.repo}#${r.number}`, label: r.repo === repo ? `#${r.number}` : `${repoLabel(r.repo)}#${r.number}` });
  for (const i of review?.linkedIssues || []) {
    if (i.key) links.push({ kind: 0, id: `ticket:${i.key}`, label: i.key });
    else if (i.repo && i.number) links.push({ kind: 0, id: `issue:${i.repo}#${i.number}`, label: i.repo === repo ? `#${i.number}` : `${repoLabel(i.repo)}#${i.number}` });
  }
  for (const t of ticketRefs(pr, tickets)) links.push({ kind: 0, id: `ticket:${t.key}`, label: t.key });
  const prefix = branchPrefix(pr.headRefName);
  if (prefix) links.push({ kind: 2, id: `prefix:${repo}:${prefix}`, label: `${prefix}/*` });
  return { links, head: pr.headRefName ? `${repo}:${pr.headRefName}` : "", base: pr.baseRefName ? `${repo}:${pr.baseRefName}` : "" };
}

// The latest finished review per pull request URL.
function latestReviews(reviews: ReviewRecord[]): Map<string, ReviewRecord> {
  const m = new Map<string, ReviewRecord>();
  for (const r of reviews) {
    if (r.pending || !r.pr?.url) continue;
    const prev = m.get(r.pr.url);
    if (!prev || time(r.at) > time(prev.at)) m.set(r.pr.url, r);
  }
  return m;
}

export function rankQueue(open: OpenPr[], { reviews, triage, sla, repoQueue = {}, tickets = {}, now = Date.now() }: QueueInputs): QueueItem[] {
  const byUrl = latestReviews(reviews);
  const items = open.map((pr): QueueItem & { keys: ReturnType<typeof keysOf> } => {
    const repo = parsePrUrl(pr.url)?.repo || "";
    const rv = byUrl.get(pr.url);
    const tr = triage[pr.url];
    const t = tr && !tr.error && num(tr.risk) !== null ? tr : undefined;
    // the newer of the triage and the review supplies risk and blast radius; gates and verdict only come from a review
    const fromTriage = !!t && (!rv || time(t.at) >= time(rv.at));
    const risk = fromTriage ? num(t?.risk) : num(rv?.review?.scores?.correctness_risk);
    const blast = fromTriage ? num(t?.blast) : num(rv?.blast?.score);
    const scored = risk !== null || blast !== null;
    const gs = rv?.gates || [];
    const gates = rv ? { total: gs.length, failed: gs.filter((g) => !g.pass).length, blocked: gs.filter((g) => !g.pass && g.mode === "block").length } : null;
    const verdict = rv?.review?.verdict || "";
    const sha = fromTriage ? t?.headSha : rv?.headSha;
    const outdated = scored && !!sha && !!pr.headRefOid && sha !== pr.headRefOid;
    const updated = time(pr.updatedAt);
    const opened = time(pr.createdAt) || updated;
    const waitingHours = Number.isFinite(updated) ? Math.max(0, (now - updated) / HOUR) : 0;
    const ageHours = Number.isFinite(opened) ? Math.max(0, (now - opened) / HOUR) : waitingHours;
    const slaHours = slaHoursOf(repo, sla, repoQueue);
    const st = slaState(pr, slaHours, now);
    const overdue = st === "overdue";
    const atRisk = st === "at_risk";
    const requested = Array.isArray(pr.reviewRequests) ? pr.reviewRequests : null;
    const reviewedBy = Array.isArray(pr.reviewedBy) ? pr.reviewedBy : null;
    const none = unassigned(pr);
    const author = lower(pr.author?.login || "");
    const suggested = none ? (repoQueue[repo]?.reviewers || []).filter((r) => lower(r) !== author) : [];
    const lines = (Number(pr.additions) || 0) + (Number(pr.deletions) || 0);
    const parts: [string, number][] = [];
    if (risk !== null) parts.push([`risk ${risk} × ${WEIGHTS.risk}`, round1(risk * WEIGHTS.risk)]);
    if (blast !== null) parts.push([`blast ${blast} × ${WEIGHTS.blast}`, round1(blast * WEIGHTS.blast)]);
    if (gates?.failed) {
      const warn = Math.min(WEIGHTS.maxGates, gates.failed - gates.blocked);
      const block = Math.min(WEIGHTS.maxGates, gates.blocked);
      if (block) parts.push([`${block} blocking gate${block === 1 ? "" : "s"} failed`, block * WEIGHTS.blockedGate]);
      if (warn > 0) parts.push([`${warn} gate${warn === 1 ? "" : "s"} failed`, warn * WEIGHTS.failedGate]);
    }
    if (verdict && WEIGHTS.verdict[verdict]) parts.push([verdict.replace("_", " "), WEIGHTS.verdict[verdict]]);
    parts.push([`waiting ${duration(waitingHours)}`, round1(Math.min(WEIGHTS.maxWait, (waitingHours / 24) * WEIGHTS.waitPerDay))]);
    if (overdue) parts.push([`over the ${slaHours}h SLA`, WEIGHTS.overdue]);
    if (atRisk) parts.push([`${Math.round(AT_RISK * 100)}% of the ${slaHours}h SLA`, WEIGHTS.atRisk]);
    if (none) parts.push(["no reviewer", WEIGHTS.unassigned]);
    if (lines <= WEIGHTS.smallLines) parts.push([`${lines} lines`, WEIGHTS.small]);
    else if (lines > WEIGHTS.largeLines) parts.push([`${lines} lines`, WEIGHTS.large]);
    if (pr.isDraft) parts.push(["draft", WEIGHTS.draft]);
    const priority = Math.round(parts.reduce((n, [, v]) => n + v, 0));
    return { pr, repo, rank: 0, priority, parts, scored, risk, blast, gates, verdict, outdated, waitingHours, ageHours, slaHours, overdue, atRisk, requested, reviewedBy, unassigned: none, suggested, group: null, keys: keysOf(pr, repo, rv, tickets) };
  });

  // Union-find over shared keys, plus stacks: a pull request whose base is another open one's head.
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => { const x = find(a), y = find(b); if (x !== y) parent[Math.max(x, y)] = Math.min(x, y); };
  const seen = new Map<string, number>();
  items.forEach((it, i) => {
    for (const k of it.keys.links) { const j = seen.get(k.id); if (j === undefined) seen.set(k.id, i); else union(i, j); }
  });
  const heads = new Map(items.map((it, i) => [it.keys.head, i] as const).filter(([h]) => h));
  const stacked = new Set<number>();
  items.forEach((it, i) => { const j = heads.get(it.keys.base); if (j !== undefined && j !== i) { union(i, j); stacked.add(i).add(j); } });

  const members = new Map<number, number[]>();
  items.forEach((_, i) => { const r = find(i); members.set(r, [...(members.get(r) || []), i]); });
  for (const [root, ids] of members) {
    if (ids.length < 2) continue;
    // the label: the most specific key at least two members share (issue/ticket, then stack, then prefix)
    const count = new Map<string, { key: Key; n: number }>();
    for (const i of ids) for (const k of items[i].keys.links) { const c = count.get(k.id); if (c) c.n++; else count.set(k.id, { key: k, n: 1 }); }
    const shared = [...count.values()].filter((c) => c.n >= 2).sort((a, b) => a.key.kind - b.key.kind || b.n - a.n);
    const stack = ids.filter((i) => stacked.has(i));
    const best = shared[0] && (shared[0].key.kind === 0 || !stack.length) ? shared[0].key.label : stack.length ? `stack on ${items[stack.sort((a, b) => a - b)[0]].pr.headRefName}` : shared[0]?.key.label || "related";
    for (const i of ids) items[i].group = { id: `g${root}`, label: best, size: ids.length };
  }

  // Order: groups by their best priority, members together by priority; then most waiting first, then newest number.
  const cmp = (a: QueueItem, b: QueueItem) => b.priority - a.priority || b.waitingHours - a.waitingHours || a.pr.number - b.pr.number;
  const top = new Map<number, QueueItem>();
  items.forEach((it, i) => { const r = find(i); const t = top.get(r); if (!t || cmp(it, t) < 0) top.set(r, it); });
  const order = items.map((it, i) => ({ it, head: top.get(find(i)) as QueueItem, root: find(i) }))
    .sort((a, b) => cmp(a.head, b.head) || a.root - b.root || cmp(a.it, b.it));
  return order.map(({ it }, n) => {
    const { keys: _keys, ...item } = it;
    return { ...item, rank: n + 1 };
  });
}

// 3h, 2d 4h; under an hour reads "<1h".
export function duration(hours: number): string {
  if (hours < 1) return "<1h";
  if (hours < 48) return `${Math.floor(hours)}h`;
  const d = Math.floor(hours / 24), h = Math.floor(hours % 24);
  return h ? `${d}d ${h}h` : `${d}d`;
}
const scoreTone = (n: number): Tone => (n >= 70 ? "bad" : n >= 40 ? "warn" : "ok");

// The Reviewers cell: none requested (warn, with the repository's suggestions), pending requests (info), or reviewed (ok).
function reviewersCell(it: QueueItem): Cell {
  if (it.unassigned) return { text: it.suggested.length ? `no reviewer · suggested ${it.suggested.join(", ")}` : "no reviewer", tone: "warn" };
  const done = it.reviewedBy?.length ? `Reviewed: ${it.reviewedBy.join(", ")}` : "";
  if (it.requested?.length) return { text: it.requested.join(", "), tone: "info", info: [`Pending: ${it.requested.join(", ")}`, done].filter(Boolean).join(" · ") };
  if (it.reviewedBy?.length) return { text: it.reviewedBy.join(", "), tone: "ok", info: done };
  return "";
}
function waitingCell(it: QueueItem): Cell {
  if (it.overdue) return { text: `overdue · ${duration(it.ageHours)}`, tone: "bad", info: `${it.slaHours}h SLA` };
  if (it.atRisk) return { text: `at risk · ${duration(it.ageHours)}`, tone: "warn", info: `${it.slaHours}h SLA` };
  return duration(it.waitingHours);
}

// `filter.reviewers`: the names offered (every reviewer with a pending request); `filter.reviewer`: the one picked.
export function queueSection(items: QueueItem[], filter?: { reviewer: string; reviewers: string[] }): ReportSection {
  const rows = items.map((it): Cell[] => {
    const note = it.outdated ? " (scored on an older commit)" : "";
    const size = `+${Number(it.pr.additions) || 0} −${Number(it.pr.deletions) || 0} · ${Number(it.pr.changedFiles) || 0} file${it.pr.changedFiles === 1 ? "" : "s"}`;
    return [
      it.rank,
      { text: `#${it.pr.number} ${it.pr.title}${it.pr.isDraft ? " · draft" : ""}`, path: `/review?pr=${encodeURIComponent(it.pr.url)}` },
      repoLabel(it.repo),
      { text: String(it.priority), mono: true, info: `${it.parts.map(([l, v]) => `${l}: ${v > 0 ? "+" : ""}${v}`).join(" · ")}${note}` },
      it.risk !== null ? { text: `${it.risk}${it.outdated ? "*" : ""}`, tone: scoreTone(it.risk) } : { text: "unscored", tone: "muted" },
      it.blast !== null ? { text: `${it.blast}${it.outdated ? "*" : ""}`, tone: scoreTone(it.blast) } : "",
      !it.gates || !it.gates.total ? "" : it.gates.failed ? { text: `${it.gates.failed}/${it.gates.total} failed`, tone: it.gates.blocked ? "bad" : "warn" } : { text: `${it.gates.total} passed`, tone: "ok" },
      reviewersCell(it),
      waitingCell(it),
      size,
      it.group ? { text: it.group.label, tone: "info", info: `${it.group.size} related pull requests` } : "",
    ];
  });
  return {
    id: "next", kind: "table", title: "Review next", columns: ["#", "Pull request", "Repository", "Priority", "Risk", "Blast radius", "Gates", "Reviewers", "Waiting", "Size", "Group"], rows,
    empty: filter?.reviewer ? "Nothing waiting for this reviewer." : "Nothing waiting for review.",
    ...(filter ? { filter: { key: "reviewer", label: "Reviewer", value: filter.reviewer, options: [{ value: "", label: "All reviewers" }, { value: NO_REVIEWER, label: "No reviewer" }, ...filter.reviewers.map((r) => ({ value: r, label: r }))] } } : {}),
  };
}

// Pending review requests per reviewer over the whole queue, busiest first.
export interface Workload { reviewer: string; pending: number; atRisk: number; overdue: number; oldestHours: number }
export function reviewerWorkload(items: QueueItem[]): Workload[] {
  const by = new Map<string, Workload>();
  for (const it of items) for (const r of it.requested || []) {
    const key = lower(r);
    const w = by.get(key) || { reviewer: r, pending: 0, atRisk: 0, overdue: 0, oldestHours: 0 };
    w.pending++;
    if (it.atRisk) w.atRisk++;
    if (it.overdue) w.overdue++;
    w.oldestHours = Math.max(w.oldestHours, it.ageHours);
    by.set(key, w);
  }
  return [...by.values()].sort((a, b) => b.pending - a.pending || b.overdue - a.overdue || a.reviewer.localeCompare(b.reviewer));
}
// The workload table; pull requests with no reviewer are its first row.
export function workloadSection(items: QueueItem[]): ReportSection {
  const count = (n: number, tone: Tone): Cell => (n ? { text: String(n), tone } : 0);
  const none = items.filter((it) => it.unassigned);
  const rows: Cell[][] = reviewerWorkload(items).map((w) => [w.reviewer, w.pending, count(w.atRisk, "warn"), count(w.overdue, "bad"), duration(w.oldestHours)]);
  if (none.length) rows.unshift([{ text: "No reviewer", tone: "warn" }, none.length, count(none.filter((i) => i.atRisk).length, "warn"), count(none.filter((i) => i.overdue).length, "bad"), duration(Math.max(...none.map((i) => i.ageHours)))]);
  return { id: "workload", kind: "table", title: "Reviewer workload", columns: ["Reviewer", "Pending", "At risk", "Overdue", "Oldest"], rows, empty: "No pending review requests." };
}

// The stored inputs: reviews (unless the caller already read them), fast-triage results, the SLAs, per-repository queue
// settings and the issue-tracker projects. No network.
export async function queueInputs(loaded?: ReviewRecord[]): Promise<QueueInputs> {
  const [reviews, triage, sla, repoSettings, tickets] = await Promise.all([loaded || store.all(), store.getSetting("triageResults"), store.getSetting("reviewSla"), store.getSetting("repoSettings"), trackerSettings()]);
  const repoQueue: Record<string, QueueSetting> = {};
  for (const [repo, v] of Object.entries(repoSettings || {})) if (v?.queue) repoQueue[repo] = v.queue;
  return { reviews, triage: triage || {}, sla: sla || {}, repoQueue, tickets };
}

// The ranked queue and its sections: Review next filtered to `reviewer` (with the filter control) and the reviewer
// workload of the whole queue.
export function queueReport(open: OpenPr[], inputs: QueueInputs, reviewer = ""): { sections: ReportSection[]; items: QueueItem[] } {
  const all = rankQueue(open, inputs);
  const shown = reviewer ? rankQueue(byReviewer(open, reviewer), inputs) : all;
  const reviewers = reviewerWorkload(all).map((w) => w.reviewer).sort((a, b) => a.localeCompare(b));
  if (reviewer && reviewer !== NO_REVIEWER && !reviewers.some((r) => lower(r) === lower(reviewer))) reviewers.push(reviewer);
  return { sections: [queueSection(shown, { reviewer, reviewers }), workloadSection(all)], items: shown };
}

// ?reviewer= from a request: "" (all), NO_REVIEWER, or a name of at most 200 characters without control characters.
export function reviewerParam(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > 200 || [...s].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) throw new Error("Bad reviewer");
  return s;
}

// The endpoint: the viewer's repositories in `org`, their open pull requests (the same openPrs() Home reads), ranked.
export async function reviewNext(org: string, g: Viewer, reviewer = ""): Promise<{ sections: ReportSection[]; items: QueueItem[] }> {
  const rs = (await visibleRepos(g)).filter((r) => !org || r.startsWith(`${org}/`));
  const open = (await Promise.all(rs.map((r) => openPrs(r)))).flat();
  return queueReport(open, await queueInputs(), reviewer);
}
