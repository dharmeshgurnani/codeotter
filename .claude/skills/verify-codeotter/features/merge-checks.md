# Merge checks

A repository's pre-merge checks are yes/no questions asked on every review. CodeOtter reports the result on the pull request's head commit as `codeotter/checks`. Where the GitHub App is installed that is a check run with the scores, gates and finding annotations; everywhere else it is a commit status. A failing Block check fails it. A failing Warn check lets it pass with a note. A requested reviewer can override a failing check with `/override` when the repository allows overrides.

## Sub-features

- `checks-config` adds rows (`Name`, `Question (yes passes)`, `Mode`: Warn, Block or Off) under Repository settings `Pre-merge checks`. `.codeotter.json` can add more.
- `checks-table` lists every gate under `Pre-merge checks` on the review page: `Passed`, `Warning` or `Failed`, a `blocking` badge, `Overridden by <login>`.
- `checks-status` sends a commit status: `pending` `Running checks: N`, then `success` (`N/N passed`, or `n/N passed; warning: …`) or `failure` (`Failed: …`). With a review language, the words are translated ([review-language.md](./review-language.md)). A review that fails sends `error` `Checks not run: <error>`.
- `checks-run` (GitHub App) shows `Review running`, then completes as success, neutral (changes requested or any failing gate) or failure (a failing Block check), with annotations in batches of 50. A review that fails shows `Review failed`.
- `override` `/override <check name|all> <reason>` (a quoted name works too) records the override for the head commit, republishes `codeotter/checks` and replies on the PR with who overrode which check and why.
- `override-refused` refuses the author, anyone who is not a requested reviewer, and a repository with overrides off. Logged in the audit log as `check.override.refused`.

## How to get to it (user POV)

- The repository in the sidebar, then `Repository settings` (`/repo/<repo>/settings`): the `Pre-merge checks` rows and the `Check overrides` checkbox (off by default). Admin or owner.
- Review page (`/review?pr=<address>`), panel `CodeOtter · Scores & Merge Gates`, disclosure `Pre-merge checks`. `Re-run scores & merge gates` asks again.
- On the git server: the `codeotter/checks` status or check run on the head commit. It links to the review page.
- A PR comment `/override …` from a requested reviewer (on GitHub, a requested user or an active member of a requested team). It arrives like the other comment commands; see pr-tools.md.
- API: `api/settings/repo?org=<org>&repo=<repo>` (POST `{"repo":{"checks":[…],"overrides":true}}`). `api/score` returns `gates` and `overrides`.

## Where it lives

- `core/merge-checks.ts`: status and check-run bodies, publishing, `/override` parsing, refusals and recording.
- `core/engines.ts`: turns the `checks` rows into gates and asks them.
- `core/review.ts`: publishes `codeotter/checks` when a review starts, finishes and fails, and keeps overrides for the same head.
- `core/settings-pages.ts`: the `Pre-merge checks` and `Check overrides` fields.
- `core/pr-tools.ts`: hands `/override` to `overrideChecks`.
- `core/forges.forge.ts`: each git server's commit status and requested-reviewer lookup.
- `web/src/review-page.tsx`: the `Pre-merge checks` table.

## Driving it with control

No journey yet. On Gitea the commit status can be driven. Check runs need a GitHub App, and `/override` needs a comment that reaches the app, so neither can be driven.

Preconditions:

- `control drive review-pr` has run.
- `<pr>` is #7's address, `<stub>/acme/shop/pulls/7`, URL-encoded.

- **Add a Block check.** Run `control api POST "api/settings/repo?org=gitea~acme&repo=gitea~acme/shop" '{"repo":{"checks":[{"name":"Changelog","instructions":"Does the change come with a CHANGELOG entry?","mode":"block"}]}}'`. HTTP 200. The audit log gets a `repository-settings.update` row.
- **Review again.** Run `control api GET "api/score?org=gitea~acme&pr=<pr>&force=1"`. `gates` has `Changelog` with `mode` `block` and `pass` true.
- **Status on the git server.** `stub-requests.jsonl` has two `POST /api/v1/repos/acme/shop/statuses/aaaa…` requests with `context` `codeotter/checks`: `pending` `Running checks: 1`, then `success` `1/1 passed`.
- **No check, no status.** Save `{"repo":{"checks":[]}}` and review again. No new `statuses` request.

## Gotchas

- With no check other than Off, Gitea and the other non-GitHub servers receive no `codeotter/checks` at all. Only a GitHub App check run is published on every review.
- The stub answers yes to every custom check, so a `failure` status, `Failed: …` and an override cannot be produced here.
- `/override` cannot be driven. It comes from a PR comment (a signed webhook or the comment poll, and the stub gives the poll no comments), and the stub's pull request has no requested reviewers. `Check overrides` is also off by default.
- Overrides hold only for the commit they were made on. A new push drops them.
- Built-in gates such as Security and Tests appear in the table but never decide the commit status. In a check run, they can only make it neutral.
- `Pre-merge checks` is a collapsed disclosure that `control page` cannot open by role. Read `gates` from `api/score`.
- When a check run is refused with 403 (the GitHub App lacks `Checks: write`), CodeOtter posts the commit status instead for 10 minutes.
