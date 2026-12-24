# Audit log

An owner sees who changed access, configuration or a pull request, newest first, 50 entries a page, and can download the filtered list as CSV. Secret values never appear: any field named like a secret, token, key, password or PEM reads `••••`. Old entries are trimmed by age and by count.

## Sub-features

- `audit-list` lists entries as Time (UTC) · Actor · Action · Target · Detail.
- `audit-filter` filters by `Action` and `Actor` and pages with `Page`, then `Apply`.
- `audit-export` downloads the same filter as CSV with `Download CSV`.
- `audit-mask` shows saved secrets as `••••` in the page and the CSV.
- `audit-scope` shows the active organization's entries plus entries with no organization.
- `audit-retention` drops entries older than `CODEOTTER_AUDIT_DAYS` (default 180) and beyond `CODEOTTER_AUDIT_MAX` (default 10000).

## How to get to it (user POV)

- Sidebar: `Settings`, `Workspace`, then `Audit log`, or `/settings/audit`. Owners only; admins and developers get 403.
- Every settings save and row action writes an entry (`model-provider.update`, `git-provider.update`, `invite.add`, ...). So do sign-ins (`signin.success`, `signin.refused`), posted reviews (`review.post`), PR commands (`command.run`), check overrides and learned-rule changes.
- API: `api/settings/audit` (GET; POST `{"filter":{"action":...,"actor":...,"page":...}}`), `api/audit/export?action=&actor=&org=` (CSV).

## Where it lives

- `core/audit.ts`: `audit()`, `AUDIT_ACTIONS`, `settingsChanges()` masking, settings-page action names, trimming, the CSV and `auditPage`.
- `core/routes/settings.http.ts`: calls `auditSettings` after each save and `auditAction` after each row action.
- `core/routes/audit.http.ts`: `api/audit/export`, owner-gated.
- `core/routes/middleware.http.ts`: `gate()` sets the request's actor for `audit(null, ...)`.
- `core/store.net.ts`: `auditStore`: `audit.jsonl` in the home, or the PocketBase `audit` collection.
- `core/config.ts`: `AUDIT_MAX` and `AUDIT_DAYS`.

## Driving it with control

No journey yet. `control drive settings` step 5 proves the list and the masking.

Preconditions:

- `control doctor` is all `ok`. File storage is enough. Run `control drive settings` first so there is an entry.

- **List.** `control page settings/audit --name audit` -> a `model-provider.update` row whose Detail shows the API key as `••••`.
- **Filter.** Choose `Action` `model-provider.update`, then `Apply`, or `control api POST api/settings/audit '{"filter":{"action":"model-provider.update"}}'` -> only that action. The `Export` line reads `<n> entries`.
- **Export.** `control api GET "api/audit/export?action=model-provider.update"` -> CSV with the header `"time","actor_id","actor","action","target","org","detail"` and no plain key.
- **Unknown filter.** `?action=nope` -> the filter is dropped and every entry is exported.
- **Review post.** After `control drive review-pr`, a `review.post` row targets the pull request address.

## Gotchas

- On file storage, and before any account, the actor is `anonymous-bootstrap`. With `PR_SCORER_RECOVERY=1` it is `recovery`. Accounts appear in the `Actor` list only with PocketBase.
- `Test`, `probe`, `connect` and the audit page's own `Apply` are not recorded.
- The page has a hidden list of every action name. Match the table row, not the text.
- Trimming runs on the first entry after each start and every 200th entry, not on a timer.
- An entry without an organization (sign-ins, most settings) shows under every organization.
