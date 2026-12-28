#!/usr/bin/env node
// Builds the static content pages (guides, privacy, terms, contact) from _pages/.
//
//   node tools/build-pages.mjs
//
// Each file in _pages/ is an HTML fragment whose first line is a JSON comment:
//   <!-- {"title": "...", "description": "...", "kind": "guide|legal|page", ...} -->
// _pages/elaqe.html            -> elaqe/index.html            (URL /elaqe/)
// _pages/beledci/index.html    -> beledci/index.html          (URL /beledci/)
// _pages/beledci/foo.html      -> beledci/foo/index.html      (URL /beledci/foo/)
// The site address, version and AdSense client are read from index.html,
// so tools/site.mjs runs this script after changing them.
// Also rewrites sitemap.xml with every page. (_pages/ is not published: GitHub
// Pages skips folders that start with "_".)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, '_pages');
const home = readFileSync(join(ROOT, 'index.html'), 'utf8');
const SITE = home.match(/<link rel="canonical" href="([^"]+)"/)[1];         // ends with /
const VERSION = home.match(/const APP_VERSION = '([^']+)'/)[1];
const ADSENSE = (home.match(/adsbygoogle\.js\?client=(ca-pub-\d+)/) || [])[1] || '';
// Official profiles: also listed as sameAs in index.html and in script.js (footer).
const SOCIAL = [
  { name: 'Instagram', url: 'https://www.instagram.com/exam.preparation.studio/' },
  { name: 'YouTube', url: 'https://www.youtube.com/@exampreparationstudio' },
];
const TODAY = new Date().toISOString().slice(0, 10);

const L = {
  az: { locale: 'az_AZ', home: 'Ana səhifə', guides: 'Bələdçilər', guidesPath: 'beledci/', tool: 'Alət', read: 'Oxu', other: 'Digər bələdçilər',
        updated: 'Yenilənib', readTime: n => `oxuma vaxtı ${n} dəq`, theme: 'Temanı dəyiş', crumbsLabel: 'Səhifə yolu', siteNav: 'Sayt',
        ctaTitle: 'Test PDF-ini indi sınağa çevir', ctaText: 'Pulsuzdur, qeydiyyat tələb etmir və PDF cihazından çıxmır.', ctaBtn: 'PDF seç',
        privacy: 'Məxfilik siyasəti', terms: 'İstifadə şərtləri', contact: 'Əlaqə', more: 'Əlavə səhifələr', back: 'Exam Preparation Studio-ya qayıt',
        privacyPath: 'mexfilik-siyaseti/', termsPath: 'istifade-sertleri/', contactPath: 'elaqe/',
        foot: 'Exam Preparation Studio heç bir universitet test bazasını saxlamır. PDF faylın yalnız sənin cihazında oxunur.',
        months: ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'], langs: 'Dil' },
  ru: { locale: 'ru_RU', home: 'Главная', guides: 'Руководства', guidesPath: 'ru/rukovodstva/', tool: 'Инструмент', read: 'Читать', other: 'Другие руководства',
        updated: 'Обновлено', readTime: n => `чтение ${n} мин`, theme: 'Сменить тему', crumbsLabel: 'Навигация', siteNav: 'Сайт',
        ctaTitle: 'Превратите тестовый PDF в пробный экзамен', ctaText: 'Бесплатно, без регистрации, PDF не покидает устройство.', ctaBtn: 'Выбрать PDF',
        privacy: 'Политика конфиденциальности', terms: 'Условия использования', contact: 'Контакты', more: 'Другие страницы', back: 'Вернуться в Exam Preparation Studio',
        privacyPath: 'ru/konfidencialnost/', termsPath: 'ru/usloviya/', contactPath: 'ru/kontakty/',
        foot: 'Exam Preparation Studio не хранит тестовые базы университетов. Ваш PDF читается только на вашем устройстве.',
        months: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'], langs: 'Язык' },
  en: { locale: 'en_US', home: 'Home', guides: 'Guides', guidesPath: 'en/guides/', tool: 'Tool', read: 'Read', other: 'More guides',
        updated: 'Updated', readTime: n => `${n} min read`, theme: 'Change theme', crumbsLabel: 'Breadcrumb', siteNav: 'Site',
        ctaTitle: 'Turn your test PDF into a practice exam now', ctaText: 'Free, no sign-up, and your PDF never leaves your device.', ctaBtn: 'Choose PDF',
        privacy: 'Privacy policy', terms: 'Terms of use', contact: 'Contact', more: 'More pages', back: 'Back to Exam Preparation Studio',
        privacyPath: 'en/privacy/', termsPath: 'en/terms/', contactPath: 'en/contact/',
        foot: 'Exam Preparation Studio does not host any university test banks. Your PDF is read only on your device.',
        months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], langs: 'Language' },
};

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmtDate = (iso, lang) => {
  const [y, mo, d] = iso.split('-').map(Number);
  const m = L[lang].months[mo - 1];
  return lang === 'en' ? `${d} ${m} ${y}` : `${d} ${m} ${y}`;
};

function walk(dir) {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : (n.endsWith('.html') ? [p] : []);
  });
}

