// The review agent.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openAiStream } from "./helpers/llm-stream.ts";

type Body = { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] };
const home = mkdtempSync(join(tmpdir(), "codeotter-agent-"));
Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", PB_URL: "" });
const { judge } = await import("../core/engines.ts");
const { agentLog, entryFor, updateFor } = await import("../core/agent.pi.ts");
const { REVIEW_DEFAULTS } = await import("../core/context.ts");
const { metered, newUsage } = await import("../core/models.ts");
const { openCommit } = await import("../core/repo-files.ts");
const { forViewer } = await import("../core/related.ts");
const { textToolCalls } = await import("../core/pi-models.pi.ts");
type PullRequest = import("../core/context.ts").PullRequest;
type AgentEntry = import("../core/agent.pi.ts").AgentEntry;
type AgentUpdate = import("../core/agent.pi.ts").AgentUpdate;
type AgentAccess = import("../core/engines.ts").AgentAccess;
type LlmConfig = import("../core/models.ts").LlmConfig;

const pr = { number: 7, title: "Change add", body: "why", author: { login: "dev" }, baseRefName: "main", headRefName: "f", changedFiles: 1, additions: 1, deletions: 1, files: [{ path: "src/math.ts", additions: 1, deletions: 1 }] } as unknown as PullRequest;
const diff = "diff --git a/src/math.ts b/src/math.ts\n--- a/src/math.ts\n+++ b/src/math.ts\n@@ -1 +1 @@\n-export const add = (a, b) => a + b;\n+export const add = (a, b) => a - b;\n";
const llm: LlmConfig = { provider: "custom", api: "openai", baseUrl: "https://llm.test/v1", model: "m", apiKey: "k", source: "settings" };
const good = { summary: "Subtracts instead of adding.", verdict: "request_changes", findings: [{ severity: "high", file: "src/math.ts", line: 1, title: "Wrong operator", detail: "add() subtracts" }], walkthrough: [{ file: "src/math.ts", change: "Operator" }] };
const rules = { ...REVIEW_DEFAULTS, reflectMin: 0 };

let bodies: Body[] = [];
const realFetch = globalThis.fetch;
const serve = (...replies: ((body: Body) => Response)[]) => {
  bodies = [];
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).startsWith("https://llm.test/v1/"), `unexpected request ${String(url)}`);
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    return replies[Math.min(bodies.length, replies.length) - 1](body);
  };
};
const run = (access: AgentAccess = {}, c: LlmConfig = llm) => judge(pr, diff, c, rules, null, false, null, [], [], null, null, [], [], [], null, access);
const tools = (entries: AgentEntry[]) => entries.flatMap((e) => (e.type === "tool" ? [`${e.name}:${e.status}`] : []));

const repo = join(home, "repo");
mkdirSync(join(repo, "src"), { recursive: true });
mkdirSync(join(repo, "secret"));
const git = (...args: string[]) => execFileSync("git", ["-c", "core.autocrlf=false", "-c", "user.email=t@example.test", "-c", "user.name=T", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
writeFileSync(join(repo, "src", "math.ts"), "export const add = (a, b) => a - b;\n");
writeFileSync(join(repo, "src", "use.ts"), "import { add } from './math.ts';\nexport const two = add(1, 1);\n");
writeFileSync(join(repo, "secret", "key.txt"), "add the hidden value\n");
git("init", "-q", "-b", "main");
git("add", ".");
const link = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: repo, input: "../../outside.txt", encoding: "utf8" }).trim();
git("update-index", "--add", "--cacheinfo", `120000,${link},src/link.ts`);
git("commit", "-q", "-m", "one");
const sha = git("rev-parse", "HEAD");
const open = () => openCommit(repo, sha, { pathInclude: [], pathExclude: ["secret/**"] });

test.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true, maxRetries: 3 }); });

test("repository files: read, grep and list see the commit's regular files the path filters keep", async () => {
  const files = await open();
  writeFileSync(join(repo, "src", "math.ts"), "changed after the commit\n");
  assert.equal(await files.read("src/math.ts"), "1\texport const add = (a, b) => a - b;");
  assert.equal(await files.read("./src/use.ts", 2, 2), "2\texport const two = add(1, 1);");
  assert.match(await files.grep("add\\("), /^src\/use\.ts:2: /);
  assert.equal(await files.grep("hidden"), "No matches", "an excluded path never reaches a model");
  for (const path of ["secret/key.txt", "src/link.ts", "../repo/src/math.ts", "/etc/passwd", ".git/config", "src"]) await assert.rejects(files.read(path), /No file/, path);
  assert.equal(files.list(), "src/");
  assert.equal(files.list("src"), "math.ts\nuse.ts");
  assert.throws(() => files.list("secret"), /No directory/);
  await assert.rejects(files.grep("-O./evil("), /./, "a pattern is never an option");
  await assert.rejects(openCommit(repo, "main", { pathInclude: [], pathExclude: [] }), /Not a commit SHA/);
});

