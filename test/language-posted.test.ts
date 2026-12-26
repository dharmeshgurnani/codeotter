// Translated reviews: the texts posted outside the review comments, on Gitea through a stubbed server.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "codeotter-language-posted-"));
Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), CODEOTTER_UPDATE_CHECK: "0", GITEA_URL: "https://gitea.example", GITEA_TOKEN: "gt" });
for (const name of ["PB_URL", "PR_SCORER_DATA", "SARVAM_API_KEY"]) delete process.env[name];

type Json = Record<string, unknown>;
interface Call { method: string; path: string; page: string; body: Json | null }
const calls: Call[] = [];
let routes: (c: Call) => unknown = () => undefined;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  assert.equal(url.origin, "https://gitea.example", `unexpected fetch ${url}`);
  const c: Call = { method: init.method || "GET", path: url.pathname.replace("/api/v1/repos/acme/lib", ""), page: url.searchParams.get("page") || "1", body: init.body ? JSON.parse(String(init.body)) as Json : null };
  calls.push(c);
  const out = routes(c);
  return out === undefined ? Response.json({ message: "Not Found" }, { status: 404 }) : Response.json(out);
};
test.beforeEach(() => { calls.length = 0; routes = () => undefined; });
test.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

const { POSTED, sayer } = await import("../core/language.ts");
const { postInlineSuggestionsOnPr, resolveFixedComments, formatTriageComment } = await import("../core/review.ts");
const { buildBlastMermaid } = await import("../core/comments.ts");
const { checksStarted, checksStatus } = await import("../core/merge-checks.ts");
const { INLINE_MARK, ownReview } = await import("../core/forges.forge.ts");
type Finding = import("../core/engines.ts").Finding;
type Gate = import("../core/engines.ts").Gate;
type ReviewTranslation = import("../core/language.ts").ReviewTranslation;

const REPO = "gitea~acme/lib";
const SHA = "abcdef1234567890abcdef1234567890abcdef12";
const pr = { number: 4, url: "https://gitea.example/acme/lib/pulls/4", headRefOid: SHA, headSha: SHA };
const labels = Object.fromEntries(POSTED.map((text) => [text, `«${text}»`]));
const translation: ReviewTranslation = { language: "hi-IN", summary: "«s»", labels };
const finding: Finding = {
  file: "src/cart.ts", line: 3, severity: "high", title: "Discount divides by 10", detail: "Divide by `100`.",
  suggestion: "  return price / 100;", translation: { title: "[hi] Discount divides by 10", detail: "[hi] Divide by `100`." },
};
const me = { id: 1, login: "otter" };

test("the inline comment body and its Gitea review wrapper are translated", async (ctx) => {
  routes = (c) => (c.path === "/api/v1/user" ? me : c.method === "GET" ? [] : c.path === "/pulls/4/reviews" ? {} : undefined);
  const res = await postInlineSuggestionsOnPr({ pr, review: { findings: [finding], translation } }, REPO, { agentPrompts: false });
  assert.equal(res.mode, "inline_review");
  const sent = calls.find((c) => c.method === "POST" && c.path === "/pulls/4/reviews")!.body!;
  assert.equal(sent.body, `${INLINE_MARK}\n🦦 **CodeOtter «Inline Suggestion»** (1 «committable fix»)`);
  assert.ok(ownReview(sent.body), "the translated wrapper is still recognised as CodeOtter's own review");
  assert.equal(sent.commit_id, SHA);
  const [comment] = sent.comments as { path: string; new_position: number; body: string }[];
  assert.deepEqual([comment.path, comment.new_position], ["src/cart.ts", 3]);
  assert.match(comment.body, /^<!-- codeotter:suggestion:src\/cart\.ts:3 -->\n🦦 \*\*CodeOtter \[«HIGH»\]\*\* — \*\*\[hi\] Discount divides by 10\*\* \(`src\/cart\.ts:L3`\)\n\n\[hi\] Divide by `100`\.\n\n```suggestion\n {2}return price \/ 100;\n```$/);
  ctx.diagnostic("severity, title and detail translated; marker, path, line and suggested code as written");

  calls.length = 0;
  await postInlineSuggestionsOnPr({ pr, review: { findings: [finding, { ...finding, line: 5, title: "Second", translation: undefined }] } }, REPO, { agentPrompts: false });
  const english = calls.find((c) => c.method === "POST" && c.path === "/pulls/4/reviews")!.body!;
  assert.equal(english.body, `${INLINE_MARK}\n🦦 **CodeOtter Inline Suggestions** (2 committable fixes)`);
  assert.ok(ownReview(english.body));
  ctx.diagnostic("without a translation the wrapper is English");
});

