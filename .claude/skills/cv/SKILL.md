---
name: cv
description: Write one general CV, not tied to a posting, for LinkedIn and quick applications, with ready answers to the questions application forms keep asking, done by the cv-tailor subagent in general mode, into out/general/ (or out/general-<focus>/) as Markdown and PDF. Use when the user wants a general or default CV rather than one tailored to a posting, or the ready answers for an existing one ("answers").
argument-hint: "[answers] [focus, such as backend] [tr]"
model: sonnet
effort: low
---

Run every command from the repository root.

1. Read `$ARGUMENTS`: a leading `answers` means only the ready answers for the general CV that is already there; a trailing `tr` means Turkish, otherwise English. The rest, if any, is the focus (a kind of role, such as `backend` or `full-stack`); without it the focus is `none`.
   The output folder is `out/general/` without a focus, `out/general-<focus in lowercase ASCII, words joined by ->/` with one; add `-tr` to the folder name for Turkish. Different focuses and languages each keep their own folder.
   With `answers`: if the folder has no `cv.md`, say so and go on without `answers`. Otherwise ask before overwriting an `answers.md`, start one `cv-tailor` agent with the prompt `General. Answers only. Focus: <focus>. Language: <English or Turkish>. CV text: none. Output folder: <folder>.`, show its reply, link `answers.md`, ask the user to fill in the `OWNER DECIDES` lines there once (every later application reuses them), and stop.
2. If the output folder already holds files, ask the user before overwriting them: they may hold the owner's edits.
3. Extract the CV text: take the PDF path from the `Source CV:` line of `profile/profile.md` (the path only, without any note after it) and run `pdftotext -layout -enc UTF-8 "<pdf>" data/tmp/cv.txt`. If that fails, go on without it.
4. Start one `cv-tailor` agent with the prompt `General. Focus: <focus>. Language: <English or Turkish>. CV text: data/tmp/cv.txt. Output folder: <folder>.` (`CV text: none.` if step 3 failed).
   Then review it, once: start one `application-reviewer` agent with the same prompt, and write its reply as it is to `data/tmp/cv-review.md`. Unless the reply is `No edits.`, start one `cv-tailor` agent with `model: sonnet` (the Agent tool's model parameter: this round only applies the reviewer's edits) and the prompt `Review: data/tmp/cv-review.md.` followed by the same prompt; it applies the edits once. Never review a second time. Skip the review if the first `cv-tailor` wrote no `cv.md`.
5. Show the first `cv-tailor` reply as it is, then the review round's reply (edits applied and declined), or one line saying the reviewer had no edits.
6. Make the PDF: `node src/cli.ts pdf <folder>`, and handle its output as step 7 of `.claude/skills/tailor/SKILL.md` says (missing tools, contact details left out).
7. Run `node src/cli.ts sheet <folder>` and end, in the summary language in `tercihler.md`, with the PDF link and the "check before sending" points it prints, and where it goes: upload it on LinkedIn (an Easy Apply form saves it for the next one) and check which saved CV Easy Apply picks before sending. Link `answers.md` and ask the user to fill in its `OWNER DECIDES` lines once: `use-general` copies it into every application sent with this CV. For a posting that matters, `/tailor` still writes a better one. If the user edits `cv.md`, `pdf` again rebuilds the PDF.
