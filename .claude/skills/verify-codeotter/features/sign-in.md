# Sign-in

An owner turns on a sign-in provider. The first account to sign in becomes the owner; from then on visitors must sign in, and an account without an invite is refused and not kept.

## Sub-features

- `signin-bootstrap` treats a visitor as owner while no account exists.
- `signin-provider` turns a provider on with a client id and secret.
- `signin-first` makes the first account the owner.
- `signin-anonymous` refuses visitors once an account exists.
- `signin-uninvited` refuses an account without an invite and deletes it.

## How to get to it (user POV)

- Sidebar: `System`, then `Auth providers`, to turn a provider on.
- Sidebar: `Sign in` at the bottom, or `/login`, to sign in.

## Where it lives

- `web/src/login-page.tsx`: the sign-in page.
- `core/routes/auth.http.ts`: OAuth2 sign-in through PocketBase and the session.
- `core/access.ts`: roles, `admit()` and invites, bootstrap and recovery.
- `core/settings-pages.ts`: the `oauth` page (Auth providers).
- `core/pb_migrations/`: the `users` collection.

## Driving it with control

Preconditions:

- An instance with PocketBase and no account: `control launch --pocketbase`, then `control doctor` reports storage `pocketbase`. `control prove sign-in` adds PocketBase by itself.

- **Whole journey.** Run `control drive sign-in`. Six `ok` lines and exit code 0.
- **Before any account.** Call an owner page as a visitor. Step 1. `api/settings/accounts` answers 200.
- **Turn Gitea on.** Open `Auth providers`, switch `Gitea` on, fill `Client ID` and `Client secret`, choose `Save`. Step 2. The row reads `Connected`.
- **Sign in.** Open `/login`, choose `Continue with Gitea`. Step 3. The browser returns to Home and the sidebar shows `olive`.
- **Role.** Run `control api GET api/me`. Step 4. Name `olive`, role `owner`.
- **Visitor.** Call the same owner page without a session. Step 5. 403 and `Sign in to continue`.
- **Uninvited account.** Sign in as `mallory` in a separate browser. Step 6. `Not invited: ask an owner for an invite`, and the account list does not contain `mallory`.

## Gotchas

- Without PocketBase there is no sign-in at all, and the sidebar says `Sign-in unavailable`.
- The journey creates the first account, so it runs once per instance.
- After it, `page` and `api` act as `olive`, and `doctor` reports that anonymous access is refused.
- Only Gitea is driven. The other providers and OpenID Connect need their own identity server; report them as not covered. `pnpm test:sso` covers OpenID Connect and needs Docker.
