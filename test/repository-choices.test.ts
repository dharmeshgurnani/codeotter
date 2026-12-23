// The GitHub repository picker asks only about configured owners.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("repository picker owners", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-choices-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", REPO: "acme/one" });
  for (const k of ["PB_URL", "GH_TOKEN", "GITHUB_TOKEN"]) delete process.env[k];
  const realFetch = globalThis.fetch;
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });

  const urls: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.startsWith("https://api.github.com/user/repos?")) return Response.json([{ full_name: "acme/one" }]);
    if (url.startsWith("https://api.github.com/user/orgs?")) return Response.json([]);
    if (url.startsWith("https://api.github.com/users/") || url.startsWith("https://api.github.com/orgs/")) return Response.json([]);
    throw new Error(`unexpected fetch ${url}`);
  };

  const { applyGithubToken, repositoryChoices } = await import("../core/git.ts");
  const { store } = await import("../core/store.ts");
  applyGithubToken("ghp_test");
  await store.setSetting("githubOwner", "acme");

  assert.deepEqual(await repositoryChoices(), ["acme/one"]);
  const owners = new Set(urls.flatMap((u) => /^https:\/\/api\.github\.com\/(?:users|orgs)\/([^/]+)\/repos/.exec(u)?.[1] || []));
  assert.deepEqual([...owners], ["acme"], "only the configured owner is looked up");
  assert.ok(!urls.some((u) => /dharmeshgurnani/i.test(u)), "no hardcoded account");
  ctx.diagnostic("the picker lists the token's repositories and the configured owner only");
});
