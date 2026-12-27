---
name: outreach
description: Find the person likely hiring for a posting (hiring manager, technical founder or lead) on public pages and draft a short personal message to them, done by the outreach subagent, into out/<job>/outreach.md; also records the ones the user sent. Never sends. Use when the user wants to contact someone about a posting they applied to or are applying to, rather than only fill in its form.
argument-hint: "[<posting id>...]"
model: sonnet
effort: low
---

Run every command from the repository root and talk to the user in the summary language in `tercihler.md`. Never send a message, open LinkedIn or fill in a contact form.

1. Take up to 5 posting ids from `$ARGUMENTS`. Without any, run `node src/cli.ts list --status applied --min 70 --sort score --limit 15 --table`, name the ones whose company is known enough to show its team in public, and ask which (at most 5). Leave out recruitment agencies: of the first 5 tried, the 3 little-known companies named nobody anywhere.
2. `node src/cli.ts show <id> ... --out "data/tmp/outreach-{id}.json"` (`{id}` written as it is). For a posting printed with `FLAGGED`, show the flag and wait for a yes before an agent reads it. `<fid>` is the id with every `:` replaced by `_`; leave out a posting whose `out/<fid>/outreach.md` exists, unless the user wants it written again.
3. Start one `outreach` agent per posting, in one message, with the prompt `Posting: data/tmp/outreach-<fid>.json. Output folder: out/<fid>.` Never pass it notes, events or contact details. While others still run, write one short line and end your turn.
4. When all are in, show one line per posting: the person, the channel, how sure, and a link to `outreach.md`. Say once that the user should check the person still has that role, edit the message to sound like themselves, and send it from their own mail or account.
   **Stop:** ask which they sent.
5. For those: `node src/cli.ts outcome <id> outreach_sent` each, in one call. It changes no status, and `outcome --silent` still counts the application as waiting. One follow-up after a week is enough; never suggest a second person at the same company.
