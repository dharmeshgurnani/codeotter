// The Hono app: middleware, routes and error handling.
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { sameSite } from "./routes/middleware.http.ts";
import { webhooks } from "./routes/webhooks.http.ts";
import { reviews } from "./routes/reviews.http.ts";
import { onboarding } from "./routes/onboarding.http.ts";
import { settings } from "./routes/settings.http.ts";
import { auth } from "./routes/auth.http.ts";
import { site } from "./routes/site.http.ts";
import { auditRoutes } from "./routes/audit.http.ts";
import { mcpRoutes } from "./routes/mcp.http.ts";

export const app = new Hono();

app.use("/api/*", sameSite);
app.use("/score", sameSite);
app.use("/api/*", bodyLimit({ maxSize: 1e6, onError: (c) => c.json({ error: "Request body too large" }, 413) }));

app.route("/webhooks", webhooks);
app.route("/mcp", mcpRoutes);
app.route("/api", reviews);
app.route("/api/onboarding", onboarding);
app.route("/api/settings", settings);
app.route("/api/audit", auditRoutes);
app.route("/", auth);
app.route("/", site);

app.notFound((c) => c.json({ error: "Not found" }, 404));

app.onError((e, c) => {
  if (e instanceof HTTPException) return e.getResponse();
  const cause = e.cause;
  const detail = cause ? ` (${(typeof cause === "object" && (("code" in cause && cause.code) || ("message" in cause && cause.message))) || cause})` : "";
  const msg = e.message === "fetch failed" ? `Fetch failed: connection error or endpoint unreachable${detail}` : `${e.message}${detail}`;
  console.error(`[API Error] ${c.req.method} ${c.req.path}:`, e.stack || e);
  return c.json({ error: msg }, "status" in e && e.status === 403 ? 403 : 500);
});

/** Serves the app on port; onError gets listen failures such as EADDRINUSE. */
export function listen(port: number, onListening: () => void, onError: (e: NodeJS.ErrnoException) => void): void {
  const server = serve({ fetch: app.fetch, port }, onListening);
  server.setTimeout(0);
  server.on("error", onError);
}
