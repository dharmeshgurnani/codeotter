// The Sarvam scripts: the Bulbul request, Markdown that survives Sarvam Translate, Saaras captions and Document AI rules.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { cutPoints, srt, toCues } from "../marketing/sarvam/captions.ts";
import { markdownFromZip, parsePdf } from "../marketing/sarvam/rules.ts";
import { translateMarkdown } from "../marketing/sarvam/translate.ts";
import { FILM, speak } from "../marketing/sarvam/voiceover.ts";

test("Sarvam marketing scripts", async (t) => {
  const realFetch = globalThis.fetch;
  const realKey = process.env.SARVAM_API_KEY;
  t.after(() => {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = realKey;
  });
  const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const answer = (reply: (body: Record<string, unknown>) => Response) => {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const body: Record<string, unknown> = JSON.parse(String(init?.body));
      sent.push({ url: String(url), headers: new Headers(init?.headers), body });
      return reply(body);
    }) as typeof fetch;
  };

  delete process.env.SARVAM_API_KEY;
  answer(() => Response.json({}));
  await assert.rejects(speak("Hello"), /SARVAM_API_KEY is not set/);
  assert.equal(sent.length, 0);
  process.env.SARVAM_API_KEY = "test-key";

  answer(() => Response.json({ audios: [Buffer.from("RIFF").toString("base64")] }));
  assert.equal((await speak(FILM.join(" "))).toString(), "RIFF");
  assert.equal(sent[0].url, "https://api.sarvam.ai/text-to-speech");
  assert.equal(sent[0].headers.get("api-subscription-key"), "test-key");
  const { text, ...voice } = sent[0].body;
  assert.deepEqual(voice, { model: "bulbul:v4-flash", speaker: "simran_en_therapist", language_code: "en-IN", temperature: 0.3, pace: 0.95, loudness: 0.8 });
  assert.match(String(text), /^Introducing Codotter\. /);
  assert.doesNotMatch(String(text), /CodeOtter/i);
  await assert.rejects(speak("a".repeat(2501)), /1 to 2500 characters, got 2501/);

  const markdown = "**CodeOtter** runs `sarvam-105b` with one ``SARVAM_API_KEY``. See [the docs](https://docs.codeotter.io/docs/byok-config).";
  answer((body) => Response.json({ translated_text: `[hi-IN] ${String(body.input)}` }));
  assert.equal(await translateMarkdown(markdown, "hi-IN"), `[hi-IN] ${markdown}\n`);
  const request = sent[sent.length - 1];
  assert.equal(request.url, "https://api.sarvam.ai/translate");
  assert.deepEqual(request.body, { input: "**{{0}}** runs {{1}} with one {{2}}. See [the docs{{3}}.", source_language_code: "en-IN", target_language_code: "hi-IN", model: "sarvam-translate:v1" });

  answer(() => Response.json({ translated_text: "[hi-IN] nothing kept" }));
  await assert.rejects(translateMarkdown(markdown, "hi-IN"), /changed the protected text/);
  answer(() => Response.json({ error: { message: "No credits left" } }, { status: 402 }));
  await assert.rejects(translateMarkdown(markdown, "hi-IN"), /Sarvam translate 402: No credits left/);
});

const zipOf = (files: Record<string, string>): Buffer => {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
};

test("Saaras captions", () => {
  const pcm = Buffer.alloc(16_000 * 40 * 2);
  for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(i >= 16_000 * 20 && i < 16_000 * 21 ? 0 : 8_000, i * 2);
  const cuts = cutPoints(pcm);
  assert.equal(cuts.length, 3);
  assert.ok(cuts[1] >= 16_000 * 20 && cuts[1] <= 16_000 * 21, `cut at ${cuts[1] / 16_000} s`);
  assert.equal(cuts[2], 16_000 * 40);
  assert.deepEqual(cutPoints(Buffer.alloc(16_000 * 10 * 2)), [0, 16_000 * 10]);

  const said = "Introducing CodeOtter, an open source code review platform now running on Sarvam AI. Just plug in Token Factory.".split(" ");
  const cues = toCues(said.map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.25 })));
  assert.deepEqual(cues.map((c) => c.text), ["Introducing CodeOtter, an open source code review platform now running on Sarvam AI.", "Just plug in Token Factory."]);
  assert.equal(srt(cues), "1\n00:00:00,000 --> 00:00:03,850\nIntroducing CodeOtter, an open source code\nreview platform now running on Sarvam AI.\n\n2\n00:00:03,900 --> 00:00:05,350\nJust plug in Token Factory.\n");
  const url = "https://github.com/dharmeshgurnani/codeotter/blob/main/README.md";
  assert.equal(srt([{ start: 0, end: 1, text: url }]), `1\n00:00:00,000 --> 00:00:01,000\n${url}\n`);
  assert.deepEqual(toCues([{ text: "untimed", start: null, end: null }, { text: "word.", start: 0.5, end: 0.7 }]), [{ start: 0, end: 0.7, text: "untimed word." }]);
});

test("Document AI rules from a PDF", async (t) => {
  const realFetch = globalThis.fetch;
  const realKey = process.env.SARVAM_API_KEY;
  t.after(() => {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = realKey;
  });
  process.env.SARVAM_API_KEY = "test-key";
  const markdown = "## Errors\n\n1. Never swallow an exception.\n";
  const zip = zipOf({ "manifest.json": "{}", "standard.pdf/standard.md": markdown });
  assert.equal(markdownFromZip(zip), markdown);
  assert.throws(() => markdownFromZip(zipOf({ "manifest.json": "{}" })), /no Markdown file/);

  const pdf = join(mkdtempSync(join(tmpdir(), "codeotter-rules-")), "standard.pdf");
  writeFileSync(pdf, "%PDF-1.4");
  const sent: { url: string; key: string | null; form?: FormData }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const key = new Headers(init?.headers).get("api-subscription-key");
    sent.push({ url: String(url), key, form: init?.body instanceof FormData ? init.body : undefined });
    if (String(url).endsWith("/job/parse")) return Response.json({ job_id: "job-1", status: "pending" });
    if (String(url).endsWith("/status")) return Response.json({ status: "completed" });
    if (String(url).endsWith("/download-url")) return Response.json({ method: "GET", url: "https://files.example/out.zip" });
    return new Response(new Uint8Array(zip));
  }) as typeof fetch;
  assert.equal(await parsePdf(pdf, "en-IN"), markdown);
  assert.deepEqual(sent.map((s) => s.url), ["https://api.sarvam.ai/doc-ai/v1/job/parse", "https://api.sarvam.ai/doc-ai/v1/job/job-1/status", "https://api.sarvam.ai/doc-ai/v1/job/job-1/download-url", "https://files.example/out.zip"]);
  assert.equal(sent[0].form?.get("output_format"), "md");
  assert.equal(sent[0].form?.get("language"), "en-IN");
  assert.equal(sent[3].key, null);

  globalThis.fetch = (async (url: string | URL | Request) =>
    String(url).endsWith("/job/parse") ? Response.json({ job_id: "job-2" }) : Response.json({ status: "failed" })) as typeof fetch;
  await assert.rejects(parsePdf(pdf, "en-IN"), /Document AI job job-2 failed/);
});