test("a review: the model reads a file, then submits; the log holds every step", async () => {
  const files = await open();
  const log = agentLog();
  const updates: AgentUpdate[] = [];
  log.follow((u) => updates.push(u));
  serve(() => openAiStream(["Let me ", "look."], [{ name: "read", arguments: { path: "src/use.ts" } }]), () => openAiStream([], [{ name: "submit_review", arguments: good }]));
  const usage = newUsage();
  const j = await metered(usage, () => run({ files, log }));
  assert.equal(j.verdict, "request_changes");
  assert.equal(j.findings[0].title, "Wrong operator");
  assert.equal(usage.calls, 2);
  assert.deepEqual(bodies[0].tools?.map((t) => t.function.name), ["read", "grep", "list", "submit_review"]);
  assert.match(JSON.stringify(bodies[1].messages.at(-1)), /export const two/);
  assert.deepEqual(log.entries.map((e) => e.type), ["start", "text", "tool", "tool", "end"]);
  assert.deepEqual(tools(log.entries), ["read:ok", "submit_review:ok"]);
  const replay: AgentEntry[] = [];
  for (const u of updates) {
    if ("entry" in u) { replay[u.i] = u.entry; continue; }
    const e = replay[u.i];
    if (e.type === "text" || e.type === "thinking") replay[u.i] = { ...e, text: e.text + u.delta };
    else if (e.type === "tool") replay[u.i] = { ...e, input: e.input + u.delta };
  }
  assert.deepEqual(replay, log.entries);
  assert.ok(updates.some((u) => "delta" in u && u.delta === "look."), "text arrives as it is written");
});

test("Gemini's thought signature on a tool call goes back with that call on the next step", async () => {
  const files = await open();
  const signed = { google: { thought_signature: "sig-A" } };
  const gemini = new Response([
    { choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: "function-call-1", type: "function", extra_content: signed, function: { name: "read", arguments: JSON.stringify({ path: "src/use.ts" }) } }] }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
  ].map((d) => `data: ${JSON.stringify(d)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  serve(() => gemini, (b) => {
    const replayed = JSON.stringify(b.messages.find((m) => m.role === "assistant"));
    return replayed.includes('"extra_content":{"google":{"thought_signature":"sig-A"}}')
      ? openAiStream([], [{ name: "submit_review", arguments: good }])
      : Response.json({ error: { message: "Function call is missing a thought_signature in functionCall parts." } }, { status: 400 });
  });
  assert.equal((await run({ files })).verdict, "request_changes");
  assert.equal(bodies.length, 2);
});

test("calls written as text: bare JSON, a fenced block, Qwen's <tool_call>, lists as JSON strings", async () => {
  const names = { names: ["read", "submit_review"], final: "submit_review", finalKeys: ["summary", "findings"] };
  assert.deepEqual(textToolCalls('<tool_call>\n{"name":"read","arguments":{"path":"a"}}\n</tool_call>', names), [{ name: "read", arguments: { path: "a" } }]);
  assert.deepEqual(textToolCalls('<think>{"summary":"draft"}</think> no', names), []);
  for (const text of [JSON.stringify(good), `Here it is:\n\`\`\`json\n${JSON.stringify(good, null, 1)}\n\`\`\``, `<tool_call>${JSON.stringify({ name: "submit_review", arguments: { ...good, findings: JSON.stringify(good.findings) } })}</tool_call>`]) {
    serve(() => openAiStream([text.slice(0, 9), text.slice(9)]));
    const log = agentLog();
    assert.equal((await run({ log })).findings.length, 1);
    assert.deepEqual(tools(log.entries), ["submit_review:ok"]);
  }
});

test("findings past Max findings are dropped, in the order the model gave", async () => {
  const many = Array.from({ length: 15 }, (_, i) => ({ ...good.findings[0], title: `Finding ${i}` }));
  serve(() => openAiStream([], [{ name: "submit_review", arguments: { ...good, findings: many } }]));
  const j = await judge(pr, diff, llm, { ...rules, maxFindings: 4 }, null, false, null, [], [], null, null, [], [], [], null, {});
  assert.deepEqual(j.findings.map((f) => f.title), ["Finding 0", "Finding 1", "Finding 2", "Finding 3"]);
});