// ── Read all pages ───────────────────────────────────────────────────────
const pages = walk(SRC).map(file => {
  const raw = readFileSync(file, 'utf8');
  const m = raw.match(/^<!--\s*(\{[\s\S]*?\})\s*-->\s*/);
  if (!m) throw new Error('Missing meta comment in ' + file);
  const meta = JSON.parse(m[1]);
  const rel = relative(SRC, file).split(sep).join('/').replace(/\.html$/, '');
  const urlPath = rel === 'index' ? '' : (rel.endsWith('/index') ? rel.slice(0, -5) : rel + '/');
  return { lang: 'az', ...meta, body: raw.slice(m[0].length), urlPath, out: join(ROOT, urlPath, 'index.html') };
});
const LANG_NAMES = { az: 'Azərbaycanca', ru: 'Русский', en: 'English' };
const guidesIn = lang => pages.filter(p => p.kind === 'guide' && p.lang === lang).sort((a, b) => (a.order || 0) - (b.order || 0));
// Translations of the same page share a "group"; they link to each other (hreflang).
const alternates = p => p.group ? pages.filter(q => q.group === p.group) : [p];

// ── Shared pieces ────────────────────────────────────────────────────────
const ICON = {
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  right: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
};
const icon = (n, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[n]}</svg>`;

function guideCards(base, lang, exclude) {
  return `<ul class="guide-list">${guidesIn(lang).filter(g => g !== exclude).map(g => `
    <li><a class="guide-card" href="${base}${g.urlPath}">
      <h2 class="guide-card__title">${esc(g.h1 || g.title)}</h2>
      <span class="guide-card__text">${esc(g.summary || g.description)}</span>
    </a></li>`).join('')}</ul>`;
}

function page(p) {
  const depth = p.urlPath.split('/').filter(Boolean).length;
  const base = depth ? '../'.repeat(depth) : './';
  const url = SITE + p.urlPath;
  const isGuide = p.kind === 'guide';
  const T = L[p.lang];
  const toolPath = `?lang=${p.lang}`;   // the tool opens in the page's language (its own default is English)
  const ogImage = SITE + (p.lang === 'en' ? 'og-image.png' : `og-image-${p.lang}.png`);
  const isGuideIndex = p.urlPath === T.guidesPath;
  const crumbs = [{ name: T.home, path: toolPath }];
  if (isGuide || isGuideIndex) crumbs.push({ name: T.guides, path: T.guidesPath });
  if (!isGuideIndex) crumbs.push({ name: p.crumb || p.h1 || p.title, path: p.urlPath });
  const alts = alternates(p);

  const ld = [{
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: SITE + c.path })),
  }];
  if (isGuide) ld.push({
    '@type': 'Article',
    headline: p.h1 || p.title,
    description: p.description,
    inLanguage: p.lang,
    datePublished: p.published || p.updated,
    dateModified: p.updated,
    image: ogImage,
    mainEntityOfPage: url,
    author: { '@type': 'Organization', '@id': SITE + '#organization', name: 'Exam Preparation Studio', url: SITE },
    publisher: { '@type': 'Organization', '@id': SITE + '#organization', name: 'Exam Preparation Studio', logo: { '@type': 'ImageObject', url: SITE + 'icon/icon-512.png' } },
  });
  else ld.push({ '@type': 'WebPage', name: p.title, description: p.description, inLanguage: p.lang, url });

  let body = p.body
    .replace('<!--GUIDE_LIST-->', guideCards(base, p.lang))
    .replace(/\{\{TOOL\}\}/g, base + toolPath)
    .replace(/\{\{BASE\}\}/g, base)
    .replace(/\{\{SITE\}\}/g, SITE)
    .replace(/\{\{SITE_HOST\}\}/g, new URL(SITE).host);

  const related = isGuide ? `
      <section class="doc__related" aria-labelledby="related-title">
        <h2 id="related-title">${T.other}</h2>
        ${guideCards(base, p.lang, p)}
      </section>` : '';

  const cta = (isGuide || p.cta) ? `
      <aside class="doc__cta">
        <div>
          <p class="doc__cta-title">${T.ctaTitle}</p>
          <p class="muted">${T.ctaText}</p>
        </div>
        <a class="btn btn--primary btn--lg" href="${base}${toolPath}">${icon('upload')}${T.ctaBtn}</a>
      </aside>` : '';

  return `<!DOCTYPE html>
