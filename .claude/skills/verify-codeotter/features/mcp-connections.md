# MCP connections

A developer connects a coding agent such as Claude Code or Codex to CodeOtter. `MCP connections` shows the endpoint and creates a named `cot_…` token. The token is shown once, with setup lines ready to paste. The page lists each token with its last use and revokes tokens. A token acts as its account on `/mcp` only, and the agent gets CodeOtter's review tools and prompts there.

## Sub-features

- `mcp-endpoint` shows `Streamable HTTP` (`<app address>/mcp?org=<org>`) and `CLI (stdio)` (`codeotter connect <app address> --token <token>`).
- `mcp-create` creates a named token and shows it once under `New token`, with the lines for `Claude Code`, `Codex` and `mcp.json`.
- `mcp-list` lists `Name`, `Token` (`cot_…` and the last 4 characters), `Created` and `Last used`. An owner on PocketBase also sees `Account` and the tokens of every account.
- `mcp-revoke` revokes a token. The next `/mcp` call with it gets 401 `Invalid or revoked MCP token`.
- `mcp-protocol` answers JSON-RPC `initialize`, `ping`, `tools/list`, `tools/call`, `prompts/list` and `prompts/get`, including batches of up to 25.
- `mcp-tools` `codeotter_get_gates`, `codeotter_list_repos`, `codeotter_review_next`, `codeotter_get_review`, `codeotter_review_pr`, `codeotter_get_fix_prompts` and `codeotter_get_learned_rules`, each limited to the account's repositories and the `?org=` scope. `codeotter_review_diff` is in review-diff.md.
- `mcp-prompts` `review-changes`, `pre-merge-gate` and `fix-findings`.

## How to get to it (user POV)

- Sidebar: `Settings`, `Workspace`, then `MCP connections` (`/settings/mcp`). Every role can open it. A developer sees only their own tokens; an owner sees everyone's.
- In the agent, paste the `Claude Code` line (`claude mcp add --transport http codeotter <url> --header "Authorization: Bearer <token>"`), the `Codex` line, or `mcp.json`.
- Endpoint: `POST mcp` with `Authorization: Bearer cot_…`, or with a signed-in session. Any other method gets 405.
- API: `api/settings/mcp` (GET; POST `{"create":{"name":"…"}}`) and `api/settings/mcp/revoke` (POST `{"item":"<token id>"}`). The audit log records `mcp-token.create` and `mcp-token.revoke`.

## Where it lives

- `core/mcp-tokens.ts`: create, revoke, hashing, the token-to-account lookup, `lastUsed`.
- `core/settings-pages.ts`: the `MCP connections` page (`SETTINGS_PAGES.mcp`) and its setup lines.
- `core/routes/mcp.http.ts`: bearer or session auth, the Origin check, the body limit, batches.
- `core/mcp.ts`: the JSON-RPC methods, the tool and prompt definitions, the tool calls.

## Driving it with control

No journey yet. With file storage the visitor is the bootstrap owner, so tokens can be created and revoked from the page and the API. `control api` sends no `Authorization` header, so a token itself cannot be tried.

Preconditions:

- `control doctor` is all `ok`. The tools that read repositories or reviews need `control drive review-pr` first.

- **Open the page.** Run `control page settings/mcp --name mcp`. `Endpoint` shows `Streamable HTTP` and `CLI (stdio)`, the `Tokens` table is empty, and `New connection` waits for a name.
- **Create a token.** Run `control page settings/mcp "fill:textbox:Name:Laptop" "click:button:Create token" "see:Shown once. Copy it now."`. `New token` shows a `Token` starting `cot_` and the three setup lines.
- **Shown once.** Run `control api GET api/settings/mcp`. There is no `new` section, and the row reads `Laptop`, `cot_…<last 4>`, `Never`.
- **Name required.** Run `control api POST api/settings/mcp '{"create":{"name":""}}'`. The reply is `Name the connection`.
- **Revoke.** Run `control page settings/mcp "click:button:Revoke" "see:Revoked Laptop."`, or `control api POST api/settings/mcp/revoke '{"item":"<row id>"}'`. The row is gone after a reload.
- **Tool list.** Run `control api POST mcp '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`. Eight tools: the seven above and `codeotter_review_diff`.
- **Fix prompts.** Run `control api POST "mcp?org=gitea~acme" '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"codeotter_get_fix_prompts","arguments":{"pr":"<address>"}}}'`, where `<address>` is #7's address. The result names `Discount divides by 10 instead of 100`.
- **Audit.** Run `control page settings/audit --name audit`. There are `mcp-token.create` and `mcp-token.revoke` rows, and no token value.

## Gotchas

- The token appears only in the reply to the create request. A reload loses it.
- Without a bearer header, `control api` proves `/mcp` with the session and nothing about tokens. To try a token or a revoked one, send a request by hand.
- With file storage every token acts as `Owner`. Tokens per account, the `Account` column and SSO refusal need `--pocketbase` and sign-in. On PocketBase, creating a token without signing in fails with `Sign in to create an MCP token`.
- Each account can have at most 20 tokens, and a name is at most 60 characters.
- A request whose `Origin` names another host gets 403 `Cross-origin MCP request refused`.
- Tokens work on `/mcp` only. `api/*` ignores them.
