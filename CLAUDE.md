# is-bul

is-bul finds jobs in and from Turkey that fit the owner's CV: it fetches postings, scores them against the profile (including side fields their degrees or experience open), checks requirements, prepares applications and tracks them. It is for the owner's own applications, not a product; the repository is public.

A local CLI plus Claude Code skills and subagents. LLM work runs through Claude Code, with no API key. Other agent apps start from `AGENTS.md`, and the CLI's `triage` and `agent` can call another AI platform's API instead. No SDK dependency.

## Usage

The commands are the skills in `.claude/skills/`; each `SKILL.md` holds its procedure. `/apply` runs a whole round. No command ever sends or submits anything for the owner; the form filler (`filler`) attaches the CV to a form the owner picked when they click its button, and some boards store the file at once. `docs/architecture.md` describes the skills' commands, and `node src/cli.ts` with no arguments prints the CLI's in full. Checks: `npm test`, `npm run typecheck`.

## Layout

- `src/sources/`: one adapter per source, each returning `RawJob[]` (`src/types.ts`); `src/sources/index.ts` lists them with their minimum fetch interval.
- `src/filter.ts`: the cheap pre-filter. Nothing reaches a model without passing it, and `fetch` deletes stored postings it now drops that the owner has not acted on. `src/guard.ts`: the integrity check before it (invisible characters, lines addressed to an AI); flagged postings wait for the owner's yes.
- `src/db.ts`: SQLite through `node:sqlite`, in `data/isbul.db`: `jobs`, `evaluations`, `fetch_log`, `events`, `linkedin_read`. An older database gets new columns with no row changed, except `dedupe_key`, made again once in 0.13.1 and in 0.16.5. `src/store.ts`: storing what `fetch` brings, and deleting what the pre-filter now drops. `src/evals.ts`: evaluation checks and saving.
- `src/ai.ts`: the agents of `.claude/agents/` as API calls to another AI platform. Only the prompt decides which files an agent reads and writes, so keep its `Label: path.` form in the skills.
- `src/cli.ts`: the commands; the other modules are named for what they serve (`prepare`, `pdf`, `sheet`, `list`, `report`, `upskill`, `inbox`, `mail`, `html`, `outcome`, `text`).
- `config.json` (gitignored; shape in `config.example.json` and `src/types.ts`): everything about the candidate the code needs. Its `contact` is read only by `pdf`, `sheet --save`, `outcome --silent` and `filler`, and never passed to a subagent.
- `docs/evaluation.md`: the evaluation shape and scoring rubric. `docs/architecture.md`: the commands and modules in full. `docs/sources.md`: each source's rules. `docs/models.md`: which model does what, and why.
- `.claude/agents/`, `.claude/skills/`: the LLM side. `.agents/skills/` only points there, for other agent apps; a changed description or a new skill goes into both (`test/skills.test.ts`).

## Conventions

- Node 26 runs the TypeScript directly (type stripping): imports end in `.ts`, erasable syntax only (no enums, namespaces or parameter properties), no build step.
- No runtime dependencies. `typescript` and `@types/node` are dev-only, for `npm run typecheck`.
- Plain SQL through `node:sqlite`, no ORM.

## Owner preferences

- The owner's search preferences live in `tercihler.md` at the repository root (gitignored); the agents read it next to `profile/profile.md`. If it is missing, run `/profile`: it asks the owner and creates it, and fills in `config.json`.
- Nothing about the owner goes into tracked files: no names, cities, skills, employers or preferences. Code reads them from `config.json`; prompts and docs refer to `profile/profile.md` and `tercihler.md`.
- The repository is public, and commit messages and test data go public with it: no company the owner applied to or heard from, no id or title of a posting they acted on, nothing from their mail. Tests use made-up companies (Acme and the like); a commit message says "a real posting" or "a real employer mail". A slip in a commit that is not pushed yet is fixed inside that commit (`git commit --fixup=<commit>`, then `git rebase --autosquash main`), not by a commit on top, which would still publish the old one (decided 2026-12-11).

## Privacy

- `profile/`, `data/`, `out/`, `config.json` and `tercihler.md` hold personal data and are gitignored. Keep contact details out of `profile/profile.md`.
- The CV, the profile and the evaluations stay on this machine, apart from what the model provider reads: Claude, or the platform the owner names with `--ai` or `ai` in `config.json`. Never pick one because its key is in the environment.
- Gmail (`/inbox`, `/reply`): only the connector's search and read tools, one narrow search per application. Mail text reaches the model provider like any connector result, but nothing from it stays on disk, and the database gets only the events the owner approves. In full: `docs/architecture.md`.

## Sources

Each source's terms, robots.txt rules, limits and history are in `docs/sources.md`: read a source's part before changing its adapter, a request limit or anything else that contacts a site. Always:

- Personal, low-volume use.
- The honest user agent in `src/http.ts`, never a browser's. A 429 or 5xx is retried with backoff, a 403 never; nothing gets around a bot check or a captcha: when one shows up, stop and wait.
- Keep each source's minimum interval (`src/sources/index.ts`).

## Models

`docs/models.md` says which model and effort each agent and skill runs on, why, and what was measured. Agent and skill frontmatter sets them; record a change there with its reason.
