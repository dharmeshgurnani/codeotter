// Reviews in Indian languages: what is sent to Sarvam and what must survive it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

type Json = Record<string, unknown>;
interface Call { url: string; key: string; body: Json }
const home = mkdtempSync(join(tmpdir(), "codeotter-language-"));
Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0" });
for (const name of ["PB_URL", "PR_SCORER_DATA", "SARVAM_API_KEY"]) delete process.env[name];

const { cut, detectionInput, detectLanguage, isLanguage, languageConfig, POSTED, proseLines, sayer, translateReview, translateTexts } = await import("../core/language.ts");
const { SARVAM_LANGUAGE } = await import("../core/provider-defs.ts");
const { resetOutbound, setLimit } = await import("../core/outbound.net.ts");
const { store } = await import("../core/store.net.ts");
const { app } = await import("../core/app.http.ts");
const { formatReviewComment, formatScoresComment } = await import("../core/comments.ts");
const { checkAnnotations, completedRunBodies, SCORE_ROWS } = await import("../core/merge-checks.ts");
const { deriveSuggestionFromDetail, S1_SCORES } = await import("../core/engines.ts");
const { effort, VERDICT } = await import("../core/views.ts");
const { inlineAnchor } = await import("../core/review.ts");
setLimit("sarvam", { minGapMs: 0, failures: 10 });
await store.init();
type ReviewRecord = import("../core/review.ts").ReviewRecord;
type ReviewBody = import("../core/review.ts").ReviewBody;

const marked = (text: string) => text.split("\n").map((line) => `[hi] ${line}`).join("\n");
const calls: Call[] = [];
let translate: (text: string) => string | Response = marked;
let identify: (text: string) => Json | Response = () => ({ language_code: "en-IN", script_code: "Latn" });
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  const body = JSON.parse(String(init?.body ?? "{}")) as Json;
  calls.push({ url, key: new Headers(init?.headers).get("api-subscription-key") || "", body });
  if (url.endsWith("/text-lid")) { const out = identify(String(body.input)); return out instanceof Response ? out : Response.json(out); }
  if (!url.endsWith("/translate")) throw new Error(`unexpected fetch ${url}`);
  const out = translate(String(body.input));
  return typeof out === "string" ? Response.json({ translated_text: out }) : out;
};
test.beforeEach(() => { calls.length = 0; translate = marked; identify = () => ({ language_code: "en-IN", script_code: "Latn" }); resetOutbound(); });
test.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });
const config = { baseUrl: SARVAM_LANGUAGE.baseUrl, apiKey: "sk-test", keyFrom: "own" as const };

test("code, paths and identifiers are never sent and come back unchanged", async (ctx) => {
  const kept = ["`total(prices)`", "``a ` b``", "src/price.ts", "src/price.ts:42", "core/routes/", "price.test.ts", "applyDiscount", "OrderTotals", "MAX_ITEMS", "order_total", "user.name", "save()", "--dry-run", "@acme/shop", "https://example.test/a?b=c", "$HOME", "#123", "a1b2c3d4", "<br>"];
  for (const code of kept) {
    calls.length = 0;
    const [out] = await translateTexts([`Check ${code} before the merge.`], "hi-IN", config);
    assert.equal(out, `[hi] Check ${code} before the merge.`);
    assert.ok(!String(calls[0].body.input).includes(code), `${code} was sent to the translator: ${String(calls[0].body.input)}`);
  }
  const [link] = await translateTexts(["See [the guide](docs/guide.md) and/or ask."], "hi-IN", config);
  assert.equal(link, "[hi] See [the guide](docs/guide.md) and/or ask.");
  assert.match(String(calls.at(-1)!.body.input), /the guide.*and\/or/);
  ctx.diagnostic("the text around them, also link text, is translated");

  const markdown = ["## Heading here", "", "First line", "of one paragraph.", "", "- item `x`", "  1. nested", "> quoted", "", "```ts", "const kept = 1; // stays English", "```", "", "    indented code", "", "| a | b |", "| --- | --- |"].join("\n");
  const [out] = await translateTexts([markdown], "hi-IN", config);
  assert.equal(out, ["## [hi] Heading here", "", "[hi] First line of one paragraph.", "", "- [hi] item `x`", "  1. [hi] nested", "> [hi] quoted", "", "```ts", "const kept = 1; // stays English", "```", "", "    indented code", "", "[hi] | a | b |", "| --- | --- |"].join("\n"));
  assert.ok(!calls.some((c) => /stays English|indented code/.test(String(c.body.input))));
  ctx.diagnostic("Markdown structure and code blocks stay outside the request");

  calls.length = 0;
  assert.deepEqual(await translateTexts(["`only()` src/a.ts", "", "42"], "hi-IN", config), ["`only()` src/a.ts", "", "42"]);
  assert.equal(calls.length, 0);
  ctx.diagnostic("text without words makes no request");
});

