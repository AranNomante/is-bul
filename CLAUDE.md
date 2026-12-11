# is-bul

is-bul finds jobs in and from Turkey that fit a CV: it fetches postings, scores them against the candidate's profile (including side fields their degrees or experience open), checks requirements, tailors applications and tracks them.

## Current state (v1, local)

A local CLI plus Claude Code skills and subagents, built for the owner's own job search first; no web panel yet. LLM work runs through Claude Code, so there is no API key and no SDK dependency.

## Usage

- `/apply [core|diploma|easy] [max]`: a whole round: scan, then check and tailor the postings the owner picks, with a stop for the owner's choice before each step. It runs the same subagents as the commands below and never sends an application. After each stop it continues on the session's model, so it warns when that is weaker than Sonnet 5.5.
- `/scan [core|diploma|easy] [max] [websearch]`: fetch every source, triage new postings with `job-triage` subagents, show the best matches. With `websearch` (off by default) it also runs `site:` web searches for boards without an adapter (`web-posting-search` subagent) and stores the results through `websearch-save`.
- `/check <id | url | pasted text>`: detailed requirement check of one posting (`job-checker` subagent).
- `/tailor <id | url | pasted text>`: tailored CV, cover letter, gap notes and suggested answers to the application form for one posting, as Markdown and PDF in `out/<job>/` (`cv-tailor` subagent). It reads the form from the Greenhouse API, or in the built-in browser for other sources, and offers `/fill`.
- `/fill <id>`: fills a tailored posting's form in the built-in browser with `form.md`'s answers and `contact`, after the owner approves the values; never submits, never uploads files, leaves owner-decides items, statements, demographics and IDs alone.
- `/outcome [<id> [kind] | silent [days]]`: records a reply, rejection, interview, offer or sent follow-up for an application through `outcome`, or shows a posting's events; asks before any status change. With `silent` it lists applications with no event 14 days (or the days given) after applying and points to the follow-up drafts in `out/<job>/followup.md`; it never sends or edits them.
- `/interview <id> [mock]`: interview prep for a posting with a tailored `out/<job>/` folder: the `interview-prep` subagent writes `out/<job>/interview.md` (company in brief from its own site or the posting, likely questions tied to real examples, honest answers for gaps, questions to ask, a do-not-claim list) with at most 4 web lookups on the company's own site and the posting page. With `mock`, or when the owner asks, a mock interview in chat, one question at a time with short feedback; nothing of it is saved.
- `/upskill [min score]`: ranks the requirements saved evaluations mark missing through `upskill`, groups wordings of one skill, marks the ones the profile already shows as wording mismatches, and suggests a learning plan for the top gaps (order, rough weeks, one project or resource type each, named resources flagged "verify before citing"); writes nothing.
- `/profile [cv.pdf]`: build or update `profile/profile.md` from the CV, `tercihler.md` from the owner's answers, and `config.json`.
- CLI, `node src/cli.ts` (no arguments prints help): `fetch`, `websearch-save <file.json>` (web search results, source `websearch`, through the same integrity check, pre-filter and dedupe as `fetch`), `pending`, `show`, `save-evals`, `list`, `status <id> <status>` (the first `applied` keeps the date in `jobs.applied_at`), `outcome <id> <kind> [date] [notes]` (an event in `events`; the status changes only with `--set-status`), `outcome <id>` (a posting's events), `outcome --silent [days]` (applied postings with no event after 14 days or the days given; writes a follow-up template to `out/<id>/followup.md` only where that folder exists and holds none), `alive <id>` (is the posting still open; marks it `closed` on a clear signal, which takes it out of `pending`), `stats`, `upskill [--min-score 45] [--limit 30]` (requirements marked missing in saved evaluations, read-only: good-fit postings at or above the score where each is missing, how many of those require it, and all postings; exact text after lowercasing and collapsing whitespace), `form <id>` (a Greenhouse posting's application questions), `pdf <id>` (tailored CV and cover letter to PDF, and `email.md` to `email.txt` for an email application, with where to apply; warns when the CV runs past two pages).
- `npm test`, `npm run typecheck`.

## Layout