<html lang="${p.lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<!-- Generated by tools/build-pages.mjs from _pages/${p.urlPath || 'index'}: edit the source, not this file. -->
<script>
try { var th = localStorage.getItem('examprep_theme');
  if (th !== 'dark' && th !== 'light') th = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  if (th === 'dark') document.documentElement.classList.add('dark'); } catch (e) {}
</script>
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${url}">
${alts.length > 1 ? alts.map(a => `<link rel="alternate" hreflang="${a.lang}" href="${SITE}${a.urlPath}">`).join('\n') + `\n<link rel="alternate" hreflang="x-default" href="${SITE}${(alts.find(a => a.lang === 'az') || p).urlPath}">` : ''}
<meta name="robots" content="index, follow">
<meta name="theme-color" content="#f6f0eb" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0f1117" media="(prefers-color-scheme: dark)">
<meta name="color-scheme" content="light dark">
<meta property="og:type" content="${isGuide ? 'article' : 'website'}">
<meta property="og:site_name" content="Exam Preparation Studio">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ogImage}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="${T.locale}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(p.title)}">
<meta name="twitter:description" content="${esc(p.description)}">
<meta name="twitter:image" content="${ogImage}">
<link rel="icon" href="${base}favicon.ico" sizes="48x48">
<link rel="icon" href="${base}icon/favicon-96.png" sizes="96x96" type="image/png">
<link rel="apple-touch-icon" href="${base}icon/apple-touch-icon.png">
<link rel="manifest" href="${base}manifest.webmanifest">
<link rel="preload" href="${base}assets/fonts/onest-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${base}assets/css/styles.css?v=${VERSION}">
${ADSENSE ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE}" crossorigin="anonymous"></script>\n` : ''}<script type="application/ld+json">
${JSON.stringify({ '@context': 'https://schema.org', '@graph': ld }, null, 2)}
</script>
</head>
<body data-view="doc">
<header class="topbar">
  <div class="topbar__inner">
    <a class="brand" href="${base}${toolPath}">
      <img class="brand__mark" src="${base}icon/icon-64.png" width="32" height="32" alt="">
      <span class="brand__name">Exam Preparation <span>Studio</span></span>
    </a>
    <nav class="doc-nav" aria-label="${T.siteNav}">
      <a href="${base}${T.guidesPath}"${isGuideIndex ? ' aria-current="page"' : ''}>${T.guides}</a>
      <a href="${base}${toolPath}" class="doc-nav__tool">${T.tool}</a>
    </nav>
    <div class="tools">
      ${alts.length > 1 ? `<div class="lang">
        <button type="button" class="lang__btn" id="lang-btn" aria-expanded="false" aria-controls="lang-menu" aria-label="${T.langs}: ${LANG_NAMES[p.lang]}">
          ${icon('globe')}<span class="lang__current">${p.lang.toUpperCase()}</span>${icon('chevron', 'lang__chev')}
        </button>
        <ul class="lang__menu" id="lang-menu" hidden>${['az', 'ru', 'en'].map(l => { const a = alts.find(x => x.lang === l); return a ? `
          <li><a class="lang__item" href="${base}${a.urlPath}" lang="${l}" hreflang="${l}" data-lang="${l}"${l === p.lang ? ' aria-current="true"' : ''}><span class="lang__code">${l.toUpperCase()}</span><span class="lang__name">${LANG_NAMES[l]}</span>${l === p.lang ? icon('check', 'lang__tick') : ''}</a></li>` : ''; }).join('')}
        </ul>
      </div>` : ''}
      <button type="button" class="icon-btn" id="theme-btn" aria-label="${T.theme}">${icon('moon', 'only-light')}${icon('sun', 'only-dark')}</button>
    </div>
  </div>
