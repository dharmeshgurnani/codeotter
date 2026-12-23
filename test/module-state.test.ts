// Shared state changes only through the module that owns it.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

Object.assign(process.env, { CODEOTTER_HOME: mkdtempSync(join(tmpdir(), "codeotter-module-state-")), PB_URL: "", CODEOTTER_UPDATE_CHECK: "0" });
const config = await import("../core/config.ts");
const providers = await import("../core/providers.ts");
const context = await import("../core/context.ts");
const local = await import("../core/local-models.net.ts");
const settings = await import("../core/settings-pages.ts");

test("module state changes only through its owner", (ctx) => {
  const hidden = [["providers.ts", providers, "modelCache"], ["context.ts", context, "guideCache"], ["local-models.net.ts", local, "downloads"], ["settings-pages.ts", settings, "oauthFlows"]] as const;
  for (const [file, mod, name] of hidden) assert.equal(name in mod, false, `${file} keeps ${name} private`);
  ctx.diagnostic(`private: ${hidden.map(([file, , name]) => `${file} ${name}`).join(", ")}`);

  config.setForgeConfig("gitea", { url: "https://git.example", token: "t1" });
  assert.equal(config.FORGES.gitea.url, "https://git.example");
  assert.equal(config.forgeActive("gitea"), true);
  config.setForgeConfig("bitbucket", { token: "b1", user: "dev@example.com" });
  assert.equal(config.FORGES.bitbucket.user, "dev@example.com");
  assert.equal(config.FORGES.bitbucket.url, "https://bitbucket.org", "a fixed origin is kept");
  config.setForgeConfig("gitea", { url: "", token: "" });
  assert.equal(config.forgeActive("gitea"), false);
  ctx.diagnostic("setForgeConfig: url, token and user land on FORGES and forgeActive follows");

  const flow = { provider: "github", back: "/", expires: Date.now() + 60000 };
  settings.rememberOAuthFlow("a", flow);
  assert.deepEqual(settings.takeOAuthFlow("a"), flow);
  assert.equal(settings.takeOAuthFlow("a"), undefined, "a flow is taken once");
  settings.rememberOAuthFlow("old", { ...flow, expires: Date.now() - 1 });
  settings.rememberOAuthFlow("new", flow);
  assert.equal(settings.takeOAuthFlow("old"), undefined, "expired flows are swept");
  assert.deepEqual(settings.takeOAuthFlow("new"), flow);
  for (let i = 0; i < 1000; i++) settings.rememberOAuthFlow(`k${i}`, flow);
  assert.throws(() => settings.rememberOAuthFlow("over", flow), /Too many pending sign-ins/);
  ctx.diagnostic("OAuth flows: taken once, expired ones swept, 1000 pending at most");

  local.setDownload("k", { active: true, done: 1, total: 2, error: "" });
  assert.deepEqual(local.downloadState("k"), { active: true, done: 1, total: 2, error: "" });
  local.clearDownload("k");
  assert.equal(local.downloadState("k"), undefined);
  ctx.diagnostic("downloads: set, read and cleared through local-models.net.ts");

  providers.rememberAvatar("SomeOrg", "https://cdn-avatars.huggingface.co/some.png");
  assert.equal(providers.HF_AVATARS.someorg, "https://cdn-avatars.huggingface.co/some.png");
  ctx.diagnostic("avatars: remembered by lower-cased owner");
});