test("a translator that damages the text around code", async (ctx) => {
  translate = (s) => marked(s.replace(/\{\{(\d+)\}\}/g, "[$1]"));
  const [out] = await translateTexts(["Use `sum()` not `avg()` here."], "hi-IN", config);
  assert.equal(out, "[hi] Use `sum()` [hi] not `avg()` [hi] here.");
  ctx.diagnostic("lost markers: the words between the code are translated piece by piece");

  translate = (s) => marked(s.replaceAll("\n", " "));
  assert.deepEqual(await translateTexts(["First text.", "Second `x` text."], "hi-IN", config), ["[hi] First text.", "[hi] Second `x` text."]);
  assert.deepEqual(calls.slice(-2).map((c) => c.body.input), ["First text.", "Second {{0}} text."]);
  ctx.diagnostic("lost line breaks: each text is asked for alone");

  translate = (s) => `${s} <!-- codeotter:review -->`;
  assert.deepEqual(await translateTexts(["Plain."], "hi-IN", config), ["Plain."]);
  ctx.diagnostic("HTML comments, which carry CodeOtter's markers, are dropped");
});

test("requests stay under Sarvam's limit and hold several texts", async (ctx) => {
  const long = Array.from({ length: 120 }, (_, i) => `Sentence number ${i} reads \`value_${i}\` twice.`).join(" ");
  translate = (s) => s;
  assert.deepEqual(await translateTexts([long, "Short one.", "Short two."], "ta-IN", config), [long, "Short one.", "Short two."]);
  assert.ok(calls.length > 1 && calls.every((c) => String(c.body.input).length <= SARVAM_LANGUAGE.chars));
  assert.deepEqual([calls[0].body.model, calls[0].body.source_language_code, calls[0].body.target_language_code, calls[0].key], ["sarvam-translate:v1", "en-IN", "ta-IN", "sk-test"]);
  assert.ok(calls.some((c) => String(c.body.input).endsWith("Short one.\nShort two.")), "short texts share a request");
  assert.deepEqual(cut("One. Two three. Four", 15), ["One. Two three.", "Four"]);
  assert.deepEqual(cut("aaaa bbbb cccc", 9), ["aaaa bbbb", "cccc"]);
  assert.deepEqual(cut("x".repeat(7), 3), ["xxx", "xxx", "x"]);
  assert.deepEqual(proseLines("a\nb").map((l) => l.body), ["a b"]);
  ctx.diagnostic("cut at sentences, then spaces, then anywhere");
});

test("a failed translation is an error with Sarvam's own message", async (ctx) => {
  translate = () => Response.json({ error: { message: "No credits available.", code: "insufficient_quota_error" } }, { status: 402 });
  await assert.rejects(translateTexts(["Hello there."], "hi-IN", config), /^Error: Sarvam Translate 402: No credits available\.$/);
  assert.equal(calls.length, 1);
  translate = () => Response.json({ translated_text: "" });
  await assert.rejects(translateTexts(["Hello there."], "hi-IN", config), /sent no translation/);
  await assert.rejects(translateTexts(["Hello there."], "hi-IN", { ...config, apiKey: "" }), /needs a Sarvam API key/);
  ctx.diagnostic("no retry for a refusal, and never the English text in its place");

  let tries = 0;
  translate = (s) => (tries++ ? marked(s) : Response.json({ error: { message: "Slow down", code: "rate_limit_exceeded_error" } }, { status: 429 }));
  assert.deepEqual(await translateTexts(["Hello there."], "hi-IN", config), ["[hi] Hello there."]);
  ctx.diagnostic("a rate limit is waited out");
});

