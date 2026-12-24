# Git providers

One table lists every git server CodeOtter reads onboarded repositories from: GitHub, Forgejo, Gitea, Bitbucket, Bitbucket Data Center, Azure DevOps and GitLab. Each row shows Provider · Server · Status. Its dialog holds the server address and token, plus the webhook address and the last delivery. `Test` calls the server with the saved token. `Create app` makes a GitHub App, or an OAuth app on a Gitea or Forgejo server, so the same server can be used for sign-in.

## Sub-features

- `git-list` shows each provider as `Connected` (a token is saved) or `Not connected`, and `Not set` when it has no server.
- `git-save` stores `Server URL` and token. Bitbucket adds `Atlassian account email`, Azure DevOps adds `Organizations`. A blank token keeps the stored one.
- `git-test` calls the server: `Connected to Gitea`, `Connected to GitHub as <login>`.
- `git-github` sets an access token or clears it to fall back on the gh login, and sets the webhook secret and `Forward webhooks here`.
- `git-create-app` sends the GitHub App manifest to github.com, or creates a Gitea/Forgejo OAuth app and turns that sign-in on.
- `git-origin` refuses a server already used by another provider, and refuses a new server while repositories, reviews or OAuth identities are linked.

## How to get to it (user POV)

- Sidebar: `Settings`, `System`, then `Git providers`, or `/settings/git`. Admins and owners.
- `Settings for <provider>` on a row opens the dialog. `Test` and `Create app` are row buttons.
- First run: the onboarding wizard's provider step (`/onboarding`, `api/onboarding/test-provider`, `api/onboarding/save-provider`).
- API: `api/settings/git` (GET, POST with a body keyed by provider id), `api/settings/git/test<id>`, `api/settings/git/connect` (GitHub App), `api/settings/git/app<id>` (Gitea, Forgejo).
- Environment: `GITEA_URL`/`GITEA_TOKEN`, `FORGEJO_URL`/`FORGEJO_TOKEN`, `GITLAB_URL`/`GITLAB_TOKEN`, `BITBUCKET_TOKEN`/`BITBUCKET_USER`, `BITBUCKET_DC_URL`/`BITBUCKET_DC_TOKEN`, `AZURE_DEVOPS_TOKEN`/`AZURE_DEVOPS_ORGS`, `GH_TOKEN`.

## Where it lives

- `core/settings-pages.ts`: the `git` page, `FORGE_CONNECTIONS` (save, origin checks, test) and `githubManifest`.
- `core/config.ts`: `FORGES`, the provider list with labels, sign-in slots and fixed origins.
- `core/forges.forge.ts`: one adapter per API family and its `test()`.
- `core/git.ts`: GitHub through `gh`, the token and repository ids.
- `core/queue.ts`: `webhookUrl`, `describeDelivery` (`Last delivery`) and the `gh webhook forward` forwarders.
- `core/routes/auth.http.ts`: `/github/manifest/callback`, which stores the new GitHub App.

## Driving it with control

No journey yet. Only Gitea can be driven, against the stub.

Preconditions:

- `control drive onboarding` (or any journey) has connected Gitea to the stub with `gitea~acme/shop` onboarded. Note the stub URL that `control launch` printed.

- **List.** `control page settings/git --name git` -> the `Gitea` row shows the stub's host and `Connected`. The others read `Not set` or `Not connected`.
- **Test Gitea.** `control api POST api/settings/git/testgitea` -> `{"message":"Connected to Gitea"}`, and `stub-requests.jsonl` has a `user/repos` call.
- **Same origin twice.** `control api POST api/settings/git '{"forgejo":{"url":"<stub URL>","token":"x"}}'` -> `Each provider must use a separate server origin`.
- **Linked origin.** `control api POST api/settings/git '{"gitea":{"url":"http://127.0.0.1:9","token":"x"}}'` -> `Cannot change the Gitea server while repositories, reviews, or OAuth identities are linked`. `Test` still answers `Connected to Gitea`.
- **Token kept.** Open `Settings for Gitea`. `Access token` is empty and its placeholder is `••••oken`, the last four characters only. `api/settings/git` never contains `verify-access-token`.

## Gotchas

- Several rows have a `Test` button, and GitHub's comes first, so `click:button:Test` hits GitHub. Use `api/settings/git/test<id>` instead.
- GitHub `Test` runs `gh api user`. The verify app has no `gh` and is offline, so it fails; report it as not covered.
- `Create app` is always disabled on Bitbucket, Bitbucket Data Center, Azure DevOps and GitLab. On GitHub, Gitea and Forgejo it is disabled without PocketBase or once the provider has a sign-in app, and on Gitea and Forgejo also until a server and token are saved. The GitHub one leaves for github.com and the stub cannot create Gitea OAuth apps, so neither is driven.
- `Test` on a self-hosted row is disabled until it has a `Server URL`. On Bitbucket and Azure DevOps it is disabled until a token is saved.
- `Connected` means a token is saved, not that the server answered.
- Never save over a real instance's provider: an origin with linked repositories cannot be changed back.
