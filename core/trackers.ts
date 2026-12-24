// Jira, Linear and GitHub Projects tickets as linked issues.
import { store } from "./store.net.ts";
import { guardedFetch } from "./outbound.net.ts";
import type { OutboundKey } from "./outbound.net.ts";
import { ghAsync } from "./git.ts";
import { OWNER_RE, REPO_RE } from "./config.ts";
import type { LinkedIssue } from "./context.ts";

export interface JiraSetting { url: string; email: string; token: string; projects: string[] }
export interface LinearSetting { apiKey: string; teams: string[] }
export interface GithubProjectsSetting { token: string; projects: string[] }
export interface TrackerSettings { jira?: Partial<JiraSetting>; linear?: Partial<LinearSetting>; github?: Partial<GithubProjectsSetting> }
export type Tracker = "jira" | "linear" | "github";
export interface TicketRef { tracker: Tracker; key: string; project?: string; item?: number }
export interface TicketSource { title?: string; body?: string | null; headRefName?: string }

export const LINEAR_API = "https://api.linear.app/graphql";
export const GITHUB_GRAPHQL = "https://api.github.com/graphql";
const MAX_TICKETS = 3;
const TIMEOUT_MS = 15000;
const CACHE_MS = 5 * 60 * 1000;
export const TRACKER_KEY_RE = /^[A-Z][A-Z0-9]{1,9}$/;
const KEY_RE = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{1,9})-([1-9]\d{0,6})(?![A-Za-z0-9])/g;
const LINEAR_URL_RE = /https:\/\/linear\.app\/[\w-]+\/issue\/([A-Za-z][A-Za-z0-9]{1,9}-[1-9]\d{0,6})\b/g;
const PROJECT_ITEM_RE = /https:\/\/github\.com\/(?:orgs|users)\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/projects\/([1-9]\d{0,6})(?:\/views\/\d{1,6})?\?[^\s)>\]"']*?\bitemId=([1-9]\d{0,14})(?!\w)/g;
const PROJECT_RE = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([1-9]\d{0,6})$/;

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export function trackerKeys(value: unknown): string[] {
  const list = Array.isArray(value) ? value.map(String) : String(value ?? "").split(/[\s,]+/);
  const keys = [...new Set(list.map((k) => k.trim().toUpperCase()).filter(Boolean))];
  for (const k of keys) if (!TRACKER_KEY_RE.test(k)) throw new Error(`Not a project or team key: ${k}`);
  return keys;
}

export function githubProjects(value: unknown): string[] {
  const list = Array.isArray(value) ? value.map(String) : String(value ?? "").split(/[\s,]+/);
  const out = [...new Set(list.map((p) => p.trim().replace(/^@/, "").toLowerCase()).filter(Boolean))];
  for (const p of out) if (!PROJECT_RE.test(p) || !OWNER_RE.test(p.split("/")[0])) throw new Error(`Not an owner/number project: ${p}`);
  return out;
}

export function jiraBase(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const u = new URL(raw);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.search || u.hash) {
    throw new Error("Jira URL must be an HTTP(S) address without credentials, query or fragment");
  }
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

export function ticketRefs(pr: TicketSource | null | undefined, s: TrackerSettings): TicketRef[] {
  const jira = new Set(jiraReady(s.jira) ? s.jira?.projects || [] : []);
  const linear = new Set(linearReady(s.linear) ? s.linear?.teams || [] : []);
  const projects = new Set(githubReady(s.github) ? s.github.projects : []);
  const out: TicketRef[] = [];
  const add = (tracker: Tracker, key: string, extra: Pick<TicketRef, "project" | "item"> = {}) => {
    if (out.length < MAX_TICKETS && !out.some((r) => r.tracker === tracker && r.key === key)) out.push({ tracker, key, ...extra });
  };
  const scan = (text: string, anyCase: boolean) => {
    for (const m of text.matchAll(PROJECT_ITEM_RE)) {
      const project = `${m[1].toLowerCase()}/${m[2]}`;
      if (projects.has(project)) add("github", `ITEM-${m[3]}`, { project, item: Number(m[3]) });
    }
    if (linearReady(s.linear)) for (const m of text.matchAll(LINEAR_URL_RE)) add("linear", m[1].toUpperCase());
    for (const m of text.matchAll(KEY_RE)) {
      if (!anyCase && m[1] !== m[1].toUpperCase()) continue;
      const project = m[1].toUpperCase();
      const key = `${project}-${m[2]}`;
      if (jira.has(project)) add("jira", key);
      else if (linear.has(project)) add("linear", key);
    }
  };
  scan(String(pr?.title || ""), false);
  scan(String(pr?.headRefName || ""), true);
  scan(String(pr?.body || ""), false);
  return out;
}