test("a server that refuses tools is asked again without them", async () => {
  serve((b) => (b.tools ? Response.json({ error: { message: "m does not support tools" } }, { status: 400 }) : openAiStream([JSON.stringify(good)])));
  assert.equal((await run()).verdict, "request_changes");
  assert.deepEqual(bodies.map((b) => !!b.tools), [true, false]);
});

test("an unusable submission goes back to the model; a run that never submits fails", async () => {
  serve(() => openAiStream([], [{ name: "submit_review", arguments: { verdict: "approve" } }]), () => openAiStream([], [{ name: "submit_review", arguments: good }]));
  assert.equal((await run()).verdict, "request_changes");
  assert.match(JSON.stringify(bodies[1].messages.at(-1)), /without a summary/);

  serve(() => openAiStream(["Looks good to me."]));
  const log = agentLog();
  await assert.rejects(run({ log }), /custom\/m did not submit a review in 3 step\(s\): Looks good to me\./);
  const last = log.entries.at(-1);
  assert.ok(last?.type === "end" && /did not submit/.test(last.error || ""));

  serve(() => openAiStream([], [{ name: "bash", arguments: { command: "rm -rf /" } }]));
  const files = await open();
  await assert.rejects(run({ files }), /did not submit a review in 24 step\(s\)/);
  assert.match(JSON.stringify(bodies[1].messages.at(-1)), /bash not found/i);
  assert.match(JSON.stringify(bodies[23].messages), /last step/);

  serve(() => Response.json({ error: "down" }, { status: 503 }));
  await assert.rejects(run(), /LLM 503: .*down/);
  assert.equal(bodies.length, 1, "a server that is down fails the review at once");
});

test("known secret values never reach the log, not even while they are written", async () => {
  serve(() => openAiStream(["The key hunter", "2hunter2 leaks"], [{ name: "submit_review", arguments: { ...good, summary: "hunter2hunter2 leaks" } }]));
  const log = agentLog();
  const seen: string[] = [];
  log.follow((u) => seen.push(JSON.stringify(u)));
  await run({ log, secrets: ["hunter2hunter2"] });
  assert.ok(!seen.join("").includes("hunter"), seen.join("\n"));
  assert.match(JSON.stringify(log.entries), /\[REDACTED\] leaks/);
});

test("a viewer without every related repository sees the tool calls, not the model's words", () => {
  const transcript: AgentEntry[] = [
    { type: "text", text: "acme/secret calls add()" },
    { type: "tool", id: "1", name: "read", input: '{"path":"a"}', status: "ok", output: "1\tx" },
    { type: "tool", id: "2", name: "submit_review", input: '{"summary":"acme/secret"}', status: "ok", output: "" },
  ];
  const outsideDiffImpact = { symbols: [], callers: [], outsideCallers: 0, uniqueFiles: 0, formatted: "", related: [{ repo: "acme/secret", status: "ok" as const, callers: 1, files: 1 }], relatedCallers: [], relatedFormatted: "" };
  const record = { transcript, outsideDiffImpact };
  const dev = forViewer(record, ["acme/app"]);
  assert.ok(!JSON.stringify(dev.transcript).includes("acme/secret"));
  assert.deepEqual(dev.transcript?.[1], transcript[1]);
  assert.deepEqual(forViewer(record, ["acme/app", "acme/secret"]).transcript, transcript);
  assert.deepEqual(forViewer(record, null).transcript, transcript);
  assert.equal(updateFor({ i: 0, delta: "acme/secret" }, false), null);
  assert.deepEqual(entryFor({ type: "tool", id: "", name: "", input: "acme/secret", status: "writing", output: "" }, false), { type: "tool", id: "", name: "", input: "", status: "writing", output: "" });
});

