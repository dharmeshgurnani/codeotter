// Reviews in Indian languages: translation through Sarvam.
import { guardedFetch } from "./outbound.net.ts";
import { SARVAM_LANGUAGE } from "./provider-defs.ts";
import { store } from "./store.net.ts";
import { cleanText, isRecord } from "./values.ts";
import type { Finding } from "./engines.ts";
import type { ReviewBody, ReviewRecord } from "./review.ts";
import type { ModelSetting } from "./store.net.ts";

const LANGUAGES = {
  "en-IN": "English",
  "hi-IN": "Hindi",
  "bn-IN": "Bengali",
  "ta-IN": "Tamil",
  "te-IN": "Telugu",
  "kn-IN": "Kannada",
  "ml-IN": "Malayalam",
  "mr-IN": "Marathi",
  "gu-IN": "Gujarati",
  "pa-IN": "Punjabi",
  "od-IN": "Odia",
};
export type ReviewLanguage = keyof typeof LANGUAGES;
export const ENGLISH: ReviewLanguage = "en-IN";
export const isLanguage = (v: unknown): v is ReviewLanguage => typeof v === "string" && Object.hasOwn(LANGUAGES, v);
export const AUTO_LANGUAGE = "auto";
export type LanguageSetting = ReviewLanguage | typeof AUTO_LANGUAGE;
export const isLanguageSetting = (v: unknown): v is LanguageSetting => v === AUTO_LANGUAGE || isLanguage(v);
export const languageOptions = (): { value: string; label: string }[] => [{ value: AUTO_LANGUAGE, label: "Auto: the pull request's language" }, ...Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))];

export interface LanguageConfig { baseUrl: string; apiKey: string; keyFrom: "own" | "llm" | "s1" | "env" | "" }
const trimmed = (url: string | undefined) => (url || "").replace(/\/+$/, "");
const onSarvam = (s: ModelSetting | null): string => (s?.provider === "sarvam" && (!s.baseUrl || trimmed(s.baseUrl).startsWith(`${SARVAM_LANGUAGE.baseUrl}/`)) ? s.apiKey || "" : "");
export async function languageConfig(): Promise<LanguageConfig> {
  const [own, llm, s1] = await Promise.all([store.getSetting("language"), store.getSetting("llm"), store.getSetting("s1")]);
  const baseUrl = trimmed(own?.baseUrl) || SARVAM_LANGUAGE.baseUrl;
  const shared = baseUrl === SARVAM_LANGUAGE.baseUrl;
  const keys: [LanguageConfig["keyFrom"], string][] = [["own", own?.apiKey || ""], ["llm", shared ? onSarvam(llm) : ""], ["s1", shared ? onSarvam(s1) : ""], ["env", (shared && process.env[SARVAM_LANGUAGE.keyEnv]) || ""]];
  const [keyFrom, apiKey] = keys.find(([, k]) => k) || ["" as const, ""];
  return { baseUrl, apiKey, keyFrom };
}
export async function requireLanguage(language: LanguageSetting): Promise<void> {
  if (language !== ENGLISH && !(await languageConfig()).apiKey) throw new Error(`${language === AUTO_LANGUAGE ? "Auto review language needs" : `Reviews in ${LANGUAGES[language]} need`} a Sarvam API key: open Settings / Model provider`);
}

