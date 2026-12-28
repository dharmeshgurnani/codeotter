# Review a pull request

Home lists the open pull requests of the active organization. Choosing one reviews it: the page shows the summary, scores, gates and findings, the review is stored, and the git server receives the comments.

## Sub-features

- `pr-waiting` lists an open pull request on Home.
- `pr-review` runs the review and shows summary and findings.
- `pr-list` shows the finished review with its verdict and scores.
- `pr-post` posts the scores, the review and the inline finding.
- `pr-scope` hides both from another organization.

## How to get to it (user POV)

- Choose the pull request on Home, or on its repository's `Open pull requests` page.
- Open `/review?pr=<pull request address>`.
- Push to the pull request or comment on it: the webhook queues a review.

## Where it lives

- `web/src/home-page.tsx`: the open and reviewed pull request lists.
- `web/src/review-page.tsx`: the review page.
- `core/routes/reviews.http.ts`: starting, streaming and listing reviews.
- `core/review.ts`: one review from fetch to stored result.
- `core/engines.ts`: prompts, scoring and `judge()`.
- `core/comments.ts`: the comments posted to the git server, and the blast radius graph the review page draws.
- `core/language.ts`: the translation of the finished review ([Review language](./review-language.md)).
- `core/queue.ts`: `enqueuePr()`, the one queue for pull request work.

## Driving it with control

Preconditions:

- `control doctor` is all `ok`. The journey onboards the instance if needed and sets both models.
- `acme/shop` #7 has not been reviewed on this instance.

- **Whole journey.** Run `control drive review-pr`. Six `ok` lines and exit code 0.
- **Open Home.** Step 1, or `control page "" --name home`. `#7 Apply the discount to order totals` is listed.
- **Choose the pull request.** Step 2. The review page shows the summary, then `Discount divides by 10 instead of 100`, and `Re-run AI review` becomes available.
- **Return to Home.** Choose `Home`. Step 3. The row for #7 reads `Changes requested` with its scores.
- **Stored review.** Run `control api GET "api/reviews?org=gitea~acme"`. Step 4. One review for #7, verdict `request_changes`.
- **Comments on the git server.** Step 5. `review-pr/posted.json` has a scores comment, a review comment and an inline review with the finding.
- **Another organization.** Run `control api GET "api/reviews?org=gitea~other"`. Step 6. `reviewed` and `open` are empty.

## Gotchas

- `Re-run AI review` is disabled while a review runs. The summary can appear before the run ends, so wait for the button.
- The review page may show `Repository files unavailable`. Expected: the stub git server has no TLS and git is hidden from the app, so the reviewer reads the diff only.
- The scores are System One's. 55 is the language model's quality score; seeing it means the wrong engine scored.
- Webhook and comment-triggered reviews are listed as entry points but not driven by this journey. Report them as not covered.
- A re-review compares the stored head with the new one. After a rebase or force push the stored head is missing from the pull request's commits, so there is no delta and the comment reads `Re-review after rebase`. A new merge commit does the same and reads `Re-review after merge`. Re-running on an unchanged head reads `Re-run on the same commit` and resolves no earlier finding. The journey neither rebases nor merges; report both as not covered.
- GitHub inline comments go out as one review, a JSON body through `ghApi` (`--input`). Repeated `-f comments[][key]=` flags break on gh 2.92 and every batch fell back to one review per comment. The journey posts to Gitea, so GitHub batching is covered by `test/inline-fallback.test.ts` only.
