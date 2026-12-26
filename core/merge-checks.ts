// Merge checks on the head commit and their overrides.
import { APP_URL } from "./config.ts";
import { store } from "./store.net.ts";
import { appApi, appInstallationToken, forgeOf, ghAsApp, githubGet, isForgeRepo, parsePrUrl, prUrlFor } from "./git.ts";
import { reviewConfig } from "./context.ts";
import { audit, currentActor, orgOfRepo } from "./audit.ts";
import { sayer, shownFinding } from "./language.ts";
import type { Say } from "./language.ts";
import type { Finding, Gate, ReviewScoreKey } from "./engines.ts";
import type { ForgeComment } from "./forges.forge.ts";
import type { ReviewRecord } from "./review.ts";

export const CHECKS_CONTEXT = "codeotter/checks";
export const SHA_RE = /^[0-9a-f]{7,40}$/i;
const FULL_SHA = /^[0-9a-f]{40}$/i;
export type StatusState = "pending" | "success" | "failure" | "error";
export interface CheckOverride { check: string; label: string; by: string; reason: string; at: string; sha: string }
type CheckConclusion = "success" | "neutral" | "failure";
interface CheckAnnotation { path: string; start_line: number; end_line: number; annotation_level: "notice" | "warning" | "failure"; title: string; message: string }
interface CheckOutput { title: string; summary: string; annotations?: CheckAnnotation[] }
interface CheckRunBody { status?: "in_progress" | "completed"; conclusion?: CheckConclusion; started_at?: string; completed_at?: string; details_url?: string; output: CheckOutput }
type Publishable = Pick<ReviewRecord, "pr" | "gates" | "review" | "blast" | "model"> & Partial<Pick<ReviewRecord, "headSha" | "overrides">>;

