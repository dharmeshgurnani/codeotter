# Open-model bug-catch benchmark

Can a small open model, run on your own machine, catch real bugs in a pull request?
This folder holds a small, repeatable test of that question. Results: [RESULTS.md](RESULTS.md).

## Method

1. **Cases.** 24 real, merged bug fixes from express, axios, requests, flask, ky, lodash and koa
   ([cases.json](cases.json)). Each fix touches one source file. Typo, type-only, docs and build fixes
   were left out.
2. **Put the bug back.** [build-cases.mjs](build-cases.mjs) downloads the file before and after each fix
   and writes the *reverse* diff to `cases/<id>/bug.diff`. That diff is what a reviewer would have seen if
   someone had reintroduced the bug. `meta.json` records the upstream fix and the changed lines.
3. **Review.** [run.mjs](run.mjs) runs `codeotter review --diff <bug.diff> --json` once per case and model,
   from an empty folder outside any git repository, so the model sees only the diff: no repository files,
   no AGENTS.md, no title and no description. Each case gets two attempts if the review fails. Rate limits
   and provider errors from hosted endpoints are waited out and do not count as attempts.
4. **Judge.** A case is *caught* only when one of the model's findings describes the actual defect that the
   upstream fix corrected. Each judgment is in [judgments.json](judgments.json), with the reason, so you can
   disagree with any of them. [score.mjs](score.mjs) also reports an automatic check that needs no judging:
   whether any finding points inside the changed hunk at all.

## Models

| Model | Size | Where it ran |
|---|---|---|
| Qwen2.5-Coder 0.5B Instruct (Q8_0 GGUF) | 0.5B | llama.cpp on a laptop CPU |
| Llama 3.2 1B Instruct (Q4_K_M GGUF) | 1B | llama.cpp on a laptop CPU |
| Qwen2.5-Coder 1.5B Instruct (Q4_K_M GGUF) | 1.5B | llama.cpp on a laptop CPU |
| gpt-oss-20b | 21B (3.6B active) | Groq |

The test machine has 16 GB of RAM shared with other work, so gpt-oss-20b ran on Groq's hosted copy of the
same open weights. It also runs locally (for example `ollama pull gpt-oss:20b`)
on a machine with about 16 GB of free memory.

## Limits

- One run per case and model. Small models are not deterministic: an earlier run of Qwen2.5-Coder 1.5B, made
  by mistake with CodeOtter's own AGENTS.md in the prompt, caught 3 cases where the clean run caught none.
- 24 cases is enough to show large gaps between models, not small ones.
- Judging is by hand. The reasons are written down so they can be checked.
- gpt-oss-20b ran on 20 of the 24 cases. Groq's free tier allows 100 requests a day, and the last four ky
  cases were left when it ran out. Six of its 20 reviews failed because Groq rejects a tool call that does
  not match the schema exactly (for example a verdict outside the allowed values, or a call to a tool that
  does not exist). A local runtime such as Ollama is more forgiving, so a local run may fail less often.
- gpt-oss-20b sometimes cites "AGENTS.md rules" that do not exist: no AGENTS.md was in its prompt. The
  defect it describes is still judged on its own merits.

## Run it yourself

```bash
node bench/local-models/build-cases.mjs                     # needs the GitHub CLI (gh)
node bench/local-models/run.mjs --name qwen2.5-coder-1.5b --gguf .local/models/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf
BENCH_API_KEY=... node bench/local-models/run.mjs --name gpt-oss-20b --model openai/gpt-oss-20b --base-url https://api.groq.com/openai/v1
node bench/local-models/show.mjs gpt-oss-20b                # read the findings next to each fix
node bench/local-models/score.mjs                           # writes RESULTS.md
```

`run.mjs` starts and stops `llama-server` itself for a `--gguf` model (the llama.cpp runtime CodeOtter
downloads to `.local/runtime/llama`), and stops on its own when free RAM drops below 1 GB.

| `run.mjs` option | Default | |
|---|---|---|
| `--name` | | Results folder, and the model id unless `--model` is set |
| `--gguf` | | Local model served by `llama-server` |
| `--base-url` | | An OpenAI-compatible server already running, instead of `--gguf`; key in `BENCH_API_KEY` |
| `--server`, `--port`, `--ctx` | `.local/runtime/llama`, `8091`, `16384` | `llama-server` binary, port and context |
| `--min-free-mb` | `1000` | Stop when free RAM drops below this |
| `--max-wait-min` | `20` | Minutes of HTTP 429 / 5xx on one case before stopping; Groq's free tier refills one request every 14.4 minutes |

A stopped run records nothing for the case it stopped on, so running it again picks up there.
"Inside the changed hunk" in `score.mjs` means a finding in the right file within 8 lines of a changed line,
the context each diff carries.
