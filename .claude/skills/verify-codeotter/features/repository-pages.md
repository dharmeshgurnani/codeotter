# Repository pages

Each onboarded repository of the active organization has its own group in the sidebar. `Reviews` lists its stored reviews, `Open pull requests` lists what still waits, and `Repository settings` holds how this repository is reviewed: the review settings, learned rules, its review queue overrides and the sandbox test run.

## Sub-features

- `repo-reviews` lists the repository's reviews with author, effort, quality, blast radius and verdict.
- `repo-open` lists unreviewed open pull requests with `Review →` and a link to the git server.
- `repo-review` sets profile, [review language](./review-language.md), posting, auto-review, skip rules, path rules, pre-merge checks, related repositories, guidelines and rule health (`Review`).
- `repo-learnings` lists learned rules with `Accept`, `Reject` / `Remove`, `Lock` / `Unlock`, `Switch on` / `Switch off` (`Learnings`).
- `repo-queue` overrides the SLA and lists suggested reviewers (`Review queue`).
- `repo-sandbox` configures the Docker test run (`Sandbox run`).

## How to get to it (user POV)

- Sidebar, under `Repositories`: the repository name (`shop`), then `Reviews`, `Open pull requests` or `Repository settings`.
- Home: the repository in `Repositories`, or its `Open pull requests` link.
- Direct address: `/repo/<id>`, `/repo/<id>/open`, `/repo/<id>/settings`, for example `/repo/gitea~acme/shop/settings`.
- API: `GET api/reviews?org=<org>` for both lists; `GET` / `POST api/settings/repo?org=<org>&repo=<id>` with a body keyed by section id (`repo`, `queue`, `sandbox`); `POST api/settings/repo/<accept|remove|lock|switch>` with `{"item":<rule id>}`.
- Lists: every role, developers only for assigned repositories. `Repository settings`: admins and owners; developers get no link and a 403.

## Where it lives

- `web/src/App.tsx`: the `/repo/<id>[/open|/settings]` routes, page titles, `ReviewedList` and `OpenList`.
- `web/src/app-sidebar.tsx`: the repository groups and their waiting badges.
- `core/settings-pages.ts`: the `repo` page: sections, fields, save and rule actions.
- `core/routes/settings.http.ts`: the settings routes and the onboarded-repository scope check.
- `core/context.ts`: `reviewConfig()` and `REVIEW_DEFAULTS`.
- `core/learned.ts`: learned rule rows and their actions.
- `core/sandbox.ts`: the Docker check and sandbox settings.

## Driving it with control

No journey yet. The lists are the same tables `review-pr` drives on Home.

Preconditions:

- `control doctor` is all `ok` and the instance is onboarded with `acme/shop`.

- **Open list.** Before #7 is reviewed, run `control page "repo/gitea~acme/shop/open" "click:link:Review →" "see:Discount divides by 10 instead of 100"`. The review page runs the review.
- **Reviews list.** Run `control page "repo/gitea~acme/shop" --name repo-reviews`. Before a review: `No reviews yet.`; after: `#7 Apply the discount to order totals` with `Changes requested`.
- **Settings page.** Run `control page "repo/gitea~acme/shop/settings" --name repo-settings`. Sections `Review`, `Learnings`, `Review queue`, `Sandbox run`; `Review guidelines` reads `Follow AGENTS.md`; `Sandbox run` reads `Docker not reachable: …`.
- **Save a review setting.** Run `control api POST "api/settings/repo?org=gitea~acme&repo=gitea~acme/shop" '{"repo":{"auto":false}}'`. The reply's `values.repo.auto` is false, and `Auto-review` is gone from the row on Manage repositories.
- **Refuse another repository.** Run `control api GET "api/settings/repo?org=gitea~acme&repo=gitea~acme/docs"`. `Repository is not onboarded`.

## Gotchas

- Every section has its own `Save`, disabled until that section changes. `click:button:Save` takes the first one on the page, the `Review` section's, so save `Review queue` or `Sandbox run` through the API.
- In `Open pull requests` the title opens the git server in a new tab. Choose `Review →` to review here. A reviewed pull request leaves this list.
- Docker is not on the verify instance's `PATH`: `Sandbox run` stays read-only and its `Save` disabled. Sandbox runs are not provable here.
- `Learnings` is empty until findings are dismissed or rules are drafted, so its row actions have nothing to act on in a fresh run.
- A repository removed on Manage repositories loses its sidebar group and settings; its stored reviews stay in `api/reviews`.
