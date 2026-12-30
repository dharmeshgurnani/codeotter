import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("settings show guide read errors instead of reporting no guide (#432)", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-guide-settings-"));
  const saved = { CODEOTTER_HOME: process.env.CODEOTTER_HOME, CODEOTTER_UPDATE_CHECK: process.env.CODEOTTER_UPDATE_CHECK, GH_TOKEN: process.env.GH_TOKEN, PB_URL: process.env.PB_URL };
  Object.assign(process.env, { CODEOTTER_HOME: home, CODEOTTER_UPDATE_CHECK: "0", GH_TOKEN: "test-token" });
  delete process.env.PB_URL;
  const { spawn } = childProcess;
  childProcess.spawn = ((bin: string, args: string[]) => {
    const out = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    const fail = (message: string) => process.nextTick(() => { out.stderr.emit("data", message); out.emit("close", 1); });
    const ok = (data: string) => process.nextTick(() => { out.stdout.emit("data", data); out.emit("close", 0); });
    if (bin !== "gh") { process.nextTick(() => out.emit("error", Object.assign(new Error("not found"), { code: "ENOENT" }))); return out; }
    const path = String(args[1] || "");
    const file = path.match(/^repos\/(acme\/(?:broken|ok))\/contents\/([^?]+?)(?:\?.*)?$/);
    if (path.startsWith("repos/acme/broken/contents/AGENTS.md")) fail("gh: HTTP 502: Bad Gateway");
    else if (path.startsWith("repos/acme/ok/contents/AGENTS.md")) ok("Main rules.");
    else if (file) fail("gh: HTTP 404: Not Found");
    else if (args[0] === "repo" && args[1] === "list") ok("[]");
    else ok("[]");
    return out;
  }) as unknown as typeof childProcess.spawn;
  syncBuiltinESMExports();
  ctx.after(() => {
    childProcess.spawn = spawn;
    syncBuiltinESMExports();
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(home, { recursive: true, force: true });
  });

  const { guideFiles } = await import("../core/context.ts");
  const { SETTINGS_PAGES } = await import("../core/settings-pages.ts");
  const { store } = await import("../core/store.net.ts");

  await assert.rejects(guideFiles("acme/broken"), /HTTP 502/);
  await store.setSetting("repos", ["acme/broken", "acme/ok"]);

  const broken = await SETTINGS_PAGES.repo.load({ org: "acme", repo: "acme/broken" });
  const brokenGuides = broken.sections[0].fields.find((f) => f.key === "noGuides" || f.key === "useGuides");
  assert.equal(brokenGuides?.key, "noGuides");
  assert.equal(brokenGuides?.type, "readonly");
  assert.match(String(broken.values.repo.noGuides), /Could not check AGENTS\.md or CLAUDE\.md: .*HTTP 502/);
  ctx.diagnostic("Repository settings shows the guide read error instead of claiming no guide exists");

  const ok = await SETTINGS_PAGES.repo.load({ org: "acme", repo: "acme/ok" });
  const okGuides = ok.sections[0].fields.find((f) => f.key === "useGuides");
  assert.equal(okGuides?.text, "Follow AGENTS.md");
  assert.equal(ok.values.repo.useGuides, true);
  assert.equal(ok.values.repo.noGuides, undefined);
  ctx.diagnostic("Repository settings still lists readable guides");

  const reposPage = await SETTINGS_PAGES.repos.load({ org: "acme" });
  const items = reposPage.values.repos.list as { id: string; meta?: string }[];
  assert.match(String(items.find((x) => x.id === "acme/broken")?.meta), /Guide files unavailable: .*HTTP 502/);
  assert.match(String(items.find((x) => x.id === "acme/ok")?.meta), /AGENTS\.md/);
  ctx.diagnostic("Manage repositories shows the guide read error on the broken row");
});