const finding: ReviewBody["findings"][number] = { file: "src/price.ts", line: 3, severity: "high", title: "Discount divides by 10", detail: "Divide by `100`.\n\n@@ -1 +1 @@\n-a\n+b", suggestion: "return 1;" };
const review: ReviewBody = { summary: "The discount in `total()` is wrong.", verdict: "request_changes", scores: { quality: 50, correctness_risk: 50, test_coverage: 50, readability: 50, pr_hygiene: 50 }, findings: [finding], walkthrough: [{ file: "src/price.ts", change: "Subtracts the discount." }] };
const pr = { url: "https://github.com/acme/shop/pull/7", number: 7, title: "Discount", author: { login: "mira" }, baseRefName: "main", headRefName: "discount", changedFiles: 1, additions: 1, deletions: 1, files: [{ path: "src/price.ts", additions: 1, deletions: 1 }] };
const record = (r: ReviewRecord["review"]): ReviewRecord => ({ pr, review: r, blast: { score: 20, files: 1, lines: 2, dirs: 1, hotspots: [], testFiles: 0, outsideCallers: 0, outsideFiles: 0 }, gates: [], engines: { llm: "x/y", s1: null }, model: "x/y", guide: null, learnings: [], linkedIssues: [], gitHistory: { prCommits: [] }, at: "2026-12-25T00:00:00.000Z" });

test("a translated review keeps its English text; posts show the translation", async (ctx) => {
  await store.setSetting("language", { apiKey: "sk-own" });
  assert.equal(await translateReview(review, "en-IN"), review);
  assert.equal(calls.length, 0);
  const done = await translateReview(review, "hi-IN");
  assert.deepEqual([done.summary, done.findings[0].title, done.walkthrough[0].change], [review.summary, finding.title, review.walkthrough[0].change]);
  assert.deepEqual([done.translation?.language, done.translation?.summary], ["hi-IN", "[hi] The discount in `total()` is wrong."]);
  assert.deepEqual(Object.keys(done.translation?.labels || {}), [...POSTED]);
  assert.equal(done.translation?.labels?.["Actionable Findings"], "[hi] Actionable Findings");
  assert.deepEqual(done.findings[0].translation, { title: "[hi] Discount divides by 10", detail: "[hi] Divide by `100`.\n\n@@ -1 +1 @@\n-a\n+b" });
  assert.ok(!calls.some((c) => String(c.body.input).includes("@@")));
  ctx.diagnostic("stored side by side, the hunk is not sent");

  const comment = formatReviewComment(record(done), { agentPrompts: true, repo: "acme/shop" });
  const [visible, prompt] = [comment.split("<details>")[0], comment.split("<details>")[1]];
  assert.ok(visible.includes("[hi] The discount in `total()` is wrong.") && visible.includes("**[hi] Discount divides by 10**") && visible.includes("return 1;"));
  assert.ok(prompt.includes(finding.title) && !prompt.split("</details>")[0].includes("[hi]"));
  assert.match(comment, /hi\W+Subtracts/);
  assert.equal(checkAnnotations(done.findings)[0].title, "[hi] Discount divides by 10");
  assert.equal(inlineAnchor(deriveSuggestionFromDetail(done.findings[0])).heading, "**[hi] Discount divides by 10**");
  ctx.diagnostic("comment, annotation and inline heading are translated; the prompt for coding agents is English");

  calls.length = 0;
  translate = (s) => s.replace(/^/gm, "[new] ");
  const again = await translateReview({ ...review, summary: "Now it is fixed." }, "hi-IN", record(done));
  assert.deepEqual([again.findings[0].translation, again.translation?.summary], [done.findings[0].translation, "[new] Now it is fixed."]);
  assert.deepEqual(calls.map((c) => c.body.input), ["Now it is fixed."]);
  const other = await translateReview(review, "ta-IN", record(done));
  assert.equal(other.findings[0].translation?.title, "[new] Discount divides by 10");
  ctx.diagnostic("a re-run reuses the translation of unchanged text in the same language only");
});

