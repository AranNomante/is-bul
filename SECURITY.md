# Security policy

## Supported versions

is-bul has no maintenance branches: fixes go into `main` and the next release, so only the latest release and `main` get them.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately with [Report a vulnerability](https://github.com/AranNomante/is-bul/security/advisories/new) on the repository's Security tab. Include what you found, how to reproduce it and what an attacker could do with it.

One person maintains is-bul in their spare time, so replies are best effort. Please keep the details private until a fix is out; the advisory is then published, with credit if you want it.

## Scope

is-bul runs on the user's own computer, inside Claude Code or another agent app. Everything it reads from outside is untrusted: job postings (title, company, description, links), web search results, the pages it opens while preparing an application, such as application forms and company websites, and, with `/inbox`, the mail threads it reads. It makes these promises to its user:

- It never submits a form and never sends an application or an email. The user does.
- Forms are filled only by the form filler (`filler`), a browser extension the user loads from `out/filler/`; `/fill` and `/apply` open the forms for it. It acts only on a click by the user, only on a page whose address belongs to a posting they prepared, and that click is the approval. It attaches the posting's CV and cover letter, which some boards store at once, before anything is submitted. It types no password, ID number, date of birth or bank details, neither signs in nor gets around a bot check, and never submits: it clicks options only, sends no key events, and stops any submit while it fills. It asks for no access to websites beyond the clicked tab and opens no debugging port. `out/filler/` holds the contact details, the answers and the PDFs in plain files, like the rest of `out/`.
- `/inbox` only searches and reads mail, one narrow search per application: it never sends, replies, drafts, forwards, labels, trashes or deletes mail, and records only the events the user approved.
- `/reply` only drafts: it writes the answer to `out/<job>/reply.md` for the user to send, never puts an ID or passport number, date of birth, bank or card details or a password into it, and checks the mail first (hidden text, lines addressed to an AI, misleading links), showing the user what it finds before drafting.
- The CV, profile, preferences, contact details, database and generated files stay on the user's computer and out of git. Apart from forms the user fills with the form filler, they go to no one but the AI provider the user runs is-bul with: Claude through Claude Code, the provider of another agent app, or, for the CLI's `triage` and `agent`, the platform the user names with `--ai` or in `config.json`. An API key that happens to be in the environment never picks one. Those two commands never send `config.json`, `sheet.md` or `email.txt`, which hold the contact details; the CV's own text goes along when a CV is tailored. Job sites see only the searches and company boards in `config.json`, plus one request for a posting already fetched from them when `alive` checks it is still open.
- `triage` and `agent` write only the files their prompt names, in `data/tmp/` and `out/`, whatever the model answers, and `triage` saves an evaluation only for a posting it sent.

Please report:

- A posting, page or mail that makes is-bul break one of these promises, for example through prompt injection.
- Code that runs, or files written outside the repository folder, because of fetched data.
- Markup or script from a posting that runs when the PDFs are made or the dashboard (`out/dashboard.html`) is opened.

Out of scope:

- Bugs in Claude Code, another agent app or AI platform, Node.js, pandoc, the browser or the job sites themselves: report them there.
- Attacks that need control of the user's computer or AI account first.
- Scanner findings without a working attack, such as CodeQL's `js/incomplete-multi-character-sanitization` on `htmlToText` in `src/text.ts` and on `mail-check`'s text conversion in `src/mail.ts`: their output is plain text and never goes into HTML.
- Wrong scores or verdicts, and fake or misleading postings: open a normal issue. A company can go on the `blockedCompanies` starter list in `config.example.json`.
