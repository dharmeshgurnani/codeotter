// The mapped user journeys: one per file in features/.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { capture, sessionFile, withPage } from "./browser.ts";
import type { Page } from "./browser.ts";
import { ACCESS_TOKEN, DIFF, FINDING, inHindi, PR, SARVAM_KEY, SUMMARY } from "./fixture.ts";
import { appEnv, errorText, OFFLINE, ROOT } from "./instance.ts";
import type { Run } from "./instance.ts";

interface ApiReply { status: number; body: unknown }
interface Step { action: string; ok: boolean; observed: string }
interface Journey { run: Run; step: (action: string, test: () => Promise<string>) => Promise<void>; shot: (page: Page, name: string) => Promise<string>; keep: (file: string, value: unknown) => string }
const REPO = `gitea~${PR.repo}`;
const SECRET = "verify-secret-key-0001";

function sessionCookie(run: Run): string {
  if (!existsSync(sessionFile(run))) return "";
  const { cookies } = JSON.parse(readFileSync(sessionFile(run), "utf8")) as { cookies: { name: string; value: string }[] };
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}
/** Calls the app as the run's signed-in session; pass an empty cookie for an anonymous call. */
export async function api(run: Run, method: string, path: string, body?: unknown, cookie = sessionCookie(run)): Promise<ApiReply> {
  const res = await fetch(`${run.url}${path}`, { method, redirect: "manual", headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) as unknown }; } catch { return { status: res.status, body: text }; }
}
/** Runs the codeotter CLI in the run's home and environment. */
export function cli(run: Run, args: string[], input = ""): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [...OFFLINE, join(ROOT, "tui", "codeotter.ts"), ...args], { cwd: run.home, env: appEnv(run), windowsHide: true, timeout: 60_000 });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", (s: string) => { stdout += s; });
    child.stderr.setEncoding("utf8").on("data", (s: string) => { stderr += s; });
    child.once("error", fail).once("close", (status) => done({ status: status ?? 1, stdout, stderr }));
    child.stdin.end(input);
  });
}
const brief = (e: unknown) => errorText(e).replace(/\x1b\[\d*m/g, "").split("\n").filter((line) => line.trim() && !line.startsWith("Call log")).slice(0, 2).join(" ").trim();
async function call<T>(run: Run, method: string, path: string, body?: unknown): Promise<T> {
  const res = await api(run, method, path, body);
  assert.equal(res.status, 200, `${method} ${path}: ${JSON.stringify(res.body)}`);
  return res.body as T;
}

const requests = (run: Run) => readFileSync(join(run.evidence, "stub-requests.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { method: string; path: string; status: number; body?: string });
const writes = (run: Run) => requests(run).filter((r) => r.method !== "GET" && r.path.startsWith("/api/v1/"));
const engines = (run: Run) => ({ llm: { provider: "custom", model: "stub-model", baseUrl: `${run.stub}/v1` }, s1: { provider: "custom", model: "stub-s1", baseUrl: run.stub } });
const onboarded = async (run: Run) => (await call<{ completed: boolean }>(run, "GET", "/api/onboarding/status")).completed;
async function setUp(run: Run) {
  if (await onboarded(run)) return;
  await call(run, "POST", "/api/onboarding/save-provider", { provider: "gitea", url: run.stub, token: ACCESS_TOKEN });
  await call(run, "POST", "/api/onboarding/save-models", engines(run));
  await call(run, "POST", "/api/onboarding/save-repos", { repos: [REPO] });
  await call(run, "POST", "/api/onboarding/complete");
}
const visible = (page: Page, text: string | RegExp) => page.getByText(text).first().waitFor();

async function onboarding({ run, step, shot, keep }: Journey) {
  assert.equal(await onboarded(run), false, "This run is already onboarded: launch a fresh one, or drive onboarding first");
  await withPage(run, async (page) => {
    await step("Open the app with no repositories", async () => {
      await page.goto("/");
      await page.waitForURL("**/onboarding");
      await visible(page, "Choose your Primary Git & OAuth Provider");
      return `redirected to the wizard, step 1 of 3 (${await shot(page, "1-start")})`;
    });
    await step("Choose Gitea, enter server and token, choose Test Connection", async () => {
      await page.getByLabel("Provider").selectOption("gitea");
      await page.getByPlaceholder("https://gitea.company.internal").fill(run.stub);
      await page.getByPlaceholder("Paste personal access token").fill(ACCESS_TOKEN);
      await page.getByRole("button", { name: "Test Connection" }).click();
      await visible(page, "Connected to Gitea");
      return `"Connected to Gitea" (${await shot(page, "2-provider")})`;
    });
    await step("Continue, choose Cloud APIs and a custom OpenAI-compatible model", async () => {
      await page.getByRole("button", { name: /Next: Configure AI Models/ }).click();
      await page.getByRole("button", { name: "Cloud APIs (BYOK)" }).click();
      await page.getByRole("combobox").nth(1).selectOption("custom");
      await page.getByPlaceholder("claude-sonnet-5-5").fill("stub-model");
      await page.getByPlaceholder("http://localhost:11434/v1").fill(`${run.stub}/v1`);
      return `step 2 filled (${await shot(page, "3-models")})`;
    });
    await step("Continue, add acme/shop, choose Go to Dashboard", async () => {
      await page.getByRole("button", { name: /Next: Connect Repositories/ }).click();
      const added = page.getByRole("button", { name: `Remove ${PR.repo} · Gitea` });
      const add = page.getByRole("row", { name: new RegExp(PR.repo) }).getByRole("button", { name: "Add" });
      await added.or(add).first().waitFor();
      if (!(await added.isVisible())) await add.click();
      await added.waitFor();
      const picked = await shot(page, "4-repositories");
      await page.getByRole("button", { name: /Go to Dashboard/ }).click();
      await page.getByRole("link", { name: `#${PR.number} ${PR.title}` }).first().waitFor();
      return `Home lists pull request #${PR.number} (${picked}, ${await shot(page, "5-home")})`;
    });
  });
  await step("Second view: status API and the git server", async () => {
    const status = await call<{ completed: boolean; repos: string[]; llm: { provider: string; model: string } }>(run, "GET", "/api/onboarding/status");
    assert.deepEqual([status.completed, status.repos, status.llm.provider, status.llm.model], [true, [REPO], "custom", "stub-model"]);
    assert(writes(run).some((r) => r.path === `/api/v1/repos/${PR.repo}/hooks`), "no webhook was registered");
    return `completed with ${REPO}; webhook registered on the git server (${keep("status.json", status)})`;
  });
}

async function settings({ run, step, shot, keep }: Journey) {
  await setUp(run);
  const saved = () => call<{ values: { engines: { rows: { id: string; settings: { values: Record<string, string> } }[] } } }>(run, "GET", "/api/settings/model");
  await withPage(run, async (page) => {
    const row = page.getByRole("row", { name: /^Language model/ });
    await step("Open System, then Model provider in the sidebar", async () => {
      await page.goto("/");
      await page.getByRole("button", { name: "System" }).click();
      await page.getByRole("link", { name: "Model provider" }).click();
      await row.waitFor();
      return `table of engines (${await shot(page, "1-engines")})`;
    });
    await step("Edit the language model: base URL and API key, then Save", async () => {
      await row.getByRole("button", { name: "Settings for Language model" }).click();
      await page.getByRole("textbox", { name: "Base URL" }).fill(`${run.stub}/v1/`);
      await page.getByRole("textbox", { name: "API key" }).fill(SECRET);
      const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/settings/model");
      await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
      assert.equal((await posted).status(), 200);
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      return "POST /api/settings/model answered 200, dialog closed";
    });
    await step("Choose Test on the language model row", async () => {
      await row.getByRole("button", { name: "Test" }).click();
      await visible(page, /Connected, model answered in/);
      return `toast "Connected, model answered in ..." (${await shot(page, "2-tested")})`;
    });
    await step("Reload and reopen the dialog", async () => {
      await page.reload({ waitUntil: "networkidle" });
      await row.getByRole("button", { name: "Settings for Language model" }).click();
      assert.equal(await page.getByRole("textbox", { name: "Base URL" }).inputValue(), `${run.stub}/v1/`);
      assert.equal(await page.getByRole("textbox", { name: "API key" }).inputValue(), "");
      return `base URL persisted, key field empty (${await shot(page, "3-reloaded")})`;
    });
    await step("Open Workspace, Audit log", async () => {
      await page.goto("/settings/audit");
      await page.getByRole("row", { name: /model-provider\.update llm engines\.llm.*apiKey=••••/ }).first().waitFor();
      assert(!(await page.content()).includes(SECRET), "the audit page shows the key");
      return `the save is listed with the key masked (${await shot(page, "4-audit")})`;
    });
  });
  await step("Second view: the settings API", async () => {
    const page = await saved();
    assert.equal(page.values.engines.rows.find((r) => r.id === "llm")?.settings.values.baseUrl, `${run.stub}/v1/`);
    assert(!JSON.stringify(page).includes(SECRET), "the API returns the key");
    return `same base URL, key never returned (${keep("model.json", page)})`;
  });
  await step("Save an unknown provider", async () => {
    const res = await api(run, "POST", "/api/settings/model", { llm: { provider: "nope" } });
    assert.deepEqual([res.status, res.body], [500, { error: "Unknown provider nope" }]);
    assert.equal((await saved()).values.engines.rows.find((r) => r.id === "llm")?.settings.values.provider, "custom");
    return "refused with its reason, stored value unchanged";
  });
}

async function reviewDiff({ run, step, keep }: Journey) {
  await call(run, "POST", "/api/settings/model", engines(run));
  const file = join(run.home, "change.diff");
  writeFileSync(file, DIFF);
  type Review = { verdict: string; summary: string; findings: { file: string; line: number; title: string }[]; scores: Record<string, number>; gates: { id: string; pass: boolean }[]; engines: { llm: string; s1: string } };
  const expected = (r: Review) => {
    assert.deepEqual([r.verdict, r.findings[0]?.file, r.findings[0]?.line, r.findings[0]?.title], ["request_changes", PR.file, 3, FINDING.title]);
    assert.deepEqual([r.engines.llm, r.engines.s1], ["custom/stub-model", "custom/stub-s1"]);
    assert.equal(r.gates.find((g) => g.id === "tests")?.pass, false);
    assert.notEqual(r.scores.quality, 55, "scores must come from System One, not from the language model");
  };
  await step("Run `codeotter review --diff change.diff --json`", async () => {
    const out = await cli(run, ["review", "--diff", file, "--json"]);
    assert.equal(out.status, 0, out.stderr);
    const review = JSON.parse(out.stdout) as Review;
    expected(review);
    return `exit 0, ${review.verdict}, quality ${review.scores.quality} from System One, finding "${review.findings[0].title}" (${keep("cli.json", review)})`;
  });
  await step("Pipe the diff into `codeotter review --diff -`", async () => {
    const out = await cli(run, ["review", "--diff", "-"], DIFF);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /Analyzing changes from standard input/);
    assert(out.stdout.includes(FINDING.title));
    return `exit 0, scorecard names the finding (${keep("cli-scorecard.txt", out.stdout)})`;
  });
  await step("Run `codeotter ci --diff change.diff`", async () => {
    const out = await cli(run, ["ci", "--diff", file]);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /Merge Gate Check Failed/);
    return `exit 1, failing gates listed (${keep("ci.txt", out.stdout + out.stderr)})`;
  });
  await step("Call the MCP tool codeotter_review_diff on /mcp", async () => {
    const reply = await call<{ result?: { isError?: boolean; content: { text: string }[] } }>(run, "POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "codeotter_review_diff", arguments: { diff: DIFF, title: PR.title } } });
    assert(!reply.result?.isError && reply.result?.content[0].text.includes(FINDING.title), JSON.stringify(reply));
    return `the same finding (${keep("mcp.json", reply)})`;
  });
  await step("Review with a model endpoint that answers 404", async () => {
    const out = await cli(run, ["review", "--diff", file, "--provider", "custom", "--model", "gone", "--base-url", `${run.stub}/gone`]);
    assert.notEqual(out.status, 0);
    assert.match(out.stderr, /Review failed: LLM 404/);
    assert(!out.stdout.includes("Quality Score"), "a scorecard was printed without a model");
    return `exit ${out.status}, no scorecard: ${out.stderr.trim().split("\n")[0]} (${keep("model-down.txt", out.stdout + out.stderr)})`;
  });
}

async function reviewPr({ run, step, shot, keep }: Journey) {
  await setUp(run);
  await call(run, "POST", "/api/settings/model", engines(run));
  const url = `${run.stub}/${PR.repo}/pulls/${PR.number}`;
  await withPage(run, async (page) => {
    await step("Open Home", async () => {
      await page.goto("/");
      await page.getByRole("link", { name: `#${PR.number} ${PR.title}` }).first().waitFor();
      return `#${PR.number} waits for review (${await shot(page, "1-waiting")})`;
    });
    await step("Choose the pull request", async () => {
      await page.getByRole("link", { name: `#${PR.number} ${PR.title}` }).first().click();
      await page.waitForURL(/\/review\?pr=/);
      await visible(page, SUMMARY);
      await page.getByRole("button", { name: "Re-run AI review" }).and(page.locator(":enabled")).waitFor();
      await visible(page, FINDING.title);
      return `summary and finding "${FINDING.title}" (${await shot(page, "2-review")})`;
    });
    await step("Return to Home", async () => {
      await page.getByRole("button", { name: "Home", exact: true }).click();
      const recent = page.getByRole("row", { name: new RegExp(`#${PR.number} ${PR.title}.*Changes requested`, "i") });
      await recent.first().waitFor();
      return `the review is listed as ${(await recent.first().innerText()).replace(/\s+/g, " ")} (${await shot(page, "3-reviewed")})`;
    });
  });
  await step("Second view: stored review", async () => {
    const { reviewed } = await call<{ reviewed: { pr: { url: string }; review: { verdict: string; scores: Record<string, number> }; blast: { source: string } }[] }>(run, "GET", "/api/reviews?org=gitea~acme");
    const stored = reviewed.filter((r) => r.pr.url === url);
    assert.deepEqual([stored.length, stored[0]?.review.verdict, stored[0]?.blast.source], [1, "request_changes", "s1"]);
    return `one stored review, scores from System One (${keep("stored.json", stored[0])})`;
  });
  await step("Side effects: what reached the git server", async () => {
    const posted = writes(run).filter((r) => /\/(comments|reviews)$/.test(r.path));
    const markers = posted.map((r) => /<!-- codeotter:(\w+)/.exec(r.body || "")?.[1]);
    assert(markers.includes("scores") && markers.includes("review"), `posted: ${markers.join(", ")}`);
    assert(posted.some((r) => r.path.endsWith("/reviews") && r.body?.includes(FINDING.title)), "no inline comment");
    return `scores comment, review comment and inline finding posted (${keep("posted.json", posted)})`;
  });
  await step("Another organization", async () => {
    const other = await call<{ reviewed: unknown[]; open: unknown[] }>(run, "GET", "/api/reviews?org=gitea~other");
    assert.deepEqual([other.reviewed.length, other.open.length], [0, 0]);
    return "sees neither the review nor the pull request";
  });
}

async function reviewLanguage({ run, step, shot, keep }: Journey) {
  await setUp(run);
  await call(run, "POST", "/api/settings/model", engines(run));
  const url = `${run.stub}/${PR.repo}/pulls/${PR.number}`;
  const reviewUrl = `/review?pr=${encodeURIComponent(url)}`;
  const comments = () => writes(run).filter((r) => /\/(comments|reviews)(\/\d+)?$/.test(r.path));
  const sent = (r: { body?: string }) => JSON.parse(r.body || "{}") as Record<string, unknown>;
  const statuses = (context: string) => writes(run).filter((r) => r.path.includes("/statuses/")).map(sent).filter((b) => b.context === context).map((b) => `${String(b.state)} ${String(b.description)}`);
  const rerun = (page: Page) => page.getByRole("button", { name: "Re-run AI review" });
  const credits = (on: boolean) => fetch(`${run.stub}/stub/out-of-credits`, { method: "POST", body: JSON.stringify({ on: !on }) });
  await fetch(`${run.stub}/stub/pr-body`, { method: "POST", body: JSON.stringify({ body: "यह बदलाव ऑर्डर के कुल योग पर छूट लगाता है।" }) });
  await withPage(run, async (page) => {
    await step("Choose Hindi for a repository before a Sarvam key is saved", async () => {
      const res = await api(run, "POST", `/api/settings/repo?org=gitea~acme&repo=${REPO}`, { repo: { language: "hi-IN" } });
      assert.equal(res.status, 500);
      assert.match(JSON.stringify(res.body), /need a Sarvam API key/);
      return `refused: ${JSON.stringify(res.body)}`;
    });
    await step("System, Model provider: save the Sarvam key on Translation, choose Test", async () => {
      await page.goto("/settings/model");
      const row = page.getByRole("row", { name: /^Translation/ });
      await row.getByRole("button", { name: "Settings for Translation" }).click();
      await page.getByRole("textbox", { name: "API key" }).fill(SARVAM_KEY);
      await page.getByRole("textbox", { name: "Base URL" }).fill(`${run.stub}/sarvam`);
      const dialog = await shot(page, "1-key");
      await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await row.getByRole("button", { name: "Test" }).click();
      await visible(page, /Connected, translated one sentence/);
      return `row connected, one sentence translated (${dialog}, ${await shot(page, "2-tested")})`;
    });
    await step("Repository settings: choose Hindi as Review language, Save, reload", async () => {
      await page.goto(`/repo/${REPO}/settings`);
      const picklist = page.getByLabel("Review language");
      await picklist.selectOption("hi-IN");
      const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/settings/repo");
      await page.getByRole("button", { name: "Save", exact: true }).first().click();
      assert.equal((await posted).status(), 200);
      await page.reload();
      await picklist.waitFor();
      assert.equal(await picklist.inputValue(), "hi-IN");
      return `Hindi kept after a reload (${await shot(page, "3-language")})`;
    });
    await step("Review the pull request", async () => {
      await call(run, "POST", `/api/settings/repo?org=gitea~acme&repo=${REPO}`, { repo: { checks: [{ name: "Changelog", instructions: "Does the change come with a CHANGELOG entry?", mode: "block" }] } });
      await page.goto(reviewUrl);
      await visible(page, inHindi(SUMMARY));
      await rerun(page).and(page.locator(":enabled")).waitFor();
      await visible(page, inHindi(FINDING.title));
      await visible(page, inHindi(FINDING.detail));
      assert.equal(await page.getByText(FINDING.title, { exact: true }).count(), 0, "the English title is on the page");
      await visible(page, FINDING.suggestion.trim());
      return `summary and finding in Hindi, suggested code unchanged (${await shot(page, "4-review")})`;
    });
    await step("Second view: stored review and what reached the git server", async () => {
      const { reviewed } = await call<{ reviewed: { review: { summary: string; translation: { language: string; summary: string }; findings: { title: string; translation: { title: string } }[] } }[] }>(run, "GET", "/api/reviews?org=gitea~acme");
      const { review } = reviewed[0];
      assert(review.summary.startsWith(SUMMARY) && review.translation.summary.startsWith(inHindi(SUMMARY)));
      assert.deepEqual([review.findings[0].title, review.findings[0].translation.title], [FINDING.title, inHindi(FINDING.title)]);
      const posted = comments().map((r) => r.body || "");
      assert(posted.some((b) => b.includes("codeotter:review") && b.includes(inHindi(SUMMARY))), "no translated review comment");
      const inline = posted.find((b) => b.includes("codeotter:suggestion")) || "";
      assert(inline.includes(inHindi(FINDING.title)) && inline.includes(FINDING.suggestion.trim()), "no translated inline comment");
      const summary = posted.find((b) => b.includes("codeotter:review")) || "";
      for (const label of ["PR Review Summary", "Actionable Findings", "Summary", "Verdict", "Changes requested", "View full review details on CodeOtter"]) assert(summary.includes(inHindi(label)), `${label} is posted in English`);
      assert.match(inline, /CodeOtter \[\[hi-IN\] [A-Z]+\]/, "the inline header is in English");
      const wrapper = String(sent(comments().find((r) => r.path.endsWith("/reviews"))!).body);
      assert.match(wrapper, /^<!-- codeotter:inline -->\n🦦 \*\*CodeOtter \[hi-IN\] Inline Suggestion\*\* \(1 \[hi-IN\] committable fix\)$/, "the Gitea review wrapper is in English");
      const graph = /```mermaid\n([\s\S]*?)\n```/.exec(comments().map(sent).map((b) => String(b.body)).find((b) => b.includes("codeotter:review")) || "")?.[1] || "";
      for (const label of ["Blast radius", "files", "Test files", "No test coverage in diff"]) assert(graph.includes(`hi-IN ${label}`), `${label} is drawn in English`);
      assert.deepEqual(statuses("codeotter/checks"), ["pending Running checks: 1", "success 1/1 [hi-IN] passed"]);
      return `English and Hindi stored side by side; review and inline comments, the Gitea review wrapper, the graph labels and the final commit status posted in Hindi; the first pending status is English, no Hindi labels existed yet (${keep("stored.json", review)}, ${keep("posted.json", posted)}, ${keep("graph.mmd", graph)})`;
    });
    await step("Triage, then review again: what posts before the translation uses the last Hindi review's labels", async () => {
      const before = statuses("codeotter/checks").length;
      await call(run, "POST", `/api/triage?org=gitea~acme&pr=${encodeURIComponent(url)}`);
      const triage = comments().map(sent).map((b) => String(b.body)).find((b) => b.includes("codeotter:triage")) || "";
      assert(triage.includes("### 🦦 CodeOtter — [hi-IN] Triage") && triage.includes("[hi-IN] Correctness risk") && triage.includes("System One `custom/stub-s1`"), "the triage comment is in English");
      assert.match(statuses("codeotter/triage").join("\n"), /^pending \[hi-IN\] System One triage running \(custom\)\n(success|failure) \[hi-IN\] Risk \d+\/100: \[hi-IN\] (Needs attention|OK to continue) \(\d+s\)$/);
      await call(run, "GET", `/api/score?org=gitea~acme&pr=${encodeURIComponent(url)}&force=1`);
      for (let i = 0; i < 120 && (await call<{ pending?: unknown }>(run, "GET", `/api/score?org=gitea~acme&pr=${encodeURIComponent(url)}`)).pending; i++) await new Promise((r) => setTimeout(r, 500));
      assert.deepEqual(statuses("codeotter/checks").slice(before), ["pending [hi-IN] Running checks: 1", "success 1/1 [hi-IN] passed"]);
      return `triage comment and both triage statuses in Hindi; the second review's pending status is in Hindi too (${keep("triage.md", triage)}, ${keep("statuses.json", { checks: statuses("codeotter/checks"), triage: statuses("codeotter/triage") })})`;
    });
    await step("Choose Tamil, then re-run the AI review while Sarvam refuses requests", async () => {
      await call(run, "POST", `/api/settings/repo?org=gitea~acme&repo=${REPO}`, { repo: { language: "ta-IN" } });
      await credits(false);
      const before = comments().length;
      await rerun(page).click();
      await visible(page, "Sarvam Translate 402: No credits available.");
      assert.equal(comments().length, before, "something was posted");
      return `the review failed with Sarvam's message and nothing was posted (${await shot(page, "5-refused")})`;
    });
    await step("Repository settings: choose Auto as Review language, re-run the review of a pull request described in Hindi", async () => {
      await credits(true);
      await page.goto(`/repo/${REPO}/settings`);
      const picklist = page.getByLabel("Review language");
      await picklist.selectOption("auto");
      const saved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/settings/repo");
      await page.getByRole("button", { name: "Save", exact: true }).first().click();
      assert.equal((await saved).status(), 200);
      const settings = await shot(page, "6-auto");
      await page.goto(reviewUrl);
      await rerun(page).and(page.locator(":enabled")).waitFor();
      await rerun(page).click();
      await visible(page, "Auto review language: hi-IN, Sarvam identified hi-IN, Deva");
      await visible(page, inHindi(SUMMARY));
      const lid = requests(run).filter((r) => r.path === "/sarvam/text-lid");
      assert.equal(lid.length, 1);
      const { reviewed } = await call<{ reviewed: { review: { detection: unknown; translation: { language: string } } }[] }>(run, "GET", "/api/reviews?org=gitea~acme");
      assert.equal(reviewed[0].review.translation.language, "hi-IN");
      return `Sarvam identified Hindi in the description and the review is in Hindi (${settings}, ${await shot(page, "7-auto-hindi")}, ${keep("detection.json", reviewed[0].review.detection)})`;
    });
    await step("Auto: re-run while Sarvam refuses language identification", async () => {
      await credits(false);
      const before = comments().length;
      await rerun(page).and(page.locator(":enabled")).waitFor();
      await rerun(page).click();
      await visible(page, "Auto review language: en-IN, language identification failed: Sarvam Language Identification 402: No credits available.");
      await rerun(page).and(page.locator(":enabled")).waitFor();
      await visible(page, SUMMARY);
      assert.equal(await page.getByText(inHindi(SUMMARY)).count(), 0, "the summary is still in Hindi");
      await credits(true);
      return `the review is in English with the reason on the page, and was posted (${comments().length - before} comments) (${await shot(page, "8-auto-failed")})`;
    });
  });
}

async function signIn({ run, step, shot, keep }: Journey) {
  assert(run.pb, "Sign-in needs PocketBase: launch with --pocketbase");
  assert.equal((await api(run, "GET", "/api/settings/accounts", undefined, "")).status, 200, "An account already exists: launch a fresh run");
  await setUp(run);
  await step("Before any account: call an owner page anonymously", async () => "GET /api/settings/accounts answered 200, the anonymous visitor is owner");
  await withPage(run, async (page) => {
    await step("Turn on Gitea under System, Auth providers", async () => {
      await page.goto("/settings/oauth", { waitUntil: "networkidle" });
      await page.getByRole("switch", { name: "Gitea" }).click();
      await page.getByRole("textbox", { name: "Client ID" }).fill("verify-client");
      await page.getByRole("textbox", { name: "Client secret" }).fill("verify-client-secret");
      await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.getByRole("row", { name: /Gitea.* Connected/ }).waitFor();
      return `Gitea shows Connected (${await shot(page, "1-provider")})`;
    });
    await step("Open the sign-in page, choose Continue with Gitea", async () => {
      await page.goto("/login");
      const button = page.getByRole("button", { name: "Continue with Gitea" });
      await button.waitFor();
      const before = await shot(page, "2-login");
      const returned = page.waitForResponse((r) => new URL(r.url()).pathname === "/auth/callback");
      await button.click();
      assert.equal(decodeURIComponent((await returned).headers().location), "/");
      await page.waitForURL(`${run.url}/`);
      await visible(page, "olive");
      return `back on Home as olive (${before}, ${await shot(page, "3-signed-in")})`;
    });
  });
  await step("Second view: who am I", async () => {
    const me = await call<{ user: { name: string; role: string } }>(run, "GET", "/api/me");
    assert.deepEqual([me.user.name, me.user.role], ["olive", "owner"]);
    return `the first account is owner (${keep("me.json", me)})`;
  });
  await step("Call the same page anonymously again", async () => {
    const res = await api(run, "GET", "/api/settings/accounts", undefined, "");
    assert.deepEqual([res.status, res.body], [403, { error: "Sign in to continue", login: true }]);
    return "403 Sign in to continue";
  });
  await step("Sign in as a second, uninvited account", async () => {
    await fetch(`${run.stub}/stub/sign-in-as`, { method: "POST", body: JSON.stringify({ login: "mallory" }) });
    const file = await withPage(run, async (page) => {
      await page.goto("/login");
      await page.getByRole("button", { name: "Continue with Gitea" }).click();
      await visible(page, "Not invited: ask an owner for an invite");
      return shot(page, "4-refused");
    }, { anonymous: true });
    const accounts = JSON.stringify(await call(run, "GET", "/api/settings/accounts"));
    assert(accounts.includes("olive") && !accounts.includes("mallory"), "the refused account was kept");
    return `refused with "Not invited", no account left behind (${file})`;
  });
}

export const JOURNEYS: Record<string, (j: Journey) => Promise<void>> = { onboarding, settings, "review-diff": reviewDiff, "review-pr": reviewPr, "review-language": reviewLanguage, "sign-in": signIn };

/** Drives one mapped feature, records every step and returns whether all of them held. */
export async function drive(run: Run, feature: string): Promise<boolean> {
  const dir = join(run.evidence, feature);
  mkdirSync(dir, { recursive: true });
  const steps: Step[] = [];
  const note = (step: Step) => {
    steps.push(step);
    console.log(`${step.ok ? "ok  " : "FAIL"} ${feature}: ${step.action} -> ${step.observed}`);
  };
  let failed = false;
  try {
    await JOURNEYS[feature]({
      run,
      step: async (action, test) => {
        try { note({ action, ok: true, observed: await test() }); } catch (e) { failed = true; note({ action, ok: false, observed: brief(e) }); throw e; }
      },
      shot: async (page, name) => (await capture(page, dir, name))[0],
      keep: (file, value) => { writeFileSync(join(dir, file), typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; },
    });
  } catch (e) {
    if (!failed) note({ action: "Preconditions", ok: false, observed: brief(e) });
    failed = true;
  }
  writeFileSync(join(dir, "steps.md"), `## ${feature}: ${failed ? "FAILED" : "passed"}\n\n${steps.map((s, i) => `${i + 1}. ${s.ok ? "ok" : "**FAIL**"}: ${s.action}. ${s.observed}`).join("\n")}\n`);
  return !failed;
}