const clip = (s: unknown, n: number) => { const t = String(s ?? ""); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
export const cell = (s: unknown) => String(s ?? "").replace(/[|<>`\s]+/g, " ").trim();
export const detailsUrl = (prUrl: string) => `${APP_URL}/review?pr=${encodeURIComponent(prUrl)}`;
const isOverridden = (g: Pick<Gate, "id">, overrides: CheckOverride[] = []) => overrides.some((o) => o.check === g.id);
const failing = (g: Gate, overrides?: CheckOverride[]) => !g.pass && !isOverridden(g, overrides);

export function checksStatus(gates: Gate[], overrides: CheckOverride[] = []): { state: "success" | "failure"; description: string } | null {
  const custom = gates.filter((g) => g.mode);
  if (!custom.length) return null;
  const names = (list: Gate[]) => list.map((g) => g.label).join(", ");
  const over = custom.filter((g) => !g.pass && isOverridden(g, overrides));
  const blocked = custom.filter((g) => failing(g, overrides) && g.mode === "block");
  const warned = custom.filter((g) => failing(g, overrides) && g.mode === "warn");
  const note = over.length ? `; overridden: ${names(over)}` : "";
  if (blocked.length) return { state: "failure", description: `Failed: ${names(blocked)}${warned.length ? `; warning: ${names(warned)}` : ""}${note}` };
  if (warned.length) return { state: "success", description: `${custom.length - warned.length - over.length}/${custom.length} passed; warning: ${names(warned)}${note}` };
  if (over.length) return { state: "success", description: `${custom.length - over.length}/${custom.length} passed${note}` };
  return { state: "success", description: `All ${custom.length} check${custom.length === 1 ? "" : "s"} passed` };
}

export async function postCommitStatus(repo: string, sha: string, context: string, state: StatusState, description: string, url: string): Promise<unknown> {
  if (!SHA_RE.test(sha || "")) return;
  const fields = { state, context, description: description.slice(0, 140), target_url: detailsUrl(url) };
  if (isForgeRepo(repo)) return forgeOf(repo).status(repo, sha, fields, parsePrUrl(url)?.number);
  return ghAsApp(repo, ["api", "--method", "POST", `repos/${repo}/statuses/${sha}`, ...Object.entries(fields).flatMap(([k, v]) => ["-f", `${k}=${v}`])]);
}

export function checkConclusion(r: Pick<Publishable, "gates" | "review" | "overrides">): CheckConclusion {
  const gates = r.gates || [];
  if (gates.some((g) => g.mode === "block" && failing(g, r.overrides))) return "failure";
  if (r.review?.verdict === "request_changes" || gates.some((g) => failing(g, r.overrides))) return "neutral";
  return "success";
}
const LEVEL: Record<string, CheckAnnotation["annotation_level"]> = { high: "failure", medium: "warning", low: "notice", nit: "notice" };
const safePath = (p: unknown): p is string => typeof p === "string" && !!p && p.length <= 1000 && !/[\0\r\n]/.test(p) && !p.replace(/^\/+/, "").split("/").some((s) => !s || s === "." || s === "..");
export function checkAnnotations(findings: Finding[] = []): CheckAnnotation[] {
  return findings.map(shownFinding).flatMap((f): CheckAnnotation[] => {
    const end = Math.round(Number(f.line));
    if (f.dismissed || !safePath(f.file) || !Number.isSafeInteger(end) || end <= 0) return [];
    const start = Math.round(Number(f.startLine));
    return [{
      path: f.file.replace(/^\/+/, ""),
      start_line: Number.isSafeInteger(start) && start > 0 && start <= end ? start : end,
      end_line: end,
      annotation_level: LEVEL[f.severity] || "notice",
      title: clip(String(f.title || "Finding").replace(/\s+/g, " "), 255),
      message: clip(f.detail || f.title || "", 4000),
    }];
  });
}
const ANNOTATIONS_PER_REQUEST = 50;
export function annotationBatches<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += ANNOTATIONS_PER_REQUEST) out.push(list.slice(i, i + ANNOTATIONS_PER_REQUEST));
  return out;
}
export const SCORE_ROWS: [ReviewScoreKey, string][] = [["quality", "Quality"], ["correctness_risk", "Correctness risk"], ["test_coverage", "Test coverage"], ["readability", "Readability"], ["pr_hygiene", "PR hygiene"]];
export const gateRow = (g: Gate, status: string, t: Say = (s) => s) => `| ${cell(g.label)}${g.mode === "block" ? ` (${t("blocking")})` : ""} | ${status} |`;
const VERDICT_TEXT: Record<string, string> = { approve: "Approved", comment: "Commented", request_changes: "Changes requested" };
function checkSummary(r: Publishable, annotated: number): CheckOutput {
  const conclusion = checkConclusion(r);
  const gates = r.gates || [];
  const blocked = gates.filter((g) => g.mode === "block" && failing(g, r.overrides));
  const overrides = (r.overrides || []).filter((o) => gates.some((g) => g.id === o.check && !g.pass));
  const t = sayer(r.review);
  const verdict = t(VERDICT_TEXT[r.review?.verdict || ""] || "Reviewed");
  const title = clip(conclusion === "failure" ? `${t("Failed")}: ${blocked.map((g) => g.label).join(", ")}` : `${verdict}${overrides.length ? ` · ${overrides.length} ${t("overridden")}` : ""}`, 200);
  const findings = (r.review?.findings || []).filter((f) => !f.dismissed).length;
  const statusOfGate = (g: Gate) => {
    const o = (r.overrides || []).find((x) => x.check === g.id);
    return t(g.pass ? "Passed" : o ? "Overridden by" : g.mode === "block" ? "Failed" : "Warning") + (!g.pass && o ? ` ${cell(o.by)}` : "");
  };
  const summary = [
    `**${verdict}** · ${cell(r.model) || "CodeOtter"}`,
    "",
    `| ${t("Score")} | ${t("Value")} |`,
    "| :--- | ---: |",
    ...SCORE_ROWS.map(([k, label]) => `| ${t(label)} | ${Math.round(Number(r.review?.scores?.[k]) || 0)}/100 |`),
    `| ${t("Blast radius")} | ${Math.round(Number(r.blast?.score) || 0)}/100 |`,
    ...(gates.length ? ["", `| ${t("Gate")} | ${t("Status")} |`, "| :--- | :--- |", ...gates.map((g) => gateRow(g, statusOfGate(g), t))] : []),
    ...(overrides.length ? ["", `**${t("Overrides")}**`, ...overrides.map((o) => `- ${cell(o.label)}: ${cell(o.by)}, ${cell(o.reason)}`)] : []),
    "",
    `${findings} ${t(findings === 1 ? "finding" : "findings")}${annotated ? `, ${annotated} ${t("annotated")}` : ""} · [${t("Full review")}](${detailsUrl(r.pr.url)})`,
  ].join("\n");
  return { title, summary: clip(summary, 60000) };
}
export function completedRunBodies(r: Publishable, now = new Date().toISOString()): CheckRunBody[] {
  const annotations = checkAnnotations(r.review?.findings);
  const output = checkSummary(r, annotations.length);
  const batches = annotationBatches(annotations);
  return (batches.length ? batches : [[]]).map((batch, i) => ({
    ...(i ? {} : { status: "completed" as const, conclusion: checkConclusion(r), completed_at: now, details_url: detailsUrl(r.pr.url) }),
    output: { ...output, ...(batch.length ? { annotations: batch } : {}) },
  }));
}
const inProgressRunBody = (prUrl: string): CheckRunBody =>
  ({ status: "in_progress", started_at: new Date().toISOString(), details_url: detailsUrl(prUrl), output: { title: "Review running", summary: `CodeOtter is reviewing this commit. [Open](${detailsUrl(prUrl)})` } });
const failedRunBody = (prUrl: string, error: string): CheckRunBody =>
  ({ status: "completed", conclusion: "failure", completed_at: new Date().toISOString(), details_url: detailsUrl(prUrl), output: { title: "Review failed", summary: clip(`The review did not finish:\n\n${String(error || "unknown error").replace(/<!--[\s\S]*?(-->|$)/g, "")}`, 60000) } });

export async function checkRunsAvailable(repo: string): Promise<boolean> {
  if (isForgeRepo(repo)) return false;
  return !!(await appInstallationToken(repo).catch((e: Error) => { console.warn(`[checks] ${repo}: ${e.message}`); return ""; }));
}
const runIds = new Map<string, number>();
const idOf = (x: unknown): number => { const id = x && typeof x === "object" && "id" in x ? Number(x.id) : 0; return Number.isSafeInteger(id) && id > 0 ? id : 0; };
async function findRun(repo: string, sha: string): Promise<number> {
  const key = flightKey(repo, sha);
  const known = runIds.get(key);
  if (known) return known;
  const list = await appApi(repo, "GET", `repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(CHECKS_CONTEXT)}&filter=latest&per_page=1`);
  const runs = list && typeof list === "object" && "check_runs" in list && Array.isArray(list.check_runs) ? list.check_runs : [];
  const id = idOf(runs[0]);
  if (id) runIds.set(key, id);
  return id;
}
async function publishCheckRun(repo: string, sha: string, bodies: CheckRunBody[], fresh = false): Promise<void> {
  if (!FULL_SHA.test(sha)) throw new Error(`No head commit to publish ${CHECKS_CONTEXT} on`);
  let id = fresh ? 0 : await findRun(repo, sha);
  for (const body of bodies) {
    if (id) await appApi(repo, "PATCH", `repos/${repo}/check-runs/${id}`, body);
    else {
      id = idOf(await appApi(repo, "POST", `repos/${repo}/check-runs`, { name: CHECKS_CONTEXT, head_sha: sha, ...body }));
      if (!id) throw new Error("GitHub created no check run");
      runIds.set(flightKey(repo, sha), id);
      if (runIds.size > 2000) runIds.delete(runIds.keys().next().value!);
    }
  }
}
const headOf = (r: Pick<Publishable, "pr" | "headSha">) => String(r.pr?.headRefOid || r.headSha || "");
const NO_CHECKS_TTL = 10 * 60_000;
const noChecks = new Map<string, number>();
const statusOf = (e: unknown) => (e && typeof e === "object" && "status" in e ? Number(e.status) : 0);
const isNotFound = (e: unknown) => statusOf(e) === 404 || (e instanceof Error && e.message.includes("(HTTP 404)"));
async function viaRunOrStatus(repo: string, run: () => Promise<unknown>, status: () => Promise<unknown>): Promise<void> {
  if ((noChecks.get(repo) || 0) <= Date.now() && await checkRunsAvailable(repo)) {
    try {
      await run();
      return;
    } catch (e) {
      if (statusOf(e) !== 403) throw e;
      noChecks.set(repo, Date.now() + NO_CHECKS_TTL);
      console.warn(`[checks] ${repo}: the GitHub App may not write check runs (grant it "Checks: write"); posting the commit status`);
    }
  }
  await status();
}
export interface InFlightCheck { repo: string; sha: string; prUrl: string; checks: boolean; at: string }
const INTERRUPTED = "CodeOtter restarted before the review finished";
const inFlight = new Map<string, InFlightCheck>();
let saving: Promise<void> = Promise.resolve();
const saveInFlight = (): Promise<void> => (saving = saving.then(() => store.setSetting("checksInFlight", Object.fromEntries(inFlight))).catch((e: Error) => console.warn(`[checks] ${e.message}`)));
const flightKey = (repo: string, sha: string) => `${repo}@${sha}`;
async function landed(repo: string, sha: string, only?: InFlightCheck): Promise<void> {
  const key = flightKey(repo, sha);
  if (only && inFlight.get(key) !== only) return;
  if (inFlight.delete(key)) await saveInFlight();
}
const isInFlight = (x: unknown): x is InFlightCheck => !!x && typeof x === "object" && "repo" in x && typeof x.repo === "string" && "sha" in x && typeof x.sha === "string" && SHA_RE.test(x.sha) && "prUrl" in x && typeof x.prUrl === "string";
export async function interruptedChecks(): Promise<InFlightCheck[]> {
  const saved: unknown = await store.getSetting("checksInFlight");
  const found = Object.values(saved && typeof saved === "object" ? saved : {}).filter(isInFlight).map((c) => ({ repo: c.repo, sha: c.sha, prUrl: c.prUrl, checks: !!c.checks, at: String(c.at || "") }));
  for (const c of found) if (!inFlight.has(flightKey(c.repo, c.sha))) inFlight.set(flightKey(c.repo, c.sha), c);
  return found.filter((c) => inFlight.get(flightKey(c.repo, c.sha)) === c);
}
export async function closeInterruptedChecks(list: InFlightCheck[]): Promise<number> {
  let closed = 0;
  for (const c of list) {
    if (inFlight.get(flightKey(c.repo, c.sha)) !== c) continue;
    try {
      await checksFailed(c.repo, c.sha, c.prUrl, INTERRUPTED, c.checks, c);
      closed++;
    } catch (e) {
      console.warn(`[checks] ${c.repo}@${c.sha.slice(0, 7)}: ${(e as Error).message}`);
    }
  }
  return closed;
}
export async function checksStarted(repo: string, sha: string, prUrl: string, checks: number): Promise<void> {
  if (SHA_RE.test(sha) && (checks > 0 || !isForgeRepo(repo))) {
    inFlight.set(flightKey(repo, sha), { repo, sha, prUrl, checks: checks > 0, at: new Date().toISOString() });
    await saveInFlight();
  }
  await viaRunOrStatus(repo, () => publishCheckRun(repo, sha, [inProgressRunBody(prUrl)], true),
    async () => { if (checks) await postCommitStatus(repo, sha, CHECKS_CONTEXT, "pending", `Running ${checks} check(s)`, prUrl); });
}
export async function checksFinished(repo: string, r: Publishable, checksRan: boolean): Promise<void> {
  const sha = headOf(r);
  try {
    await viaRunOrStatus(repo, () => publishCheckRun(repo, sha, completedRunBodies(r)), async () => {
      const st = checksRan ? checksStatus(r.gates || [], r.overrides) : null;
      if (st) await postCommitStatus(repo, sha, CHECKS_CONTEXT, st.state, st.description, r.pr.url);
    });
  } finally {
    await landed(repo, sha);
  }
}
export async function checksFailed(repo: string, sha: string, prUrl: string, error: string, checks: boolean, only?: InFlightCheck): Promise<void> {
  try {
    await viaRunOrStatus(repo, () => publishCheckRun(repo, sha, [failedRunBody(prUrl, error)]),
      async () => { if (checks) await postCommitStatus(repo, sha, CHECKS_CONTEXT, "error", `Checks not run: ${error}`, prUrl); });
  } finally {
    await landed(repo, sha, only);
  }
}

interface Commenter { id?: number | string; login?: string }
const LOGIN_RE = /^[\w][\w.@+-]*(\[bot\])?$/;
const SLUG_RE = /^[\w][\w.-]*$/;
const overrideReason = (s: string) => String(s || "").replace(/<!--[\s\S]*?(-->|$)/g, " ").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/(^|[^\w`])@(?=[\w-])/g, "$1@​").replace(/\s+/g, " ").trim().slice(0, 500);
export function parseOverride(arg: string, open: Gate[]): { gates: Gate[]; reason: string } | { error: string } {
  const text = String(arg || "").replace(/\s+/g, " ").trim();
  const names = open.map((g) => g.label).join(", ");
  if (!text) return { error: `Usage: /override <check name|all> <reason>. Failing: ${names}` };
  let gates: Gate[] = [];
  let rest = "";
  const quoted = /^"([^"]{1,200})"(?:\s+(.*))?$/.exec(text);
  if (quoted) {
    gates = open.filter((g) => g.label.toLowerCase() === quoted[1].trim().toLowerCase());
    rest = quoted[2] || "";
    if (!gates.length) return { error: `No failing check named "${quoted[1].trim()}". Failing: ${names}` };
  } else if (/^all(\s|$)/i.test(text)) {
    gates = open;
    rest = text.slice(3);
  } else {
    const lower = text.toLowerCase();
    const hit = [...open].sort((a, b) => b.label.length - a.label.length).find((g) => lower === g.label.toLowerCase() || lower.startsWith(`${g.label.toLowerCase()} `));
    if (!hit) return { error: `No failing check named "${text.split(" ")[0]}". Failing: ${names}` };
    gates = [hit];
    rest = text.slice(hit.label.length);
  }
  const reason = overrideReason(rest);
  if (!reason) return { error: "Give a reason: /override <check name|all> <reason>" };
  return { gates, reason };
}
/** Why `who` may not override, or "" when they may. */
export async function overrideRefusal(repo: string, n: number, author: string, who: Commenter): Promise<string> {
  if (!(await reviewConfig(repo)).overrides) return "Check overrides are off for this repository";
  const login = String(who.login || "");
  if (!login || !LOGIN_RE.test(login)) return "Unknown commenter";
  if (author && login.toLowerCase() === author.toLowerCase()) return "The pull request's author cannot override its checks";
  const notReviewer = `${login} is not a requested reviewer of this pull request`;
  if (isForgeRepo(repo)) {
    const c: ForgeComment = { id: "", body: "", created_at: "", prNumber: n, user: { id: who.id ?? "", login } };
    return (await forgeOf(repo).requestedReviewer(repo, n, c)) ? "" : notReviewer;
  }
  const raw = await githubGet(repo, `repos/${repo}/pulls/${n}/requested_reviewers`);
  const o = raw && typeof raw === "object" ? (raw as { users?: unknown; teams?: unknown }) : {};
  const users = (Array.isArray(o.users) ? o.users : []).map((u: unknown) => String(u && typeof u === "object" && "login" in u ? u.login : "").toLowerCase());
  if (users.includes(login.toLowerCase())) return "";
  const org = repo.split("/")[0];
  for (const t of Array.isArray(o.teams) ? o.teams : []) {
    const slug = String(t && typeof t === "object" && "slug" in t ? t.slug : "");
    if (!SLUG_RE.test(slug)) continue;
    const m = await githubGet(repo, `orgs/${org}/teams/${slug}/memberships/${encodeURIComponent(login)}`).catch((e: unknown) => { if (isNotFound(e)) return null; throw e; });
    if (m && typeof m === "object" && "state" in m && m.state === "active") return "";
  }
  return notReviewer;
}
export async function overrideChecks(repo: string, n: number, who: Commenter, arg: string): Promise<string> {
  const prUrl = prUrlFor(repo, n);
  const org = orgOfRepo(repo);
  const actor = currentActor({ id: `comment:${who.login || "unknown"}`, name: String(who.login || "unknown") });
  const record = await store.get(prUrl);
  if (!record?.pr) throw new Error("No CodeOtter review of this pull request yet");
  const refusal = await overrideRefusal(repo, n, String(record.pr.author?.login || ""), who);
  if (refusal) {
    await audit(actor, "check.override.refused", prUrl, { reason: refusal }, org);
    throw new Error(refusal);
  }
  const open = (record.gates || []).filter((g) => g.mode && failing(g, record.overrides));
  if (!open.length) throw new Error("No failing pre-merge checks to override");
  const parsed = parseOverride(arg, open);
  if ("error" in parsed) throw new Error(parsed.error);
  const at = new Date().toISOString();
  const sha = headOf(record);
  const added = parsed.gates.map((g): CheckOverride => ({ check: g.id, label: g.label, by: String(who.login), reason: parsed.reason, at, sha }));
  record.overrides = [...(record.overrides || []), ...added];
  await store.put(record);
  await audit(actor, "check.override", prUrl, { checks: added.map((o) => o.label).join(", "), reason: parsed.reason, sha }, org);
  let note = "";
  await checksFinished(repo, record, true).catch((e: Error) => { note = ` Publishing ${CHECKS_CONTEXT} failed: ${e.message}`; });
  return `${added.map((o) => `**${cell(o.label)}**`).join(", ")} overridden by \`${cell(who.login)}\`: ${parsed.reason}.${note}`;
}
export const keptOverrides = (prev: CheckOverride[] | undefined, sha: string): CheckOverride[] | undefined => {
  const kept = (prev || []).filter((o) => !!sha && o.sha === sha);
  return kept.length ? kept : undefined;
};
