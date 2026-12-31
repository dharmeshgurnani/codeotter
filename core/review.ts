// Running a review and posting its results.
import { APP_URL, attribution, REPO_RE } from "./config.ts";
import { store } from "./store.net.ts";
import { createPrComment, forgeOf, ghApi, ghAsApp, ghAsync, githubCommenter, isForgeRepo, parsePrUrl, prFetchSource, prUrlFor, readPr, readPrDiffAtHead, repos, validPrUrl } from "./git.ts";
import { CHECKS_CONTEXT, checksFailed, checksFinished, checksStarted, keptOverrides, postCommitStatus, SHA_RE } from "./merge-checks.ts";
import type { CheckOverride, StatusState } from "./merge-checks.ts";
import { isLlmReady, llmConfig, metered, newUsage, s1Config } from "./models.ts";
import { estimateCost, recordEvent, reviewEvent } from "./analytics.ts";
import { acceptedSuggestions, blastRadius, dynamicContextFiles, extendDiffContext, extractChangedSymbols, sliceOutsideDiffImpact } from "./diff.ts";
import { beforeHunk, parseDiff } from "./diff-parse.ts";
import { errorMessage } from "./values.ts";
import { relatedImpact, usableRelated } from "./related.ts";
import { addRepoAccepted, extractHeadSha, fetchGitHistory, fetchLinkedIssues, getRepoAccepted, getRepoLearnings, effectiveRules, headFileTexts, headRulesRef, prGuide, postable, reviewConfig, shaMatch, commitsSince } from "./context.ts";
import { confirmFixedFindings, deriveSuggestionFromDetail, judge, REVIEW_SCORE_KEYS, S1_SCORES, scoreTriage, scoreWithSystemOne, verifyFindingsWithSystemOne } from "./engines.ts";
import { agentLog, readsFiles } from "./agent.pi.ts";
import type { AgentEntry, AgentLog } from "./agent.pi.ts";
import { fetchRepoFiles } from "./repo-files.ts";
import type { RepoFiles } from "./repo-files.ts";
import { formatReviewComment, formatScoresComment } from "./comments.ts";
import { fence, findingPrompt, hunkAt, promptDetails } from "./fix.ts";
import { AUTO_LANGUAGE, detectLanguage, ENGLISH, requireLanguage, sayer, shownFinding, translateReview } from "./language.ts";
import type { LanguageDetection, LanguageSetting, ReviewTranslation, Say } from "./language.ts";
import { INLINE_MARK } from "./forges.forge.ts";
import { repoOf } from "./views.ts";
import { filterDiff } from "./repo-rules.ts";
import { analysisFailed, ANALYZER_IDS, changedLines, redactDeep, runAnalyzers } from "./analyzers.ts";
import type { Analysis, AnalyzerRun } from "./analyzers.ts";
import { runSandbox, sandboxConfig, sandboxPending } from "./sandbox.ts";
import type { SandboxRun } from "./sandbox.ts";
import { audit, AUTO, currentActor, orgOfRepo } from "./audit.ts";
import type { BlastRadius, OutsideImpact } from "./diff.ts";
import type { GitHistory, LinkedIssue, PullRequest, RulesFromHead } from "./context.ts";
import type { Finding, Gate, IncrementalCommit, IncrementalContext, Judgement, ScoreKey, Scores, Verdict, WalkthroughItem } from "./engines.ts";
import type { TriageResult as StoredTriage, TriageSetting } from "./store.net.ts";

export type Blast = BlastRadius & { source?: "s1" | "llm" };
export interface ReviewBody {
  summary: string;
  verdict?: Verdict;
  scores: Scores;
  findings: Finding[];
  walkthrough: WalkthroughItem[];
  translation?: ReviewTranslation;
  detection?: LanguageDetection;
}
export interface IncrementalInfo { prevSha: string; headSha: string; newCommits: IncrementalCommit[]; rewritten?: boolean; merged?: boolean; rerun?: boolean; resolvedFindings: Finding[]; }
export interface ReviewPending { scores: boolean; readyScores: Partial<Record<ScoreKey, number>>; gates: boolean; narrative: boolean; }
export interface ReviewRecord {
  pr: PullRequest;
  headSha?: string;
  incremental?: IncrementalInfo;
  acceptedFixes?: string[];
  blast: Blast;
  outsideDiffImpact?: OutsideImpact;
  review: ReviewBody;
  gates: Gate[];
  engines: { llm: string | null; s1: string | null };
  model: string;
  guide: string | null;
  rulesFromHead?: RulesFromHead | null;
  learnings: string[];
  linkedIssues: LinkedIssue[];
  gitHistory: Pick<GitHistory, "prCommits">;
  at: string;
  pending?: ReviewPending;
  commentError?: string;
  commentsPosted?: string[];
  analyzers?: AnalyzerRun[];
  overrides?: CheckOverride[];
  sandbox?: SandboxRun;
  transcript?: AgentEntry[];
}
export const withoutTranscript = <R extends { transcript?: AgentEntry[] }>({ transcript: _t, ...r }: R): Omit<R, "transcript"> => r;
export interface ActiveReview { state: ReviewRecord; log: AgentLog; error: string | null; promise: Promise<ReviewRecord> | null; done: boolean; }
interface TriageBase { url: string; repo: string; number: number; title: string; headSha: string; at: string; }
export interface TriageResult extends TriageBase { risk: number; blast: number; verdict: "attention" | "ok"; stopAt: number; model: string; seconds: number; }
export type TriageEntry = TriageResult | (TriageBase & { error: string });
export interface InlineTarget { pr: Pick<PullRequest, "url" | "number"> & Partial<PullRequest>; review?: { findings?: Finding[]; translation?: ReviewTranslation }; headSha?: string; guide?: string | null; }
export type CommentTarget = InlineTarget & Partial<Omit<ReviewRecord, "review" | "pr">> & { review?: Partial<ReviewBody> };
export interface InlineComment { path: string; line: number; startLine?: number; side: "RIGHT"; body: string; finding: Finding; }
export interface InlineResult { posted: number; mode: "none" | "inline_review" | "pr_comment_fallback" | "mixed"; comments: { path: string; line: number }[]; }