- `src/sources/`: one adapter per source, each returning `RawJob[]` (`src/types.ts`); `src/sources/index.ts` lists them with their minimum fetch interval. `src/sources/websearch.ts` is no adapter: it checks the web search agent's results for `websearch-save`.
- `src/filter.ts`: the cheap pre-filter (first published at most 60 days ago, company not on `config.json`'s `blockedCompanies`, no AI-interview screening in the text, location naming no country or alias on `blockedCountries`, location reachable from Turkey, lane from the title by `config.json`'s lane terms, easy-lane language). Nothing reaches a model without passing it. `fetch` also deletes stored postings with status new or evaluated that it now drops, so they cost no triage; postings the owner acted on, tailored (an `out/<id>/` folder) or recorded an event for stay. A blocked name matches the whole company name, give or take a legal form and up to a separator (an HN first line such as "Tether / Holepunch – ..."), or the posting's own domain; AI-interview wording that names a product ("AI interview platform") does not count.
- `src/guard.ts`: the integrity check `fetch` runs on every posting before the pre-filter. It removes invisible characters and flags a posting with bidi controls, tag characters or zero-width characters inside a word or in a row (a stray one in boilerplate does not count), or with lines that read like instructions to an AI (kept in the text, quoted in the flag). Flags go into `jobs.flags`; `pending` leaves flagged postings out unless `--flagged`, which `/scan` adds only after the owner says yes. Stored text is plain (sources run `htmlToText`), so hidden HTML and link targets are not checked.
- `src/db.ts`: SQLite through `node:sqlite`, in `data/isbul.db`: `jobs`, `evaluations`, `fetch_log`, `events` (what came of an application: job id, kind, date, notes; `jobs.status` stays the summary, and no event goes into a model prompt). A database made before `jobs.flags` gets the column, and its stored postings get the check once; one made before `events` and `jobs.applied_at` gets them with no row changed (`outcome --silent` then takes an application's evaluation date as its applied date). `src/outcome.ts`: event checks, the silent list and the follow-up template.
- `src/cli.ts`: the commands; `src/pdf.ts`: Markdown to PDF through pandoc and a headless browser.
- `config.json` (gitignored; shape in `config.example.json`): everything about the candidate the code needs: home city, languages, lane and excluded title terms, profile keywords, Himalayas and kariyer.net searches, the company watchlist (Greenhouse, Lever and Ashby board tokens), `blockedCompanies`, `blockedCountries` (`{ name, aliases, reason }`, proposed by `/profile` from the home country's pay level; empty in the example), `application.skipVideoForms` (skip postings whose form asks for a video answer), and `contact` (name, email, phone, LinkedIn, GitHub, website; read by `pdf` and `outcome --silent` (into files under `out/` only), and by `/fill` to type into a form the owner approved; never passed to a subagent; a field missing there is left out of the PDF, and an empty string marks one the owner does not have).
- `docs/evaluation.md`: the evaluation JSON shape and scoring rubric; both agents follow it and `save-evals` enforces it.
- `.claude/agents/`, `.claude/skills/`: the LLM side.

## Conventions

- Node 26 runs the TypeScript directly (type stripping): imports end in `.ts`, erasable syntax only (no enums, namespaces or parameter properties), no build step.
- No runtime dependencies. `typescript` and `@types/node` are dev-only, for `npm run typecheck`.
- Plain SQL through `node:sqlite`, no ORM.

## Owner preferences

- The owner's search preferences live in `tercihler.md` at the repository root (gitignored); the agents read it next to `profile/profile.md`. If it is missing, run `/profile`: it asks the owner and creates it, and fills in `config.json`.
- Nothing about the owner goes into tracked files: no names, cities, skills, employers or preferences. Code reads them from `config.json`, so another user can run the tool with their own; prompts and docs refer to `profile/profile.md` and `tercihler.md`.

## Privacy

- `profile/`, `data/`, `out/`, `config.json` and `tercihler.md` hold personal data and are gitignored. Keep contact details out of `profile/profile.md`.
- The CV, the profile and the evaluations stay on this machine.

## Source etiquette

- Public APIs: Greenhouse, Lever and Ashby job boards, Remotive, Remote OK, Himalayas, and the HN "Who is hiring" thread through Algolia. One HTML source: kariyer.net.
- Remotive: link back, credit Remotive, at most ~4 fetches a day. Remote OK: link back and credit Remote OK. Every source has a minimum interval in `src/sources/index.ts`; `fetch --force` overrides it for one run.
- `alive <id>`, which `/check`, `/tailor` and `/apply` run before their agent, sends one request per posting: the Greenhouse job, the Lever posting, the Ashby board, Himalayas' single-job endpoint (which the API docs offer for this check) or the kariyer.net detail page; nothing for HN, Remotive and Remote OK. It stops at a 403 or 429 and never retries.
- Himalayas (easy lane): apply through its `applicationLink` unchanged, name Himalayas as the source with a visible link, pass its jobs on to no other board or feed. A run sends at most 18 search requests, without an API key, at most twice a day ([API docs](https://himalayas.app/docs/remote-jobs-api), [terms](https://himalayas.app/terms#api)).
- Easy-lane employers on ATS APIs are rare: Meridial (Greenhouse token `agency`, AI-training gigs) was the one found with roles open to Turkey (2026-12-07); it is now on `blockedCompanies` and off the watchlist. `src/filter.ts` drops easy-lane titles that name a language outside `config.json`'s `languages`.
- `blockedCompanies` (2026-12-07; a starter list in `config.example.json`, each entry `{ name, reason }`, which `/profile` shows the owner at setup): AI-interview talent pools and AI-training gig platforms (micro1, Mercor, Alignerr, Outlier and Remotasks, DataAnnotation, Prolific, Invisible, Welocalize, Meridial, Appen, TELUS, OneForma, Toloka, Mindrift), reported for fake or pool-building listings, unexplained deactivations and unpaid work; and talent marketplaces with weeks of vetting or unpaid trials (Toptal, Turing, Crossover, Andela, Lemon.io). Labelbox and Scale AI themselves are not blocked: they hire engineers directly.
- Checked for the easy lane and left out: Jobicy (open terms, but almost no easy-lane titles open to Turkey), We Work Remotely (RSS allowed with credit; its support feed is mostly senior customer-success roles), Working Nomads (small undocumented feed, restrictive terms).
- kariyer.net (`src/sources/kariyer.ts`, checked 2026-12-07), logged out, honest user agent:
  - What it serves: server-rendered search pages (`/is-ilanlari?kw=…`, `/is-ilanlari/remote?rem=true&kw=…`, `/is-ilanlari/<city>?ct=<city code>&kw=…`), about 50 cards each with title, company, city and work model ("İş Yerinde", "Hibrit", "Uzaktan / Remote"), but no description. Detail pages (`/is-ilani/…-<id>`) carry the text. Free-text slugs such as `/is-ilanlari/backend-developer` redirect to the generic list; use `?kw=`. The JSON gateway the site's own scripts call (`candidatewebapigw.kariyer.net`) is not used.
  - robots.txt: allows `/is-ilanlari` and `/is-ilani`; disallows `/filtre`, `?ckw`, `?v=`, account and CV pages. The adapter stays on allowed paths.
  - Terms (Genel Koşullar): copying is allowed for your own, non-commercial use; republishing elsewhere and copying the database are forbidden. There is no clause on automated access.
  - Limits: a PerimeterX bot check answers 403 with a captcha after about 95 requests in an hour. So a run fetches 6 list pages plus at most 15 detail pages, 3 s apart, for new postings that pass the pre-filter first, then for stored postings that still have card text only (`fetch` fills those in), and stops at the first error. `minHours` is 12. Never solve or bypass the captcha; if it shows up, wait.
  - Real risk for personal use is low. A commercial product would run into the terms and the database right (FSEK article 80).
  - Applying (decided 2026-12-08): by email to the company, not through kariyer.net, whose apply flow needs a login and attaches the wrong one of the owner's uploaded CVs. `/apply` and `/tailor` start a `company-contact` agent (Haiku) that finds the company's own site and an address printed there (careers or HR first, then general, then support; never guessed, never an employee's own); `cv-tailor` then writes `email.md`, and `pdf` fills the contact details into `email.txt`, which the owner sends from their own mail. Without an address the owner applies on kariyer.net.
- LinkedIn: no adapter (checked 2026-12-07 and again 2026-12-11).
  - robots.txt: `User-agent: *` gets `Disallow: /`, with a notice that automated access needs LinkedIn's permission; even whitelisted search engines may not use `/jobs-guest/` or `/jobs?runSearch`.
  - User Agreement: the "Don'ts" list bans software, scripts and crawlers that scrape or copy the Services, and bypassing access controls or use limits.
  - What it serves: the first plain request to the guest job search (`/jobs/search?keywords=…&location=Turkey`) got HTTP 429 with an obfuscated JavaScript challenge. That is a bot check, so work stopped there.
  - Real risk: hiQ v. LinkedIn (9th Cir. 2022) held that scraping public pages is probably not "unauthorized access" under the CFAA, but hiQ still lost on breach of the User Agreement. A logged-out visitor is bound less clearly (Meta v. Bright Data, N.D. Cal. 2024). The blocker is technical, not legal: the guest search cannot be fetched without getting around the challenge.
  - Reading LinkedIn job-alert emails from the inbox was considered and is not used (2026-12-07).
  - Second test (owner decided to try on 2026-12-11): one request to the guest jobs API endpoint ai-job-search is known to use, `/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=software%20engineer&location=Turkey&start=0`, with the project's honest user agent, no cookies, no login, redirects not followed. It got HTTP 429 (`text/html`, about 24 KB, served through Cloudflare, no `Location`, no job cards in the body): the same bot check as the first test. The test stopped there, with no retry and no other endpoint, user agent or header set. No adapter was written, and the decision stands until LinkedIn's answer to a plain request changes; a new test needs a new owner decision. The detail endpoint (`/jobs-guest/jobs/api/jobPosting/<id>`) was not tried, since the search answered with a challenge.
  - Kept apart: robots.txt disallows `/jobs-guest/` (a published rule for crawlers), the User Agreement bans scraping (a contract, binding a logged-out visitor less clearly), and the real legal risk is as above. None of the three is what stopped the work; the 429 is.
  - Web search results on LinkedIn are still not stored: `src/sources/websearch.ts` rejects them in code, and `alive` has no check for LinkedIn.
- Web search fallback (`/scan websearch`, decided 2026-12-09): the `web-posting-search` agent runs at most 12 `site:` searches and opens no page; `websearch-save` (`src/sources/websearch.ts`) stores only single postings on an ATS host (Greenhouse, Lever, Ashby, Recruitee, Workable, SmartRecruiters, Teamtailor, Personio, Breezy, BambooHR, Workday) or a company's own career page, judged by the URL's shape, never by fetching it. Results on LinkedIn, Indeed and Glassdoor are rejected in code: storing them needs a separate owner decision after their terms and robots rules are checked; nothing visits them. Other job boards and shortened links are rejected too. A stored result's description is the search snippet only, and postings without a date in the snippet are not age-filtered; `alive` has no check for them.
- Application forms: Greenhouse's Job Board API returns a posting's questions with `?questions=true`, no key (`form <id>`). Ashby's and Lever's public APIs do not; their forms are read in the built-in browser, one page per tailored posting (Ashby's internal GraphQL, like kariyer.net's gateway, is not used). `/fill` types into a form only on an ATS's own hosted page: built from the posting id for Greenhouse, Ashby and Lever postings (`job-boards.greenhouse.io`, `jobs.ashbyhq.com`, `jobs.lever.co`); for postings from other sources (HN and the like), the form their apply link leads to, only when it is on one of those hosts or on `<company>.recruitee.com` (a Greenhouse job is checked against the Job Board API first; decided 2026-12-07). Never on a company's own site, a form service or a shortened link, and only after the owner approves the values in chat. `/apply` leaves each form open in its own browser tab and offers to fill them before asking what was sent. The owner uploads the files, reviews and submits every application.
- This is personal, low-volume use. Showing other sites' postings in a commercial product needs its own legal check (database rights, site terms, KVKK).
- Turkish companies tried on these ATS APIs (Insider, Getir, Trendyol, Papara, Picus, Udemy, Hepsiburada, Dream Games) were not found there.

## Model and effort allocation

Importance decides the model: work that every later step trusts gets the strongest model, and high-volume work whose mistakes are caught later gets the cheapest. Claude API prices per million input/output tokens (Dec 2026): Fable 5.2 $8/$40, Opus 5.5 $4/$20, Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50. On a Claude subscription the stronger models use up the usage limits faster.

The tool's own work. Agent and skill frontmatter sets these, so they apply automatically:

| Work | Where | Model | Effort | Why |
|---|---|---|---|---|
| Fetch, filter, dedupe, store, track | CLI | none | none | Deterministic; no tokens. |
| Triage every new posting | `job-triage` agent | Haiku 5.5 | medium | Hundreds a week, structured output, and `/check` catches a wrong score. Measured 2026-12-07: a batch of 10 took ~2 minutes and ~106k tokens, about $0.01 at API prices. |
| Run `/scan` (fetch, batches, saving) | `scan` skill | Sonnet 5.5 | medium | A procedure; it never reads the postings. |
| Run `/apply` (scan, check, tailor, with stops) | `apply` skill | Sonnet 5.5 | medium | A procedure; the triage, check and tailor agents keep their own models. |
| Detailed requirement check | `job-checker` agent | Sonnet 5.5 | high | Few postings; the judgment decides applications. |
| Run `/check` | `check` skill | Sonnet 5.5 | low | One command, one agent, relay the report. |
| Build or update the profile | `profile` skill | Opus 5.5 | high | Rare, and every evaluation trusts it. |
| Find a kariyer.net company's site and application email | `company-contact` agent | Haiku 5.5 | medium | A lookup with strict rules; the owner sees the address and its source before sending. |
| Web search for postings on boards without an adapter | `web-posting-search` agent | Haiku 5.5 | medium | A lookup with strict rules; `websearch-save` checks every URL in code, and triage and `/check` follow. |
| Tailored CV and cover letter | `cv-tailor` agent | Opus 5.5 | medium | Employers read it; one per application. Measured 2026-12-09 on one Turkish email and one English form posting: medium kept every rule at ~112 s and ~$0.47 a run, against ~171 s and ~$0.64 at high; Sonnet 5.5 cost about half but wrote letters and emails under the length limits and cover letters no form asked for. |
| Review the tailored CV and cover letter once, as a hiring manager; `cv-tailor` applies the edits once | `application-reviewer` agent | Sonnet 5.5 | high | One per application; it only suggests edits traceable to the profile, and the drafter keeps the rules. Not yet measured against rounds without review. |
| Run `/tailor` | `tailor` skill | Sonnet 5.5 | low | One command, one agent, relay the report. |
| Fill an application form | `fill` skill | Sonnet 5.5 | medium | Browser work on one form; the owner approves the values first and reviews every field before submitting. |
| Record outcomes, list silent applications | `outcome` skill | Sonnet 5.5 | low | Runs one CLI command at a time and asks before a status change; the code records events and writes the drafts. |
| Interview prep pack | `interview-prep` agent | Opus 5.5 | high | Rare, and it matters: the owner relies on it in front of an interviewer, so every example must trace to the profile or the sent CV. Not yet measured. |
| Run `/interview` and the mock interview | `interview` skill | Opus 5.5 | high | The mock interview's feedback is judgment on the owner's answers, including catching claims beyond the profile. |
| Skill gaps and learning plan | `upskill` skill | Sonnet 5.5 | medium | The CLI counts; the model groups wordings, checks the profile and suggests. Rare, and the owner judges the advice. |

Developing is-bul. Pick the session's model and effort in the app:

| Work | Model | Effort |
|---|---|---|
| Architecture, data model, filter and scoring rules, agent and skill prompts | Opus 5.5 (Fable 5.2 for the hardest calls) | high to xhigh |
| Features and fixes in core logic: filter, dedupe, database, CLI | Opus 5.5 | xhigh |
| Routine code: an adapter like an existing one, a CLI flag, tests | Sonnet 5.5 | high |
| Mechanical edits: watchlist tokens, keywords, docs | Sonnet 5.5 | low |
| Searching the codebase | Explore subagent | its default |
| Review before a commit | `/code-review` | medium |

Revisit after real use: if `job-triage` scores disagree with `/check` on more than about 1 posting in 5, move triage to Sonnet 5.5 at low effort.
