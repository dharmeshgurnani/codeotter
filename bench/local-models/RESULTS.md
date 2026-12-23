# Open-model bug-catch benchmark: results

24 real bug fixes from express, axios, requests, flask, ky, lodash and koa. Each fix is reversed, so the model reviews the diff that puts the bug back. Only the diff is given; no repository, title or description.

| Model | Ran on | Caught the real bug | Finding inside the changed hunk | Findings that missed the bug | No findings | Review failed |
|---|---|---|---|---|---|---|
| gpt-oss-20b | Groq (open weights) | **11 / 20 (55%)** | 11 / 20 | 0 | 3 | 6 |
| llama-3.2-1b | llama.cpp, laptop CPU | **0 / 24 (0%)** | 0 / 24 | 0 | 0 | 24 |
| qwen2.5-coder-0.5b | llama.cpp, laptop CPU | **0 / 24 (0%)** | 0 / 24 | 0 | 10 | 14 |
| qwen2.5-coder-1.5b | llama.cpp, laptop CPU | **0 / 24 (0%)** | 22 / 24 | 22 | 1 | 1 |

"Caught" means a finding describes the actual defect that the upstream fix corrected (judged by hand, see `judgments.json`). "Inside the changed hunk" is the automatic check: a finding in the right file within 8 lines of a changed line, whatever it says. "Review failed" means CodeOtter could not finish the review in two attempts, usually because the model did not return the JSON the review needs. gpt-oss-20b ran on 20 of the 24 cases before Groq's daily free limit ran out.
