// Backend entry point.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CODEOTTER_HOME, forgeOrigin, FORGES, IS_SERVER, PORT, REPO, ROOT, setForgeConfig } from "./config.ts";
import type { ForgeSettings } from "./config.ts";
import { stopSidecars } from "./local-models.net.ts";
import { PB_URL, store } from "./store.net.ts";
import { requestOrg } from "./access.ts";
import { applyGithubToken, forgeId, openPrs, parsePrUrl, readPr, repos } from "./git.ts";
import { isLlmReady, llmConfig, s1Config, s1ConfigFrom } from "./models.ts";
import { AUTO_LANGUAGE, detectLanguage, ENGLISH, isLanguage, isLanguageSetting, languageConfig, languageOptions, shownFinding, translateReview } from "./language.ts";
import type { LlmConfig, S1Config } from "./models.ts";
import type { Guide } from "./context.ts";
import { blastRadius } from "./diff.ts";
import { reviewConfig } from "./context.ts";
import { judge, scoreWithSystemOne, verifyFindingsWithSystemOne } from "./engines.ts";
import { startOrPollReview, withoutTranscript } from "./review.ts";
import type { ReviewBody } from "./review.ts";
import { loadDeliveries, redeliverGitHubFailures, syncForwarders } from "./queue.ts";
import { sweepSandboxes } from "./sandbox.ts";
import { CHECKS_CONTEXT, closeInterruptedChecks, interruptedChecks } from "./merge-checks.ts";
import { repoOf } from "./views.ts";
import { AZURE_ORG_RE } from "./settings-pages.ts";
import { listen } from "./app.http.ts";
import { DIST } from "./routes/site.http.ts";
import { isRecord } from "./routes/middleware.http.ts";

if (IS_SERVER) {
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { stopSidecars(); process.exit(); });
  process.on("unhandledRejection", (e) => console.error("[unhandledRejection]", (e instanceof Error && e.stack) || e));
  process.on("uncaughtException", (e) => console.error("[uncaughtException]", e.stack || e));
}

if (IS_SERVER && !existsSync(DIST)) {
  console.log("web/dist not found. Building web frontend...");
  try {
    const ext = process.platform === "win32" ? ".cmd" : "";
    try {
      execFileSync(`pnpm${ext}`, ["-C", join(ROOT, "web"), "build"], { stdio: "inherit" });
    } catch {
      execFileSync(`npm${ext}`, ["--prefix", join(ROOT, "web"), "run", "build"], { stdio: "inherit" });
    }
  } catch (err) {
    console.warn("Could not auto-build web frontend:", err instanceof Error ? err.message : undefined);
  }
}
let coreReady: Promise<void> | null = null;
export function initializeCore(): Promise<void> {
  return coreReady ||= initializeStorage().catch(error => { coreReady = null; throw error; });
}
async function initializeStorage() {
await store.init();
applyGithubToken(await store.getSetting("githubToken"));
for (const [id, f] of Object.entries(FORGES)) {
  const saved = await store.getSetting(id);
  if (!isRecord(saved)) continue;
  const next: ForgeSettings = { token: String(saved.token || "") };
  if (!f.fixed) next.url = forgeOrigin(saved.url);
  if ("user" in saved) next.user = String(saved.user || "");
  if (Array.isArray(saved.orgs)) next.orgs = saved.orgs.filter((o): o is string => typeof o === "string" && AZURE_ORG_RE.test(o));
  setForgeConfig(id, next);
}
const origins = Object.values(FORGES).map((f) => f.url).filter(Boolean);
if (new Set(origins).size !== origins.length) throw new Error("Each provider must use a separate server origin");
for (const [id, f] of Object.entries(FORGES)) {
  if (f.fixed) continue;
  const previous = await store.getSetting(`${id}Origin`);
  if (previous && previous !== f.url) {
    const linked = (await repos()).some((r) => forgeId(r) === id) || await store.hasReviewUnder("url", `${previous}/`);
    if (linked || (PB_URL && !!f.pb && ((await store.getOAuth()).providers.some((p) => p.name === f.pb) || await store.hasForgeIdentities(f.pb)))) throw new Error(`${f.label} origin changed while repositories or OAuth identities are linked`);
  }
  if (f.url && previous !== f.url) await store.setSetting(`${id}Origin`, f.url);
}
}