const jiraReady = (j: Partial<JiraSetting> | undefined): j is Partial<JiraSetting> & { url: string; token: string } => !!(j?.url && j.token);
const githubReady = (g: Partial<GithubProjectsSetting> | undefined): g is Partial<GithubProjectsSetting> & { projects: string[] } => !!g?.projects?.length;
const linearReady = (l: Partial<LinearSetting> | undefined): l is Partial<LinearSetting> & { apiKey: string } => !!l?.apiKey;

export function adfToText(node: unknown): string {
  const walk = (n: unknown, depth: number): string => {
    if (typeof n === "string") return n;
    if (!isObj(n) || depth > 40) return "";
    const kids = Array.isArray(n.content) ? n.content : [];
    const inner = (sep = "") => kids.map((k) => walk(k, depth + 1)).join(sep);
    const attrs = isObj(n.attrs) ? n.attrs : {};
    switch (n.type) {
      case "text": return str(n.text);
      case "hardBreak": return "\n";
      case "mention": case "emoji": case "status": return str(attrs.text) || str(attrs.shortName);
      case "inlineCard": case "blockCard": return str(attrs.url);
      case "paragraph": case "heading": return `${inner()}\n`;
      case "codeBlock": return `\`\`\`\n${inner()}\n\`\`\`\n`;
      case "bulletList": case "orderedList": return inner();
      case "listItem": return `- ${inner().trim().replace(/\n/g, "\n  ")}\n`;
      case "rule": return "---\n";
      case "tableRow": return `${kids.map((k) => walk(k, depth + 1).trim()).join(" | ")}\n`;
      default: return inner();
    }
  };
  return walk(node, 0).replace(/\n{3,}/g, "\n\n").trim();
}

