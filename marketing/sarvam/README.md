# Sarvam scripts

Four scripts, each on one Sarvam product, none of them part of the CodeOtter app:

| Script | Sarvam product | Does |
| --- | --- | --- |
| `voiceover.ts` | Bulbul | Speaks the voice-over of the [CodeOtter on Sarvam](https://youtu.be/0OCK_vHp63U) film and the audio on [codeotter.io](https://codeotter.io/blog/codeotter-on-sarvam-ai/) |
| `translate.ts` | Sarvam Translate | Drafts the Hindi summary on the same page |
| `captions.ts` | Saaras | Writes the film's captions |
| `rules.ts` | Document AI | Turns a PDF coding standard into Markdown for `AGENTS.md`, which CodeOtter reviews against |

Every script needs `SARVAM_API_KEY` ([get one](https://indus.sarvam.ai/key-management)) and Node 22.18 or later. Each run is paid; nothing is retried.

## Voice-over (Bulbul)

```bash
node marketing/sarvam/voiceover.ts --out voiceover.wav
node marketing/sarvam/voiceover.ts --text intro.txt --out intro.wav
```

Without `--text` it renders the film's narration: one take, written as five groups, one per scene, so the take can be cut at the group boundaries. The voice is `bulbul:v4-flash`, speaker `simran_en_therapist`, temperature 0.3, pace 0.95, loudness 0.8. "CodeOtter" is sent as "Codotter", which Bulbul says without a pause in the middle. A text can be up to 2,500 characters.

## Translation (Sarvam Translate)

```bash
node marketing/sarvam/translate.ts summary.md --to hi-IN --out summary.hi.md
```

Translates one English Markdown block of up to 2,000 characters with `sarvam-translate:v1`. Code, link targets, URLs and the name CodeOtter are replaced with placeholders before the request and put back after it. If a placeholder is missing from the answer, the script stops and prints it. A placeholder can still land in the wrong place in a sentence, so have someone who reads the language check the result before it is published.


## Captions (Saaras)

```bash
node marketing/sarvam/captions.ts CodeOtter-on-Sarvam.mp4 --out CodeOtter-on-Sarvam.en.srt
```

Reads any file `ffmpeg` can decode, so `ffmpeg` must be on the `PATH`. Transcribes with `saaras:v4` and word timestamps, then writes SRT: one cue per sentence, split evenly when it is longer than two 42-character lines or 6 seconds. The REST endpoint takes up to 30 seconds of audio, so longer audio is cut at the quietest tenth of a second between 15 and 29 seconds into each part, one request per part. `--language` takes a Saaras language code such as `hi-IN`; the default is `en-IN`. Saaras writes what it hears: the film's voice says "Codotter dot I O", so check names in the file before uploading it.

## Rules from a PDF (Document AI)

```bash
node marketing/sarvam/rules.ts coding-standard.pdf --out AGENTS.md
```

Runs a Document AI Parse job on a PDF of up to 20 pages, scanned or not, waits for it (polling every 5 seconds, up to 15 minutes) and writes the Markdown it returns. Headings, lists and tables are kept; tables come back as HTML, which Markdown allows. `--language` is the document's main language, such as `hi-IN`; the default is `en-IN`. The script refuses to overwrite an existing file, so to add the rules to an `AGENTS.md` you already have, write to another file and merge it by hand. The download link Sarvam returns is fetched without the API key.