const TRIAGE_CONTEXT = "codeotter/triage";
export const TRIAGE_STOP = { min: 25, max: 100, step: 25, default: 75 };
export const triageConfig = async (): Promise<TriageSetting> => ({ auto: false, stopAt: TRIAGE_STOP.default, ...((await store.getSetting("triage")) || {}) });
const triageRuns = new Map<string, Promise<TriageResult>>();
const postTriageStatus = (repo: string, sha: string, state: StatusState, description: string, url: string): Promise<unknown> => postCommitStatus(repo, sha, TRIAGE_CONTEXT, state, description, url);
const verdictText = (t: Pick<TriageResult, "verdict">): string => (t.verdict === "attention" ? "Needs attention" : "OK to continue");
export function formatTriageComment(t: TriageResult, say: Say = sayer()): string {
  const level = S1_SCORES.correctness_risk[Math.min(4, Math.round(t.risk / 25))];
  return [
    "<!-- codeotter:triage -->",
    `### 🦦 CodeOtter — ${say("Triage")}`,
    "",
    `**${t.verdict === "attention" ? "⚠️" : "✅"} ${say(verdictText(t))}** · ${say("Correctness risk")} **${t.risk}/100** (${say(level)}) · ${say("Blast radius")} ${t.blast}/100 · ${say("Stops at risk")} ${t.stopAt}`,
    "",
    `System One \`${t.model}\` · ${t.seconds}s · ${say("Commit")} \`${t.headSha.slice(0, 7)}\` · [${say("Full review")}](${APP_URL}/review?pr=${encodeURIComponent(t.url)})${attribution()}`,
  ].join("\n");
}
const labelsKey = (repo: string) => `labels:${repo}` as const;
/** The fixed texts of the repository's last review in `language`, for what posts before this review has its own translation. */
async function earlyTranslation(repo: string, language: LanguageSetting): Promise<ReviewTranslation | undefined> {
  if (language === ENGLISH || language === AUTO_LANGUAGE) return undefined;
  const saved = await store.getSetting(labelsKey(repo)).catch(() => null);
  return saved?.language === language && saved.labels && typeof saved.labels === "object" ? { language, summary: "", labels: saved.labels } : undefined;
}
async function keepLabels(repo: string, translation: ReviewTranslation | undefined): Promise<void> {
  if (translation?.labels) await store.setSetting(labelsKey(repo), { language: translation.language, summary: "", labels: translation.labels }).catch((e: Error) => console.warn(`[language] ${repo}: ${e.message}`));
}
const TRIAGE_KEEP_BYTES = 90_000;
/** Newest triage results whose JSON fits under the PocketBase settings value limit. */
export function keptTriage(all: Record<string, StoredTriage>): Record<string, StoredTriage> {
  const keep: [string, StoredTriage][] = [];
  let bytes = 2;
  for (const x of Object.values(all).sort((a, b) => String(b.at).localeCompare(String(a.at)))) {
    bytes += Buffer.byteLength(JSON.stringify([x.url, x]));
    if (bytes > TRIAGE_KEEP_BYTES) break;
    keep.push([x.url, x]);
  }
  return Object.fromEntries(keep);
}
async function saveTriage<T extends TriageEntry>(entry: T): Promise<T> {
  const all: Record<string, StoredTriage> = (await store.getSetting("triageResults")) || {};
  all[entry.url] = entry;
  await store.setSetting("triageResults", keptTriage(all));
  return entry;
}
export async function triagePr(ref: string, repoHint = ""): Promise<TriageResult> {
  const { urlGuess, spec } = await resolvePr(ref, repoHint);
  const running = triageRuns.get(urlGuess);
  if (running) return running;
  const run = (async () => {
    const started = Date.now();
    const pr = JSON.parse(await readPr(urlGuess, spec)) as PullRequest;
    const repo = repoOf(pr);
    const sha = SHA_RE.test(pr.headRefOid || "") ? pr.headRefOid || "" : "";
    const base = { url: pr.url, repo, number: pr.number, title: pr.title, headSha: sha };
    let say = sayer();
    try {
      const [cfg, s1, rc] = await Promise.all([triageConfig(), s1Config(), reviewConfig(repo)]);
      const translation = await earlyTranslation(repo, rc.language);
      say = sayer({ translation });
      if (!s1.enabled) throw new Error(s1.provider === "none" ? "No System One model configured: open Admin / Model provider" : `${s1.local?.label || s1.provider} is not ready: open Admin / Local models`);
      await postTriageStatus(repo, sha, "pending", `${say("System One triage running")} (${s1.provider})`, pr.url);
      const diff = await readPr(urlGuess, spec, true);
      const { risk, blast } = await scoreTriage(pr, diff, s1);
      const entry: TriageResult = { ...base, risk, blast, verdict: risk >= cfg.stopAt ? "attention" : "ok", stopAt: cfg.stopAt, model: `${s1.provider}/${s1.model}`, seconds: Math.round((Date.now() - started) / 1000), at: new Date().toISOString() };
      await postTriageStatus(repo, sha, entry.verdict === "attention" ? "failure" : "success", `${say("Risk")} ${risk}/100: ${say(verdictText(entry))} (${entry.seconds}s)`, pr.url);
      if (rc.postScores) await syncPrComments({ pr, review: { translation } }, repo, { triage: entry });
      return saveTriage(entry);
    } catch (e) {
      await postTriageStatus(repo, sha, "error", `${say("Triage failed")}: ${(e as Error).message}`, pr.url).catch(() => {});
      await saveTriage({ ...base, error: (e as Error).message.slice(0, 500), at: new Date().toISOString() });
      throw e;
    }
  })().finally(() => triageRuns.delete(urlGuess));
  triageRuns.set(urlGuess, run);
  return run;
}

export const activeReviews = new Map<string, ActiveReview>();

export async function resolvePr(ref: string | number | null | undefined, repo = ""): Promise<{ urlGuess: string; spec: string[] }> {
  ref = decodeURIComponent(String(ref || "")).trim();
  if (!/^[1-9]\d*$/.test(ref) && !validPrUrl(ref)) throw new Error("Paste a pull request URL from GitHub or a connected git provider, or a number with a repository selected");
  if (repo && !REPO_RE.test(repo)) throw new Error(`Not an owner/name: ${repo}`);
  if (/^\d+$/.test(ref) && !repo) repo = (await repos())[0];
  if (/^\d+$/.test(ref) && !repo) throw new Error("Paste the full pull request URL, or add a repository first");
  const urlGuess = /^\d+$/.test(ref) ? prUrlFor(repo, Number(ref)) : ref;
  if (!validPrUrl(urlGuess) || (repo && parsePrUrl(urlGuess)?.repo !== repo)) throw new Error("PR and repository mismatch");
  const spec = /^\d+$/.test(ref) ? ["-R", repo, ref] : [ref];
  return { urlGuess, spec };
}

const written = (r: Partial<ReviewBody> | undefined): boolean => !!(r?.summary || r?.walkthrough?.length);
const hasValidScores = (s: unknown): s is Scores => !!s && typeof s === "object" && REVIEW_SCORE_KEYS.some((k) => Number((s as Record<string, unknown>)[k]) > 0);

