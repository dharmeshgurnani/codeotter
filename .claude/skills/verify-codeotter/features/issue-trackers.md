# Issue trackers

An admin connects Jira, Linear or GitHub Projects. When a pull request's title, branch or description names a ticket from a configured project or team, the review reads that ticket. The ticket shows as a linked issue on the review page and in the scores comment, and the reviewer checks the diff against it. Issues on the git server itself (`#12`, `owner/repo#12`) are linked without any tracker.

## Sub-features

- `trackers-jira` saves `Jira URL`, `Account email` (Cloud; empty for a Data Center token), `API token` and `Project keys`.
- `trackers-linear` saves `API key` and `Team keys`. A `linear.app/.../issue/KEY-1` link counts without team keys.
- `trackers-github` saves `Projects` (`owner/number`) and an optional `Token`. Project item links count, and GitHub issues gain their project fields.
- `trackers-test` checks the saved connection: `Connected to Jira as <name>`, `Connected to Linear as <name>`, `Connected to GitHub as <login>: <project titles>`.
- `trackers-clear` removes a saved connection with `Saved connection` › `Remove it`.
- `trackers-linked` adds up to three tickets to a review: badges on the review page, `Linked issue(s)` in the scores comment, and the `Issue requirements` gate.

## How to get to it (user POV)

- Sidebar: `Settings`, `System`, then `Issue trackers`, or `/settings/trackers`. Admins and owners.
- `Settings for Jira`, `Settings for Linear` or `Settings for GitHub Projects`, then `Save`. `Test` is the row button.
- Linked issues: any review of a pull request that names a ticket, from Home, `/review?pr=<address>`, a webhook or the CLI.
- API: `api/settings/trackers` (GET, POST with `jira`, `linear` or `github`), `api/settings/trackers/testjira`, `testlinear`, `testgithub`.

## Where it lives

- `core/trackers.ts`: ticket references, the Jira, Linear and GitHub GraphQL calls, the five-minute cache, the `Test` replies.
- `core/settings-pages.ts`: the `trackers` page and its validation (settings key `issueTrackers`).
- `core/context.ts`: `fetchLinkedIssues`, which merges git-server issues with tracker tickets.
- `core/engines.ts`: the `issue_requirements` gate and the linked-issue block in the prompt.
- `core/comments.ts`: the `Linked issue(s)` line in the scores comment.
- `web/src/review-page.tsx`: the linked-issue badges and the `Issue requirements` check row, shown only when the decision model answered that gate.

## Driving it with control

No journey yet. The stub serves no tracker, and the app is offline, so only saving and validation can be driven.

Preconditions:

- `control doctor` is all `ok`. File storage is enough. Note the stub URL that `control launch` printed.

- **Save Jira.** `control api POST api/settings/trackers '{"jira":{"url":"<stub URL>","token":"t","projects":"ABC"}}'` -> the `Jira` row reads the stub's host and `Connected`. Reopening `Settings for Jira` shows `API token` empty.
- **Bad key.** Same call with `"projects":"abc-1"` -> `Not a project or team key: ABC-1`, and the stored keys are unchanged.
- **New URL, old token.** After a save, change only `url` -> `Enter the API token for the new Jira URL`.
- **GitHub Projects without a project.** `control api POST api/settings/trackers '{"github":{"projects":""}}'` -> `Add a project as owner/number`.
- **Test.** `control api POST api/settings/trackers/testjira` -> `<stub host> returned 404: ...`, and `stub-requests.jsonl` has `GET /rest/api/2/myself`. Before a save, `Test` is disabled and the API answers `Set the Jira URL and token first`.
- **Audit.** `control page settings/audit --name audit` -> `issue-tracker.update` with the token as `••••`.

## Gotchas

- `Connected` means saved, not reachable. Only `Test` calls the tracker.
- Linear and GitHub Projects have fixed hosts. The verify app refuses them (`Verification runs are offline`), so their `Test` and every linked ticket are not covered.
- Stub pull request #7 names no ticket (`Apply the discount to order totals`, branch `discount`), so a review on this instance never shows a linked issue.
- In the title and description only upper-case keys count (`ABC-12`). In the branch, any case does.
- The `Issue requirements` gate needs a hosted System One model and at least one linked issue. Local System One models skip it.
- Tickets are cached for five minutes. A save clears the cache.
