// Drives the run's web UI with the repository's own Playwright.
import { existsSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { chromium, Page } from "../../../web/node_modules/@playwright/test/index.d.ts";
import { ROOT } from "./instance.ts";
import type { Run } from "./instance.ts";

export type { Page };
export const sessionFile = (run: Run) => join(run.home, "session.json");
type Role = Parameters<Page["getByRole"]>[0];

/** Opens the run in Chromium and blocks every host but this machine; the session carries over between calls unless anonymous. */
export async function withPage<T>(run: Run, use: (page: Page) => Promise<T>, { anonymous = false } = {}): Promise<T> {
  const entry = createRequire(join(ROOT, "web", "package.json")).resolve("@playwright/test");
  const playwright = (await import(pathToFileURL(entry).href)) as { default: { chromium: typeof chromium } };
  const browser = await playwright.default.chromium.launch({ channel: "chromium" });
  try {
    const context = await browser.newContext({ baseURL: run.url, viewport: { width: 1360, height: 900 }, ...(!anonymous && existsSync(sessionFile(run)) ? { storageState: sessionFile(run) } : {}) });
    await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const result = await use(page).catch(async (e: unknown) => { await capture(page, run.evidence, `failure-${Date.now()}`).catch(() => {}); throw e; });
    if (!anonymous) await context.storageState({ path: sessionFile(run) });
    return result;
  } finally {
    await browser.close();
  }
}

/** Saves a screenshot and the accessibility tree next to each other. */
export async function capture(page: Page, dir: string, name: string): Promise<string[]> {
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true, animations: "disabled" });
  writeFileSync(join(dir, `${name}.aria.yml`), `# ${page.url()}\n${await page.locator("body").ariaSnapshot()}\n`);
  return [`${name}.png`, `${name}.aria.yml`];
}

/** One action: click:<role>:<name>, fill:<role>:<name>:<value> or see:<text>. */
export async function act(page: Page, action: string): Promise<void> {
  const [verb, role, name, ...rest] = action.split(":");
  if (verb === "see" && role) return page.getByText(action.slice(4)).first().waitFor();
  if (verb === "click" && name) return page.getByRole(role as Role, { name, exact: true }).first().click();
  if (verb === "fill" && name) return page.getByRole(role as Role, { name, exact: true }).first().fill(rest.join(":"));
  throw new Error(`Not an action: ${action}. Use click:<role>:<name>, fill:<role>:<name>:<value> or see:<text>`);
}
