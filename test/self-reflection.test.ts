// The self-reflection pass over findings.
import assert from "node:assert";
import { serverBlocks } from "./helpers/server-blocks.ts";
import { parseJsonReply } from "../core/values.ts";
import { test } from "node:test";

test("self-check", async (ctx) => {

type AskModel = (prompt: string, cfg: { temperature?: number }) => Promise<string>;
type Finding = { severity: string; file: string; line?: number; title: string; detail: string; suggestion?: string; confidence?: number };
type ReflectFindings = (pr: object, diff: string, c: object, r: object, findings: Finding[]) => Promise<Finding[]>;
const load = (askModel: AskModel): ReflectFindings => new Function("askModel", "parseJsonReply", `${serverBlocks("diff-parse", "dynamic-context", "diff-compression", "reflect")}; return reflectFindings;`)(askModel, parseJsonReply);

const pr = { number: 7, title: "Fix totals" };
const diff = "diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,2 +1,2 @@\n ctx\n-a\n+b";
const r = { reflectMin: 5, diffChars: 90000 };
const c = { provider: "test", model: "stub" };
const findings: Finding[] = [
  { severity: "low", file: "a.js", line: 2, title: "Style nit", detail: "rename b" },
  { severity: "high", file: "a.js", line: 2, title: "Wrong total", detail: "b drops tax", suggestion: "b + tax" },
  { severity: "medium", file: "a.js", title: "Maybe race", detail: "unsure" },
];

let seen = "";
const kept = await load(async (prompt, cfg) => {
  seen = prompt;
  assert.strictEqual(cfg.temperature, 0);
  return 'Sure: {"scores":[{"index":0,"score":2,"why":"style"},{"index":1,"score":9,"why":"real"},{"index":2,"score":5,"why":"plausible"}]}';
})(pr, diff, c, r, findings);
assert.deepStrictEqual(kept.map((f) => [f.title, f.confidence]), [["Wrong total", 0.9], ["Maybe race", 0.5]]);
assert(seen.includes("1. [high] a.js:2: Wrong total") && seen.includes("Suggested code:\nb + tax") && seen.includes("+b"), "prompt lists findings and the diff");
ctx.diagnostic("drops low scores, orders by score");

await assert.rejects(load(async () => '{"scores":[{"index":0,"score":3}]}')(pr, diff, c, r, findings), /did not score every finding/);
await assert.rejects(load(async () => "no json here")(pr, diff, c, r, findings), /did not return valid JSON/);
ctx.diagnostic("incomplete or invalid answers fail loudly");

const clamped = await load(async () => '{"scores":[{"index":0,"score":42},{"index":1,"score":-3},{"index":2,"score":"7"}]}')(pr, diff, c, r, findings);
assert.deepStrictEqual(clamped.map((f) => f.confidence), [1, 0.7]);
ctx.diagnostic("scores clamped to 0-10");

type Restate = (pr: object, c: object, review: { summary: string; verdict?: string }, kept: Finding[], dropped: Finding[]) => Promise<{ summary: string; verdict: string }>;
const restate = (askModel: AskModel): Restate => new Function("askModel", "parseJsonReply", `${serverBlocks("diff-parse", "dynamic-context", "diff-compression", "reflect")}; return restateReview;`)(askModel, parseJsonReply);
const written = { summary: "Adds totals. However, a.js:2 drops tax.", verdict: "request_changes" };
let asked = "";
const restated = await restate(async (prompt, cfg) => {
  asked = prompt;
  assert.strictEqual(cfg.temperature, 0);
  return '{"summary":"Adds totals.","verdict":"approve"}';
})(pr, c, written, [findings[0]], [findings[1]]);
assert.deepStrictEqual(restated, { summary: "Adds totals.", verdict: "approve" });
assert(asked.includes(written.summary) && asked.includes("Verdict: request_changes") && asked.includes("Rejected findings:\n- [high] a.js:2: Wrong total") && asked.includes("Remaining findings:\n- [low] a.js:2: Style nit"), "prompt has the summary, the verdict and both lists");
await assert.rejects(restate(async () => '{"summary":"Adds totals.","verdict":"merge"}')(pr, c, written, [], [findings[1]]), /did not return a summary and verdict/);
await assert.rejects(restate(async () => "no json")(pr, c, written, [], [findings[1]]), /did not return valid JSON when restating/);
ctx.diagnostic("a dropped finding makes the model restate its summary and verdict; a bad answer fails loudly");

});
