# Accounts

An owner sees every account and pending invite in one table, changes an account's role, and invites a username or email as developer or admin. A developer is assigned repositories and sees only those: Home, the assigned repositories' reviews and pull requests, and their own MCP connections. Accounts cannot be deleted, only re-roled; a pending invite can be removed.

## Sub-features

- `accounts-list` lists accounts (Account · Email · Role · Repositories · Status) and pending invites.
- `accounts-role` changes an account's role to owner, admin or developer; at least one owner stays.
- `accounts-repos` assigns repositories to a developer (settings key `access`).
- `accounts-invite` invites a username or email for an enabled sign-in provider, as developer or admin.
- `accounts-uninvite` removes a pending invite.
- `accounts-scope` limits a developer to their assigned repositories and refuses the rest with 403.

## How to get to it (user POV)

- Sidebar: `Settings`, `Workspace`, then `Manage accounts`, or `/settings/accounts`. Owners only.
- Edit an account: `Settings for <name>` on its row, then `Role` and `Repositories`, then `Save`.
- Invite: the `Invite` section, `Username or email`, `Provider`, `Role`, `Repositories`, then `Invite`.
- An invite is used up by the first matching sign-in on `/login` (see [Sign-in](./sign-in.md)).
- API: `api/settings/accounts` (GET, POST), `api/settings/accounts/uninvite` (POST).
- Admins see everything except `Manage accounts` and `Audit log`. Developers see Home, their repositories and `Workspace` › `MCP connections`.

## Where it lives

- `core/settings-pages.ts`: `accountsPage`: the table, role and repository saves, invites, `uninvite`.
- `core/access.ts`: roles, `admit()` invite matching, `gate()`, `visibleRepos` / `assertRepo`.
- `core/routes/auth.http.ts`: the sign-in callback that admits or refuses and deletes an account.
- `core/routes/settings.http.ts`: per-page `access` check on every settings call.
- `core/views.ts`: Home and the sidebar repositories filtered through `visibleRepos`.
- `web/src/app-sidebar.tsx`: the Settings groups a role is shown.

## Driving it with control

No journey yet. Everything except the developer's own view can be driven by hand after the sign-in journey.

Preconditions:

- `control launch --pocketbase`, then `control drive sign-in`: Gitea sign-in is on, `olive` is owner, `gitea~acme/shop` is onboarded, and `page`/`api` act as `olive`.

- **List.** `control page settings/accounts --name accounts` -> the `Accounts` table has `olive (you)`, role `owner`, Repositories `All`, Status `Active`.
- **Last owner.** Get `olive`'s id from `control api GET api/me`, then `control api POST api/settings/accounts '{"accounts":{"rows":[{"id":"<id>","edited":true,"settings":{"values":{"role":"admin"}}}]}}'` -> `At least one owner is required`; `api/me` still says `owner`.
- **Invite.** `control api POST api/settings/accounts '{"invite":{"login":"dana","provider":"gitea","role":"developer","repos":["gitea~acme/shop"]}}'` -> a `dana · Gitea` row with Status `Pending` and Repositories `acme/shop · Gitea`.
- **Bad invite.** Same call with `"login":"dana@example.com"` -> `Gitea invites match by username`.
- **Remove invite.** Choose `Remove` on the pending row, or `control api POST api/settings/accounts/uninvite '{"item":"invite:<id>"}'` -> `Invite removed.` and the row is gone.
- **Audit.** `control page settings/audit --name audit` -> `invite.add` with target `dana`, then `invite.remove`.

## Gotchas

- File storage has no accounts: the page reads `Accounts are not available in file-storage mode (set PB_URL).` and every visitor is owner.
- `Invite` only appears once a sign-in provider is on, and it stays disabled until a field changes.
- Signing in as the invited developer needs a second browser without `olive`'s session and the stub's `stub/sign-in-as`, as in sign-in step 6. `control page` always acts as `olive`, so the developer's view is not covered; report it.
- Only onboarded repositories can be assigned. The stub's `acme/docs` is not onboarded by the journeys.
- A developer with no repositories sees `None` and an empty Home, not an error.
- Owners cannot be invited, only promoted from an existing account. Removing an account is refused: `Removing accounts is not supported yet; change the role instead`.
