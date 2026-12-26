---
name: scan
description: Fetch new job postings, triage them against the candidate profile with job-triage subagents, and show the best matches. Use when the user asks to scan, refresh or look for new jobs.
argument-hint: "[core|diploma|easy] [max postings, default 100] [websearch]"
model: sonnet
effort: medium
---

Run every command from the repository root. They are plain `node` calls and work in PowerShell or Bash.

1. Run `node src/cli.ts fetch`. Sum up its per-source lines in one sentence, naming any source that failed and the biggest "left out" reasons, and give the "Removed from the database" counts if its last line has them (postings too old, from a blocked company or country, with an AI interview, demanding a permit abroad, or on-site in a Turkish city outside `onsiteCities`). Its last line counts what waits for triage per lane: give the count of the lane this run triages, and say the other lanes' postings are not part of it.
   Web search, off by default: only when `$ARGUMENTS` contains `websearch` or the user asked for a web search in chat, start one `web-posting-search` agent with the prompt `Output: data/tmp/websearch.json.` (add `Lane: <lane>.` when a lane is given), then run `node src/cli.ts websearch-save data/tmp/websearch.json` and give its kept, new and rejected counts in one sentence. Do not read the file yourself.
   If `fetch` or `websearch-save` lists FLAGGED postings (hidden characters were removed from the text, or lines read like instructions to an AI), give their number and the titles that fit the target roles in one or two sentences, and say they stay out unless the user wants them. Do not stop to ask: `pending` leaves them out. If the user says yes, add `--flagged` to every later `pending` call; if they want only some, first mark the others with `node src/cli.ts status <id> skipped`.
2. Read `$ARGUMENTS`: an optional lane (core, diploma or easy), an optional maximum number of postings to triage (default 100), and an optional `websearch` (step 1).
3. Triage in rounds until the maximum is reached or nothing is pending. Each round:
   1. Make up to 4 batches of 25 in one call, fewer when less of the maximum is left (the last round may go a few postings over): `node src/cli.ts pending --batches <1 to 4> --limit 25 [--lane <lane>] --out "data/tmp/batch-{n}.json"`, with `{n}` written as it is. It prints one line per batch file it wrote and writes none for an empty batch; if it wrote none, stop. Every round starts at the top again, because saved postings leave the pending list.
   2. In one message, start one `job-triage` agent per batch file it wrote, with the prompt `Batch: data/tmp/batch-<n>.json. Output: data/tmp/evals-<n>.json.`
   3. Save once per round. When an agent finishes while others still run, write one short line (which finished, how many still run) and end your turn: call no tool at all, not even a placeholder agent, an `echo` or a wait command; the next hand-back wakes you again. When all have finished, run `node src/cli.ts save-evals` once with every output file of the round (`data/tmp/evals-1.json data/tmp/evals-2.json ...`). For a file it reports as missing or with rejected postings, start that batch's agent once more with the error lines added to the prompt, and save that file once more when it finishes; then move on: postings still rejected stay pending.
   4. Count every posting sent to an agent toward the maximum, saved or not. An agent may leave postings out and still report them all: the ones not saved stay pending and come back in the next round.
   5. When nothing is pending before the maximum is reached, say so with the numbers: how many were triaged out of the maximum, and how many wait in the other lanes, which a run with a lane never touches.
   Do not read the batch or evaluation files yourself; keeping them out of this conversation is what the subagents are for.
4. Run `node src/cli.ts list --days 1 --min 60 --limit 15 --table` (in the order `application.listSort` in `config.json` sets), in the same Bash call as the last round's `save-evals` when nothing was rejected, and show the table as it prints: score, verdict, company and title linked to the posting, what the form takes ("your link" means the user has to find it), remote, age in days since published (`(new)` up to 3 days, `(old)` past 21), the one-line summary and the id.
5. Offer the next steps: `/apply` to apply to several at once, `/check <id>` for a detailed requirement check of one, and `node src/cli.ts status <id> applied` (or saved, or skipped with `--note "<reason>"`) to track it.
