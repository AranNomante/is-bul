# is-bul in other agent apps

For Codex, Google Antigravity, Gemini CLI, Copilot, Cursor and any other agent app. Claude Code reads `CLAUDE.md` instead of this file.

**Read `CLAUDE.md` first.** It says what is-bul is and where things are, and its rules are yours too: nothing is ever submitted or sent for the owner, nothing about the owner goes into tracked files, and `docs/sources.md` comes before anything that contacts a site.

## Commands

`apply`, `check`, `cv`, `fill`, `inbox`, `interview`, `outcome`, `outreach`, `profile`, `reply`, `scan`, `tailor`, `upskill`. The procedure of each is `.claude/skills/<name>/SKILL.md`; the files in `.agents/skills/` only point there. When the owner names a command (`/apply`, `$apply`, "run apply") or asks for what it does, read its procedure and follow it step by step. `$ARGUMENTS` is what the owner wrote after the name. Skip what it says about the session's model, and the `model` and `effort` lines at its top: they are for Claude Code.

The procedures name Claude Code's tools. Do the same job with yours:

| The procedure says | You |
|---|---|
| Start a `<name>` agent with a prompt | Start a subagent with the task: "Read `.claude/agents/<name>.md` and follow it. Your prompt: <the prompt, unchanged>". Take the model by the `model` line of that file: `haiku` is your small fast model, `sonnet` your middle one, `opus` your strongest. Several agents in one message run in parallel if your app can. |
| The same, and your app has no subagents | With `ai` in `config.json`: `node src/cli.ts agent <name> "<the prompt>"`, a prompt of several lines as one quoted argument per line; for the triage of `/scan`, `node src/cli.ts triage` does the batches, the agents and the saving at once. Without `ai`: do the agent's work yourself, one prompt at a time, by its file. |
| AskUserQuestion, **Stop** | Ask in chat and wait for the answer. |
| WebSearch, WebFetch | Your web search and page reader. Without them, say so and ask the owner to paste the text. |
| `preview_start`, `browser_batch`, `navigate`, `read_page`, `form_input`, `file_upload` and other browser tools | Your own browser tool, for the same steps and within the same limits. Only for reading a form: the owner's own browser fills it, through `node src/cli.ts filler`. Without a browser tool, ask the owner to paste the form's questions. |
| The Gmail connector | Your mail connector, to search and read only. Without one, the owner pastes the mail. |
| ToolSearch | Skip it. |

## Sandbox

`fetch`, `form`, `alive`, `show --alive`, `triage` and `agent` need the network, and `pdf` starts pandoc and Chrome or Edge. When your sandbox stops one of them, ask the owner to allow that command; do not look for another way to the site.
