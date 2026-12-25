// Renders narration with Sarvam Bulbul: the "CodeOtter on Sarvam" film by default, or any text file.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { sarvam } from "./sarvam.net.ts";

const MAX_CHARS = 2500;
const VOICE = { model: "bulbul:v4-flash", speaker: "simran_en_therapist", language_code: "en-IN", temperature: 0.3, pace: 0.95, loudness: 0.8 };

export const FILM = [
  "Introducing CodeOtter. An open-source code review platform... now running on Sarvam A I.",
  "Just plug in Sarvam's Token Factory. Sarvam one-oh-five B reads every pull request, while Prism takes care of the scores and merge gates.",
  "You see the risk, the checks, and a walkthrough of every file.",
  "And every finding comes with the fix.",
  "CodeOtter, on Sarvam. Visit CodeOtter dot I O to get started... and run it on your own machine, or your own servers.",
];

export const spoken = (text: string): string => text.replace(/codeotter/gi, "Codotter").replace(/\s+/g, " ").trim();

export async function speak(text: string): Promise<Buffer> {
  const script = spoken(text);
  if (!script || script.length > MAX_CHARS) throw new Error(`Bulbul takes 1 to ${MAX_CHARS} characters, got ${script.length}`);
  const { audios } = await sarvam("text-to-speech", { ...VOICE, text: script });
  if (!Array.isArray(audios) || audios.length !== 1 || typeof audios[0] !== "string") throw new Error("Bulbul did not send one audio clip");
  return Buffer.from(audios[0], "base64");
}

if (resolve(process.argv[1] || "") === import.meta.filename) {
  const { values } = parseArgs({ options: { text: { type: "string" }, out: { type: "string", default: "voiceover.wav" } } });
  const wav = await speak(values.text ? readFileSync(values.text, "utf8") : FILM.join(" "));
  writeFileSync(values.out, wav);
  console.log(`${values.out}: ${wav.length} bytes`);
}
