// How browser tests and verification runs start the real server in a throwaway home.
import { resolve } from "node:path";
export type { chromium, Page } from "@playwright/test";

export const SERVER = resolve(import.meta.dirname, "..", "..", "core", "server.ts");
export const serverEnv = (home: string, port: number): Record<string, string> => ({
  CODEOTTER_HOME: home, PB_URL: "", PORT: String(port), REPO: "acme/shop", CODEOTTER_UPDATE_CHECK: "0", GH_TOKEN: "", LLM_API_KEY: "", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "",
});
