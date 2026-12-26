// Turns a PDF coding standard, scanned or not, into Markdown for AGENTS.md with Sarvam Document AI Parse.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { inflateRawSync } from "node:zlib";
import { download, isRecord, sarvam } from "./sarvam.net.ts";

const DONE = new Set(["completed", "partially_completed"]);
const FAILED = new Set(["failed", "rejected"]);
const POLL_MS = 5_000;
const WAIT_MS = 15 * 60_000;

export function markdownFromZip(zip: Buffer): string {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("Document AI sent a file that is not a ZIP");
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    const local = zip.readUInt32LE(at + 42);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    if (!name.endsWith(".md")) continue;
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(from, from + size);
    if (method === 0) return data.toString("utf8");
    if (method === 8) return inflateRawSync(data).toString("utf8");
    throw new Error(`Document AI ZIP uses compression method ${method}`);
  }
  throw new Error("Document AI ZIP holds no Markdown file");
}

export async function parsePdf(file: string, language: string): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(readFileSync(file))], { type: "application/pdf" }), basename(file));
  form.append("language", language);
  form.append("output_format", "md");
  const { job_id: job } = await sarvam("doc-ai/v1/job/parse", form);
  if (typeof job !== "string" || !/^[\w-]+$/.test(job)) throw new Error("Document AI sent no job id");
  for (const deadline = Date.now() + WAIT_MS; ; await sleep(POLL_MS)) {
    const { status } = await sarvam(`doc-ai/v1/job/${job}/status`);
    if (DONE.has(String(status))) break;
    if (FAILED.has(String(status))) throw new Error(`Document AI job ${job} ${String(status)}`);
    if (Date.now() > deadline) throw new Error(`Document AI job ${job} still ${String(status)} after ${WAIT_MS / 60_000} minutes`);
  }
  const link = await sarvam(`doc-ai/v1/job/${job}/download-url`);
  if (typeof link.url !== "string") throw new Error("Document AI sent no download link");
  const headers = isRecord(link.headers) ? Object.fromEntries(Object.entries(link.headers).map(([k, v]) => [k, String(v)])) : {};
  return markdownFromZip(await download(link.url, headers));
}

if (resolve(process.argv[1] || "") === import.meta.filename) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { language: { type: "string", default: "en-IN" }, out: { type: "string", default: "AGENTS.md" } } });
  if (positionals.length !== 1) throw new Error("Usage: node marketing/sarvam/rules.ts <standard.pdf> [--out AGENTS.md] [--language en-IN]");
  if (existsSync(values.out)) throw new Error(`${values.out} exists; pick another --out and merge it by hand`);
  writeFileSync(values.out, `${(await parsePdf(positionals[0], values.language)).trim()}\n`, { flag: "wx" });
  console.log(values.out);
}