async function call(url: string, init: RequestInit, key: OutboundKey = `tracker:${new URL(url).host}`, label = new URL(url).host): Promise<unknown> {
  const res = await guardedFetch(key, label, url, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status >= 300 && res.status < 400) throw new Error(`${new URL(url).host} answered with a redirect; set the address it redirects to`);
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} returned ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`), { status: res.status });
  try { return JSON.parse(text) as unknown; } catch { throw new Error(`${new URL(url).host} returned a non-JSON answer`); }
}

function jiraRequest(j: Partial<JiraSetting> & { url: string; token: string }, path: string): Promise<unknown> {
  const cloud = !!j.email;
  const auth = cloud ? `Basic ${Buffer.from(`${j.email}:${j.token}`).toString("base64")}` : `Bearer ${j.token}`;
  return call(`${jiraBase(j.url)}/rest/api/${cloud ? 3 : 2}/${path}`, { headers: { authorization: auth, accept: "application/json" } });
}
const richText = (v: unknown): string => (typeof v === "string" ? v.trim() : isObj(v) ? adfToText(v) : "");
const ticketBody = (criteria: string, description: string) => [criteria && `Acceptance criteria:\n${criteria}`, description].filter(Boolean).join("\n\n").slice(0, 4000);

export async function fetchJiraTicket(j: Partial<JiraSetting>, key: string): Promise<LinkedIssue | null> {
  if (!jiraReady(j) || !/^[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6}$/.test(key)) return null;
  const raw = await jiraRequest(j, `issue/${encodeURIComponent(key)}?fields=*navigable&expand=names`);
  if (!isObj(raw) || !isObj(raw.fields)) return null;
  const f = raw.fields;
  const names = isObj(raw.names) ? raw.names : {};
  const criteria = Object.entries(names).filter(([, n]) => /acceptance\s*criteria/i.test(str(n))).map(([id]) => richText(f[id])).filter(Boolean).join("\n");
  const issueKey = str(raw.key) || key;
  return {
    number: Number(issueKey.split("-")[1]) || 0,
    key: issueKey,
    repo: "jira",
    title: str(f.summary).trim().slice(0, 300),
    body: ticketBody(criteria, richText(f.description)),
    state: (isObj(f.status) ? str(f.status.name) : "").toUpperCase() || "OPEN",
    url: `${jiraBase(j.url)}/browse/${encodeURIComponent(issueKey)}`,
    labels: (Array.isArray(f.labels) ? f.labels : []).map(str).filter(Boolean).slice(0, 12),
  };
}

function linearRequest(l: Partial<LinearSetting> & { apiKey: string }, query: string, variables: Record<string, unknown> = {}): Promise<unknown> {
  return call(LINEAR_API, { method: "POST", headers: { authorization: l.apiKey, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ query, variables }) });
}
const linearData = (raw: unknown): Record<string, unknown> => {
  if (!isObj(raw)) throw new Error("Linear returned no data");
  if (Array.isArray(raw.errors) && raw.errors.length) throw new Error(`Linear: ${str(isObj(raw.errors[0]) ? raw.errors[0].message : "") || "query failed"}`);
  return isObj(raw.data) ? raw.data : {};
};

export async function fetchLinearTicket(l: Partial<LinearSetting>, key: string): Promise<LinkedIssue | null> {
  if (!linearReady(l) || !/^[A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6}$/.test(key)) return null;
  const data = linearData(await linearRequest(l, "query Ticket($id: String!) { issue(id: $id) { identifier title description url state { name } labels { nodes { name } } } }", { id: key }));
  const i = data.issue;
  if (!isObj(i)) return null;
  const identifier = str(i.identifier) || key;
  const url = str(i.url);
  const description = str(i.description).trim();
  const criteria = (description.match(/(?:^|\n)#{1,6}\s*acceptance criteria\s*\n([\s\S]*?)(?=\n#{1,6}\s|$)/i) || [])[1]?.trim() || "";
  return {
    number: Number(identifier.split("-")[1]) || 0,
    key: identifier,
    repo: "linear",
    title: str(i.title).trim().slice(0, 300),
    body: ticketBody(criteria, description),
    state: (isObj(i.state) ? str(i.state.name) : "").toUpperCase() || "OPEN",
    url: url.startsWith("https://linear.app/") ? url : "",
    labels: (isObj(i.labels) && Array.isArray(i.labels.nodes) ? i.labels.nodes : []).map((n) => (isObj(n) ? str(n.name) : "")).filter(Boolean).slice(0, 12),
  };
}

const FIELD_VALUES = `fieldValues(first: 30) { nodes { __typename
  ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2FieldCommon { name } } }
  ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2FieldCommon { name } } }
  ... on ProjectV2ItemFieldIterationValue { title field { ... on ProjectV2FieldCommon { name } } }
  ... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2FieldCommon { name } } }
  ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { name } } } } }`;
const PROJECT_OF = "project { number title url owner { ... on Organization { login } ... on User { login } } }";
const ISSUE_ITEMS = `query IssueItems($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { issue(number: $number) { projectItems(first: 20) { nodes { ${PROJECT_OF} ${FIELD_VALUES} } } } } }`;
const ITEM_IDS = "query ItemIds($login: String!, $number: Int!, $after: String) { repositoryOwner(login: $login) { ... on ProjectV2Owner { projectV2(number: $number) { items(first: 100, after: $after) { nodes { id databaseId } pageInfo { hasNextPage endCursor } } } } } }";
const ITEM = `query Item($id: ID!) { node(id: $id) { ... on ProjectV2Item { databaseId ${PROJECT_OF} ${FIELD_VALUES} content { __typename
  ... on DraftIssue { title body }
  ... on Issue { number title body state url repository { nameWithOwner } labels(first: 12) { nodes { name } } } } } } }`;
const MAX_ITEM_PAGES = 10;
type GqlVars = Record<string, string | number | null>;

async function githubGraphql(g: Partial<GithubProjectsSetting>, query: string, variables: GqlVars): Promise<Record<string, unknown>> {
  const raw = g.token
    ? await call(GITHUB_GRAPHQL, { method: "POST", headers: { authorization: `Bearer ${g.token}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ query, variables }) }, "github:projects", "GitHub")
    : JSON.parse(await ghAsync(["api", "graphql", "-f", `query=${query}`, ...Object.entries(variables).filter(([, v]) => v !== null).flatMap(([k, v]) => [typeof v === "number" ? "-F" : "-f", `${k}=${v}`])])) as unknown;
  if (!isObj(raw)) throw new Error("GitHub returned no data");
  if (Array.isArray(raw.errors) && raw.errors.length) throw new Error(`GitHub: ${str(isObj(raw.errors[0]) ? raw.errors[0].message : "") || "query failed"}`);
  return isObj(raw.data) ? raw.data : {};
}

