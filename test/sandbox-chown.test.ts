// The sandbox tree permission fallback never follows symlinks.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("sandbox chown fallback skips symlinks", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-chown-"));
  process.env.CODEOTTER_HOME = home;
  delete process.env.PB_URL;
  ctx.after(() => rmSync(home, { recursive: true, force: true }));
  const outside = join(home, "outside");
  const tree = join(home, "tree");
  mkdirSync(join(outside, "deep"), { recursive: true });
  mkdirSync(join(tree, "src"), { recursive: true });
  writeFileSync(join(outside, "secret.txt"), "s");
  writeFileSync(join(outside, "deep", "x.txt"), "x");
  writeFileSync(join(tree, "src", "a.ts"), "a");
  chmodSync(join(outside, "secret.txt"), 0o600);
  chmodSync(join(outside, "deep"), 0o700);
  try {
    symlinkSync(join(outside, "secret.txt"), join(tree, "file-link"));
    symlinkSync(outside, join(tree, "dir-link"), "dir");
  } catch (e) {
    ctx.diagnostic(`skipped: cannot create symlinks here (${e instanceof Error ? e.message : e})`);
    return;
  }
  if (process.platform === "win32") { ctx.diagnostic("skipped: POSIX modes only"); return; }
  const { chownTree } = await import("../core/sandbox.ts");
  await chownTree(tree);
  assert.equal(statSync(join(outside, "secret.txt")).mode & 0o777, 0o600, "a linked file keeps its mode");
  assert.equal(statSync(join(outside, "deep")).mode & 0o777, 0o700, "a linked directory is not walked");
  if (typeof process.getuid === "function" && process.getuid() !== 0) assert.equal(statSync(join(tree, "src", "a.ts")).mode & 0o777, 0o777, "the tree itself is opened up");
  ctx.diagnostic("files and directories behind symlinks keep their modes");
});
