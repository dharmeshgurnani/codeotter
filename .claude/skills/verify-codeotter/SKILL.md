---
name: verify-codeotter
description: "Launch a throwaway CodeOtter (web UI, HTTP API, MCP and the codeotter CLI) against a local stub model and git server, drive it the way a user does, and keep screenshots, transcripts and API replies as evidence. Use to prove a behaviour change in this repository before opening a pull request, to reproduce a reported bug in the running app, or when asked to run, screenshot or verify CodeOtter."
---

# Verify CodeOtter

One script does everything. Run it from the repository root:

```bash
node .claude/skills/verify-codeotter/control.ts prove review-pr
```

`prove <feature...>` launches a fresh instance, runs the doctor, drives the named journeys, writes the evidence and cleans up, also when a step fails. Exit code 0 means every step held. The journeys are `onboarding`, `settings`, `review-diff`, `review-pr`, `review-language` and `sign-in`; [features/README.md](features/README.md) says which user paths each one covers. Below, `control` stands for `node .claude/skills/verify-codeotter/control.ts`.

Rules that hold for every run:

- Drive only an instance this script launched. The developer's own CodeOtter may be running on 4747, 5173, 3000 or 8090; the script never uses those ports, and neither do you.
- Never run a save-then-clear flow against an instance you did not launch.
- No real API keys or tokens. The stub answers as the language model, System One, Sarvam's translation API, and a Gitea server.
- Stop instances with `control cleanup`, never by process name.

## Launch

Once per checkout:

```bash
pnpm install && pnpm -C web install && pnpm -C web exec playwright install chromium
```

Then `control launch`, or `control launch --pocketbase` when the change touches sign-in, accounts or stored records. It rebuilds `web/dist` when `web/src` is newer, creates an empty home in the system temp directory, picks free ports, starts the stub, PocketBase if asked, and the server, and returns when the health check, the web page and the login endpoint all answer. It prints the run id, URL, stub URL, home and evidence folder.

- The app starts with an allow-listed environment: no inherited keys, an empty `PATH` (so no `gh`, `git` or `pocketbase`), and a preload that refuses every request that leaves this machine.
- Launch does not onboard. `drive onboarding` walks the wizard; every other journey that needs a repository sets one up first.
- Several runs can be up at once. Pass `--run <id>` to the other commands then.
- `--pocketbase` needs the binary in `.pb/` of this checkout or of the main checkout (`pnpm dev` downloads it there), or on `PATH`. The data directory is always a throwaway one.

## Doctor

`control doctor` is read-only and exits 1 if the instance is not worth driving. It checks that each process is one this run started, the ports and home are throwaway ones, version and storage are the expected ones, the URL belongs to this instance, and neither `core/` nor `web/src` changed since launch. Run it first when anything looks off. A failed `build` check means you are looking at old code: clean up and launch again.

## Drive

Mapped journeys: `control drive settings review-pr`. For your own change, go beyond the journeys with the same handles:

```bash
control page settings/model "click:button:Test" "see:Connected, model answered in" --name model-test
control page "" --name home
control api GET api/onboarding/status
control api POST api/settings/model '{"llm":{"provider":"nope"}}'
control cli --input change.diff -- review --diff - --json
```

- `page <path> [action...]` opens a page in Chromium, performs the actions in order and saves a screenshot and the accessibility tree. Actions are `click:<role>:<name>`, `fill:<role>:<name>:<value>` and `see:<text>`; names are exact. Each call is a new page, so put one flow in one call. The sign-in session carries over.
- Read `*.aria.yml` to find role names. Prefer them over CSS selectors and coordinates.
- `api` calls the server with the session of the last `page`; `cli` runs the real `codeotter` command in the run's home.
- Write paths without the leading slash. Git Bash turns `/settings/model` into a Windows path.
- A new or changed user path belongs in the map: change its file in `features/`, and its steps in `journeys.ts` when it has a journey. Features without a journey are in the map too; their files say `No journey yet.` and list the `page` and `api` calls that drive them.

## Evidence

Everything lands in `.local/verify/<run id>/evidence/` (ignored by git):

- `summary.md`: revision, doctor output, every step with what was observed, and the file list. `control evidence` rewrites and prints it.
- `<feature>/`: numbered screenshots with their accessibility trees, CLI output, API replies.
- `pages/`: captures from `page`. `failure-*.png` and `.aria.yml`: the page at the moment a step failed.
- `stub-requests.jsonl`: every request the app sent to the model and the git server. `server.log`, `pocketbase.log`, `stub.log`.

A proof holds when it:

- goes through the real entry point (page, command, API), not an internal function;
- shows the action and the state after it, not only the last screen;
- confirms a write in a second view: reload, the API, or `stub-requests.jsonl` for what reached the git server;
- says what was not exercised and why.

Only the model and the git server are stubbed. The stub's review is fixed text, so a run proves the plumbing around a review, not the quality of one. Git is not on the app's `PATH` and the stub has no TLS, so the review agent works from the diff alone: its file tools and sandbox runs are not exercised here.

In the pull request, paste the commands and `summary.md`, and drag in the screenshots that show the change.

## Cleanup

`control cleanup` stops the processes this run started (each recorded process id is checked against this run's home first), deletes the temp home and keeps the evidence folder. `prove` always does this. Run it after every failed attempt with `launch` too. Delete old folders under `.local/verify/` yourself when you no longer need them.

## Helpers

| File | Holds |
| --- | --- |
| `control.ts` | The commands. `control help` lists them |
| `instance.ts` | Launch, doctor, cleanup and the isolated environment |
| `browser.ts` | Chromium, screenshots, page actions |
| `journeys.ts` | The mapped journeys, plus the `api` and `cli` calls |
| `stub.ts`, `fixture.ts` | The stub model, System One, Sarvam and Gitea server, and the pull request they serve |
| `offline.ts` | The preload that refuses outside requests |