export interface ProjectFields { project: string; title: string; url: string; status: string; criteria: string; line: string }
function projectFields(item: Record<string, unknown>): ProjectFields | null {
  const p = isObj(item.project) ? item.project : {};
  const owner = isObj(p.owner) ? str(p.owner.login).toLowerCase() : "";
  if (!owner || typeof p.number !== "number") return null;
  const values = isObj(item.fieldValues) && Array.isArray(item.fieldValues.nodes) ? item.fieldValues.nodes : [];
  const parts: string[] = [];
  const criteria: string[] = [];
  let status = "";
  for (const v of values) {
    if (!isObj(v) || !isObj(v.field)) continue;
    const name = str(v.field.name).trim().slice(0, 60);
    const value = (str(v.text) || str(v.name) || str(v.title) || str(v.date) || (typeof v.number === "number" ? String(v.number) : "")).trim();
    if (!name || !value || name === "Title") continue;
    if (/acceptance\s*criteria/i.test(name)) criteria.push(value);
    else parts.push(`${name}: ${value.slice(0, 300)}`);
    if (/^status$/i.test(name)) status = value;
  }
  const title = str(p.title).trim().slice(0, 120);
  const url = str(p.url);
  return { project: `${owner}/${p.number}`, title, url: url.startsWith("https://github.com/") ? url : "", status, criteria: criteria.join("\n"), line: parts.length ? `Project ${title || `${owner}/${p.number}`}: ${parts.join(" · ")}` : "" };
}
const withFields = (f: ProjectFields[], description: string) => ticketBody(f.map((x) => x.criteria).filter(Boolean).join("\n"), [...f.map((x) => x.line).filter(Boolean), description].filter(Boolean).join("\n\n"));

/** Fields of a GitHub issue's items on the configured projects only. */
export async function githubIssueProjectFields(g: Partial<GithubProjectsSetting> | undefined, repo: string, number: number): Promise<ProjectFields[]> {
  if (!githubReady(g) || !REPO_RE.test(repo) || repo.includes("~") || !Number.isInteger(number) || number <= 0) return [];
  const [owner, name] = repo.split("/");
  const data = await githubGraphql(g, ISSUE_ITEMS, { owner, name, number });
  const issue = isObj(data.repository) && isObj(data.repository.issue) ? data.repository.issue : {};
  const nodes = isObj(issue.projectItems) && Array.isArray(issue.projectItems.nodes) ? issue.projectItems.nodes : [];
  return nodes.map((n) => (isObj(n) ? projectFields(n) : null)).filter((f): f is ProjectFields => !!f && g.projects.includes(f.project));
}

export async function withProjectFields(issue: LinkedIssue, settings?: TrackerSettings): Promise<LinkedIssue> {
  const g = (settings || await trackerSettings()).github;
  if (!githubReady(g) || issue.key) return issue;
  const id = `fields:${issue.repo}#${issue.number}`;
  const hit = fieldCache.get(id);
  try {
    const f = hit && Date.now() - hit.at < CACHE_MS ? hit.value : await githubIssueProjectFields(g, issue.repo, issue.number);
    fieldCache.set(id, { at: Date.now(), value: f });
    return f.length ? { ...issue, body: withFields(f, issue.body) } : issue;
  } catch (e) {
    console.warn(`[trackers] ${issue.repo}#${issue.number} project fields: ${e instanceof Error ? e.message : String(e)}`);
    return issue;
  }
}

