# is-bul

[English](#english) · [Türkçe](#türkçe)

## English

is-bul finds jobs that fit your CV, in Turkey or remote from Turkey, and gets your applications ready. It collects postings from job boards, scores them against your CV, links you to the application forms, and prepares each application with your general CV or with a CV and cover letter tailored to it. It runs on your own computer, inside [Claude Code](https://claude.com/claude-code) or with [another AI platform](#other-ai-platforms), such as OpenAI, Google or a model on your own machine. You choose at every step, and you send every application yourself.

> **Shortcut:** clone the repository, open the folder in Claude Code and ask it to install and set up is-bul.

### How it works

Type `/apply` in Claude Code. It walks you through one round:

1. **Find.** It fetches new postings, drops those that cannot fit (too old, a blocked company, a place you cannot work from, and so on) and scores the rest against your CV from 0 to 100. You get a table of the best matches, each linked to its application page, with how many questions the form asks when that is known.
2. **Pick.** You say which ones to apply to, and which of them deserve a detailed check of their requirements or a tailored CV first.
3. **Prepare.** Most applications go out with your general CV and a sheet of ready answers (both from `/cv`), which takes seconds and no model. It reads every posting's form first, and where a form asks something of its own, an agent writes those answers. For a posting you want tailored, it writes a CV, a cover letter, notes for you and the form answers, as Markdown and PDF; a second agent reads them as the hiring manager would, and its edits are applied once.
4. **Apply.** It opens each form in your own browser. One click on [the is-bul extension](#filling-forms-in-your-own-browser) fills in your details, your CV and the answers. You check each one and send it yourself. A form that needs a work permit, residence or visa you do not have is left out on the way. Say which ones you sent, and it marks them as applied so they do not come back.

It waits for your answer before every step and never sends anything itself.

### Setup

You need:

- [Node.js](https://nodejs.org) 24 or newer. Nothing to install with npm: is-bul has no runtime dependencies.
- [Claude Code](https://claude.com/claude-code), with a Claude subscription or an Anthropic API account. The desktop app is best: its built-in browser reads application forms. To use something else, see [Other AI platforms](#other-ai-platforms).
- `pdftotext`, to read your CV. Git for Windows ships it; on macOS or Linux install poppler (`brew install poppler`, `apt install poppler-utils`).
- For the PDFs: [pandoc](https://pandoc.org/installing.html) (`winget install JohnMacFarlane.Pandoc`, `brew install pandoc`, `apt install pandoc`) and Chrome, Edge or Chromium. Without them you get the Markdown files only (see Troubleshooting below).

Then:

1. Get the code: `git clone https://github.com/AranNomante/is-bul.git`
2. Open the `is-bul` folder in Claude Code.
3. Run `/profile path/to/your-cv.pdf`. It reads your CV and asks what you are looking for: roles, cities, remote work, a salary floor and the like. It writes `profile/profile.md` (the facts from your CV), `tercihler.md` (your preferences) and `config.json` (settings, including your contact details for the PDFs).
4. In the app's model menu, pick **Sonnet 5.5** at **medium** effort. Each step's agent brings its own model, so a stronger session model only costs more.
5. Run `/cv`. It writes your general CV and the ready answers most applications go out with; fill in the lines marked `OWNER DECIDES` once.
6. Run `/apply`, in a new session for each round: every message re-reads the whole conversation.

### Lanes

is-bul sorts jobs into three lanes:

| Lane | What it looks for |
|---|---|
| `core` | Your target roles at your level, on your main skills. |
| `diploma` | Other work your degrees qualify you for, career changes included. |
| `easy` | Remote work that truly needs no experience, such as support, language or data work. |

`/apply core` runs one lane; `/apply` runs all three. A run with a lane never touches the others: their postings keep waiting, and `fetch` counts them per lane. `/profile` picks the job-title words of each lane from your CV and answers; you can change them in `config.json`, and at the next `fetch` postings not scored yet move to their new lane. A lane with an empty list is turned off, and its unscored postings are deleted.

### Commands

In Claude Code:

| Command | What it does |
|---|---|
| `/apply [lane] [max]` | A whole round, as above. `max` caps how many new postings it scores (default 100). |
| `/scan [lane] [max] [websearch\|rescore]` | Only the first step: fetch, score and show the best matches. With `websearch` it also searches the web for postings on company career pages and job-application sites that have no adapter. With `rescore` it scores stored postings again after your profile or preferences changed. |
| `/check <posting>` | Requirement check of one posting. |
| `/tailor <posting>` | CV, cover letter, notes and form answers for one posting. |
| `/cv [answers] [focus] [tr]` | One general CV, tied to no posting, for LinkedIn and quick applications: `cv.md`, its PDF, `answers.md` (ready answers to the questions forms keep asking) and `notes.md` in `out/general/` (`out/general-backend/` for `/cv backend`; add `tr` for Turkish, in a folder ending in `-tr`), after one review as a recruiter for that kind of role would read it. No cover letter. `/cv answers` writes only the answers, for a general CV you already have. Run again, it can revise the CV you have, keeping your edits and a dated copy, with what your best-fit postings ask for in view. For a posting that matters, `/tailor` writes a better one. |
| `/fill <id>` | Opens a prepared posting's form in your own browser, where one click on [the is-bul extension](#filling-forms-in-your-own-browser) fills it and attaches the CV. You check it and submit. |
| `/outcome <id>` | Records news about an application: a reply, rejection, interview, offer or a follow-up you sent, with a date and a note. `/outcome silent` lists applications with no news 14 days after applying and writes a follow-up draft into each one's `out/` folder, for you to edit and send. |
| `/inbox` | Searches your Gmail (through the Gmail connector) for employers' answers to the applications you sent, one narrow search per application, and suggests replies, rejections, interviews and offers to record; records only what you approve and never sends, labels or deletes mail. |
| `/reply <id>` | Drafts your answer to an employer's mail about one application, into `out/<id>/reply.md`. It first checks the mail for text hidden from you, lines aimed at an AI, misleading links and scam signs (fees, ID or bank details, chat-only interviews, unpaid real work), and stops to show you any. Then it asks you for the facts only you know. You send the reply yourself. |
| `/interview <id>` | Interview prep for a posting you applied to: what the company does (from its own site), likely questions with the real examples to answer them, honest answers for your gaps, questions to ask and what not to claim, in `out/<id>/interview.md`. Then, if you want, a mock interview in chat: one question at a time with short feedback. `/interview <id> mock` goes straight to the mock. |
| `/outreach <id>` | Finds who is probably hiring for a posting (hiring manager, technical founder or team lead) on public pages, and drafts a short personal message to them in `out/<id>/outreach.md`. You check it and send it yourself; the dashboard then shows whether such messages bring more answers. |
| `/upskill [min score]` | Ranks the requirements your saved evaluations mark as missing by how many good-fit postings ask for them, and suggests what to learn first. Offers to rescore stored postings when your profile has changed since. |
| `/profile [cv.pdf]` | First setup, or an update when your CV or preferences change. |

A `<posting>` is the id from the last column of is-bul's tables (such as `greenhouse:acme:1234`), a link, or the posting's text pasted in.

### Other AI platforms

is-bul is built for Claude Code and measured there. There are two ways to use it with something else.

**In another agent app.** Open the `is-bul` folder in it. It reads `AGENTS.md` and finds the commands in `.agents/skills/`:

| App | How to start a command |
|---|---|
| OpenAI Codex (CLI, IDE extension or the ChatGPT desktop app) | `$apply`. It asks before a command that needs the network, such as `fetch`: allow it. |
| Google Antigravity | `/apply` |
| Gemini CLI, Copilot, Cursor and others | Ask in chat: "run the apply command". |

Whether agents run side by side, forms are read for you and mail is searched depends on the app. The form-filling extension works with every app.

**Through an API, with no agent app.** Two commands of the CLI call a model themselves: `triage` scores the waiting postings, and `agent` runs one of the agents in `.claude/agents/`, such as `job-checker` or `cv-tailor`.

```sh
node src/cli.ts fetch
node src/cli.ts triage --ai openai
node src/cli.ts list --days 1 --min 60 --table
```

| `--ai` | The API key goes in this environment variable |
|---|---|
| `openai` | `OPENAI_API_KEY` |
| `google` | `GEMINI_API_KEY` |
| `anthropic` | `ANTHROPIC_API_KEY` |
| `openrouter` | `OPENROUTER_API_KEY` |
| `ollama` (a model on your own computer) | None. Name the model with `--model`, and set Ollama's context length to 32k tokens or more: its default is too short on most graphics cards. |

To make one the default, pick other models or use any other OpenAI-compatible server, add `ai` to `config.json`. `models` names the stand-in for each Claude model the agents ask for; only a server is-bul does not know needs `baseUrl` and `keyEnv` (the name of the variable, never the key itself):

```json
"ai": {
  "provider": "my-server",
  "baseUrl": "https://ai.example.com/v1",
  "keyEnv": "MY_SERVER_KEY",
  "models": { "haiku": "small-model", "sonnet": "middle-model", "opus": "large-model" }
}
```

- **Is it good enough?** `node src/cli.ts triage --compare --ai <platform>` scores the postings you already had checked in detail, saves nothing, and shows how often the model agrees with the check. `docs/models.md` lists the default models and their prices.
- **Overnight.** `fetch` and `triage` need no chat, so a scheduled task can run both every night and the scored list is ready in the morning.
- **Your data.** The platform you name gets your profile, your preferences and the postings, and your CV's text when it tailors one. Google uses what it gets on its free tier to improve its products, and does not on the paid tier. A model that Ollama runs on your own computer sends nothing out; Ollama's cloud models (`cloud` in the name) do.

### What you get

For each posting you apply to, a folder `out/<id>/` (every `:` in the id becomes `_`) with the files it needs:

| File | What it is |
|---|---|
| `sheet.md` | The link, the files to upload and the answers ready to copy, for a form that could not be filled. Answers that rest on an assumption are marked `assumed`. |
| `<Name>-CV.pdf` (from `cv.md`) | Your CV, reordered and reworded for this posting. No made-up claims: only facts from your CV and what you told `/profile`. At most two pages. |
| `<Name>-Cover-Letter.pdf` (from `cover-letter.md`) | 250 to 400 words. Left out when the form has no place for one. |
| `notes.md` | For you only: which requirements you meet, how the gaps were handled, and what to check before sending. |
| `form.md` | Suggested answers to the application form, when there is one. Every question gets an answer; one that rests on an assumption is marked `assumed`, so look at those first. |
| `email.txt` | When the posting itself gives applicants an address: a short email to it, to send from your own mail once you have submitted the form, if there is one. For kariyer.net postings: an email to an address printed on the company's own website (careers or HR first). Without an address you apply on kariyer.net. |
| `interview.md` | Written by `/interview`, for you only: your prep pack for this posting's interview. |
| `outreach.md` | Written by `/outreach`: who to write to and how sure that is, the message, a short version for LinkedIn, and what to check first. |
| `followup.md` | Written by `/outcome silent` when an application has had no news for 14 days: a follow-up email for you to edit and send. |
| `reply.md` | Written by `/reply`: your draft answer to an employer's mail, then notes for you (what the mail check found, what to fill in, where each fact comes from). |

Changed the Markdown? Run `node src/cli.ts pdf <id>` to rebuild the PDFs.

For an overview, `node src/cli.ts report` writes `out/dashboard.html`: one page that opens offline, with your postings by status, source and lane, a score histogram, evaluations per week, and what came of your applications by posting age, source, CV and score. Below 10 answers it says that the rows cannot be compared yet.

### Filling forms in your own browser

A small extension for Chrome, Edge or another Chromium browser such as Opera fills a prepared posting's form at one click. It never submits: you check the form and send it yourself.

1. Run `node src/cli.ts filler`. It writes the extension to `out/filler/`.
2. Once, in the browser your links open in: open `chrome://extensions` (`edge://extensions`, `opera://extensions`), turn on Developer mode, press "Load unpacked", choose `out/filler`, and pin "is-bul form filler" to the toolbar.
3. For each round: `node src/cli.ts filler <id> <id>` opens those forms in your default browser. Click the extension's button on each one, and again after a "Next" page.

It fills only empty fields. The number on its button is how many required fields are left to you, each with an orange outline; `ok` means none, `?` that the page belongs to no prepared posting, `0` that it found no field to fill. Consents, demographic questions, dates of birth, ID numbers, passwords and captchas are always yours. It can read a page only when you click its button there.

### Scores, verdicts and statuses

- **Score**, 0 to 100: how good a use of your time an application is. One missing critical requirement caps it at 60, two or more at 40.
- **Verdict**: `apply` (70 or more, and you can work there), `maybe` (45 to 69, or unclear) or `skip`.
- **Status**: `new`, `evaluated`, `saved`, `applied`, `interview`, `offer`, `rejected`, `skipped` or `closed`. `/apply` sets `applied`, `saved` and `skipped` from your answers; `closed` comes from `node src/cli.ts alive <id>`, which `/check`, `/tailor` and `/apply` run first, when the source says the posting is gone; record later news with `/outcome <id>`, which changes the status only after asking, or set it directly with `node src/cli.ts status <id> interview` (or `offer`, `rejected`).

### What it costs

Fetching, filtering and tracking use no model. Each other step runs on the model it needs. At Claude API prices (December 2026):

| Step | Model | About |
|---|---|---|
| Score 10 new postings | Haiku 5.5 | $0.01–0.02 |
| Check one posting | Sonnet 5.5 | $0.12–0.18 |
| Prepare an application with the general CV | none | $0 |
| Write the answers one form asks | Opus 5.5 | $0.16 |
| Tailor one application | Opus 5.5 | $0.40–0.50 |
| Review it once, then apply the edits | Sonnet 5.5 | $0.35 |

The session that runs the round costs more than all of these. On 2026-12-17 a round that sent 8 applications with the general CV cost about $3.50, $2.27 of it the session; three tailored applications had cost $14.90. On a Claude subscription this counts toward your usage limits instead.

### Settings

- `tercihler.md` (Turkish for "preferences"): what you want, in plain words. The agents read it. Edit it, or run `/profile` again.
- `profile/profile.md`: the facts every check and CV relies on. Run `/profile new-cv.pdf` when your CV changes.
- `config.json`: what the code reads: your contact details for the PDFs, the lane words, search keywords, the searches to run on kariyer.net, freehire and LinkedIn (`kariyerSearches`, `freehireSearches`, `linkedinSearches`; leave the last empty to skip LinkedIn), the companies to watch on Greenhouse, Lever and Ashby, the companies and countries to block, `onsiteCities` (the Turkish cities where you take on-site or hybrid work, such as `["izmir"]`; `[]` for remote only; leave it out to keep on-site postings in every city), `skipForeignPermits` (drop postings that demand a work permit, residence or citizenship outside Turkey or are open only in other countries; off by default, for anyone who holds one or would move with a sponsored visa), `skipAiInterviews` (on by default), and `application.skipVideoForms` (skip postings that ask for a video, even as an option). `/profile` sets them from your answers. `config.example.json` shows its shape.

### What is filtered out first

Before any model sees a posting, is-bul drops:

- postings first published (or, without a date, last seen) more than 60 days ago (mostly evergreen or ghost listings), except on the own boards of the companies you watch, which list only open roles;
- companies on `blockedCompanies`: AI-interview talent pools, AI-training gig platforms and slow talent marketplaces, each with its reason (`/profile` shows the starter list so you can keep, drop or add companies);
- places on `blockedCountries`, which `/profile` proposes from the regions whose pay sits well below your level;
- postings that screen applicants with an AI interview, unless `skipAiInterviews` is `false`;
- with `skipForeignPermits` on, postings that demand a work permit, residence or citizenship outside Turkey, or say they are open only in other countries ("available from: Europe, EMEA, Poland");
- postings whose location rules out working from Turkey;
- with `onsiteCities` set, on-site or hybrid postings in another Turkish city (on-site work abroad is left to the scoring, since it depends on visa terms);
- titles outside your lanes, and easy-lane jobs for a language you do not speak.

Text a reader of the page does not see (HTML comments, hidden elements, scripts and styles) is left out of every posting before it is stored: it costs tokens and is where a line aimed at an AI would hide.

Stored postings you have not acted on are deleted when they start to match these rules.

### Troubleshooting

- **A source says "skipped".** It was fetched recently, or a fetch of it was stopped: every source has a minimum interval. `node src/cli.ts fetch --force` ignores it for one run; use it sparingly. It sends the same searches again, so soon after a fetch it finds little or nothing new.
- **kariyer.net answers 403 or shows a captcha.** That is its bot check. Wait a few hours and try again; never solve or get around it.
- **A page shows a bot check in the built-in browser** (Himalayas pages often do). Open the link yourself. is-bul does not get around it, so it writes the CV without seeing the form; paste the form's questions if you want answers.
- **No PDF.** Install pandoc and Chrome, Edge or Chromium. Or paste the Markdown into Google Docs (Edit > Paste from Markdown) and download it as PDF.
- **"the CV runs to 3 pages".** Shorten `cv.md`, then run `node src/cli.ts pdf <id>` again.
- **"Left out, not in config.json contact".** Add the detail to `contact` in `config.json` (an empty string for one you do not have) and run `pdf` again.
- **LinkedIn finds few postings or stops.** LinkedIn answers HTTP 429 often. is-bul retries a few times with growing waits, then stops for that run; postings it could not read come back in a later run. A run reads at most 60 postings in full. LinkedIn's robots.txt and User Agreement do not allow crawlers: keep it to personal use, or leave `linkedinSearches` empty.

### Sources

Greenhouse, Lever and Ashby job boards (the companies in your `config.json` watchlist), [Remotive](https://remotive.com), [Remote OK](https://remoteok.com), [Himalayas](https://himalayas.app), the Hacker News "Who is hiring" thread through Algolia, [freehire](https://freehire.me) (an open-source aggregator of many job-application sites and job boards; postings open to Turkey, and remote ones in Europe or worldwide from employers' own boards, with the link to the employer's page), [kariyer.net](https://www.kariyer.net), and LinkedIn's public job search (no login). With `/scan websearch`, a web search also finds single postings on company career pages and job-application sites (Greenhouse, Lever, Ashby, Workable and others); web search results on LinkedIn, Indeed and Glassdoor are not stored.

Job data belongs to these sources. Each source has a minimum fetch interval in `src/sources/index.ts`; keep it. Remotive, Remote OK and Himalayas ask for credit and a link back, and Himalayas jobs must be applied to through their own link. kariyer.net allows copying for personal, non-commercial use only and runs a bot check; the adapter stays on paths its robots.txt allows and stops when the site refuses. freehire's free API is for personal, non-commercial use. LinkedIn's terms ban automated access; is-bul reads up to about 180 pages a run, for your own search only. A rate-limit answer (HTTP 429) or a server error is retried up to 4 times with growing waits; a refusal (403) never is, and is-bul never gets around a bot check. `docs/sources.md` has the details.

This tool is meant for personal, low-volume use. Do not republish fetched postings or run it as a service without checking each source's terms yourself.

### Privacy

Your CV, profile, preferences, database and generated files stay on your machine: `profile/`, `data/`, `out/`, `config.json` and `tercihler.md` are gitignored. The postings and your profile go only to the AI you run is-bul with: Claude through Claude Code, or [the platform you picked](#other-ai-platforms). With `/inbox` and `/reply`, the mail threads their narrow searches return go to it too, through the Gmail connector; nothing from them is kept except the events you approve and the reply drafts in `out/`. The contact details in `config.json` go into the PDFs, the follow-up drafts and the form filler's folder, which only your browser reads, and to the AI only when it writes one you gave it into `config.json`; never to a subagent, `triage` or `agent`.

### For developers

```sh
npm install          # dev tools only: typescript and @types/node
npm test
npm run typecheck
```

Node runs the TypeScript directly; there is no build step. `node src/cli.ts` with no arguments lists the CLI commands. `CLAUDE.md` holds the rules Claude works by, and `AGENTS.md` says how other agent apps follow them; `docs/architecture.md` covers the commands and layout, `docs/sources.md` each source's rules, `docs/models.md` the model choices, and `docs/evaluation.md` the scoring rubric.

### License

Copyright (C) 2026 Altuğ Ceylan

is-bul is free software: you can redistribute it and/or modify it under the terms of the [GNU Affero General Public License, version 3](LICENSE), as published by the Free Software Foundation. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the license for details.

## Türkçe

is-bul, CV'ne uyan işleri Türkiye'de ya da Türkiye'den uzaktan bulur ve başvurularını hazırlar. İş panolarından ilanları toplar, CV'ne göre puanlar, başvuru formlarının linkini verir ve her başvuruyu genel CV'nle ya da o ilana özel bir CV ve ön yazıyla hazırlar. Kendi bilgisayarında, [Claude Code](https://claude.com/claude-code) içinde ya da OpenAI, Google veya kendi makinendeki bir model gibi [başka bir yapay zekâ platformuyla](#diğer-yapay-zekâ-platformları) çalışır. Her adımda seçimi sen yaparsın, her başvuruyu sen gönderirsin.

> **Kısa yol:** depoyu klonla, klasörü Claude Code'da aç ve is-bul'u kurup ayarlamasını iste.

### Nasıl çalışır

Claude Code'da `/apply` yaz. Seni bir turdan geçirir:

1. **Bul.** Yeni ilanları çeker, uymayacak olanları eler (çok eski, engellenmiş bir şirket, çalışamayacağın bir yer gibi) ve kalanları CV'ne göre 0 ile 100 arasında puanlar. En iyi eşleşmeleri bir tabloda görürsün; her biri başvuru sayfasına bağlıdır ve biliniyorsa formun kaç soru sorduğu yazar.
2. **Seç.** Hangilerine başvuracağını, hangileri için önce şartların ayrıntılı kontrolünü ya da özel bir CV istediğini söylersin.
3. **Hazırla.** Başvuruların çoğu genel CV'n ve hazır cevaplar sayfasıyla gider (ikisi de `/cv`'den); bu saniyeler sürer ve model kullanmaz. Önce her ilanın formunu okur; form kendine özgü bir şey soruyorsa o cevapları bir agent yazar. Özel CV istediğin ilan için bir CV, bir ön yazı, sana notlar ve form cevapları yazar (Markdown ve PDF); ikinci bir agent bunları işe alım yöneticisi gözüyle okur, önerdiği düzeltmeler bir kez uygulanır.
4. **Başvur.** Her formu kendi tarayıcında açar. [is-bul eklentisine](#formları-kendi-tarayıcında-doldurmak) bir tık bilgilerini, CV'ni ve cevapları doldurur. Kontrol edip başvuruyu kendin gönderirsin. Sende olmayan bir çalışma izni, oturum ya da vize isteyen formlar bu arada elenir. Hangilerini gönderdiğini söyle; onları "başvuruldu" diye işaretler, bir daha karşına çıkmazlar.

Her adımdan önce cevabını bekler, hiçbir şeyi kendisi göndermez.

### Kurulum

Gerekenler:

- [Node.js](https://nodejs.org) 24 ya da üstü. npm ile bir şey kurman gerekmez: is-bul'un çalışma zamanı bağımlılığı yok.
- [Claude Code](https://claude.com/claude-code), bir Claude aboneliği ya da Anthropic API hesabıyla. En iyisi masaüstü uygulaması: yerleşik tarayıcısı başvuru formlarını okur. Başka bir şey kullanmak için [Diğer yapay zekâ platformları](#diğer-yapay-zekâ-platformları) bölümüne bak.
- CV'ni okumak için `pdftotext`. Git for Windows ile gelir; macOS ya da Linux'ta poppler kur (`brew install poppler`, `apt install poppler-utils`).
- PDF'ler için: [pandoc](https://pandoc.org/installing.html) (`winget install JohnMacFarlane.Pandoc`, `brew install pandoc`, `apt install pandoc`) ve Chrome, Edge ya da Chromium. Bunlar yoksa yalnızca Markdown dosyalarını alırsın (aşağıdaki Sorun giderme'ye bak).

Sonra:

1. Kodu al: `git clone https://github.com/AranNomante/is-bul.git`
2. `is-bul` klasörünü Claude Code'da aç.
3. `/profile cv/yolu.pdf` çalıştır. CV'ni okur, ne aradığını sorar: roller, şehirler, uzaktan çalışma, maaş alt sınırı gibi. `profile/profile.md` (CV'ndeki bilgiler), `tercihler.md` (tercihlerin) ve `config.json` (ayarlar, PDF'lere girecek iletişim bilgilerin dahil) dosyalarını yazar.
4. Uygulamanın model menüsünden **Sonnet 5.5**'i **medium** effort ile seç. Her adımın agent'ı kendi modeliyle çalışır; oturumda daha güçlü bir model yalnızca daha pahalıya gelir.
5. `/cv` çalıştır. Genel CV'ni ve çoğu başvuruyla giden hazır cevapları yazar; `OWNER DECIDES` yazan satırları bir kez doldur.
6. `/apply` çalıştır; her turu yeni bir oturumda başlat, çünkü her mesaj bütün konuşmayı yeniden okur.

### Hatlar

is-bul işleri üç hatta ayırır:

| Hat | Neye bakar |
|---|---|
| `core` | Hedef rollerin, senin seviyende ve ana becerilerinle. |
| `diploma` | Diplomalarının açtığı diğer işler, kariyer değişikliği dahil. |
| `easy` | Gerçekten deneyim istemeyen uzaktan işler: destek, dil ya da veri işleri gibi. |

`/apply core` tek bir hattı çalıştırır; `/apply` üçünü birden. Hat verilen bir tur diğerlerine dokunmaz: onların ilanları beklemeye devam eder, `fetch` de bekleyenleri hat hat sayar. Her hattın iş unvanı kelimelerini `/profile`, CV'nden ve cevaplarından seçer; `config.json` içinden değiştirebilirsin, henüz puanlanmamış ilanlar bir sonraki `fetch`'te yeni hattına geçer. Listesi boş olan hat kapalıdır ve puanlanmamış ilanları silinir.

### Komutlar

Claude Code içinde:

| Komut | Ne yapar |
|---|---|
| `/apply [hat] [en fazla]` | Yukarıdaki gibi tam bir tur. `en fazla`, puanlanacak yeni ilan sayısının üst sınırı (varsayılan 100). |
| `/scan [hat] [en fazla] [websearch\|rescore]` | Yalnızca ilk adım: çeker, puanlar, en iyi eşleşmeleri gösterir. `websearch` ile, adaptörü olmayan şirket kariyer sayfalarında ve başvuru sitelerinde de web araması yapar. `rescore` ile, profilin veya tercihlerin değiştikten sonra kayıtlı ilanları yeniden puanlar. |
| `/check <ilan>` | Tek bir ilanın şart kontrolü. |
| `/tailor <ilan>` | Tek bir ilan için CV, ön yazı, notlar ve form cevapları. |
| `/cv [answers] [odak] [tr]` | Hiçbir ilana bağlı olmayan, LinkedIn ve hızlı başvurular için tek bir genel CV: `out/general/` içinde `cv.md`, PDF'i, `answers.md` (formların sürekli sorduğu sorulara hazır cevaplar) ve `notes.md` (`/cv backend` için `out/general-backend/`; Türkçe için `tr` ekle, klasör `-tr` ile biter); o tür bir rol için işe alımcının gözüyle bir kez gözden geçirilir. Ön yazı yok. `/cv answers`, elindeki genel CV için yalnızca cevapları yazar. Tekrar çalıştırınca elindeki CV'yi de iyileştirebilir: düzeltmelerini ve tarihli bir kopyayı korur, en uygun ilanların ne istediğine bakar. Önemli bir ilan için `/tailor` daha iyisini yazar. |
| `/fill <id>` | Hazırlanmış bir ilanın formunu kendi tarayıcında açar; [is-bul eklentisine](#formları-kendi-tarayıcında-doldurmak) bir tık formu doldurur ve CV'yi ekler. Kontrol etmek ve göndermek sana kalır. |
| `/outcome <id>` | Bir başvurudan gelen haberi tarih ve notla kaydeder: cevap, ret, mülakat, teklif ya da gönderdiğin bir hatırlatma. `/outcome silent`, başvurudan 14 gün sonra hâlâ haber gelmeyenleri listeler ve her birinin `out/` klasörüne, düzenleyip kendin göndermen için bir hatırlatma taslağı yazar. |
| `/inbox` | Gönderdiğin başvurulara işverenlerden gelen cevapları Gmail'inde (Gmail bağlayıcısıyla) arar, her başvuru için tek bir dar aramayla; kaydedilecek cevap, ret, mülakat ve teklifleri önerir, yalnızca onayladıklarını kaydeder, hiçbir postayı göndermez, etiketlemez ya da silmez. |
| `/reply <id>` | Bir başvuru hakkında işverenden gelen e-postaya cevabını `out/<id>/reply.md` dosyasına taslak olarak yazar. Önce e-postada senden gizlenmiş metin, bir yapay zekâya yönelik satırlar, yanıltıcı linkler ve dolandırıcılık işaretleri (ücret, kimlik ya da banka bilgisi, yalnızca sohbetle mülakat, ücretsiz gerçek iş) arar; bulursa durup sana gösterir. Sonra yalnızca senin bildiğin bilgileri sorar. Cevabı kendin gönderirsin. |
| `/interview <id>` | Başvurduğun bir ilan için mülakat hazırlığı: şirketin ne yaptığı (kendi sitesinden), olası sorular ve onları cevaplayacağın gerçek örnekler, eksiklerin için dürüst cevaplar, soracağın sorular ve iddia etmemen gerekenler, `out/<id>/interview.md` içinde. İstersen ardından sohbette bir deneme mülakatı: her seferinde bir soru ve kısa geri bildirim. `/interview <id> mock` doğrudan denemeye geçer. |
| `/outreach <id>` | Bir ilan için işe alımı büyük olasılıkla yapan kişiyi (işe alım yöneticisi, teknik kurucu ya da ekip lideri) herkese açık sayfalardan bulur ve ona `out/<id>/outreach.md` içinde kısa, kişisel bir mesaj taslağı yazar. Kontrol edip kendin gönderirsin; pano da bu mesajların daha çok cevap getirip getirmediğini gösterir. |
| `/upskill [en düşük puan]` | Kayıtlı değerlendirmelerin eksik dediği şartları, iyi eşleşen ilanlardan kaçının istediğine göre sıralar ve önce neyi öğrenmen gerektiğini önerir. Profilin o zamandan beri değiştiyse kayıtlı ilanları yeniden puanlamayı teklif eder. |
| `/profile [cv.pdf]` | İlk kurulum; CV'n ya da tercihlerin değişince güncelleme. |

`<ilan>`, is-bul tablolarının son sütunundaki id (örneğin `greenhouse:acme:1234`), bir link ya da yapıştırılmış ilan metni olabilir.

### Diğer yapay zekâ platformları

is-bul Claude Code için yapıldı, ölçümleri de orada. Başka bir şeyle kullanmanın iki yolu var.

**Başka bir agent uygulamasında.** `is-bul` klasörünü o uygulamada aç. `AGENTS.md` dosyasını okur, komutları `.agents/skills/` içinde bulur:

| Uygulama | Komut nasıl başlatılır |
|---|---|
| OpenAI Codex (CLI, IDE eklentisi ya da ChatGPT masaüstü uygulaması) | `$apply`. `fetch` gibi internet isteyen bir komuttan önce izin sorar: izin ver. |
| Google Antigravity | `/apply` |
| Gemini CLI, Copilot, Cursor ve diğerleri | Sohbette iste: "apply komutunu çalıştır". |

Agent'ların yan yana çalışması, formların senin yerine okunması ve postanın aranması uygulamaya bağlıdır. Formları dolduran eklenti her uygulamayla çalışır.

**API ile, agent uygulaması olmadan.** CLI'ın iki komutu modeli kendisi çağırır: `triage` bekleyen ilanları puanlar, `agent` ise `.claude/agents/` içindeki agent'lardan birini çalıştırır, örneğin `job-checker` ya da `cv-tailor`.

```sh
node src/cli.ts fetch
node src/cli.ts triage --ai openai
node src/cli.ts list --days 1 --min 60 --table
```

| `--ai` | API anahtarının duracağı ortam değişkeni |
|---|---|
| `openai` | `OPENAI_API_KEY` |
| `google` | `GEMINI_API_KEY` |
| `anthropic` | `ANTHROPIC_API_KEY` |
| `openrouter` | `OPENROUTER_API_KEY` |
| `ollama` (kendi bilgisayarındaki bir model) | Yok. Modeli `--model` ile söyle ve Ollama'nın bağlam uzunluğunu 32k token ya da üstüne ayarla: varsayılanı çoğu ekran kartında çok kısa. |

Birini varsayılan yapmak, başka modeller seçmek ya da OpenAI uyumlu başka bir sunucu kullanmak için `config.json`'a `ai` ekle. `models`, agent'ların istediği her Claude modelinin yerine geçecek modeli söyler; `baseUrl` ve `keyEnv` (anahtarın kendisi değil, değişkenin adı) yalnızca is-bul'un tanımadığı bir sunucu için gerekir:

```json
"ai": {
  "provider": "benim-sunucum",
  "baseUrl": "https://ai.example.com/v1",
  "keyEnv": "SUNUCU_ANAHTARI",
  "models": { "haiku": "kucuk-model", "sonnet": "orta-model", "opus": "buyuk-model" }
}
```

- **Yeterince iyi mi?** `node src/cli.ts triage --compare --ai <platform>`, daha önce ayrıntılı kontrol ettirdiğin ilanları puanlar, hiçbir şey kaydetmez ve modelin kontrolle ne sıklıkta aynı kararı verdiğini gösterir. Varsayılan modeller ve fiyatları `docs/models.md` içinde.
- **Geceleri.** `fetch` ve `triage` sohbet istemez; zamanlanmış bir görev her gece ikisini çalıştırabilir, puanlanmış liste sabaha hazır olur.
- **Verilerin.** Seçtiğin platform profilini, tercihlerini ve ilanları alır, bir CV uyarlarken CV'nin metnini de. Google, ücretsiz katmanda aldıklarını ürünlerini geliştirmek için kullanır, ücretli katmanda kullanmaz. Ollama'nın kendi bilgisayarında çalıştırdığı bir model dışarıya hiçbir şey göndermez; Ollama'nın bulut modelleri (adında `cloud` geçenler) gönderir.

### Ne elde edersin

Başvurduğun her ilan için, gereken dosyalarla bir `out/<id>/` klasörü (id'deki her `:` `_` olur):

| Dosya | Nedir |
|---|---|
| `sheet.md` | Doldurulamayan bir form için: link, yüklenecek dosyalar ve kopyalanmaya hazır cevaplar. Varsayıma dayanan cevaplar `assumed` diye işaretlidir. |
| `<Ad-Soyad>-CV.pdf` (`cv.md`'den) | Bu ilana göre yeniden sıralanmış ve yazılmış CV'n. Uydurma yok: yalnızca CV'ndeki bilgiler ve `/profile`'a söylediklerin. En fazla iki sayfa. |
| `<Ad-Soyad>-Cover-Letter.pdf` (`cover-letter.md`'den) | 250 ile 400 kelime arası. Formda ön yazı yeri yoksa yazılmaz. |
| `notes.md` | Yalnızca senin için: karşıladığın şartlar, eksiklerin nasıl ele alındığı ve göndermeden önce bakılacaklar. |
| `form.md` | Varsa başvuru formu için önerilen cevaplar. Her soruya bir cevap yazılır; varsayıma dayananlar `assumed` diye işaretlidir, önce onlara bak. |
| `email.txt` | İlan adaylara kendisi bir adres veriyorsa: o adrese, varsa formu gönderdikten sonra kendi e-postandan göndereceğin kısa bir e-posta. kariyer.net ilanları için: şirketin kendi sitesinde yazan bir adrese (önce kariyer ya da İK adresi) bir e-posta. Adres bulunamazsa kariyer.net üzerinden başvurursun. |
| `interview.md` | `/interview` yazar, yalnızca senin için: bu ilanın mülakatı için hazırlık dosyan. |
| `outreach.md` | `/outreach` yazar: kime yazılacağı ve bunun ne kadar kesin olduğu, mesaj, LinkedIn için kısa hâli ve önce neyi kontrol edeceğin. |
| `followup.md` | Bir başvurudan 14 gündür haber gelmediğinde `/outcome silent` yazar: düzenleyip kendin göndereceğin bir hatırlatma e-postası. |
| `reply.md` | `/reply` yazar: işverenin e-postasına cevap taslağın, ardından sana notlar (e-posta kontrolünün bulduğu, doldurman gerekenler, her bilginin kaynağı). |

Markdown'ı değiştirdin mi? PDF'leri yeniden üretmek için `node src/cli.ts pdf <id>` çalıştır.

Genel bir bakış için `node src/cli.ts report`, `out/dashboard.html` dosyasını yazar: internetsiz açılan tek bir sayfada ilanların duruma, kaynağa ve hatta göre, puan dağılımı, haftalık değerlendirmeler ve başvurularının ilanın yaşına, kaynağına, CV'ye ve puana göre sonucu. 10 cevaptan azında satırların henüz karşılaştırılamayacağını söyler.

### Formları kendi tarayıcında doldurmak

Chrome, Edge ya da Opera gibi Chromium tabanlı bir tarayıcı için küçük bir eklenti, hazırlanmış bir ilanın formunu tek tıkla doldurur. Hiçbir zaman göndermez: formu kontrol edip kendin gönderirsin.

1. `node src/cli.ts filler` çalıştır. Eklentiyi `out/filler/` klasörüne yazar.
2. Bir kez, linklerinin açıldığı tarayıcıda: `chrome://extensions` (`edge://extensions`, `opera://extensions`) sayfasını aç, Geliştirici modunu aç, "Paketlenmemiş öğe yükle"ye bas, `out/filler` klasörünü seç ve "is-bul form filler" eklentisini araç çubuğuna sabitle.
3. Her turda: `node src/cli.ts filler <id> <id>` bu formları varsayılan tarayıcında açar. Her birinde eklentinin düğmesine tıkla; "Next" ile açılan yeni sayfada bir daha tıkla.

Yalnızca boş alanları doldurur. Düğmesindeki sayı, sana kalan zorunlu alanların sayısıdır; bu alanların çevresi turuncu olur. `ok` hiç kalmadığını, `?` sayfanın hazırlanmış bir ilana ait olmadığını, `0` dolduracak alan bulamadığını gösterir. Onay kutuları, demografik sorular, doğum tarihi, kimlik numarası, şifre ve captcha her zaman sana kalır. Bir sayfayı yalnızca orada düğmesine tıkladığında okuyabilir.

### Puan, karar ve durum

- **Puan**, 0 ile 100 arası: bir başvurunun zamanına ne kadar değdiği. Eksik bir kritik şart puanı en fazla 60'ta, iki ya da daha fazlası 40'ta tutar.
- **Karar**: `apply` (70 ve üstü, ve orada çalışabiliyorsun), `maybe` (45 ile 69 arası ya da belirsiz) ya da `skip`.
- **Durum**: `new`, `evaluated`, `saved`, `applied`, `interview`, `offer`, `rejected`, `skipped` ya da `closed`. `/apply` cevaplarına göre `applied`, `saved` ve `skipped` verir; `closed`, kaynak ilanın kalktığını söylediğinde `/check`, `/tailor` ve `/apply`'ın önce çalıştırdığı `node src/cli.ts alive <id>` komutundan gelir; sonraki gelişmeleri `/outcome <id>` ile kaydedersin (durumu yalnızca sana sorduktan sonra değiştirir), ya da durumu doğrudan `node src/cli.ts status <id> interview` (ya da `offer`, `rejected`) ile verirsin.

### Maliyeti

Çekme, filtreleme ve takip hiç model kullanmaz. Diğer her adım gerektirdiği modelle çalışır. Claude API fiyatlarıyla (Aralık 2026):

| Adım | Model | Yaklaşık |
|---|---|---|
| 10 yeni ilanı puanlamak | Haiku 5.5 | $0,01–0,02 |
| Bir ilanı kontrol etmek | Sonnet 5.5 | $0,12–0,18 |
| Genel CV ile bir başvuru hazırlamak | yok | $0 |
| Bir formun sorduğu cevapları yazmak | Opus 5.5 | $0,16 |
| Bir başvuruyu uyarlamak | Opus 5.5 | $0,40–0,50 |
| Bir kez gözden geçirip düzeltmeleri uygulamak | Sonnet 5.5 | $0,35 |

Turu yürüten oturum bunların hepsinden fazla tutar. 17 Aralık 2026'da genel CV ile 8 başvuru gönderilen bir tur yaklaşık $3,50 tuttu, bunun $2,27'si oturumundu; üç uyarlanmış başvuru ise $14,90 tutmuştu. Claude aboneliğinde bunlar para yerine kullanım limitinden düşer.

### Ayarlar

- `tercihler.md`: ne istediğin, düz cümlelerle. Agent'lar okur. Düzenle ya da `/profile`'ı yeniden çalıştır.
- `profile/profile.md`: her kontrolün ve CV'nin dayandığı bilgiler. CV'n değişince `/profile yeni-cv.pdf` çalıştır.
- `config.json`: kodun okuduğu ayarlar: PDF'ler için iletişim bilgilerin, hat kelimeleri, arama kelimeleri, kariyer.net, freehire ve LinkedIn'de yapılacak aramalar (`kariyerSearches`, `freehireSearches`, `linkedinSearches`; LinkedIn istemiyorsan sonuncuyu boş bırak), Greenhouse, Lever ve Ashby'de izlenen şirketler, engellenen şirketler ve ülkeler, `onsiteCities` (yerinde ya da hibrit çalışmayı kabul ettiğin Türkiye şehirleri, örneğin `["izmir"]`; yalnızca uzaktan için `[]`; her şehirdeki yerinde ilanları tutmak için hiç yazma), Türkiye dışında çalışma izni, oturum ya da vatandaşlık isteyen ya da yalnızca başka ülkelere açık ilanları düşürmek için `skipForeignPermits` (varsayılan kapalı; böyle bir iznin varsa ya da vize desteğiyle taşınırsan kapalı kalsın), `skipAiInterviews` (varsayılan açık), isteğe bağlı bile olsa video isteyen ilanları atlamak için `application.skipVideoForms`. Bunları `/profile` cevaplarına göre ayarlar. Şekli `config.example.json` içinde.

### Önce neler elenir

Hiçbir model ilanı görmeden önce is-bul şunları düşürür:

- ilk yayını (tarihi yoksa son görülüşü) 60 günden eski ilanlar (çoğu evergreen ya da hayalet ilan); takip ettiğin şirketlerin kendi ilan sayfaları hariç, çünkü orada yalnızca açık ilanlar durur;
- `blockedCompanies` listesindeki şirketler: AI mülakatlı aday havuzları, AI eğitim gig platformları ve yavaş aracı pazar yerleri, her biri gerekçesiyle (`/profile` başlangıç listesini gösterir; tutmak, çıkarmak ya da eklemek sana kalır);
- `blockedCountries` listesindeki yerler: `/profile`, maaşları senin seviyenin belirgin altında kalan bölgeleri önerir;
- `skipAiInterviews` `false` değilse, adayı AI mülakatıyla eleyen ilanlar;
- `skipForeignPermits` açıksa, Türkiye dışında çalışma izni, oturum ya da vatandaşlık isteyen ya da yalnızca başka ülkelere açık olduğunu yazan ("available from: Europe, EMEA, Poland") ilanlar;
- konumu Türkiye'den çalışmaya izin vermeyen ilanlar;
- `onsiteCities` ayarlıysa, başka bir Türkiye şehrindeki yerinde ya da hibrit ilanlar (yurt dışında yerinde iş vize şartlarına bağlı olduğu için puanlamaya kalır);
- hatlarının dışındaki unvanlar ve bilmediğin bir dil için açılmış easy hattı işleri.

Sayfayı okuyanın görmediği metin (HTML yorumları, gizli öğeler, script ve style) her ilandan kaydedilmeden önce çıkarılır: token harcatır ve bir AI'a yönelik satırın saklanacağı yer orasıdır.

Henüz dokunmadığın kayıtlı ilanlar bu kurallara takılınca silinir.

### Sorun giderme

- **Bir kaynak "skipped" diyor.** Yakın zamanda çekilmiş: her kaynağın en kısa çekme aralığı var. `node src/cli.ts fetch --force` bir seferliğine bunu yok sayar; idareli kullan. Aynı aramaları yeniden yapar; son çekmeden hemen sonra yeni ilan ya çok az çıkar ya hiç çıkmaz.
- **kariyer.net 403 veriyor ya da captcha gösteriyor.** Bu onun bot kontrolü. Birkaç saat bekleyip yeniden dene; asla çözmeye ya da atlatmaya çalışma.
- **Yerleşik tarayıcıda bir sayfa bot kontrolü gösteriyor** (Himalayas sayfaları sık gösterir). Linki kendin aç. is-bul bunu atlatmaz, bu yüzden CV'yi formu görmeden yazar; cevap istersen formun sorularını yapıştır.
- **PDF yok.** pandoc ile Chrome, Edge ya da Chromium kur. Ya da Markdown'ı Google Docs'a Markdown olarak yapıştırıp PDF olarak indir.
- **"the CV runs to 3 pages".** `cv.md`'yi kısalt, sonra `node src/cli.ts pdf <id>`'yi yeniden çalıştır.
- **"Left out, not in config.json contact".** Eksik bilgiyi `config.json` içindeki `contact`'a ekle (sende olmayan için boş metin) ve `pdf`'i yeniden çalıştır.
- **LinkedIn az ilan buluyor ya da duruyor.** LinkedIn sık sık HTTP 429 verir. is-bul birkaç kez giderek uzayan aralarla yeniden dener, sonra o çalıştırmayı bırakır; okuyamadığı ilanlar sonraki bir çalıştırmada geri gelir. Bir çalıştırma en çok 60 ilanı tam okur. LinkedIn'in robots.txt dosyası ve kullanıcı sözleşmesi tarayıcı botlara izin vermez: kişisel kullanımla sınırlı tut ya da `linkedinSearches`'i boş bırak.

### Kaynaklar

Greenhouse, Lever ve Ashby iş panoları (`config.json` izleme listendeki şirketler), [Remotive](https://remotive.com), [Remote OK](https://remoteok.com), [Himalayas](https://himalayas.app), Algolia üzerinden Hacker News "Who is hiring" başlığı, [freehire](https://freehire.me) (birçok başvuru sitesini ve iş panosunu toplayan açık kaynaklı bir site; Türkiye'ye açık ilanlar ve işverenlerin kendi sayfalarındaki, Avrupa'dan ya da her yerden uzaktan çalışılabilen ilanlar, işverenin sayfasına linkle), [kariyer.net](https://www.kariyer.net) ve LinkedIn'in herkese açık iş araması (girişsiz). `/scan websearch` ile bir web araması, şirket kariyer sayfalarındaki ve başvuru sitelerindeki (Greenhouse, Lever, Ashby, Workable ve diğerleri) tekil ilanları da bulur; LinkedIn, Indeed ve Glassdoor'daki web araması sonuçları kaydedilmez.

İlan verileri bu kaynaklara aittir. Her kaynağın `src/sources/index.ts` içinde en kısa çekme aralığı var; ona uy. Remotive, Remote OK ve Himalayas kaynak gösterilmesini ve geri link verilmesini ister; Himalayas ilanlarına kendi linkleri üzerinden başvurulmalıdır. kariyer.net yalnızca kişisel ve ticari olmayan kullanım için kopyalamaya izin verir ve bot kontrolü çalıştırır; adaptör robots.txt'nin izin verdiği yollarda kalır ve site reddedince durur. freehire'ın ücretsiz API'si kişisel ve ticari olmayan kullanım içindir. LinkedIn'in şartları otomatik erişimi yasaklar; is-bul her çalıştırmada en çok 180 kadar sayfa okur, yalnızca senin kendi araman için. Hız sınırı cevabı (HTTP 429) ya da sunucu hatası giderek uzayan aralarla en çok 4 kez yeniden denenir; ret (403) asla denenmez ve is-bul hiçbir bot kontrolünü atlatmaz. Ayrıntılar `docs/sources.md` içinde.

Bu araç kişisel, düşük hacimli kullanım içindir. Her kaynağın şartlarını kendin kontrol etmeden çekilen ilanları yeniden yayımlama ya da aracı bir hizmet olarak çalıştırma.

### Gizlilik

CV'n, profilin, tercihlerin, veritabanın ve üretilen dosyalar senin bilgisayarında kalır: `profile/`, `data/`, `out/`, `config.json` ve `tercihler.md` git dışında tutulur. İlanlar ve profilin yalnızca is-bul'u birlikte çalıştırdığın yapay zekâya gider: Claude Code aracılığıyla Claude'a ya da [seçtiğin platforma](#diğer-yapay-zekâ-platformları). `/inbox` ve `/reply` ile, dar aramalarının döndürdüğü e-posta yazışmaları da Gmail bağlayıcısı üzerinden ona gider; onayladığın olaylar ve `out/` içindeki cevap taslakları dışında bunlardan hiçbir şey saklanmaz. `config.json` içindeki iletişim bilgileri PDF'lere, hatırlatma taslaklarına ve yalnızca tarayıcının okuduğu form doldurucu klasörüne girer; yapay zekâya yalnızca verdiğin bir bilgiyi `config.json`'a yazarken gider; hiçbir alt agent'a, `triage`'a ya da `agent`'a gitmez.

### Geliştirenler için

```sh
npm install          # yalnızca geliştirme araçları: typescript ve @types/node
npm test
npm run typecheck
```

Node, TypeScript'i doğrudan çalıştırır; derleme adımı yok. `node src/cli.ts` argümansız çalışınca CLI komutlarını listeler. Claude'un uyduğu kurallar `CLAUDE.md`'de, diğer agent uygulamalarının bunlara nasıl uyacağı `AGENTS.md`'de; komutlar ve yapı `docs/architecture.md`'de, her kaynağın kuralları `docs/sources.md`'de, model seçimleri `docs/models.md`'de, puanlama ölçütleri `docs/evaluation.md`'de.

### Lisans

Telif hakkı (C) 2026 Altuğ Ceylan

is-bul özgür yazılımdır: Özgür Yazılım Vakfı'nın yayımladığı [GNU Affero Genel Kamu Lisansı'nın 3. sürümü](LICENSE) koşullarıyla dağıtabilir ve değiştirebilirsin. Yararlı olması umuduyla dağıtılır, ama HİÇBİR GARANTİ VERİLMEZ; SATILABİLİRLİK ya da BELİRLİ BİR AMACA UYGUNLUK garantisi bile yoktur. Ayrıntılar lisans metnindedir.
