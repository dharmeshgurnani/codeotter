// Outbound limits and the circuit breaker.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("outbound limits", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-outbound-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0" });
  const realFetch = globalThis.fetch;
  let reply: () => Response | Promise<Response> = () => new Response("{}");
  let calls = 0;
  globalThis.fetch = async () => { calls++; return reply(); };
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { guarded, guardedFetch, setLimit, limitFor, resetOutbound, pauseUntil, DEFAULT_LIMIT } = await import("../core/outbound.net.ts");
  const url = "https://git.example.test/api";

  ctx.diagnostic("limits resolve by key, then family, then default");
  setLimit("gitlab", { failures: 3 });
  setLimit("gitlab:https://gl.example.test", { coolMs: 5 });
  assert.deepEqual(limitFor("gitlab:https://gl.example.test"), { ...DEFAULT_LIMIT, failures: 3, coolMs: 5 });
  assert.deepEqual(limitFor("gitlab:https://other.test"), { ...DEFAULT_LIMIT, failures: 3 });
  assert.deepEqual(limitFor("github"), DEFAULT_LIMIT);
  setLimit("gitlab", null);
  setLimit("gitlab:https://gl.example.test", null);

  ctx.diagnostic("breaker opens after N 5xx answers, fails fast, half-opens after the cool-down");
  setLimit("tracker", { failures: 2, coolMs: 50 });
  reply = () => new Response("down", { status: 502 });
  assert.equal((await guardedFetch("tracker:a", "Svc", url)).status, 502);
  assert.equal((await guardedFetch("tracker:a", "Svc", url)).status, 502);
  calls = 0;
  await assert.rejects(guardedFetch("tracker:a", "Svc", url), /Svc is failing \(2 errors in a row\)/);
  assert.equal(calls, 0, "an open breaker sends nothing");
  await guardedFetch("tracker:b", "Other", url).catch(() => {});
  assert.equal(calls, 1, "keys are independent");
  await new Promise((r) => setTimeout(r, 60));
  reply = () => new Response("{}");
  assert.equal((await guardedFetch("tracker:a", "Svc", url)).status, 200, "the probe goes through");
  assert.equal((await guardedFetch("tracker:a", "Svc", url)).status, 200, "a good probe closes the breaker");

  ctx.diagnostic("a failed probe reopens at once");
  reply = () => new Response("down", { status: 500 });
  await guardedFetch("tracker:c", "C", url);
  await guardedFetch("tracker:c", "C", url);
  await new Promise((r) => setTimeout(r, 60));
  await guardedFetch("tracker:c", "C", url);
  await assert.rejects(guardedFetch("tracker:c", "C", url), /C is failing/);

  ctx.diagnostic("4xx answers mean the service is up; network errors count; a cancel does not");
  reply = () => new Response("nope", { status: 404 });
  for (let i = 0; i < 5; i++) assert.equal((await guardedFetch("tracker:d", "D", url)).status, 404);
  reply = () => { throw new TypeError("fetch failed"); };
  await assert.rejects(guardedFetch("tracker:e", "E", url), /fetch failed/);
  await assert.rejects(guardedFetch("tracker:e", "E", url), /fetch failed/);
  await assert.rejects(guardedFetch("tracker:e", "E", url), /E is failing/);
  const abort = () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); };
  for (let i = 0; i < 3; i++) await assert.rejects(guarded("tracker:f", "F", async () => abort()), /aborted/);
  assert.equal(await guarded("tracker:f", "F", async () => "up"), "up", "cancels never open the breaker");

  ctx.diagnostic("Retry-After and a spent rate limit pause the key; a long pause fails fast");
  const now = 1_000_000_000_000;
  assert.equal(pauseUntil(new Response("", { status: 429, headers: { "retry-after": "7" } }), now), now + 7000);
  assert.equal(pauseUntil(new Response("", { status: 200, headers: { "retry-after": "7" } }), now), 0, "Retry-After counts only on 403/429/503");
  assert.equal(pauseUntil(new Response("", { headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(now / 1000 + 30) } }), now), now + 30000);
  assert.equal(pauseUntil(new Response("", { headers: { "ratelimit-remaining": "0", "ratelimit-reset": "12" } }), now), now + 12000);
  assert.equal(pauseUntil(new Response("", { headers: { "x-ratelimit-remaining": "4", "x-ratelimit-reset": "12" } }), now), 0);
  setLimit("llm", { maxWaitMs: 1000 });
  reply = () => new Response("", { status: 429, headers: { "retry-after": "120" } });
  await guardedFetch("llm:a", "P", url);
  calls = 0;
  await assert.rejects(guardedFetch("llm:a", "P", url), /P rate limit: try again in 12\d s/);
  assert.equal(calls, 0);
  reply = () => new Response("", { status: 429, headers: { "retry-after": "0.1" } });
  await guardedFetch("llm:b", "P", url);
  reply = () => new Response("{}");
  const t0 = Date.now();
  await guardedFetch("llm:b", "P", url);
  assert.ok(Date.now() - t0 >= 80, "a short pause is waited out");

  ctx.diagnostic("spacing holds request starts apart");
  setLimit("s1", { minGapMs: 40 });
  const t1 = Date.now();
  await Promise.all([guardedFetch("s1:a", "S", url), guardedFetch("s1:a", "S", url), guardedFetch("s1:a", "S", url)]);
  assert.ok(Date.now() - t1 >= 75, "three starts span two gaps");

  ctx.diagnostic("calls waiting for a slot are not sent once the breaker opens, and one of them can be the probe");
  setLimit("tracker", { failures: 2, coolMs: 5000, minGapMs: 30 });
  calls = 0;
  reply = () => new Response("down", { status: 502 });
  const burst = await Promise.allSettled(Array.from({ length: 5 }, () => guardedFetch("tracker:g", "G", url)));
  assert.equal(calls, 2, "only the two calls that opened the breaker were sent");
  assert.deepEqual(burst.map((r) => r.status), ["fulfilled", "fulfilled", "rejected", "rejected", "rejected"]);
  for (const r of burst.slice(2)) assert.match(String(r.status === "rejected" && r.reason), /G is failing \(2 errors in a row\)/);
  setLimit("tracker", { failures: 1, coolMs: 20, minGapMs: 60 });
  let release = () => {};
  let sent = 0;
  const failing = guarded("tracker:h", "H", async () => "down", () => "fail");
  const waiting = [1, 2].map(() => guarded("tracker:h", "H", () => { sent++; return new Promise<void>((r) => { release = r; }); }));
  const second = assert.rejects(waiting[1], /H is failing/);
  await failing;
  await second;
  assert.equal(sent, 1, "after the cool-down one waiting call is the probe and the next is refused");
  release();
  await waiting[0];
  assert.equal(await guarded("tracker:h", "H", async () => "up"), "up", "the probe closed the breaker");

  ctx.diagnostic("a call waiting for a slot holds for a Retry-After that arrives meanwhile, and starts stay spaced");
  setLimit("llm", { minGapMs: 80, maxWaitMs: 1000 });
  const starts: number[] = [];
  const pausedAt = Date.now();
  const pause = guarded("llm:c", "P", async () => "slow down", () => pausedAt + 250);
  const held = [1, 2].map(() => guarded("llm:c", "P", async () => { starts.push(Date.now()); }));
  await Promise.all([pause, ...held]);
  assert.ok(starts[0] - pausedAt >= 240, `the first waiting call held for the pause (${starts[0] - pausedAt} ms)`);
  assert.ok(starts[1] - starts[0] >= 50, `the second kept its distance (${starts[1] - starts[0]} ms)`);
  const long = guarded("llm:d", "P", async () => "slow down", () => Date.now() + 120_000);
  await assert.rejects(Promise.all([long, guarded("llm:d", "P", async () => assert.fail("sent during the pause"))]), /P rate limit: try again in 1\d\d s/);

  ctx.diagnostic("a call sent before the breaker opened neither closes it nor counts, but its pause holds");
  setLimit("s1", { failures: 1, coolMs: 200 });
  const late = (until?: number) => {
    let end = () => {};
    const done = guarded("s1:b", "L", () => new Promise<void>((r) => { end = r; }), () => until ?? "ok");
    return () => { end(); return done; };
  };
  const lateSuccess = late();
  const latePause = late(Date.now() + 350);
  const openedAt = Date.now();
  await guarded("s1:b", "L", async () => "down", () => "fail");
  await lateSuccess();
  await assert.rejects(guarded("s1:b", "L", async () => "early"), /L is failing/, "the late success did not end the cool-down");
  await latePause();
  await assert.rejects(guarded("s1:b", "L", async () => "early"), /L is failing/, "nor did the late pause");
  await new Promise((r) => setTimeout(r, 210));
  await guarded("s1:b", "L", async () => "up");
  assert.ok(Date.now() - openedAt >= 330, "the probe waited for the late pause");

  ctx.diagnostic("reset clears all state");
  resetOutbound();
  reply = () => new Response("{}");
  assert.equal((await guardedFetch("tracker:c", "C", url)).status, 200);
});