export async function fetchGithubProjectItem(g: Partial<GithubProjectsSetting>, project: string, item: number): Promise<LinkedIssue | null> {
  if (!githubReady(g) || !g.projects.includes(project) || !Number.isInteger(item) || item <= 0) return null;
  const [login, num] = project.split("/");
  let after: string | null = null;
  let nodeId = "";
  for (let page = 0; page < MAX_ITEM_PAGES && !nodeId; page++) {
    const data = await githubGraphql(g, ITEM_IDS, { login, number: Number(num), after });
    const p = isObj(data.repositoryOwner) && isObj(data.repositoryOwner.projectV2) ? data.repositoryOwner.projectV2 : null;
    if (!p) return null;
    const items = isObj(p.items) ? p.items : {};
    nodeId = str((Array.isArray(items.nodes) ? items.nodes : []).filter(isObj).find((n) => n.databaseId === item)?.id);
    const info = isObj(items.pageInfo) ? items.pageInfo : {};
    if (!info.hasNextPage || !str(info.endCursor)) break;
    after = str(info.endCursor);
  }
  if (!nodeId) return null;
  const data = await githubGraphql(g, ITEM, { id: nodeId });
  const node = isObj(data.node) ? data.node : null;
  const fields = node && projectFields(node);
  if (!node || !fields || fields.project !== project || !isObj(node.content)) return null;
  const c = node.content;
  const repo = isObj(c.repository) ? str(c.repository.nameWithOwner) : "";
  const url = str(c.url);
  const base = { title: str(c.title).trim().slice(0, 300), body: withFields([fields], str(c.body).trim().slice(0, 1200)) };
  if (c.__typename === "DraftIssue") {
    return { number: item, key: `ITEM-${item}`, repo: "github-project", ...base, state: (fields.status || "draft").toUpperCase(), url: fields.url ? `${fields.url}?pane=issue&itemId=${item}` : "", labels: [] };
  }
  if (!REPO_RE.test(repo) || typeof c.number !== "number") return null;
  return {
    number: c.number,
    repo,
    ...base,
    state: str(c.state).toUpperCase() || "OPEN",
    url: url.startsWith("https://github.com/") ? url : "",
    labels: (isObj(c.labels) && Array.isArray(c.labels.nodes) ? c.labels.nodes : []).map((n) => (isObj(n) ? str(n.name) : "")).filter(Boolean).slice(0, 12),
  };
}

const cache = new Map<string, { at: number; value: LinkedIssue | null }>();
const fieldCache = new Map<string, { at: number; value: ProjectFields[] }>();
export const clearTicketCache = () => { cache.clear(); fieldCache.clear(); };

export async function trackerSettings(): Promise<TrackerSettings> {
  const s = await store.getSetting("issueTrackers");
  return isObj(s) ? s : {};
}

export async function linkedTickets(pr: TicketSource | null | undefined, settings?: TrackerSettings): Promise<LinkedIssue[]> {
  const s = settings || await trackerSettings();
  const refs = ticketRefs(pr, s);
  const list = await Promise.all(refs.map(async ({ tracker, key, project, item }) => {
    const id = `${tracker}:${tracker === "jira" ? s.jira?.url : tracker === "github" ? project : ""}:${key}`;
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    try {
      const value = tracker === "jira" ? await fetchJiraTicket(s.jira || {}, key)
        : tracker === "github" ? await fetchGithubProjectItem(s.github || {}, project || "", item || 0)
        : await fetchLinearTicket(s.linear || {}, key);
      cache.set(id, { at: Date.now(), value });
      return value;
    } catch (e) {
      if (isObj(e) && (e.status === 404 || e.status === 403)) cache.set(id, { at: Date.now(), value: null });
      console.warn(`[trackers] ${key}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }));
  return list.filter((x): x is LinkedIssue => !!x);
}

export async function testJira(s: TrackerSettings): Promise<string> {
  if (!jiraReady(s.jira)) throw new Error("Set the Jira URL and token first");
  const me = await jiraRequest(s.jira, "myself");
  const name = isObj(me) ? str(me.displayName) || str(me.emailAddress) || str(me.name) : "";
  return `Connected to Jira${name ? ` as ${name}` : ""}`;
}
export async function testLinear(s: TrackerSettings): Promise<string> {
  if (!linearReady(s.linear)) throw new Error("Set the Linear API key first");
  const data = linearData(await linearRequest(s.linear, "query { viewer { name email } }"));
  const v = isObj(data.viewer) ? data.viewer : {};
  return `Connected to Linear${str(v.name) ? ` as ${str(v.name)}` : ""}`;
}
export async function testGithubProjects(s: TrackerSettings): Promise<string> {
  if (!githubReady(s.github)) throw new Error("Add a project first");
  const g = s.github;
  const viewer = await githubGraphql(g, "query { viewer { login } }", {});
  const login = isObj(viewer.viewer) ? str(viewer.viewer.login) : "";
  const titles: string[] = [];
  for (const project of g.projects) {
    const [owner, number] = project.split("/");
    const data = await githubGraphql(g, "query Project($login: String!, $number: Int!) { repositoryOwner(login: $login) { ... on ProjectV2Owner { projectV2(number: $number) { title } } } }", { login: owner, number: Number(number) });
    const p = isObj(data.repositoryOwner) && isObj(data.repositoryOwner.projectV2) ? data.repositoryOwner.projectV2 : null;
    if (!p) throw new Error(`Cannot read project ${project}`);
    titles.push(`${str(p.title) || project} (${project})`);
  }
  return `Connected to GitHub${login ? ` as ${login}` : ""}: ${titles.join(", ")}`;
}
