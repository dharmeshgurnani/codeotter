// One call to the Sarvam API, with the key from SARVAM_API_KEY.
const BASE = "https://api.sarvam.ai";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function sarvam(path: "text-to-speech" | "translate", body: Record<string, string | number>): Promise<Record<string, unknown>> {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new Error("SARVAM_API_KEY is not set");
  const res = await fetch(`${BASE}/${path}`, {
    method: "POST",
    headers: { "api-subscription-key": key, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  let reply: unknown = null;
  try { reply = JSON.parse(text); } catch {}
  if (!res.ok) {
    const error = isRecord(reply) && isRecord(reply.error) ? reply.error.message : text;
    throw new Error(`Sarvam ${path} ${res.status}: ${String(error || res.statusText).slice(0, 300)}`);
  }
  if (!isRecord(reply)) throw new Error(`Sarvam ${path} sent an unreadable reply`);
  return reply;
}
