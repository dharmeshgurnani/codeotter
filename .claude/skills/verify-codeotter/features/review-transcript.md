# Review page: transcript, re-runs and checks

While a review runs, the review page streams the review agent's own events into `CodeOtter AI Review`: the model and its tools, its text, each tool call with input, output and time, and `submit_review`. The transcript ends with the step count or the error. The finished transcript is saved with the review and shown again on every visit. The header shows the verdict, `CodeOtter · Scores & Merge Gates` holds the scores and the `Pre-merge checks` table, and three buttons re-run the review: all of it, only the language model, or only the scores and gates. Reaching the page and the review itself are in review-pr.md.

## Sub-features

- `transcript-live` streams the agent's events from `api/review-stream` while the review runs.
- `transcript-saved` shows the stored `transcript` once the run is over, or `No transcript` when there is none.
- `transcript-error` ends in red with the model's error. A run that never calls `submit_review` fails the review.
- `transcript-self-check` when the review has findings and the model reads files, a second run follows with the note `Self-check of N findings`, the same read tools and `submit_check`. A developer without every related repository sees no `submit_check` input.
- `rerun-llm` `Re-run AI review` runs only the language model again.
- `rerun-scores` `Re-run scores & merge gates` asks only System One again.
- `rerun-all` `Re-run delta review` runs both again against the latest commits.
- `verdict` the header reads `Approved`, `Commented` or `Changes requested`, and `Reviewing in progress…` while both engines run.
- `checks-table` `Pre-merge checks` lists `Tests touched` and every gate as `Passed`, `Warning` or `Failed`, with `blocking` and `Overridden by <login>` badges; see merge-checks.md.

## How to get to it (user POV)

- Open a pull request from Home or from a repository's `Open pull requests`, or open `/review?pr=<address>`. The transcript is the dark `CodeOtter AI Review` panel next to `CodeOtter · Scores & Merge Gates`.
- Buttons: `Re-run AI review` (transcript panel header), `Re-run scores & merge gates` (scores panel header), `Re-run delta review` (under the title).
- API: `api/review-stream?org=<org>&pr=<address>` sends server-sent events, one `{i, entry}` or `{i, delta}` per message, then `event: done`. `api/score?org=<org>&pr=<address>&async=1` (with `force=1` and `part=llm` or `part=scores` for a re-run) returns the record with `transcript` and `pending`. `api/reviews` leaves `transcript` out.
- Any role, on a repository it can see. A viewer who is not assigned every related repository the review read sees the live stream without the model's text and without the `submit_review` input.

## Where it lives

- `web/src/review-page.tsx`: the header verdict, the panels, the re-run buttons, the `Pre-merge checks` table.
- `web/src/components/agent-transcript.tsx`: the stream hook and how each entry is drawn.
- `core/agent.pi.ts`: the review agent, its tools and the event log the transcript comes from.
- `core/routes/reviews.http.ts`: `api/review-stream` and `api/score`.
- `core/review.ts`: running reviews, `part` re-runs, saving `transcript` with the review.

## Driving it with control

No journey yet. The stub's review finishes in one step, too quickly for a page to watch the stream. The saved transcript and the re-run buttons can be driven.

Preconditions:

- `control drive review-pr` has run.
- `<pr>` is #7's address, `<stub>/acme/shop/pulls/7`, URL-encoded.

- **Saved transcript.** Run `control page "review?pr=<pr>" "see:tools: submit_review" --name transcript`. The panel shows `custom/stub-model`, `tools: submit_review`, usually the note `Repository files unavailable: …`, the `submit_review` call with the summary, and `1 step`.
- **Verdict.** On the same capture, the header reads `Changes requested`.
- **Stored with the review.** Run `control api GET "api/score?org=gitea~acme&pr=<pr>"`. `transcript` starts with a `start` entry for `custom/stub-model` and ends with `{"type":"end","steps":1}`. `control api GET "api/reviews?org=gitea~acme"` has no `transcript`.
- **Nothing running.** Run `control api GET "api/review-stream?org=gitea~acme&pr=<pr>"`. The reply is only `event: done`.
- **Re-run AI review.** Run `control page "review?pr=<pr>" "click:button:Re-run AI review" --name rerun-llm`. `stub-requests.jsonl` gets a new `POST /v1/chat/completions` and no new `/v1/systemone` request, and the review's `at` in `api/score` moves forward.
- **Re-run scores.** Run `control page "review?pr=<pr>" "click:button:Re-run scores & merge gates" --name rerun-scores`. New `/v1/systemone` requests and no new `/v1/chat/completions`.

## Gotchas

- The live stream (`Collecting context`, a spinner on each tool) is almost never caught with the stub. Prove it with a slower model, or report it as not covered.
- `Repository files unavailable` is expected here, because the app has no git and the stub has no TLS. The agent gets `submit_review` only, and the self-check scores from the diff in one plain request, so `transcript-self-check` is not covered by the journey: `test/agent.test.ts` covers it.
- Each re-run button stays disabled while its part runs, and the summary can appear before the run ends. Wait before acting on the result.
- `Pre-merge checks` and `Blast radius details` are collapsed disclosures that `control page` cannot open by role. Read `gates` from `api/score`.
- The catch-up poll may review #7 again by itself about two minutes after setup (see webhooks.md). Check `stub-requests.jsonl` timing before crediting a re-run button.
