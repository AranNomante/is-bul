---
name: tailor
description: Write a CV and a cover letter tailored to one job posting, done by the cv-tailor subagent, into out/<job>/ as Markdown. Use when the user wants to apply to a posting or asks for a tailored CV or cover letter.
argument-hint: "<posting id | posting URL | pasted posting text>"
model: sonnet
effort: low
---

Run every command from the repository root.

1. Get the posting from `$ARGUMENTS`:
   - A stored posting id or URL: `node src/cli.ts show <id or url> --out data/tmp/tailor.json`. The output folder is `out/<id>/` with every `:` in the id replaced by `_` (Windows paths cannot hold `:`).
   - A URL that `show` does not know: fetch the page text with WebFetch and write it to `data/tmp/tailor.txt`. If the page needs a login (LinkedIn usually does), ask the user to paste the posting text instead.
   - Pasted text: write it to `data/tmp/tailor.txt`.
   - For a posting that is not stored, the output folder is `out/adhoc-<YYYY-MM-DD>-<company in lowercase, words joined by ->/`.
2. If the output folder already holds files, ask the user before overwriting them: they may hold the owner's edits.
3. Extract the CV text: take the PDF path from the `Source CV:` line of `profile/profile.md` (the path only, without any note after it) and run `pdftotext -layout -enc UTF-8 "<pdf>" data/tmp/cv.txt`. If that fails, go on without it.
4. Get the application form, to read only: never fill in, click through or submit it. A stored kariyer.net posting (id `kariyer:…`) goes to the company by email instead (kariyer.net's apply flow needs a login and attaches the wrong one of the owner's uploaded CVs): start one `company-contact` agent with the prompt `Posting: data/tmp/tailor.json. Output: data/tmp/tailor-form.txt.`, use its output as the form file, say in one line which address it found (or that none was found: then the owner applies through kariyer.net), and go on to step 5. For any other stored posting run `node src/cli.ts form <id> --out data/tmp/tailor-form.json` (Greenhouse postings get their questions from the public API). If it prints `No form API`, or the posting is not stored, open the posting's application page in the built-in browser (`mcp__Claude_Browser__*`; for Ashby add `/application` to the posting URL, for Lever `/apply`), read it with `get_page_text` or `read_page` (leave the tab open: step 9 can fill it there), and write its questions to `data/tmp/tailor-form.txt`: each label, required or not, the type, the options of choice questions. If it is no form (an email address, a page asking for a login), write one line on how the posting asks to apply. If `application.skipVideoForms` in `config.json` is true and the form asks for a video answer (Record Video, Upload Video), stop before writing anything: say so, and for a stored posting run `node src/cli.ts status <id> skipped`. If the browser is unavailable, ask the user to paste the questions, or go on without a form.
5. Start one `cv-tailor` agent with the prompt `Posting: <posting file>. CV text: data/tmp/cv.txt. Form: <form file>. Output folder: <folder>.` (write `CV text: none.` if step 3 failed, `Form: none.` without a form file).
6. Show the agent's reply as it is.
7. Make the PDFs: `node src/cli.ts pdf <id>` for a stored posting, `node src/cli.ts pdf <folder>` otherwise. It fills the contact placeholders from `contact` in `config.json` and takes out the ones not there (it lists them as left out), writes `<Name>-CV.pdf` and `<Name>-Cover-Letter.pdf` (name from `contact.name`; `cv.pdf` and `cover-letter.pdf` without it) next to the Markdown, flags leftover brackets or TODOs and a CV over two pages (fix them before sending), and prints where to apply and what to send. If it fails because pandoc or a browser is missing, give its message and the Google Docs way (paste the Markdown with Edit > Paste from Markdown, download as PDF).
   If it lists contact details as left out, ask the user for them with AskUserQuestion, one question each (the link or number, or leave it out of the CV). Write what they give into `contact` in `config.json`, and an empty string for what they leave out (`pdf` then leaves it out without listing it), and run `pdf` again.
8. End with what the user needs to apply, in the summary language in `tercihler.md`:
   - Where: the posting URL, unchanged (Himalayas asks that its link be used as is); for pasted text, say the user has the link.
   - What to send: the PDF paths, and whether the form asks for a cover letter (from `form.md`); if it does not, say not to upload one.
   - Form answers: from `form.md`, the questions in order with the suggested answers, short enough to copy; mark every `OWNER DECIDES` item so the user answers it themselves. Say the full sheet is in `form.md`.
   - Email, when `pdf` wrote an `email.txt`: To, Subject, the file to attach and the body as it is, to send from the user's own mail; the address's kind and website from the form file. Never send it yourself.
   - Before sending: the points under "Check before sending" in `notes.md`, short. If the user edits the Markdown, `pdf` again rebuilds the PDFs and `email.txt`.
   - After applying: `node src/cli.ts status <id> applied`.
9. For a posting with a `form.md` whose form page qualifies under step 2 of `.claude/skills/fill/SKILL.md` (a Greenhouse, Ashby or Lever posting, or one whose apply link led to a Greenhouse, Ashby, Lever or Recruitee form), the form can be ready in the browser before the user goes there. The answers are already shown above, so ask once with AskUserQuestion, naming the contact values that will be typed (from `config.json`): prepare the form in the browser with these answers (never submitted), change some first, or not now. If they say yes (after any changes), read `.claude/skills/fill/SKILL.md` and follow it from step 4: this answer is its step 3. Otherwise say `/fill <id>` does it later.
