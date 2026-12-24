# Analytics

The Analytics page reports on the active organization's reviews over the last 7, 30 or 90 days: totals for reviews, findings, acceptance rate, tokens, estimated cost and review time, a review volume chart, and tables per repository, review times, findings by severity and gate failures. Every finished review adds one event; posting and dismissing findings add outcome events.

## Sub-features

- `analytics-totals` shows `Reviews`, `Findings`, `Acceptance rate`, `Tokens`, `Cost` and `Review time`.
- `analytics-volume` charts `Review volume`, per day up to 30 days and per week for 90.
- `analytics-repos` lists each repository's reviews, PRs, findings, posted, applied, dismissed, tokens, cost and average time, linking to its page.
- `analytics-times` lists merged pull requests with the median time to first review and to merge, read from the git server.
- `analytics-severity` and `analytics-gates` count findings by severity and gate failures by gate.
- `analytics-period` switches the window with the `Period` select (`Last 7 days`, `Last 30 days`, `Last 90 days`).
- `analytics-scope` limits everything to the active organization, and a developer to their assigned repositories.

## How to get to it (user POV)

- Sidebar: `Analytics`, under `Home`. Direct address: `/analytics`.
- API: `GET api/analytics?org=<org>&days=<7|30|90>`; any other `days` counts as 30.
- Every role. Owners and admins see all repositories of the organization; developers see only their assigned ones.

## Where it lives

- `web/src/analytics-page.tsx`: the page, the `Period` select and the skeleton.
- `web/src/components/json-report.tsx`: draws the stats, bars and tables the server sends.
- `core/analytics.ts`: events, cost estimates, `PRICES`, totals, review times and the report sections.
- `core/routes/reviews.http.ts`: `GET api/analytics`, and the posted and dismissed outcomes.
- `core/review.ts`: records the review event when a review finishes.
- `core/store.net.ts`: stores events in `analytics.jsonl` or the PocketBase `analytics` collection.

## Driving it with control

No journey yet. The empty report and the count after `control drive review-pr` can both be driven.

Preconditions:

- `control doctor` is all `ok`. For numbers, `control drive review-pr` has reviewed `acme/shop` #7 on this instance.

- **Open the page.** Choose `Analytics` -> `control page analytics --name analytics` -> six stat cards and the `Repositories` table with `acme/shop · Gitea`; before a review the `Findings`, `Tokens` and `Review time` hints read `No reviews in this period`.
- **After a review.** Same command after `review-pr` -> `Reviews` counts the run (1, or more if auto-review also ran) over `1 pull request`, and the `acme/shop · Gitea` row counts the same.
- **Change the period.** `control api GET "api/analytics?org=gitea~acme&days=7"` -> `period.value` is 7 and `Review volume` has 8 daily bars.
- **Another organization.** `control api GET "api/analytics?org=gitea~other&days=30"` -> `Reviews` is 0 and the `Repositories` table is empty.

## Gotchas

- A hosted language model missing from `PRICES`, and any hosted System One model, makes the review unpriced: `Cost` then reads `$0` with `<n> review(s) with an unpriced hosted model`. The stub engines are both unpriced, so do not expect a dollar amount.
- `Review times` asks the git server for merged pull requests on every load (cached 10 minutes); the stub lists none, so `Merged` should read 0. An error shows `unavailable` on the row, not on the page.
- Only finished reviews count; a failed review adds nothing. Re-running the same pull request adds a review but not a PR.
- Events older than `CODEOTTER_ANALYTICS_DAYS` (at least 90, default 180) are trimmed.
