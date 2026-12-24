import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("PocketBase superuser password", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-pb-password-"));
  const saved = process.env.PB_ADMIN_PASSWORD;
  try {
    process.env.CODEOTTER_HOME = home;
    delete process.env.PB_ADMIN_PASSWORD;
    const { pbPassword } = await import("../core/store.net.ts");
    const file = join(home, "pb_data", ".pb_admin_password");

    assert.equal(pbPassword(false), "", "no password and no file: nothing to sign in with");
    assert(!existsSync(file));
    const fresh = pbPassword(true);
    assert.match(fresh, /^[0-9a-f]{48}$/);
    assert.equal(readFileSync(file, "utf8"), fresh);
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(pbPassword(true), fresh, "the generated password is kept");
    assert.equal(pbPassword(false), fresh);
    ctx.diagnostic("generated once into pb_data/.pb_admin_password and reused");

    process.env.PB_ADMIN_PASSWORD = "from-env";
    assert.equal(pbPassword(true), "from-env", "PB_ADMIN_PASSWORD wins");
    assert.equal(readFileSync(file, "utf8"), fresh);
    ctx.diagnostic("PB_ADMIN_PASSWORD overrides the file");
  } finally {
    if (saved === undefined) delete process.env.PB_ADMIN_PASSWORD; else process.env.PB_ADMIN_PASSWORD = saved;
    rmSync(home, { recursive: true, force: true });
  }
});