test("the Resolved in reply is translated; the short SHA and links stay", async (ctx) => {
  const posted = `<!-- codeotter:suggestion:src/cart.ts:3 -->\n🦦 **CodeOtter [«HIGH»]** — **[hi] Discount divides by 10** (\`src/cart.ts:L3\`)`;
  routes = (c) => {
    if (c.path === "/api/v1/user") return me;
    if (c.method === "GET" && c.page !== "1") return [];
    if (c.method === "GET" && c.path === "/pulls/4/reviews") return [{ id: 9, user: me }];
    if (c.method === "GET" && c.path === "/pulls/4/reviews/9/comments") return [{ id: 31, user: me, path: "src/cart.ts", body: posted, html_url: "https://gitea.example/acme/lib/pulls/4/files#issuecomment-31" }];
    if (c.method === "GET") return [];
    return c.path === "/issues/4/comments" ? {} : undefined;
  };
  const n = await resolveFixedComments(pr, REPO, [finding], SHA, sayer({ translation }));
  assert.equal(n, 1);
  const reply = calls.find((c) => c.method === "POST" && c.path === "/issues/4/comments")!.body!.body as string;
  assert.equal(reply.split("\n")[0], "✅ «Resolved in» `abcdef1`");
  assert.ok(reply.includes("[`src/cart.ts`](https://gitea.example/acme/lib/pulls/4/files#issuecomment-31)"));
  ctx.diagnostic("the reply heading is translated, the commit and the link to the comment are not");

  calls.length = 0;
  await resolveFixedComments(pr, REPO, [finding], SHA);
  assert.equal(String(calls.find((c) => c.method === "POST")!.body!.body).split("\n")[0], "✅ Resolved in `abcdef1`");
  ctx.diagnostic("English without a translation");
});

test("commit status lines and the Review running status are translated; gate names stay", async (ctx) => {
  const t = sayer({ translation });
  const g = (id: string, label: string, pass: boolean, mode?: Gate["mode"]): Gate => ({ id, label, yes: pass ? 0.9 : 0.1, pass, ...(mode ? { mode } : {}) });
  const gates = [g("a", "Changelog entry", false, "block"), g("b", "Docs", false, "warn"), g("c", "API compat", false, "warn")];
  const over = [{ check: "c", label: "API compat", by: "rev", reason: "ok", at: "", sha: SHA }];
  assert.deepEqual(checksStatus(gates, over, t), { state: "failure", description: "«Failed»: Changelog entry; «warning»: Docs; «overridden»: API compat" });
  assert.deepEqual(checksStatus(gates.slice(1), [], t), { state: "success", description: "0/2 «passed»; «warning»: Docs, API compat" });
  assert.deepEqual(checksStatus([g("a", "Changelog entry", true, "block")], [], t), { state: "success", description: "1/1 «passed»" });
  assert.deepEqual(checksStatus([g("a", "Changelog entry", true, "block"), g("b", "Docs", true, "warn")]), { state: "success", description: "2/2 passed" });
  ctx.diagnostic("the status words are translated, the counts and the gate labels are not");

  routes = (c) => (c.method === "POST" && c.path === `/statuses/${SHA}` ? {} : undefined);
  await checksStarted(REPO, SHA, pr.url, 2, t);
  const pending = calls.find((c) => c.path === `/statuses/${SHA}`)!.body!;
  assert.deepEqual([pending.state, pending.context, pending.description], ["pending", "codeotter/checks", "«Running checks»: 2"]);
  ctx.diagnostic("the pending status a review posts before its translation exists uses the labels it is given");
});

