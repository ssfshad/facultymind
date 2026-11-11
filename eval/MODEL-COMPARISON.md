# Local model comparison (2026-11-11)

Same machine (6-core Ryzen 5 5600, 32 GB, CPU only), same app code, thinking off, JSON constrained.
Tool: `eval/tools/model-compare.js` (`MODEL=<name> electron eval/tools/model-compare.js [routing] [entities] [explain]`); results in `eval/model-compare/`.

| | qwen2.5:3b-instruct (current) | **qwen3.5:4b** |
|---|---|---|
| Routing, model alone, 328 held-out test commands | 82.0% (clean 147/163, typo 65/81, Banglish 57/84) | **93.6%** (157/163, 74/81, 76/84) |
| Entity extraction, 50 commands (reminder text+time, vault url/password/content/query, course code, model, portal) | 60% (reminders 4/14, vault search 0/8) | **100%** |
| Weak-CLO explanation, 8 scenarios, auto fact-checked | **8/8** | 5/8 (invented `15` and `58.5%`; caught by the checker) |
| Speed per call (median) | **2.4 s** routing, 7.2 s explanation | 10.4 s routing (13.6 s with entities), 8.7 s explanation |
| Memory while loaded | ~2.1 GB | ~3.0 GB |

What made the difference (fixes that apply to ANY model):
- Ollama JSON constraint (`jsonObject`) / JSON schema (`jsonSchema`): small models otherwise emit stray brackets or loop.
- Weak CLOs are computed by code (`explain-check.failingClos`) and passed to the model; the schema allows exactly one entry per weak CLO.
- Classifier schema now asks for the fields the vault handlers read (content, url, password, username, title, query) and is told today's date.
- Qwen3.x needs light sampling (temperature 0.7, top_p 0.8, top_k 20, presence_penalty 1.5): greedy decoding loops.

Caveat: 8 explanation scenarios and 50 entity commands are small; routing numbers are on 328 commands. Not yet measured on an 8 GB laptop.