export async function startOrPollReview(ref: string, force: boolean, repo?: string, part = "", publish = true): Promise<ReviewRecord> {
  const { urlGuess, spec } = await resolvePr(ref, repo);
  const existing = activeReviews.get(urlGuess);
  if (!force && existing) {
    if (existing.error) {
      activeReviews.delete(urlGuess);
      throw new Error(existing.error);
    }
    return existing.state;
  }
  if (force && existing && !existing.done && !existing.error) return existing.state;
  const stored = await store.get(urlGuess);
  const cached: ReviewRecord | null = existing?.state
    ? {
        ...stored,
        ...existing.state,
        blast: existing.state.blast?.score ? existing.state.blast : (stored?.blast || existing.state.blast),
        gates: existing.state.gates?.length ? existing.state.gates : (stored?.gates || []),
        review: {
          ...(stored?.review || {}),
          ...(existing.state.review || {}),
          scores: hasValidScores(existing.state.review?.scores)
            ? existing.state.review.scores
            : (stored?.review?.scores || existing.state.review?.scores),
        },
      }
    : stored;

  if (!force && cached && hasValidScores(cached.review?.scores)) {
    const repoLearnings = await getRepoLearnings(repoOf(cached.pr));
    const headSha = extractHeadSha(cached.pr, cached.gitHistory) || cached.headSha;
    const normFindings = Array.isArray(cached.review?.findings)
      ? cached.review.findings.map((f) => ({ ...deriveSuggestionFromDetail(f, ""), hunk: f.hunk }))
      : [];
    return {
      ...cached,
      ...(headSha ? { headSha, pr: { ...cached.pr, headSha } } : {}),
      learnings: repoLearnings,
      review: { ...cached.review, findings: normFindings },
    };
  }
  if (!force && cached) part = written(cached.review) ? "scores" : "";

  const [c, s1, rc] = await Promise.all([llmConfig(), s1Config(), reviewConfig(repoOf({ url: urlGuess }))]);
  const llmReady = isLlmReady(c);
  if (!llmReady && !s1.enabled) throw new Error("No model configured: open Settings / Model provider");
  if (llmReady && c.api === "codereviewer" && !s1.enabled) throw new Error(`${c.local!.label} writes review comments only. Configure a System One model for scores (Settings / Model provider; Laya runs on CPU next to it).`);

  const runScores = !part || part === "scores" || !cached || !hasValidScores(cached.review?.scores);
  const runLlm = !part || part === "llm" || !cached || !written(cached.review);
  if (runLlm) await requireLanguage(rc.language);
  const pr: PullRequest = cached?.pr || JSON.parse(await readPr(urlGuess, spec));
  const early = await effectiveRules(repoOf(pr), rc, pr).catch(() => null);
  if (early?.checks) rc.checks = early.checks;
  const checks = customCount(rc.checks) ? rc.checks : [];
  const checksRun = !!checks.length && (s1.enabled ? runScores : !!llmReady && (runLlm || runScores));
  const initialHeadSha = extractHeadSha(pr, cached?.gitHistory) || cached?.headSha || "";
  if (initialHeadSha) pr.headSha = initialHeadSha;
  const initialLearnings = await getRepoLearnings(repoOf(pr));
  const prevBlast = cached?.blast;
  const blast: Blast = !runScores && prevBlast ? { ...prevBlast } : blastRadius(pr.files);
  const engines = { llm: llmReady ? `${c.provider}/${c.model}` : null, s1: s1.enabled ? `${s1.provider}/${s1.model}` : null };
  const modelLabel = [engines.llm, engines.s1].filter(Boolean).join(" + ");
  const prevReview: Partial<ReviewBody> = cached?.review || {};
  const initialScores: Scores = hasValidScores(prevReview.scores)
    ? { ...prevReview.scores }
    : (Object.fromEntries(REVIEW_SCORE_KEYS.map((k) => [k, 0])) as Scores);
  const live: ReviewRecord & { pending: ReviewPending } = {
    pr,
    ...(initialHeadSha ? { headSha: initialHeadSha } : {}),
    ...(cached?.incremental ? { incremental: cached.incremental } : {}),
    ...(!runLlm && cached?.transcript ? { transcript: cached.transcript } : {}),
    blast: { ...blast },
    review: {
      summary: !runLlm ? (prevReview.summary || "") : "",
      ...(!runLlm && prevReview.verdict ? { verdict: prevReview.verdict } : {}),
      scores: initialScores,
      findings: !runLlm ? (prevReview.findings || []) : [],
      walkthrough: !runLlm ? (prevReview.walkthrough || []) : [],
      ...(!runLlm && prevReview.translation ? { translation: prevReview.translation } : {}),
    },
    gates: !runScores && cached?.gates ? [...cached.gates] : [],
    engines,
    model: modelLabel,
    guide: cached?.guide || null,
    rulesFromHead: cached?.rulesFromHead || null,
    learnings: initialLearnings,
    linkedIssues: cached?.linkedIssues || [],
    gitHistory: cached?.gitHistory || { prCommits: Array.isArray(pr.commits) ? pr.commits.map((cm) => ({ sha: String(cm.oid || "").slice(0, 7), message: String(cm.messageHeadline || "").trim(), author: cm.authors?.[0]?.login || pr.author?.login || "" })) : [] },
    at: new Date().toISOString(),
    pending: {
      scores: runScores,
      readyScores: !runScores && hasValidScores(prevReview.scores) ? { ...prevReview.scores, blast_radius: blast.score } : {},
      gates: (runScores && !!s1.enabled) || (checksRun && !s1.enabled),
      narrative: runLlm && !!llmReady,
    },
  };
  const entry: ActiveReview = { log: agentLog(), state: live, error: null, promise: null, done: false };
  activeReviews.set(pr.url, entry);

  const started = Date.now();
  const usage = newUsage();
  entry.promise = metered(usage, async () => {
    let closeFiles = () => {};
    let early = sayer();
    try {
      if (cached?.pr) live.pr = JSON.parse(await readPr(urlGuess, spec));
      const atHead = await readPrDiffAtHead(urlGuess, spec, live.pr);
      live.pr = atHead.pr;
      const prRepo = repoOf(live.pr);
      const rawDiff = atHead.diff;
      early = sayer({ translation: await earlyTranslation(prRepo, rc.language) });
      if (publish) await checksStarted(prRepo, live.pr.headRefOid || "", live.pr.url, checksRun ? customCount(checks) : 0, early).catch((e) => console.warn(`[checks] ${(e as Error).message}`));
      const [guides, learnings, fileRules] = await Promise.all([
        prGuide(prRepo, live.pr, rc.rulesSource),
        getRepoLearnings(repoOf(pr)),
        effectiveRules(prRepo, rc, live.pr),
      ]);
      const { guide } = guides;
      live.guide = guide?.file || null;
      live.learnings = learnings;
      const { configFile: _file, fromHead: configFromHead, ...rules } = fileRules;
      Object.assign(rc, rules);
      const headFiles = [...guides.fromHead, ...(configFromHead?.files || [])];
      live.rulesFromHead = headFiles.length ? { ref: headRulesRef(prRepo, live.pr, rc.rulesSource), files: headFiles, ignored: configFromHead?.ignored || [] } : null;
      const filtered = filterDiff(rawDiff, rc).diff;
      let diff = filtered;
      if (rawDiff.trim() && !diff.trim()) throw new Error("Every changed file is excluded by the path filters");
      if (rc.contextLines > 0) {
        const parsed = parseDiff(diff);
        const sources = await headFileTexts(live.pr, dynamicContextFiles(parsed));
        diff = extendDiffContext(diff, sources, { before: rc.contextLines, after: 1 }).diff;
      }
      const analyzerIds = runLlm && llmReady && c.api !== "codereviewer" ? ANALYZER_IDS.filter((id) => rc[id]) : [];
      const analysisTask: Promise<Analysis | null> = analyzerIds.length
        ? headFileTexts(live.pr, [...changedLines(filtered).keys()], { max: 100 }).then((files) => runAnalyzers(files, filtered, analyzerIds)).catch((e: Error) => analysisFailed(analyzerIds, e.message))
        : Promise.resolve(null);
      const sbx = runLlm || runScores ? await sandboxConfig(prRepo) : null;
      const sandboxTask: Promise<SandboxRun | null> = sbx?.enabled
        ? (() => {
            const sha = String(live.pr.headRefOid || "");
            live.sandbox = sandboxPending(sbx, sha);
            return runSandbox({
              settings: sbx, sha, files: [...changedLines(filtered).keys()],
              source: () => prFetchSource(live.pr),
              llm: llmReady ? c : null, s1: s1.enabled ? s1 : null,
              onUpdate: (r) => { live.sandbox = { ...r }; },
            }).then((r) => (live.sandbox = r));
          })()
        : Promise.resolve(null);

      const sha = String(live.pr.headRefOid || "");
      const filesTask: Promise<{ files: RepoFiles | null; note: string }> = (runLlm || (runScores && !s1.enabled)) && llmReady && readsFiles(c)
        ? prFetchSource(live.pr).then((src) => fetchRepoFiles(src, sha, rc)).then((files) => ({ files, note: "" }), (e: Error) => ({ files: null, note: `Repository files unavailable: ${e.message}` }))
        : Promise.resolve({ files: null, note: "" });
      closeFiles = () => { void filesTask.then(({ files }) => files?.close()); };

      const outsideImpact = await sliceOutsideDiffImpact(prRepo, diff, (live.pr.files || []).map((f) => f.path));
      const relatedList = rc.related.length ? usableRelated(prRepo, rc.related, await repos()) : [];
      if (relatedList.length) {
        const exported = extractChangedSymbols(diff, true);
        Object.assign(outsideImpact, await relatedImpact(relatedList, exported.length ? exported : outsideImpact.symbols, live.pr.headRefOid || initialHeadSha)
          .catch((e: Error) => ({ related: relatedList.map((r) => ({ repo: r, status: "failed" as const, callers: 0, files: 0, error: e.message })), relatedCallers: [], relatedFormatted: "" })));
      }
      live.outsideDiffImpact = outsideImpact;
      const relCallers = outsideImpact.relatedCallers || [];
      const fb = blastRadius(live.pr.files, outsideImpact.outsideCallers, outsideImpact.uniqueFiles, { callers: relCallers.length, repos: new Set(relCallers.map((x) => x.repo)).size });
      const keepScore = !runScores || live.blast.source === "s1";
      live.blast = { ...fb, ...(keepScore ? { score: live.blast.score, source: live.blast.source || prevBlast?.source || "s1" } : {}) };
      const [gitHistory, linkedIssues] = await Promise.all([
        fetchGitHistory(prRepo, live.pr),
        fetchLinkedIssues(prRepo, live.pr),
      ]);
      const currentHeadSha = extractHeadSha(live.pr, gitHistory) || initialHeadSha;
      if (currentHeadSha) {
        live.pr.headSha = currentHeadSha;
        live.headSha = currentHeadSha;
      }
      live.gitHistory = {
        prCommits: gitHistory.prCommits.map(({ sha, message, author }) => ({ sha, message, ...(author ? { author } : {}) })),
      };
      live.linkedIssues = linkedIssues;

      const prevSha = String(stored?.headSha || extractHeadSha(stored?.pr, stored?.gitHistory)).trim();
      const prevFindings = (stored?.review?.findings || []).filter((f) => !f.dismissed);
      let incrementalCtx: IncrementalContext | null = null;
      if (stored && (prevSha || prevFindings.length > 0)) {
        const hasNewSha = !!prevSha && !!currentHeadSha && !shaMatch(prevSha, currentHeadSha);
        const rerun = !!prevSha && !!currentHeadSha && !hasNewSha;
        const since = commitsSince(gitHistory.prCommits || [], prevSha, currentHeadSha);
        const { newCommits, rewritten } = since;
        let merged = since.merged;
        let deltaDiff = "";
        if (!rewritten && !merged && newCommits.length > 0) {
          try {
            const cmp = isForgeRepo(prRepo) ? null : (JSON.parse(await ghAsync("api", `repos/${prRepo}/compare/${encodeURIComponent(prevSha)}...${encodeURIComponent(currentHeadSha)}`)) as { files?: ({ filename?: string; patch?: string } | null)[]; commits?: ({ parents?: unknown[] } | null)[] });
            if (isForgeRepo(prRepo)) deltaDiff = await forgeOf(prRepo).compare(prRepo, prevSha, currentHeadSha);
            if (cmp?.commits?.some((cm) => Array.isArray(cm?.parents) && cm.parents.length > 1)) merged = true;
            else if (Array.isArray(cmp?.files)) {
              deltaDiff = cmp.files
                .filter((f): f is { filename: string; patch: string } => !!(f?.filename && f?.patch))
                .map((f) => `diff --git a/${f.filename} b/${f.filename}\n--- a/${f.filename}\n+++ b/${f.filename}\n${f.patch}`)
                .join("\n\n");
            }
          } catch {}
          deltaDiff = merged ? "" : filterDiff(deltaDiff, rc).diff;
        }
        const full = rewritten || merged || rerun;
        const shortPrev = (prevSha || currentHeadSha || "prev").slice(0, 7);
        const shortHead = (currentHeadSha || prevSha || "head").slice(0, 7);
        const promptParts = [
          rerun
            ? `Re-run on the same commit ${shortHead}: nothing was pushed since the last review, so there is no incremental delta. Review the full pull request diff.`
            : rewritten
            ? `Re-review after the branch was rewritten (rebase or force push) since ${shortPrev}; ${shortPrev} is not in the new history, so there is no incremental delta. Review the full pull request diff.`
            : merged
            ? `Re-review after a merge commit since ${shortPrev}; a merge can bring in base-branch changes that are not part of this pull request, so there is no incremental delta. Review the full pull request diff.`
            : `Incremental Review Delta: Reviewing new commits since ${shortPrev} -> ${shortHead} (${newCommits.length} new commit(s)).`,
          ...(newCommits.length
            ? [`${rewritten ? "Pull request commits" : `New commits since ${shortPrev}`}:\n${newCommits.map((cm) => `- ${cm.sha} ${cm.message}`).join("\n")}`]
            : []),
          ...(prevFindings.length
            ? [
                `Prior review findings at commit ${shortPrev} (MANDATORY: verify whether each prior finding was fixed in the latest code/delta; do NOT re-report findings that have been resolved. When you report a prior finding that is still present, set \`prior\` on it to its number in this list):\n` +
                  prevFindings.map((pf, idx) => `${idx + 1}. [${pf.severity}] ${pf.file}: ${pf.title}`).join("\n"),
              ]
            : []),
          ...(deltaDiff
            ? [`Incremental Commit Delta Diff (${shortPrev}...${shortHead}, focus on these changes first):\n${deltaDiff.slice(0, 24000)}`]
            : []),
        ];
        const delta = {
          prevSha: shortPrev,
          headSha: shortHead,
          newCommits: newCommits.map((cm) => ({ sha: cm.sha, message: cm.message, ...(cm.author ? { author: cm.author } : {}) })),
          ...(rewritten ? { rewritten } : {}),
          ...(merged ? { merged } : {}),
          ...(rerun ? { rerun } : {}),
        };
        incrementalCtx = {
          ...delta,
          prevFindings,
          deltaDiff,
          summaryText: rerun
            ? `Re-run on the same commit ${shortHead} (full diff, ${prevFindings.length} prior findings checked)`
            : full
            ? `Re-review after ${rewritten ? "rebase" : "merge"}: ${shortPrev} -> ${shortHead} (full diff, ${prevFindings.length} prior findings checked)`
            : `Incremental Review Delta: ${shortPrev} -> ${shortHead} (${newCommits.length} new commits, ${prevFindings.length} prior findings checked)`,
          promptBlock: promptParts.join("\n\n"),
        };
        live.incremental = { ...delta, resolvedFindings: stored.incremental?.resolvedFindings || [] };
        const withFix = prevFindings.filter((f) => f.suggestion && f.file);
        if (hasNewSha && withFix.length) {
          try {
            const paths = [...new Set(withFix.map((f) => f.file))];
            const [before, after] = await Promise.all([headFileTexts(live.pr, paths, { ref: prevSha }), headFileTexts(live.pr, paths)]);
            const accepted = acceptedSuggestions(withFix, before, after);
            if (accepted.length) {
              await addRepoAccepted(prRepo, accepted);
              live.acceptedFixes = accepted;
            }
          } catch (e) {
            console.warn(`[accepted] ${(e as Error).message}`);
          }
        }
      }
      const acceptedFixes = await getRepoAccepted(prRepo);

      const s1Task = runScores && s1.enabled
        ? sandboxTask.then((sandbox) => scoreWithSystemOne(live.pr, diff, s1, guide, ({ readyScores, gates, done }) => {
            live.pending.readyScores = { ...live.pending.readyScores, ...readyScores };
            if (readyScores.blast_radius !== undefined) {
              live.blast = { ...live.blast, score: readyScores.blast_radius, source: "s1" };
            }
            const { blast_radius, ...restScores } = live.pending.readyScores;
            live.review = { ...live.review, scores: { ...live.review.scores, ...restScores } };
            if (gates?.length) live.gates = gates;
            if (done) {
              live.pending.scores = false;
              live.pending.gates = false;
            }
          }, gitHistory, linkedIssues, learnings, incrementalCtx, outsideImpact, acceptedFixes, checks, sandbox))
        : Promise.resolve(null);

      const needLlmForScores = runScores && !s1.enabled;
      const llmTask = (runLlm || needLlmForScores) && llmReady
        ? Promise.all([analysisTask, sandboxTask, filesTask]).then(([analysis, sandbox, { files, note }]) => { if (analysis) live.analyzers = analysis.runs; return judge(live.pr, diff, c, rc, guide, !s1.enabled, gitHistory, linkedIssues, learnings, incrementalCtx, outsideImpact, acceptedFixes, s1.enabled ? [] : checks, analysis?.results || [], sandbox, { files, note, log: entry.log, secrets: analysis?.secrets || [] }).then((j) => redactDeep(j, analysis?.secrets || [])); }).then(({ blastRadius: llmBlast, checks: llmChecks, ...nav }): Judgement => {
            if (llmChecks) {
              live.gates = llmChecks;
              live.pending.gates = false;
            }
            const scores = (!runScores || s1.enabled)
              ? (hasValidScores(live.review.scores) ? live.review.scores : initialScores)
              : nav.scores;
            if (runScores && !s1.enabled) live.blast = { ...live.blast, score: llmBlast!, source: "llm" };
            const merged = { ...nav, scores };
            live.review = runLlm ? merged : { ...live.review, scores };
            live.pending.narrative = false;
            if (!s1.enabled && runScores) {
              live.pending.scores = false;
              live.pending.readyScores = { ...scores, blast_radius: live.blast.score };
            }
            return merged;
          })
        : Promise.resolve(null);

      const [narrative, typed] = await Promise.all([llmTask, s1Task, sandboxTask]);
      let review: ReviewBody = runLlm && narrative ? narrative : live.review;
      if (runLlm && c.api === "codereviewer" && s1.enabled && review.findings.length) {
        const proposed = review.findings;
        live.pending.narrative = true;
        live.review = { ...live.review, findings: [] };
        const kept = (await verifyFindingsWithSystemOne(proposed, s1, learnings)).slice(0, rc.maxFindings);
        live.pending.narrative = false;
        review = { ...review, findings: kept };
      }
      if (typed) {
        const { blast_radius, ...scores } = typed.scores;
        live.blast.score = blast_radius;
        live.blast.source = "s1";
        review = { ...review, scores };
      } else if (!hasValidScores(review.scores) && hasValidScores(initialScores)) {
        review = { ...review, scores: initialScores };
      }
      if (review.findings.length) review = { ...review, findings: review.findings.map((f) => (f.hunk || !f.file ? f : { ...f, hunk: hunkAt(diff, f.file, f.line) || undefined })) };
      if (runLlm && rc.language !== ENGLISH) {
        live.pending.narrative = true;
        const { detection: _was, translation: _old, ...fresh } = review;
        const detection = rc.language === AUTO_LANGUAGE ? await detectLanguage(pr) : undefined;
        review = await translateReview(detection ? { ...fresh, detection } : fresh, detection?.language || (rc.language === AUTO_LANGUAGE ? ENGLISH : rc.language), stored);
        live.pending.narrative = false;
        await keepLabels(prRepo, review.translation);
      }
      const finalGates = typed?.gates || (live.gates?.length ? live.gates : cached?.gates) || [];
      const finalIncremental = incrementalCtx && live.incremental && runLlm
        ? {
            ...live.incremental,
            resolvedFindings: live.incremental.rerun ? [] : incrementalCtx.prevFindings.filter((pf) => {
              const pfFile = String(pf.file || "").toLowerCase();
              const pfTitle = String(pf.title || "").toLowerCase().slice(0, 32);
              const stillPresent = review.findings.some((nf) => {
                const nfTitle = nf.title.toLowerCase().slice(0, 32);
                return nf.file.toLowerCase() === pfFile && (nfTitle === pfTitle || (pfTitle.length >= 10 && nfTitle.includes(pfTitle.slice(0, 16))) || (nfTitle.length >= 10 && pfTitle.includes(nfTitle.slice(0, 16))));
              });
              return !stillPresent;
            }),
          }
        : live.incremental;
      const { pending: _pending, ...finished } = live;
      const result: ReviewRecord = {
        ...finished,
        ...(finalIncremental ? { incremental: finalIncremental } : {}),
        review,
        gates: finalGates,
        at: new Date().toISOString(),
        ...(!live.analyzers && !runLlm && cached?.analyzers ? { analyzers: cached.analyzers } : {}),
        ...(!live.sandbox && !sbx && cached?.sandbox ? { sandbox: cached.sandbox } : {}),
        ...(entry.log.entries.length ? { transcript: [...entry.log.entries] } : {}),
      };
      const overrides = keptOverrides(((await store.get(live.pr.url)) as ReviewRecord | null)?.overrides, live.pr.headRefOid || "");
      if (overrides) result.overrides = overrides;
      if (publish) {
        try {
          await checksFinished(prRepo, result, checksRun);
        } catch (e) {
          result.commentError = `${CHECKS_CONTEXT}: ${(e as Error).message}`;
        }
      }
      let fixed: Finding[] = [];
      const dropped = (finalIncremental?.resolvedFindings || []).filter((f) => f.file);
      if (publish && runLlm && rc.postInlineSuggestions && rc.resolveFixed && incrementalCtx?.deltaDiff && dropped.length) {
        try {
          fixed = await confirmFixedFindings(dropped, incrementalCtx.deltaDiff, s1, llmReady ? c : null);
        } catch (e) {
          result.commentError = [result.commentError, `Checking fixed comments: ${(e as Error).message}`].filter(Boolean).join("; ");
        }
      }
      await syncPrComments(result, prRepo, {
        resolveFixed: fixed,
        postScores: !!(publish && runScores && rc.postScores && (typed || review.scores)),
        postReview: !!(publish && runLlm && rc.postReview),
        postInlineSuggestions: !!(publish && runLlm && rc.postInlineSuggestions && review.findings.some((f) => !f.dismissed && (f.suggestion || f.line))),
      });
      await store.put(result);
      const llmRan = llmReady && (runLlm || needLlmForScores);
      const posted = Number((result.commentsPosted || []).map((s) => /^inline suggestions \((\d+)\)$/.exec(s)?.[1]).find(Boolean) || 0);
      await recordEvent(reviewEvent(result, prRepo, Date.now() - started, usage, estimateCost(
        llmRan ? { provider: c.provider, model: c.model, local: !!c.local } : null,
        runScores && s1.enabled ? { provider: s1.provider, model: s1.model, local: !!s1.local } : null,
        usage,
      ), posted));
      entry.state = result;
      entry.done = true;
      setTimeout(() => { if (activeReviews.get(live.pr.url) === entry) activeReviews.delete(live.pr.url); }, 30000).unref?.();
      return result;
    } catch (e) {
      entry.error = (e as Error).message;
      entry.done = true;
      if (publish) await checksFailed(repoOf(live.pr), live.pr.headRefOid || "", live.pr.url, entry.error, checksRun, undefined, early).catch((err: Error) => console.warn(`[checks] ${err.message}`));
      setTimeout(() => { if (activeReviews.get(live.pr.url) === entry) activeReviews.delete(live.pr.url); }, 120000).unref?.();
      throw e;
    } finally {
      closeFiles();
    }
  });
  entry.promise.catch(() => {});

  return live;
}

