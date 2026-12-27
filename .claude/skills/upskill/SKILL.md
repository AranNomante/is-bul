---
name: upskill
description: Rank the requirements that saved evaluations mark as missing by how often they come up in good-fit postings, and suggest a learning plan for the top gaps - what to learn first, roughly how long, and one project or resource type per gap. Use when the user asks what to learn, which skills they lack, or how to close their gaps.
argument-hint: "[min score]"
model: sonnet
effort: medium
---

Run every command from the repository root and talk to the user in the summary language in `tercihler.md`. Suggest only: write no file but the list of step 1 and change nothing in the database, apart from what the user says yes to in step 7.

1. Run `node src/cli.ts upskill --limit 1000 --out data/tmp/upskill.txt`, adding `--min-score <n>` if `$ARGUMENTS` gives a number (without one the CLI uses 45, where docs/evaluation.md's "worth a look" band starts). Columns: `good` = good-fit postings where the requirement is missing, `critical` = how many of those require it, `total` = all evaluated postings where it is missing. Read the file 250 lines at a time, up to the first row whose `good` is 0: most wordings come up once, so the first rows alone count a skill far too low. If it lists nothing, say there are no saved gaps yet, suggest `/scan`, and stop.
2. The CLI matches identical text only, so one skill can show up under several wordings ("kubernetes", "kubernetes in production"). Group the rows that name the same skill and add up their counts, calling the sums approximate (one posting may list two wordings). Keep the top 5 to 8 groups by `good`, then `critical`, then `total`. Rows that are not skills to learn (work permit, residence, time zone, a degree, years of experience on their own) go on one line as "not learnable here".
3. Read `profile/profile.md`, as a reader only; copy nothing from it into any file. If the profile already shows a group's skill under another name, or in an employer, project or certificate, mark it **wording mismatch**, not a real gap: quote the profile line and suggest wording the CV the way the postings do. Related but weaker evidence is a real gap, marked as smaller.
4. For each real gap, in the order to learn them (most good-fit postings and critical first; among close ones, what builds on the profile's stack first), give:
   - roughly how long, as a range of weeks of part-time study;
   - one concrete project to build and show, tied to the candidate's stack where it fits, or one resource type (official documentation, a vendor's free tutorial, a book on the topic, a course platform).
5. Never invent a certificate, employer, course or book. Name a resource only when you are sure it exists, and put "(verify before citing)" after every named resource. Never present a skill as the candidate's when the profile does not show it.
6. End with a short table: gap, good-fit postings, critical, real gap or wording mismatch, first step. Say that the counts come from triage, which can be wrong, and that `/check <id>` gives the detailed picture of one posting.
7. This ranking changes no score. Follow "Offering a rescore" in `.claude/skills/scan/SKILL.md`, also when there are wording mismatches: a skill added to the profile since the scoring shows up as one until its postings are scored again. Offer `/profile` only for a skill the user says they have and the profile does not show; it then offers the rescore itself, so leave it out here.