export async function repositoryBoard(org = "") {
  await initializeCore();
  requestOrg(org);
  const rs = await repos();
  const c = await llmConfig();
  const scoped = rs.filter(r => org && r.startsWith(`${org}/`));
  return {
    repos: rs, model: `${c.provider}/${c.model}`,
    forgeUrls: Object.fromEntries(Object.entries(FORGES).map(([id, f]) => [id, f.url])),
    reviewed: org ? (await store.all()).filter(r => repoOf(r.pr).startsWith(`${org}/`)).map(withoutTranscript) : [],
    open: (await Promise.all(scoped.map((r) => openPrs(r)))).flat(),
  };
}
export async function repositoryReview(repo: string, pr: string, force = false) {
  await initializeCore();
  if (!(await repos()).includes(repo) || parsePrUrl(pr)?.repo !== repo) throw new Error("Pull request is outside the connected repository");
  return startOrPollReview(pr, force, repo, "", false);
}
type LocalFile = { path: string; additions: number; deletions: number; [k: string]: unknown };
type LocalReview = {
  title?: string; body?: string; diff: string; files: LocalFile[];
  guide?: string | Guide | null;
  llm?: { provider?: string; model?: string; baseUrl?: string; apiKey?: string; keyEnv?: string; auto?: boolean; s1?: { provider: string; apiKey?: string } | null } | null;
  language?: string | null;
  detectFrom?: { title?: string; body?: string } | null;
  signal?: AbortSignal | null;
};
function noModelMessage(llm: LocalReview["llm"], provider: string, saved: LlmConfig): string {
  if (llm?.model) return llm.keyEnv ? `No API key for ${provider}: set ${llm.keyEnv} or pass --key` : `No API key for ${provider}: pass --key`;
  if (IS_SERVER || saved.source === "settings") return "No model configured: open Settings / Model provider, or pass --provider and --model";
  return `No model configured: set LLM_BASE_URL, LLM_MODEL and LLM_API_KEY in ${join(CODEOTTER_HOME, ".env")}, or pass --provider and --model to codeotter review`;
}
export async function reviewDiff({ title = "Local changes", body = "", diff, files, guide = null, llm: asked = null, language = null, detectFrom = null, signal = null }: LocalReview) {
  await initializeCore();
  if (!diff?.trim()) throw new Error("Empty diff");
  if (language && !isLanguageSetting(language)) throw new Error(`Unknown review language ${language}: use one of ${languageOptions().map((o) => o.value).join(", ")}`);
  const auto = language === AUTO_LANGUAGE;
  const fixed = language && isLanguage(language) && language !== ENGLISH ? language : null;
  if ((auto || fixed) && !(await languageConfig()).apiKey) throw new Error(`${auto ? "Auto review language needs" : `Reviews in ${languageOptions().find((o) => o.value === fixed)?.label} need`} a Sarvam API key: set SARVAM_API_KEY`);
  const [saved, s1Base, rc] = await Promise.all([llmConfig(), s1Config(), reviewConfig()]);
  const llm = asked?.model && !(asked.auto && isLlmReady(saved)) ? asked : null;
  const s1Saved = !s1Base.enabled && llm?.s1 ? s1ConfigFrom({ provider: llm.s1.provider, ...(llm.s1.apiKey ? { apiKey: llm.s1.apiKey } : {}) }) : s1Base;
  const c: LlmConfig = { ...(llm?.model
    ? { provider: llm.provider || "custom", api: llm.provider === "anthropic" ? "anthropic" : "openai", baseUrl: llm.baseUrl || "", model: llm.model, apiKey: llm.apiKey || "", source: "settings" as const }
    : saved), signal: signal ?? undefined };
  const s1: S1Config = { ...s1Saved, signal: signal ?? undefined };
  const llmReady = isLlmReady(c);
  if (!llmReady && !s1.enabled) throw new Error(noModelMessage(llm, c.provider, saved));
  if (llmReady && c.api === "codereviewer" && !s1.enabled) throw new Error(`${c.local?.label} writes review comments only. Configure a System One model for scores.`);
  const sum = (k: "additions" | "deletions") => files.reduce((n, f) => n + (Number(f[k]) || 0), 0);
  const pr = { number: 0, url: "", title, body, author: { login: process.env.USER || process.env.USERNAME || "local" }, baseRefName: "", headRefName: "", files, changedFiles: files.length, additions: sum("additions"), deletions: sum("deletions"), commits: [] };
  const g: Guide | null = guide ? (typeof guide === "string" ? { file: "AGENTS.md", text: guide } : guide) : null;
  const [typed, narrative] = await Promise.all([
    s1.enabled ? scoreWithSystemOne(pr, diff, s1, g, null, null) : null,
    llmReady ? judge(pr, diff, c, rc, g, !s1.enabled, null) : null,
  ]);
  const raw = typed ? typed.scores : narrative ? { ...narrative.scores, blast_radius: narrative.blastRadius } : null;
  if (!raw) throw new Error("No model configured");
  const { blast_radius, ...scores } = raw;
  const gates = typed?.gates || [];
  const review = narrative || { summary: "", findings: [], walkthrough: [] };
  const findings = narrative && c.api === "codereviewer" && review.findings.length ? (await verifyFindingsWithSystemOne(review.findings, s1)).slice(0, rc.maxFindings) : review.findings;
  const engines = { llm: llmReady ? `${c.provider}/${c.model}` : null, s1: s1.enabled ? `${s1.provider}/${s1.model}` : null };
  const detection = auto ? await detectLanguage(detectFrom || { title, body }) : null;
  const lang = detection ? (detection.language === ENGLISH ? null : detection.language) : fixed;
  const told = lang ? await translateReview<ReviewBody>({ summary: review.summary, scores, findings, walkthrough: review.walkthrough }, lang) : null;
  return {
    title, body, files, scores, gates,
    blast: { ...blastRadius(files), score: blast_radius, source: typed ? "s1" : "llm" },
    summary: told?.translation?.summary ?? review.summary, ...(narrative?.verdict ? { verdict: narrative.verdict } : {}),
    findings: told ? told.findings.map(shownFinding) : findings,
    walkthrough: told ? told.walkthrough.map((w) => ({ file: w.file, change: w.translation ?? w.change })) : review.walkthrough,
    ...(lang ? { language: lang } : {}),
    ...(told?.translation ? { translation: told.translation } : {}),
    ...(detection ? { detection } : {}),
    engines, model: [engines.llm, engines.s1].filter(Boolean).join(" + "),
  };
}
export async function repositoryDiff(repo: string, pr: string) {
  await initializeCore();
  const parsed = parsePrUrl(pr);
  if (!(await repos()).includes(repo) || parsed?.repo !== repo) throw new Error("Pull request is outside the connected repository");
  return readPr(pr, ["-R", repo, String(parsed.number)], true);
}

if (IS_SERVER) {
  await initializeCore();
  await loadDeliveries().catch((e) => console.warn(`[webhook] saved delivery ids: ${e.message}`));
  const interrupted = await interruptedChecks().catch((e: Error) => { console.warn(`[checks] ${e.message}`); return []; });
  listen(Number(PORT), async () => {
    console.log(`CodeOtter on http://localhost:${PORT} (repo ${REPO || "none"}, model ${(await llmConfig()).model}, store ${PB_URL ? `PocketBase ${PB_URL}` : "scores/"})`);
    syncForwarders().catch((e) => console.warn(`[forwarder] ${e.message}`));
    sweepSandboxes().catch((e) => console.warn(`[sandbox] sweep: ${e.message}`));
    redeliverGitHubFailures().catch((e) => console.warn(`[webhook github] redelivery: ${e.message}`));
    closeInterruptedChecks(interrupted).then((n) => { if (n) console.log(`[checks] closed ${n} ${CHECKS_CONTEXT} run(s) left in progress by the last shutdown`); }).catch((e: Error) => console.warn(`[checks] ${e.message}`));
  }, (e) => {
    console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is already in use (set PORT to pick another)` : `Cannot listen on ${PORT}: ${e.message}`);
    process.exit(1);
  });
}
