// Review, home, triage and pull request tool routes.
import { Hono } from "hono";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { availableUpdate, FORGES, OWNER_RE } from "../config.ts";
import { PB_URL, store } from "../store.net.ts";
import { openPrs, parsePrUrl, validPrUrl } from "../git.ts";
import { llmConfig } from "../models.ts";
import { getRepoLearnings, setRepoLearnings } from "../context.ts";
import type { InlineTarget } from "../review.ts";
import { activeReviews, withoutTranscript, postInlineSuggestionsOnPr, resolvePr, score, startOrPollReview, triagePr } from "../review.ts";
import { PR_TOOLS, runPrTool } from "../pr-tools.ts";
import { fixStacked, reviewPrompts } from "../fix.ts";
import type { ReviewRecord } from "../review.ts";
import { homeData, renderScore, repoOf } from "../views.ts";
import { queueInputs, reviewerParam, reviewNext, slaCounts } from "../review-next.ts";
import { analyticsData, periodOf, recordOutcome } from "../analytics.ts";
import { settingsPages } from "../settings-pages.ts";
import { assertRepo, checkRepoScope, requestOrg, seesAll, visibleRepos } from "../access.ts";
import { audit, orgOfRepo } from "../audit.ts";
import { forViewer, seesRelated } from "../related.ts";
import { entryFor, updateFor } from "../agent.pi.ts";
import type { AgentUpdate } from "../agent.pi.ts";
import type { Viewer } from "../access.ts";
import { gate, jsonBody } from "./middleware.http.ts";
import type { Env } from "./middleware.http.ts";

export const reviews = new Hono<Env>();
const review = gate("review");
const parsed = (url: string | null) => {
  const p = url ? parsePrUrl(url) : null;
  if (!p?.repo) throw new Error("Invalid pull request URL");
  return { repo: p.repo, number: p.number };
};
const shownTo = async <R extends Parameters<typeof forViewer>[0]>(g: Viewer, r: R): Promise<R> => (r ? forViewer(r, seesAll(g) ? null : await visibleRepos(g)) : r);
type Dismissable = { review?: { findings?: { file?: string; title?: string; dismissed?: boolean }[] } };

reviews.get("/reviews", review, async (c) => {
  const g = c.get("viewer");
  const conf = await llmConfig();
  const rs = await visibleRepos(g);
  const org = requestOrg(c.req.query("org"));
  const scoped = rs.filter((r) => !org || r.startsWith(`${org}/`));
  const onboardingComplete = (await store.getSetting("onboardingComplete")) === true;
  const onboardingNeeded = seesAll(g) && !onboardingComplete && rs.length === 0;
  const reviewed = (await store.all()).filter((r) => (!org || repoOf(r.pr).startsWith(`${org}/`)) && (seesAll(g) || rs.includes(repoOf(r.pr)))).map(withoutTranscript);
  const open = (await Promise.all(scoped.map((r) => openPrs(r)))).flat();
  const sla = slaCounts(open, await queueInputs([]));
  return c.json({ repo: scoped[0] || "", repos: rs, onboardingNeeded, forgejoUrl: FORGES.forgejo.url, forgeUrls: Object.fromEntries(Object.entries(FORGES).map(([id, f]) => [id, f.url])), model: `${conf.provider}/${conf.model}`, baseUrl: seesAll(g) ? conf.baseUrl : "", store: PB_URL ? "pocketbase" : "files", update: availableUpdate(), settingsPages: await settingsPages(g.user), reviewed, open, sla });
});

reviews.get("/home", review, async (c) => {
  const org = c.req.query("org") || "";
  if (org && !OWNER_RE.test(org)) throw new Error("Bad organization");
  return c.json(await homeData(org, c.get("viewer"), reviewerParam(c.req.query("reviewer"))));
});

reviews.get("/review-next", review, async (c) => c.json(await reviewNext(requestOrg(c.req.query("org")), c.get("viewer"), reviewerParam(c.req.query("reviewer")))));

reviews.get("/analytics", review, async (c) => c.json(await analyticsData(requestOrg(c.req.query("org")), periodOf(c.req.query("days")), c.get("viewer"))));

