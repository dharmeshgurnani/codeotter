// The Sarvam marketing scripts: the Bulbul request, and Markdown that survives Sarvam Translate.
import assert from "node:assert/strict";
import { test } from "node:test";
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
