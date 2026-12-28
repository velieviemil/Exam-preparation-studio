# Exam Preparation Studio

Turn any questions into practice tests, right in the browser: PDF, Word (.docx), Excel (.xlsx), CSV, text files or pasted text.
Live: https://exampreparationstudio.online/ (hosted on Cloudflare, domain at Hostinger)

**Bring your own questions.** The site never hosts exams or test banks. A file you open is read inside your browser and never uploaded. Quizzes, drafts and history stay on your device (localStorage + IndexedDB).

## Features

- **Formats, auto-detected** (`formats.js`): A) B) C) options with an `Answer: B` line (also Moodle's Aiken format), an answer key at the end (`Answers: 1-B 2-C`), `*` marked options, • / √ lists, and tables (question, option and answer columns). Answer words work in English, Azerbaijani, Russian, Turkish and Uzbek. Word and Excel files are read with JSZip (loaded only when needed).
- **Original PDF parser** for the Azerbaijani • / √ test-bank format (unchanged, always tried first for PDFs): groups text into lines, detects `•` / `√` (and similar) markers, keeps numbered lines inside the question, and skips and logs blocks with fewer than 2 options.
- **Formulas as pictures**: equations that aren't real text (Word math objects) are cut out of the page as images, with the answer marks hidden.
- **Random exams** from any question range (Fisher–Yates shuffle), with a "show answer" toggle.
- **Review** with wrong answers first, plus a full history of attempts.
- **Three languages**: English (first visit), Azərbaycanca, Русский. The choice is remembered, and `?lang=az` / `?lang=ru` links work too.
- **Mobile-first** layout with a bottom tab bar on phones, keyboard shortcuts on desktop (← →, A–E / 1–5), and light and dark themes.

## Project layout

```
index.html              page shell, SEO / share tags, APP_VERSION (single source)
i18n.js                 all interface text (az / ru / en)
script.js               original • / √ PDF parser (unchanged) + interface
formats.js              other formats: A) B) C), answer keys, Aiken, Word, Excel, CSV, text
assets/css/styles.css   hand-written CSS, no framework
assets/fonts/           Onest + Unbounded (self-hosted, OFL)
ads.js                  AdSense slots (hidden until SHOW_AD_SLOTS = true)
ads.txt                 AdSense publisher declaration
_pages/                 source of the content pages (guides, privacy, terms, contact)
beledci/, elaqe/, ...   generated pages: don't edit, run tools/build-pages.mjs
icon/                   app icons
og-image.png            share preview for Telegram / WhatsApp / Facebook
manifest.webmanifest    "Add to home screen"
robots.txt, sitemap.xml
tools/site.mjs          bump the version (also rebuilds pages)
tools/build-pages.mjs   builds _pages/ into folders + sitemap.xml
```

No build step. Open `index.html` through any static server (e.g. `python3 -m http.server`).

## Website address and hosting (plain version)

- **Address:** https://exampreparationstudio.online. The domain is bought at **Hostinger**. Nothing to change here.
- **Hosting:** the site is moving from GitHub Pages to **Cloudflare** (free). Cloudflare watches this repository: when something is merged into `main`, the live site updates by itself within a minute. Nobody needs to upload anything by hand.
- **Cloudflare files in this repo:** `wrangler.jsonc` (says "serve this folder as a website"), `.assetsignore` (files that are *not* published, like this README), `_headers` (caching rules that make repeat visits faster). You normally never touch them.

## Releasing a new version

When you change the site, run this once before merging. It raises the version number, so people who have the site open see an "update available" banner and get the new files:

```bash
node tools/site.mjs version 1.3
```

## Content pages

Guides, privacy policy, terms and contact live in `_pages/` as HTML fragments with a JSON header (title, description, kind). After editing, run:

```bash
node tools/build-pages.mjs
```

This writes each page into its own folder (e.g. `beledci/pdf-formati-ve-problemler/index.html`) with its own title, description, canonical URL, share tags and structured data, and rebuilds `sitemap.xml`.

## Ads

AdSense code is in every page's `<head>` and `ads.txt` is at the root. Ad slots stay hidden until approval. After approval, create display units and put their IDs in `ads.js`, then set `SHOW_AD_SLOTS = true`. Slots exist only on the home page, guide pages and the results screen. Keep **Auto ads off** for this site so no ad lands inside a quiz.

## Adding or changing text

Every string is in `i18n.js`. Add the same key to `az`, `ru` and `en`. A value can be a function for numbers and plurals (Russian uses `ruP()`).

## Tech

HTML, vanilla JavaScript, hand-written CSS, [PDF.js](https://mozilla.github.io/pdf.js/) 3.11.174 (cdnjs). Fonts: [Onest](https://github.com/simpals/onest) and [Unbounded](https://github.com/googlefonts/unbounded), both under the SIL Open Font License. Icons are inline SVG in the Lucide style.