const RETRIES = 4;
const API = { translate: "Sarvam Translate", "text-lid": "Sarvam Language Identification" };
async function sarvam(path: keyof typeof API, body: Record<string, string>, c: LanguageConfig): Promise<Record<string, unknown>> {
  const label = API[path];
  if (!c.apiKey) throw new Error(`${label} needs a Sarvam API key: open Settings / Model provider`);
  for (let attempt = 0; ; attempt++) {
    const res = await guardedFetch(`sarvam:${path}`, label, `${c.baseUrl}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "api-subscription-key": c.apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    const text = await res.text();
    let reply: unknown = null;
    try { reply = JSON.parse(text); } catch {}
    if (res.ok) {
      if (!isRecord(reply)) throw new Error(`${label} sent an unreadable reply`);
      return reply;
    }
    const error = isRecord(reply) && isRecord(reply.error) ? reply.error : {};
    if (attempt < RETRIES && (res.status === 429 || res.status >= 500) && error.code !== "seat_budget_exhausted_error") {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    throw new Error(`${label} ${res.status}: ${String(error.message || text || res.statusText).slice(0, 300)}`);
  }
}

const CODE = new RegExp([
  "(`+)[^`](?:[\\s\\S]*?[^`])?\\1(?!`)",
  "https?:\\/\\/[^\\s<>)\\]]+",
  "\\]\\([^)\\s]*\\)",
  "<\\/?[a-zA-Z][^<>]*>",
  "\\{\\{\\s*\\d+\\s*\\}\\}",
  "\\|",
  "(?:[\\w.@~-]*\\/)+[\\w.@-]*\\.\\w+(?::L?\\d+)?",
  "\\.{0,2}\\/?(?:[\\w.@-]+\\/){2,}[\\w.@-]*",
  "@[\\w-]+\\/[\\w.-]+",
  "[\\w$]{2,}(?:\\.[\\w$]+)+(?:\\(\\))?",
  "[\\w$]+\\(\\)",
  "--[a-zA-Z][\\w-]*",
  "\\$\\w+",
  "\\w*[a-zA-Z0-9]_\\w+",
  "\\b[a-z]+[A-Z]\\w*",
  "\\b[A-Z][a-z0-9]+[A-Z]\\w*",
  "\\b(?=[0-9a-f]*\\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\\b",
  "#\\d+",
].join("|"), "g");
const MARK = /\{\{\s*(\d+)\s*\}\}/g;
const WORDS = /\p{L}/u;
const marksIn = (s: string): string => [...s.matchAll(MARK)].map((m) => Number(m[1])).sort((a, b) => a - b).join(",");
const hasWords = (masked: string): boolean => WORDS.test(masked.replace(MARK, ""));

/** Cuts text into parts of at most `max` characters, at sentence ends where it can, else at spaces. */
export function cut(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    const sentence = Math.max(...[...head.matchAll(/[.!?]+(?=\s)/g)].map((m) => m.index + m[0].length), 0);
    const at = sentence || head.lastIndexOf(" ");
    const end = at > 0 ? at : max;
    out.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  return rest ? [...out, rest] : out;
}

interface Line { lead: string; body: string }
const MARKER = /^(\s*(?:(?:[-*+]|\d{1,3}[.)]|#{1,6}|>)\s+)+)(.*)$/;
/** Splits Markdown into prose to translate (`body`) and the text around it that stays as it is (`lead`). */
export function proseLines(text: string): Line[] {
  const out: Line[] = [];
  let fence = "";
  let open = false;
  let inList = false;
  for (const line of text.split("\n")) {
    const tick = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] || "";
    if (/^\S/.test(line) && !open) inList = false;
    if (fence || tick) {
      if (!fence) fence = tick;
      else if (tick.startsWith(fence) && !line.trim().slice(tick.length)) fence = "";
      out.push({ lead: line, body: "" });
      open = false;
      continue;
    }
    const marker = MARKER.exec(line);
    if (marker && /^\s*(?:[-*+]|\d)/.test(line)) inList = true;
    if (!line.trim() || /^[\s|:*_-]+$/.test(line) || (!marker && !open && !inList && /^(?: {4}|\t)/.test(line))) {
      out.push({ lead: line, body: "" });
      open = false;
      continue;
    }
    if (!marker && open && !line.trimStart().startsWith("|")) {
      out[out.length - 1].body += ` ${line.trim()}`;
      continue;
    }
    const lead = marker ? marker[1] : /^\s*/.exec(line)![0];
    out.push({ lead, body: (marker ? marker[2] : line).trim() });
    open = !line.trimStart().startsWith("|");
  }
  return out;
}

const PARALLEL = 4;
async function inParallel<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  const left = [...items];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    try {
      for (let x = left.shift(); x !== undefined; x = left.shift()) await run(x);
    } catch (e) {
      left.length = 0;
      throw e;
    }
  }));
}

/** Translates each text. Code, paths, identifiers and Markdown structure come back unchanged. */
export async function translateTexts(texts: string[], language: ReviewLanguage, c: LanguageConfig): Promise<string[]> {
  const max = SARVAM_LANGUAGE.chars;
  const ask = async (input: string): Promise<string> => {
    const { translated_text: out } = await sarvam("translate", { input, source_language_code: ENGLISH, target_language_code: language, model: SARVAM_LANGUAGE.model }, c);
    if (typeof out !== "string" || !out.trim()) throw new Error("Sarvam Translate sent no translation");
    return cleanText(out, 20_000).trim();
  };
  const codes: string[] = [];
  const mask = (s: string) => s.replace(CODE, (code) => `{{${codes.push(code) - 1}}}`);
  const unmask = (s: string) => s.replace(MARK, (_, i: string) => codes[Number(i)]);
  const docs = texts.map((text) => proseLines(text).map(({ lead, body }) => ({ lead, parts: cut(mask(body), max).map((source) => ({ source, out: source })) })));
  const parts = docs.flat().flatMap((l) => l.parts).filter((p) => hasWords(p.source));

  const batches: (typeof parts)[] = [];
  let size = 0;
  for (const p of parts) {
    if (!batches.length || size + 1 + p.source.length > max) { batches.push([]); size = -1; }
    batches[batches.length - 1].push(p);
    size += 1 + p.source.length;
  }
  const alone: typeof parts = [];
  await inParallel(batches, async (batch) => {
    const lines = (await ask(batch.map((p) => p.source).join("\n"))).split("\n").map((l) => l.trim()).filter(Boolean);
    const aligned = lines.length === batch.length;
    batch.forEach((p, i) => {
      const out = batch.length === 1 ? lines.join(" ") : lines[i];
      if ((aligned || batch.length === 1) && marksIn(out) === marksIn(p.source)) p.out = out;
      else alone.push(p);
    });
  });
  await inParallel(alone, async (p) => {
    const whole = (await ask(p.source)).replace(/\s*\n\s*/g, " ");
    if (marksIn(whole) === marksIn(p.source)) { p.out = whole; return; }
    let out = "";
    for (const piece of p.source.split(/(\{\{\d+\}\})/)) {
      const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(piece)!;
      out += hasWords(words) ? `${before}${(await ask(words)).replace(/\s*\n\s*/g, " ").replace(MARK, "").trim()}${after}` : piece;
    }
    p.out = out;
  });
  return docs.map((lines) => lines.map((l) => l.lead + unmask(l.parts.map((p) => p.out).join(" "))).join("\n"));
}

export interface LanguageDetection { language: ReviewLanguage; detected: string | null; script: string | null; reason: "detected" | "english" | "unknown" | "empty" | "failed"; error?: string }
const SCRIPT = /^[A-Z][a-z]{3}$/;
/** The text Sarvam identifies: the title and description without code, links, HTML or template comments. */
export const detectionInput = (pr: { title?: unknown; body?: unknown }): string => [pr.title, pr.body]
  .map((t) => (typeof t === "string" ? t : "").replace(/<!--[\s\S]*?(?:-->|$)/g, " ").replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, " ").replace(CODE, " ").replace(/\s+/g, " ").trim())
  .filter(Boolean).join("\n").slice(0, SARVAM_LANGUAGE.lidChars);
/** The review language for Auto: the language Sarvam identifies in the pull request when it is a supported one, else English. A failed call means English. */
export async function detectLanguage(pr: { title?: unknown; body?: unknown }): Promise<LanguageDetection> {
  const english = { language: ENGLISH, detected: null, script: null };
  const description = typeof pr.body === "string" ? pr.body : "";
  const input = detectionInput(pr);
  if (!detectionInput({ body: description }) || !WORDS.test(input)) return { ...english, reason: "empty" };
  try {
    const reply = await sarvam("text-lid", { input }, await languageConfig());
    const detected = typeof reply.language_code === "string" && /^[a-z]{2,3}-[A-Z]{2}$/.test(reply.language_code) ? reply.language_code : null;
    const script = typeof reply.script_code === "string" && SCRIPT.test(reply.script_code) ? reply.script_code : null;
    if (isLanguage(detected) && detected !== ENGLISH) return { language: detected, detected, script, reason: "detected" };
    return { ...english, detected, script, reason: detected === ENGLISH ? "english" : "unknown" };
  } catch (e) {
    return { ...english, reason: "failed", error: cleanText(e instanceof Error ? e.message : String(e), 300) };
  }
}

/** Every fixed text a posted review carries: comment headings, table columns, verdicts, statuses, score assessments and counts. */
export const POSTED = [
  "PR Review Summary", "Review Scores", "Summary", "Verdict", "Approved", "Commented", "Changes requested", "Reviewed",
  "Review effort", "Trivial", "Simple", "Moderate", "Complex", "Critical", "min", "Actionable findings", "Actionable Findings", "Commit", "Reviewed commit",
  "Re-review after rebase", "Re-review after merge", "Re-run on the same commit", "full diff", "Incremental delta", "new commit", "new commits", "prior finding resolved", "prior findings resolved", "Resolved since",
  "Rules from head", "ignored from head, base applies", "Linked Issues & Requirements", "Linked issue(s)",
  "Pre-merge checks", "Check", "Gate", "Status", "blocking", "Passed", "Failed", "Warning", "yes", "Overridden by", "overridden", "Overrides",
  "Metric", "Score", "Value", "Assessment", "Quality", "Correctness risk", "Test coverage", "Readability", "PR hygiene", "Blast radius",
  "Broken or wrong", "Works but sloppy", "Acceptable", "Clean and idiomatic", "Exemplary",
  "No realistic way to break anything", "Low risk", "Moderate risk of regressions", "High risk of regressions", "Very likely to break production",
  "No tests for the change", "Minimal tests", "Partial coverage", "Good coverage", "Thorough coverage",
  "Hard to follow", "Below average", "Readable", "Clear", "Very clear",
  "Unclear title and description, mixed concerns", "Weak description or scope", "Adequate", "Well described and focused", "Exemplary title, description and scope",
  "Isolated change with no downstream effect", "Small local impact", "Moderate impact on nearby modules", "Wide impact across several areas", "System-wide or critical-path impact (auth, payments, migrations, deploy)",
  "HIGH", "MEDIUM", "LOW", "NIT",
  "Outside-Diff Call Graph Impact", "callers", "un-modified files", "The following un-modified files in the repository depend on symbols altered in this diff (verified for contract and exception safety)", "calls",
  "Related Repositories", "usages of changed symbols", "related repositories", "details on CodeOtter", "Architecture & Blast Radius Graph",
  "View full review details on CodeOtter", "Full review", "finding", "findings", "annotated",
  "Inline Suggestion", "Inline Suggestions", "committable fix", "committable fixes", "Replaces lines", "Resolved in",
  "Triage", "Needs attention", "OK to continue", "Stops at risk", "Risk", "System One triage running", "Triage failed",
  "Review running", "CodeOtter is reviewing this commit.", "Open", "Review failed", "The review did not finish",
  "passed", "warning", "Running checks", "Checks not run",
  "files", "more modified files", "Cohorts", "Hotspot", "Blast radius impact", "Test files", "Verifying cohort changes", "No test coverage in diff",
  "Outside", "uses", "used by", "usages in repositories not assigned to you",
  "AI Review & Scorecard", "Blast Radius", "Correctness Risk", "Test Coverage", "PR Hygiene", "Pre-Merge Gate Status", "Details", "Key Findings",
  "CRITICAL", "WARNING", "SUGGESTION", "NOTE", "Generated autonomously by",
] as const;
export type Say = (text: string) => string;
export interface ReviewTranslation { language: ReviewLanguage; summary: string; labels?: Record<string, string> }
export const shownFinding = <F extends Finding>(f: F): F => (f.translation ? { ...f, ...f.translation } : f);
/** The posted form of a fixed text: its translation when the review has one, else the English. */
export function sayer(review?: { translation?: ReviewTranslation } | null): Say {
  const labels = review?.translation?.labels;
  return (text) => {
    const out = labels && Object.hasOwn(labels, text) ? labels[text] : "";
    return typeof out === "string" && out.trim() ? out : text;
  };
}
const oneLine = (s: string): string => s.replace(/[|<>`\s]+/g, " ").trim();

