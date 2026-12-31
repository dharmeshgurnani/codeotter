# PR tools and Fix with AI

The review page has a `Tools` panel. It runs Describe, Ask, Improve, Docs or Changelog on the pull request with the language model, shows the result, posts it as a PR comment and applies it: it can update the PR description or post inline suggestions. The findings panel copies a "Fix with AI" prompt for coding agents and opens a fix pull request. The same tools, `/review` and `/fix`, also run from a PR comment.

## Sub-features

- `tools-run` runs the chosen tool and shows its markdown, or the model's error.
- `tools-comment` posts the last result as a `🦦 CodeOtter · <tool>` PR comment and updates it on later posts.
- `tools-apply` `Update PR description` (Describe) or `Post inline suggestions` (Improve, Docs).
- `fix-prompts` `Copy fix prompt` per finding, `Copy prompt for all`, and a collapsed `🤖 Prompt for AI agents` in posted comments.
- `fix-stacked` `Open fix PR` or `/fix stacked` commits the suggested changes to `codeotter/fix-<n>-<sha>` and opens a pull request into the PR's branch.
- `fix-command` `/fix [n]` asks for a patch and posts it as inline suggestions checked against the head. Nothing is pushed.
- `pr-commands` `/review`, `/describe`, `/improve`, `/ask <question>`, `/docs`, `/changelog` from a PR comment. CodeOtter reacts with eyes and answers in a comment.
- `thread-replies` answers a reply under a CodeOtter inline comment; `@codeotter remember <rule>` saves a team learning.

## How to get to it (user POV)

- Review page (`/review?pr=<address>`), bottom panel `Tools`: the `Tool` picklist, `Question` for Ask, then `Run`, `Post as comment` and the apply button.
- Same page, `Actionable Findings & Team Learnings`: `Copy prompt for all`, `Open fix PR`, and `Copy fix prompt` and `Copy fix` on each finding.
- A PR comment whose first line is the command. The author must be an owner, member or collaborator (on Gitea and Forgejo, write, admin or owner permission), and Repository settings `PR comment commands` must be on (it is by default). It arrives by webhook, or by the 60-second comment poll when no delivery came lately.
- Repository settings `Prompt for AI agents` (on by default) adds the prompt to posted comments. MCP: `codeotter_get_fix_prompts`.
- API: `api/tools?org=<org>` (GET lists the tools; POST `{prUrl, tool, action: run|comment|apply, question}`) and `api/fix-stacked?org=<org>` (POST `{prUrl}`).
- Any role, on a repository it can see. Audit entries: `pr-tool.run` (apply), `command.run`, `fix.stacked`.

## Where it lives

- `web/src/components/pr-tools.tsx`: the `Tools` panel.
- `core/pr-tools.ts`: the five tools, comment command parsing and dispatch, thread replies, the comment poll.
- `core/fix.ts`: the agent prompts, `/fix` and `/fix stacked`.
- `core/routes/reviews.http.ts`: `api/tools` and `api/fix-stacked`.
- `web/src/review-page.tsx`: the copy buttons and `Open fix PR`.
- `core/queue.ts`: hands comment webhooks to `runCommand` and `answerReplies`.

## Driving it with control

No journey yet. The stub model answers `OK` to every request that has no tools, so each tool and `/fix` stops at the model's error. Everything up to that point can be driven.

Preconditions:

- `control drive review-pr` has run, so #7 has a stored review with its finding.
- `<pr>` is #7's address, `<stub>/acme/shop/pulls/7`, URL-encoded. `<address>` is the same address unencoded (the `url` in `api/reviews?org=gitea~acme`).

- **List tools.** Run `control api GET "api/tools?org=gitea~acme"`. Five tools: `describe` (`Update PR description`), `ask` (input `Question`), `improve` and `docs` (`Post inline suggestions`), `changelog`.
- **Run Describe.** Run `control page "review?pr=<pr>" "click:button:Run" "see:custom/stub-model did not return valid JSON for Describe"`. The error shows next to the buttons, and `Post as comment` stays disabled.
- **Refusals.** Run `control api POST "api/tools?org=gitea~acme" '{"prUrl":"<address>","tool":"ask","action":"run"}'`. The reply is `Ask needs question`. With `"action":"comment"` the reply is `Run Ask first`, and the git server receives nothing.
- **Copy prompts.** Run `control page "review?pr=<pr>" "click:button:Copy prompt for all" "see:✓ Copied prompt"`. `agentPrompts.all` in `api/score?org=gitea~acme&pr=<pr>` starts `Fix 1 finding from a code review of pull request #7` and names `Discount divides by 10 instead of 100`.
- **Open fix PR.** Run `control page "review?pr=<pr>" "click:button:Open fix PR" "see:Opened fix PR with 1 fix."`. `stub-requests.jsonl` gets branch, contents and pull request writes for `codeotter/fix-7-aaaaaaa`, then a `/fix stacked` comment on #7.

## Gotchas

- Tool results are kept in server memory for each pull request and tool. `Post as comment` and the apply button need a successful `Run` in the same server process.
- `control page` has no picklist action, so only the first tool, Describe, runs from the page. Run the others with `control api POST api/tools`.
- The copy buttons need a clipboard (HTTPS or localhost); without one the page says `Could not copy`. Read the prompt from `agentPrompts`.
- Comment commands and thread replies cannot be driven here. The stub gives the comment poll no comments and grants nobody collaborator permission, and `control api` cannot sign a webhook. Report them as not covered.
- A suggestion of several lines is committed only when its finding has a `startLine`. Without one, `Open fix PR` lists it as skipped: `the review did not say which lines it replaces`.
- The stub's links are `http://`, so `Fix PR →` never appears after `Open fix PR`.
