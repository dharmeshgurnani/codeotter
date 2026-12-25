# Manage repositories

Manage repositories lists the onboarded repositories of the active organization and adds or removes them. An added repository appears in the sidebar, on Home and in the review lists, and its git server gets a webhook; a removed one disappears from those places and loses its settings, learned rules and developer assignments, but its stored reviews stay.

## Sub-features

- `repos-list` lists the organization's repositories with guide files and active review options (`Onboarded repositories`).
- `repos-add` adds a repository from the picker or by typed `owner/name` or repository URL; the git server must answer for it.
- `repos-remove` removes a repository and saves.
- `repos-hook` registers the forge webhook on add and removes it on remove.
- `repos-audit` records `repository.add`, `repository.remove` and `repositories.update`.

## How to get to it (user POV)

- Sidebar: `Workspace`, then `Manage repositories`. Also `Add repository` under `Repositories`, `Add repository` in the organization switcher, and `Manage repositories` under `Quick links` on Home.
- Direct address: `/settings/repos`.
- API: `GET api/settings/repos?org=<org>`; `POST api/settings/repos?org=<org>` with `{"repos":{"list":[...ids],"add":"<id>"}}`.
- Admins and owners. Developers see none of these entry points and get a 403.

## Where it lives

- `core/settings-pages.ts`: the `repos` page: load, validation, save and the clean-up of removed repositories.
- `web/src/components/json-form.tsx`: the `list` field with `Remove <repository>` and the `picker` with `Add`.
- `web/src/settings-page.tsx`: switches the active organization after adding a repository of another owner.
- `core/git.ts`: `cleanRepo()` and `repositoryChoices()`, the picker's options.
- `core/queue.ts`: `reposChanged()`, forge webhooks and forwarders.
- `core/audit.ts`: `auditRepos()`.

## Driving it with control

No journey yet. `onboarding` adds the first repository through the wizard, not this page.

Preconditions:

- `control doctor` is all `ok` and the instance is onboarded with `acme/shop`. The stub also serves `acme/docs`, not onboarded.

- **Open the page.** Run `control page settings/repos --name repos`. `acme/shop · Gitea` is listed with `AGENTS.md · Auto-review · Post scores · Post review · Inline suggestions`; the picker offers `acme/docs · Gitea`.
- **Add.** Run `control page settings/repos "click:button:Add" "see:Saved."`. `acme/docs · Gitea` joins the list and the sidebar shows `docs`.
- **Second view.** Run `control api GET api/onboarding/status`. `repos` holds both ids; `stub-requests.jsonl` has a `POST` to `/api/v1/repos/acme/docs/hooks`.
- **Remove.** Run `control page settings/repos "click:button:Remove acme/docs · Gitea" "click:button:Save" "see:Saved."`. Only `acme/shop · Gitea` is left.
- **Outside the organization.** Run `control api POST "api/settings/repos?org=gitea~acme" '{"repos":{"list":["gitea~other/x"]}}'`. `gitea~other/x is not under gitea~acme`.
- **Audit.** Run `control page settings/audit --name audit`. Rows for `repository.add` and `repository.remove` on `gitea~acme/docs`.

## Gotchas

- Choosing `Add` saves at once. Removing only marks the row: nothing is stored until `Save`, which stays disabled until the list changes.
- The page lists only the active organization. A save sends that organization's list; repositories of other organizations are kept as they are.
- Removing a repository also deletes its Repository settings and resets its learned rules. Do it only on a throwaway instance.
- Removing is not deleting reviews: they stay in `api/reviews` and come back with the repository.
- The stub answers for any repository name, so the `Cannot access <repo>: check the name and Gitea credentials (<cause>)` refusal cannot be shown here. Report it as not covered.
- The webhook is registered after the save replies. Read `stub-requests.jsonl` after the page settles, not in the same instant.
