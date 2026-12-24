// Manage accounts writes and sign-in admission share accessQueue, so neither overwrites the other.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("accounts writes are serialized with admit()", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-accounts-queue-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  ctx.after(() => rmSync(home, { recursive: true, force: true }));

  const { store } = await import("../core/store.net.ts");
  const { admit } = await import("../core/access.ts");
  const { SETTINGS_PAGES } = await import("../core/settings-pages.ts");
  type User = Awaited<ReturnType<typeof store.users>>[number];
  let users: User[] = [];
  const read = store.getSetting.bind(store);
  const slow = new Set<string>();
  Object.assign(store, {
    users: async () => users.map((u) => ({ ...u })),
    setRole: async (id: string, role: User["role"]) => { users = users.map((u) => (u.id === id ? { ...u, role } : u)); },
    authMethods: async () => ({ oauth2: { enabled: true, providers: [{ name: "github" }] } }),
    getSetting: async (key: string) => {
      const value = await read(key);
      if (slow.delete(key)) await new Promise((r) => setTimeout(r, 40));
      return value;
    },
  });
  const reset = async () => {
    users = [{ id: "o", role: "owner" }, { id: "d1", role: "admin" }];
    await store.setSetting("repos", ["acme/api", "acme/web"]);
    await store.setSetting("access", {});
    await store.setSetting("invites", [{ id: "i1", provider: "github", pb: "github", login: "bob", role: "developer", repos: ["acme/api"] }]);
  };
  const toDeveloper = { accounts: { rows: [{ id: "d1", edited: true, settings: { values: { role: "developer", repos: ["acme/web"] } } }] } };

  await reset();
  slow.add("access");
  await Promise.all([SETTINGS_PAGES.accounts.save(toDeveloper), admit({ id: "n1", role: "" }, ["github"], "bob")]);
  assert.deepEqual(await store.getSetting("access"), { d1: ["acme/web"], n1: ["acme/api"] });
  assert.deepEqual(await store.getSetting("invites"), []);
  ctx.diagnostic("a role change saved while an invited developer signs in keeps both repository assignments");

  await reset();
  slow.add("invites");
  await Promise.all([SETTINGS_PAGES.accounts.save({ invite: { login: "carol", provider: "github", role: "admin" } }), admit({ id: "n2", role: "" }, ["github"], "bob")]);
  assert.deepEqual(((await store.getSetting("invites")) || []).map((i) => i.login), ["carol"]);
  ctx.diagnostic("a new invite saved during a sign-in does not bring the used invite back");

  await reset();
  await store.setSetting("invites", [...((await store.getSetting("invites")) || []), { id: "i2", provider: "github", pb: "github", login: "zed", role: "admin" }]);
  slow.add("invites");
  const cookies = { setCookie() {} };
  await Promise.all([SETTINGS_PAGES.accounts.actions?.uninvite({ item: "invite:i2" }, cookies), admit({ id: "n4", role: "" }, ["github"], "bob")]);
  assert.deepEqual(await store.getSetting("invites"), []);
  assert.deepEqual(await store.getSetting("access"), { n4: ["acme/api"] });
  ctx.diagnostic("removing an invite during a sign-in does not bring the used invite back");
});
