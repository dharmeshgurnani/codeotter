# Onboarding

A new CodeOtter sends every page to a three-step wizard: connect a git server, choose the models, add repositories. Finishing it opens Home with the open pull requests of the added repositories.

## Sub-features

- `onboarding-redirect` sends an empty instance to the wizard.
- `onboarding-provider` connects a git server and tests the connection.
- `onboarding-models` sets the language model.
- `onboarding-repositories` adds repositories and registers their webhook.
- `onboarding-done` opens Home and does not show the wizard again.

## How to get to it (user POV)

- Open any page of an instance that has not been set up.
- Open `/onboarding`.

## Where it lives

- `web/src/onboarding-page.tsx`: the three-step wizard.
- `core/routes/onboarding.http.ts`: status, provider test, repository listing and adding.
- `web/src/App.tsx`: the redirect to `/onboarding` while the instance is not set up.
- `core/forges.forge.ts`: listing repositories and registering the webhook on a non-GitHub server.
- `core/settings-pages.ts`: the model and git provider values the wizard saves.

## Driving it with control

Preconditions:

- A fresh instance: `control launch`, then `control doctor`.
- `control api GET api/onboarding/status` shows `"completed": false`.

- **Whole journey.** Run `control drive onboarding`. Five `ok` lines and exit code 0.
- **Open the app.** Go to the root page. Step 1. The address becomes `/onboarding` and the page reads `Choose your Primary Git & OAuth Provider`.
- **Connect the git server.** Choose `Gitea`, fill the server address and token, choose `Test Connection`. Step 2. `Connected to Gitea` appears.
- **Choose the models.** Choose `Next: Configure AI Models`, `Cloud APIs (BYOK)`, a custom provider, a model name and a base URL. Step 3. The form holds the values.
- **Add a repository.** Choose `Next: Connect Repositories`, then `Add` on `acme/shop · Gitea` unless it is already under `Added Repositories`, then `Go to Dashboard`. Step 4. Home lists `#7 Apply the discount to order totals`.
- **Confirm it was stored.** Run `control api GET api/onboarding/status`. Step 5 does the same. The reply has `"completed": true` and `gitea~acme/shop`, and `stub-requests.jsonl` has a `POST` to `/api/v1/repos/acme/shop/hooks`.
- **Wizard does not return.** Run `control page "" --name home`. The capture shows Home, not the wizard.

## Gotchas

- The journey refuses an instance that is already set up. The other journeys set one up through the API, so drive onboarding first or on its own instance.
- `Connected to Gitea` only proves the token. The repository list in step 3 of the wizard proves the instance can read repositories.
- `server.log` shows `[offline] refused https://api.github.com/...` when the wizard loads repositories. That is the harness refusing a public GitHub lookup, not a failure.
- Local models and GitHub App creation are not covered: they need a download and github.com.
