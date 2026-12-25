# Sarvam scripts

CodeOtter's marketing uses two Sarvam products: **Bulbul** speaks the voice-over of the [CodeOtter on Sarvam](https://youtu.be/0OCK_vHp63U) film and the audio on [codeotter.io](https://codeotter.io/blog/codeotter-on-sarvam-ai/), and **Sarvam Translate** drafts the Hindi summary on the same page. Neither is part of the CodeOtter app.

Both scripts need `SARVAM_API_KEY` ([get one](https://indus.sarvam.ai/key-management)) and Node 22.18 or later. Each run is one paid request; nothing is retried.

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