// <resolve-fixed>
export function inlineAnchor(f: Finding): { line: number; marker: string; heading: string } {
  const line = Number(f.line) > 0 ? Math.round(Number(f.line)) : 1;
  return { line, marker: `<!-- codeotter:suggestion:${f.file}:${line} -->`, heading: `**${shownFinding(f).title || "Suggested fix"}**` };
}
const THREADS_QUERY = "query($owner:String!,$name:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$cursor){pageInfo{hasNextPage endCursor}nodes{id isResolved viewerCanResolve viewerCanReply comments(first:1){nodes{body viewerDidAuthor}}}}}}}";
interface GhThread { id?: unknown; isResolved?: unknown; viewerCanResolve?: unknown; viewerCanReply?: unknown; comments?: { nodes?: ({ body?: unknown; viewerDidAuthor?: unknown } | null)[] } }
export async function resolveFixedComments(pr: Pick<PullRequest, "url" | "number">, repo: string, fixed: Finding[], sha: string, t = sayer()): Promise<number> {
  const anchors = fixed.filter((f) => f.file).map((f) => inlineAnchor(deriveSuggestionFromDetail(f, "")));
  if (!anchors.length) return 0;
  const ours = (body: string) => anchors.some((a) => body.includes(a.marker) && body.includes(a.heading));
  const note = `✅ ${t("Resolved in")} \`${String(sha).slice(0, 7)}\``;
  if (isForgeRepo(repo)) return forgeOf(repo).resolveInline(repo, pr.number, ours, note);
  if (!REPO_RE.test(repo)) throw new Error("Invalid repository");
  const [owner, name] = repo.split("/");
  const threads: GhThread[] = [];
  for (let cursor = ""; ; ) {
    const raw: unknown = JSON.parse(await ghAsApp(repo, ["api", "graphql", "-f", `query=${THREADS_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${Number(pr.number)}`, ...(cursor ? ["-f", `cursor=${cursor}`] : [])]));
    const rt = (raw as { data?: { repository?: { pullRequest?: { reviewThreads?: { nodes?: unknown; pageInfo?: { hasNextPage?: unknown; endCursor?: unknown } } } } } } | null)?.data?.repository?.pullRequest?.reviewThreads;
    if (Array.isArray(rt?.nodes)) threads.push(...(rt.nodes as GhThread[]));
    if (rt?.pageInfo?.hasNextPage !== true || typeof rt.pageInfo.endCursor !== "string") break;
    cursor = rt.pageInfo.endCursor;
  }
  let done = 0;
  for (const t of threads) {
    const first = t?.comments?.nodes?.[0];
    if (!t || typeof t.id !== "string" || t.isResolved !== false || first?.viewerDidAuthor !== true || typeof first.body !== "string" || !ours(first.body)) continue;
    if (t.viewerCanResolve === true) {
      await ghAsApp(repo, ["api", "graphql", "-f", "query=mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}", "-f", `id=${t.id}`]);
    } else if (t.viewerCanReply === true) {
      await ghAsApp(repo, ["api", "graphql", "-f", "query=mutation($id:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$body}){comment{id}}}", "-f", `id=${t.id}`, "-f", `body=${note}`]);
    } else continue;
    done++;
  }
  return done;
}
// </resolve-fixed>

