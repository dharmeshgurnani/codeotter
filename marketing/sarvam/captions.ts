// Writes SRT captions for a video or audio file with Sarvam Saaras speech-to-text and word timestamps.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { isRecord, sarvam } from "./sarvam.net.ts";

const RATE = 16_000;
const MAX_SECONDS = 29;
const MIN_SECONDS = 15;
const FRAME = RATE / 10;
const KEYTERMS = ["CodeOtter", "codeotter.io", "Sarvam", "Sarvam Prism", "Token Factory", "sarvam-105b"];
const LINE_CHARS = 42;
const CUE_SECONDS = 6;

export type Word = { text: string; start: number | null; end: number | null };
export type Cue = { start: number; end: number; text: string };

const pcmOf = (file: string): Buffer =>
  execFileSync("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", String(RATE), "-f", "s16le", "-"], { maxBuffer: 1 << 30 });

const loudness = (pcm: Buffer, from: number): number => {
  let sum = 0;
  for (let i = from; i < from + FRAME; i++) sum += pcm.readInt16LE(i * 2) ** 2;
  return sum;
};

export function cutPoints(pcm: Buffer): number[] {
  const samples = pcm.length / 2;
  const cuts = [0];
  while (samples - cuts[cuts.length - 1] > MAX_SECONDS * RATE) {
    const from = cuts[cuts.length - 1];
    let best = from + MAX_SECONDS * RATE - FRAME;
    for (let at = from + MIN_SECONDS * RATE; at <= from + MAX_SECONDS * RATE - FRAME; at += FRAME) {
      if (loudness(pcm, at) < loudness(pcm, best)) best = at;
    }
    cuts.push(best + FRAME / 2);
  }
  return [...cuts, samples];
}

const wav = (pcm: Buffer): Buffer => {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
};

async function transcribe(pcm: Buffer, language: string): Promise<Word[]> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(wav(pcm))], { type: "audio/wav" }), "clip.wav");
  form.append("model", "saaras:v4");
  form.append("mode", "transcribe");
  form.append("language_code", language);
  form.append("timestamp_granularity", "word");
  form.append("keyterms", JSON.stringify(KEYTERMS));
  const { words } = await sarvam("speech-to-text", form);
  if (!Array.isArray(words)) throw new Error("Saaras sent no word timestamps");
  return words.map((w): Word => {
    if (!isRecord(w) || typeof w.text !== "string") throw new Error("Saaras sent an unreadable word");
    const time = (v: unknown) => (typeof v === "number" ? v : null);
    return { text: w.text, start: time(w.start), end: time(w.end) };
  });
}

export function toCues(words: Word[]): Cue[] {
  const phrases: Cue[][] = [];
  let phrase: Cue[] = [];
  for (const w of words) {
    const text = w.text.trim();
    if (!text) continue;
    const last = phrase.at(-1) ?? phrases.at(-1)?.at(-1);
    const start = w.start ?? last?.end ?? 0;
    if (phrase.length && last && start - last.end >= 0.8) {
      phrases.push(phrase);
      phrase = [];
    }
    phrase.push({ start, end: w.end ?? start, text });
    if (/[.?!]$/.test(text)) {
      phrases.push(phrase);
      phrase = [];
    }
  }
  phrases.push(phrase);
  return phrases.filter((p) => p.length).flatMap((p) => {
    const chars = p.map((w) => w.text).join(" ").length;
    const parts = Math.max(Math.ceil(chars / (2 * LINE_CHARS)), Math.ceil((p[p.length - 1].end - p[0].start) / CUE_SECONDS));
    const cues: Cue[] = [];
    let at = 0;
    for (const w of p) {
      const part = Math.min(parts - 1, Math.floor(((at + w.text.length / 2) * parts) / chars));
      at += w.text.length + 1;
      const cue = cues[part];
      if (cue) Object.assign(cue, { text: `${cue.text} ${w.text}`, end: w.end });
      else cues[part] = { ...w };
    }
    return cues.filter(Boolean);
  });
}

const stamp = (s: number): string => {
  const ms = Math.round(s * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};

const lines = (text: string): string => {
  if (text.length <= LINE_CHARS || !text.includes(" ")) return text;
  const middle = text.length / 2;
  const spaces = [...text.matchAll(/ /g)].map((m) => m.index);
  const at = spaces.reduce((best, i) => (Math.abs(i - middle) < Math.abs(best - middle) ? i : best));
  return `${text.slice(0, at)}\n${text.slice(at + 1)}`;
};

export const srt = (cues: Cue[]): string => cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${lines(c.text)}\n`).join("\n");

export async function captions(file: string, language = "en-IN"): Promise<Cue[]> {
  const pcm = pcmOf(file);
  const cuts = cutPoints(pcm);
  const words: Word[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const offset = cuts[i] / RATE;
    const shift = (t: number | null) => (t === null ? null : t + offset);
    for (const w of await transcribe(pcm.subarray(cuts[i] * 2, cuts[i + 1] * 2), language)) words.push({ ...w, start: shift(w.start), end: shift(w.end) });
  }
  return toCues(words);
}

if (resolve(process.argv[1] || "") === import.meta.filename) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { language: { type: "string", default: "en-IN" }, out: { type: "string" } } });
  if (positionals.length !== 1 || !values.out) throw new Error("Usage: node marketing/sarvam/captions.ts <video-or-audio> --out <file.srt> [--language en-IN]");
  const cues = await captions(positionals[0], values.language);
  writeFileSync(values.out, srt(cues));
  console.log(`${values.out}: ${cues.length} captions`);
}