test("the self-check is an agent: it reads the commit before scoring, and a review's log shows both runs", async () => {
  const files = await open();
  const log = agentLog();
  const two = { ...good, findings: [...good.findings, { severity: "low", file: "src/math.ts", line: 1, title: "add is unused", detail: "Nothing calls add()" }] };
  serve(
    () => openAiStream([], [{ name: "submit_review", arguments: two }]),
    () => openAiStream([], [{ name: "grep", arguments: { pattern: "add\\(" } }]),
    () => openAiStream([], [{ name: "submit_check", arguments: { scores: [{ index: 0, score: 9, why: "subtracts" }] } }]),
    () => openAiStream([], [{ name: "submit_check", arguments: { scores: [{ index: 0, score: 9, why: "subtracts" }, { index: 1, score: 0, why: "src/use.ts:2 calls add" }] } }]),
    () => openAiStream(['{"summary":"Subtracts instead of adding.","verdict":"request_changes"}']),
  );
  const j = await judge(pr, diff, llm, { ...REVIEW_DEFAULTS, reflectMin: 5 }, { file: "AGENTS.md", text: "- Keep math pure." }, false, null, [], [], null, null, [], [], [], null, { files, log });
  assert.deepEqual(j.findings.map((f) => [f.title, f.confidence]), [["Wrong operator", 0.9]]);
  assert.match(j.summary, /Self-check kept 1 of 2 finding/);
  assert.deepEqual(bodies[1].tools?.map((t) => t.function.name), ["read", "grep", "list", "submit_check"]);
  const asked = JSON.stringify(bodies[1].messages);
  assert.match(asked, /grep before you accept that something is unused/);
  assert.match(asked, /Repository guidelines from AGENTS.md:\\n- Keep math pure\./);
  assert.match(asked, /Pull request description:\\nwhy/);
  assert.match(JSON.stringify(bodies[2].messages.at(-1)), /src\/use\.ts:2/);
  assert.match(JSON.stringify(bodies[3].messages), /did not score every finding. Missing indices: 1/);
  assert.deepEqual(log.entries.flatMap((e) => (e.type === "start" ? [e.note || ""] : [])), ["", "Self-check of 2 findings"]);
  assert.deepEqual(tools(log.entries), ["submit_review:ok", "grep:ok", "submit_check:error", "submit_check:ok"]);
  assert.deepEqual(entryFor(log.entries.find((e) => e.type === "tool" && e.name === "submit_check" && e.status === "ok")!, false), { ...log.entries.find((e) => e.type === "tool" && e.name === "submit_check" && e.status === "ok")!, input: "", output: "" }, "a developer without every related repository sees no check arguments");
});

test("self-check recovers a missing native tool through the validated JSON submission", async () => {
  const files = await open();
  const log = agentLog();
  serve(
    () => openAiStream([], [{ name: "submit_review", arguments: good }]),
    () => openAiStream(["submit_check is unavailable in this session."]),
    () => openAiStream(['{"scores":[{"index":0,"score":9,"why":"The diff subtracts."}]}']),
  );
  const j = await judge(pr, diff, llm, { ...REVIEW_DEFAULTS, reflectMin: 5 }, null, false, null, [], [], null, null, [], [], [], null, { files, log });
  assert.match(JSON.stringify(bodies[2].messages), /No native tool call is needed/);
  assert.deepEqual(j.findings.map((f) => f.confidence), [0.9]);
  assert.deepEqual(tools(log.entries), ["submit_review:ok", "submit_check:ok"]);
});

test("self-check supplies the score schema even when the endpoint rejects native tools", async () => {
  const files = await open();
  serve(
    () => openAiStream([], [{ name: "submit_review", arguments: good }]),
    (body) => {
      if (body.tools) return Response.json({ error: { message: "m does not support tools" } }, { status: 400 });
      assert.match(JSON.stringify(body.messages), /equivalent JSON object/);
      return openAiStream(['{"scores":[{"index":0,"score":8,"why":"The operator is minus."}]}']);
    },
  );
  const j = await judge(pr, diff, llm, { ...REVIEW_DEFAULTS, reflectMin: 5 }, null, false, null, [], [], null, null, [], [], [], null, { files });
  assert.deepEqual(bodies.map((b) => !!b.tools), [true, true, false]);
  assert.deepEqual(j.findings.map((f) => f.confidence), [0.8]);
});

test("self-check never accepts a missing score after exhausting retries", async () => {
  const files = await open();
  serve(
    () => openAiStream([], [{ name: "submit_review", arguments: good }]),
    () => openAiStream(['{"scores":[]}']),
  );
  await assert.rejects(judge(pr, diff, llm, { ...REVIEW_DEFAULTS, reflectMin: 5 }, null, false, null, [], [], null, null, [], [], [], null, { files }), /Missing indices: 0/);
});

test("the self-check without repository files scores from the diff in one answer", async () => {
  serve(
    () => openAiStream([], [{ name: "submit_review", arguments: good }]),
    () => openAiStream(['{"scores":[{"index":0,"score":8,"why":"subtracts"}]}']),
  );
  const j = await judge(pr, diff, llm, { ...REVIEW_DEFAULTS, reflectMin: 5 }, null, false);
  assert.deepEqual(j.findings.map((f) => f.confidence), [0.8]);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].tools, undefined);
});