reviews.post("/learnings", review, async (c) => {
  const g = c.get("viewer");
  const body = await jsonBody(c);
  const prUrl = String(body.prUrl || "").trim();
  const repo = String(body.repo || (prUrl ? repoOf({ url: prUrl }) : "")).trim();
  checkRepoScope(repo, requestOrg(c.req.query("org")));
  if (prUrl && repoOf({ url: prUrl }) !== repo) throw new Error("PR and repository mismatch");
  await assertRepo(g, repo);
  const stored = prUrl && validPrUrl(prUrl) ? await store.get(prUrl).catch(() => null) : null;
  const active = prUrl && validPrUrl(prUrl) ? activeReviews.get(prUrl)?.state || null : null;
  const target = stored || active;
  const fileBit = String(body.file || "").trim();
  const titleBit = String(body.title || "").trim();
  const findings = target?.review?.findings || [];
  const idx = body.findingIdx === undefined || body.findingIdx === null || body.findingIdx === "" ? -1 : Number(body.findingIdx);
  const pickedIdx = Number.isInteger(idx) && findings[idx]
    ? idx
    : findings.findIndex((f) => !f.dismissed && (fileBit || titleBit) && (!fileBit || String(f.file || "") === fileBit) && (!titleBit || String(f.title || "") === titleBit));
  const finding = pickedIdx >= 0 ? findings[pickedIdx] : null;
  if (!seesAll(g) && !finding) throw Object.assign(new Error("Dismiss a finding from a stored review to add a rule"), { status: 403 });
  const fromFinding = (f: { file?: string; title?: string; detail?: string }) => {
    const detail = String(f.detail || "").trim().split("\n")[0].slice(0, 140);
    const label = String(f.title || "").trim() || detail;
    return f.file ? `[${f.file}] Ignore pattern: ${label}` : label ? `Ignore pattern: ${label}` : "Ignore dismissed finding pattern";
  };
  const ruleText = String((seesAll(g) && body.rule) || fromFinding(finding || { file: fileBit, title: titleBit, detail: String(body.detail || "") })).trim().slice(0, 300);
  const prev = await getRepoLearnings(repo);
  const learnings = await setRepoLearnings(repo, [...prev, ruleText]);
  await audit(null, "rule.update", repo, { action: "add", rule: ruleText, source: finding ? "finding" : "text", ...(prUrl ? { pr: prUrl } : {}) }, orgOfRepo(repo));
  if (prUrl && validPrUrl(prUrl)) await recordOutcome("dismissed", prUrl, repo);
  let updatedReview = null;
  if (target && pickedIdx >= 0) {
    const markDismissed = <R extends Dismissable>(rObj: R): R => {
      if (!rObj?.review?.findings) return rObj;
      const nextFindings = rObj.review.findings.map((f, i) => (i === pickedIdx ? { ...f, dismissed: true } : f));
      return { ...rObj, learnings, review: { ...rObj.review, findings: nextFindings } };
    };
    updatedReview = markDismissed(target);
    if (stored) await store.put(updatedReview);
    const live = activeReviews.get(prUrl);
    if (live) live.state = markDismissed(live.state);
  }
  return c.json({ ok: true, learnings, review: updatedReview && (await shownTo(g, updatedReview)) });
});

reviews.get("/tools", review, (c) => c.json(Object.entries(PR_TOOLS).map(([id, t]) => ({ id, label: t.label, input: ("input" in t && t.input) || null, apply: ("applyLabel" in t && t.applyLabel) || null }))));

reviews.post("/tools", review, async (c) => {
  const body = await jsonBody(c);
  const prUrl = String(body.prUrl || "").trim();
  if (!validPrUrl(prUrl)) throw new Error("Invalid pull request URL");
  checkRepoScope(repoOf({ url: prUrl }), requestOrg(c.req.query("org")));
  await assertRepo(c.get("viewer"), repoOf({ url: prUrl }));
  const result = await runPrTool(prUrl, String(body.tool || ""), { question: typeof body.question === "string" ? body.question : undefined, action: String(body.action || "run") });
  if (body.action === "apply") await audit(null, "pr-tool.run", prUrl, { tool: String(body.tool), action: "apply" }, orgOfRepo(repoOf({ url: prUrl })));
  return c.json(result);
});

reviews.post("/review-suggestions", review, async (c) => {
  const body = await jsonBody(c);
  const prUrl = String(body.prUrl || "").trim();
  if (!prUrl || !validPrUrl(prUrl)) throw new Error("Invalid pull request URL");
  const repo = String(body.repo || repoOf({ url: prUrl })).trim();
  checkRepoScope(repo, requestOrg(c.req.query("org")));
  if (repoOf({ url: prUrl }) !== repo) throw new Error("PR and repository mismatch");
  await assertRepo(c.get("viewer"), repo);
  const stored = await store.get(prUrl).catch(() => null);
  const target: InlineTarget | null = stored || activeReviews.get(prUrl)?.state || null;
  if (!target) throw new Error("No review stored for this pull request");
  const findingIdx = body.findingIdx === undefined || body.findingIdx === null || body.findingIdx === "" ? NaN : Number(body.findingIdx);
  if (!Number.isInteger(findingIdx) || !target.review?.findings?.[findingIdx]) throw new Error("Unknown finding");
  const resInfo = await postInlineSuggestionsOnPr(target, repo, { findingIdx });
  if (resInfo.posted > 0) await recordOutcome("posted", prUrl, repo, resInfo.posted);
  if (resInfo.posted > 0) await audit(null, "review.post", prUrl, { posted: [`inline suggestions (${resInfo.posted})`] }, orgOfRepo(repo));
  if (stored && resInfo.posted > 0) {
    const tag = resInfo.comments[0]
      ? `inline suggestion (${resInfo.comments[0].path}:L${resInfo.comments[0].line})`
      : `inline suggestions (${resInfo.posted})`;
    const nextPosted = [...new Set([...(stored.commentsPosted || []), tag])];
    const updated = { ...stored, commentsPosted: nextPosted, review: stored.review };
    await store.put(updated);
    const live = activeReviews.get(prUrl);
    if (live) live.state = updated;
  }
  return c.json({ ok: true, ...resInfo });
});

