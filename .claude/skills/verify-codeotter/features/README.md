# CodeOtter feature map

One file per user-facing feature, in the user's words: what it does, how a user gets to it, where it lives in the code, how to drive it with `control`, and its traps. Read this index before changing or verifying a feature, then open the matching file. Change the file in the same pull request as the feature; `/maintain-feature-map` catches up on what was missed.

## Baseline preconditions

- `control` stands for `node .claude/skills/verify-codeotter/control.ts`, run from the repository root.
- Launch with `control launch` (`control launch --pocketbase` for sign-in). The instance is empty: no account, no repository, no model.
- `control doctor` prints `ok` on every line.
- The stub git server is Gitea with one open pull request, `acme/shop` #7 `Apply the discount to order totals`, and a second repository, `acme/docs`. The journeys onboard `acme/shop` only.
- The stub language model always requests changes with one finding, `Discount divides by 10 instead of 100`, and a quality score of 55. The stub System One endpoint answers 75 for every score and fails the security, complexity and tests gates.
- Never drive an instance that this verification run did not start.

## Driving conventions

- `control prove <feature>` runs a whole recipe from launch to cleanup. `control drive <feature>` runs it on an instance that is already up.
- A bullet that says **step N** is proved by that step of `control drive <feature>`; the step and what it observed are in `<feature>/steps.md`.
- Use ARIA roles and accessible names. Keep quoted names unchanged.
- Write page and API paths without the leading slash.
- One instance can run `onboarding`, `settings`, `review-diff` and `review-pr` in that order. `review-language` needs its own instance: it leaves Sarvam refusing requests. `onboarding` and `sign-in` each need an instance where they have not run yet.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof is a screenshot plus the accessibility tree. CLI proof is the command, its output and the exit code.
- Prove a write in a second view: a reload, the API, or the requests the git server received.
- Report an entry point you could not reach with the command you tried and the precondition that was missing. Do not report it as verified through another path.

## Feature entry contract

Each file starts with an H1 title and one paragraph on the user-visible behaviour, then has exactly five H2 sections in this order:

1. `Sub-features`: short ids, one line each.
2. `How to get to it (user POV)`: every entry point, with names as the screen shows them.
3. `Where it lives`: one bullet per source file, the repository-relative path in backticks first, then what it holds. Every path must exist.
4. `Driving it with control`: starts with `Preconditions:`, then labelled bullets that pair a user action with a command and an observable result. A feature without a journey starts this section with `No journey yet.`
5. `Gotchas`: traps that waste or invalidate a run.

A journey is a function in `journeys.ts` and a file here with the same name. `test/verify-skill.test.ts` checks the sections, the index and the paths.

## Features

Journeys (`control prove <feature>`):

- [Onboarding](./onboarding.md): the three-step wizard from an empty instance to Home.
- [Settings](./settings.md): editing and testing the model provider, secrets, the audit log.
- [Review a diff](./review-diff.md): the CLI, the CI gate and the MCP tool.
- [Review a pull request](./review-pr.md): from Home to a stored review and comments on the git server.
- [Review language](./review-language.md): a review translated into an Indian language.
- [Sign-in](./sign-in.md): turning on a provider, the first owner, and refusing an uninvited account.

No journey yet:

- [Home](./home.md): the active organization's dashboard, the organization switcher, `Review next`.
- [Repository pages](./repository-pages.md): a repository's reviews, open pull requests and Repository settings.
- [Review transcript](./review-transcript.md): the live agent events on the review page, re-runs, checks.
- [PR tools](./pr-tools.md): Describe, Ask, Improve, Docs, Changelog, Fix with AI and `/fix`.
- [Merge checks](./merge-checks.md): `codeotter/checks` on the head commit and `/override`.
- [Learned rules](./learned-rules.md): learnings from dismissed findings and comments, suggestions, rule health.
- [Sandbox](./sandbox.md): running the repository's tests on the pull request head in Docker.
- [Webhooks](./webhooks.md): deliveries, secrets, de-duplication and the catch-up poll.
- [Review queue](./review-queue.md): what is reviewed next, the review SLA, suggested reviewers.
- [Analytics](./analytics.md): reviews, findings, acceptance and cost over 7, 30 or 90 days.
- [Manage repositories](./manage-repositories.md): adding and removing onboarded repositories.
- [Accounts](./accounts.md): roles, invites and a developer's repositories.
- [Audit log](./audit-log.md): who changed access, configuration or a pull request.
- [MCP connections](./mcp-connections.md): `cot_…` tokens and the `/mcp` endpoint for coding agents.
- [Git providers](./git-providers.md): the GitHub connection and the other git servers.
- [SSO](./sso.md): one OpenID Connect provider, email domains, auto-admit, Require SSO.
- [Issue trackers](./issue-trackers.md): Jira, Linear and GitHub Projects tickets as linked issues.
- [Local models](./local-models.md): the local catalog, runtimes and downloads.
- [Analyzers](./analyzers.md): gitleaks, Semgrep and Trivy evidence.
