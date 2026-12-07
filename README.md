# is-bul

[English](#english) · [Türkçe](#türkçe)

## English

> You can ask Claude to install it for you: open this folder in [Claude Code](https://claude.com/claude-code) and ask it to install and set up is-bul.

A local job-search tool for people looking for work in or from Turkey. It fetches postings from public job sources, filters them cheaply, has Claude Code agents score the rest against your CV, checks a posting's requirements in detail, writes a tailored CV and cover letter, and tracks your applications.

Everything runs on your machine. The LLM work runs through [Claude Code](https://claude.com/claude-code) skills and subagents, so there is no API key and no SDK dependency.

### Requirements

- Node.js 24 or newer (developed on 26; it runs the TypeScript directly, no build step).
- Claude Code, for the `/apply`, `/scan`, `/check`, `/tailor` and `/profile` commands.
- `pdftotext`, to read the CV PDF: Git for Windows ships it; on macOS or Linux install poppler (`brew install poppler`, `apt install poppler-utils`).
- Optional, to turn the tailored CV and cover letter into PDF: [pandoc](https://pandoc.org/installing.html) (`winget install JohnMacFarlane.Pandoc`, `brew install pandoc`, `apt install pandoc`) and a Chromium-based browser (Chrome or Edge) to print its HTML. Without them, paste the Markdown into Google Docs and download it as PDF.
- Optional: the Claude desktop app, whose built-in browser reads Ashby and Lever application forms so `/tailor` can suggest answers. Elsewhere, paste the form's questions when asked, or go on without them.

### Setup

```sh
npm install          # dev tools only: typescript and @types/node
```

Then open the folder in Claude Code and run `/profile path/to/cv.pdf`. It builds `profile/profile.md` from your CV, asks about your search preferences and writes them to `tercihler.md`, and creates `config.json` (its shape is in `config.example.json`). Check `contact` in `config.json`: the PDFs take your email, phone, LinkedIn, GitHub and website from there; what is missing is left out of the PDF, and `/tailor` asks you for it.

Run the commands in a session on Sonnet 5.5 or stronger, at medium effort or higher: the agents pick their own models, but `/apply` continues on the session's model after each stop.

### Usage

In Claude Code:

- `/apply [core|diploma|easy] [max]`: a whole round in one command: scan, then check and tailor the postings you pick. It asks before each step and never sends an application itself.
- `/scan [core|diploma|easy] [max]`: fetch every source, triage new postings, show the best matches.
- `/check <id | url | pasted text>`: detailed requirement check of one posting.
- `/tailor <id | url | pasted text>`: tailored CV, cover letter, gap notes and suggested answers to the application form in `out/<job>/`, as Markdown and PDF, with where to apply. It reads the form (Greenhouse API, or the built-in browser for other sources) and never sends it.
- `/fill <id>`: fills a tailored Greenhouse, Ashby, Lever or Recruitee form (for postings from HN and similar sources, the form their apply link leads to) in the Claude desktop app's built-in browser, after you approve the values. You review it, upload the PDFs and submit; it never submits, and leaves legal statements, salary, work authorization and demographic questions to you.
- `/profile [cv.pdf]`: build or update the profile, preferences and config.

The CLI on its own (`node src/cli.ts` prints help): `fetch`, `pending`, `show`, `save-evals`, `list`, `status <id> <status>`, `stats`, `form <id>` (a Greenhouse posting's application questions), `pdf <id>` (tailored CV and cover letter to PDF, with where to apply).

```sh
npm test
npm run typecheck
```

### What is left out

Before any model sees a posting, `fetch` drops postings first published more than 60 days ago (mostly evergreen or ghost listings), companies on `blockedCompanies` in `config.json` (AI-interview talent pools, AI-training gig platforms and slow talent marketplaces, each with its reason; `/profile` shows the starter list at setup so you can keep, drop or add companies), postings that screen applicants with an AI interview, places not reachable from Turkey, and titles outside your lanes. Stored postings you have not acted on are deleted when they start to match these rules.

### Sources

Greenhouse, Lever and Ashby job boards (the companies in your `config.json` watchlist), [Remotive](https://remotive.com), [Remote OK](https://remoteok.com), [Himalayas](https://himalayas.app), the Hacker News "Who is hiring" thread through Algolia, and [kariyer.net](https://www.kariyer.net).

Job data belongs to these sources. Each source has a minimum fetch interval in `src/sources/index.ts`; keep it. Remotive, Remote OK and Himalayas ask for credit and a link back, and Himalayas jobs must be applied to through their own link. kariyer.net allows copying for personal, non-commercial use only and runs a bot check; the adapter stays on paths its robots.txt allows and stops at the first error. `CLAUDE.md` has the details.

This tool is meant for personal, low-volume use. Do not republish fetched postings or run it as a service without checking each source's terms yourself.

### Privacy

Your CV, profile, preferences, database and generated files stay on your machine: `profile/`, `data/`, `out/`, `config.json` and `tercihler.md` are gitignored. The postings and your profile go only to Claude through Claude Code. The contact details in `config.json` go into the PDFs, and to Claude only when `/fill` types them into a form you approved; never to a subagent.

### License

Copyright (C) 2026 Altuğ Ceylan

is-bul is free software: you can redistribute it and/or modify it under the terms of the [GNU Affero General Public License, version 3](LICENSE), as published by the Free Software Foundation. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the license for details.

## Türkçe

> Kurulumu Claude'a yaptırabilirsin: bu klasörü [Claude Code](https://claude.com/claude-code)'da aç ve is-bul'u kurup ayarlamasını iste.

Türkiye'de ya da Türkiye'den iş arayanlar için yerel bir iş arama aracı. Herkese açık iş kaynaklarından ilanları çeker, ucuz bir ön filtreden geçirir, kalanları Claude Code agent'larına CV'ne göre puanlatır, bir ilanın şartlarını ayrıntılı kontrol eder, ilana özel CV ve ön yazı hazırlar, başvurularını takip eder.

Her şey senin bilgisayarında çalışır. LLM işleri [Claude Code](https://claude.com/claude-code) skill'leri ve subagent'larıyla yapılır; API anahtarı ya da SDK bağımlılığı yoktur.

### Gereksinimler

- Node.js 24 veya üstü (26 ile geliştirildi; TypeScript'i doğrudan çalıştırır, derleme adımı yok).
- `/apply`, `/scan`, `/check`, `/tailor` ve `/profile` komutları için Claude Code.
- CV PDF'ini okumak için `pdftotext`: Git for Windows ile gelir; macOS ya da Linux'ta poppler kur (`brew install poppler`, `apt install poppler-utils`).
- İsteğe bağlı, uyarlanmış CV ve ön yazıyı PDF yapmak için: [pandoc](https://pandoc.org/installing.html) (`winget install JohnMacFarlane.Pandoc`, `brew install pandoc`, `apt install pandoc`) ve HTML'ini yazdırmak için Chromium tabanlı bir tarayıcı (Chrome ya da Edge). Bunlar yoksa Markdown'ı Google Docs'a yapıştırıp PDF olarak indir.
- İsteğe bağlı: Claude masaüstü uygulaması. Yerleşik tarayıcısı Ashby ve Lever başvuru formlarını okur, böylece `/tailor` cevap önerebilir. Başka ortamlarda istendiğinde formun sorularını yapıştır ya da form olmadan devam et.

### Kurulum

```sh
npm install          # yalnızca geliştirme araçları: typescript ve @types/node
```

Sonra klasörü Claude Code'da aç ve `/profile cv/yolu.pdf` çalıştır. CV'nden `profile/profile.md` dosyasını oluşturur, arama tercihlerini sorup `tercihler.md` dosyasına yazar ve `config.json` dosyasını oluşturur (şekli `config.example.json` içinde). `config.json` içindeki `contact` alanına bak: PDF'ler e-posta, telefon, LinkedIn, GitHub ve site bilgisini oradan alır; eksik olan PDF'e girmez ve `/tailor` sana sorar.

Komutları Sonnet 5.5 ya da daha güçlü bir modelle, medium ya da daha yüksek effort'la açılmış bir oturumda çalıştır: agent'lar kendi modellerini seçer ama `/apply` her duraktan sonra oturumun modeliyle devam eder.

### Kullanım

Claude Code içinde:

- `/apply [core|diploma|easy] [en fazla]`: tüm turu tek komutla yürütür: tarar, sonra seçtiğin ilanların şartlarını kontrol eder ve onlara CV hazırlar. Her adımdan önce sorar, başvuruyu asla kendisi göndermez.
- `/scan [core|diploma|easy] [en fazla]`: tüm kaynakları çeker, yeni ilanları ön değerlendirir, en iyi eşleşmeleri gösterir.
- `/check <id | url | yapıştırılmış metin>`: tek bir ilanın şartlarını ayrıntılı kontrol eder.
- `/tailor <id | url | yapıştırılmış metin>`: ilana özel CV, ön yazı, eksik notları ve başvuru formu için önerilen cevapları `out/<ilan>/` klasörüne Markdown ve PDF olarak yazar, nereye başvurulacağını söyler. Formu okur (Greenhouse API'si, diğer kaynaklarda uygulama içi tarayıcı); asla göndermez.
- `/fill <id>`: uyarlanmış bir Greenhouse, Ashby, Lever ya da Recruitee formunu (HN gibi kaynaklardan gelen ilanlarda başvuru linkinin götürdüğü formu), değerleri onayladıktan sonra Claude masaüstü uygulamasının yerleşik tarayıcısında doldurur. Gözden geçirmek, PDF'leri yüklemek ve göndermek sana kalır; asla göndermez, yasal beyanları, maaşı, çalışma iznini ve demografik soruları sana bırakır.
- `/profile [cv.pdf]`: profili, tercihleri ve ayarları oluşturur ya da günceller.

Tek başına CLI (`node src/cli.ts` yardımı gösterir): `fetch`, `pending`, `show`, `save-evals`, `list`, `status <id> <durum>`, `stats`, `form <id>` (Greenhouse ilanının başvuru formu soruları), `pdf <id>` (uyarlanmış CV ve ön yazıyı PDF yapar, nereye başvurulacağını yazar).

```sh
npm test
npm run typecheck
```

### Neler elenir

Hiçbir model ilanı görmeden önce `fetch` şunları düşürür: ilk yayını 60 günden eski ilanlar (çoğu evergreen ya da hayalet ilan), `config.json` içindeki `blockedCompanies` listesindeki şirketler (AI mülakatlı aday havuzları, AI eğitim gig platformları ve yavaş aracı pazar yerleri, her biri gerekçesiyle; `/profile` ilk kurulumda başlangıç listesini gösterir, tutmak, çıkarmak ya da eklemek sana kalır), adayı AI mülakatıyla eleyen ilanlar, Türkiye'den ulaşılamayan yerler ve hatlarının dışındaki başlıklar. Henüz dokunmadığın kayıtlı ilanlar bu kurallara takılınca silinir.

### Kaynaklar

Greenhouse, Lever ve Ashby iş panoları (`config.json` izleme listendeki şirketler), [Remotive](https://remotive.com), [Remote OK](https://remoteok.com), [Himalayas](https://himalayas.app), Algolia üzerinden Hacker News "Who is hiring" başlığı ve [kariyer.net](https://www.kariyer.net).

İlan verileri bu kaynaklara aittir. Her kaynağın `src/sources/index.ts` içinde en kısa çekme aralığı var; ona uy. Remotive, Remote OK ve Himalayas kaynak gösterilmesini ve geri link verilmesini ister; Himalayas ilanlarına kendi linkleri üzerinden başvurulmalıdır. kariyer.net yalnızca kişisel ve ticari olmayan kullanım için kopyalamaya izin verir ve bot kontrolü çalıştırır; adaptör robots.txt'nin izin verdiği yollarda kalır ve ilk hatada durur. Ayrıntılar `CLAUDE.md` içinde.

Bu araç kişisel, düşük hacimli kullanım içindir. Her kaynağın şartlarını kendin kontrol etmeden çekilen ilanları yeniden yayımlama ya da aracı bir hizmet olarak çalıştırma.

### Gizlilik

CV'n, profilin, tercihlerin, veritabanın ve üretilen dosyalar senin bilgisayarında kalır: `profile/`, `data/`, `out/`, `config.json` ve `tercihler.md` git dışında tutulur. İlanlar ve profilin yalnızca Claude Code aracılığıyla Claude'a gider. `config.json` içindeki iletişim bilgileri PDF'lere girer; Claude'a yalnızca `/fill` onayladığın bir forma yazarken gider, hiçbir alt agent'a gitmez.

### Lisans

Telif hakkı (C) 2026 Altuğ Ceylan

is-bul özgür yazılımdır: Özgür Yazılım Vakfı'nın yayımladığı [GNU Affero Genel Kamu Lisansı'nın 3. sürümü](LICENSE) koşullarıyla dağıtabilir ve değiştirebilirsin. Yararlı olması umuduyla dağıtılır, ama HİÇBİR GARANTİ VERİLMEZ; SATILABİLİRLİK ya da BELİRLİ BİR AMACA UYGUNLUK garantisi bile yoktur. Ayrıntılar lisans metnindedir.
