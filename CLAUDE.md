# is-bul

is-bul finds jobs in and from Turkey that fit a CV: it fetches postings, scores them against the candidate's profile (including side fields their degrees or experience open), checks requirements, tailors applications and tracks them.

## Current state (v1, local)

A local CLI plus Claude Code skills and subagents, built for the owner's own job search first; no web panel yet. LLM work runs through Claude Code, so there is no API key and no SDK dependency.

## Usage

Each skill's `SKILL.md` holds its procedure, `docs/architecture.md` describes every command in full, and `node src/cli.ts` with no arguments prints the CLI's commands.

- `/apply [core|diploma|easy] [max]`: a whole round: scan, let the owner pick, prepare each application with the general CV (or a tailored one) and hand over the links, files and answers; never sends an application.
- `/scan [core|diploma|easy] [max] [websearch]`: fetch every source, triage new postings with `job-triage` subagents, show the best matches.
- `/check`, `/tailor`, `/cv`: a requirement check of one posting (`job-checker`); a tailored CV, cover letter and form answers (`cv-tailor`, reviewed once by `application-reviewer`); one general CV tied to no posting, with ready answers for application forms.
- `/fill <id>`: fills a tailored posting's form in the built-in browser after the owner approves the values; never submits, never uploads files.
- `/outcome`, `/inbox`, `/reply`: record what came of an application, look for employers' answers in Gmail (read-only), draft a reply to one; nothing is ever sent.
- `/interview`, `/upskill`, `/profile`: interview prep for one application, the skills saved evaluations mark missing, and the profile, `tercihler.md` and `config.json`.
- `npm test`, `npm run typecheck`.

## Layout

- `src/sources/`: one adapter per source, each returning `RawJob[]` (`src/types.ts`); `src/sources/index.ts` lists them with their minimum fetch interval.
- `src/filter.ts`: the cheap pre-filter. Nothing reaches a model without passing it, and `fetch` deletes stored postings it now drops that the owner has not acted on. `src/guard.ts`: the integrity check before it (invisible characters, lines addressed to an AI); flagged postings wait for the owner's yes.
- `src/db.ts`: SQLite through `node:sqlite`, in `data/isbul.db`: `jobs`, `evaluations`, `fetch_log`, `events`. An older database gets new columns with no row changed. `src/evals.ts`: evaluation checks and saving.
- `src/cli.ts`: the commands; the other modules are named for what they serve (`pdf`, `sheet`, `list`, `report`, `upskill`, `inbox`, `mail`, `html`, `outcome`, `text`).
- `config.json` (gitignored; shape in `config.example.json` and `src/types.ts`): everything about the candidate the code needs. Its `contact` is read only by `pdf`, `outcome --silent` and `/fill`, and never passed to a subagent.
- `docs/evaluation.md`: the evaluation shape and scoring rubric. `docs/architecture.md`: the commands and modules in full. `docs/sources.md`: each source's rules. `docs/models.md`: which model does what, and why.
- `.claude/agents/`, `.claude/skills/`: the LLM side.

## Conventions

- Node 26 runs the TypeScript directly (type stripping): imports end in `.ts`, erasable syntax only (no enums, namespaces or parameter properties), no build step.
- No runtime dependencies. `typescript` and `@types/node` are dev-only, for `npm run typecheck`.
- Plain SQL through `node:sqlite`, no ORM.

## Owner preferences

- The owner's search preferences live in `tercihler.md` at the repository root (gitignored); the agents read it next to `profile/profile.md`. If it is missing, run `/profile`: it asks the owner and creates it, and fills in `config.json`.
- Nothing about the owner goes into tracked files: no names, cities, skills, employers or preferences. Code reads them from `config.json`, so another user can run the tool with their own; prompts and docs refer to `profile/profile.md` and `tercihler.md`.
- The repository is public, and commit messages and test data go public with it: no company the owner applied to or heard from, no id or title of a posting they acted on, nothing from their mail. Tests use made-up companies (Acme and the like); a commit message says "a real posting" or "a real employer mail". A slip in a commit that is not pushed yet is fixed inside that commit (`git commit --fixup=<commit>`, then `git rebase --autosquash main`), not by a commit on top, which would still publish the old one (decided 2026-12-11).

## Privacy

- `profile/`, `data/`, `out/`, `config.json` and `tercihler.md` hold personal data and are gitignored. Keep contact details out of `profile/profile.md`.
- The CV, the profile and the evaluations stay on this machine.
- Gmail (`/inbox`, `/reply`): only the connector's search and read tools, one narrow search per application. Mail text reaches the model provider like any connector result, but nothing from it stays on disk, and the database gets only the events the owner approves. In full: `docs/architecture.md`.

## Sources

Each source's terms, robots.txt rules, limits and history are in `docs/sources.md`: read a source's part before changing its adapter, a request limit or anything else that contacts a site. Always:

- Personal, low-volume use. Showing other sites' postings in a commercial product needs its own legal check.
- The honest user agent in `src/http.ts`, never a browser's. A 429 or 5xx is retried with backoff, a 403 never; nothing gets around a bot check or a captcha: when one shows up, stop and wait.
- Keep each source's minimum interval (`src/sources/index.ts`), and credit and link back where the source asks (Remotive, Remote OK, Himalayas).

## Models

`docs/models.md` says which model and effort each agent and skill runs on, why, and what was measured. Agent and skill frontmatter sets them; record a change there with its reason.
