# Learned rules

Each repository keeps team rules (learnings) that every review must follow. A rule comes from `Dismiss & remember rule` on a finding, from an `@codeotter remember <rule>` reply on the pull request, or from the model: when reviewers push back on similar CodeOtter inline comments (thumbs down, a reply, a dismissal), it drafts a suggested rule. The `Learnings` table in Repository settings lists every rule with its health (fixed, ignored, dismissed, reactions) and the actions `Accept`, `Reject` / `Remove`, `Lock` / `Unlock` and `Switch off` / `Switch on`.

## Sub-features

- `rule-dismiss` saves `[<file>] Ignore pattern: <title>` from a finding on the review page and marks the finding dismissed.
- `rule-remember` saves the text after `@codeotter remember` in a reply under CodeOtter's inline comment, when `PR comment commands` is on.
- `rule-signal` records reactions, replies and outcomes (fixed, dismissed, ignored at close) of CodeOtter's inline comments; nit findings are skipped.
- `rule-suggest` drafts one rule from two or more similar pushed-back findings; the row reads `suggested` until accepted or rejected.
- `rule-actions` accepts, rejects, removes, locks, unlocks and switches rules on or off.
- `rule-health` switches an unlocked rule off when its fix rate drops below `Switch off below` after `Rule health sample` closed findings (`rule.auto-off`).
- `rule-promote` switches a suggestion on by itself after `Promote after` pushbacks when `Auto-promote suggested rules` is on (`rule.auto-on`).

## How to get to it (user POV)

- Sidebar: the repository, `Repository settings` (`/repo/<repo>/settings`): section `Learnings`, and the `Auto-promote suggested rules`, `Promote after`, `Rule health sample` and `Switch off below` fields in `Review`.
- Review page: `Dismiss & remember rule` under a finding; `Enforced repository learnings (<n>)` lists the active ones.
- API: `POST api/learnings?org=<org>` with `{"repo":...,"rule":...}` or `{"prUrl":...,"repo":...,"findingIdx":n}`; actions are `POST api/settings/repo/<accept|remove|lock|switch>?org=<org>&repo=<repo>` with `{"item":"<rule id>"}`. MCP: `codeotter_get_learned_rules`.
- Admins and owners manage the table. A developer can only add a rule by dismissing a finding of a stored review on an assigned repository.

## Where it lives

- `core/learned.ts`: signals, rule drafting, health, auto-off, auto-promote and the row actions.
- `core/settings-pages.ts`: the `Learnings` table, its row actions and the four rule fields of the `repo` page.
- `core/context.ts`: the stored learnings list, `ruleId` and the rule defaults.
- `core/routes/reviews.http.ts`: `POST api/learnings`, the dismiss path.
- `core/pr-tools.ts`: `@codeotter remember` and pushback replies.
- `core/queue.ts`: collects feedback after a re-review and when the pull request closes.
- `web/src/review-page.tsx`: `Dismiss & remember rule` and the enforced learnings list.

## Driving it with control

No journey yet. Team rules and their actions can be driven; signals and suggestions cannot, because they need reactions and replies on the git server and a second review or a close.

Preconditions:

- `control doctor` is all `ok` and `control drive onboarding` has added `gitea~acme/shop`.

- **Add a rule.** `control api POST "api/learnings?org=gitea~acme" '{"repo":"gitea~acme/shop","rule":"Store money as integer cents"}'` -> `learnings` holds the rule.
- **See it.** `control page repo/gitea~acme/shop/settings "see:Store money as integer cents" --name learnings` -> a `Learnings` row with status `active`, `Accept` disabled.
- **Lock it.** `control page repo/gitea~acme/shop/settings "click:button:Lock" "see:Rule locked on." --name rule-lock` -> the status reads `locked` and `Switch off` is disabled.
- **Second view.** `control api GET "api/settings/repo?org=gitea~acme&repo=gitea~acme/shop"` -> `values.rules.rows[0].label` is the rule. `control page settings/audit` -> a `rule.update` row.
- **From a finding.** After `control drive review-pr`, choose `Dismiss & remember rule` under `Discount divides by 10 instead of 100` -> a notice `Saved rule to <repository>: [src/price.ts] Ignore pattern: Discount divides by 10 instead of 100` and the finding leaves the list. Not checked by any journey.

## Gotchas

- `click:button:Lock` takes the first row's `Lock`; with several rules, act by API with the row `id` from `values.rules.rows`.
- A locked rule refuses `Switch off` (`Unlock the rule first`); a suggested one refuses `Switch off` and `Lock` until accepted.
- `Remove` deletes a team rule and its health; `Reject` on a suggestion keeps it as rejected so it is not drafted again.
- Switching a rule back on resets its fixed, ignored and dismissed counts.
- A failed draft shows `Drafting a rule failed: <error>` as the section description. The stub model does not draft rules, so do not expect a `suggested` row in a verify run.
