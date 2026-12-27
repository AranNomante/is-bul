# Model and effort allocation

Importance decides the model: work that every later step trusts gets the strongest model, and high-volume work whose mistakes are caught later gets the cheapest. Claude API prices per million input/output tokens (Dec 2026): Fable 5.2 $8/$40, Opus 5.5 $4/$20, Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50. On a Claude subscription the stronger models use up the usage limits faster.

The tool's own work. Agent and skill frontmatter sets these, so they apply automatically:

| Work | Where | Model | Effort | Why |
|---|---|---|---|---|
| Fetch, filter, dedupe, store, track | CLI | none | none | Deterministic; no tokens. |
| Triage every new posting | `job-triage` agent | Haiku 5.5 | medium | Hundreds a week, structured output, and `/check` catches a wrong score. Measured 2026-12-07: a batch of 10 took ~2 minutes and ~106k tokens, about $0.01 at API prices. Batches of 25 since 0.8.0 (15 before), so 100 postings take one round of 4 agents; not yet measured: if `triageVsCheck` gets worse, go back to 15. |
| Run `/scan` (fetch, batches, saving) | `scan` skill | Sonnet 5.5 | medium | A procedure; it never reads the postings. |
| Run `/apply` (scan, pick, prepare, hand over) | `apply` skill | Sonnet 5.5 | medium | A procedure; the triage, check and tailor agents keep their own models. |
| Detailed requirement check | `job-checker` agent | Sonnet 5.5 | high | Few postings; the judgment decides applications. Since 0.9.0 `/apply` runs it only for postings the owner names: of 26 postings triaged `apply` by 2026-12-17 it kept 21, moved 5 to `maybe` and none to `skip`, at $0.15 each plus the session turns around it. All 16 reports that named a CV said `tailor`, 10 of them only because of the order of the general CV's points, so `general` is now the default and order is no reason. |
| Run `/check` | `check` skill | Sonnet 5.5 | low | One command, one agent, relay the report. |
| Build or update the profile | `profile` skill | Opus 5.5 | high | Rare, and every evaluation trusts it. |
| Find a kariyer.net company's site and application email | `company-contact` agent | Haiku 5.5 | medium | A lookup with strict rules; the owner sees the address and its source before sending. |
| Web search for postings on boards without an adapter | `web-posting-search` agent | Haiku 5.5 | medium | A lookup with strict rules; `websearch-save` checks every URL in code, and triage and `/check` follow. |
| Tailored CV and cover letter | `cv-tailor` agent | Opus 5.5 | medium | Employers read it; one per application. Measured 2026-12-09 on one Turkish email and one English form posting: medium kept every rule at ~112 s and ~$0.47 a run, against ~171 s and ~$0.64 at high; Sonnet 5.5 cost about half but wrote letters and emails under the length limits and cover letters no form asked for. With the general CV (`CV: general.`, since 0.8.0) it writes only the form answers, cover letter or email around it, and no agent runs for a quick apply that takes the CV alone; `job-checker` recommends which, with `show --fit`'s keyword match against the general CV as evidence (code, no tokens). Since 0.9.0 the general CV is the default in `/apply`, `answers.md` (written once by `/cv`) covers what forms usually ask, and one run writes the remaining answers for up to 5 postings: $1.14 for 7 forms on 2026-12-17, about $0.16 each. |
| Review the tailored CV and cover letter once, as a hiring manager; `cv-tailor` applies the edits once | `application-reviewer` agent | Sonnet 5.5 | high | One per application; it only suggests edits traceable to the profile, and the drafter keeps the rules. Not yet measured against rounds without review. Since 0.8.0 it has Write, only to save its edits to the review file `/apply` names, so the session does not copy them out; nothing but its prompt keeps it off the application files, and `cv-tailor`'s review round would then find the `Replace:` texts gone and decline the edits. |
| Apply the reviewer's edits (the review round) | `cv-tailor` agent, started with `model: sonnet` | Sonnet 5.5 | medium | It applies at most 10 exact edits and checks each one's source in the profile; drafting stays on Opus. Decided 2026-12-12: the round had been a second Opus run per application (~$0.39 a cv-tailor run in the 2026-12-11 rounds). Not yet measured. |
| Run `/tailor` | `tailor` skill | Sonnet 5.5 | low | One command, one agent, relay the report. |
| Run `/cv` (a general CV, `cv-tailor` and `application-reviewer` in general mode) | `cv` skill | Sonnet 5.5 | low | One command, its agents, relay the reports; the agents keep their own models. Since 0.13.0 it can revise the CV that is there: a fresh draft had left the main stack out of the longest role and pushed that role to page two, and the review missed both. |
| Open application forms for the form filler | `fill` skill | Sonnet 5.5 | medium | One command; the extension fills the form with no model. It replaced browser work of up to 32 session turns for one form (2026-12-17). Not yet measured in a round. |
| Record outcomes, list silent applications | `outcome` skill | Sonnet 5.5 | low | Runs one CLI command at a time and asks before a status change; the code records events and writes the drafts. |
| Interview prep pack | `interview-prep` agent | Opus 5.5 | high | Rare, and it matters: the owner relies on it in front of an interviewer, so every example must trace to the profile or the sent CV. Not yet measured. |
| Find who is hiring and draft a message to them | `outreach` agent | Opus 5.5 | medium | A stranger reads it, like the tailored CV, and at most 5 a week go out. At most 6 lookups. Measured 2026-12-27 on 5 postings: about 33k tokens and 50 seconds each, a person named for 2 and neither for sure, a usable message for all 5. |
| Run `/outreach` | `outreach` skill | Sonnet 5.5 | low | Two commands, one agent per posting, relay the replies. |
| Run `/interview` and the mock interview | `interview` skill | Opus 5.5 | high | The mock interview's feedback is judgment on the owner's answers, including catching claims beyond the profile. |
| Skill gaps and learning plan | `upskill` skill | Sonnet 5.5 | medium | The CLI counts; the model groups wordings, checks the profile and suggests. Rare, and the owner judges the advice. |
| Draft a reply to an employer's mail, after `mail-check` and a red-flag list | `reply` skill | Opus 5.5 | medium | Employers read it, like the tailored CV, and judging a scam or a trap decides whether to answer at all. It runs in the main session, so mail text never reaches a subagent. Not yet measured. |
| Suggest outcomes from employers' mail | `inbox` skill | Sonnet 5.5 | medium | A few short threads per run to classify into four kinds; the owner approves every event and status change before it is recorded. Not yet measured. |

