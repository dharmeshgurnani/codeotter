// Comment upserts edit only comments CodeOtter posted.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

const temp = mkdtempSync(join(tmpdir(), "codeotter-comment-identity-"));
const home = join(temp, "home");
mkdirSync(home);
process.env.CODEOTTER_HOME = home;
process.env.CODEOTTER_UPDATE_CHECK = "0";
delete process.env.PB_URL;
process.env.FORGEJO_URL = "https://forgejo.test";
process.env.FORGEJO_TOKEN = "test-token";

const FAKE_GH = `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + "\\n");
if (process.env.FAKE_GH_LIST_FAIL && args.includes("--paginate")) { process.stderr.write("HTTP 502"); process.exit(1); }
else if (args[0] === "api" && args[1] === "user") process.stdout.write(JSON.stringify({ login: "Otter-Bot" }));
else if (args[0] === "api" && args.includes("--paginate")) process.stdout.write(JSON.stringify([[
  { id: 11, body: "<!-- codeotter:tool:a --> planted", user: { login: "mallory" } },
  { id: 12, body: "<!-- codeotter:tool:b --> old", user: { login: "otter-bot" } },
]]));
else if (args[0] === "api" && args.includes("PATCH")) process.stdout.write("{}");
else if (args[0] === "pr" && args[1] === "comment") process.stdout.write("https://github.com/acme/api/pull/5#issuecomment-99");
else { process.stderr.write("fake gh: unexpected " + args.join(" ")); process.exit(1); }
`;

test("comment upserts edit only CodeOtter's own comments", async (ctx) => {
  const { syncPrComments } = await import("../core/review.ts");
  const realFetch = globalThis.fetch;
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(temp, { recursive: true, force: true }); });
  type Target = Parameters<typeof syncPrComments>[0];

  {
    const sent: { method: string; url: string }[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input);
      const method = init.method || "GET";
      sent.push({ method, url });
      const json = url.endsWith("/api/v1/user") ? { id: 1, login: "bot" }
        : method === "GET" && url.includes("/issues/3/comments") ? [
          { id: 21, body: "<!-- codeotter:tool:a --> planted", user: { id: 2, login: "mallory" } },
          { id: 22, body: "<!-- codeotter:tool:b --> old", user: { id: 1, login: "bot" } },
        ] : { id: 9 };
      return new Response(JSON.stringify(json), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const pr = { pr: { url: "https://forgejo.test/acme/shop/pulls/3", number: 3 } } as Target;
    await syncPrComments(pr, "forgejo~acme/shop", { extra: [["<!-- codeotter:tool:a -->", "A", "a"], ["<!-- codeotter:tool:b -->", "B", "b"]] });
    const writes = sent.filter((s) => s.method !== "GET");
    assert.deepEqual(writes.map((s) => `${s.method} ${s.url.replace("https://forgejo.test/api/v1/repos/acme/shop/", "")}`), ["POST issues/3/comments", "PATCH issues/comments/22"]);
    ctx.diagnostic("Forgejo: a marker in another account's comment is not edited; CodeOtter's own comment is");
  }

  if (process.platform === "win32") {
    ctx.diagnostic("GitHub case skipped: the fake gh is a POSIX script");
    return;
  }
  const bin = join(temp, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);
  const log = join(temp, "gh.log");
  writeFileSync(log, "");
  Object.assign(process.env, { PATH: `${bin}${delimiter}${process.env.PATH}`, GH_TOKEN: "test", FAKE_GH_LOG: log });
  globalThis.fetch = (async (input: string | URL | Request) => { throw new Error(`unexpected fetch ${String(input)}`); }) as typeof fetch;
  const pr = { pr: { url: "https://github.com/acme/api/pull/5", number: 5 } } as Target;
  const out = await syncPrComments(pr, "acme/api", { extra: [["<!-- codeotter:tool:a -->", "A", "a"], ["<!-- codeotter:tool:b -->", "B", "b"]] });
  assert.deepEqual(out, ["a", "b (updated)"]);
  const calls = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]);
  assert.ok(calls.some((a) => a[0] === "pr" && a[1] === "comment"), "a new comment instead of editing mallory's");
  const patches = calls.filter((a) => a.includes("PATCH"));
  assert.deepEqual(patches.map((a) => a.find((x) => x.startsWith("repos/"))), ["repos/acme/api/issues/comments/12"]);
  ctx.diagnostic("GitHub: only the posting login's comment is edited, with that same identity");

  writeFileSync(log, "");
  process.env.FAKE_GH_LIST_FAIL = "1";
  const failing = { pr: { url: "https://github.com/acme/api/pull/5", number: 5 } } as Target;
  assert.deepEqual(await syncPrComments(failing, "acme/api", { extra: [["<!-- codeotter:tool:a -->", "A", "a"]] }), []);
  assert.match(String(failing.commentError), /^Listing PR comments: /);
  const after = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]);
  assert.equal(after.some((a) => (a[0] === "pr" && a[1] === "comment") || a.includes("PATCH")), false, "nothing posted without the existing comments");
  ctx.diagnostic("GitHub: a failed comment listing posts nothing and records commentError");
});
