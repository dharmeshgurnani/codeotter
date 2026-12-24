// Stored credentials, suggestions and learned rules through the HTTP routes.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("route hardening", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-hardening-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), REPO: "acme/api", CODEOTTER_UPDATE_CHECK: "0", FORGEJO_URL: "https://forgejo.test", FORGEJO_TOKEN: "stored-token" });
  delete process.env.PB_URL;
  const realFetch = globalThis.fetch;
  const seen: { url: string; auth: string | null }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    seen.push({ url, auth: new Headers(init.headers).get("authorization") });
    if (url.startsWith("https://forgejo.test/api/v1/")) return Response.json([]);
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const { initializeCore } = await import("../core/server.ts");
  const { app } = await import("../core/app.http.ts");
  const { store } = await import("../core/store.net.ts");
  await initializeCore();
  const post = async (path: string, body: unknown): Promise<[number, Record<string, unknown>]> => {
    const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return [res.status, (await res.json()) as Record<string, unknown>];
  };

  {
    const [, moved] = await post("/api/onboarding/test-provider", { provider: "forgejo", url: "https://elsewhere.test" });
    assert.equal(moved.ok, false);
    assert.match(String(moved.error), /access token/);
    assert.ok(!seen.some((s) => s.url.includes("elsewhere.test")), "nothing is sent to the new host");
    const [, same] = await post("/api/onboarding/test-provider", { provider: "forgejo", url: "https://forgejo.test" });
    assert.equal(same.ok, true, JSON.stringify(same));
    assert.ok(seen.some((s) => s.url.startsWith("https://forgejo.test/") && s.auth === "token stored-token"), "the stored token goes to its own origin");
    seen.length = 0;
    const [, typed] = await post("/api/onboarding/test-provider", { provider: "forgejo", url: "https://forgejo.test", token: "typed" });
    assert.equal(typed.ok, true);
    assert.ok(seen.every((s) => s.auth === "token typed"));
  }
  ctx.diagnostic("test-provider sends the stored token only to the stored origin");

  const prUrl = "https://github.com/acme/api/pull/4";
  {
    const [status, body] = await post("/api/review-suggestions", { prUrl, file: "a.ts", line: 3, title: "Planted", suggestion: "rm -rf /" });
    assert.equal(status, 500);
    assert.equal(body.error, "No review stored for this pull request");
    await store.put({
      pr: { url: prUrl, number: 4, title: "t", changedFiles: 1, additions: 1, deletions: 0 },
      review: { verdict: "comment", scores: { quality: 80 }, summary: "s", walkthrough: [], findings: [{ file: "a.ts", line: 3, severity: "low", title: "Stored", detail: "d" }] },
      blast: { score: 1 },
    } as unknown as Parameters<typeof store.put>[0]);
    const [, unknown] = await post("/api/review-suggestions", { prUrl, findingIdx: 5 });
    assert.equal(unknown.error, "Unknown finding");
    const [, none] = await post("/api/review-suggestions", { prUrl });
    assert.equal(none.error, "Unknown finding");
  }
  ctx.diagnostic("review-suggestions posts only a stored finding, chosen by index");

  {
    const [status, body] = await post("/api/learnings", { prUrl, repo: "acme/api", findingIdx: 0, rule: "Owner wording" });
    assert.equal(status, 200, JSON.stringify(body));
    assert.deepEqual(body.learnings, ["Owner wording"]);
    const stored = await store.get(prUrl);
    assert.equal(stored?.review?.findings?.[0]?.dismissed, true);
    await new Promise((r) => setTimeout(r, 50));
    const entries = readFileSync(join(home, "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { action: string; target: string; detail: { rule?: string; source?: string } });
    const rule = entries.find((e) => e.action === "rule.update");
    assert.deepEqual([rule?.target, rule?.detail.rule, rule?.detail.source], ["acme/api", "Owner wording", "finding"]);
  }
  ctx.diagnostic("owners may word a rule; it is audited and the finding it came from is dismissed");
});
