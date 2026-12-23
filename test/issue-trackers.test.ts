// Jira, Linear and GitHub Projects tickets as linked issues.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

test("issue trackers", async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "codeotter-trackers-"));
  Object.assign(process.env, { CODEOTTER_HOME: home, PATH: dirname(process.execPath), CODEOTTER_UPDATE_CHECK: "0" });
  delete process.env.PB_URL;
  const realFetch = globalThis.fetch;
  type Sent = { url: string; auth: string; redirect?: RequestInit["redirect"]; body?: string };
  let sent: Sent[] = [];
  let reply: (url: string, body: string | undefined) => Response = (url) => { throw new Error(`unexpected fetch ${url}`); };
  globalThis.fetch = async (url: string | URL | Request, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? init.body : undefined;
    sent.push({ url: String(url), auth: String((init.headers as Record<string, string> | undefined)?.authorization || ""), redirect: init.redirect, body });
    return reply(String(url), body);
  };
  ctx.after(() => { globalThis.fetch = realFetch; rmSync(home, { recursive: true, force: true }); });
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });

  const { ticketRefs, adfToText, fetchJiraTicket, fetchLinearTicket, fetchGithubProjectItem, githubIssueProjectFields, withProjectFields, githubProjects, linkedTickets, clearTicketCache, trackerKeys, jiraBase } = await import("../core/trackers.ts");
  const { fetchLinkedIssues, issueLabel } = await import("../core/context.ts");
  const { SETTINGS_PAGES } = await import("../core/settings-pages.ts");
  const { store } = await import("../core/store.net.ts");

  const jira = { url: "https://acme.atlassian.net", email: "dev@acme.test", token: "jira-secret", projects: ["ABC", "OPS"] };
  const linear = { apiKey: "lin_api_secret", teams: ["ENG"] };
  const s = { jira, linear };

  assert.deepEqual(ticketRefs({ title: "ABC-123: fix login", body: "Uses UTF-8 and SHA-256 per ISO-8601, see RFC-7231 and COVID-19." }, s), [{ tracker: "jira", key: "ABC-123" }]);
  assert.deepEqual(ticketRefs({ title: "Use UTF-8 everywhere", body: "SHA-256 digests, x86-64 builds, GPT-4 notes" }, s), []);
  assert.deepEqual(ticketRefs({ headRefName: "feature/abc-42-login" }, s), [{ tracker: "jira", key: "ABC-42" }]);
  assert.deepEqual(ticketRefs({ headRefName: "dharmesh/eng-7-cache" }, s), [{ tracker: "linear", key: "ENG-7" }]);
  assert.deepEqual(ticketRefs({ title: "abc-123 ZABC-1 ABC-0123 ABC-12x" }, s), []);
  assert.deepEqual(ticketRefs({ body: "Closes https://linear.app/acme/issue/DES-9/new-header" }, s), [{ tracker: "linear", key: "DES-9" }]);
  assert.deepEqual(ticketRefs({ title: "ABC-1 ABC-1 OPS-2 ENG-3 ABC-4" }, s).map((r) => r.key), ["ABC-1", "OPS-2", "ENG-3"]);
  assert.deepEqual(ticketRefs({ title: "ABC-1", body: "https://linear.app/acme/issue/ENG-1" }, {}), []);
  assert.deepEqual(ticketRefs({ title: "ABC-1" }, { jira: { projects: ["ABC"] } }), []);
  assert.deepEqual(trackerKeys("abc, Ops  eng"), ["ABC", "OPS", "ENG"]);
  assert.throws(() => trackerKeys("A"), /Not a project or team key/);
  assert.throws(() => trackerKeys("AB-1"), /Not a project or team key/);
  assert.equal(jiraBase("https://jira.acme.test/jira/"), "https://jira.acme.test/jira");
  assert.throws(() => jiraBase("https://user:pw@jira.acme.test"), /without credentials/);
  assert.throws(() => jiraBase("ftp://jira.acme.test"), /HTTP\(S\)/);
  ctx.diagnostic("ticket keys match configured projects and teams only; no false hits on UTF-8, SHA-256 and similar");

  const adf = { type: "doc", version: 1, content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Goal" }] },
    { type: "paragraph", content: [{ type: "text", text: "Users sign in with " }, { type: "text", text: "SSO", marks: [{ type: "strong" }] }, { type: "hardBreak" }, { type: "mention", attrs: { text: "@Ana" } }] },
    { type: "bulletList", content: [
      { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Redirects to the IdP" }] }] },
      { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Rejects expired tokens" }] }] },
    ] },
    { type: "codeBlock", content: [{ type: "text", text: "login()" }] },
    { type: "unknownBlock", content: [{ type: "paragraph", content: [{ type: "text", text: "kept" }] }] },
  ] };
  assert.equal(adfToText(adf), "Goal\nUsers sign in with SSO\n@Ana\n- Redirects to the IdP\n- Rejects expired tokens\n```\nlogin()\n```\nkept");
  assert.equal(adfToText(null), "");
  assert.equal(adfToText({ type: "text", text: 5 }), "");
  ctx.diagnostic("ADF converts to text: headings, paragraphs, lists, mentions, code; malformed nodes are empty");

  reply = (url) => (url.startsWith("https://acme.atlassian.net/rest/api/3/issue/ABC-123?")
    ? json({ key: "ABC-123", names: { summary: "Summary", customfield_10035: "Acceptance Criteria" }, fields: { summary: "SSO login", description: adf, status: { name: "In Progress" }, labels: ["auth", 7], customfield_10035: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Given SSO, user lands on home" }] }] } } })
    : new Response("no", { status: 404 }));
  const t = await fetchJiraTicket(jira, "ABC-123");
  assert.ok(t);
  assert.equal(t.key, "ABC-123");
  assert.equal(t.number, 123);
  assert.equal(t.repo, "jira");
  assert.equal(t.title, "SSO login");
  assert.equal(t.state, "IN PROGRESS");
  assert.equal(t.url, "https://acme.atlassian.net/browse/ABC-123");
  assert.deepEqual(t.labels, ["auth"]);
  assert.match(t.body, /^Acceptance criteria:\nGiven SSO, user lands on home\n\nGoal\n/);
  assert.equal(issueLabel(t), "ABC-123");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].auth, `Basic ${Buffer.from("dev@acme.test:jira-secret").toString("base64")}`);
  assert.equal(sent[0].redirect, "manual");
  sent = [];
  reply = (url) => (url.startsWith("https://jira.acme.test/jira/rest/api/2/issue/OPS-9?") ? json({ key: "OPS-9", fields: { summary: "Rotate keys", description: "h2. Steps\n* rotate" } }) : new Response("no", { status: 404 }));
  const dc = await fetchJiraTicket({ url: "https://jira.acme.test/jira", token: "pat", projects: ["OPS"] }, "OPS-9");
  assert.equal(dc?.body, "h2. Steps\n* rotate");
  assert.equal(dc?.state, "OPEN");
  assert.equal(sent[0].auth, "Bearer pat");
  reply = () => new Response(null, { status: 302, headers: { location: "https://evil.test/" } });
  await assert.rejects(fetchJiraTicket(jira, "ABC-1"), /redirect/);
  sent = [];
  assert.equal(await fetchJiraTicket(jira, "ABC-1/../../x"), null);
  assert.equal(sent.length, 0);
  ctx.diagnostic("Jira Cloud and Data Center fetchers: auth scheme, API version, criteria field, redirects refused");

  sent = [];
  reply = (url, body) => {
    assert.equal(url, "https://api.linear.app/graphql");
    assert.deepEqual(JSON.parse(String(body)).variables, { id: "ENG-7" });
    return json({ data: { issue: { identifier: "ENG-7", title: "Cache tokens", description: "Why\n\n## Acceptance criteria\n- cached 5 min\n- cleared on logout\n\n## Notes\nnone", url: "https://linear.app/acme/issue/ENG-7/cache-tokens", state: { name: "Todo" }, labels: { nodes: [{ name: "backend" }, null] } } } });
  };
  const l = await fetchLinearTicket(linear, "ENG-7");
  assert.equal(l?.key, "ENG-7");
  assert.equal(l?.repo, "linear");
  assert.equal(l?.state, "TODO");
  assert.equal(l?.url, "https://linear.app/acme/issue/ENG-7/cache-tokens");
  assert.deepEqual(l?.labels, ["backend"]);
  assert.match(String(l?.body), /^Acceptance criteria:\n- cached 5 min\n- cleared on logout\n\nWhy/);
  assert.equal(sent[0].auth, "lin_api_secret");
  assert.equal(sent[0].redirect, "manual");
  reply = () => json({ data: { issue: { identifier: "ENG-8", title: "x", url: "https://evil.test/ENG-8" } } });
  assert.equal((await fetchLinearTicket(linear, "ENG-8"))?.url, "", "a non-Linear URL from the API is dropped");
  reply = () => json({ errors: [{ message: "Entity not found" }] });
  await assert.rejects(fetchLinearTicket(linear, "ENG-9"), /Entity not found/);
  ctx.diagnostic("Linear fetcher: GraphQL with the API key, criteria section, errors surfaced");

  clearTicketCache();
  sent = [];
  reply = (url) => {
    if (url.startsWith("https://acme.atlassian.net/rest/api/3/issue/ABC-5?")) return json({ key: "ABC-5", fields: { summary: "Five" } });
    if (url === "https://api.linear.app/graphql") return json({ data: { issue: { identifier: "ENG-6", title: "Six", url: "https://linear.app/acme/issue/ENG-6" } } });
    return new Response("missing", { status: 404 });
  };
  const pr = { title: "ABC-5 and ENG-6", headRefName: "abc-404-gone", body: "See https://evil.test/browse/ABC-5 and https://evil.test/rest/api/3/issue/OPS-1" };
  const got = await linkedTickets(pr, s);
  assert.deepEqual(got.map(issueLabel), ["ABC-5", "ENG-6"]);
  assert.ok(sent.length >= 3);
  for (const r of sent) assert.ok(r.url.startsWith("https://acme.atlassian.net/rest/api/") || r.url === "https://api.linear.app/graphql", `credentials sent to ${r.url}`);
  const before = sent.length;
  await linkedTickets(pr, s);
  assert.equal(sent.length, before, "tickets come from the cache on the next review");
  ctx.diagnostic("credentials only reach the configured Jira server and api.linear.app; tickets cached");

  const github = { token: "ghp_projects_secret", projects: ["acme/4"] };
  const itemUrl = "https://github.com/orgs/Acme/projects/4/views/2?pane=issue&itemId=5551";
  assert.deepEqual(ticketRefs({ body: `Spec: ${itemUrl}` }, { github }), [{ tracker: "github", key: "ITEM-5551", project: "acme/4", item: 5551 }]);
  assert.deepEqual(ticketRefs({ body: "https://github.com/users/acme/projects/4?itemId=7" }, { github }).map((r) => r.key), ["ITEM-7"]);
  assert.deepEqual(ticketRefs({ body: "https://github.com/orgs/other/projects/4?pane=issue&itemId=1 https://github.com/orgs/acme/projects/5?itemId=2" }, { github }), [], "only configured projects");
  assert.deepEqual(ticketRefs({ body: itemUrl }, { github: { token: "x", projects: [] } }), []);
  assert.deepEqual(ticketRefs({ body: "https://github.com/orgs/acme/projects/4?itemId=12a https://evil.test/orgs/acme/projects/4?itemId=3" }, { github }), []);
  assert.deepEqual(githubProjects("Acme/4, @octo/12  acme/4"), ["acme/4", "octo/12"]);
  assert.throws(() => githubProjects("acme/0"), /owner\/number/);
  assert.throws(() => githubProjects("acme/widgets"), /owner\/number/);
  assert.throws(() => githubProjects("-acme/4"), /owner\/number/);
  ctx.diagnostic("GitHub project item links match configured owner/number projects only");

  const fieldValues = (extra: unknown[] = []) => ({ nodes: [
    { __typename: "ProjectV2ItemFieldTextValue", text: "Ignored title", field: { name: "Title" } },
    { __typename: "ProjectV2ItemFieldSingleSelectValue", name: "In Progress", field: { name: "Status" } },
    { __typename: "ProjectV2ItemFieldSingleSelectValue", name: "P1", field: { name: "Priority" } },
    { __typename: "ProjectV2ItemFieldIterationValue", title: "Sprint 3", field: { name: "Iteration" } },
    { __typename: "ProjectV2ItemFieldNumberValue", number: 5, field: { name: "Estimate" } },
    { __typename: "ProjectV2ItemFieldDateValue", date: "2026-12-31", field: { name: "Target date" } },
    { __typename: "ProjectV2ItemFieldTextValue", text: "- exports CSV\n- under 2 s", field: { name: "Acceptance criteria" } },
    { __typename: "ProjectV2ItemFieldLabelValue" }, null, ...extra,
  ] });
  const roadmap = { number: 4, title: "Roadmap", url: "https://github.com/orgs/acme/projects/4", owner: { login: "Acme" } };
  const gql = (body: string | undefined) => JSON.parse(String(body)) as { query: string; variables: Record<string, unknown> };
  sent = [];
  reply = (url, body) => {
    assert.equal(url, "https://api.github.com/graphql");
    const q = gql(body);
    if (q.query.includes("IssueItems")) {
      assert.deepEqual(q.variables, { owner: "acme", name: "api", number: 12 });
      return json({ data: { repository: { issue: { projectItems: { nodes: [{ project: roadmap, fieldValues: fieldValues() }, { project: { number: 9, title: "Other", owner: { login: "acme" } }, fieldValues: fieldValues() }] } } } } });
    }
    if (q.query.includes("ItemIds")) {
      if (!q.variables.after) return json({ data: { repositoryOwner: { projectV2: { items: { nodes: [{ id: "PVTI_a", databaseId: 1 }], pageInfo: { hasNextPage: true, endCursor: "c1" } } } } } });
      assert.equal(q.variables.after, "c1");
      return json({ data: { repositoryOwner: { projectV2: { items: { nodes: [{ id: "PVTI_draft", databaseId: 5551 }, { id: "PVTI_issue", databaseId: 5552 }], pageInfo: { hasNextPage: false, endCursor: null } } } } } });
    }
    if (q.query.includes("query Item(")) {
      if (q.variables.id === "PVTI_draft") return json({ data: { node: { databaseId: 5551, project: roadmap, fieldValues: fieldValues(), content: { __typename: "DraftIssue", title: "CSV export", body: "Users export reports." } } } });
      if (q.variables.id === "PVTI_issue") return json({ data: { node: { databaseId: 5552, project: roadmap, fieldValues: { nodes: [] }, content: { __typename: "Issue", number: 12, title: "Login", body: "Fix login", state: "OPEN", url: "https://github.com/acme/api/issues/12", repository: { nameWithOwner: "acme/api" }, labels: { nodes: [{ name: "auth" }] } } } } });
    }
    return json({ errors: [{ message: "unexpected query" }] });
  };
  const fields = await githubIssueProjectFields(github, "acme/api", 12);
  assert.deepEqual(fields.map((f) => f.project), ["acme/4"], "fields of unconfigured projects are dropped");
  assert.equal(fields[0].line, "Project Roadmap: Status: In Progress · Priority: P1 · Iteration: Sprint 3 · Estimate: 5 · Target date: 2026-12-31");
  assert.equal(fields[0].criteria, "- exports CSV\n- under 2 s");
  assert.equal(sent[0].auth, "Bearer ghp_projects_secret");
  assert.equal(sent[0].redirect, "manual");
  assert.deepEqual(await githubIssueProjectFields(github, "gitea~acme/api", 12), [], "forge issues are not GitHub issues");
  const draft = await fetchGithubProjectItem(github, "acme/4", 5551);
  assert.equal(draft?.key, "ITEM-5551");
  assert.equal(draft?.repo, "github-project");
  assert.equal(draft?.title, "CSV export");
  assert.equal(draft?.state, "IN PROGRESS");
  assert.equal(draft?.url, "https://github.com/orgs/acme/projects/4?pane=issue&itemId=5551");
  assert.equal(draft?.body, "Acceptance criteria:\n- exports CSV\n- under 2 s\n\nProject Roadmap: Status: In Progress · Priority: P1 · Iteration: Sprint 3 · Estimate: 5 · Target date: 2026-12-31\n\nUsers export reports.");
  assert.equal(issueLabel(draft!), "ITEM-5551");
  const asIssue = await fetchGithubProjectItem(github, "acme/4", 5552);
  assert.deepEqual([asIssue?.key, asIssue?.repo, asIssue?.number, asIssue?.url, asIssue?.labels], [undefined, "acme/api", 12, "https://github.com/acme/api/issues/12", ["auth"]]);
  sent = [];
  assert.equal(await fetchGithubProjectItem(github, "acme/5", 5551), null);
  assert.equal(await fetchGithubProjectItem(github, "acme/4", 999), null);
  assert.ok(sent.every((r) => r.url === "https://api.github.com/graphql"));
  clearTicketCache();
  const base = { number: 12, repo: "acme/api", title: "Login", body: "Fix login", state: "OPEN", url: "https://github.com/acme/api/issues/12", labels: [] };
  const enriched = await withProjectFields(base, { github });
  assert.match(enriched.body, /^Acceptance criteria:\n- exports CSV\n- under 2 s\n\nProject Roadmap: Status: In Progress/);
  assert.match(enriched.body, /\n\nFix login$/);
  sent = [];
  await withProjectFields(base, { github });
  assert.equal(sent.length, 0, "project fields come from the cache");
  sent = [];
  assert.equal(await withProjectFields(base, {}), base);
  assert.equal(sent.length, 0, "no call without configured projects");
  reply = () => json({ errors: [{ message: "Resource not accessible by personal access token" }] });
  clearTicketCache();
  assert.deepEqual(await withProjectFields(base, { github }), base, "a GitHub error leaves the issue as it was");
  const noGh = await withProjectFields(base, { github: { projects: ["acme/4"] } });
  assert.deepEqual(noGh, base, "without a token and without gh the issue is unchanged");
  const { guarded, resetOutbound, setLimit } = await import("../core/outbound.net.ts");
  setLimit("github", { failures: 1, coolMs: 60_000 });
  resetOutbound();
  reply = () => json({ message: "down" }, 502);
  clearTicketCache();
  await fetchGithubProjectItem(github, "acme/4", 5551).catch(() => null);
  await assert.rejects(guarded("github:projects", "GitHub", async () => "ok"), /GitHub is failing/, "a project token call counts against its own credential's breaker");
  assert.equal(await guarded("github:token", "GitHub", async () => "ok"), "ok", "other GitHub credentials keep going");
  setLimit("github", null);
  resetOutbound();
  ctx.diagnostic("GitHub Projects: issue fields from configured projects, draft and issue items, errors leave the issue unchanged");

  const page = SETTINGS_PAGES.trackers;
  assert.equal(page.group, "admin");
  assert.equal(page.access, "admin");
  await page.save({ trackers: { rows: [{ id: "jira", edited: true, settings: { values: { url: "https://acme.atlassian.net/", email: "dev@acme.test", token: "jira-secret-9876", projects: "abc, ops" } } }] } });
  await page.save({ linear: { apiKey: "lin_api_key_1234", teams: "eng" } });
  const saved = await store.getSetting("issueTrackers");
  assert.deepEqual(saved, { jira: { url: "https://acme.atlassian.net", email: "dev@acme.test", token: "jira-secret-9876", projects: ["ABC", "OPS"] }, linear: { apiKey: "lin_api_key_1234", teams: ["ENG"] } });
  const loaded = JSON.stringify(await page.load());
  assert.ok(!loaded.includes("jira-secret-9876") && !loaded.includes("lin_api_key_1234"), "tokens are never sent back to the browser");
  assert.ok(loaded.includes("9876") && loaded.includes('"Status"'));
  await page.save({ jira: { url: "https://acme.atlassian.net", email: "dev@acme.test", token: "", projects: "ABC" } });
  assert.equal((await store.getSetting("issueTrackers"))?.jira?.token, "jira-secret-9876");
  await assert.rejects(page.save({ jira: { url: "https://other.atlassian.net", token: "" } }), /new Jira URL/);
  await assert.rejects(page.save({ jira: { url: "https://acme.atlassian.net", projects: "UTF-8" } }), /Not a project/);
  sent = [];
  reply = (url) => (url === "https://acme.atlassian.net/rest/api/3/myself" ? json({ displayName: "Dev" }) : url === "https://api.linear.app/graphql" ? json({ data: { viewer: { name: "Lin" } } }) : new Response("no", { status: 404 }));
  const http = { setCookie() {} };
  assert.deepEqual(await page.actions?.testjira({}, http), { message: "Connected to Jira as Dev" });
  assert.deepEqual(await page.actions?.testlinear({}, http), { message: "Connected to Linear as Lin" });
  await page.save({ trackers: { rows: [{ id: "github", edited: true, settings: { values: { projects: "Acme/4", token: "ghp_saved_4321" } } }] } });
  assert.deepEqual((await store.getSetting("issueTrackers"))?.github, { token: "ghp_saved_4321", projects: ["acme/4"] });
  const githubPage = await page.load();
  assert.ok(!JSON.stringify(githubPage).includes("ghp_saved_4321"), "the GitHub token is never sent back to the browser");
  const rows = (githubPage.values?.trackers as { rows: { id: string; label: string; cells: { server: { text: string } } }[] }).rows;
  const githubRow = rows.find((r) => r.id === "github");
  assert.deepEqual([githubRow?.label, githubRow?.cells.server.text], ["GitHub Projects", "api.github.com"]);
  await page.save({ github: { projects: "acme/4, acme/7", token: "" } });
  assert.deepEqual((await store.getSetting("issueTrackers"))?.github, { token: "ghp_saved_4321", projects: ["acme/4", "acme/7"] });
  await assert.rejects(page.save({ github: { projects: "acme" } }), /owner\/number/);
  await assert.rejects(page.save({ github: { projects: "" } }), /Add a project/);
  sent = [];
  reply = (url, body) => {
    assert.equal(url, "https://api.github.com/graphql");
    const q = gql(body);
    if (q.query.includes("viewer")) return json({ data: { viewer: { login: "octo" } } });
    return q.variables.number === 4 ? json({ data: { repositoryOwner: { projectV2: { title: "Roadmap" } } } }) : json({ data: { repositoryOwner: { projectV2: null } }, errors: [{ message: "Could not resolve to a ProjectV2 with the number 7." }] });
  };
  await assert.rejects(page.actions?.testgithub({}, http) ?? Promise.resolve(), /Could not resolve to a ProjectV2/);
  await page.save({ github: { projects: "acme/4" } });
  assert.deepEqual(await page.actions?.testgithub({}, http), { message: "Connected to GitHub as octo: Roadmap (acme/4)" });
  assert.ok(sent.every((r) => r.auth === "Bearer ghp_saved_4321"));
  clearTicketCache();
  reply = (_url, body) => {
    const q = gql(body);
    if (q.query.includes("ItemIds")) return json({ data: { repositoryOwner: { projectV2: { items: { nodes: [{ id: "PVTI_draft", databaseId: 5551 }], pageInfo: { hasNextPage: false } } } } } });
    if (q.query.includes("query Item(")) return json({ data: { node: { databaseId: 5551, project: roadmap, fieldValues: fieldValues(), content: { __typename: "DraftIssue", title: "CSV export", body: "" } } } });
    return new Response("no", { status: 404 });
  };
  const fromPr = await fetchLinkedIssues("acme/api", { number: 1, title: "CSV export", body: `Implements ${itemUrl}`, headRefName: "main" });
  assert.deepEqual(fromPr.map((i) => [i.key, i.title]), [["ITEM-5551", "CSV export"]]);
  await page.save({ github: { clear: true } });
  assert.equal((await store.getSetting("issueTrackers"))?.github, undefined);
  await page.save({ linear: { clear: true } });
  assert.equal((await store.getSetting("issueTrackers"))?.linear, undefined);
  ctx.diagnostic("Issue trackers page: Jira, Linear and GitHub Projects rows save, mask tokens, test and clear; a project item link reaches the linked issues");

  reply = (url) => (url.startsWith("https://acme.atlassian.net/rest/api/3/issue/ABC-3?") ? json({ key: "ABC-3", fields: { summary: "Three" } }) : new Response("no", { status: 404 }));
  const linked = await fetchLinkedIssues("acme/api", { number: 1, title: "ABC-3: tidy", body: "", headRefName: "main" });
  assert.deepEqual(linked.map((i) => [i.key, i.title]), [["ABC-3", "Three"]]);
  ctx.diagnostic("saved trackers feed the linked-issue path");
});
