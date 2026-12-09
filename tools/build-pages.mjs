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
const TODAY = new Date().toISOString().slice(0, 10);

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const azDate = iso => {
  const m = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'];
  const [y, mo, d] = iso.split('-').map(Number);
  return `${d} ${m[mo - 1]} ${y}`;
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
  return { ...meta, body: raw.slice(m[0].length), urlPath, out: join(ROOT, urlPath, 'index.html') };
});
const guides = pages.filter(p => p.kind === 'guide').sort((a, b) => (a.order || 0) - (b.order || 0));

// ── Shared pieces ────────────────────────────────────────────────────────
const ICON = {
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  right: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
};
const icon = (n, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[n]}</svg>`;

function guideCards(base, exclude) {
  return `<ul class="guide-list">${guides.filter(g => g !== exclude).map(g => `
    <li><a class="guide-card" href="${base}${g.urlPath}">
      <span class="guide-card__title">${esc(g.h1 || g.title)}</span>
      <span class="guide-card__text">${esc(g.summary || g.description)}</span>
      <span class="guide-card__more">Oxu ${icon('right')}</span>
    </a></li>`).join('')}</ul>`;
}

function page(p) {
  const depth = p.urlPath.split('/').filter(Boolean).length;
  const base = depth ? '../'.repeat(depth) : './';
  const url = SITE + p.urlPath;
  const isGuide = p.kind === 'guide';
  const crumbs = [{ name: 'Ana səhifə', path: '' }];
  if (isGuide || p.urlPath === 'beledci/') crumbs.push({ name: 'Bələdçilər', path: 'beledci/' });
  if (p.urlPath !== 'beledci/') crumbs.push({ name: p.crumb || p.h1 || p.title, path: p.urlPath });

  const ld = [{
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: SITE + c.path })),
  }];
  if (isGuide) ld.push({
    '@type': 'Article',
    headline: p.h1 || p.title,
    description: p.description,
    inLanguage: 'az',
    datePublished: p.published || p.updated,
    dateModified: p.updated,
    image: SITE + 'og-image.png',
    mainEntityOfPage: url,
    author: { '@type': 'Organization', name: 'ExamPrep Studio', url: SITE },
    publisher: { '@type': 'Organization', name: 'ExamPrep Studio', logo: { '@type': 'ImageObject', url: SITE + 'icon/icon-512.png' } },
  });
  else ld.push({ '@type': 'WebPage', name: p.title, description: p.description, inLanguage: 'az', url });

  let body = p.body
    .replace('<!--GUIDE_LIST-->', guideCards(base))
    .replace(/\{\{BASE\}\}/g, base)
    .replace(/\{\{SITE\}\}/g, SITE)
    .replace(/\{\{SITE_HOST\}\}/g, new URL(SITE).host);

  const related = isGuide ? `
      <section class="doc__related" aria-labelledby="related-title">
        <h2 id="related-title">Digər bələdçilər</h2>
        ${guideCards(base, p)}
      </section>` : '';

  const cta = (isGuide || p.cta) ? `
      <aside class="doc__cta">
        <div>
          <p class="doc__cta-title">Test PDF-ini indi sınağa çevir</p>
          <p class="muted">Pulsuzdur, qeydiyyat tələb etmir və PDF cihazından çıxmır.</p>
        </div>
        <a class="btn btn--primary btn--lg" href="${base}">${icon('upload')}PDF seç</a>
      </aside>` : '';

  return `<!DOCTYPE html>
<html lang="az">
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
<meta name="robots" content="index, follow">
<meta name="theme-color" content="#f6f0eb" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0f1117" media="(prefers-color-scheme: dark)">
<meta name="color-scheme" content="light dark">
<meta property="og:type" content="${isGuide ? 'article' : 'website'}">
<meta property="og:site_name" content="ExamPrep Studio">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="az_AZ">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(p.title)}">
<meta name="twitter:description" content="${esc(p.description)}">
<meta name="twitter:image" content="${SITE}og-image.png">
<link rel="icon" href="${base}icon/favicon-32.png" sizes="32x32" type="image/png">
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
    <a class="brand" href="${base}">
      <img class="brand__mark" src="${base}icon/icon-64.png" width="32" height="32" alt="">
      <span class="brand__name">ExamPrep</span>
    </a>
    <nav class="doc-nav" aria-label="Sayt">
      <a href="${base}beledci/"${p.urlPath.startsWith('beledci/') ? ' aria-current="page"' : ''}>Bələdçilər</a>
      <a href="${base}" class="doc-nav__tool">Alət</a>
    </nav>
    <div class="tools">
      <button type="button" class="icon-btn" id="theme-btn" aria-label="Temanı dəyiş">${icon('moon', 'only-light')}${icon('sun', 'only-dark')}</button>
    </div>
  </div>
</header>

<main class="page page--doc">
  <nav class="crumbs" aria-label="Səhifə yolu">
    <ol>${crumbs.map((c, i) => i === crumbs.length - 1
      ? `<li aria-current="page">${esc(c.name)}</li>`
      : `<li><a href="${base}${c.path}">${esc(c.name)}</a></li>`).join('')}</ol>
  </nav>
  <article class="doc">
    <header class="doc__head">
      <h1>${esc(p.h1 || p.title)}</h1>
      ${p.lead ? `<p class="doc__lead">${esc(p.lead)}</p>` : ''}
      ${p.updated ? `<p class="doc__meta">Yenilənib: <time datetime="${p.updated}">${azDate(p.updated)}</time>${p.readMin ? `, oxuma vaxtı ${p.readMin} dəq` : ''}</p>` : ''}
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
    <nav class="site-foot__links" aria-label="Əlavə səhifələr">
      <a href="${base}beledci/">Bələdçilər</a>
      <a href="${base}mexfilik-siyaseti/">Məxfilik siyasəti</a>
      <a href="${base}istifade-sertleri/">İstifadə şərtləri</a>
      <a href="${base}elaqe/">Əlaqə</a>
    </nav>
    <p>ExamPrep Studio heç bir universitet test bazasını saxlamır. PDF faylın yalnız sənin cihazında oxunur. · v${VERSION}</p>
  </div>
</footer>

<script>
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
