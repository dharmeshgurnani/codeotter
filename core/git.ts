// Repository ids, pull request URLs, the gh CLI and the GitHub App.
import { spawn } from "node:child_process";
import { createSign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultRepo, FORGE_API, FORGE_IDS, FORGES, OWNER_RE, REPO_RE } from "./config.ts";
import { store } from "./store.net.ts";
import type { GithubAppSetting } from "./store.net.ts";
import { guarded, guardedFetch } from "./outbound.net.ts";
import type { OutboundKey } from "./outbound.net.ts";
import { FIX_BRANCH_RE, MERGED_MAX, ownReview } from "./forges.forge.ts";
import type { ApiOptions, GitFetch, PullRequest, StackedOps } from "./forges.forge.ts";
import { errorMessage } from "./values.ts";

interface ParsedPr { repo: string; number: number; selfHosted: boolean }

const withToken = (token: string): NodeJS.ProcessEnv => ({ ...process.env, GH_TOKEN: token, GITHUB_TOKEN: token });
export const ghAsync = async (...rawArgs: string[] | [string[]]): Promise<string> => {
  const args: string[] = Array.isArray(rawArgs[0]) ? rawArgs[0] : (rawArgs as string[]);
  return runGh(args, await ghEnvFor(args));
};
/** Runs gh as the GitHub App where it is installed, else with the configured credential. */
export const ghAsApp = async (repo: string, ...rawArgs: string[] | [string[]]): Promise<string> => {
  const args: string[] = Array.isArray(rawArgs[0]) ? rawArgs[0] : (rawArgs as string[]);
  const token = await appInstallationToken(repo).catch((e: Error) => { console.warn(`[github-app] ${repo}: ${e.message}`); return ""; });
  return runGh(args, token ? withToken(token) : await ghEnvFor(args));
};
const ghOutcome = (e: unknown) => {
  const m = errorMessage(e);
  return /not found on PATH/.test(m) ? "none" : /HTTP (5\d\d|429)\b|rate limit|timed out|connection|EOF|TLS handshake/i.test(m) ? "fail" : "ok";
};
function runGh(args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return guarded(githubKey(env.GH_TOKEN || env.GITHUB_TOKEN, "github:token"), "GitHub", () => spawnGh(args, env), () => "ok", ghOutcome);
}
function spawnGh(args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn("gh", args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { p.kill("SIGKILL"); } catch {} }, 120000);
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", (e: NodeJS.ErrnoException) => { clearTimeout(timer); reject(new Error(`gh ${args.slice(0, 2).join(" ")}: ${e.code === "ENOENT" ? "GitHub CLI (gh) not found on PATH" : e.message}`)); });
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else if (timedOut) reject(new Error(`gh ${args.slice(0, 2).join(" ")}: timed out after 120 s`));
      else reject(new Error(`gh ${args.slice(0, 2).join(" ")}: ${String(err).trim().split("\n")[0] || "failed"}`));
    });
  });
}
// <pr-url>
const FORGE_PREFIX = /^(forgejo|gitea|bitbucket|bitbucketdc|azure|gitlab)~/;
export const forgeId = (repo: string) => FORGE_PREFIX.exec(repo)?.[1] || "";
export const isForgeRepo = (repo: string) => !!forgeId(repo);
export const nativeRepo = (repo: string) => repo.replace(FORGE_PREFIX, "");
export const forgeOf = (repo: string) => FORGE_API[forgeId(repo)];
export const repoLabel = (repo: string) => isForgeRepo(repo) ? `${nativeRepo(repo)} · ${FORGES[forgeId(repo)].label}` : repo;
export const forgeUrl = (repo: string) => isForgeRepo(repo) ? FORGES[forgeId(repo)].url : "https://github.com";
export const prUrlFor = (repo: string, number: number) => isForgeRepo(repo) ? forgeOf(repo).prUrl(repo, number) : `https://github.com/${repo}/pull/${number}`;
export function parsePrUrl(value: string): ParsedPr | null {
  try {
    const u = new URL(value);
    if (u.username || u.password || u.search || u.hash || value !== `${u.origin}${u.pathname}`) return null;
    const source = FORGE_IDS.find((id) => FORGES[id].url && u.origin === FORGES[id].url);
    if (!source && u.origin !== "https://github.com") return null;
    if (!source) {
      const m = u.pathname.match(/^\/([\w][\w.-]*\/[\w][\w.-]*)\/pull\/([1-9]\d*)$/);
      return m && Number.isSafeInteger(Number(m[2])) ? { repo: m[1], number: Number(m[2]), selfHosted: false } : null;
    }
    const hit = FORGE_API[source].parsePr(u);
    const repo = hit && `${source}~${hit.native}`;
    return hit && repo && REPO_RE.test(repo) && Number.isSafeInteger(hit.number) ? { repo, number: hit.number, selfHosted: true } : null;
  } catch { return null; }
}
export const validPrUrl = (value: string) => !!parsePrUrl(value);
export function cleanRepo(value: string, org = ""): string {
  const s = value.trim().replace(/\/+$/, "");
  for (const [id, f] of Object.entries(FORGES)) {
    if (f.url && s.startsWith(`${f.url}/`)) {
      const n = FORGE_API[id].parseRepo(s.slice(f.url.length + 1));
      return n ? `${id}~${n}` : s;
    }
  }
  if (isForgeRepo(org) && !isForgeRepo(s) && REPO_RE.test(`${forgeId(org)}~${s}`)) return `${forgeId(org)}~${s}`;
  if (isForgeRepo(org) && !isForgeRepo(s) && REPO_RE.test(`${org}/${s}`)) return `${org}/${s}`;
  return s.replace(/^https:\/\/github\.com\//, "");
}

// </pr-url>
export const forgeApi = (path: string, { source, ...opts }: ApiOptions & { source?: string } = {}) => FORGE_API[source || forgeId(path.replace(/^repos\//, ""))].api(path.replace(/^repos\/[a-z]+~/, "repos/"), opts);
export const normalizeForgePr = (p: unknown, repo: string): PullRequest => forgeOf(repo).normalize(p, repo);

export async function readPr(url: string, spec: string[], diff = false): Promise<string> {
  const parsed = parsePrUrl(url);
  if (!parsed) throw new Error("Invalid pull request URL");
  if (!parsed.selfHosted) return ghAsync("pr", diff ? "diff" : "view", ...spec, ...(diff ? [] : ["--json", "number,title,body,author,url,baseRefName,headRefName,headRefOid,isCrossRepository,additions,deletions,changedFiles,files,commits,state"]));
  const { repo, number } = parsed;
  const forge = forgeOf(repo);
  return diff ? forge.diff(repo, number) : JSON.stringify(await forge.pr(repo, number));
}

/** Reads the diff and re-reads the PR until both describe the same head commit. */
export async function readPrDiffAtHead<T extends { headRefOid?: string }>(url: string, spec: string[], pr: T): Promise<{ pr: T; diff: string }> {
  for (let tries = 0; tries < 3; tries++) {
    const diff = await readPr(url, spec, true);
    const now = JSON.parse(await readPr(url, spec)) as T;
    if (now.headRefOid === pr.headRefOid) return { pr, diff };
    pr = now;
  }
  throw new Error("The pull request head kept moving while its diff was read: review again");
}

export const createPrComment = (url: string, repo: string, number: number, body: string): Promise<unknown> => isForgeRepo(repo)
  ? forgeOf(repo).comment(repo, number, body)
  : ghAsApp(repo, "pr", "comment", url, "--body", body);

export function createGitHubAppJwt(appId: string | number, pem: string): string {
  const part = (claims: object) => Buffer.from(JSON.stringify(claims)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 600, iss: String(appId) })}`;
  return `${body}.${createSign("RSA-SHA256").update(body).sign(pem, "base64url")}`;
}

const APP_TOKEN_MARGIN = 5 * 60_000;
const APP_MISS_TTL = 10 * 60_000;
let appTokenKey = "";
const appInstallations = new Map<string, number>();
const repoInstallations = new Map<string, number>();
const appTokens = new Map<number, { token: string; expires: number }>();
const appMisses = new Map<string, number>();
/** The outbound key of one GitHub credential, so a rate limit on one never pauses the others. */
export function githubKey(token: string | undefined, none: OutboundKey = "github:anon"): OutboundKey {
  if (!token) return none;
  for (const [id, t] of appTokens) if (t.token === token) return `github:app:${id}`;
  return "github:token";
}
export function forgetAppTokens(): void {
  appInstallations.clear();
  repoInstallations.clear();
  appTokens.clear();
  appMisses.clear();
}
const appHeaders = (bearer: string): Record<string, string> => ({ ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), accept: "application/vnd.github+json", "user-agent": "CodeOtter", "x-github-api-version": "2022-11-28" });
/** Every row of a GitHub list, read page by page to the last one; throws when a page fails. */
async function* githubRows(key: OutboundKey, bearer: string, path: string, timeout: number, rowsOf = (body: unknown): unknown => body): AsyncGenerator<Record<string, unknown>> {
  for (let page = 1; ; page++) {
    const res = await guardedFetch(key, "GitHub", `https://api.github.com/${path}${page > 1 ? `&page=${page}` : ""}`, { headers: appHeaders(bearer), signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error(`GitHub GET ${path.split("?")[0]} answered ${res.status}`);
    const rows = rowsOf(await res.json());
    if (!Array.isArray(rows)) return;
    for (const row of rows as unknown[]) if (row && typeof row === "object") yield row as Record<string, unknown>;
    if (rows.length < 100) return;
  }
}
export const appPostingActive = (app: GithubAppSetting | null | undefined): boolean => !!(app?.id && app.pem);
const installationId = (v: unknown): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : undefined);
async function appInstallationList(jwt: string): Promise<{ id: number; login: string }[]> {
  const installs: { id: number; login: string }[] = [];
  for await (const row of githubRows("github:app", jwt, "app/installations?per_page=100", 10000)) {
    const id = installationId(row.id);
    const login = (row.account as { login?: unknown } | null | undefined)?.login;
    if (id) installs.push({ id, login: typeof login === "string" ? login : "" });
  }
  return installs;
}
const cachedAppToken = (id: number | undefined): string => {
  const cached = id ? appTokens.get(id) : undefined;
  return cached && cached.expires - APP_TOKEN_MARGIN > Date.now() ? cached.token : "";
};
/** The token of one installation, cached until shortly before it expires; "" when the installation is gone. */
async function installationToken(id: number, jwt: string): Promise<string> {
  const cached = cachedAppToken(id);
  if (cached) return cached;
  const res = await guardedFetch("github:app", "GitHub", `https://api.github.com/app/installations/${id}/access_tokens`, { method: "POST", headers: appHeaders(jwt), signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return "";
  if (!res.ok) throw new Error(`installation token answered ${res.status}`);
  const data: unknown = await res.json();
  const field = (k: string): unknown => (data && typeof data === "object" && k in data ? (data as Record<string, unknown>)[k] : undefined);
  const token = field("token");
  if (typeof token !== "string" || !token) throw new Error("installation token missing from GitHub's reply");
  const expiresAt = field("expires_at");
  appTokens.set(id, { token, expires: (typeof expiresAt === "string" && Date.parse(expiresAt)) || Date.now() + 60 * 60_000 });
  return token;
}
/** `target` is "owner/repo", "owner", or "" for a call that names no owner. */
export async function appInstallationToken(target: string): Promise<string> {
  const isRepo = target.includes("/");
  if (isForgeRepo(target) || (isRepo ? !REPO_RE.test(target) : !!target && !OWNER_RE.test(target))) return "";
  const app = await store.getSetting("githubApp");
  if (!app?.id || !app.pem) return "";
  const key = `${app.id}:${app.pem.length}:${app.pem.slice(-64)}`;
  if (key !== appTokenKey) { forgetAppTokens(); appTokenKey = key; }
  const now = Date.now();
  const repoKey = target.toLowerCase();
  if (isRepo && (appMisses.get(repoKey) || 0) > now) return "";
  const owner = target.split("/")[0].toLowerCase();
  let installation = isRepo ? repoInstallations.get(repoKey) : appInstallations.get(owner);
  const known = cachedAppToken(installation);
  if (known) return known;
  const jwt = createGitHubAppJwt(app.id, app.pem);
  if (!installation && isRepo) {
    const res = await guardedFetch("github:app", "GitHub", `https://api.github.com/repos/${target}/installation`, { headers: appHeaders(jwt), signal: AbortSignal.timeout(10000) });
    if (res.status === 404) { appMisses.set(repoKey, now + APP_MISS_TTL); return ""; }
    if (!res.ok) throw new Error(`installation lookup answered ${res.status}`);
    const body: unknown = await res.json();
    installation = installationId(body && typeof body === "object" && "id" in body ? body.id : undefined);
    if (!installation) throw new Error("installation lookup returned no id");
    repoInstallations.set(repoKey, installation);
  } else if (!installation) {
    const installs = await appInstallationList(jwt);
    for (const i of installs) if (i.login) appInstallations.set(i.login.toLowerCase(), i.id);
    if (!owner && installs.length === 1) appInstallations.set("", installs[0].id);
    installation = appInstallations.get(owner);
    if (!installation) return "";
  }
  const token = await installationToken(installation, jwt);
  if (!token) {
    if (isRepo) { repoInstallations.delete(repoKey); appMisses.set(repoKey, now + APP_MISS_TTL); } else appInstallations.delete(owner);
  }
  return token;
}

const appLogins = new Map<string, string>();
/** The GitHub login that posts CodeOtter's comments on `repo`, and a gh runner bound to that same identity. */
export async function githubCommenter(repo: string): Promise<{ login: string; gh: (args: string[]) => Promise<string> } | null> {
  const token = await appInstallationToken(repo).catch(() => "");
  if (token) {
    const app = await store.getSetting("githubApp");
    if (!app?.id || !app.pem) return null;
    let slug = app.slug || appLogins.get(String(app.id)) || "";
    if (!slug) {
      const res = await guardedFetch("github:app", "GitHub", "https://api.github.com/app", { headers: appHeaders(createGitHubAppJwt(app.id, app.pem)), signal: AbortSignal.timeout(10000) });
      const body: unknown = res.ok ? await res.json() : null;
      slug = body && typeof body === "object" && "slug" in body && typeof body.slug === "string" ? body.slug : "";
      if (!slug) return null;
      appLogins.set(String(app.id), slug);
    }
    return { login: `${slug}[bot]`, gh: (args) => runGh(args, withToken(token)) };
  }
  const user: unknown = JSON.parse(await ghAsync("api", "user"));
  const login = user && typeof user === "object" && "login" in user && typeof user.login === "string" ? user.login : "";
  return login ? { login, gh: (args) => ghAsync(args) } : null;
}
export async function appApi(repo: string, method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<unknown> {
  if (isForgeRepo(repo) || !REPO_RE.test(repo)) throw new Error(`Not a GitHub repository: ${repo}`);
  const token = await appInstallationToken(repo);
  if (!token) throw new Error(`The GitHub App is not installed on ${repo}`);
  const res = await guardedFetch(githubKey(token), "GitHub", `https://api.github.com/${path}`, {
    method,
    headers: { ...appHeaders(token), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const reply: unknown = await res.json().catch(() => null);
    const message = reply && typeof reply === "object" && "message" in reply && typeof reply.message === "string" ? `: ${reply.message.slice(0, 200)}` : "";
    throw Object.assign(new Error(`GitHub ${method} ${path.split("?")[0]} answered ${res.status}${message}`), { status: res.status });
  }
  return res.status === 204 ? null : res.json();
}
export async function githubGet(repo: string, path: string): Promise<unknown> {
  if (await appInstallationToken(repo).catch(() => "")) return appApi(repo, "GET", path);
  return JSON.parse(await ghAsync("api", path));
}

export const repos = async (): Promise<string[]> => {
  const saved = await store.getSetting("repos");
  return Array.isArray(saved) ? (saved as string[]) : defaultRepo() ? [defaultRepo()] : [];
};
let ghReposCache: Map<string, string[]> | null | undefined;
export const forgetGithubRepos = () => { ghReposCache = null; forgetAppTokens(); };
let savedGithubToken = "";
export const ghEnv = (): NodeJS.ProcessEnv => (savedGithubToken ? withToken(savedGithubToken) : process.env);
export function ghOwnerOf(args: string[]): string {
  const name = /^[\w][\w.-]*$/;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const m = (a === "-R" || a === "--repo" ? /^([\w][\w.-]*)\//.exec(args[i + 1] || "") : null)
      || /^--repo=([\w][\w.-]*)\//.exec(a)
      || /^\/?repos\/([\w][\w.-]*)\//.exec(a)
      || /^https:\/\/github\.com\/([\w][\w.-]*)\//.exec(a)
      || /[?&]q=repo:([\w][\w.-]*)\//.exec(a);
    if (m) return m[1];
  }
  if (args[0] === "repo" && (args[1] === "view" || args[1] === "list") && args[2] && !args[2].startsWith("-")) {
    const owner = args[2].split("/")[0];
    if (name.test(owner)) return owner;
  }
  return "";
}
const ghCliToken = (): Promise<string> => spawnGh(["auth", "token", "--hostname", "github.com"], withToken("")).then((t) => t.trim(), () => "");
let ghLoggedIn: Promise<boolean> | undefined;
export const ghHasLogin = () => (ghLoggedIn ||= ghCliToken().then(Boolean));
async function ghEnvFor(args: string[]): Promise<NodeJS.ProcessEnv> {
  if (savedGithubToken || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || await ghHasLogin()) return ghEnv();
  const token = await appInstallationToken(ghOwnerOf(args)).catch(() => "");
  return token ? withToken(token) : process.env;
}
export function applyGithubToken(token: string | null | undefined): void {
  savedGithubToken = token || "";
  ghReposCache = null;
}
export async function repositoryChoices(owner = ""): Promise<string[]> {
  if (owner && !OWNER_RE.test(owner)) return [];
  if (isForgeRepo(owner)) return (await forgeOf(owner).listRepos()).filter((r) => REPO_RE.test(r) && r.startsWith(`${owner}/`));

  const savedGhToken = savedGithubToken || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || await ghCliToken();
  const githubApp = await store.getSetting("githubApp");
  const githubOwner = (await store.getSetting("githubOwner")) || "";
  const ofOwner = (r: string) => !owner || r.startsWith(`${owner}/`);

  ghReposCache ||= new Map();
  if (!ghReposCache.has(owner)) {
    const listSet = new Set<string>();
    const addRepos = async (...list: Parameters<typeof githubRows>) => {
      try {
        for await (const { full_name: name } of githubRows(...list)) if (typeof name === "string" && name && ofOwner(name)) listSet.add(name);
      } catch {}
    };

    if (githubApp?.id && githubApp.pem) {
      try {
        const jwt = createGitHubAppJwt(githubApp.id, githubApp.pem);
        for (const { id } of await appInstallationList(jwt)) {
          const token = await installationToken(id, jwt).catch(() => "");
          if (token) await addRepos(`github:app:${id}`, token, "installation/repositories?per_page=100", 10000, (body) => (body as { repositories?: unknown } | null)?.repositories);
        }
      } catch {}
    }

    const key = githubKey(savedGhToken);
    if (savedGhToken) {
      await addRepos(key, savedGhToken, "user/repos?per_page=100&visibility=all&affiliation=owner,collaborator,organization_member&sort=updated", 10000);
      try {
        for await (const { login } of githubRows(key, savedGhToken, "user/orgs?per_page=100", 8000)) {
          if (typeof login === "string" && login) await addRepos(key, savedGhToken, `orgs/${encodeURIComponent(login)}/repos?per_page=100&type=all&sort=updated`, 8000);
        }
      } catch {}
    }

    const ownersToTry = new Set([
      owner,
      githubOwner,
      githubApp?.owner,
      defaultRepo().split("/")[0],
    ].filter((o): o is string => !!o && OWNER_RE.test(o) && !isForgeRepo(o)));

    for (const o of ownersToTry) {
      for (const ep of ["users", "orgs"]) await addRepos(key, savedGhToken, `${ep}/${o}/repos?per_page=100&sort=updated`, 6000);
    }

    if (!listSet.size) {
      try {
        const ghItems: unknown = JSON.parse(await ghAsync("repo", "list", ...(owner ? [owner] : []), "--limit", "100", "--json", "nameWithOwner"));
        if (Array.isArray(ghItems)) {
          for (const r of ghItems as { nameWithOwner?: string }[]) {
            if (r.nameWithOwner) listSet.add(r.nameWithOwner);
          }
        }
      } catch {}
    }

    ghReposCache.set(owner, [...listSet]);
  }
  const github = ghReposCache.get(owner) || [];
  const allChoices = new Set(github);
  const launch = defaultRepo();
  if (launch && ofOwner(launch)) allChoices.add(launch);
  const currentSaved: unknown = await store.getSetting("repos");
  if (Array.isArray(currentSaved)) {
    for (const r of currentSaved as string[]) if (ofOwner(r)) allChoices.add(r);
  }

  if (!owner) {
    const remote = await Promise.all(FORGE_IDS.filter((id) => FORGES[id].url && FORGES[id].token).map(async (id) =>
      (await FORGE_API[id].listRepos().catch((e) => { console.warn(`[repos] ${FORGES[id].label}: ${e.message}`); return []; })).filter((r) => REPO_RE.test(r))));
    for (const r of remote.flat()) allChoices.add(r);
  }
  return [...allChoices];
}

export async function openPrs(repo: string, { strict = false } = {}): Promise<PullRequest[]> {
  if (!REPO_RE.test(repo)) {
    if (strict) throw new Error(`Invalid repository ${repo}`);
    return [];
  }
  if (isForgeRepo(repo)) return forgeOf(repo).openPrs(repo);
  try {
    return ghPrRows(JSON.parse(await ghAsync("pr", "list", "-R", repo, "--json", "number,title,body,author,url,createdAt,updatedAt,additions,deletions,changedFiles,headRefName,headRefOid,isDraft,labels,baseRefName,reviewRequests,latestReviews", "--limit", "200")));
  } catch (e) {
    if (strict) throw e;
    return [];
  }
}
export async function mergedPrs(repo: string): Promise<PullRequest[]> {
  if (isForgeRepo(repo)) return forgeOf(repo).mergedPrs(repo);
  if (!REPO_RE.test(repo)) throw new Error(`Not an owner/name: ${repo}`);
  return ghPrRows(JSON.parse(await ghAsync("pr", "list", "-R", repo, "--state", "merged", "--json", "number,title,url,author,createdAt,updatedAt,mergedAt,isDraft,baseRefName,headRefName,reviews", "--limit", String(MERGED_MAX))));
}
type GhReview = { author?: { login?: string } | null; state?: string; submittedAt?: string; body?: string };
export function ghPrRows(rows: unknown): PullRequest[] {
  if (!Array.isArray(rows)) return [];
  return rows.filter((r): r is Record<string, unknown> => !!r && typeof r === "object").map((row) => {
    const { reviewRequests, latestReviews, reviews, ...pr } = row;
    const out = pr as unknown as PullRequest;
    const author = String((pr.author as { login?: string } | undefined)?.login || "").toLowerCase();
    if (Array.isArray(reviewRequests)) {
      out.reviewRequests = [...new Set((reviewRequests as { login?: unknown; slug?: unknown; name?: unknown }[]).map((x) => String(x?.login || x?.slug || x?.name || "")).filter(Boolean))];
    }
    const list = Array.isArray(reviews) ? reviews : Array.isArray(latestReviews) ? latestReviews : null;
    if (list) {
      const done = (list as GhReview[]).filter((v) => v && v.state !== "PENDING" && v.author?.login && v.author.login.toLowerCase() !== author && !ownReview(v.body));
      out.reviewedBy = [...new Set(done.map((v) => String(v.author?.login)))];
      const first = done.map((v) => Date.parse(String(v.submittedAt || ""))).filter(Number.isFinite).sort((a, b) => a - b)[0];
      if (first !== undefined && list === reviews) out.firstReviewAt = new Date(first).toISOString();
    }
    return out;
  });
}

export async function prFetchSource(pr: { url: string; number: number; headRepo?: string; headRefName?: string }): Promise<GitFetch> {
  const parsed = parsePrUrl(pr.url);
  if (!parsed) throw new Error("Not a pull request URL");
  const { repo, number } = parsed;
  if (isForgeRepo(repo)) return forgeOf(repo).fetchSource(repo, number, { headRepo: pr.headRepo, headRefName: pr.headRefName });
  if (!REPO_RE.test(repo)) throw new Error(`Not an owner/name: ${repo}`);
  const token = (await appInstallationToken(repo).catch(() => ""))
    || savedGithubToken || process.env.GH_TOKEN || process.env.GITHUB_TOKEN
    || (await ghCliToken());
  return { url: `https://github.com/${repo}.git`, header: token ? `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}` : "", ref: `refs/pull/${number}/head` };
}
export async function ghApi<T = unknown>(repo: string, method: string, path: string, body?: unknown): Promise<T> {
  if (!REPO_RE.test(repo) || isForgeRepo(repo) || !path.startsWith(`repos/${repo}/`) || path.split(/[/?]/).some((x) => x === "." || x === "..")) throw new Error("Invalid GitHub API path");
  let dir = "";
  try {
    const args = ["api", "-X", method, path, "-H", "Accept: application/vnd.github+json"];
    if (body !== undefined) {
      dir = mkdtempSync(join(tmpdir(), "codeotter-gh-"));
      writeFileSync(join(dir, "body.json"), JSON.stringify(body));
      args.push("--input", join(dir, "body.json"));
    }
    const out = await ghAsApp(repo, args);
    return (out.trim() ? JSON.parse(out) : null) as T;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}
// <github-stacked>
interface GhPull { number: number; html_url?: string; head?: { ref?: string; repo?: { full_name?: string } | null }; base?: { ref?: string; repo?: { full_name?: string } } }
const ghEnc = (s: string) => s.split("/").map(encodeURIComponent).join("/");
export const githubStacked: StackedOps = {
  async fork(repo, n) {
    const p = await ghApi<GhPull>(repo, "GET", `repos/${repo}/pulls/${n}`);
    return !p.head?.repo?.full_name || p.head.repo.full_name.toLowerCase() !== repo.toLowerCase();
  },
  async findFixPr(repo, base, prefix) {
    const rows = await ghApi<GhPull[]>(repo, "GET", `repos/${repo}/pulls?state=open&base=${encodeURIComponent(base)}&per_page=100`);
    const p = (Array.isArray(rows) ? rows : []).find((x) => x.base?.ref === base && String(x.head?.ref || "").startsWith(prefix) && FIX_BRANCH_RE.test(String(x.head?.ref)) && x.head?.repo?.full_name?.toLowerCase() === repo.toLowerCase());
    return p ? { number: p.number, url: p.html_url || `https://github.com/${repo}/pull/${p.number}`, branch: String(p.head?.ref) } : null;
  },
  async commit(repo, c) {
    if (!/^[0-9a-f]{40}$/i.test(c.headSha) || !FIX_BRANCH_RE.test(c.branch)) throw new Error("Invalid head commit or branch");
    const head = await ghApi<{ tree?: { sha?: string } }>(repo, "GET", `repos/${repo}/git/commits/${c.headSha}`);
    const treeSha = String(head?.tree?.sha || "");
    if (!/^[0-9a-f]{40}$/i.test(treeSha)) throw new Error("Could not read the head commit");
    const full = await ghApi<{ tree?: { path?: string; mode?: string }[] }>(repo, "GET", `repos/${repo}/git/trees/${treeSha}?recursive=1`).catch(() => null);
    const modes = new Map((full?.tree || []).map((x) => [String(x.path), String(x.mode)]));
    const tree = await ghApi<{ sha?: string }>(repo, "POST", `repos/${repo}/git/trees`, {
      base_tree: treeSha,
      tree: c.files.map((x) => ({ path: x.path, mode: modes.get(x.path) === "100755" ? "100755" : "100644", type: "blob", content: x.content })),
    });
    const made = await ghApi<{ sha?: string }>(repo, "POST", `repos/${repo}/git/commits`, { message: c.message, tree: tree?.sha, parents: [c.headSha] });
    if (!made?.sha) throw new Error("GitHub did not create the fix commit");
    try {
      await ghApi(repo, "PATCH", `repos/${repo}/git/refs/heads/${ghEnc(c.branch)}`, { sha: made.sha, force: true });
    } catch {
      await ghApi(repo, "POST", `repos/${repo}/git/refs`, { ref: `refs/heads/${c.branch}`, sha: made.sha });
    }
  },
  async openPr(repo, o) {
    const p = await ghApi<GhPull>(repo, "POST", `repos/${repo}/pulls`, { title: o.title, head: o.branch, base: o.base, body: o.body });
    return { number: p.number, url: p.html_url || `https://github.com/${repo}/pull/${p.number}`, branch: o.branch };
  },
  editPr: (repo, n, o) => ghApi(repo, "PATCH", `repos/${repo}/pulls/${n}`, { title: o.title, body: o.body }),
};
// </github-stacked>
