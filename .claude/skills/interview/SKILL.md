---
name: interview
description: Prepare for an interview about one posting the user applied to - the interview-prep subagent writes out/<job>/interview.md (company in brief, likely questions tied to real examples, honest answers for gaps, questions to ask, a do-not-claim list) - and optionally run a mock interview in chat. Use when the user has an interview coming up or wants to practise one.
argument-hint: "<posting id | out/adhoc-... folder name> [mock]"
model: opus
effort: high
---

Run every command from the repository root and talk to the user in the summary language in `tercihler.md`.

`out/<job>/interview.md`, written by the `interview-prep` agent, in this order: company in brief (facts from the company's own site or the posting, the rest marked unverified), role and what the posting asks for, 8 to 12 likely questions each tied to a real example with its source, honest answers for gaps, questions to ask the interviewer, a do-not-claim list, and a sources line. `OWNER FILLS IN:` marks detail the profile and CV do not hold, for the user to prepare from memory.

1. Take the posting id from `$ARGUMENTS`. Without one, run `node src/cli.ts list --status interview`, then `--status applied` if that lists nothing; show the postings and ask which one. The folder is `out/<fid>/`, `<fid>` being the id with every `:` replaced by `_`; an `adhoc-…` name is the folder itself, and its `<fid>`.
2. The folder must hold `cv.md`: the prep builds on what was sent. Without it, say to run `/tailor` first and stop. If it has neither `cover-letter.md` nor `email.md`, say in one line that no letter was sent and go on.
   If `mock` was given and `interview.md` exists, go to step 6. If `interview.md` exists otherwise, ask whether to write it again (the user's edits in it would be lost) or go straight to the mock interview.
3. The posting: for a stored id, `node src/cli.ts show <id> --out "data/tmp/interview-{id}.json"` (`{id}` written as it is; two sessions at once would read each other's file). If it prints `FLAGGED`, show the user the flag and ask for a yes in chat before the agent reads it; without a yes, stop. Do not run `alive`: a posting often closes after applying, and the stored text is what the prep needs. For an `adhoc-…` folder, ask the user to paste the posting text and write it to `data/tmp/interview-<fid>.txt`, or go on without it.
4. Start one `interview-prep` agent with the prompt `Posting: <posting file, or none>. Output folder: <folder>.` Never pass it events from `outcome`, the user's notes or contact details.
5. Show its reply as it is, and the path of `interview.md`. Then ask with AskUserQuestion: a mock interview now, or later with `/interview <id> mock`.
6. Mock interview, only when the user asks for it. Read `interview.md` yourself. Ask one question at a time, in the interview language the file uses: the likely questions in order, then the gap questions, or the ones the user picks. Wait for the answer, then give feedback in at most 5 lines: what worked, what the example in `interview.md` has that the answer missed, any claim beyond `profile/profile.md` and `cv.md` (name it plainly: an interviewer may check it), and length or structure. Then the next question. Stop when the user says so or the questions run out, and end with the two or three patterns to work on.
   The mock interview stays in chat: write no file, save no transcript, record nothing in the database, and pass no answer to an agent.
