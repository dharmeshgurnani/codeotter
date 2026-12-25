// Translates a Markdown block from English with Sarvam Translate; code, links and the CodeOtter name stay as written.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { sarvam } from "./sarvam.net.ts";

const MAX_CHARS = 2000;
const KEEP = /(`+)[^`](?:[\s\S]*?[^`])?\1(?!`)|\]\([^)\s]*\)|https?:\/\/[^\s<>)\]]+|\bCodeOtter\b/g;
const MARK = /\{\{\s*(\d+)\s*\}\}/g;

export async function translateMarkdown(markdown: string, language: string): Promise<string> {
  const kept: string[] = [];
  const input = markdown.trim().replace(KEEP, (code) => `{{${kept.push(code) - 1}}}`);
  if (!input || input.length > MAX_CHARS) throw new Error(`Sarvam Translate takes 1 to ${MAX_CHARS} characters, got ${input.length}`);
  const { translated_text: out } = await sarvam("translate", { input, source_language_code: "en-IN", target_language_code: language, model: "sarvam-translate:v1" });
  if (typeof out !== "string" || !out.trim()) throw new Error("Sarvam Translate sent no translation");
  const marks = [...out.matchAll(MARK)].map((m) => Number(m[1])).sort((a, b) => a - b);
  if (marks.join() !== kept.map((_, i) => i).join()) throw new Error(`Sarvam Translate changed the protected text:\n${out}`);
  return `${out.trim().replace(MARK, (_, i: string) => kept[Number(i)])}\n`;
}

if (resolve(process.argv[1] || "") === import.meta.filename) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { to: { type: "string", default: "hi-IN" }, out: { type: "string" } } });
  if (positionals.length !== 1 || !values.out) throw new Error("Usage: node marketing/sarvam/translate.ts <file.md> --out <file.md> [--to hi-IN]");
  writeFileSync(values.out, await translateMarkdown(readFileSync(positionals[0], "utf8"), values.to));
  console.log(values.out);
}
