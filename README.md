# ExamPrep Studio

Turn a university test-bank PDF (• wrong option, √ correct option) into a practice exam, right in the browser.
Live: https://velieviemil.github.io/Exam-preparation-studio/

**Bring your own PDF.** The site never hosts test banks. A file you open is read inside your browser and never uploaded. Quizzes, drafts and history stay on your device (localStorage + IndexedDB).

## Features

- **PDF parser** for the Azerbaijani test-bank format: groups text into lines, detects `•` / `√` (and similar) markers, keeps numbered lines inside the question, and skips and logs blocks with fewer than 2 options.
- **Formulas as pictures**: equations that aren't real text (Word math objects) are cut out of the page as images, with the answer marks hidden.
- **Random exams** from any question range (Fisher–Yates shuffle), with a "show answer" toggle.
- **Review** with wrong answers first, plus a full history of attempts.
- **Three languages**: Azərbaycanca (default), Русский, English. The choice is remembered, and `?lang=ru` works too.
- **Mobile-first** layout with a bottom tab bar on phones, keyboard shortcuts on desktop (← →, A–E / 1–5), and light and dark themes.

## Project layout

```
index.html              page shell, SEO / share tags, APP_VERSION (single source)
i18n.js                 all interface text (az / ru / en)
script.js               parser (unchanged) + interface
assets/css/styles.css   hand-written CSS, no framework
assets/fonts/           Onest + Unbounded (self-hosted, OFL)
icon/                   app icons
og-image.png            share preview for Telegram / WhatsApp / Facebook
manifest.webmanifest    "Add to home screen"
robots.txt, sitemap.xml
tools/site.mjs          bump version / change domain
```

No build step. Open `index.html` through any static server (e.g. `python3 -m http.server`).

## Releasing a new version

```bash
node tools/site.mjs version 1.2     # updates APP_VERSION and every ?v= stamp in index.html
```

Users who have the site open will see an "update available" banner. The check reads `APP_VERSION` from a fresh copy of `index.html`, and the `?v=` stamps make the browser fetch the new CSS and JS.

## Moving to your own domain

```bash
node tools/site.mjs domain https://your-domain.az/
```

This rewrites the canonical, Open Graph, robots and sitemap URLs. Then add a `CNAME` file for GitHub Pages and register the site in Google Search Console.

## Adding or changing text

Every string is in `i18n.js`. Add the same key to `az`, `ru` and `en`. A value can be a function for numbers and plurals (Russian uses `ruP()`).

## Tech

HTML, vanilla JavaScript, hand-written CSS, [PDF.js](https://mozilla.github.io/pdf.js/) 3.11.174 (cdnjs). Fonts: [Onest](https://github.com/simpals/onest) and [Unbounded](https://github.com/googlefonts/unbounded), both under the SIL Open Font License. Icons are inline SVG in the Lucide style.
