// A GitHub rate limit pauses only the credential that hit it.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("GitHub rate limits per credential", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-ghlimits-"));
  const keys = ["CODEOTTER_HOME", "CODEOTTER_UPDATE_CHECK", "REPO", "PB_URL", "GH_TOKEN", "GITHUB_TOKEN"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of ["PB_URL", "GH_TOKEN", "GITHUB_TOKEN"]) delete process.env[k];
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", REPO: "acme/shop" });
  const realFetch = globalThis.fetch;
  ctx.after(() => {
    globalThis.fetch = realFetch;
    for (const k of keys) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    rmSync(home, { recursive: true, force: true });
  });

  const reset = String(Math.floor(Date.now() / 1000) + 3600);
  const exhausted = { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset };
  const posted: string[] = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const auth = String((init.headers as Record<string, string>)?.authorization || "");
    if (url.startsWith("https://api.github.com/user/repos?")) return Response.json([{ full_name: "acme/shop" }], { headers: exhausted });
    if (url.startsWith("https://api.github.com/user/orgs?")) return Response.json([], { headers: exhausted });
    if (/^https:\/\/api\.github\.com\/(users|orgs)\//.test(url)) return Response.json({ message: "API rate limit exceeded" }, { status: 403, headers: exhausted });
    if (url === "https://api.github.com/repos/acme/shop/installation") return Response.json({ id: 77 });
    if (url === "https://api.github.com/app/installations/77/access_tokens") return Response.json({ token: "ghs_app77", expires_at: new Date(Date.now() + 3600_000).toISOString() }, { status: 201 });
    if (url === "https://api.github.com/repos/acme/shop/issues/1/comments" && init.method === "POST") {
      assert.equal(auth, "Bearer ghs_app77");
      posted.push(url);
      return Response.json({ id: 1 }, { status: 201 });
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  const { appApi, applyGithubToken, githubKey, repositoryChoices } = await import("../core/git.ts");
  const { guardedFetch } = await import("../core/outbound.net.ts");
  const { store } = await import("../core/store.net.ts");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  await store.setSetting("githubApp", { id: 4242, pem: privateKey.export({ type: "pkcs1", format: "pem" }).toString() });
  await store.setSetting("githubOwner", "acme");
  applyGithubToken("ghp_operator");

  assert.ok((await repositoryChoices("acme")).includes("acme/shop"));
  await appApi("acme/shop", "POST", "repos/acme/shop/issues/1/comments", { body: "review" });
  assert.equal(posted.length, 1, "the App installation keeps its own quota");
  await assert.rejects(guardedFetch(githubKey("ghp_operator"), "GitHub", "https://api.github.com/user/repos?page=1"), /GitHub rate limit: try again in \d+ s/);
  assert.equal(githubKey("ghs_app77"), "github:app:77");
  assert.equal(githubKey("ghp_operator"), "github:token");
  assert.equal(githubKey(""), "github:anon");
  applyGithubToken("");
  ctx.diagnostic("App calls go through while the operator token waits for its reset");
});
