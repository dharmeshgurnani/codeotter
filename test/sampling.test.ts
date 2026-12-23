// Which models get no temperature.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

Object.assign(process.env, { CODEOTTER_HOME: mkdtempSync(join(tmpdir(), "codeotter-sampling-")), PB_URL: "", CODEOTTER_UPDATE_CHECK: "0" });
const { refusesTemperature } = await import("../core/sampling.ts");

test("refusesTemperature names the models that reject sampling parameters", (ctx) => {
  const refuses = [
    "claude-opus-5", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2", "claude-sonnet-5.1",
    "anthropic/claude-opus-5-6", "openrouter/anthropic/claude-sonnet-5",
    "gpt-5", "gpt-5-mini", "gpt-5.2", "openai/gpt-5", "gpt-6", "gpt-10", "gpt-chat-latest",
    "o1", "o3-mini", "o4-mini", "openai/o3",
  ];
  const accepts = [
    "claude-sonnet-4-5", "claude-opus-4-1", "claude-3-5-haiku", "claude-opus-50", "claude-sonnet-5x",
    "gpt-4o", "gpt-4.1", "gpt-4o-mini", "my-gpt-5", "chatgpt-4o-latest",
    "qwen2.5-coder:latest", "deepseek-coder-v2", "llama3.1", "mistral-large", "ollama", "gemini-2.5-pro", "",
  ];
  for (const m of refuses) assert.equal(refusesTemperature(m), true, m);
  ctx.diagnostic(`no temperature: ${refuses.length} ids (Claude 5 family, GPT-5 and later, gpt-chat, o-series, with or without a provider prefix)`);
  for (const m of accepts) assert.equal(refusesTemperature(m), false, m);
  ctx.diagnostic(`temperature kept: ${accepts.length} ids (Claude 4 and earlier, GPT-4 family, open models, ids that only contain a match)`);
});