reviews.post("/fix-stacked", review, async (c) => {
  const body = await jsonBody(c);
  const prUrl = String(body.prUrl || "").trim();
  if (!validPrUrl(prUrl)) throw new Error("Invalid pull request URL");
  const repo = parsed(prUrl).repo;
  checkRepoScope(repo, requestOrg(c.req.query("org")));
  await assertRepo(c.get("viewer"), repo);
  return c.json(await fixStacked(prUrl, repo));
});

reviews.on(["GET", "POST"], "/triage", review, async (c) => {
  const g = c.get("viewer");
  const org = requestOrg(c.req.query("org"));
  const results = (await store.getSetting("triageResults")) || {};
  const ref = (c.req.query("pr") || "").trim();
  if (!ref) {
    const mine = seesAll(g) ? null : await visibleRepos(g);
    return c.json(Object.values(results).filter((t) => { try { checkRepoScope(t.repo, org); return !mine || mine.includes(t.repo); } catch { return false; } }));
  }
  const repo = c.req.query("repo") || "";
  const resolved = await resolvePr(ref, repo);
  checkRepoScope(parsed(resolved.urlGuess).repo, org);
  await assertRepo(g, parsed(resolved.urlGuess).repo);
  if (c.req.method === "POST") return c.json(await triagePr(ref, repo));
  return c.json(results[resolved.urlGuess] || null);
});

export async function scoreResult(c: Context<Env>) {
  const ref = (c.req.query("pr") || "").trim();
  if (!ref) throw new Error("Missing pr");
  const force = c.req.query("force") !== undefined;
  const repo = c.req.query("repo") || "";
  const resolved = await resolvePr(ref, repo);
  checkRepoScope(parsed(resolved.urlGuess).repo, requestOrg(c.req.query("org")));
  await assertRepo(c.get("viewer"), parsed(resolved.urlGuess).repo);
  const g = c.get("viewer");
  const withPrompts = async (r: ReviewRecord) => ({ ...(await shownTo(g, r)), agentPrompts: reviewPrompts(r, parsed(resolved.urlGuess).repo) });
  if (c.req.path === "/api/score" && c.req.query("async") !== undefined) return c.json(await withPrompts(await startOrPollReview(ref, force, repo, c.req.query("part") || "")));
  const result = await score(ref, force, repo);
  return c.req.path === "/api/score" ? c.json(await withPrompts(result)) : c.html(renderScore(await shownTo(g, result)));
}
reviews.get("/score", review, scoreResult);

reviews.get("/review-stream", review, async (c) => {
  const { urlGuess } = await resolvePr(c.req.query("pr"), c.req.query("repo") || "");
  const repo = parsed(urlGuess).repo;
  checkRepoScope(repo, requestOrg(c.req.query("org")));
  const g = c.get("viewer");
  await assertRepo(g, repo);
  const visible = seesAll(g) ? null : await visibleRepos(g);
  const active = activeReviews.get(urlGuess);
  c.header("x-accel-buffering", "no");
  return streamSSE(c, async (stream) => {
    let unfollow = () => {};
    stream.onAbort(() => unfollow());
    if (active && !active.done) {
      const all = () => seesRelated(active.state.outsideDiffImpact, visible);
      const send = (u: AgentUpdate | null) => { if (u) void stream.writeSSE({ data: JSON.stringify(u) }); };
      active.log.entries.forEach((entry, i) => send({ i, entry: entryFor(entry, all()) }));
      unfollow = active.log.follow((u) => send(updateFor(u, all())));
      const alive = setInterval(() => { void stream.writeSSE({ event: "ping", data: "" }); }, 20000);
      await Promise.race([active.promise?.catch(() => {}), new Promise<void>((end) => stream.onAbort(end))]);
      clearInterval(alive);
      unfollow();
    }
    await stream.writeSSE({ event: "done", data: "" });
  });
});
