# Home

Home is the dashboard of the active organization, the one picked in the organization switcher at the top of the sidebar. It shows how many pull requests wait for review, the ranked `Review next` table, reviewer workload, a row per repository and the recent reviews. The sidebar counts what waits per repository and how many pull requests are overdue or at risk. Nothing from another organization appears.

## Sub-features

- `home-stats` shows `Waiting for review`, `Reviewed` and `Average quality`.
- `home-next` ranks every open pull request in `Review next`, with a `Reviewer` filter, and lists `Reviewer workload`.
- `home-repos` lists the organization's repositories with waiting count and averages in `Repositories`.
- `home-recent` lists the last eight reviews in `Recent reviews`.
- `home-org` switches the organization from the sidebar header and keeps the choice across reloads.
- `home-counts` puts a waiting count on each repository in the sidebar and overdue / at-risk counts on `Home`.
- `home-onboard` sends an admin with no repository to `/onboarding`.

## How to get to it (user POV)

- Sidebar: `Home`, or the `Code Otter home` button at the top. Direct address: `/`.
- Sidebar header: the organization switcher, then a name under `Organizations`; admins also get `Add repository` there.
- API: `GET api/home?org=<org>[&reviewer=<login>|~none]`, the board behind the sidebar `GET api/reviews?org=<org>`.
- Every role. A developer sees only repositories assigned on Manage accounts, and no `Quick links` beyond `Documentation`.

## Where it lives

- `web/src/home-page.tsx`: fetches `api/home` for the active organization and draws it as a report.
- `web/src/App.tsx`: owns the active organization (`code-otter.org` in localStorage), the board load and the onboarding redirect.
- `web/src/app-sidebar.tsx`: organization switcher, repository list with waiting counts, SLA badges on `Home`.
- `core/views.ts`: `homeData()`, every Home section.
- `core/review-next.ts`: ranking, `Review next`, `Reviewer workload` and the overdue / at-risk counts.
- `core/routes/reviews.http.ts`: `api/home`, `api/reviews`, `api/review-next`.
- `web/src/components/json-report.tsx`: the renderer, including the `Reviewer` select.

## Driving it with control

No journey yet. `review-pr` steps 1, 3 and 6 pass through Home and its API.

Preconditions:

- `control doctor` is all `ok`. For every bullet but the first, the instance is onboarded (`control drive onboarding`, which adds `acme/shop` only).

- **Empty instance.** Run `control page "" --name empty` before onboarding. The page is the wizard at `/onboarding`, not Home.
- **Open Home.** Run `control page "" --name home`. Title `Home / acme · Gitea`; `Waiting for review` reads 1; `Review next` lists `#7 Apply the discount to order totals`; `Repositories` lists `acme/shop · Gitea` with `1 waiting`; the sidebar shows `shop` with a 1.
- **Stat action.** Run `control page "" "click:button:Open pull requests" "see:Open pull requests · 1"`. The repository's open list opens.
- **Sections.** Run `control api GET "api/home?org=gitea~acme"`. Section ids `stats`, `next`, `workload`, `repos`, `recent`, `links`.
- **Reviewer filter.** Run `control api GET "api/home?org=gitea~acme&reviewer=~none"`. `next` has no rows and reads `Nothing waiting for this reviewer.`
- **Another organization.** Run `control api GET "api/home?org=gitea~other"`. `Waiting for review` is 0 and `repos`, `recent` and `next` are empty.

## Gotchas

- Auto-review is on by default and the catch-up poll runs every two minutes, so #7 can be reviewed by itself shortly after onboarding. `Waiting for review` and the sidebar count then drop to 0.
- The stub serves one organization, `acme · Gitea`, so the switcher has nothing to switch to. Prove scoping through the API with `gitea~other`.
- A stored organization that is no longer onboarded is replaced by the first one after the board loads; the first `api/home` call can go out unscoped. Let the network go quiet before reading the page.
- The `Home` and repository buttons in the sidebar carry their badge counts in their accessible names (`shop 1`). Use the address instead of an exact `click:button:` name.
- `Waiting for review` leaves out reviewed pull requests; `Review next` keeps them, ranked with their scores.
- Developer scoping needs `--pocketbase`, a signed-in owner and an invited developer. File storage has no accounts: every visitor is the owner.
