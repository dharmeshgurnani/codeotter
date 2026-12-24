# Review queue

The review queue decides what to review next and keeps pull requests reviewed without anyone asking. Home's `Review next` ranks every open pull request of the organization by risk, blast radius, failed gates, verdict, waiting time, SLA and size, and groups related ones. An SLA in hours marks a pull request at risk at 75% and overdue after it; suggested reviewers show on pull requests that nobody was asked to review. With `Auto-review` on, webhooks and a catch-up poll queue each new head commit, and the review lands in the lists and on the git server.

## Sub-features

- `queue-rank` ranks open pull requests in `Review next`; the `Priority` cell explains its parts.
- `queue-sla` sets the organization's `Review SLA (hours)` and counts overdue / at-risk pull requests on Home and the sidebar.
- `queue-repo` overrides the SLA and sets `Suggested reviewers` per repository (Repository settings, `Review queue`).
- `queue-filter` narrows `Review next` by reviewer, or to `No reviewer`.
- `queue-auto` reviews every new head commit of a repository with `Auto-review` on, one pull request at a time.

## How to get to it (user POV)

- Sidebar: `Workspace`, then `Review queue` (`/settings/queue`): `Review next` section and the `Repositories` table.
- Sidebar: a repository's `Repository settings`, section `Review queue`; `Auto-review` in its `Review` section.
- Home: `Review next`, its `Reviewer` select, `Reviewer workload`; red and amber counts on `Home` in the sidebar.
- API: `GET api/review-next?org=<org>[&reviewer=<login>|~none]`; `POST api/settings/queue?org=<org>` with `{"queue":{"slaHours":<n>}}`. MCP: `codeotter_review_next`.
- Triggers: a git server webhook to `/webhooks/<source>`, the catch-up poll, the local forwarder.
- Ranking: every role, on visible repositories. Both settings pages: admins and owners.

## Where it lives

- `core/review-next.ts`: ranking weights, grouping, SLA state and counts, `Review next` and `Reviewer workload` sections.
- `core/settings-pages.ts`: the `queue` page and the repository page's `Review queue` section, with their validation.
- `core/queue.ts`: the pull request queue, retries, the catch-up poll and webhook routing.
- `core/views.ts`: puts the queue sections on Home.
- `core/routes/reviews.http.ts`: `api/review-next` and the `sla` counts in `api/reviews`.
- `web/src/app-sidebar.tsx`: the overdue / at-risk badges on `Home`.
- `core/mcp.ts`: `codeotter_review_next`.

## Driving it with control

No journey yet. Bullets prove the settings, the ranking and the poll; webhook deliveries are not driven.

Preconditions:

- `control doctor` is all `ok` and the instance is onboarded with `acme/shop`. The stub's #7 was opened on 2026-01-05, so any SLA above 0 makes it overdue.

- **Open the page.** Run `control page settings/queue --name queue`. `Review next` has `Review SLA (hours)` at 0; `Repositories` lists `acme/shop · Gitea` with `off`.
- **Set the SLA.** Run `control page settings/queue "fill:spinbutton:Review SLA (hours):24" "click:button:Save" "see:Saved."`. The row shows `24h`.
- **Overdue on Home.** Run `control api GET "api/reviews?org=gitea~acme"`: `sla.overdue` is 1. `control page "" --name overdue`: `Home` has a red 1, #7's `Waiting` reads `overdue · …`, the stat hint reads `1 overdue · 0 at risk`.
- **Repository override.** Run `control api POST "api/settings/repo?org=gitea~acme&repo=gitea~acme/shop" '{"queue":{"slaHours":0,"reviewers":["alice"]}}'`. On the queue page the row reads `off` and `alice`; `sla.overdue` is back to 0.
- **Invalid SLA.** Run `control api POST "api/settings/queue?org=gitea~acme" '{"queue":{"slaHours":1.5}}'`. `Review SLA: whole hours, 0 to 8760`; the stored value is unchanged.
- **Ranking.** Run `control api GET "api/review-next?org=gitea~acme"`. `items[0]` is #7, `rank` 1, with `parts` such as `waiting …`.
- **Auto-review.** Leave `Auto-review` on and wait about two minutes after onboarding. `api/reviews?org=gitea~acme` holds a review of #7 nobody started, and `stub-requests.jsonl` has its comments.

## Gotchas

- `Auto-review` is on by default. The poll can review #7 before a journey that expects it unreviewed: switch it off first with `{"repo":{"auto":false}}` on the repository page if that matters.
- The stub's pull request reports no requested reviewers, so it never counts as `no reviewer`: suggested reviewers do not show, and `~none` returns nothing.
- The SLA clock stops at the first human review. Gitea reports none, and CodeOtter's own review does not count, so #7 stays overdue after it is reviewed.
- An empty `Review SLA (hours)` on the repository page inherits the organization's; 0 switches it off for that repository.
- A failed auto-review is retried at most three times per head commit, ten minutes apart, and shown nowhere in the UI; read `server.log`.
- Webhooks are HMAC-checked against the stored secret. `control api` cannot sign them; report webhook entry points as not covered.
