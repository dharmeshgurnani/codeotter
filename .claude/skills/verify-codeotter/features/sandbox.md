# Sandbox run

A repository can run its own test command on the pull request head in Docker during each review. An admin sets the image, an optional setup command, the test command and a list of test targets in the `Sandbox run` section of Repository settings; the model picks the targets the change needs from that list. The result is evidence for both engines, and the review page shows a `Sandbox run` disclosure with each step, its exit code, failed tests and the output tail.

## Sub-features

- `sandbox-settings` holds `Image`, `Setup command`, `Setup network`, `Test command`, `Test targets`, `Time limit` and the fixed `Limits`.
- `sandbox-docker` checks the daemon; without it the checkbox becomes `Docker not reachable: <reason>` and `Save` is disabled.
- `sandbox-targets` lets the language model (or System One) choose among the listed targets; picks outside the list are dropped and counted.
- `sandbox-run` fetches the head, checks its SHA, runs setup (network only if asked) then the test step without network, read-only, non-root, with CPU, memory and process limits.
- `sandbox-result` shows `Running`, `Passed`, `Failed`, `Timed out`, `Did not run` or `Skipped`; a failed run opens by default.
- `sandbox-cleanup` removes containers and temp trees on time-out, cancel and exit, and sweeps this installation's leftovers at server start.

## How to get to it (user POV)

- Sidebar: the repository, then `Repository settings` (`/repo/<repo>/settings`), section `Sandbox run`.
- API: `GET` and `POST api/settings/repo?org=<org>&repo=<repo>` with `{"sandbox":{...}}`.
- Review page: the `Sandbox run` disclosure, on any review of a repository with the sandbox on (manual, webhook or auto-review).
- Admins and owners configure it. Every role that can open the review sees the result.

## Where it lives

- `core/sandbox.ts`: settings normalisation, the Docker check, target choice, the fetch, `docker run` arguments, cleanup and the prompt block.
- `core/settings-pages.ts`: the `Sandbox run` section of the `repo` page and its save, which refuses `enabled` without Docker.
- `core/review.ts`: starts the run beside both engines and stores it on the review.
- `web/src/review-page.tsx`: `SandboxSection`, the result on the review page.
- `core/server.ts`: sweeps leftover containers at start.
- `bin/deploy/sandbox.yml`: the opt-in Compose overlay that gives CodeOtter a Docker socket.

## Driving it with control

No journey yet. Only the refusal can be driven: the verify app has no `docker` or `git` on `PATH`, so a run never starts.

Preconditions:

- `control doctor` is all `ok` and `control drive onboarding` has added `gitea~acme/shop`.

- **Open the section.** Under `Repositories` choose `shop`, then `Repository settings` -> `control page repo/gitea~acme/shop/settings "see:Docker not reachable" --name sandbox` -> `Sandbox run` reads `Docker not reachable: docker not found on PATH`, and that section's `Save` is disabled.
- **API refuses enabling.** `control api POST "api/settings/repo?org=gitea~acme&repo=gitea~acme/shop" '{"sandbox":{"enabled":true,"image":"node:22-bookworm-slim","test":"npm test"}}'` -> the error `Docker not reachable: docker not found on PATH`.
- **Second view.** `control api GET "api/settings/repo?org=gitea~acme&repo=gitea~acme/shop"` -> `values.sandbox.enabled` is `false`.

## Gotchas

- The page has several `Save` buttons; `click:button:Save` takes the first, the `Review` section's.
- The Docker check is cached for 60 s: a daemon started after the page loaded shows only a minute later.
- Saving with the sandbox off skips the Docker and readiness checks, so an image and command can be stored without Docker. An image that fails the name pattern is stored empty, silently.
- A model that picks no target makes the run `Skipped`, not failed. With no targets listed, the test command runs as is.
- Inside the official container the sandbox needs `bin/deploy/sandbox.yml`; the error then names the missing socket or `CODEOTTER_SANDBOX_DIR`.