test("the triage comment is translated; model, commit and link stay", () => {
  const entry = { url: pr.url, repo: REPO, number: 4, title: "t", headSha: SHA, at: "", risk: 80, blast: 30, verdict: "attention" as const, stopAt: 75, model: "sarvam/laya", seconds: 4 };
  const body = formatTriageComment(entry, sayer({ translation }));
  assert.ok(body.startsWith("<!-- codeotter:triage -->\n### 🦦 CodeOtter — «Triage»"));
  assert.ok(body.includes("**⚠️ «Needs attention»** · «Correctness risk» **80/100** («High risk of regressions») · «Blast radius» 30/100 · «Stops at risk» 75"));
  assert.ok(body.includes("System One `sarvam/laya` · 4s · «Commit» `abcdef1` · [«Full review»](") && body.includes(encodeURIComponent(pr.url)));
  const english = formatTriageComment({ ...entry, verdict: "ok", risk: 10 });
  assert.ok(english.includes("**✅ OK to continue** · Correctness risk **10/100** (No realistic way to break anything)") && !english.includes("«"));
});

test("the blast radius graph shows translated labels, keeps ASCII node ids and stays valid Mermaid", () => {
  const hostile = { ...labels, Hotspot: 'हॉट"स्पॉट]', "Test files": "टेस्ट [फ़ाइलें]", calls: "कॉल|करता<है>", files: "फ़ाइलें`" };
  const files = [...["src/auth/login.ts", "src/auth/session.ts", "test/login.test.ts"], ...Array.from({ length: 8 }, (_, i) => `lib/x${i}.ts`)].map((path) => ({ path, additions: 2, deletions: 1 }));
  const graph = buildBlastMermaid({
    pr: { ...pr, title: "t", author: { login: "dev" }, baseRefName: "main", headRefName: "fix", changedFiles: files.length, additions: 22, deletions: 11, files } as never,
    blast: { score: 42, hotspots: ["auth"], testFiles: 1 },
    review: { translation: { language: "hi-IN", summary: "", labels: hostile } },
    outsideDiffImpact: { symbols: ["login"], callers: [{ symbol: "login", file: "web/app.ts", line: 9, snippet: "login()" }], outsideCallers: 1, uniqueFiles: 1, formatted: "", related: [{ repo: "acme/web", status: "ok", callers: 2, files: 1 }] },
  });
  const lines = graph.split("\n").slice(1).map((l) => l.trim());
  for (const line of lines) {
    if (line.startsWith("classDef ")) continue;
    const node = /^[A-Z][A-Z0-9]*\["[^"[\]`|]*"\]:::[a-z]+$/.exec(line);
    const edge = /^[A-Z][A-Z0-9]* (?:-->|-\.->)(?:\|"[^"|]*"\|)? [A-Z][A-Z0-9]*$/.exec(line);
    assert.ok(node || edge, `not a plain node or edge: ${line}`);
  }
  assert.ok(graph.includes('PR["PR #4: fix -> main<br/>फ़ाइलें: 11 (+22 / -11) · «Blast radius» 42/100"]:::pr'));
  assert.ok(graph.includes('["⚠️ हॉटस्पॉट: auth<br/>«Blast radius impact»"]:::hotspot'));
  assert.ok(graph.includes('TVERIFY["🧪 टेस्ट फ़ाइलें: 1<br/>«Verifying cohort changes»"]:::test'));
  assert.ok(graph.includes('OC0["🌐 «Outside»: app.ts:9<br/>कॉलकरताहै login()"]:::outside') && graph.includes('-.->|"कॉलकरताहै login"| OC0'));
  assert.ok(graph.includes('FMORE["«more modified files»: +3<br/>«Cohorts»: 3"]:::file'));
  assert.ok(graph.includes('RR0["🔗 «Related Repositories»<br/>«usages of changed symbols»: 2 · «related repositories»: 1"]:::related') && graph.includes('PR -.->|"«used by»"| RR0'));
  const plain = buildBlastMermaid({ pr: { ...pr, changedFiles: 1, additions: 1, deletions: 0, files: [{ path: "a.ts", additions: 1, deletions: 0 }] } as never, blast: { score: 5 } });
  assert.ok(plain.includes("files: 1 (+1 / -0) · Blast radius 5/100") && plain.includes('TNONE["⚠️ Test files: 0<br/>No test coverage in diff"]:::hotspot'));
});