Other AI platforms (since 0.11.0). `triage` and `agent` run these same agents on another platform's API (`src/ai.ts`): one call each, with the files the agent reads in the message and the files it writes in the answer. The agent file's `model` picks the stand-in below and its `effort` goes along as `reasoning_effort` (Anthropic's OpenAI-compatible API ignores that field; it is dropped for a model that refuses it). `ai.models` in `config.json` or `--model` picks another. Ids and prices per million input/output tokens, from the platforms' own pages on 2026-12-22:

| Agent file | `openai` | `google` | `anthropic` |
|---|---|---|---|
| `haiku` | `gpt-6-luna` $0.10/$0.50 | `gemini-helium` $1.50/$7.50 | `claude-haiku-5-5` $0.10/$0.50 |
| `sonnet` | `gpt-6.2-sol` $2/$10 | `gemini-4-neon` $3/$15 | `claude-sonnet-5-6` $2/$10 |
| `opus` | `gpt-6.3-astra` $8/$40 | `gemini-4-carbon` $4/$20 | `claude-opus-5-6` $4/$20 |

- `openrouter` takes the same three Claude models by default. `ollama` has no default: it depends on what is installed.
- Triage on Google costs about 15 times what it does on the other two. `gemini-3.5-flash-lite` ($0.30/$2.50) is Google's cheaper one; not tried.
- Google uses what it gets on its free tier to improve its products, and does not on the paid tier (`gemini-helium` has both, the other two are paid only).
- No cloud model was called while building this: the calls were tested against a mock server and a local model. Without a key it was checked that all four addresses exist and that Google's API accepts the fields sent; the others ask for the key first. Before relying on a platform for triage, run `triage --compare` there: it scores the postings that have a detailed check and prints its agreement beside the stored triage's. The rule below holds for it too: more than about 1 posting in 5 off means a stronger model.
- Local, 2026-12-22, `mimo-v2.6` (6.6 GB) in Ollama on a 12 GB graphics card, made-up profile and postings: 7 of 7 scored in the right shape, about 20 s a posting. Ollama's default context on such a card (4k tokens) is too short, so 32k was set. One posting then went through `job-checker` and `cv-tailor` (about a minute): a CV with nothing made up, form answers and notes. The review round is wasted on a model this small: all five edits of `application-reviewer` changed nothing.

Developing is-bul. Pick the session's model and effort in the app:

| Work | Model | Effort |
|---|---|---|
| Architecture, data model, filter and scoring rules, agent and skill prompts | Opus 5.5 (Fable 5.2 for the hardest calls) | high to xhigh |
| Features and fixes in core logic: filter, dedupe, database, CLI | Opus 5.5 | xhigh |
| Routine code: an adapter like an existing one, a CLI flag, tests | Sonnet 5.5 | high |
| Mechanical edits: watchlist tokens, keywords, docs | Sonnet 5.5 | low |
| Searching the codebase | Explore subagent | its default |
| Review before a commit | `/code-review` | medium |

Revisit after real use: if `job-triage` scores disagree with `/check` on more than about 1 posting in 5, move triage to Sonnet 5.5 at low effort. `stats` shows it as `triageVsCheck`, for checks saved with `save-evals --check` (since 2026-12-12; earlier checks replaced the triage without keeping it).

The orchestrating session is the largest single cost of a round: in the two rounds of 2026-12-11 on Sonnet 5.5 it cost about as much as all their agents together ($2.20 and $3.64 against about $1.76 and $3.18), because every turn re-reads a context of 85k tokens at the start and up to 207k at the end. Each tool call and each agent hand-back is such a turn, so the skills batch CLI calls (several ids per command, one `save-evals` per round) and start triage in batches of 25. Since 0.8.0 `/apply` also keeps text out of that context: `show --alive`, `save-evals --out` and `pdf --sheet` merge calls; `form` reads Greenhouse, Lever and Recruitee forms in code, in the same message as the checks; `job-checker` writes its report to a file, `application-reviewer` writes its edits to one, and `cv-tailor` replies in 3 lines (`Reply: short.`), so the session shows one-line replies and file links; `list --table` and `sheet --save` print what the owner sees, so the session does not rewrite it. Not measured against the 2026-12-11 rounds by itself.

Measured 2026-12-17 from the transcripts of three `/apply` rounds on 0.8.0, at the prices above: $14.9 for 3 tailored applications, about $5 each. The sessions took 61% ($9.07, 60 to 104 turns each, context 81k tokens at the start and up to 208k at the end), checks 15%, drafts and reviews 17%, triage 7%. The session's most expensive turns were the ones that only waited for an agent (47 of 104 turns in the round that triaged 34 batches) and reading and filling forms in the browser (32 turns for one form). 0.9.0 takes both away where it can: links come from the source, forms are read in code, the check is on request, the general CV needs no draft or review, and one call prepares every pick (3 postings in 6 seconds, no model).

Measured 2026-12-17, one 0.9.0 round at the same prices: $3.52 for 8 applications sent with the general CV, about $0.44 each. The session took $2.27 (58 turns on Sonnet 5.5), the answers for 7 forms $1.14 (two `cv-tailor` runs on Opus 5.5), the triage of 100 postings $0.12. 5 of the 7 forms were read only after the owner asked for them, in several browser calls; since 0.9.1 the round reads every form up front, in one call (not yet measured).

Since 0.16.0 `prepare` decides in code what the session decided after each pick (closed, video, permit, which forms to read, the prompts for `cv-tailor`), in one call where there were three commands and their rules to read. Not yet measured in a round. Triage was not moved into code on Claude: a program started inside the desktop app cannot use its sign-in (`claude -p` answers "Not logged in", tried 2026-12-27), so that needs the `claude` CLI signed in by itself, or an API.
