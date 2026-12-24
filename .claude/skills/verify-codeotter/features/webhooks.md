# Webhooks and the review queue

When someone opens a pull request, pushes to one or comments on one, the git server sends CodeOtter a webhook. CodeOtter checks the delivery's secret, answers 202 at once and queues the work. The review then appears on Home and on the pull request, as if someone had chosen it. When no delivery has arrived for a while, a catch-up poll lists the open pull requests and queues them the same way, so a missed hook only delays a review.

## Sub-features

- `hook-register` registers a hook with a generated secret on every onboarded Gitea, Forgejo, GitLab, Bitbucket or Azure DevOps repository, and removes it when the repository is removed.
- `hook-verify` refuses a wrong signature or token (401 `Bad signature`), an unconfigured provider (404), a missing secret (503), bad JSON (400), a body over 2 MB (413) and anything but POST (405).
- `hook-dedupe` routes each delivery id once. If routing fails, the id is forgotten so a redelivery is routed. Saved ids survive a restart for 3 days.
- `hook-review` queues `opened`, `synchronize`/`synchronized`, `reopened` and `ready_for_review`. With `Auto-review` on, the queue reviews each head commit once and retries a failure up to 3 times, 10 minutes apart.
- `hook-comment` passes PR comments to the comment commands and replies to inline threads; see pr-tools.md.
- `catch-up` lists open PRs every 2 minutes while a source has had no delivery for 10 minutes; once deliveries arrive, every 15 minutes. Ranking what to review next is in review-queue.md.
- `forwarder` streams GitHub events to a local instance through `gh webhook forward`.
- `delivery-status` shows each provider's `Last delivery`.

## How to get to it (user POV)

- Automatic: onboarding a repository on a self-hosted or cloud git server registers `<app address>/webhooks/<source>`. The sources are `github`, `forgejo`, `gitea`, `bitbucket`, `bitbucketdc`, `azure` and `gitlab`.
- Sidebar: `System`, `Git providers`, then `Settings for <provider>` shows `Webhook URL` and `Last delivery` (`No delivery since start` or `<event> N min ago`). GitHub adds `Webhook secret`, `Action secret`, `Forward webhooks here` and `Forwarders`. Admin or owner.
- Repository settings `Auto-review` (on by default) and its skip rules decide whether a queued PR is reviewed.
- The person who pushes sees the result where they work: the review on Home and on the repository's `Reviews` page, and comments on the PR.
- Signatures: GitHub `X-Hub-Signature-256`, Gitea and Forgejo `X-Gitea-Signature` (or `X-Forgejo-Signature`), Bitbucket `X-Hub-Signature`, GitLab `X-Gitlab-Token`, Azure DevOps `X-CodeOtter-Secret`.

## Where it lives

- `core/routes/webhooks.http.ts`: `POST webhooks/<source>` and its body limit.
- `core/queue.ts`: signature check, de-duplication, routing, the queue, the catch-up poll, the forwarder, hook registration.
- `core/forges.forge.ts`: each git server's hook headers, payload routing and hook create and remove.
- `core/store.net.ts`: `deliveryStore`, the saved delivery ids.
- `core/settings-pages.ts`: the webhook fields on `Git providers`.

## Driving it with control

No journey yet. `control api` cannot set request headers, so only the refusals, the registration and the catch-up poll can be driven. A signed delivery has to be sent by hand.

Preconditions:

- Refusals need only `control launch`. Everything after **Provider not set up** needs `control drive onboarding` or `control drive review-pr`.
- The poll needs `control drive review-pr`, which sets the repository and both models.

- **Wrong method.** Run `control api GET webhooks/gitea`. HTTP 405, `POST only`.
- **Provider not set up.** On a fresh instance, run `control api POST webhooks/gitea '{}'`. HTTP 404, `Gitea is not configured`.
- **Unsigned delivery.** After onboarding, run the same call. HTTP 401, `Bad signature`. Nothing is queued.
- **Hook registered.** `stub-requests.jsonl` has `POST /api/v1/repos/acme/shop/hooks` with `config.url` ending `/webhooks/gitea` and the events `pull_request`, `issue_comment`, `pull_request_comment` and `pull_request_review`.
- **Last delivery.** Run `control page settings/git "click:button:Settings for Gitea" "see:No delivery since start"`. A refused delivery leaves it unchanged.
- **Catch-up poll.** Wait two minutes after `drive review-pr`. `stub-requests.jsonl` shows `GET /api/v1/repos/acme/shop/pulls?state=open…` about every 2 minutes, and #7 is reviewed once more with no click: new model requests, then writes to #7.

## Gotchas

- A signed delivery, de-duplication and a webhook-triggered review are not covered by `control`. By hand: the secret is in the hook registration body in `stub-requests.jsonl`. Send `X-Gitea-Event`, `X-Gitea-Delivery` and `X-Gitea-Signature`, the hex HMAC-SHA256 of the exact body bytes.
- About two minutes after setup, the catch-up poll reviews #7 by itself, because `Auto-review` is on and a review chosen on Home does not count as an auto-review. That review adds model requests and PR writes to any journey's evidence. Turn `Auto-review` off in Repository settings to keep a run quiet.
- 202 means accepted, not reviewed. Routing runs after the reply, and its errors appear only in `server.log`.
- `Last delivery` lives in server memory and reads `No delivery since start` after a restart.
- The forwarder needs `gh` with its webhook extension. The app's `PATH` has no `gh`, so it is not covered.
