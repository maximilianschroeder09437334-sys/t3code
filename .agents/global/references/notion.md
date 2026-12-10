# Notion AI specifics

- Use `ask-notion-ai` (`~/.codex/skills/ask-notion-ai/SKILL.md`) for Notion AI reviews and project synthesis. Use the normal Notion AI chat in the browser and confirm the requested model. When sending a prompt from T3 Code, identify the author by the actual runtime, for example "Claude Opus 5.5 working in T3 Code here". Name the selected Notion AI model separately. If another sub-agent authors a prompt, identify that agent and its actual provider/model. Never substitute a Custom Agent session unless Maxi explicitly changes this preference.

- For authorized, consequential Notion AI research, inspect the full live model selector (including expanded model/provider groups and subscription status), then use distinct normal personal chats for materially different workstreams and useful model diversity. Do not impose a fixed chat-count cap when Maxi requests broad research; add reviewers while they add a distinct model, subquestion, or deliberate reasoning-effort comparison. For requested deep research, use High or the highest available effort, and verify each chat model and effort before sending.

- For Notion AI, prefer Opus 5.5 in the Notion AI selector; do not select GPT models (Maxi, 1 Dec 2026: drop GPT models everywhere) or Fable unless Maxi explicitly changes that preference. This does not change the model requested for coding workers.

- After independent replies, cross-review selected proposals in other normal chats: provide clearly labeled summaries and ask for unsupported assumptions, failure modes, and decisive tests. Use a sparse review matrix rather than all-to-all by default; continue with a focused follow-up when a material disagreement or evidence gap remains. Use Chat history to switch chats without cancelling active replies.

## Database conventions (Maxi, 5 Dec 2026)

- Colour every select/status option: Priority High red, Medium yellow, Low green; stages run grey (idea) -> blue (planned/next) -> yellow/orange (current) -> green (done/live) -> brown (archived).
- Fill every property on every new row (Type, Date, Week, Area, Summary, parent relation); a row with empty properties is incomplete.
- Logs follow Week -> Day -> Topic (references/logging.md) for ALL projects, Clutch Cuts included.
- Each database's default view shows only what Maxi needs now (open work by priority; log newest first without status rows; current knowledge grouped by kind); put full history in extra views. Views are set via the API (`/views`, see creator-upload docs/notion-views-5dec.py). Never delete data to tidy a view.
