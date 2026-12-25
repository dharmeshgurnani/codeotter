# Settings

Settings pages are tables and dialogs under Workspace and System in the sidebar. Model provider is the reference page: edit a row, save, test it, and find the change in the audit log. A saved secret is never shown again.

## Sub-features

- `settings-open` reaches a page from the sidebar.
- `settings-cold-open` opens a row dialog after loading the page without a saved organization.
- `settings-save` stores a change and keeps it after a reload.
- `settings-test` checks the saved connection and shows the answer.
- `settings-secret` never returns a saved key, in the page, the API or the audit log.
- `settings-audit` lists who changed what.
- `settings-refuse` rejects an invalid value and keeps the stored one.

## How to get to it (user POV)

- Sidebar: `System`, then `Model provider`. Sidebar: `Workspace`, then `Audit log`.
- Direct address: `/settings/<page>`, for example `/settings/model`, `/settings/git`, `/settings/oauth`, `/settings/audit`.

## Where it lives

- `core/settings-pages.ts`: every page as JSON (`SETTINGS_PAGES`), its access level, save and row actions.
- `core/routes/settings.http.ts`: reading, saving and row actions, audited through `settingsChanges()`.
- `web/src/settings-page.tsx`: the page shell that loads a page and renders it.
- `web/src/components/json-form.tsx`: the one renderer for every settings field.
- `web/src/app-sidebar.tsx`: the Workspace and System menus.
- `core/audit.ts`: the audit log, masking and its page.

## Driving it with control

Preconditions:

- `control doctor` is all `ok`. The journey onboards the instance if needed.

- **Whole journey.** Run `control drive settings`. Seven `ok` lines and exit code 0.
- **Open the page.** Choose `System`, `Model provider`. Step 1, or `control page settings/model --name model`. A table lists `Language model` and `System One`, both `Connected`, and `Translation` (see [Review language](./review-language.md)).
- **Edit and save.** Choose `Settings for Language model`, change `Base URL`, enter an `API key`, choose `Save`. Step 2. The dialog closes and the save answers 200.
- **Test the connection.** Choose `Test` on the row. Step 3, or `control page settings/model "click:button:Test" "see:Connected, model answered in" --name model-test`. A notice reads `Connected, model answered in 0.0s.`
- **Reload.** Reopen the dialog after a reload. Step 4, or `control page settings/model "click:button:Settings for Language model" --name model-dialog`. `Base URL` has the new value and `API key` is empty.
- **Audit log.** Choose `Workspace`, `Audit log`. Step 5, or `control page settings/audit --name audit`. A `model-provider.update` row shows the new address and the key as `••••`.
- **Second view.** Run `control api GET api/settings/model`. Step 6. Same address, no key anywhere in the reply.
- **Invalid value.** Run `control api POST api/settings/model '{"llm":{"provider":"nope"}}'`. Step 7. The reply is `Unknown provider nope` and the stored provider is unchanged.
- **First visit without a saved organization.** Open `/settings/model` and choose `Settings for Language model` when the row appears. Not a step of the journey: `web/e2e/smoke.spec.ts` covers it in CI. The page requests the table once in the selected organization, and the dialog stays open.

## Gotchas

- The audit page has a hidden list of every action name. Look for the table row, not for the text.
- `Connected` in the table means configured. Only `Test` contacts the model.
- Use this recipe only on an instance you launched. Saving over real credentials destroys them.