test("which key is used", async (ctx) => {
  const keys = async () => { const c = await languageConfig(); return [c.keyFrom, c.apiKey]; };
  await store.setSetting("language", {});
  assert.deepEqual(await keys(), ["", ""]);
  process.env.SARVAM_API_KEY = "sk-env";
  assert.deepEqual(await keys(), ["env", "sk-env"]);
  await store.setSetting("s1", { provider: "sarvam", apiKey: "sk-s1" });
  assert.deepEqual(await keys(), ["s1", "sk-s1"]);
  await store.setSetting("llm", { provider: "sarvam", apiKey: "sk-llm", baseUrl: "https://api.sarvam.ai/v2" });
  assert.deepEqual(await keys(), ["llm", "sk-llm"]);
  await store.setSetting("llm", { provider: "sarvam", apiKey: "sk-llm", baseUrl: "https://proxy.test/v2" });
  assert.deepEqual(await keys(), ["s1", "sk-s1"], "a key saved for a proxy is not Sarvam's");
  await store.setSetting("llm", { provider: "openai", apiKey: "sk-openai" });
  await store.setSetting("s1", { provider: "none" });
  assert.deepEqual(await keys(), ["env", "sk-env"], "another provider's key is never sent to Sarvam");
  await store.setSetting("s1", { provider: "sarvam", apiKey: "sk-s1" });
  await store.setSetting("language", { baseUrl: "https://gateway.test" });
  assert.deepEqual(await keys(), ["", ""], "a shared key does not follow a custom address");
  delete process.env.SARVAM_API_KEY;
  await store.setSetting("s1", { provider: "none" });
  await store.setSetting("language", {});
  ctx.diagnostic("own key, then the language model's, System One's, then SARVAM_API_KEY");
});

test("the Translation row and its key", async (ctx) => {
  const post = (path: string, body: unknown) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const message = async (res: Response) => [res.status, ((await res.json()) as { error: string }).error];
  await store.setSetting("repos", ["acme/shop"]);
  const save = (baseUrl: string) => post("/api/settings/model?org=acme", { engines: { rows: [{ id: "language", edited: true, settings: { values: { apiKey: "sk-new-secret", baseUrl } } }] } });
  assert.deepEqual(await message(await save("nope")), [500, "Base URL must start with https:// or http://"]);
  const page = await (await save("")).text();
  assert.ok(page.includes("sarvam-translate:v1") && !page.includes("sk-new-secret"));
  assert.deepEqual(await store.getSetting("language"), { baseUrl: SARVAM_LANGUAGE.baseUrl, apiKey: "sk-new-secret" });
  await post("/api/settings/model?org=acme", { language: { apiKey: "", baseUrl: "https://elsewhere.test" } });
  assert.equal((await store.getSetting("language"))?.apiKey, "", "a stored key does not follow a new address");
  ctx.diagnostic("the key is never returned");
});

test("review language setting", async (ctx) => {
  const { normalizeReview, REVIEW_DEFAULTS, reviewConfig } = await import("../core/context.ts");
  const { SETTINGS_PAGES } = await import("../core/settings-pages.ts");
  assert.equal(REVIEW_DEFAULTS.language, "en-IN");
  assert.equal(normalizeReview({ language: "xx" }).language, "en-IN");
  assert.equal(normalizeReview({ language: "od-IN" }).language, "od-IN");
  assert.ok(!isLanguage("toString") && !isLanguage("or-IN"));
  await store.setSetting("repos", ["acme/shop"]);
  const scope = { org: "acme", repo: "acme/shop" };
  await store.setSetting("language", {});
  await assert.rejects(SETTINGS_PAGES.repo.save({ repo: { language: "hi-IN" } }, scope), /Reviews in Hindi need a Sarvam API key/);
  assert.equal((await reviewConfig("acme/shop")).language, "en-IN");
  await store.setSetting("language", { apiKey: "sk-own" });
  await SETTINGS_PAGES.repo.save({ repo: { language: "hi-IN" } }, scope);
  assert.equal((await reviewConfig("acme/shop")).language, "hi-IN");
  assert.equal((await reviewConfig("acme/docs")).language, "en-IN");
  ctx.diagnostic("per repository, English by default, refused without a key");
});

