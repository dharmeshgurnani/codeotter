# Local models

Settings › System › Local models lists the catalog of models that run on this machine: System One models, language models and the runtimes that serve them. Nothing downloads until an admin chooses `Download` on a row; `Use` makes a downloaded model the active System One or language model, and the delete button removes its files.

## Sub-features

- `models-list` shows `System One models`, `Language models` and `Runtimes`, each a table with size, context, runtime, `Runs on` and `Status`.
- `models-download` fetches a model at its pinned revision with checksums, and its runtime with it; the row polls its progress. If the runtime install fails, the row shows `Runtime install failed: <reason>` with `Download` enabled for retry instead of `Downloaded` / `Active`, and `Use` refuses to activate the model.
- `models-use` makes a downloaded model active (`Active` badge) and stops the other sidecar of that kind.
- `models-delete` removes the files; deleting the active model resets that engine's provider.
- `models-runtime` shows each runtime (`ggmlc`, `llama.cpp`, `Python (PyTorch)`) as `Installed`, `Installing` (while in progress), the install error (when an install failed), `Fetched with the first download`, `Created with the first download`, `Needs Python 3.10+` or `No build for <platform>`, and `Idle` or `Running · <model>`.

## How to get to it (user POV)

- Sidebar: `System`, then `Local models`. Direct address: `/settings/models`.
- From Model provider: with a local provider saved, the `Status` field's hint reads `Download, switch or delete local models under Settings / Local models.`
- API: `GET api/settings/models`; row actions are `POST api/settings/models/<download|use|delete>` with `{"item":"<model id>"}`.
- Admins and owners only. Anonymous visitors only while no account exists or with `PR_SCORER_RECOVERY=1`.

## Where it lives

- `core/models.json`: the catalog: `runtimes` (laya, llama, codereviewer) and `models` (`kind: "s1"` or `"llm"`, files, sha256, revision).
- `core/settings-pages.ts`: the `models` page: rows, statuses, actions and the 2 s poll while downloading.
- `core/local-models.net.ts`: downloads, runtime install (archive per platform, GPU build first, or a Python venv), sidecars and `localStatus`.
- `core/providers.ts`: `LOCAL`, `RUNTIMES`, `DATA_DIR` and `modelReady`, which checks every file of a multi-file checkpoint.
- `core/runtimes/codereviewer/serve.py`: the CodeReviewer sidecar.
- `core/codereviewer.pi.ts`: CodeReviewer as a Pi model.

## Driving it with control

No journey yet. Only the page and its idle state can be driven: the verify app is offline and has no Python, so downloads and sidecars never run.

Preconditions:

- `control doctor` is all `ok`. Onboarding is optional; the page does not depend on repositories.

- **Open the page.** Choose `System`, `Local models` -> `control page settings/models --name models` -> three tables; every model row reads `Not downloaded`, `Delete <model>` is disabled and no row offers `Use`.
- **Runtimes.** Same page -> the `Python (PyTorch)` row reads `Needs Python 3.10+`; `ggmlc` and `llama.cpp` read `Fetched with the first download` on a platform with a build; `State` is `Idle`.
- **Use refuses a missing model.** `control api POST api/settings/models/use '{"item":"laya"}'` -> the error `Laya typed-decisions is not downloaded`; `api/settings/model` is unchanged.
- **Second view.** `control api GET api/settings/models` -> the same rows and `poll` 0 in each model section.

## Gotchas

- Never choose `Download` in a verify run, or POST `download`: it starts a real fetch from Hugging Face and GitHub, fails offline, and leaves a `Download failed` row for the rest of the run.
- Every row's button is named `Download`, so `click:button:Download` hits the first row. Another reason not to click it.
- `Use` only saves the provider. The sidecar starts on the first review that needs it (ports 47110 and 47120) and stops after 15 idle minutes, so `Running` never shows right after `Use`.
- Deleting the active language model switches the provider to `minimax`; deleting the active System One model sets it to `None`.
- Files land under `PR_SCORER_DATA` (`models/`, `runtime/<name>`); in a verify run that is `<home>/local`.