type PrCommentRow = { id?: number | string; body?: unknown; user?: { id?: unknown; login?: unknown } | null };
interface OwnComments { mine: PrCommentRow[]; isMine: (user: PrCommentRow["user"]) => boolean; edit: (id: number | string, body: string) => Promise<unknown> }
const FALLBACK_MARK = "<!-- codeotter:suggestion-comment -->";
const MAX_COMMENT = 60000;
const rowsOf = (raw: unknown): PrCommentRow[] => (Array.isArray(raw) ? raw.flat() : []) as PrCommentRow[];
async function ownPrComments(repo: string, n: number): Promise<OwnComments> {
  const forgeAuthor = isForgeRepo(repo) ? await forgeOf(repo).me(repo) : null;
  const github = isForgeRepo(repo) ? null : await githubCommenter(repo).catch(() => null);
  const raw: unknown = isForgeRepo(repo) ? await forgeOf(repo).comments(repo, n) : JSON.parse(await ghAsync(["api", "--paginate", "--slurp", `repos/${repo}/issues/${n}/comments?per_page=100`]));
  const isMine = (user: PrCommentRow["user"]) => isForgeRepo(repo)
    ? !!forgeAuthor && forgeAuthor.id !== undefined && forgeAuthor.id !== "" && String(user?.id ?? "") === String(forgeAuthor.id)
    : !!github && typeof user?.login === "string" && user.login.toLowerCase() === github.login.toLowerCase();
  return {
    mine: rowsOf(raw).filter((c) => typeof c?.body === "string" && isMine(c.user)),
    isMine,
    edit: async (id, body) => {
      if (isForgeRepo(repo)) return forgeOf(repo).editComment(repo, n, id, body);
      if (!github) throw new Error("No GitHub identity to edit the comment as");
      return github.gh(["api", "--method", "PATCH", `repos/${repo}/issues/comments/${Number(id)}`, "-f", `body=${body}`]);
    },
  };
}
async function postedSuggestions(repo: string, n: number, own: OwnComments): Promise<string[]> {
  const inline: PrCommentRow[] = isForgeRepo(repo)
    ? (await forgeOf(repo).reviewThreads(repo, n)).flat()
    : rowsOf(JSON.parse(await ghAsync(["api", "--paginate", "--slurp", `repos/${repo}/pulls/${n}/comments?per_page=100`])));
  return [...inline.filter((c) => typeof c?.body === "string" && own.isMine(c.user)), ...own.mine].map((c) => String(c.body));
}
async function postFallback(r: InlineTarget, repo: string, own: OwnComments, body: string, sections: string): Promise<void> {
  const prev = own.mine.find((c) => String(c.body).includes(FALLBACK_MARK));
  const merged = prev?.id ? `${String(prev.body)}\n\n${sections}` : "";
  if (prev?.id && merged.length <= MAX_COMMENT) await own.edit(prev.id, merged);
  else await createPrComment(r.pr.url, repo, r.pr.number, body);
}

