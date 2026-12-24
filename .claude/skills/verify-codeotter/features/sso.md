# Enterprise SSO

An admin connects one OpenID Connect identity provider from its issuer URL. CodeOtter reads the issuer's discovery document on save. Invites for SSO match by email, and only when the email is verified and its domain is allowed. Auto-admit lets those domains in as developers. Require SSO hides every other sign-in button and ends sessions of accounts without an SSO identity. Turning a provider on, the first owner and refused accounts are in [Sign-in](./sign-in.md).

## Sub-features

- `sso-discovery` reads `<issuer>/.well-known/openid-configuration` on save and refuses a mismatched or incomplete document.
- `sso-domains` limits email matching to `Allowed email domains`. With none set, nothing matches by email.
- `sso-invite` invites an email in an allowed domain on `Manage accounts`.
- `sso-auto-admit` admits a verified email in an allowed domain as developer with no repositories.
- `sso-require` shows only the SSO button and refuses other providers and accounts without an SSO identity.
- `sso-recovery` sets aside Require SSO and makes anonymous visitors owner while `PR_SCORER_RECOVERY=1`.
- `sso-issuer-lock` keeps the issuer while accounts are linked to it.

## How to get to it (user POV)

- Sidebar: `Settings`, `System`, then `Auth providers`, or `/settings/oauth`. Admins and owners.
- Row `OpenID Connect (SSO)` (`<Display name> (SSO)` once on): switch it on. The dialog has `Issuer URL`, `Display name`, `Client ID`, `Client secret`, `Allowed email domains`, `Auto-admit`, `Require SSO` and `Redirect URI`, then `Save`.
- Sign in: `/login`, `Continue with <Display name>` (`Continue with SSO` without one).
- API: `api/settings/oauth` with body key `ssooauth`. Sign-in starts at `api/auth/start?provider=sso` and returns to `/auth/callback`.
- Recovery: start the server with `PR_SCORER_RECOVERY=1`.

## Where it lives

- `core/settings-pages.ts`: `ssoRow`, `discoverOidc`, `parseDomains`, and the `oauth` page's save of the `oidc2` provider and settings key `sso`.
- `core/access.ts`: `ssoEmail`, `admit()` auto-admit, `ssoRequired`, `ssoAllows`, `RECOVERY`.
- `core/routes/auth.http.ts`: `api/login` hides other providers, `api/auth/start` and `/auth/callback` refuse them.
- `test/sso.test.ts`: email matching and Require SSO against a stub issuer.
- `test/integration/sso.test.ts`: the live OpenID Connect run behind `pnpm test:sso`.

## Driving it with control

No journey yet. The stub has no OpenID Connect issuer, so only the save refusals can be driven.

Preconditions:

- `control launch --pocketbase`. Before any account the visitor is owner. After `control drive sign-in`, `api` acts as owner `olive`.

- **No client ID.** `control api POST api/settings/oauth '{"ssooauth":{"enabled":true,"issuer":"<stub URL>"}}'` -> `SSO client ID is required`.
- **No discovery document.** Add `"clientId":"c","clientSecret":"s"` -> `OIDC discovery failed at <stub URL>/.well-known/openid-configuration: 404`, and the row stays `Not connected`.
- **Bad issuer.** `"issuer":"http://idp.example.com"` -> `Issuer URL must be an https URL without credentials`. Plain http only works for localhost.
- **Login list.** `control api GET api/login` -> `providers` has no `sso` entry.

## Gotchas

- Without PocketBase the page reads `Sign-in requires PocketBase (PB_URL).`
- A successful save, sign-in, domain matching, auto-admit and Require SSO need a real issuer. Run `pnpm test:sso` (needs Docker) or `node --test test/sso.test.ts`, and report the rest as not covered.
- `control launch` cannot set `PR_SCORER_RECOVERY`, so recovery is not driven.
- Require SSO logs out every account without an SSO identity, the owner included. Only `PR_SCORER_RECOVERY=1` gets back in.
- Turning the SSO row off also clears `Require SSO`.
- The validation order is client ID, client secret, then discovery, so an error message names the first problem only.
