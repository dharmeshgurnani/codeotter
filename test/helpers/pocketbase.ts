// A fake PocketBase for tests that stub fetch or serve HTTP.
type Row = Record<string, unknown>;
interface OAuth { enabled: boolean; providers: { name: string; displayName?: string; authURL?: string }[] }
export interface PocketBaseCall { method: string; path: string; url: URL; filter: string; auth: string; body: Row }
/** Read on every call, so a test can change it while it runs. `collections` holds the read-only ones by name. */
export interface PocketBaseData { users?: Row[]; tokens?: Record<string, string>; settings?: Row; oauth?: OAuth; collections?: Record<string, Row[]> }
export type PocketBaseRoute = (call: PocketBaseCall) => Response | undefined;

export const PB = "http://pb.test";

/** A fetch that answers for `PB` and refuses every other host. `route` goes first; undefined falls through to `data`. */
export function fakePocketBase(data: PocketBaseData = {}, route: PocketBaseRoute = () => undefined): typeof fetch {
  const settings = (data.settings ??= {});
  const list = (items: Row[]) => Response.json({ items, page: 1, totalItems: items.length, totalPages: 1 });
  return async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== PB) throw new Error(`unexpected fetch ${url.href}`);
    const method = (init.method || "GET").toUpperCase();
    const path = url.pathname.replace(/^\/api\//, "");
    const filter = url.searchParams.get("filter") || "";
    const auth = new Headers(init.headers).get("authorization") || "";
    const body: Row = typeof init.body === "string" && init.body ? JSON.parse(init.body) : {};
    const own = route({ method, path, url, filter, auth, body });
    if (own) return own;

    const [, field, value] = /^(\w+)="(.*)"$/.exec(filter) || [];
    const oauth = data.oauth ?? { enabled: false, providers: [] };
    if (path === "health") return Response.json({ code: 200 });
    if (path === "collections/_superusers/auth-with-password") return Response.json({ token: "su" });
    if (path === "collections/users/auth-refresh") {
      const record = data.users?.find((u) => u.id === data.tokens?.[auth]);
      return record ? Response.json({ token: auth, record }) : Response.json({ message: "invalid" }, { status: 401 });
    }
    if (path === "collections/users/auth-methods") return Response.json({ oauth2: { enabled: oauth.enabled, providers: oauth.providers.map((p) => ({ name: p.name, displayName: p.displayName, state: "st", codeVerifier: "cv", authURL: `${p.authURL ?? ""}?redirect_uri=` })) } });
    if (path === "collections/users" && method === "GET") return Response.json({ oauth2: oauth });
    if (path === "collections/users" && method === "PATCH") { data.oauth = body.oauth2 as OAuth; return Response.json({}); }
    if (path === "collections/users/records" && method === "GET") return list(data.users ?? []);
    if (path === "collections/settings/records" && method === "GET" && field === "key") return list(value in settings ? [{ id: value, key: value, value: settings[value] }] : []);
    if (/^collections\/settings\/records(\/|$)/.test(path) && (method === "POST" || method === "PATCH")) { settings[String(body.key)] = body.value; return Response.json({ id: body.key, ...body }); }
    const rows = data.collections?.[/^collections\/(\w+)\/records$/.exec(path)?.[1] ?? ""];
    if (rows && method === "GET") {
      if (rows.length && filter && !field) return Response.json({ message: `fake PocketBase cannot filter ${path} by ${filter}` }, { status: 400 });
      return list(field ? rows.filter((r) => String(r[field]) === value) : rows);
    }
    return Response.json({ message: `fake PocketBase has no ${method} ${path}` }, { status: 404 });
  };
}