export async function postInlineSuggestionsOnPr(r: InlineTarget, repo = repoOf(r.pr), { findingIdx = null, agentPrompts }: { findingIdx?: number | string | null; agentPrompts?: boolean } = {}): Promise<InlineResult> {
  if (!r?.pr?.number || !repo || !REPO_RE.test(repo)) throw new Error("Invalid PR or repository");
  const withPrompts = agentPrompts ?? (await reviewConfig(repo)).agentPrompts;
  const t = sayer(r.review);
  const allFindings = Array.isArray(r.review?.findings) ? r.review.findings : [];
  const candidates =
    findingIdx !== null && findingIdx !== undefined
      ? [allFindings[Number(findingIdx)]].filter(Boolean)
      : allFindings.filter((f) => !f?.dismissed && f?.file && (f?.suggestion || f?.line));
  if (!candidates.length) return { posted: 0, mode: "none", comments: [] };

  const rawHeadSha = String(
    r.pr?.headRefOid ||
      (r.headSha && r.headSha.length >= 40 ? r.headSha : "") ||
      (r.pr?.headSha && r.pr.headSha.length >= 40 ? r.pr.headSha : "") ||
      r.headSha ||
      r.pr?.headSha ||
      "",
  ).trim();

  const built = candidates
    .map((rawF): InlineComment | null => {
      const f = deriveSuggestionFromDetail(rawF, "");
      if (!f.file) return null;
      const { line: targetLine, marker, heading } = inlineAnchor(f);
      const explanation = beforeHunk(shownFinding(f).detail).trim();
      const bodyLines = [
        marker,
        `🦦 **CodeOtter [${t(f.severity.toUpperCase())}]**${f.analyzer ? ` · ${f.analyzer}` : ""} — ${heading} (\`${f.file}:L${targetLine}\`)`,
        ...(explanation ? ["", explanation] : []),
        ...(f.suggestion
          ? ["", f.startLine && isForgeRepo(repo) && !forgeOf(repo).multiLineSuggestions ? `${t("Replaces lines")} ${f.startLine}-${targetLine}:\n${fence(f.suggestion)}` : fence(f.suggestion, "suggestion")]
          : []),
        ...(withPrompts ? ["", promptDetails(findingPrompt({ repo, pr: r.pr, guide: r.guide }, { ...f, hunk: rawF.hunk }))] : []),
      ];
      return {
        path: f.file,
        line: targetLine,
        ...(f.startLine && f.startLine < targetLine ? { startLine: f.startLine } : {}),
        side: "RIGHT",
        body: bodyLines.join("\n"),
        finding: f,
      };
    })
    .filter((c): c is InlineComment => !!c);
  if (!built.length) return { posted: 0, mode: "none", comments: [] };

  const own = await ownPrComments(repo, r.pr.number);
  const existing = await postedSuggestions(repo, r.pr.number, own);
  const comments = built.filter((c) => {
    const { marker, heading } = inlineAnchor(c.finding);
    return !existing.some((b) => b.includes(marker) && b.includes(heading));
  });
  if (!comments.length) return { posted: 0, mode: "none", comments: [] };
  const outcome = (failed: InlineComment[]): InlineResult => ({
    posted: comments.length,
    mode: !failed.length ? "inline_review" : failed.length === comments.length ? "pr_comment_fallback" : "mixed",
    comments: comments.map((c) => ({ path: c.path, line: c.line })),
  });

  const wrapper = (n: number) => `${INLINE_MARK}\n🦦 **CodeOtter ${t(n === 1 ? "Inline Suggestion" : "Inline Suggestions")}** (${n} ${t(n === 1 ? "committable fix" : "committable fixes")})`;
  if (isForgeRepo(repo)) {
    if (!validPrUrl(r.pr.url) || repoOf(r.pr) !== repo || Number(r.pr.url.split("/").at(-1)) !== Number(r.pr.number)) throw new Error("PR and repository mismatch");
    const failed = await forgeOf(repo).inline(repo, r.pr.number, comments, rawHeadSha, wrapper(comments.length));
    const sections = failed.map((c) => c.body).join("\n\n");
    if (failed.length) await postFallback(r, repo, own, `${FALLBACK_MARK}\n${sections}`, sections);
    return outcome(failed);
  }

  const reviewBody = (batch: InlineComment[], includeCommitId: boolean) => ({
    event: "COMMENT",
    body: wrapper(batch.length),
    ...(includeCommitId && rawHeadSha ? { commit_id: rawHeadSha } : {}),
    comments: batch.map((c) => ({
      path: c.path, line: c.line, side: c.side,
      ...(c.startLine ? { start_line: c.startLine, start_side: c.side } : {}),
      body: c.body,
    })),
  });
  const postReview = async (batch: InlineComment[], pinned: boolean): Promise<unknown> => {
    try {
      await ghApi(repo, "POST", `repos/${repo}/pulls/${r.pr.number}/reviews`, reviewBody(batch, pinned));
      return null;
    } catch (e) {
      const where = batch.length === 1 ? `${batch[0].path}:${batch[0].line}` : `${batch.length} comments`;
      console.warn(`[inline] ${repo}#${r.pr.number} review (${where}${pinned ? ", pinned" : ""}) rejected: ${(e as Error)?.message || e}`);
      return e ?? new Error("failed");
    }
  };
  const unplaceable = (e: unknown) => /HTTP 422\b/.test(errorMessage(e));
  const pin = rawHeadSha.length >= 7;

  let failed: InlineComment[] = [];
  let err = await postReview(comments, pin);
  if (err && pin && unplaceable(err)) err = await postReview(comments, false);
  if (err) {
    if (comments.length === 1 || !unplaceable(err)) failed = comments;
    else
      for (let i = 0; i < comments.length; i++) {
        if (i) await new Promise((res) => setTimeout(res, 1000));
        const e = await postReview([comments[i]], pin);
        if (!e) continue;
        failed.push(comments[i]);
        if (!unplaceable(e)) {
          failed.push(...comments.slice(i + 1));
          break;
        }
      }
  }
  if (failed.length) {
    const sections = failed.map((c) => ({ ...c, finding: shownFinding(c.finding) })).flatMap((c) => [
      "",
      inlineAnchor(c.finding).marker,
      `#### \`${c.path}:L${c.line}\` — **${c.finding.title || "Suggested fix"}** (\`${t(c.finding.severity.toUpperCase())}\`)`,
      ...(c.finding.detail ? [beforeHunk(c.finding.detail).trim()] : []),
      ...(c.finding.suggestion ? [fence(c.finding.suggestion, "suggestion")] : []),
    ]).join("\n").replace(/^\n/, "");
    await postFallback(r, repo, own, [FALLBACK_MARK, `### 🦦 CodeOtter — ${t(failed.length === 1 ? "Inline Suggestion" : "Inline Suggestions")}`, "", sections].join("\n"), sections);
  }
  return outcome(failed);
}

