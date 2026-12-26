# Review language

A repository can have its reviews in one of ten Indian languages. The language model still reviews in English; Sarvam then translates the summary, the walkthrough, the findings and every fixed text of the posted comments (`POSTED` in `core/language.ts`), and the review page, the CLI's repositories view, the posted comments, the blast radius graph, the check run and the commit status show the translation. English is the default.

## Sub-features

- `language-key` saves and tests the Sarvam key.
- `language-choose` sets the language of one repository, and refuses it while no Sarvam key exists.
- `language-review` shows and posts the translated review; code, paths and identifiers stay as written.
- `language-labels` posts the fixed text (headings, columns, verdict, assessments, statuses, counts, graph labels, the Gitea and Forgejo review heading, the commit status line) translated, from `review.translation.labels`.
- `language-early` posts the triage comment, the triage statuses, the `Review running` check run and the pending `codeotter/checks` status with the labels of the repository's last review in the language (setting `labels:<repo>`), English before the first one.
- `language-original` keeps the English beside the translation.
- `language-refuse` fails the review with Sarvam's message and posts nothing.

## How to get to it (user POV)

- Sidebar: `System`, `Model provider`, the `Translation` row, `Settings for Translation` or `Test`. Owners and admins.
- Sidebar, under the repository: `Repository settings`, `Review`, `Review language`. Owners and admins.
- API: `POST api/settings/model` with `{"language":{…}}`, `POST api/settings/repo?org=<org>&repo=<id>` with `{"repo":{"language":"hi-IN"}}`.

## Where it lives

- `core/language.ts`: the languages, code protection, batching and `translateReview()`.
- `core/provider-defs.ts`: `SARVAM_LANGUAGE`, the address, model and character limit.
- `core/review.ts`: when the translation runs, the refusal before a review starts without a key, the triage comment, the inline review heading, and `earlyTranslation()` / `keepLabels()` for the labels kept per repository.
- `core/comments.ts`: the translated review and scores comments and graph labels; every fixed text goes through `sayer(review)`.
- `core/merge-checks.ts`: the translated check run and commit status lines.
- `core/forges.forge.ts`: `INLINE_MARK` and `ownReview()`, which recognise CodeOtter's review heading in any language.
- `tui/repositories.ts`: the CLI's repositories view shows the translation.
- `core/settings-pages.ts`: the `Review language` picklist and the `Translation` row.
- `web/src/review-page.tsx`: the translated text.

## Driving it with control

Preconditions:

- `control doctor` is all `ok`, on an instance of its own. The journey onboards it and sets the models and the Sarvam key.
- The stub's Sarvam address is `<stub>/sarvam`. It accepts one key and "translates" by putting the language code before each line: `[hi-IN] Discount divides by 10 instead of 100`.

- **Whole journey.** Run `control prove review-language`. Seven `ok` lines and exit code 0.
- **Choose a language without a key.** Step 1. The save is refused with `need a Sarvam API key`.
- **Save and test the key.** Step 2. The row reads `Connected` and `Test` answers `Connected, translated one sentence in … ms.`.
- **Choose the language.** Step 3. `Review language` still reads Hindi after a reload.
- **Review.** Step 4. The summary and the finding carry the `[hi-IN]` mark, the suggested code is unchanged.
- **Posted labels.** In `review-language/posted.json` the review comment reads `### 🦦 CodeOtter — [hi-IN] PR Review Summary` and `#### [hi-IN] Actionable Findings`; the inline comment header reads `[[hi-IN] HIGH]`.
- **Second view.** Step 5. `review-language/stored.json` has the English and the translation side by side, `review-language/posted.json` has the translated comments, `review-language/graph.mmd` the graph with `hi-IN` labels. The Gitea review heading reads `CodeOtter [hi-IN] Inline Suggestion`. `codeotter/checks` reads `pending Running checks: 1` (no Hindi review existed yet), then `success 1/1 [hi-IN] passed`.
- **Early texts.** Step 6. `POST api/triage` posts `### 🦦 CodeOtter — [hi-IN] Triage` (`review-language/triage.md`) and `[hi-IN]` triage statuses; the forced re-review's pending status reads `[hi-IN] Running checks: 1` (`review-language/statuses.json`).
- **Sarvam refuses.** Step 7. The page shows `Sarvam Translate 402: No credits available.` and the git server gets no new comment.

## Gotchas

- The stub proves the wiring, not the translation. Quality, and whether Sarvam keeps the `{{n}}` code markers, need a real key. Whether GitHub's Mermaid draws translated labels is not driven here: render the graph with mermaid.js.
- The agent transcript stays in English: it is what the model sent. Match a finding's whole title when checking that no English is left.
- Unchanged text is not translated again on a re-run in the same language, so a refusal shows only after the language or the text changes.
- The app's own labels on the review page and in the CLI and PR tools stay in English. Posted labels follow the review language.
- The Mermaid cleaner strips `[`, `]`, `"`, `|`, `<`, `>` and backticks from labels, so the stub's `[hi-IN] Blast radius` is drawn as `hi-IN Blast radius`. A real translation has none of these.
- Texts posted before a review's own translation (triage, `Review running`, the pending status) are English on a repository's first review in a language, and never wait for Sarvam.
- A review stored before the labels were translated posts English labels until it is re-run.
- `codeotter review --lang hi-IN` translates the CLI review's summary, walkthrough and findings; it takes the key from `SARVAM_API_KEY` or a saved Sarvam key, never from `--key`.
