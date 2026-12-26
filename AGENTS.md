# Agent instructions for code-otter

Decisions already made, for anyone (human or agent) changing this codebase. Read the code for how things work; this file says what must stay true.

A rule a machine can check is not explained here. It is a row in [Checked by a machine](#checked-by-a-machine), and the check's error says how to fix it. Everything above that table is checked by review.

## Workflow

- **Every change has an issue.** Work starts from a GitHub issue on project 4 (CodeOtter Roadmap & Backlog; there is no roadmap file). Branch `<type>/<N>-slug`; the PR title ends with `(#N)` and the body says `Closes #N` or `Refs #N`. `main` takes squash merges only, so the PR title is the commit that lands. Paperclip `COD-` tickets are not engineering tickets.
- **Read the feature map first.** `.claude/skills/verify-codeotter/features/` has one file per user-facing feature: its names as the screen shows them, entry points, source files, how to drive it, its traps. Read the feature's file before changing or verifying it, change it in the same pull request, and add one for a new feature. `/maintain-feature-map` catches up on what was missed.
- **Prove behaviour in the running app** with the `verify-codeotter` skill: a throwaway instance, a stub model and git server, evidence kept. Attach the evidence to a pull request that changes behaviour.
- **Docs travel with the change.** User documentation goes in `docs/` in the same pull request (rules in `docs/README.md`), with a CHANGELOG line under Unreleased. The README stays an overview that links to the docs.
- **Never run write-then-clear tests against a live instance.** A save/clear test once wiped real GitHub OAuth credentials. Read-only checks only; for write paths use a throwaway PocketBase data dir.
- **Commands.** `pnpm dev` (backend on 4747, Vite on 3000, PocketBase on 8090), `pnpm start` (production, 4747), `pnpm typecheck`, `pnpm lint`, `pnpm test` (core and web), `pnpm test:spec` (the TLA+ models), `cd web && pnpm build` (strict: unused imports fail).

## Product rules

- **Everything is scoped to the active organization.** The organization picked in the sidebar header scopes every page, including settings that list or touch repositories. A page that shows another organization's data is a bug. The scope travels as `?org=` on API calls and is owned by the app shell (`web/src/App.tsx`).
- **Accounts have roles.** Owner: everything. Admin: everything except Accounts. Developer: Home, the repositories an owner assigned to the account, and their own MCP connections page. Every developer-reachable endpoint filters or refuses through `visibleRepos` / `canSeeRepo` / `assertRepo`, never ad-hoc. Enforce access on the server (`gate(level)` on the route, `access` on the `SETTINGS_PAGES` entry), never only in the UI. The first account to sign in is the owner; after that sign-in needs an invite, and an uninvited sign-in is refused and its account deleted. An anonymous visitor counts as owner only while no account exists or with `PR_SCORER_RECOVERY=1`. An MCP access token authenticates `/mcp` only; never accept it elsewhere.
- **Identity is never guessed.** No username/password. Sign-in and repository connections are independent: any login can review any provider's onboarded repositories, subject to roles. An account may have no email; never link accounts by an invented or unverified email. Invites match by provider + username, by a verified GitHub email, or by a Microsoft email (Microsoft sign-in is pinned to one tenant). An enterprise SSO identity matches by email only when PocketBase and the identity provider both call the email verified and its domain is in Allowed email domains. Do not change an SSO issuer or a git server origin while identities, repositories or reviews are linked to it.
- **Two review engines, one review mechanism.** A language model writes prose (summary, walkthrough, findings). An optional System One model gives typed answers; when it is configured it owns every score and every gate, and the language model is not asked for scores. Either works alone. Every language model, hosted or local, reviews through the Pi agent (`core/agent.pi.ts`); a model Pi cannot drive gets an adapter that looks like a Pi model, never a second review path. The agent has read-only tools over the reviewed commit and `submit_review`: no shell, no writes, no network. A run that never submits fails the review. The review page shows Pi's own events; never invent progress text.
- **No rule-based stand-ins for models.** Scores, gates and findings come from a model, or the review fails with the model's error on screen and nothing is posted. Never substitute a heuristic when a model fails to load or answer.
- **Model output is untrusted.** `judge()` normalises scores, verdict, findings and walkthrough before storage; never render raw model fields. A CodeReviewer comment becomes a finding only after System One judges that it names a concrete problem; CodeReviewer cannot score, so a review with it requires System One.
- **Nothing downloads without a click.** Local models and their runtimes are rows in `core/models.json`, fetched only from Local models. Check a checkpoint with `modelReady(m)`, never a single-file check.
- **One adapter per git server.** GitHub repository ids are `owner/name`; every other provider's are `<prefix>~<path>`, and the prefix is internal and stripped before API calls. Every non-GitHub provider goes through its adapter in `core/forges.forge.ts` (`forgeOf(repo)`). Keep repository settings, learnings, caches, credentials and stored reviews separate across providers. Each self-hosted provider has one server origin.
- **Credentials never follow a pull request.** Never send credentials to a PR-supplied host or follow an API redirect.
- **Rules come from the base branch.** Review guidelines are `AGENTS.md` and `CLAUDE.md` at the repository root, detected through the forge API, never assumed. Guides and `.codeotter.json` are read at the base branch. With Rules source set to head branch, a same-repository pull request adds only additive keys from its head (the merge is in `core/context.ts`). A fork is never read for rules.
- **Sandbox runs execute pull-request code.** Commands come only from `repoSettings[repo].sandbox` (admin or owner), never from a model, the pull request or `.codeotter.json`; a model only picks among the admin's listed test targets. Every isolation flag, limit and cleanup step in `core/sandbox.ts` is deliberate: do not loosen one. A Docker socket for CodeOtter is root on the host, so it stays opt-in through `bin/deploy/sandbox.yml`. Sandbox output is untrusted evidence for both engines.
- **Pull request work goes through one queue.** Webhooks, the catch-up poll and the local forwarder only call `enqueuePr()`; nothing reviews inline in a poll or a request handler. A webhook payload is untrusted: it names the repository and pull request, and the review reads the pull request again from the git server. Every delivery is authenticated against the stored secret, de-duplicated by delivery id and answered before work starts. No central relay: each instance owns its GitHub App and its hooks.
- **Audit what changes access, configuration or a pull request** with `audit()` from `core/audit.ts`. Never put a secret value in `detail`: pass settings bodies through `settingsChanges()`, and name a new secret field like a secret, token, key, password or PEM so the mask sees it.
- **Talk to technical people.** No explanatory copy for things engineers already know. A label and a control.
- **One mascot.** The amber-brown CodeOtter with brass aviator goggles on its forehead. Never replace it with another character.

## UI rules

- **JSON-driven pages.** The server describes a page as JSON; one generic renderer draws it (`web/src/components/json-form.tsx` for settings, `web/src/components/json-report.tsx` for dashboards). Adding a setting is one object in `SETTINGS_PAGES` in `core/settings-pages.ts`, never new JSX. A control type that is really new is added once to the generic renderer.
- **One table, one badge.** Anything list-like is a table drawn through `web/src/components/data-table.tsx`; every status, count or tag is its `Badge`. Change looks there, never per page; never hand-style a chip. Related pages share columns. Row actions are always shown, and disabled when they do not apply.
- **Plainest control wins.** Picklist over cards, `input type=range` over slider libraries, text over anything fancier.
- **Animate UI first.** Never hand-build a widget Animate UI provides. Install it from the registry inside `web/` (`pnpx shadcn@latest add @animate-ui/<item> -y`) and wire it like the Animate UI demo.
- **Settings is a collapsed sidebar group of links**, no landing page. Each link is a server-registered page.
- **Cards keep their geometry** regardless of data: reserve the subtitle and button rows.
- **Skeletons mirror the page.** Every page has a skeleton with its real layout in `web/src/components/skeletons.tsx`.

## Engineering rules

- **Layout.** `core/` is the backend, one plain module per subsystem; the first line of each file says what it owns, so `head -n 1 core/*.ts` is the module list. `tui/` is the CLI and terminal UI, `web/` the browser UI, `test/` the tests, `bin/` the dev launcher and deployment, `marketing/sarvam/` the Sarvam scripts (voice-over, translation, captions, rules from a PDF) (the rest of `marketing/` is never committed). Plain `import` / `export`. A module owns its state, and other modules change it only through its functions. Only `core/config.ts` values are read at load time by other modules. Domain modules take values (a session token, headers and a raw body) and return results, never a request or response object.
- **The file name is the rule.** A `core/` file's suffix says what it may do: `*.pi.ts` imports Pi at run time, `*.http.ts` imports Hono, `*.net.ts` calls `fetch` directly, `*.forge.ts` builds git server API paths. A new file that needs one of these takes the suffix; never add a lint exception.
- **TypeScript, no build step.** Node runs the `.ts` files directly. `core/pb_migrations/*.js` stay JavaScript because PocketBase runs them. Untrusted input (request bodies, webhook payloads, forge and model JSON) is `unknown` and narrowed. Each module exports the types it owns.
- **HTTP the Hono way.** Each area is a `Hono()` sub-app in `core/routes/`, access is route middleware, errors are thrown and turned into `{ error }` by `app.onError`. Route tests call `app.request()`.
- **Models change with the code they describe.** `test/specs/` holds TLA+ models of the review queue, webhook deliveries, the outbound breaker and sandbox cleanup; change them together with `core/queue.ts`, `core/outbound.net.ts` and `core/sandbox.ts`. Change `TRIAGE_STOP.default` in `core/review.ts` only on numbers from `bin/calibrate-triage.ts`.
- **Storage** is PocketBase when `PB_URL` is set, else JSON files. Schema lives in `core/pb_migrations/`.

## Checked by a machine

Each rule and what enforces it. A rule from the sections above that is broken twice gets a check: types first, then lint or a test whose error names the fix, proven against the mistake. Then its row goes here and its prose goes away. Drop a row when its mistake can no longer happen.

| Rule | Check |
| --- | --- |
| Every data endpoint is gated | `test/agents-md-rules.test.ts` (every `/api`, `/mcp` and `/webhooks` route refuses an anonymous visitor once an account exists), `test/accounts.test.ts` (developer scope) |
| Cross-site `/api/*` requests are refused | `test/http-routes.test.ts`, `test/mcp.test.ts` |
| Validate anything that reaches `gh` argv | `test/server-guards.test.ts` |
| Never send credentials to a PR-supplied host or follow API redirects | `GuardedInit` default in `core/outbound.net.ts`, `pnpm lint` (`codeotter/fetch-redirect`), `test/route-hardening.test.ts`, `test/outbound-redirects.test.ts` |
| Outbound calls | `pnpm lint` (a bare `fetch` outside `*.net.ts`), the `OutboundKey` type in `core/outbound.net.ts` |
| SSO email matching and Require SSO | `test/sso.test.ts` |
| Guides and `.codeotter.json` from the base; the head adds only | `test/guide-base-ref.test.ts`, `test/head-branch-rules.test.ts` |
| Sandbox limits and cleanup; no Docker socket in `docker-compose.yml` | `test/sandbox.test.ts`, `test/sandbox-exit.test.ts`, `test/sandbox-forges.test.ts`, `test/integration/sandbox.test.ts`, `test/agents-md-rules.test.ts` |
| One queue for pull request work | `test/specs/ReviewQueue.tla` (`pnpm test:spec`), `test/webhooks.test.ts` |
| Audit masks secrets | `test/audit.test.ts` |
| Provider addresses and default models live only in `core/provider-defs.ts` | `test/providers.test.ts` (no second copy, no unlisted model id, the action's key table) |
| Backend dependencies | `test/agents-md-rules.test.ts` (`core/` imports only `node:`, Hono and Pi; Pi versions are exact) |
| Every dependency is imported | `test/agents-md-rules.test.ts` (`package.json`, `web/package.json`) |
| One Playwright | `test/agents-md-rules.test.ts` |
| File suffixes: Pi in `*.pi.ts`, Hono in `*.http.ts`, `fetch` in `*.net.ts`, git server API paths in `*.forge.ts` | `pnpm lint` (`no-restricted-imports`, `no-restricted-globals`, `codeotter/forge-paths`) |
| Only `core/server.ts` and `*.http.ts` files import a `*.http.ts` file | `pnpm lint` (`no-restricted-imports`) |
| No barrel files, no exported `let`, no classes in `core/` | `pnpm lint` (`codeotter/no-reexport`, `codeotter/no-exported-let`, `codeotter/no-classes`) |
| The first line of a module says what it owns | `test/agents-md-rules.test.ts` |
| The root holds only docs, deploy files and package manifests | `test/agents-md-rules.test.ts` |
| One diff parser | `pnpm lint` (`codeotter/diff-headers`), `test/diff-parse.test.ts` (every diff reader) |
| No silent page limit | `pnpm lint` (`codeotter/page-cap`), `test/store-reviews.test.ts` |
| Time limits stay referenced | `pnpm lint` (`codeotter/no-unref-deadline`) |
| Escape and strip with a complete pattern | `pnpm lint` (`codeotter/regexp-escape`, `codeotter/html-strip`) |
| No code comments | `pnpm lint` (`codeotter/no-comments`) |
| No `any`, no `@ts-ignore` / `@ts-expect-error` | `pnpm typecheck`, `pnpm lint` (`no-explicit-any`, `ban-ts-comment`) |
| Erasable TypeScript, `import type`, imports name the `.ts` file | `pnpm typecheck` (`tsconfig.json`) |
| One table | `pnpm lint` (`react/forbid-elements` in `web/`) |
| Skeletons, not "Loading…" | `pnpm lint` (`codeotter/no-loading-text` in `web/`) |
| Failed loads are shown | `pnpm lint` (`codeotter/no-swallowed-load` in `web/`) |
| Every clickable thing shows a pointer | the global rule in `web/src/index.css` |
| Tests never touch the live installation | `test/agents-md-rules.test.ts` (no test loads `core/config.ts` before `CODEOTTER_HOME` is set) |
| Workflows start from nothing | `test/agents-md-rules.test.ts` (least permissions, time limits, pinned actions, no stored token) |
| Every change has an issue; the PR title ends with `(#N)` | `.github/workflows/issue-link.yml` (required check) |
| Feature map: five sections, indexed, every path exists, `No journey yet.` matches `journeys.ts` | `test/verify-skill.test.ts` |
| Behaviour changes carry evidence from the running app | `.claude/skills/verify-codeotter/` (`control.ts prove`); review that the pull request attaches it |
| Docs structure and links | `.github/scripts/docs-check/check-docs.mjs`; review for content |
| This file stays true: its paths exist, its lint rules are on, error messages point at rules that exist | `test/agents-md-rules.test.ts` |