export async function syncPrComments(r: CommentTarget, repo = repoOf(r.pr), { postScores = false, postReview = false, postInlineSuggestions = false, resolveFixed = [], triage = null, extra = [] }: { postScores?: boolean; postReview?: boolean; postInlineSuggestions?: boolean; resolveFixed?: Finding[]; triage?: TriageResult | null; extra?: [string, string, string][] } = {}): Promise<string[]> {
  if (!postScores && !postReview && !postInlineSuggestions && !resolveFixed.length && !triage && !extra.length) return [];
  let own: OwnComments;
  try {
    own = await ownPrComments(repo, r.pr.number);
  } catch (e) {
    if (isForgeRepo(repo)) throw e;
    r.commentError = [r.commentError, `Listing PR comments: ${(e as Error).message}`].filter(Boolean).join("; ");
    return [];
  }

  const upsert = async (marker: string, body: string, label: string): Promise<string> => {
    const existing = own.mine.find((c) => String(c.body).includes(marker));
    if (existing?.id) {
      await own.edit(existing.id, body);
      return `${label} (updated)`;
    }
    await createPrComment(r.pr.url, repo, r.pr.number, body);
    return label;
  };

  const rc = postReview || postInlineSuggestions ? await reviewConfig(repo) : null;
  const minSeverity = rc ? rc.minSeverity : "nit";
  const out: CommentTarget = minSeverity !== "nit" && Array.isArray(r.review?.findings) ? { ...r, review: { ...r.review, findings: postable(r.review.findings, minSeverity) } } : r;
  const posted: string[] = [];
  const agentPrompts = rc ? rc.agentPrompts : false;
  if (triage) posted.push(await upsert("<!-- codeotter:triage -->", formatTriageComment(triage, sayer(r.review)), "triage"));
  for (const [marker, body, label] of extra) posted.push(await upsert(marker, body, label));
  const attempt = async (label: string, fn: () => Promise<string>): Promise<void> => {
    try {
      const done = await fn();
      if (done) posted.push(done);
    } catch (e) {
      r.commentError = [r.commentError, `${label}${(e as Error).message}`].filter(Boolean).join("; ");
    }
  };
  if (postScores) await attempt("", () => upsert("<!-- codeotter:scores -->", formatScoresComment(r as ReviewRecord), "scores"));
  if (postReview && (out.review?.summary || out.review?.findings?.length)) await attempt("", () => upsert("<!-- codeotter:review -->", formatReviewComment(out as ReviewRecord, { agentPrompts, repo }), "review"));
  if (postInlineSuggestions) await attempt("", async () => {
    const { posted: n } = await postInlineSuggestionsOnPr(out, repo, { agentPrompts });
    return n > 0 ? `inline suggestions (${n})` : "";
  });
  if (resolveFixed.length) await attempt("Resolving fixed comments: ", async () => {
    const n = await resolveFixedComments(r.pr, repo, resolveFixed, String(r.headSha || r.pr.headRefOid || r.pr.headSha || ""), sayer(r.review));
    return n > 0 ? `resolved fixed comments (${n})` : "";
  });
  if (posted.length) r.commentsPosted = posted;
  if (posted.length) await audit(currentActor(AUTO), "review.post", r.pr.url, { posted }, orgOfRepo(repo));
  return posted;
}

const customCount = (checks: { mode: string }[]): number => checks.filter((ch) => ch.mode !== "off").length;

export async function score(ref: string, force: boolean, repo?: string): Promise<ReviewRecord> {
  const initial = await startOrPollReview(ref, force, repo);
  if (!initial.pending) return initial;
  const entry = activeReviews.get(initial.pr.url);
  return entry?.promise ? await entry.promise : initial;
}
