---
name: outcome
description: Record what came of an application (a reply, rejection, interview, offer or a follow-up the user sent), show a posting's recorded events, or list silent applications with follow-up drafts the user sends themselves. Use when the user reports news about an application or asks which applications need a follow-up.
argument-hint: "[<posting id> [kind] | silent [days]]"
model: sonnet
effort: low
---

Run every command from the repository root and talk to the user in the summary language in `tercihler.md`. The CLI records and writes; you run it and show what it prints.

Never send a message. Never edit a `followup.md`: the CLI writes each draft once, and the user edits it. Never pass events or drafts to an agent.

1. If `$ARGUMENTS` starts with `silent`: run `node src/cli.ts outcome --silent`, adding the number of days if one was given (without one the CLI uses 14). Show its list: each posting, how long since applying, and the draft path or the line saying nothing was written. A `~` before a date means the applied date was not recorded and the evaluation date stands in: say the date in that draft needs checking. Tell the user to edit each draft and send it from their own mail, then ask which ones they sent. For each one sent, do steps 3 and 4 with kind `followup_sent`. Then stop.
2. Otherwise take the posting id from `$ARGUMENTS`. Without one, run `node src/cli.ts list --status applied`, show the postings, and ask which one. If the user gave only an id and no news, run `node src/cli.ts outcome <id>`, show the events, and stop.
3. Get the kind, asking with AskUserQuestion if it is not given: `reply`, `rejection`, `interview`, `offer`, `followup_sent`, `outreach_sent` (a message to a person at the company) or `other`. Get the date as YYYY-MM-DD (today unless the user names another day) and a short note in the user's own words, if they gave one; never invent a note.
4. Run `node src/cli.ts outcome <id> <kind> <date> "<note>"`, leaving out `"<note>"` when there is none. Never add `--set-status`. Show the lines it prints.
5. If it printed `Status kept: ... To change it: node src/cli.ts status <id> <status>`, ask the user whether to change the status. Only after a yes, run that command and show its line; otherwise the status stays.