test("Auto: the review language is the one Sarvam identifies in the pull request", async (ctx) => {
  await store.setSetting("language", { apiKey: "sk-own" });
  identify = () => ({ request_id: "r", language_code: "hi-IN", script_code: "Deva" });
  const hindi = { title: "छूट ठीक करें", body: "यह बदलाव छूट की गणना ठीक करता है।\n\n```ts\nconst rate = 0.1;\n```\n<!-- template -->\nSee src/price.ts" };
  assert.deepEqual(await detectLanguage(hindi), { language: "hi-IN", detected: "hi-IN", script: "Deva", reason: "detected" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${SARVAM_LANGUAGE.baseUrl}/text-lid`);
  assert.equal(calls[0].key, "sk-own");
  assert.deepEqual(calls[0].body, { input: "छूट ठीक करें\nयह बदलाव छूट की गणना ठीक करता है। See" });
  assert.equal(detectionInput({ title: "t", body: "word ".repeat(400) }).length, SARVAM_LANGUAGE.lidChars);
  ctx.diagnostic("the title and description are sent without code, HTML comments or paths, at most 1000 characters");

  const english = { language: "en-IN", detected: null, script: null };
  const pr = { title: "Fix the discount", body: "Divides by 100 now." };
  identify = () => ({ language_code: "en-IN", script_code: "Latn" });
  assert.deepEqual(await detectLanguage(pr), { ...english, detected: "en-IN", script: "Latn", reason: "english" });
  identify = () => ({ language_code: null, script_code: null });
  assert.deepEqual(await detectLanguage(pr), { ...english, reason: "unknown" });
  identify = () => ({ language_code: "fr-FR", script_code: "<b>x</b>" });
  assert.deepEqual(await detectLanguage(pr), { ...english, detected: "fr-FR", reason: "unknown" });
  identify = () => ({ language_code: { toString: 1 }, script_code: 7 });
  assert.deepEqual(await detectLanguage(pr), { ...english, reason: "unknown" });
  ctx.diagnostic("English, no language or an unsupported one: English, and the reply is narrowed");

  calls.length = 0;
  assert.deepEqual(await detectLanguage({ title: "हिंदी शीर्षक", body: "" }), { ...english, reason: "empty" });
  assert.deepEqual(await detectLanguage({ title: "x", body: "```\ncode only\n```" }), { ...english, reason: "empty" });
  assert.equal(calls.length, 0);
  ctx.diagnostic("no description: English, no request");

  identify = () => Response.json({ error: { message: "No credits available.", code: "insufficient_quota_error" } }, { status: 402 });
  assert.deepEqual(await detectLanguage(pr), { ...english, reason: "failed", error: "Sarvam Language Identification 402: No credits available." });
  identify = () => new Response("not json", { status: 200 });
  assert.equal((await detectLanguage(pr)).reason, "failed");
  ctx.diagnostic("a failed call is English with Sarvam's message, never an error");
});

test("Auto review language setting", async (ctx) => {
  const { normalizeReview, reviewConfig } = await import("../core/context.ts");
  const { SETTINGS_PAGES } = await import("../core/settings-pages.ts");
  assert.equal(normalizeReview({ language: "auto" }).language, "auto");
  await store.setSetting("repos", ["acme/shop"]);
  const scope = { org: "acme", repo: "acme/shop" };
  await store.setSetting("language", {});
  await assert.rejects(SETTINGS_PAGES.repo.save({ repo: { language: "auto" } }, scope), /Auto review language needs a Sarvam API key/);
  await store.setSetting("language", { apiKey: "sk-own" });
  await SETTINGS_PAGES.repo.save({ repo: { language: "auto" } }, scope);
  assert.equal((await reviewConfig("acme/shop")).language, "auto");
  const { languageOptions } = await import("../core/language.ts");
  assert.deepEqual(languageOptions()[0], { value: "auto", label: "Auto: the pull request's language" });
  await SETTINGS_PAGES.repo.save({ repo: { language: "en-IN" } }, scope);
  ctx.diagnostic("one more option in the Review language picklist, refused without a key");
});

test("every fixed text a review posts is translated; English reviews post the English", async (ctx) => {
  const values = [...Object.values(VERDICT).map(([v]) => v), ...Object.values(S1_SCORES).flat(), ...SCORE_ROWS.map(([, l]) => l), ...[0, 20, 40, 60, 80].map((score) => effort({ score, lines: 1 }).label), "HIGH", "MEDIUM", "LOW", "NIT"];
  assert.deepEqual(values.filter((v) => !(POSTED as readonly string[]).includes(v)), []);
  ctx.diagnostic("verdicts, assessments, score names, effort and severities are in the list");

  const asked = new Set<string>();
  const labels = new Proxy<Record<string, string>>({}, { getOwnPropertyDescriptor: (_, k) => { asked.add(String(k)); return { value: `«${String(k)}»`, configurable: true, enumerable: true, writable: true }; }, get: (_, k) => `«${String(k)}»` });
  const gates = [{ id: "docs", label: "Docs", yes: 0.2, pass: false, mode: "block" as const }, { id: "q", label: "Quality gate", yes: 0.9, pass: true }];
  const full: ReviewRecord = {
    ...record({ ...review, translation: { language: "hi-IN", summary: "[hi] s", labels } }),
    gates, headSha: "a1b2c3d4e5f6", linkedIssues: [{ number: 3, title: "Fix totals", url: "https://github.com/acme/shop/issues/3", body: "Totals are wrong" }],
    incremental: { prevSha: "aaaaaaa1", headSha: "bbbbbbb2", newCommits: [{ sha: "c", message: "m" }], resolvedFindings: [{ ...finding, title: "Old one" }] },
    rulesFromHead: { ref: "abcdef1234", files: ["AGENTS.md"], ignored: ["checks"] },
    outsideDiffImpact: { symbols: ["total"], callers: [{ symbol: "total", file: "src/cart.ts", line: 4, snippet: "total(x)" }], outsideCallers: 1, uniqueFiles: 1, formatted: "", related: [{ repo: "acme/api", status: "ok", callers: 2, files: 1 }] },
  } as ReviewRecord;
  const posted = [formatReviewComment(full), formatScoresComment(full), ...completedRunBodies(full).map((b) => `${b.output.title}\n${b.output.summary}`)].join("\n");
  assert.deepEqual([...asked].filter((k) => !(POSTED as readonly string[]).includes(k)), []);
  for (const text of ["PR Review Summary", "Review Scores", "Actionable Findings", "Verdict", "Changes requested", "Pre-merge checks", "blocking", "Failed", "Resolved since", "Outside-Diff Call Graph Impact", "Related Repositories", "View full review details on CodeOtter", "Full review", "Acceptable", "Simple", "HIGH", "new commit", "Linked issue(s)"]) {
    assert.ok(posted.includes(`«${text}»`), `${text} is posted translated`);
  }
  assert.ok(posted.includes("`src/cart.ts:4`") && posted.includes("`AGENTS.md`") && posted.includes("return 1;") && posted.includes("Docs"));
  ctx.diagnostic("every label asked for is a listed one; code, paths and suggestions stay as written");

  const english = record(review);
  assert.equal(sayer(english.review)("Summary"), "Summary");
  assert.equal(sayer({ translation: { language: "hi-IN", summary: "", labels: { Summary: "  " } } })("Summary"), "Summary");
  const plain = formatReviewComment(english);
  assert.ok(plain.includes("### 🦦 CodeOtter — PR Review Summary") && plain.includes("**Verdict:** Changes requested") && plain.includes("#### Actionable Findings (1)") && !plain.includes("«"));
  ctx.diagnostic("no labels, or an empty one, posts the English");
});
