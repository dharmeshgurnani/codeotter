# Analyzers

Settings › System › Analyzers lists gitleaks (secrets), Semgrep (SAST, `p/ci` rules) and Trivy (dependency vulnerabilities), whether each is available, and a `Download` button for the ones that are not. A repository turns each on in its Repository settings; the review then runs it on the changed files of the pull request, keeps the results on or near changed lines, and hands them to the language model as evidence that it confirms or rejects. The review page shows a `Static analysis` table.

## Sub-features

- `analyzers-list` shows each analyzer's `Checks`, pinned `Version`, `Source` (`PATH`, `Download`, `pip (venv)`) and `Status`.
- `analyzers-install` downloads a checksummed release archive (gitleaks, Trivy) or builds a venv with pip (Semgrep); the row polls its progress.
- `analyzers-delete` removes a downloaded copy; a copy found on `PATH` cannot be deleted.
- `analyzers-repo` turns each analyzer on per repository with the `Secrets`, `SAST (p/ci rules)` and `Dependency vulnerabilities` checkboxes in the `Review` section.
- `analyzers-evidence` runs the enabled ones during a review, with CodeOtter's own config, secrets redacted, at most 40 results.
- `analyzers-report` shows `Static analysis` on the review page: `Ran`, `Not installed`, `Timed out` or `Failed`, and `<kept> of <found>` on changed lines; confirmed findings carry the tool's name.

## How to get to it (user POV)

- Sidebar: `System`, then `Analyzers`. Direct address: `/settings/analyzers`. API: `GET api/settings/analyzers`.
- Per repository: sidebar, the repository, `Repository settings` (`/repo/<repo>/settings`), the `Review` section.
- Review page: the `Static analysis` disclosure, on any review whose repository has an analyzer on.
- Admins and owners for both settings pages. Analyzers run only when a language model is configured and it is not CodeReviewer.

## Where it lives

- `core/analyzers.ts`: the catalog, install and removal, the runs, result parsing, the changed-line filter, redaction and the prompt block.
- `core/settings-pages.ts`: the `analyzers` page and the per-repository checkboxes in the `repo` page.
- `core/review.ts`: starts the analysis with the head file texts and stores the run statuses on the review.
- `core/engines.ts`: puts the results in the prompt and keeps a finding's `analyzer` only when it matches a result.
- `web/src/review-page.tsx`: the `Static analysis` table.

## Driving it with control

No journey yet. The page and the repository setting can be driven; installs cannot, because the verify app is offline and has no tools or Python on `PATH`.

Preconditions:

- `control doctor` is all `ok`. For the repository steps, `control drive onboarding` has added `gitea~acme/shop`.

- **Open the page.** Choose `System`, `Analyzers` -> `control page settings/analyzers --name analyzers` -> gitleaks and Trivy read `Not installed`, Semgrep reads `Needs Python 3.10+` with `Download` disabled; `Source` is empty.
- **Turn one on.** `control api POST "api/settings/repo?org=gitea~acme&repo=gitea~acme/shop" '{"repo":{"gitleaks":true}}'` -> the reply's `values.repo.gitleaks` is `true`.
- **Second view.** `control page repo/gitea~acme/shop/settings --name repo-analyzers` -> the `Secrets` checkbox is checked.
- **Review evidence (not proved).** Run `control drive review-pr` afterwards -> the review page should show `Static analysis` with gitleaks `Not installed`. Not checked by any journey: report it as unverified.

## Gotchas

- Never choose `Download` or POST `api/settings/analyzers/download` in a verify run: it fetches from GitHub or PyPI and fails offline.
- The review only writes changed files it could read from the git server. With none, every analyzer reports `Ran` with `0 of 0` even when not installed.
- Analyzer files in the PR (`.gitleaks.toml`, `.semgrepignore`, `trivy.yaml`, `.trivyignore`...) are never copied; a PR cannot change what is scanned.
- `kept` counts only results within 3 lines of a changed line; a Trivy result counts only when an added line names the package. A large `found` with `kept` 0 is expected.
