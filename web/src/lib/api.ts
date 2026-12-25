// JSON calls to the CodeOtter server.
export const api = async (path: string, init?: RequestInit) => {
  const r = await fetch(path, init);
  const d = await r.json().catch(() => ({ error: `${r.status} ${r.statusText}` }));
  if (!r.ok) throw Object.assign(new Error(d.error || `${r.status}`), { status: r.status, login: !!d.login });
  return d;
};

export const post = async (path: string, body: unknown) => {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({ error: `${r.status}` }));
  if (!r.ok || d.error) throw new Error(d.error || `${r.status}`);
  return d;
};