</header>

<main class="page page--doc">
  <a class="back-link" id="back-link" href="${base}${toolPath}"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7M19 12H5"/></svg>${T.back}</a>
  <nav class="crumbs" aria-label="${T.crumbsLabel}">
    <ol>${crumbs.map((c, i) => i === crumbs.length - 1
      ? `<li aria-current="page">${esc(c.name)}</li>`
      : `<li><a href="${base}${c.path}">${esc(c.name)}</a></li>`).join('')}</ol>
  </nav>
  <article class="doc">
    <header class="doc__head">
      <h1>${esc(p.h1 || p.title)}</h1>
      ${p.lead ? `<p class="doc__lead">${esc(p.lead)}</p>` : ''}
      ${p.updated ? `<p class="doc__meta">${T.updated}: <time datetime="${p.updated}">${fmtDate(p.updated, p.lang)}</time>${p.readMin ? `, ${T.readTime(p.readMin)}` : ''}</p>` : ''}
    </header>
    <div class="doc__body">
${body.trim()}
    </div>
    ${isGuide ? '<div data-ad="guide"></div>' : ''}
    ${cta}
    ${related}
  </article>
</main>

<footer class="site-foot">
  <div class="site-foot__inner">
    <nav class="site-foot__links" aria-label="${T.more}">
      <a href="${base}${T.guidesPath}">${T.guides}</a>
      <a href="${base}${T.privacyPath}">${T.privacy}</a>
      <a href="${base}${T.termsPath}">${T.terms}</a>
      <a href="${base}${T.contactPath}">${T.contact}</a>
      ${SOCIAL.map(s => `<a href="${s.url}" rel="me noopener" target="_blank">${s.name}</a>`).join('\n      ')}
    </nav>
    <p>${T.foot} · v${VERSION}</p>
  </div>
</footer>

<script>
// "Back" returns to the exact previous page of this site (keeps the app as it was);
// opened directly from Google or a link, it goes to the tool instead.
document.getElementById('back-link').addEventListener('click', function (e) {
  try {
    var ref = document.referrer && new URL(document.referrer);
    if (ref && ref.origin === location.origin && history.length > 1) { e.preventDefault(); history.back(); }
  } catch (err) {}
});
(function () {
  var btn = document.getElementById('lang-btn'), menu = document.getElementById('lang-menu');
  if (!btn) return;
  function set(open) { menu.hidden = !open; btn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
  btn.addEventListener('click', function (e) { e.stopPropagation(); set(menu.hidden); if (!menu.hidden) menu.querySelector('a').focus(); });
  document.addEventListener('click', function (e) { if (!menu.hidden && !menu.contains(e.target)) set(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !menu.hidden) { set(false); btn.focus(); } });
  menu.addEventListener('click', function (e) {
    var a = e.target.closest('a[data-lang]');
    if (a) { try { localStorage.setItem('examprep_lang', a.getAttribute('data-lang')); } catch (err) {} }
  });
})();
document.getElementById('theme-btn').addEventListener('click', function () {
  var dark = document.documentElement.classList.toggle('dark');
  try { localStorage.setItem('examprep_theme', dark ? 'dark' : 'light'); } catch (e) {}
});
</script>
<script src="${base}ads.js?v=${VERSION}" defer></script>
</body>
</html>
`;
}

for (const p of pages) {
  mkdirSync(dirname(p.out), { recursive: true });
  writeFileSync(p.out, page(p));
  console.log('built', '/' + p.urlPath);
}

// ── Sitemap ──────────────────────────────────────────────────────────────
const urls = [{ path: '', updated: TODAY, pri: '1.0' }, ...pages.map(p => ({ path: p.urlPath, updated: p.updated || TODAY, pri: p.kind === 'guide' ? '0.8' : (p.kind === 'legal' ? '0.3' : '0.6') }))];
writeFileSync(join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url>
    <loc>${SITE}${u.path}</loc>
    <lastmod>${u.updated}</lastmod>
    <priority>${u.pri}</priority>
  </url>`).join('\n')}
</urlset>
`);
console.log('sitemap.xml:', urls.length, 'URLs');
