// Hosted language model providers: the one list the server, the web app and the CLI read.
export interface CloudProviderDef {
  label: string;
  api: string;
  baseUrl: string;
  models: string[];
  cliModel?: string;
  keyEnv?: string;
  keyUrl?: string;
  noKey?: boolean;
  maxTokens?: number;
}

/** Sarvam's translation model; `chars` is what one request takes. */
export const SARVAM_LANGUAGE: { label: string; baseUrl: string; keyEnv: string; keyUrl: string; model: string; chars: number; lidChars: number } = {
  label: "Sarvam", baseUrl: "https://api.sarvam.ai", keyEnv: "SARVAM_API_KEY", keyUrl: "https://indus.sarvam.ai/key-management",
  model: "sarvam-translate:v1", chars: 2000, lidChars: 1000,
};

export const PROVIDER_DEFS: Record<string, CloudProviderDef> = {
  anthropic: { label: "Anthropic", api: "anthropic", baseUrl: "https://api.anthropic.com", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-4-5"], cliModel: "claude-sonnet-5-5", keyEnv: "ANTHROPIC_API_KEY", keyUrl: "https://console.anthropic.com/settings/keys" },
  openai: { label: "OpenAI (ChatGPT)", api: "openai", baseUrl: "https://api.openai.com/v1", models: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna"], keyEnv: "OPENAI_API_KEY", keyUrl: "https://platform.openai.com/api-keys" },
  gemini: { label: "Google Gemini", api: "openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", models: ["gemini-2.5-flash", "gemini-2.5-pro"], keyEnv: "GEMINI_API_KEY", keyUrl: "https://aistudio.google.com/apikey" },
  minimax: { label: "MiniMax", api: "openai", baseUrl: "https://api.minimax.io/v1", models: ["MiniMax-M3", "MiniMax-M2.5"], cliModel: "MiniMax-M2.5", keyEnv: "MINIMAX_API_KEY", keyUrl: "https://platform.minimax.io/user-center/basic-information/interface-key" },
  openrouter: { label: "OpenRouter", api: "openai", baseUrl: "https://openrouter.ai/api/v1", models: ["typesafe/jev-router", "anthropic/claude-sonnet-5", "openai/gpt-6.2-sol", "qwen/qwen3-coder", "deepseek/deepseek-chat"], cliModel: "anthropic/claude-sonnet-5", keyEnv: "OPENROUTER_API_KEY", keyUrl: "https://openrouter.ai/keys" },
  groq: { label: "Groq", api: "openai", baseUrl: "https://api.groq.com/openai/v1", models: ["openai/gpt-oss-120b"], keyEnv: "GROQ_API_KEY", keyUrl: "https://console.groq.com/keys" },
  deepseek: { label: "DeepSeek", api: "openai", baseUrl: "https://api.deepseek.com/v1", models: ["deepseek-flash", "deepseek-v4-pro"], keyEnv: "DEEPSEEK_API_KEY", keyUrl: "https://platform.deepseek.com/api_keys" },
  sarvam: { label: "Sarvam Token Factory", api: "openai", baseUrl: "https://api.sarvam.ai/v2", models: ["sarvam-105b", "glm5.3-flash", "deepseekv4.1-flash-1214", "gemma4", "qwen38-27b", "glm5.3"], keyEnv: "SARVAM_API_KEY", keyUrl: "https://indus.sarvam.ai/key-management", maxTokens: 32000 },
  ollama: { label: "Ollama (local)", api: "openai", baseUrl: "http://localhost:11434/v1", models: ["qwen2.5-coder:latest", "deepseek-coder-v2:latest", "llama3.1:latest"], noKey: true },
  custom: { label: "Custom OpenAI-compatible", api: "openai", baseUrl: "", models: [] },
};
