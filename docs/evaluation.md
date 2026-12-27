# Evaluation format and scoring

The job-triage and job-checker agents write evaluations in this shape. `node src/cli.ts save-evals <file>...` validates every field and rejects anything else; with `--check` it saves a job-checker evaluation, which replaces the triage and keeps the triage's score and verdict beside it (`stats` compares them). A triage never replaces a check.

```json
[
  {
    "id": "greenhouse:acme:1234567",
    "lane": "core",
    "score": 72,
    "remote": "eligible",
    "remoteEvidence": "Home based - Worldwide",
    "requirements": [
      { "req": "Python, production experience", "status": "partial", "critical": true, "note": "Used in one side project, not in production" },
      { "req": "Kubernetes", "status": "met", "critical": false, "note": "Listed under infrastructure" }
    ],
    "verdict": "apply",
    "summary": "..."
  }
]
```

A file holds an array, or one object. Plain JSON: double quotes, no comments, no trailing commas.

## Fields

- `id`: the posting id, copied exactly.
- `lane`: start from the posting's `laneHint` and change it when the posting says otherwise.
  - `core`: the target roles and seniority in `tercihler.md`, on the profile's core stack.
  - `diploma`: other work the profile's degrees qualify for, pivots included.
  - `easy`: remote work that truly needs no experience.
- `remote`: decided from the whole posting, not only its location field.
  - `eligible`: doable from the candidate's home city (`tercihler.md`): worldwide, EMEA, Europe with no EU-residence or EU-permit condition, Turkey, or the employer hires there through an EOR or as a contractor.
  - `not_eligible`: remote, but limited to other countries, to residents or permit holders elsewhere, or to time zones `tercihler.md` rules out. Also when the location names only a place abroad ("Poland, PL", "Munich") and the text does not open it to other countries, unless `tercihler.md` says the candidate may work there.
  - `unclear`: the posting names no place at all, or contradicts itself.
  - `onsite_tr`: on-site or hybrid in Turkey.
  - `onsite_abroad`: on-site or hybrid outside Turkey.
- `remoteEvidence`: the phrase that decided `remote`, quoted from the posting when possible.
- `requirements`: the posting's real requirements, must-haves first. Triage lists 3 to 8; the detailed check lists all of them.
  - `req`: the requirement in a few words.
  - `status`: `met` (the profile shows it), `partial` (related experience, or less than asked), `missing` (not on the profile).
  - `critical`: `true` when the posting requires it (must, required, X+ years), `false` for nice-to-haves.
  - `note`: the evidence from the profile (employer, project, metric) or the gap, in a few words.
- `score`: a whole number from 0 to 100: how good a use of the candidate's time an application is.
  - 85–100: core-stack match, right seniority, remote eligible or on-site in an accepted city, no critical gap.
  - 70–84: strong match with one partial critical requirement, or remote unclear.
  - 45–69: real gaps or a weaker fit; a stretch worth a look.
  - 20–44: several critical gaps.
  - 0–19: `not_eligible`, `onsite_abroad` (unless `tercihler.md` accepts relocation there), or clearly the wrong field.
  - One missing critical requirement caps the score at 60, two or more at 40.
  - Main language, only when `tercihler.md` has a `Main languages` line: when the posting's main programming language is not on it, that requirement is at most `partial` and the score at most 55, however well the rest fits and even when the profile lists the language.
  - Pay that starts only later (after a launch, a funding round or first revenue), equity alone, or unpaid work caps the score at 30, and the summary says so first. A launch or start date long past in a posting still open is named too.
  - In the easy lane, score how easy the job is to get and to do remotely, not the stack match.
- `verdict`:
  - `apply`: score 70 or more, and remote is `eligible` or the job is on-site in a city `tercihler.md` accepts.
  - `maybe`: score 45–69, or 70 or more while remote is `unclear` or an open (TODO) preference decides it.
  - `skip`: everything else.
- `summary`: one or two sentences in the summary language in `tercihler.md`: why it fits or not, and the biggest gap. Say so when the description was cut ("[...]").

## Ground rules

- `profile/profile.md` is the only source of facts about the candidate, and `tercihler.md` the only source of their search preferences. Never assume a skill, years of experience or a work permit it does not state; TODO lines are unknown.
- When a posting requires EU, UK or US work authorization or residence, `remote` is `not_eligible` until `tercihler.md` says the candidate has it.
- A location ending in "freehire's guess: Turkey and N other countries" (older rows: "open to Turkey and N other countries") or "freehire's guess: DE, AT only" is the freehire site's reading of the posting, not the employer's word. Decide `remote` from the posting's own text and quote that text in `remoteEvidence`; when the text does not say where the work can be done from, the location without the guess decides. The same goes for "is-bul's reading: open to Europe or anywhere", a word match in the text of a LinkedIn or freehire posting.
- "The offer is available from: Europe, EMEA, Romania" is a job board's header: the regions only describe the countries in it. With countries named and Turkey not among them, the job is in those countries (`not_eligible`) unless the employer's own text opens it wider or `tercihler.md` says the candidate may work there. The same holds for an EOR named in another country.
- Be strict: a confident wrong `apply` costs the candidate more time than a careful `maybe`.
