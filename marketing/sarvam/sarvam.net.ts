// One call to the Sarvam API, with the key from SARVAM_API_KEY.
const BASE = "https://api.sarvam.ai";

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function sarvam(path: string, body?: Record<string, string | number> | FormData): Promise<Record<string, unknown>> {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new Error("SARVAM_API_KEY is not set");
  const json = body !== undefined && !(body instanceof FormData);
  const res = await fetch(`${BASE}/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "api-subscription-key": key, ...(json ? { "content-type": "application/json" } : {}) },
    body: json ? JSON.stringify(body) : body,
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  let reply: unknown = null;
  try { reply = JSON.parse(text); } catch {}
  if (!res.ok) {
    const error = isRecord(reply) && isRecord(reply.error) ? reply.error.message : isRecord(reply) ? reply.message ?? reply.detail : text;
    throw new Error(`Sarvam ${path} ${res.status}: ${String(error || res.statusText).slice(0, 300)}`);
  }
  if (!isRecord(reply)) throw new Error(`Sarvam ${path} sent an unreadable reply`);
  return reply;
}

export async function download(url: string, headers: Record<string, string> = {}): Promise<Buffer> {
  if (!url.startsWith("https://")) throw new Error("Sarvam sent a download link that is not https");
  const res = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Sarvam download ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
