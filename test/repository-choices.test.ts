// The GitHub repository picker asks only about configured owners.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("repository picker owners", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-choices-"));
  const keys = ["CODEOTTER_HOME", "CODEOTTER_UPDATE_CHECK", "REPO", "PB_URL", "PB_ADMIN_PASSWORD", "GH_TOKEN", "GITHUB_TOKEN"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of ["GH_TOKEN", "GITHUB_TOKEN"]) delete process.env[k];
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", REPO: "acme/one", PB_URL: "http://pb.test", PB_ADMIN_PASSWORD: "fixture" });
  const realFetch = globalThis.fetch;
  const { applyGithubToken, repositoryChoices } = await import("../core/git.ts");
  const { store } = await import("../core/store.net.ts");
  ctx.after(() => {
    globalThis.fetch = realFetch;
    applyGithubToken("");
    for (const k of keys) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    rmSync(home, { recursive: true, force: true });
  });

  const settings = new Map<string, unknown>();
  const users = [{ id: "u1", username: "alice", name: "John Smith", role: "owner" }];
  const urls: string[] = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("http://pb.test/api/")) {
      const u = new URL(url);
      if (u.pathname === "/api/collections/users/records") return Response.json({ items: users, totalPages: 1 });
      if (u.pathname.startsWith("/api/collections/settings/records") && init.method && init.method !== "GET") {
        const body = JSON.parse(String(init.body)) as { key: string; value: unknown };
        settings.set(body.key, body.value);
        return Response.json({ id: body.key, ...body });
      }
      if (u.pathname === "/api/collections/settings/records") {
        const key = /^key="(.*)"$/.exec(u.searchParams.get("filter") || "")?.[1] || "";
        return Response.json({ items: settings.has(key) ? [{ id: key, key, value: settings.get(key) }] : [], totalPages: 1 });
      }
      throw new Error(`unexpected PocketBase call ${url}`);
    }
    urls.push(url);
    if (url.startsWith("https://api.github.com/user/repos?")) return Response.json([{ full_name: "acme/one" }]);
    if (url.startsWith("https://api.github.com/user/orgs?")) return Response.json([]);
    if (url.startsWith("https://api.github.com/users/") || url.startsWith("https://api.github.com/orgs/")) return Response.json([]);
    throw new Error(`unexpected fetch ${url}`);
  };

  applyGithubToken("ghp_test");
  await store.setSetting("githubOwner", "acme");
  assert.deepEqual(await store.users(), users, "the account list is there to be leaked");

  assert.deepEqual(await repositoryChoices(), ["acme/one"]);
  const owners = new Set(urls.flatMap((u) => /^https:\/\/api\.github\.com\/(?:users|orgs)\/([^/]+)\/repos/.exec(u)?.[1] || []));
  assert.deepEqual([...owners], ["acme"], "only the configured owner is looked up");
  assert.ok(!urls.some((u) => /dharmeshgurnani|alice|John/i.test(u)), "no hardcoded account, no account usernames or display names");
  ctx.diagnostic("the picker lists the token's repositories and the configured owner only");
});