/** Adds the translation next to the English text of a review. Text that `prev` already translated is reused, so a posted comment keeps its heading. */
export async function translateReview<R extends ReviewBody>(review: R, language: ReviewLanguage, prev: ReviewRecord | null = null): Promise<R> {
  if (language === ENGLISH) return review;
  const c = await languageConfig();
  const known = new Map<string, string>();
  const last = prev?.review;
  if (last?.translation?.language === language) {
    known.set(last.summary, last.translation.summary);
    for (const w of last.walkthrough || []) if (w.translation) known.set(w.change, w.translation);
    for (const f of [...(prev?.incremental?.resolvedFindings || []), ...(last.findings || [])]) if (f.translation) known.set(f.title, f.translation.title).set(f.detail, f.translation.detail);
    for (const text of POSTED) { const was = last.translation.labels?.[text]; if (typeof was === "string" && oneLine(was)) known.set(text, was); }
  }
  const prose = (detail: string): [string, string] => { const at = detail.indexOf("\n\n@@"); return at < 0 ? [detail, ""] : [detail.slice(0, at), detail.slice(at)]; };
  const wanted = [review.summary, ...review.walkthrough.map((w) => w.change), ...review.findings.flatMap((f) => [f.title, f.detail]), ...POSTED];
  const missing = [...new Set(wanted)].filter((t) => t.trim() && !known.has(t));
  const done = await translateTexts(missing.map((t) => prose(t)[0]), language, c);
  missing.forEach((t, i) => known.set(t, done[i] + prose(t)[1]));
  const of = (t: string) => known.get(t) ?? t;
  return {
    ...review,
    translation: { language, summary: of(review.summary), labels: Object.fromEntries(POSTED.map((text) => [text, oneLine(of(text)) || text])) },
    walkthrough: review.walkthrough.map((w) => ({ ...w, translation: of(w.change) })),
    findings: review.findings.map((f) => ({ ...f, translation: { title: of(f.title), detail: of(f.detail) } })),
  };
}
