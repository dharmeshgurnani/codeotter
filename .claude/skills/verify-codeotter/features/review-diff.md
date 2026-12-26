# Review a diff

A developer reviews a change that is not a pull request yet. The `codeotter` command, a CI job and a coding agent over MCP all send a diff and get the same verdict, scores, gates and findings back. A model that does not answer fails the review; no score is made up.

## Sub-features

- `diff-json` prints the review as JSON.
- `diff-stdin` reads the diff from standard input and prints a scorecard.
- `diff-ci` exits 1 when a merge gate fails.
- `diff-mcp` returns the same review to a coding agent.
- `diff-model-down` reports the model's error and exits non-zero.

## How to get to it (user POV)

- Run `codeotter review --diff <file>`, or `codeotter review --diff -` with a diff on standard input.
- Run `codeotter ci --diff <file>` in a pipeline.
- Call the `codeotter_review_diff` tool on `/mcp`.

## Where it lives

- `tui/codeotter.ts`: the `codeotter review` and `codeotter ci` commands, the scorecard and the JSON output.
- `tui/review-output.ts`: strips control characters from model text.
- `core/routes/mcp.http.ts`: the `/mcp` endpoint.
- `core/mcp.ts`: the MCP tools, `codeotter_review_diff` among them.
- `core/review.ts`: the review both entry points run.
- `core/server.ts`: `reviewDiff()`, the CLI's model choice, its System One default and `--lang`.
- `core/diff-parse.ts`: the diff parser.

## Driving it with control

Preconditions:

- `control doctor` is all `ok`. The journey sets the models; it needs no repository and no browser.

- **Whole journey.** Run `control drive review-diff`. Five `ok` lines and exit code 0.
- **JSON review.** Run `codeotter review --diff change.diff --json`. Step 1. Exit code 0, verdict `request_changes`, a finding on `src/price.ts` line 3. The quality score is not 55, so it came from System One.
- **Standard input.** Pipe a diff. Step 2, or save one with `git diff > change.diff` and run `control cli --input change.diff -- review --diff -`. The scorecard reads `Analyzing changes from standard input` and lists the finding.
- **CI gate.** Run `codeotter ci --diff change.diff`. Step 3. Exit code 1 and `Merge Gate Check Failed`.
- **MCP.** Call `codeotter_review_diff`. Step 4. The tool result has the same finding.
- **Model down.** Review with an endpoint that answers 404. Step 5. A non-zero exit code, `Review failed: LLM 404` and no scorecard.
- **Proof.** Read `cli.json`, `cli-scorecard.txt`, `ci.txt`, `mcp.json` and `model-down.txt` in `review-diff/` of the evidence folder.

## Gotchas

- `cli` runs in the run's home, not in your checkout. Pass a diff with `--input` or an absolute path.
- The CLI reviews with the settings saved in that home. Before `drive review-diff` or another journey has run, every review fails with `No model configured`, because the run's environment has no provider key variable. With one (`SARVAM_API_KEY` for example) and nothing saved, the CLI reviews with that provider; for Sarvam, Sarvam Prism scores it. The stub cannot stand in for that: the preload refuses api.sarvam.ai, so it is covered by `test/sarvam-cli.test.ts` and a real key.
- `--lang <code>` translates the CLI review through `translateReview()` in `core/language.ts`. Covered by `test/sarvam-cli.test.ts` and a real key, not by this journey.
- The first scorecard line names the models, `sarvam/sarvam-105b + sarvam/sarvam-prism`.
- Reviewing the working tree (`codeotter review` without `--diff`) needs git, which a verification run hides. Not covered.
- The stub returns the same finding on `src/price.ts` for any diff, even one that does not touch that file.
- On Windows the model-down step records exit code 3221226505 instead of 1: the CLI prints the error, then Node crashes while exiting. That is a CodeOtter bug, not a harness failure. Expect 1 elsewhere.
