// Small checks and conversions of untrusted values, shared with the CLI.
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Text from a model without HTML comments, which carry CodeOtter's own markers. */
export const cleanText = (x: unknown, max: number): string => String(x ?? "").replace(/<!--[\s\S]*?(-->|$)/g, "").slice(0, max);
export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** The JSON object in a model reply that may have text around it; throws when there is none. */
export const parseJsonReply = (text: string): Record<string, unknown> => JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
/** Whether a configured server address points at this machine. */
export const isLocalUrl = (url: string): boolean => /localhost|127\.0\.0\.1/.test(url);
export const isLocalHost = (hostname: string): boolean => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
