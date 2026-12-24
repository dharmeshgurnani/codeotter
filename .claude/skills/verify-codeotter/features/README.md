# CodeOtter verification map

This directory is the maintained source for verifying what a CodeOtter user sees. Read this index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- `control` stands for `node .claude/skills/verify-codeotter/control.ts`, run from the repository root.
- Launch with `control launch` (`control launch --pocketbase` for sign-in). The instance is empty: no account, no repository, no model.
- `control doctor` prints `ok` on every line.
- The stub git server is Gitea with one open pull request, `acme/shop` #7 `Apply the discount to order totals`, and a second repository, `acme/docs`.
- The stub language model always requests changes with one finding, `Discount divides by 10 instead of 100`, and a quality score of 55. The stub System One endpoint answers 75 for every score and fails the security, complexity and tests gates.
- Never drive an instance that this verification run did not start.

## Driving conventions

- `control prove <feature>` runs a whole recipe from launch to cleanup. `control drive <feature>` runs it on an instance that is already up.
- A bullet that says **step N** is proved by that step of `control drive <feature>`; the step and what it observed are in `<feature>/steps.md`.
- Use ARIA roles and accessible names. Keep quoted names unchanged.
- Write page and API paths without the leading slash.
- One instance can run `onboarding`, `settings`, `review-diff` and `review-pr` in that order. `onboarding` and `sign-in` each need an instance where they have not run yet.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof is a screenshot plus the accessibility tree. CLI proof is the command, its output and the exit code.
- Prove a write in a second view: a reload, the API, or the requests the git server received.
- Report an entry point you could not reach with the command you tried and the precondition that was missing. Do not report it as verified through another path.

## Feature entry contract

Each file starts with an H1 title and one paragraph on the user-visible behaviour, then has exactly four H2 sections in this order:

1. `Sub-features`: short ids, one line each.
2. `How to get to it (user POV)`: every entry point.
3. `Driving it with control`: starts with `Preconditions:`, then labelled bullets that pair a user action with a command and an observable result.
4. `Gotchas`: traps that waste or invalidate a run.

Keep implementation details out of the map. A new journey is a function in `journeys.ts` and a file here with the same name.

## Features

- [Onboarding](./onboarding.md): the three-step wizard from an empty instance to Home.
- [Settings](./settings.md): editing and testing the model provider, secrets, the audit log.
- [Review a diff](./review-diff.md): the CLI, the CI gate and the MCP tool.
- [Review a pull request](./review-pr.md): from Home to a stored review and comments on the git server.
- [Sign-in](./sign-in.md): turning on a provider, the first owner, and refusing an uninvited account.
