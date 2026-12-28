
/* ════════════════════════════════════════════════════════════════════════
   STORAGE HELPERS
   ════════════════════════════════════════════════════════════════════════ */
const DB_KEY    = 'examprep_history';
const DRAFT_KEY = 'examprep_draft';

function getHistory()   { try { return JSON.parse(localStorage.getItem(DB_KEY)    || '[]')  } catch { return [] } }
function saveHistory(h) { localStorage.setItem(DB_KEY, JSON.stringify(h)); }
function getDraft()     { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') } catch { return null } }
function saveDraft(d)   { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); }
function clearDraft()   { localStorage.removeItem(DRAFT_KEY); }

/* ════════════════════════════════════════════════════════════════════════
   UTILITIES
   ════════════════════════════════════════════════════════════════════════ */

// Fisher-Yates shuffle
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}


function formatDuration(s) {
  const m = Math.floor(s / 60), sec = s % 60;
  return m > 0 ? t('dur.ms', { m, s: sec }) : t('dur.s', { s: sec });
}

function toast(msg, type = 'info', dur = 3200) {
  let wrap = document.getElementById('toasts');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'toasts';
    wrap.className = 'toasts';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');
    document.body.appendChild(wrap);
  }
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 250);
  }, dur);
}

/* ════════════════════════════════════════════════════════════════════════
   PDF TEXT EXTRACTION
   Groups PDF.js text items into visual lines using adaptive Y-bucketing.
   Every line also carries its position on the page (needed later to crop
   equations that are NOT real text, e.g. Word math objects).
   ════════════════════════════════════════════════════════════════════════ */
// APP_VERSION is defined once, in index.html (see the inline <script> there).
const RX_MARKER_CHARS  = '\\u2022\\u00b7\\u25cf\\u25e6\\u2023\\u2043\\u2219\\u204c\\u204d\\u25cb\\u25aa\\u25a0\\u25a1\\u2610\\ue000-\\uf8ff\\-\\*';
const RX_CORRECT_CHARS = '\\u221a\\u2713\\u2714\\u2705\\u2611\\u23b7\\uf0fc\\uf0fe\\uf0d6';
const RX_CORRECT = new RegExp('^[' + RX_CORRECT_CHARS + ']');
const RX_BULLET  = new RegExp('^[' + RX_MARKER_CHARS + ']');
const HAS_CONTENT = /[\p{L}\p{N}]/u;
const RX_NUM_TOKEN = /^\s*\d{1,4}\s*[.)]\s*$/;
// "Nothing" = only dots, underscores, over-bars, accents (the stray marks next to • and √).
// Real symbols such as - ∞ ≥ → π are CONTENT.
const RX_NOISE_ONLY = /^[\s.\u00b7_\u203e\u00af\u0300-\u036f`\u00b4]*$/;

function itemBox(it, vp) {
  const [vx, vy] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
  const fs = Math.hypot(it.transform[2], it.transform[3]) || Math.abs(it.height) || 10;
  const w = it.width || 0;
  // Text rotated by 90° (some PDFs have such runs): its length runs vertically.
  if (Math.abs(it.transform[1]) > Math.abs(it.transform[0])) {
    if (it.transform[1] > 0) return { x: vx - fs, right: vx, baseline: vy, top: vy - w, h: fs };
    return { x: vx, right: vx + fs, baseline: vy + w, top: vy, h: fs };
  }
  const h = Math.abs(it.height) || Math.abs(it.transform[3]) || 10;
  return { x: vx, right: vx + w, baseline: vy, top: vy - h, h };
}

function makeLineMeta(text, items, vp, page) {
  const real  = items.filter(i => i.str && i.str.trim());
  const boxes = real.map(i => itemBox(i, vp));
  let x = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const b of boxes) {
    x = Math.min(x, b.x); right = Math.max(right, b.right);
    top = Math.min(top, b.top); bottom = Math.max(bottom, b.baseline);
  }
  const fb = boxes[0];
  const fs = real[0].str.trimStart();
  // Marker glyph box (the • or √ itself) — used to crop *beside/below* it.
  let mRight = fb.right;
  if (fs.length > 1) mRight = fb.x + (fb.right - fb.x) / fs.length;
  let contentX = mRight;
  for (let k = 1; k < real.length; k++) {
    if (HAS_CONTENT.test(real[k].str)) { contentX = boxes[k].x; break; }
  }
  const lineH = Math.max(...boxes.map(b => b.h), 8);
  return { text, page, x, right, top, bottom, h: lineH,
           mTop: fb.top, mBottom: fb.baseline, mH: fb.h, mRight, contentX };
}

async function extractLines(pdf) {
  const allLines = [];
  allLines.pageSegs = {};          // every text item box on each page (used to find NON-text ink)
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp   = page.getViewport({ scale: 1 });
    const tc   = await page.getTextContent();
    if (!tc.items.length) continue;

    // Group items into visual lines. Tolerance is TIGHT (a fraction of the font
    // height) so closely spaced option rows can never be glued into one line.
    // Markers (• √) that sit slightly off the text baseline are re-attached
    // afterwards by mergeOrphanedMarkers().
    allLines.pageSegs[p] = tc.items.filter(i => i.transform && i.str && i.str.trim()).map(i => itemBox(i, vp));
    const byY = new Map();
    const itemsSorted = tc.items.filter(i => i.transform).slice()
      .sort((a, b) => b.transform[5] - a.transform[5]);
    for (const item of itemsSorted) {
      const rawY = item.transform[5];
      const h = Math.abs(item.height) || Math.abs(item.transform[3]) || 10;
      const tol = Math.max(1.5, h * 0.3);
      // A question number ("108.") is often printed a few points off the baseline of its
      // text: give number tokens a wider tolerance so they stay on the same line as the text.
      const itemIsNum = RX_NUM_TOKEN.test(item.str);
      let key = null, best = Infinity;
      for (const [k, arr] of byY.entries()) {
        const d = Math.abs(k - rawY);
        const t = (itemIsNum || arr.hasNum) ? Math.max(tol, h * 0.65) : tol;
        if (d <= t && d < best) { best = d; key = k; }
      }
      if (key === null) key = rawY;
      if (!byY.has(key)) byY.set(key, []);
      byY.get(key).push(item);
      if (itemIsNum) byY.get(key).hasNum = true;
    }

    const sorted = [...byY.entries()].sort((a, b) => b[0] - a[0]);
    for (const [, items] of sorted) {
      items.sort((a, b) => a.transform[4] - b.transform[4]);
      const lineStr = items.map(i => i.str).join('').trim();
      if (!lineStr || !items.some(i => i.str && i.str.trim())) continue;
      allLines.push(makeLineMeta(lineStr, items, vp, p));
    }
  }
  return allLines;
}

/* ════════════════════════════════════════════════════════════════════════
   BULLET-FIRST STATE MACHINE PARSER
   Boundaries come ONLY from blocks of option lines (• or √).
   NEW: option lines may be marker-only (the equation next to the marker is
   not extractable text). Those options are kept and later captured as
   images cropped from the rendered PDF page. Stray noise lines (".", "‾",
   "=" …) that contain no letter/digit are ignored so they can no longer
   break an option block in half.
   ════════════════════════════════════════════════════════════════════════ */
const RX_SAFE_RUN = new RegExp('^[' + RX_MARKER_CHARS.replace('\\-\\*', '') + RX_CORRECT_CHARS + '\\s]+');
function stripOptionMarker(line) {
  // Strip the run of marker glyphs (e.g. "•√ text") but NEVER a '-' that is part of
  // the answer: "• -1" must stay "-1".
  let run = (line.match(RX_SAFE_RUN) || [''])[0];
  if (!run.trim() && /^[-*]/.test(line)) run = line.match(/^[-*]\s*/)[0];
  const isCorrect = new RegExp('[' + RX_CORRECT_CHARS + ']').test(run);
  return { text: line.slice(run.length).trim(), isCorrect };
}

function prepareLines(raw) {
  const out = [];
  for (const L of raw) {
    const text = (L.text || '').trim();
    if (!text) continue;
    L.text = text;
    if (RX_CORRECT.test(text) || RX_BULLET.test(text)) {
      const { text: body, isCorrect } = stripOptionMarker(text);
      L.isOption    = true;
      L.isCorrect   = isCorrect;
      L.markerChar  = text[0];
      L.body        = RX_NOISE_ONLY.test(body) ? '' : body;   // "." etc. → empty
    } else {
      if (RX_NOISE_ONLY.test(text)) continue;               // noise line
      L.isOption = false;
    }
    out.push(L);
  }
  return out;
}

// A marker that PDF.js put on its own visual line is glued back to the text
// right next to it — but ONLY if that text is really close (same visual row).
function mergeOrphanedMarkers(lines) {
  const merged = [];
  const fuse = (L, T) => {
    L.body = T.text;
    L.text = L.markerChar + ' ' + T.text;
    L.contentX = T.x;
    L.right = Math.max(L.right, T.right);
  };
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    if (L.isOption && !L.body) {
      const prev = merged[merged.length - 1];
      const next = lines[i + 1];
      // Text just ABOVE that sits on the same visual row as the marker
      if (prev && !prev.isOption && prev.page === L.page &&
          Math.abs(prev.bottom - L.mBottom) <= Math.max(4, L.mH * 0.6)) {
        merged.pop();
        fuse(L, prev);
        merged.push(L);
        continue;
      }
      // Text just BELOW that sits on the same visual row as the marker
      if (next && !next.isOption && next.page === L.page &&
          Math.abs(next.bottom - L.mBottom) <= Math.max(4, L.mH * 0.6)) {
        fuse(L, next);
        merged.push(L);
        i++;
        continue;
      }
    }
    merged.push(L);
  }
  return merged;
}

// A stem that is only a number (or a couple of letters) has no usable text at all.
// (Equations / pictures hidden inside otherwise-normal text are found later by the
//  "ink audit" in captureImages, which looks at the rendered page.)
function stemLooksIncomplete(text) {
  const body = text.replace(/^\s*\d+[^\p{L}\p{N}]*/u, '');
  return (body.match(/\p{L}/gu) || []).length < 3;
}

function parseQuestions(rawLines, opts = {}) {
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const forceImages = !!opts.forceImages;
  const questions = [];
  const discardedItems = [];
  const lines = mergeOrphanedMarkers(prepareLines(rawLines));

  let textBuffer = [];
  let optionBlock = [];
  let qCounter = 0;
// --------------------------------------------------------------------------------------------------------
  function emitQuestion(nextLine) {
    // Drop anything before the question number (page headers like "1-5 testinin sualları …").
    const numIdx = textBuffer.findIndex(l => /^\d{1,4}\s*[.)]/.test(l.text));
    if (numIdx > 0) {
      const num = textBuffer[numIdx];
      const clearlyAbove = textBuffer.slice(0, numIdx).every(l =>
        l.page !== num.page || (num.top - l.bottom) > 0.8 * Math.max(l.h || 0, 8));
      if (clearlyAbove) textBuffer = textBuffer.slice(numIdx);
    }
    // A number printed on the same row as a LATER stem line ("46.2: …") → put it back in front.
    {
      const ni = textBuffer.findIndex(l => /^\d{1,4}\s*[.)]/.test(l.text));
      if (ni > 0) {
        const L = textBuffer[ni];
        const mm = L.text.match(/^(\d{1,4}\s*[.)])\s*(.*)$/);
        if (mm) {
          const numLine = Object.assign({}, L, { text: mm[1] });
          L.text = mm[2];
          textBuffer = [numLine].concat(textBuffer.filter(l => l.text));
        }
      }
    }
    let questionText = textBuffer.map(l => l.text).join(' ').trim();
    // remove number before the question
    questionText = questionText.replace(/^\s*\d{1,4}\s*[.)]\s*/, '');
    const hasEnoughOptions = optionBlock.length >= 2;
    const hasText = questionText.length > 0;

    if (hasText && hasEnoughOptions) {
      const options = [];
      const optLines = [];
      let answerLetter = '';
      let anyEmpty = false;
      optionBlock.forEach(L => {
        // ASCII '-' / '*' with no text is just noise, not an option.
        if (!L.body && /[\-\*]/.test(L.markerChar)) return;
        const letter = LETTERS[options.length] || String(options.length + 1);
        options.push({ letter, text: L.body });
        optLines.push(L);
        if (!L.body) anyEmpty = true;
        if (L.isCorrect && !answerLetter) answerLetter = letter;
      });
      if (options.length < 2) {
        discardedItems.push({ id: discardedItems.length + 1, question: questionText.slice(0, 200),
          optionCount: options.length, options: options.map(o => o.text) });
        return false;
      }

      // Fallback for unknown check-mark glyphs (e.g. Wingdings private-use
      // characters): the ONE option whose marker differs from all others.
      if (!answerLetter && optLines.length >= 3) {
        const counts = {};
        optLines.forEach(L => counts[L.markerChar] = (counts[L.markerChar] || 0) + 1);
        const rare = optLines.findIndex(L => counts[L.markerChar] === 1);
        const kinds = Object.keys(counts).length;
        if (kinds === 2 && rare >= 0) answerLetter = options[rare].letter;
      }

      let noCheckmark = false;
      if (!answerLetter) { answerLetter = options[0].letter; noCheckmark = true; }

      qCounter++;
      const q = {
        id: qCounter, question: questionText, options, answer: answerLetter,
        type: 'mcq', noCheckmark,
        imageMode: forceImages || anyEmpty,   // at least one option is a picture
        stemImageMode: forceImages || stemLooksIncomplete(questionText),
        _meta: { stem: textBuffer.slice(), opts: optLines, next: nextLine || null },
      };
      questions.push(q);
      return true;
    } else {
      if (questionText.length > 0 || optionBlock.length > 0) {
        discardedItems.push({
          id: discardedItems.length + 1,
          question: questionText.slice(0, 200),
          optionCount: optionBlock.length,
          options: optionBlock.map(o => o.body),
        });
      }
      return false;
    }
  }
//----------------------------------------------------------------------------------------------

  for (const line of lines) {
    if (line.isOption) {
      optionBlock.push(line);
    } else {
      if (optionBlock.length > 0) {
        emitQuestion(line);
        textBuffer = [line];
        optionBlock = [];
      } else {
        textBuffer.push(line);
      }
    }
  }
  if (optionBlock.length > 0) emitQuestion(null);

  questions.discardedCount = discardedItems.length;
  questions.discardedItems = discardedItems;

  if (discardedItems.length > 0) {
    try {
      console.log(`%c[ExamPrep Parser] ${discardedItems.length} block(s) discarded (< 2 options):`, 'color:#fbbf24;font-weight:bold');
      const tableData = discardedItems.map(d => ({
        '#': d.id, 'Options found': d.optionCount,
        'Text': d.question.slice(0, 100) + (d.question.length > 100 ? '…' : ''),
      }));
      if (typeof console.table === 'function') console.table(tableData);
    } catch (_) {}
  }
  return questions;
}

/* ════════════════════════════════════════════════════════════════════════
   IMAGE CAPTURE  (for math / equation questions)
   Renders the PDF page and crops (a) the question stem and (b) each option.
   Each option is cropped to the right of / below its • or √ marker, so the
   marker itself (which gives away the answer) is never in the picture.
   ════════════════════════════════════════════════════════════════════════ */
const IMG_SCALE = 2.2;

async function captureImages(pdf, questions, pageSegs, onProgress, opts = {}) {
  const S = IMG_SCALE;
  const cache = new Map();

  async function getPageCanvas(n) {
    if (cache.has(n)) { const v = cache.get(n); cache.delete(n); cache.set(n, v); return v; }
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: S });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const entry = { canvas, h: vp.height / S };
    cache.set(n, entry);
    while (cache.size > 3) {
      const k = cache.keys().next().value;
      cache.get(k).canvas.width = 0; cache.delete(k);
    }
    return entry;
  }

  // Crop from start{page,y} to end{page,y} (PDF points), x from x0 → right edge.
  async function crop(start, end, x0) {
    if (!start || !end) return null;
    if (end.page < start.page || end.page - start.page > 2) return null;
    if (end.page === start.page && end.y - start.y < 3) return null;
    const parts = [];
    for (let p = start.page; p <= end.page; p++) {
      const e = await getPageCanvas(p);
      const top = p === start.page ? start.y : 0;
      const bot = p === end.page ? Math.min(end.y, e.h) : e.h;
      if (bot - top < 2) continue;
      const sx = Math.max(0, Math.floor(x0 * S));
      const sy = Math.max(0, Math.floor(top * S));
      const sw = e.canvas.width - sx;
      const sh = Math.min(e.canvas.height - sy, Math.ceil((bot - top) * S));
      if (sw < 2 || sh < 2) continue;
      parts.push({ e, sx, sy, sw, sh });
    }
    if (!parts.length) return null;
    const W = Math.max(...parts.map(p => p.sw));
    const H = parts.reduce((a, p) => a + p.sh, 0);
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    let y = 0;
    for (const p of parts) { ctx.drawImage(p.e.canvas, p.sx, p.sy, p.sw, p.sh, 0, y, p.sw, p.sh); y += p.sh; }

    // Trim white margins.
    const d = ctx.getImageData(0, 0, W, H).data;
    let minX = W, minY = H, maxX = -1, maxY = -1;
    for (let yy = 0; yy < H; yy++) {
      for (let xx = 0; xx < W; xx++) {
        const i = (yy * W + xx) * 4;
        if (d[i] < 235 || d[i+1] < 235 || d[i+2] < 235) {
          if (xx < minX) minX = xx; if (xx > maxX) maxX = xx;
          if (yy < minY) minY = yy; if (yy > maxY) maxY = yy;
        }
      }
    }
    if (maxX < 0) return null;                     // blank
    const pad = 6;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(W - 1, maxX + pad); maxY = Math.min(H - 1, maxY + pad);
    const fw = maxX - minX + 1, fh = maxY - minY + 1;
    const fin = document.createElement('canvas');
    fin.width = fw; fin.height = fh;
    fin.getContext('2d').drawImage(out, minX, minY, fw, fh, 0, 0, fw, fh);
    const url = fin.toDataURL('image/png');
    out.width = 0; fin.width = 0;
    return { u: url, w: fw / S, h: fh / S };
  }

  // Where does the visible stem start? Ignore a bare question number ("20.") — it may
  // sit on a different row than the text; start at the first real text line instead.
  const isNumOnly = (t) => /^\d{1,4}[^\p{L}\p{N}]*$/u.test(t);
  function stemStart(m) {
    const lines = m.stem;
    if (!lines.length) return null;
    const content = lines.find(l => !isNumOnly(l.text));
    return content ? { page: content.page, y: content.top - 3 }
                   : { page: lines[0].page, y: lines[0].bottom + 1 };
  }

  // ── INK AUDIT ──────────────────────────────────────────────────────────
  // Counts dark pixels in a page region that are NOT explained by any text item
  // of the PDF. Such ink = an equation / symbol / picture that copy-paste cannot
  // give us → that part must be shown as a picture. Pure text → 0 ink.
  const INK_LIMIT = 45;
  async function inkOutside(start, end, x0) {
    if (!start || !end || end.page < start.page || end.page - start.page > 2) return 0;
    let total = 0;
    for (let p = start.page; p <= end.page; p++) {
      const e = await getPageCanvas(p);
      const top = p === start.page ? start.y : 0;
      const bot = p === end.page ? Math.min(end.y, e.h) : e.h;
      if (bot - top < 2) continue;
      const sx = Math.max(0, Math.floor(x0 * S)), sy = Math.max(0, Math.floor(top * S));
      const sw = e.canvas.width - sx, sh = Math.min(e.canvas.height - sy, Math.ceil((bot - top) * S));
      if (sw < 2 || sh < 2) continue;
      const c = document.createElement('canvas'); c.width = sw; c.height = sh;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(e.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      ctx.fillStyle = '#fff';
      for (const g of (pageSegs && pageSegs[p]) || []) {
        const gy0 = (g.top - 1.5) * S - sy, gy1 = (g.baseline + 0.35 * g.h + 1.5) * S - sy;
        const gx0 = (g.x - 1.5) * S - sx,  gx1 = (g.right + 1.5) * S - sx;
        if (gy1 < 0 || gy0 > sh || gx1 < 0 || gx0 > sw) continue;
        ctx.fillRect(gx0, gy0, gx1 - gx0, gy1 - gy0);
      }
      const d = ctx.getImageData(0, 0, sw, sh).data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], gg = d[i+1], b = d[i+2];
        // dark AND grey/black (ignores green/red spell-check squiggles)
        if (r < 120 && gg < 120 && b < 120 && Math.abs(r - gg) < 40 && Math.abs(gg - b) < 40) total++;
      }
      c.width = 0;
      if (total > INK_LIMIT) return total;
    }
    return total;
  }

  if (!opts.forceImages) {
    let n = 0;
    for (const q of questions) {
      n++;
      const m = q._meta; if (!m) continue;
      try {
        const sStart = stemStart(m), firstOpt = m.opts[0];
        if (!q.stemImageMode && sStart && firstOpt &&
            await inkOutside(sStart, { page: firstOpt.page, y: firstOpt.mTop - 2 }, 0) > INK_LIMIT) {
          q.stemImageMode = true;
        }
        for (let k = 0; k < m.opts.length; k++) {
          const L = m.opts[k];
          if (!L.body) continue;                      // already a picture option
          const rowEnd = { page: L.page, y: L.bottom + 0.6 * (L.h || 10) + 2 };
          if (await inkOutside({ page: L.page, y: L.mTop - 2 }, rowEnd, L.mRight + 2) > INK_LIMIT) {
            L.needImg = true; q.imageMode = true;
          }
        }
      } catch (err) { console.warn('[ExamPrep] audit failed for Q' + q.id, err); }
      if (onProgress && n % 5 === 0) onProgress(n, questions.length, 'Checking');
    }
  }

  const todo = questions.filter(q => (q.imageMode || q.stemImageMode) && q._meta);
  let done = 0;
  for (const q of todo) {
    const m = q._meta;
    try {
      // ---- stem ----
      const sStart = stemStart(m);
      const firstOpt = m.opts[0];
      if (sStart && firstOpt && q.stemImageMode) {
        q.stemImg = await crop(sStart, { page: firstOpt.page, y: firstOpt.mTop - 2 }, 0);
      }
      // ---- options (only when they are not real text) ----
      for (let k = 0; q.imageMode && k < m.opts.length; k++) {
        const L = m.opts[k];
        if (L.body && !L.needImg && !opts.forceImages) continue;   // real text option: keep as text
        const nxt = m.opts[k + 1];
        const start = { page: L.page, y: L.body ? L.mTop - 2 : L.mBottom + 1.5 };
        let end;
        if (nxt)         end = { page: nxt.page, y: nxt.mTop - 2 };
        else if (m.next) end = { page: m.next.page, y: m.next.top - 2 };
        else             end = { page: L.page, y: Infinity };
        const x0 = L.body ? L.mRight + 2 : L.mRight + 3;
        const img = await crop(start, end, x0);
        if (q.options[k]) q.options[k].img = img;
      }
    } catch (err) { console.warn('[ExamPrep] image capture failed for Q' + q.id, err); }
    done++;
    if (onProgress) onProgress(done, todo.length, 'Capturing');
  }
  for (const q of questions) delete q._meta;
  cache.forEach(v => v.canvas.width = 0);
}

async function parsePDF(file, opts = {}, onProgress) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const lines = await extractLines(pdf);
  const qs = parseQuestions(lines, opts);
  await captureImages(pdf, qs, lines.pageSegs, onProgress, opts);
  return qs;
}

/* ════════════════════════════════════════════════════════════════════════
   IMAGE STORE  (IndexedDB — images are too big for localStorage)
   ════════════════════════════════════════════════════════════════════════ */
let imgStore = { fileName: '', map: {} };

function idbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('examprep_imgs', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbSet(key, val) {
  try {
    const db = await idbOpen();
    await new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(val, key);
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
  } catch (e) { console.warn('IndexedDB save failed', e); }
}
async function idbGet(key) {
  try {
    const db = await idbOpen();
    return await new Promise((res, rej) => {
      const r = db.transaction('kv').objectStore('kv').get(key);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  } catch (e) { return null; }
}

function buildImgStore(questions, fileName) {
  const map = {};
  for (const q of questions) {
    if (!q.imageMode && !q.stemImageMode) continue;
    map[q.id] = { s: q.stemImg || null, o: q.options.map(o => o.img || null) };
  }
  return { fileName, map };
}
function applyImgStore(list) {
  if (!list || !imgStore.map) return;
  for (const q of list) {
    const e = imgStore.map[q.id];
    if ((!q.imageMode && !q.stemImageMode) || !e) continue;
    q.stemImg = e.s;
    q.options.forEach((o, i) => { o.img = e.o[i] || null; });
  }
}
function slimQuestion(q) {
  const c = { ...q };
  delete c.stemImg;
  c.options = q.options.map(o => ({ letter: o.letter, text: o.text }));
  return c;
}
function getQImgs(item) {
  if (!item.imageMode || !imgStore || imgStore.fileName !== item.fileName) return null;
  return imgStore.map[item.originalId] || null;
}
function imgTag(im, zoom, alt) {
  if (!im) return '';
  const img = `<img src="${im.u}" alt="${escapeHtml(alt || t('img.question'))}" draggable="false" class="q-img${zoom ? ' q-img--zoom' : ''}" style="width:${Math.round(im.w * 1.35)}px">`;
  if (!zoom) return img;
  return `<button type="button" class="q-img-btn" onclick="zoomImg(this.querySelector('img'), this)" aria-label="${escapeHtml(t('img.enlarge'))}">${img}</button>`;
}
// Tap the question picture to view it larger (handy on phones). Tap again to close.
function zoomImg(el, opener) {
  const o = document.createElement('div');
  o.className = 'zoom';
  o.setAttribute('role', 'dialog');
  o.setAttribute('aria-modal', 'true');
  o.setAttribute('aria-label', t('img.question'));
  o.tabIndex = -1;
  const i = document.createElement('img');
  i.src = el.src;
  i.alt = el.alt || '';
  i.onload = () => { i.style.width = Math.min(window.innerWidth * 0.94, i.naturalWidth * 1.6) + 'px'; };
  o.appendChild(i);
  const close = () => { o.remove(); document.removeEventListener('keydown', esc); if (opener) opener.focus(); };
  function esc(e) { if (e.key === 'Escape') close(); }
  o.onclick = close;
  document.addEventListener('keydown', esc);
  document.body.appendChild(o);
  o.focus();
}
function stemHtml(q) { return q.stemImg ? imgTag(q.stemImg, true) : escapeHtml(q.question); }
function optHtml(o) {
  if (o.img) return imgTag(o.img, false, t('img.option', { l: o.letter }));
  return o.text ? escapeHtml(o.text) : `<span class="muted">${escapeHtml(t('opt.imgMissing'))}</span>`;
}

/* ════════════════════════════════════════════════════════════════════════
   ICONS  (inline SVG, Lucide-style outlines, ISC licence)
   ════════════════════════════════════════════════════════════════════════ */
const ICONS = {
  file:    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 13h8M8 17h5"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  sun:     '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon:    '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  upload:  '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  lock:    '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  check:   '<path d="M20 6 9 17l-5-5"/>',
  x:       '<path d="M18 6 6 18M6 6l12 12"/>',
  alert:   '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  left:    '<path d="m12 19-7-7 7-7M19 12H5"/>',
  right:   '<path d="M5 12h14M12 5l7 7-7 7"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  globe:   '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  eye:     '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff:  '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/>',
  flag:    '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7"/>',
  image:   '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  inbox:   '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  trash:   '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
};
function icon(name, cls = '') {
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
}

/* ════════════════════════════════════════════════════════════════════════
   APP STATE
   ════════════════════════════════════════════════════════════════════════ */
// localStorage can throw (private mode, blocked storage): never let settings break the app.
function prefGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function prefSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }

function initialTheme() {
  const saved = prefGet('examprep_theme');
  if (saved === 'dark' || saved === 'light') return saved;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

let state = {
  view: 'upload',
  theme: initialTheme(),
  questions: [],
  fileName: '',
  quizQuestions: [],
  currentIdx: 0,
  userAnswers: {},
  quizRange: { from: 1, to: 50 },
  startTime: null,
  historyList: getHistory(),
  reviewData: null,
  loading: false,
  loadingText: '',
  parseError: null,
  discardedCount: 0,
  discardedItems: [],
  showSkippedLog: false,
  sourceFormat: '',
  pasteOpen: false,
  forceImages: prefGet('examprep_force_images') === '1',
};

const draft = getDraft();
if (draft && draft.quizQuestions && draft.quizQuestions.length > 0) {
  state = { ...state, ...draft, view: 'quiz' };
}

/* ════════════════════════════════════════════════════════════════════════
   RENDER
   ════════════════════════════════════════════════════════════════════════ */
// Official profiles (also in index.html sameAs and tools/build-pages.mjs).
const SOCIAL = [
  { name: 'Instagram', url: 'https://www.instagram.com/exam.preparation.studio/' },
  { name: 'YouTube', url: 'https://www.youtube.com/@exampreparationstudio' },
];
const GITHUB_URL = 'https://github.com/velieviemil/Exam-preparation-studio';

// Problem reports are emailed to REPORT_EMAIL.
// Preferred: Web3Forms (web3forms.com, free, 250 reports/month). Put the access key
// they email you in WEB3FORMS_KEY: it is public by design, safe to keep in this file.
// While WEB3FORMS_KEY is empty, the older FormSubmit service is used instead.
const REPORT_EMAIL = 'exampreparationstudio@gmail.com';
const WEB3FORMS_KEY = 'ac1796d7-6368-414f-87d3-acc6cab75fe5';
const REPORT_ENDPOINT = WEB3FORMS_KEY
  ? 'https://api.web3forms.com/submit'
  : 'https://formsubmit.co/ajax/' + REPORT_EMAIL;
let report = { email: '', msg: '', status: 'idle', error: '' };   // idle | sending | sent | failed

// Guide pages (static) built by tools/build-pages.mjs from _pages/. One list per language.
const GUIDES = {
  az: { index: 'beledci/', items: [
    { path: 'beledci/sinaq-imtahanina-hazirliq/', title: 'Test imtahanına necə hazırlaşmaq olar', text: 'Test bazasını hissələrə bölmək, hər gün 50 sualla məşq etmək və səhvləri düzgün təkrarlamaq üçün sadə plan.' },
    { path: 'beledci/test-bazasini-sinaqa-cevirmek/', title: 'Test bazası PDF-ini sınağa necə çevirmək olar', text: 'PDF-i açmaqdan nəticələri yoxlamağa qədər addım-addım təlimat, telefonda və kompüterdə.' },
    { path: 'beledci/pdf-formati-ve-problemler/', title: 'PDF formatı: tez-tez rast gəlinən problemlər', text: '√ işarəsi tapılmırsa, düsturlar boş görünürsə və ya sual buraxılıbsa nə etməli.' },
  ] },
  ru: { index: 'ru/rukovodstva/', items: [
    { path: 'ru/rukovodstva/podgotovka-k-testovomu-ekzamenu/', title: 'Как подготовиться к тестовому экзамену', text: 'Простой план: разделить тестовую базу на части, решать по 50 вопросов в день и правильно повторять ошибки.' },
    { path: 'ru/rukovodstva/kak-prevratit-testovuyu-bazu-v-test/', title: 'Как превратить тестовую базу в PDF в пробный тест', text: 'Пошаговая инструкция от открытия PDF до разбора результатов, на телефоне и компьютере.' },
    { path: 'ru/rukovodstva/format-pdf-i-problemy/', title: 'Формат PDF: частые проблемы', text: 'Что делать, если не находится √, формулы пустые или вопрос пропущен.' },
  ] },
  en: { index: 'en/guides/', items: [
    { path: 'en/guides/how-to-prepare-for-a-test-exam/', title: 'How to prepare for a university exam', text: 'A simple plan: split your questions into ranges, practise 50 questions a day and review your mistakes the right way.' },
    { path: 'en/guides/turn-a-test-bank-pdf-into-a-quiz/', title: 'How to turn your questions into a practice test', text: 'Step-by-step: from your file (PDF, Word, Excel or pasted text) to reviewing your results, on phone and computer.' },
    { path: 'en/guides/pdf-format-and-common-problems/', title: 'PDF format: common problems', text: 'What to do if the √ isn\'t found, formulas look empty or a question was skipped.' },
  ] },
};
const guidesFor = () => GUIDES[LANG] || GUIDES.az;
const INFO_PAGES = {
  az: { privacy: 'mexfilik-siyaseti/', terms: 'istifade-sertleri/', contact: 'elaqe/' },
  ru: { privacy: 'ru/konfidencialnost/', terms: 'ru/usloviya/', contact: 'ru/kontakty/' },
  en: { privacy: 'en/privacy/', terms: 'en/terms/', contact: 'en/contact/' },
};
// While a PDF is loaded, content pages open in a new tab so the loaded test isn't lost.
const keepOpen = () => state.questions.length > 0 ? ' target="_blank" rel="noopener"' : '';

function adSlot(name) {
  return typeof adSlotHtml === 'function' ? adSlotHtml(name, escapeHtml(t('ad.label'))) : '';
}

function activeTab() {
  return { upload: 'upload', setup: 'setup', history: 'history', review: 'history' }[state.view] || '';
}

function navItems() {
  return [
    { view: 'upload',  icon: 'file',    label: t('nav.pdf') },
    { view: 'setup',   icon: 'sliders', label: t('nav.setup') },
    { view: 'history', icon: 'history', label: t('nav.history') },
  ];
}

function render() {
  const root = document.documentElement;
  root.classList.toggle('dark', state.theme === 'dark');
  root.lang = LANG;
  document.body.dataset.view = state.loading ? 'loading' : state.view;

  const tab = activeTab();
  const items = navItems();
  const tabLink = (it, cls) => `
    <button type="button" class="${cls}" onclick="setView('${it.view}')" ${tab === it.view ? 'aria-current="page"' : ''}>
      ${icon(it.icon)}<span>${escapeHtml(it.label)}</span>
    </button>`;

  const app = document.getElementById('app');
  app.innerHTML = `
    <header class="topbar">
      <div class="topbar__inner">
        <a class="brand" href="./" onclick="setView('upload'); return false;">
          <img class="brand__mark" src="./icon/icon-64.png" width="32" height="32" alt="">
          <span class="brand__name">Exam Preparation <span>Studio</span></span>
          <span class="brand__ver" title="${escapeHtml(t('ui.version'))}">v${APP_VERSION}</span>
        </a>
        <nav class="tabs" aria-label="${escapeHtml(t('nav.main'))}">
          ${items.map(it => tabLink(it, 'tab')).join('')}
        </nav>
        <div class="tools">
          <div class="lang" id="lang">
            <button type="button" class="lang__btn" id="lang-btn" onclick="toggleLangMenu()" aria-haspopup="menu" aria-expanded="false" aria-controls="lang-menu" aria-label="${escapeHtml(t('ui.language'))}: ${escapeHtml(LANGS[LANG].label)}">
              ${icon('globe')}<span class="lang__current">${LANGS[LANG].short}</span>${icon('chevron', 'lang__chev')}
            </button>
            <div class="lang__menu" id="lang-menu" role="menu" hidden>
              ${Object.entries(LANGS).map(([k, v]) => `
                <button type="button" role="menuitemradio" aria-checked="${k === LANG}" class="lang__item" lang="${k}" onclick="pickLang('${k}')">
                  <span class="lang__code">${v.short}</span><span class="lang__name">${escapeHtml(v.label)}</span>${k === LANG ? icon('check', 'lang__tick') : ''}
                </button>`).join('')}
            </div>
          </div>
          <button type="button" class="icon-btn" onclick="toggleTheme()" aria-label="${escapeHtml(state.theme === 'dark' ? t('ui.toLight') : t('ui.toDark'))}">
            ${icon(state.theme === 'dark' ? 'sun' : 'moon')}
          </button>
        </div>
      </div>
    </header>
    <main id="main" class="page">
      ${state.loading            ? renderLoading()  :
        state.view === 'upload'  ? renderUpload()   :
        state.view === 'setup'   ? renderSetup()    :
        state.view === 'quiz'    ? renderQuiz()     :
        state.view === 'results' ? renderResults()  :
        state.view === 'history' ? renderHistory()  :
        state.view === 'review'  ? renderReview()   : ''}
    </main>
    <nav class="bottom-nav" aria-label="${escapeHtml(t('nav.main'))}">
      ${items.map(it => tabLink(it, 'bottom-nav__item')).join('')}
    </nav>
  `;
  attachEventListeners();
  if (typeof fillAdSlots === 'function') fillAdSlots();
}

function card(inner, extra = '') {
  return `<section class="card ${extra}">${inner}</section>`;
}

function notice(type, html) {
  const ic = type === 'warn' ? 'alert' : type === 'error' ? 'alert' : 'check';
  return `<div class="notice notice--${type}">${icon(ic)}<div>${html}</div></div>`;
}

/* ───────────────────────── LOADING ───────────────────────── */
function renderLoading() {
  return `
    <div class="loading" role="status">
      <div class="spinner" aria-hidden="true"></div>
      <div id="loading-text">${escapeHtml(state.loadingText || t('loading.default'))}</div>
    </div>`;
}

/* ───────────────────────── UPLOAD ───────────────────────── */
function dropZone(compact) {
  const opts = t('sample.o');
  const sheet = compact ? '' : `
    <div class="drop__sheet" aria-hidden="true">
      <p class="drop__q"><span class="drop__num">1.</span>${escapeHtml(t('sample.q'))}</p>
      <ul class="drop__opts">
        ${opts.map((o, i) => `<li class="${i === 1 ? 'is-right' : ''}"><span class="drop__mk">${'ABCD'[i]})</span>${escapeHtml(o)}${i === 1 ? '<span class="drop__tick" aria-hidden="true">√</span>' : ''}</li>`).join('')}
      </ul>
    </div>`;
  const paste = state.pasteOpen ? `
    <div class="paste" id="paste-box">
      <label class="field__label" for="paste-text">${escapeHtml(t('paste.label'))}</label>
      <textarea class="input textarea paste__area" id="paste-text" rows="8" spellcheck="false"
        placeholder="${escapeHtml(t('paste.placeholder'))}" oninput="pasteText = this.value">${escapeHtml(pasteText)}</textarea>
      <div class="btn-row">
        <button type="button" class="btn btn--primary" onclick="handlePaste()">${escapeHtml(t('paste.go'))}</button>
        <button type="button" class="btn btn--ghost" onclick="togglePaste()">${escapeHtml(t('paste.cancel'))}</button>
      </div>
    </div>` : `
    <button type="button" class="link paste__open" onclick="togglePaste()" aria-expanded="false" aria-controls="paste-box">${icon('file')}${escapeHtml(t('paste.open'))}</button>`;
  return `
    <label id="drop-zone" class="drop${compact ? ' drop--compact' : ''}" for="pdf-input">
      ${sheet}
      <span class="drop__cta">
        ${icon('upload')}
        <span>
          <span class="drop__title">${compact ? escapeHtml(t('loaded.replace')) : `<span class="only-fine">${escapeHtml(t('drop.title'))}</span><span class="only-coarse">${escapeHtml(t('drop.titleTouch'))}</span>`}</span>
          <span class="drop__sub">${escapeHtml(t('drop.sub'))}</span>
        </span>
      </span>
    </label>
    <input type="file" accept="${ACCEPT_TYPES}" id="pdf-input" class="sr-only" aria-label="${escapeHtml(t('drop.label'))}">
    ${paste}
    ${compact && state.lastPdf ? `
    <label class="check">
      <input type="checkbox" id="force-img" ${state.forceImages ? 'checked' : ''} onchange="toggleForceImages(this.checked)">
      <span>${escapeHtml(t('force.label'))}</span>
    </label>` : ''}`;
}

function renderInfoPanel() {
  const steps = t('how.steps');
  const rules = t('format.rules');
  const faq = t('faq');
  return `
    <div class="panel">
      <section class="section" aria-labelledby="how-title">
        <h2 class="section__title" id="how-title">${escapeHtml(t('how.title'))}</h2>
        <ol class="steps">
          ${steps.map(([h, d]) => `<li class="step"><h3>${escapeHtml(h)}</h3><p>${escapeHtml(d)}</p></li>`).join('')}
        </ol>
      </section>

      ${adSlot('home')}

      <section class="section" aria-labelledby="format-title">
        <h2 class="section__title" id="format-title">${escapeHtml(t('format.title'))}</h2>
        <p class="muted format__lead">${escapeHtml(t('format.lead'))}</p>
        <details class="fold">
          <summary class="fold__sum">${escapeHtml(t('format.show', { n: t('format.items').length }))}${icon('chevron', 'fold__chev')}</summary>
          <div class="formats">
            ${t('format.items').map(([title, text, sample]) => `
              <figure class="format">
                <figcaption><span class="format__title">${escapeHtml(title)}</span><span class="muted small">${escapeHtml(text)}</span></figcaption>
                <pre>${sample}</pre>
              </figure>`).join('')}
          </div>
          <ul class="rules format__rules">${t('format.rules').map(r => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
        </details>
      </section>

      <section class="section byo" aria-labelledby="byo-title">
        ${icon('lock', 'byo__icon')}
        <div>
          <h2 class="section__title" id="byo-title">${escapeHtml(t('byo.title'))}</h2>
          <p>${escapeHtml(t('byo.text'))}</p>
        </div>
      </section>

      <section class="section" aria-labelledby="faq-title">
        <h2 class="section__title" id="faq-title">${escapeHtml(t('faq.title'))}</h2>
        <div class="faq">
          ${faq.map(([q, a]) => `<details><summary>${escapeHtml(q)}${icon('chevron')}</summary><p>${escapeHtml(a)}</p></details>`).join('')}
        </div>
      </section>

      <section class="section" aria-labelledby="guides-title">
        <div class="row-between section__headrow">
          <h2 class="section__title" id="guides-title">${escapeHtml(t('guides.title'))}</h2>
          <a class="link-more" href="./${guidesFor().index}"${keepOpen()}>${escapeHtml(t('guides.all'))}</a>
        </div>
        <ul class="guide-list">
          ${guidesFor().items.map(g => `<li><a class="guide-card" href="./${g.path}"${keepOpen()}>
            <h3 class="guide-card__title">${escapeHtml(g.title)}</h3>
            <span class="guide-card__text">${escapeHtml(g.text)}</span>
          </a></li>`).join('')}
        </ul>
      </section>

      ${renderReport()}

      <footer class="site-footer">
        <nav class="site-footer__links" aria-label="${escapeHtml(t('footer.guides'))}">
          <a href="./${guidesFor().index}"${keepOpen()}>${escapeHtml(t('footer.guides'))}</a>
          <a href="./${(INFO_PAGES[LANG] || INFO_PAGES.az).privacy}"${keepOpen()}>${escapeHtml(t('footer.privacy'))}</a>
          <a href="./${(INFO_PAGES[LANG] || INFO_PAGES.az).terms}"${keepOpen()}>${escapeHtml(t('footer.terms'))}</a>
          <a href="./${(INFO_PAGES[LANG] || INFO_PAGES.az).contact}"${keepOpen()}>${escapeHtml(t('footer.contact'))}</a>
          ${SOCIAL.map(s => `<a href="${s.url}" rel="me noopener" target="_blank">${s.name}</a>`).join('')}
        </nav>
        <span>${escapeHtml(t('footer.made'))}</span>
        <span><a href="#report">${escapeHtml(t('report.title'))}</a> · <a href="${GITHUB_URL}" rel="noopener" target="_blank">${escapeHtml(t('footer.source'))}</a> · v${APP_VERSION}</span>
      </footer>
    </div>`;
}

// Words like "PDF-ini" must not break at the hyphen in big headings.
function keepHyphenated(html) { return html.replace(/(\S+-\S+)/g, '<span class="nowrap">$1</span>'); }

function renderReport() {
  if (report.status === 'sent') {
    return `
      <section class="section report" id="report" aria-labelledby="report-title">
        <h2 class="section__title" id="report-title">${escapeHtml(t('report.title'))}</h2>
        ${notice('info', escapeHtml(t('report.sent')))}
        <button type="button" class="btn btn--secondary report__again" onclick="resetReport()">${escapeHtml(t('report.another'))}</button>
      </section>`;
  }
  const sending = report.status === 'sending';
  return `
    <section class="section report" id="report" aria-labelledby="report-title">
      <div class="report__intro">
        <h2 class="section__title" id="report-title">${escapeHtml(t('report.title'))}</h2>
        <p class="muted">${escapeHtml(t('report.lead'))}</p>
      </div>
      <form class="report__form" onsubmit="sendReport(event)" novalidate>
        <div class="field field--tight">
          <label class="field__label" for="report-email">${escapeHtml(t('report.email'))}</label>
          <input class="input" type="email" id="report-email" name="email" autocomplete="email" inputmode="email" required maxlength="200"
            value="${escapeHtml(report.email)}" oninput="reportInput('email', this.value)" aria-describedby="report-email-hint">
          <span class="field__hint" id="report-email-hint">${escapeHtml(t('report.emailHint'))}</span>
        </div>
        <div class="field field--tight">
          <label class="field__label" for="report-msg">${escapeHtml(t('report.msg'))}</label>
          <textarea class="input textarea" id="report-msg" name="message" rows="5" required maxlength="4000"
            placeholder="${escapeHtml(t('report.msgPh'))}" oninput="reportInput('msg', this.value)">${escapeHtml(report.msg)}</textarea>
        </div>
        <input type="text" name="_honey" id="report-honey" class="sr-only" tabindex="-1" autocomplete="off" aria-hidden="true">
        <div id="report-status" aria-live="polite">${report.error ? notice('error', escapeHtml(report.error)) : ''}${report.status === 'failed' && report.mailto ? `<a class="btn btn--secondary report__mail" href="${escapeHtml(report.mailto)}">${escapeHtml(t('report.mailBtn'))}</a>` : ''}</div>
        <p class="muted small">${escapeHtml(t('report.privacy'))}</p>
        <button type="submit" class="btn btn--primary report__send" ${sending ? 'disabled' : ''}>
          ${sending ? `<span class="spinner spinner--sm" aria-hidden="true"></span>${escapeHtml(t('report.sending'))}` : escapeHtml(t('report.send'))}
        </button>
      </form>
    </section>`;
}

function reportInput(field, value) {
  report[field] = value;
  if (report.error) { report.error = ''; const st = document.getElementById('report-status'); if (st) st.innerHTML = ''; }
}

function rerenderReport() {
  const el = document.getElementById('report');
  if (!el) return;
  el.outerHTML = renderReport();
}

function resetReport() {
  report = { email: report.email, msg: '', status: 'idle', error: '' };
  rerenderReport();
  const m = document.getElementById('report-msg'); if (m) m.focus();
}

async function sendReport(e) {
  e.preventDefault();
  if (report.status === 'sending') return;
  const email = report.email.trim(), msg = report.msg.trim();
  const showError = (text, focusId) => {
    report.error = text; rerenderReport();
    const f = document.getElementById(focusId); if (f) f.focus();
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return showError(t('report.badEmail'), 'report-email');
  if (msg.length < 10) return showError(t('report.short'), 'report-msg');

  // Bots fill the hidden field; pretend it worked and send nothing.
  if (document.getElementById('report-honey')?.value) { report = { ...report, msg: '', status: 'sent', error: '' }; rerenderReport(); return; }

  report.status = 'sending'; report.error = ''; report.mailto = ''; rerenderReport();
  try {
    // Never wait forever: give up after 20 s and offer the email app instead.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const res = await fetch(REPORT_ENDPOINT, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        ...(WEB3FORMS_KEY
          ? { access_key: WEB3FORMS_KEY, subject: 'Exam Preparation Studio: problem report', from_name: 'Exam Preparation Studio', replyto: email }
          : { _subject: 'Exam Preparation Studio: problem report', _replyto: email, _template: 'table' }),
        email,
        message: msg,
        version: APP_VERSION,
        language: LANG,
        page: location.origin + location.pathname,
        browser: navigator.userAgent,
        screen: `${window.innerWidth}×${window.innerHeight}`,
      }),
    });
    clearTimeout(timer);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || String(data.success) !== 'true') throw new Error(data.message || res.status);
    report = { email, msg: '', status: 'sent', error: '' };
  } catch (err) {
    console.warn('Report failed', err);
    report.status = 'failed';
    report.error = t('report.failed', { email: REPORT_EMAIL });
    report.mailto = 'mailto:' + REPORT_EMAIL
      + '?subject=' + encodeURIComponent('Exam Preparation Studio: problem report')
      + '&body=' + encodeURIComponent(`${msg}\n\n—\nFrom: ${email}\nVersion: ${APP_VERSION}\nLanguage: ${LANG}\nBrowser: ${navigator.userAgent}`);
  }
  rerenderReport();
}

function renderUpload() {
  const hasQ = state.questions.length > 0;
  const errorHtml = state.parseError ? notice('warn', escapeHtml(state.parseError)) : '';

  if (!hasQ) {
    return `
      <section class="hero">
        <div class="hero__text">
          <h1 class="hero__title">${keepHyphenated(escapeHtml(t('hero.title')))}</h1>
          <p class="hero__lead">${escapeHtml(t('hero.lead')).replace('• / √', '<span class="nowrap">• / √</span>')}</p>
          <label class="btn btn--primary btn--lg hero__cta" for="pdf-input">${icon('upload')}${escapeHtml(t('hero.cta'))}</label>
          <p class="hero__note">${icon('lock')}${escapeHtml(t('hero.note'))}</p>
        </div>
        <div class="hero__drop">
          ${dropZone(false)}
          ${errorHtml}
        </div>
      </section>
      ${renderInfoPanel()}`;
  }

  const mcqCount = state.questions.filter(q => q.type === 'mcq').length;
  const noCheckCount = state.questions.filter(q => q.noCheckmark).length;

  const previewText = state.questions.slice(0, 6).map(q => {
    const warn = q.noCheckmark ? `  (${t('loaded.fallback')})` : '';
    const optLines = q.options.map(o => `  ${o.letter === q.answer ? '√' : '•'} [${o.letter}] ${o.text || (o.img ? t('loaded.picture') : t('loaded.empty'))}`).join('\n');
    return `${q.id}. ${q.question}\n${optLines}\n  ${t('loaded.correct')}: ${q.answer}${warn}`;
  }).join('\n\n') + (state.questions.length > 6 ? `\n\n${t('loaded.more', { n: state.questions.length - 6 })}` : '');

  const pictureHtml = (() => {
    const iq = state.questions.find(q => (q.imageMode || q.stemImageMode) && (q.stemImg || q.options.some(o => o.img)));
    if (!iq) return '';
    const n = state.questions.filter(q => q.imageMode || q.stemImageMode).length;
    return `
      <div class="pic-preview">
        <h3 class="subhead">${icon('image')}${escapeHtml(t('loaded.pictureTitle', { id: iq.id, n }))}</h3>
        <div class="pic-preview__list">
          ${iq.stemImg ? `<div>${imgTag(iq.stemImg)}</div>` : ''}
          ${iq.options.map(o => `<div class="pic-opt ${o.letter === iq.answer ? 'is-right' : ''}"><span class="pic-opt__key">${o.letter}</span>${o.img ? imgTag(o.img) : `<span>${escapeHtml(o.text) || escapeHtml(t('loaded.noPicture'))}</span>`}</div>`).join('')}
        </div>
      </div>`;
  })();

  const loadedCard = card(`
    <div class="card__head">
      <div class="min-0">
        <h1 class="card__title file-name">${icon('file')}<span>${escapeHtml(state.fileName)}</span></h1>
        <ul class="facts">
          <li>${escapeHtml(t('loaded.count', { n: state.questions.length }))}</li>
          ${state.sourceFormat ? `<li>${escapeHtml(t('fmt.' + state.sourceFormat))}</li>` : ''}
          ${noCheckCount > 0
            ? `<li class="fact--warn">${icon('alert')}${escapeHtml(t('loaded.noCheck', { n: noCheckCount }))}</li>`
            : `<li class="fact--ok">${icon('check')}${escapeHtml(t('loaded.allAnswers'))}</li>`}
          ${state.discardedCount > 0 ? `<li><button type="button" class="link" onclick="toggleSkippedLog()">${escapeHtml(t('loaded.skipped', { n: state.discardedCount }))}</button></li>` : ''}
        </ul>
      </div>
      <button type="button" class="btn btn--primary" onclick="setView('setup')">${escapeHtml(t('loaded.next'))}${icon('right')}</button>
    </div>
    <h2 class="subhead">${escapeHtml(t('loaded.preview'))}</h2>
    <pre class="preview">${escapeHtml(previewText)}</pre>
    ${pictureHtml}
  `);

  const skippedCard = state.discardedItems.length > 0 ? card(`
    <button type="button" class="disclosure" onclick="toggleSkippedLog()" aria-expanded="${state.showSkippedLog}">
      <span>
        <span class="card__title card__title--sm">${escapeHtml(t('skipped.title', { n: state.discardedItems.length }))}</span>
        <span class="muted small">${escapeHtml(t('skipped.desc'))}</span>
      </span>
      <span class="disclosure__btn">${escapeHtml(state.showSkippedLog ? t('skipped.hide') : t('skipped.show'))}${icon('chevron', state.showSkippedLog ? 'flip' : '')}</span>
    </button>
    ${state.showSkippedLog ? `
      <pre class="preview preview--tall">${escapeHtml(
        state.discardedItems.map(d =>
          `#${d.id} (${t('skipped.found', { n: d.optionCount })})\n"${d.question.slice(0, 160)}${d.question.length > 160 ? '…' : ''}"` +
          (d.options.length > 0 ? '\n  ' + d.options.map(o => `• ${o}`).join('\n  ') : '')
        ).join('\n\n')
      )}</pre>
      <p class="muted small">${escapeHtml(t('skipped.tip'))}</p>
    ` : ''}
  `) : '';

  const replaceCard = card(dropZone(true) + errorHtml, 'card--quiet');

  return `<div class="stack">${loadedCard}${skippedCard}${replaceCard}</div>${renderInfoPanel()}`;
}

/* ───────────────────────── SETUP ───────────────────────── */
function renderSetup() {
  const total = state.questions.length;
  if (total === 0) {
    return card(`
      <div class="empty">
        ${icon('file', 'empty__icon')}
        <p class="empty__title">${escapeHtml(t('setup.empty'))}</p>
        <button type="button" class="btn btn--primary" onclick="setView('upload')">${icon('upload')}${escapeHtml(t('hist.emptyCta'))}</button>
      </div>`) + renderDraftCard();
  }
  const from  = state.quizRange.from;
  const to    = state.quizRange.to;
  const count = Math.max(0, to - from + 1);
  const quizCount = Math.min(50, total);
  const valid = count >= quizCount && from >= 1 && to <= total && from <= to;

  const numInput = (id, val, extra = '') =>
    `<input class="input" type="number" inputmode="numeric" id="${id}" value="${val}" min="1" max="${total}" oninput="updateRange()" ${extra}>`;

  const setupCard = card(`
    <h1 class="card__title">${escapeHtml(t('setup.title'))}</h1>
    <p class="muted">${t('setup.available', { n: total, file: escapeHtml(state.fileName) })}</p>

    <div class="field">
      <label class="field__label" for="quiz-count">${escapeHtml(t('setup.count'))}</label>
      ${numInput('quiz-count', quizCount)}
    </div>

    <fieldset class="field">
      <legend class="field__label">${escapeHtml(t('setup.range'))}</legend>
      <div class="grid-2">
        <div>
          <label class="field__sub" for="range-from">${escapeHtml(t('setup.from'))}</label>
          ${numInput('range-from', from)}
        </div>
        <div>
          <label class="field__sub" for="range-to">${escapeHtml(t('setup.to'))}</label>
          ${numInput('range-to', to)}
        </div>
      </div>
    </fieldset>

    <div id="range-status" aria-live="polite">${rangeStatusHtml(count, quizCount)}</div>

    <div class="card__foot">
      <p class="muted small">${escapeHtml(t('setup.hint'))}</p>
      <button type="button" id="start-quiz-btn" class="btn btn--primary btn--lg" ${valid ? '' : 'disabled'} onclick="startQuiz()">
        ${escapeHtml(t('setup.start'))}${icon('right')}
      </button>
    </div>
  `);

  return `<div class="stack">${setupCard}${renderDraftCard()}</div>`;
}

function renderDraftCard() {
  const d = getDraft();
  if (!(d && d.quizQuestions)) return '';
  return card(`
    <div class="row-between">
      <div>
        <h2 class="card__title card__title--sm">${escapeHtml(t('draft.title'))}</h2>
        <p class="muted small">${escapeHtml(t('draft.desc'))}</p>
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn--secondary btn--sm" onclick="resumeDraft()">${escapeHtml(t('draft.resume'))}</button>
        <button type="button" class="btn btn--danger btn--sm" onclick="discardDraft()">${escapeHtml(t('draft.discard'))}</button>
      </div>
    </div>
  `, 'card--quiet');
}

function rangeStatusHtml(count, quizCount = 50) {
  if (!Number.isInteger(count) || !Number.isInteger(quizCount) ||
      count < 1 || quizCount < 1) {
    return '';
  }
  if (count < quizCount) return notice('warn', escapeHtml(t('range.min', { q: quizCount, c: count })));
  if (count === quizCount) return notice('info', escapeHtml(t('range.exact', { q: quizCount })));
  return notice('info', escapeHtml(t('range.more', { q: quizCount, c: count })));
}

/* ───────────────────────── QUIZ ───────────────────────── */
function renderQuiz() {
  const q = state.quizQuestions[state.currentIdx];
  if (!q) return card(`<p class="empty">${escapeHtml(t('quiz.none'))}</p>`);

  const total    = state.quizQuestions.length;
  const answered = Object.keys(state.userAnswers).length;
  const pct      = Math.round(((state.currentIdx + 1) / total) * 100);
  const userAns  = state.userAnswers[state.currentIdx] || '';
  const answerRevealed = !!state.revealedAnswers?.[q.id];
  const isLast = state.currentIdx === total - 1;

  return card(`
    <div class="quiz__top">
      <span class="chip">${escapeHtml(t('quiz.progress', { i: state.currentIdx + 1, n: total }))}</span>
      <span class="muted small">${escapeHtml(t('quiz.answered', { a: answered, r: total - answered }))}</span>
    </div>
    <div class="progress" role="progressbar" aria-valuemin="1" aria-valuemax="${total}" aria-valuenow="${state.currentIdx + 1}">
      <span style="width:${pct}%"></span>
    </div>
    <h1 class="quiz__stem">${stemHtml(q)}</h1>
    <div class="options" role="group" aria-label="${escapeHtml(t('quiz.options'))}">
      ${q.options.map(opt => {
        const right = answerRevealed && opt.letter === q.answer;
        const chosen = userAns === opt.letter;
        return `
        <button type="button" class="option${right ? ' is-right' : ''}${chosen ? ' is-chosen' : ''}" onclick="selectAnswer('${opt.letter}')" aria-pressed="${chosen}">
          <span class="option__key">${right ? icon('check') : opt.letter}</span>
          <span class="option__text">${optHtml(opt)}</span>
        </button>`;
      }).join('')}
    </div>

    <div class="quiz__aux">
      <button type="button" class="btn btn--ghost btn--sm" onclick="revealAnswer()" aria-pressed="${answerRevealed}">
        ${icon(answerRevealed ? 'eyeOff' : 'eye')}${escapeHtml(answerRevealed ? t('quiz.hide') : t('quiz.show'))}
      </button>
      <button type="button" class="btn btn--ghost btn--sm btn--warn-text" onclick="confirmFinish()">
        ${icon('flag')}${escapeHtml(t('quiz.finishExam'))}
      </button>
    </div>

    <div class="quiz-nav">
      <button type="button" class="btn btn--secondary" ${state.currentIdx === 0 ? 'disabled' : ''} onclick="navigate(-1)">
        ${icon('left')}${escapeHtml(t('quiz.prev'))}
      </button>
      <button type="button" class="btn btn--primary" onclick="navigate(1)">
        ${escapeHtml(isLast ? t('quiz.finish') : t('quiz.next'))}${icon(isLast ? 'flag' : 'right')}
      </button>
    </div>
  `, 'quiz');
}

function revealAnswer() {
  const q = state.quizQuestions[state.currentIdx];
  if (!q) return;
  if (!state.revealedAnswers) state.revealedAnswers = {};
  state.revealedAnswers[q.id] = !state.revealedAnswers[q.id];
  render();
}

/* ───────────────────────── RESULTS ───────────────────────── */
function gradeClass(pct) { return pct >= 70 ? 'good' : pct >= 50 ? 'mid' : 'low'; }

function scoreBlock(correct, total, pct, timeStr) {
  return `
    <div class="score score--${gradeClass(pct)}" style="--p:${pct}">
      <div class="score__ring"><span class="score__num">${pct}%</span><span class="score__label">${escapeHtml(t('res.score'))}</span></div>
    </div>
    <dl class="stats">
      <div class="stat stat--ok"><dt>${escapeHtml(t('res.correct'))}</dt><dd>${correct}</dd></div>
      <div class="stat stat--bad"><dt>${escapeHtml(t('res.wrong'))}</dt><dd>${total - correct}</dd></div>
      ${timeStr !== null ? `<div class="stat"><dt>${escapeHtml(t('res.time'))}</dt><dd>${escapeHtml(timeStr)}</dd></div>` : ''}
    </dl>`;
}

function resultList(items) {
  // CRUCIAL SORTING RULE: wrong answers first, correct answers after.
  // Mistakes stay open; correct answers fold away so the page stays short.
  const wrong = items.filter(i => !i.isCorrect);
  const right = items.filter(i => i.isCorrect);
  let html = '';
  if (wrong.length) {
    html += `<h2 class="list-head list-head--bad">${icon('x')}${escapeHtml(t('res.wrongHead', { n: wrong.length }))}</h2>`;
    html += wrong.map(renderResultItem).join('');
  }
  if (right.length) {
    const label = wrong.length ? t('res.rightHead', { n: right.length }) : t('res.allRight');
    html += `
      <details class="results__more">
        <summary class="list-head list-head--ok">${icon('check')}<span>${escapeHtml(label)}</span>${icon('chevron', 'results__chev')}</summary>
        ${right.map(renderResultItem).join('')}
      </details>`;
  }
  return html;
}

function renderResults() {
  const r       = state.reviewData || buildReviewData();
  const total   = r.items.length;
  const correct = r.items.filter(i => i.isCorrect).length;
  const pct     = Math.round((correct / total) * 100);
  const timeStr = r.duration ? formatDuration(r.duration) : '—';

  const summaryCard = card(`
    <h1 class="card__title center">${escapeHtml(t('res.title'))}</h1>
    ${scoreBlock(correct, total, pct, timeStr)}
    <div class="btn-row center">
      <button type="button" class="btn btn--secondary" onclick="setView('setup')">${escapeHtml(t('res.new'))}</button>
      <button type="button" class="btn btn--primary" onclick="setView('history')">${escapeHtml(t('res.history'))}</button>
    </div>
  `);

  return summaryCard + adSlot('results') + `<div class="results">${resultList(r.items)}</div>`;
}

function renderResultItem(item) {
  const ua = item.userAnswer || '';
  const ca = item.correctAnswer;
  const getOptionText = (letter) => {
    if (!letter || !item.options) return '';
    const option = item.options.find(opt => opt.letter === letter);
    return option ? ` — ${optHtml(option)}` : '';
  };
  const imgs = getQImgs(item);
  const optImgFor = (letter) => {
    if (!imgs || !letter) return '';
    const im = imgs.o[letter.charCodeAt(0) - 65];
    return im ? '<div class="answer__img">' + imgTag(im) + '</div>' : '';
  };
  return `
    <article class="result ${item.isCorrect ? 'result--ok' : 'result--bad'}">
      <div class="result__head">
        <span class="badge badge--${item.isCorrect ? 'ok' : 'bad'}">${icon(item.isCorrect ? 'check' : 'x')}${escapeHtml(item.isCorrect ? t('item.correct') : t('item.wrong'))}</span>
        <span class="muted small">${escapeHtml(t('item.q', { id: item.originalId }))}</span>
      </div>
      <div class="result__q">${imgs && imgs.s ? imgTag(imgs.s) : escapeHtml(item.question)}</div>
      <div class="answer">
        <span class="answer__label">${escapeHtml(t('item.your'))}</span>
        <span>${ua ? escapeHtml(ua) + getOptionText(ua) : `<span class="muted">${escapeHtml(t('item.none'))}</span>`}</span>
        ${optImgFor(ua)}
      </div>
      ${!item.isCorrect ? `
      <div class="answer answer--right">
        <span class="answer__label">${escapeHtml(t('item.right'))}</span>
        <span>${escapeHtml(ca)}${getOptionText(item.correctAnswer)}</span>
        ${optImgFor(item.correctAnswer)}
      </div>` : ''}
    </article>
  `;
}

/* ───────────────────────── HISTORY ───────────────────────── */
function renderHistory() {
  const h = state.historyList;
  if (h.length === 0) return card(`
    <h1 class="card__title">${escapeHtml(t('hist.title'))}</h1>
    <div class="empty">
      ${icon('inbox', 'empty__icon')}
      <p class="empty__title">${escapeHtml(t('hist.emptyTitle'))}</p>
      <p class="muted">${escapeHtml(t('hist.emptyDesc'))}</p>
      <button type="button" class="btn btn--primary" onclick="setView('upload')">${icon('upload')}${escapeHtml(t('hist.emptyCta'))}</button>
    </div>
  `);

  const items = h.slice().reverse().map((item, i) => {
    const idx = h.length - 1 - i;
    return `
      <li>
        <button type="button" class="history-item" onclick="reviewHistory(${idx})">
          <span class="min-0">
            <span class="history-item__title">${escapeHtml(t('hist.range', { f: item.range.from, t: item.range.to }))}</span>
            <span class="muted small">${escapeHtml(new Date(item.date).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }))}, ${escapeHtml(t('hist.count', { n: item.items.length }))}</span>
          </span>
          <span class="history-item__score grade--${gradeClass(item.pct)}">
            <span class="history-item__pct">${item.pct}%</span>
            <span class="muted small">${item.correct}/${item.items.length}</span>
          </span>
        </button>
      </li>`;
  }).join('');

  return card(`
    <div class="row-between card__headrow">
      <h1 class="card__title">${escapeHtml(t('hist.title'))}</h1>
      <button type="button" class="btn btn--danger btn--sm" onclick="clearHistory()">${icon('trash')}${escapeHtml(t('hist.clear'))}</button>
    </div>
    <ul class="history">${items}</ul>
  `);
}

/* ───────────────────────── REVIEW ───────────────────────── */
function renderReview() {
  const r = state.reviewData;
  if (!r) return '';
  const total   = r.items.length;
  const correct = r.items.filter(i => i.isCorrect).length;
  const pct     = Math.round((correct / total) * 100);
  const date    = new Date(r.date).toLocaleDateString(locale(), { dateStyle: 'medium' });

  const headerCard = card(`
    <div class="row-between card__headrow">
      <div class="min-0">
        <h1 class="card__title">${escapeHtml(t('review.title', { date }))}</h1>
        <p class="muted small">${escapeHtml(t('review.meta', { f: r.range.from, t: r.range.to, c: correct, n: total, p: pct }))}</p>
      </div>
      <button type="button" class="btn btn--secondary btn--sm" onclick="setView('history')">${icon('left')}${escapeHtml(t('review.back'))}</button>
    </div>
    ${scoreBlock(correct, total, pct, r.duration ? formatDuration(r.duration) : null)}
  `);

  return headerCard + `<div class="results">${resultList(r.items)}</div>`;
}

/* ════════════════════════════════════════════════════════════════════════
   ACTIONS
   ════════════════════════════════════════════════════════════════════════ */
function clearToasts() {
  const wrap = document.getElementById('toasts');
  if (wrap) wrap.textContent = '';
}

function setView(v) {
  const changed = state.view !== v;
  if (changed) clearToasts();
  state.view = v;
  render();
  if (changed) window.scrollTo(0, 0);
}

function changeLang(l) {
  setLang(l);
  render();
}

/* Language menu: the whole pill opens it; arrows move, Esc / outside tap closes. */
function langMenuOpen() { const m = document.getElementById('lang-menu'); return !!(m && !m.hidden); }
function toggleLangMenu(force) {
  const m = document.getElementById('lang-menu'), b = document.getElementById('lang-btn');
  if (!m || !b) return;
  const open = force !== undefined ? force : m.hidden;
  m.hidden = !open;
  b.setAttribute('aria-expanded', String(open));
  if (open) (m.querySelector('[aria-checked="true"]') || m.querySelector('button')).focus();
}
function pickLang(l) {
  toggleLangMenu(false);
  if (l !== LANG) changeLang(l);
  const b = document.getElementById('lang-btn'); if (b) b.focus();
}
document.addEventListener('click', e => {
  if (langMenuOpen() && !e.target.closest('#lang')) toggleLangMenu(false);
});
document.addEventListener('keydown', e => {
  if (!langMenuOpen()) return;
  const items = [...document.querySelectorAll('#lang-menu .lang__item')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); toggleLangMenu(false); document.getElementById('lang-btn').focus(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
  else if (e.key === 'ArrowUp')   { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  else if (e.key === 'Tab') toggleLangMenu(false);
}, true);

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  prefSet('examprep_theme', state.theme);
  render();
}

function toggleForceImages(v) {
  state.forceImages = !!v;
  prefSet('examprep_force_images', v ? '1' : '0');
  if (state.lastPdf) handleFile(state.lastPdf);   // read the same PDF again in the new mode
}

function toggleSkippedLog() {
  state.showSkippedLog = !state.showSkippedLog;
  render();
}

function attachEventListeners() {
  const fi = document.getElementById('pdf-input');
  if (fi) fi.addEventListener('change', e => handleFile(e.target.files[0]));

  const dz = document.getElementById('drop-zone');
  if (dz) {
    dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('is-over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('is-over'));
    dz.addEventListener('drop', e => {
      e.preventDefault();
      dz.classList.remove('is-over');
      if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
    });
  }
}

// Keyboard shortcuts during a quiz: ← → to move, A–E or 1–5 to answer.
document.addEventListener('keydown', e => {
  if (state.view !== 'quiz' || state.loading) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target && e.target.tagName) || '';
  if (/INPUT|TEXTAREA|SELECT/.test(tag) || document.querySelector('.zoom, .dialog') || langMenuOpen()) return;
  const q = state.quizQuestions[state.currentIdx];
  if (!q) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); navigate(1); return; }
  if (e.key === 'ArrowLeft')  { e.preventDefault(); navigate(-1); return; }
  const k = e.key.toUpperCase();
  let letter = null;
  if (/^[A-H]$/.test(k)) letter = k;
  else if (/^[1-8]$/.test(k)) letter = String.fromCharCode(64 + Number(k));
  if (letter && q.options.some(o => o.letter === letter)) { e.preventDefault(); selectAnswer(letter); }
});

const ACCEPT_TYPES = '.pdf,.docx,.xlsx,.csv,.tsv,.txt,.md,application/pdf,text/plain,text/csv';
const RX_SUPPORTED = /\.(pdf|docx|xlsx|csv|tsv|txt|md)$/i;

/* PDFs: the original • / √ parser always runs first and is used whenever it finds
   real √ answers. Only if it doesn't, the same extracted text is tried with the
   other formats (A) B) C) + answers, answer key, …) and the better result wins. */
async function parseAnyPDF(file, onProgress) {
  const qs = await parsePDF(file, { forceImages: state.forceImages }, onProgress);
  const answered = qs.filter(q => !q.noCheckmark).length;
  if (qs.length && answered >= qs.length * 0.5) { qs.format = 'checkmark'; return qs; }
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const lines = await extractLines(pdf);
  const alt = ImportFormats.parseText(lines.map(l => l.text).join('\n'));
  const altAnswered = ImportFormats.answeredCount(alt);
  if (alt.length && altAnswered > answered && altAnswered >= alt.length * 0.5) return alt;
  // Answers shown only by highlighting, bold or colour (also two-column pages).
  try {
    const marked = await ImportFormats.parseMarkedPDF(pdf);
    if (ImportFormats.answeredCount(marked) > Math.max(answered, altAnswered)) return marked;
  } catch (e) { console.warn('Marked-answer reader failed', e); }
  if (alt.length && (altAnswered > answered || (altAnswered === answered && alt.length > qs.length))) return alt;
  qs.format = 'checkmark';
  return qs;
}

async function handleFile(file) {
  if (!file) return;
  const name = file.name || '';
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(name);
  if (/\.(doc|xls|ppt|pptx|odt|ods)$/i.test(name)) { toast(t('err.oldOffice'), 'error'); return; }
  if (!isPdf && !RX_SUPPORTED.test(name) && !(file.type || '').startsWith('text/')) {
    toast(t('err.notSupported'), 'error'); return;
  }
  if (isPdf && !window.pdfjsLib) { toast(t('err.pdfLib'), 'error'); return; }
  state.lastPdf = isPdf ? file : null;

  state.loading = true;
  state.loadingText = t('loading.reading');
  state.parseError = null;
  render();
  try {
    const qs = isPdf
      ? await parseAnyPDF(file, (d, n, what) => {
          const el = document.getElementById('loading-text');
          if (el) el.textContent = what === 'Checking' ? t('loading.checking', { d, n }) : t('loading.capturing', { d, n });
        })
      : await ImportFormats.parseFile(file);
    await useQuestions(qs, name);
  } catch (e) {
    state.parseError = e.message === 'unsupported' ? t('err.notSupported') : t('err.parse', { m: e.message });
    state.loading = false;
    render();
  }
}

// Pasted text goes through the same format detection as files.
let pasteText = '';
async function handlePaste() {
  const text = (document.getElementById('paste-text') || {}).value || pasteText;
  pasteText = text;
  if (!text.trim()) { toast(t('paste.empty'), 'error'); return; }
  state.parseError = null;
  const qs = ImportFormats.parseText(text);
  await useQuestions(qs, t('paste.fileName'));
  if (qs.length) { pasteText = ''; state.pasteOpen = false; }
}
function togglePaste() {
  state.pasteOpen = !state.pasteOpen;
  render();
  if (state.pasteOpen) { const el = document.getElementById('paste-text'); if (el) el.focus(); }
}

async function useQuestions(qs, fileName) {
  if (!qs.length) {
    state.parseError = t('err.noQuestions');
    state.loading = false; render(); return;
  }
  state.questions        = qs;
  state.fileName         = fileName;
  state.sourceFormat     = qs.format || '';
  imgStore = buildImgStore(qs, fileName);
  await idbSet('imgs', imgStore);
  state.quizRange        = { from: 1, to: Math.min(50, qs.length) };
  state.discardedCount   = qs.discardedCount || 0;
  state.discardedItems   = qs.discardedItems || [];
  state.showSkippedLog   = false;
  state.loading          = false;
  state.view             = 'upload';
  toast(
    state.discardedCount > 0
      ? t('ok.parsedSkipped', { n: qs.length, s: state.discardedCount })
      : t('ok.parsed', { n: qs.length }),
    'success'
  );
  render();
  window.scrollTo(0, 0);
}

function updateRange() {
  const f = parseInt(document.getElementById('range-from')?.value);
  const tt = parseInt(document.getElementById('range-to')?.value);
  const quizCount = parseInt(document.getElementById('quiz-count')?.value || 50);

  const cnt = tt - f + 1;

  const valid =
    Number.isInteger(quizCount) &&
    quizCount >= 1 &&
    quizCount <= state.questions.length &&
    Number.isInteger(f) &&
    Number.isInteger(tt) &&
    f >= 1 &&
    tt <= state.questions.length &&
    f <= tt &&
    cnt >= quizCount;

  state.quizRange = { from: f, to: tt };

  const s = document.getElementById('range-status');
  if (s) {
    if (!Number.isInteger(f) || !Number.isInteger(tt)) {
      s.innerHTML = '';
    } else if (tt > state.questions.length) {
      s.innerHTML = notice('warn', escapeHtml(t('range.max', { n: state.questions.length })));
    } else if (f > tt) {
      s.innerHTML = notice('warn', escapeHtml(t('range.order')));
    } else {
      s.innerHTML = rangeStatusHtml(cnt, quizCount);
    }
  }

  const btn = document.getElementById('start-quiz-btn');
  if (btn) btn.disabled = !valid;
}

function startQuiz() {
  const from = Number(document.getElementById('range-from')?.value);
  const to = Number(document.getElementById('range-to')?.value);
  const quizCount = Number(document.getElementById('quiz-count')?.value);

  if (!Number.isInteger(quizCount) || quizCount < 1 || quizCount > state.questions.length) {
    toast(t('err.count'), 'error');
    return;
  }
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > state.questions.length || from > to) {
    toast(t('err.range'), 'error');
    return;
  }
  const rangeSize = to - from + 1;
  if (rangeSize < quizCount) {
    toast(t('err.rangeSmall', { q: quizCount }), 'error');
    return;
  }
  const pool = state.questions.filter(q => q.id >= from && q.id <= to);
  if (pool.length < quizCount) {
    toast(t('err.poolSmall', { p: pool.length, q: quizCount }), 'error');
    return;
  }

  state.quizQuestions = shuffle(pool).slice(0, quizCount);
  state.currentIdx  = 0;
  state.userAnswers = {};
  state.revealedAnswers = {};
  state.startTime   = Date.now();

  clearDraft();
  setView('quiz');
}

function navigate(dir) {
  const next = state.currentIdx + dir;
  if (next < 0) return;
  if (next >= state.quizQuestions.length) {
    confirmFinish();
    return;
  }
  state.currentIdx = next;
  persistDraft();
  render();
  const c = document.querySelector('.quiz');
  if (c && c.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
}

function selectAnswer(letter) {
  state.userAnswers[state.currentIdx] = letter;
  persistDraft();
  render();
}

function persistDraft() {
  saveDraft({
    quizQuestions: state.quizQuestions.map(slimQuestion),
    currentIdx:    state.currentIdx,
    userAnswers:   state.userAnswers,
    quizRange:     state.quizRange,
    startTime:     state.startTime,
    fileName:      state.fileName,
    questions:     state.questions.map(slimQuestion),
  });
}

// In-page confirmation dialog (native confirm() is ugly on phones and blocked in some frames).
function askConfirm(message, okLabel, danger) {
  return new Promise(resolve => {
    const prev = document.activeElement;
    const wrap = document.createElement('div');
    wrap.className = 'dialog';
    wrap.innerHTML = `
      <div class="dialog__box" role="alertdialog" aria-modal="true" aria-labelledby="dlg-msg">
        <p id="dlg-msg" class="dialog__msg"></p>
        <div class="dialog__actions">
          <button type="button" class="btn btn--secondary" data-v="0"></button>
          <button type="button" class="btn ${danger ? 'btn--danger-solid' : 'btn--primary'}" data-v="1"></button>
        </div>
      </div>`;
    wrap.querySelector('.dialog__msg').textContent = message;
    const [no, yes] = wrap.querySelectorAll('button');
    no.textContent = t('ui.cancel');
    yes.textContent = okLabel;
    const close = v => {
      document.removeEventListener('keydown', onKey, true);
      wrap.remove();
      if (prev && prev.focus) prev.focus();
      resolve(v);
    };
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); }
      if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === yes ? no : yes).focus(); }
    }
    no.onclick = () => close(false);
    yes.onclick = () => close(true);
    wrap.addEventListener('click', e => { if (e.target === wrap) close(false); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(wrap);
    yes.focus();
  });
}

async function confirmFinish() {
  const answered = Object.keys(state.userAnswers).length;
  const total = state.quizQuestions.length;
  if (answered < total) {
    if (!(await askConfirm(t('confirm.unanswered', { n: total - answered }), t('quiz.finishExam')))) return;
  }
  finishExam();
}

function finishExam() {
  const review = buildReviewData();
  const pct = Math.round((review.items.filter(i => i.isCorrect).length / review.items.length) * 100);
  const entry = {
    date: Date.now(),
    range: state.quizRange,
    items: review.items,
    correct: review.items.filter(i => i.isCorrect).length,
    pct,
    duration: review.duration,
  };
  const h = getHistory();
  h.push(entry);
  saveHistory(h);
  state.historyList = h;
  state.reviewData = review;
  clearDraft();
  setView('results');
}

function buildReviewData() {
  const duration = state.startTime
    ? Math.round((Date.now() - state.startTime) / 1000)
    : 0;

  const items = state.quizQuestions.map((q, i) => {
    const ua = state.userAnswers[i] || '';
    const ca = q.answer || '';
    const isCorrect =
      ua.trim().toLowerCase() === ca.trim().toLowerCase() &&
      ua.trim() !== '';
    return {
      originalId: q.id,
      question: q.question,
      userAnswer: ua,
      correctAnswer: ca,
      options: q.options,
      isCorrect,
      imageMode: !!(q.imageMode || q.stemImageMode),
      fileName: state.fileName
    };
  });

  return { items, duration, date: Date.now(), range: state.quizRange };
}

function reviewHistory(idx) {
  const item = state.historyList[idx];
  if (!item) return;
  state.reviewData = { items: item.items, date: item.date, range: item.range, duration: item.duration };
  setView('review');
}

async function clearHistory() {
  if (!(await askConfirm(t('confirm.clear'), t('hist.clear'), true))) return;
  saveHistory([]);
  state.historyList = [];
  render();
  toast(t('ok.cleared'), 'info');
}

function resumeDraft() {
  const d = getDraft();
  if (!d) return;
  Object.assign(state, d);
  setView('quiz');
}

async function discardDraft() {
  if (!(await askConfirm(t('confirm.discard'), t('draft.discard'), true))) return;
  clearDraft();
  render();
  toast(t('ok.discarded'), 'info');
}

/* ════════════════════════════════════════════════════════════════════════
   BOOT
   ════════════════════════════════════════════════════════════════════════ */
render();
// Links like /#report (from the contact page) arrive before the app has drawn the section.
if (location.hash === '#report' && state.view === 'upload') {
  requestAnimationFrame(() => { const r = document.getElementById('report'); if (r) r.scrollIntoView(); });
}

// ── Auto-update check ─────────────────────────────────────────────────────
// Browsers and GitHub Pages keep serving an old cached copy of the site.
// The version lives in ONE place: the inline <script> in index.html
// (`const APP_VERSION = '…'`), which also stamps ?v= on styles/scripts.
// Here we fetch index.html again (bypassing the cache), read its
// APP_VERSION and offer a one-click update if it is newer.
let _lastUpdateCheck = 0;
async function checkForUpdate() {
  if (!/^https?:/.test(location.protocol)) return;          // not when opened as a local file
  if (Date.now() - _lastUpdateCheck < 60000) return;        // at most once a minute
  _lastUpdateCheck = Date.now();
  try {
    const url = location.origin + location.pathname + '?nocache=' + Date.now();
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return;
    const m = (await res.text()).match(/const APP_VERSION = '([^']+)'/);
    if (!m || m[1] === APP_VERSION) return;
    const newer = m[1].split('.').map(Number), cur = APP_VERSION.split('.').map(Number);
    let isNewer = false;
    for (let i = 0; i < Math.max(newer.length, cur.length); i++) {
      const a = newer[i] || 0, b = cur[i] || 0;
      if (a !== b) { isNewer = a > b; break; }
    }
    if (!isNewer || document.getElementById('update-banner')) return;
    const bar = document.createElement('div');
    bar.id = 'update-banner';
    bar.className = 'update-banner';
    bar.setAttribute('role', 'status');
    const txt = document.createElement('span');
    txt.textContent = t('update.text', { v: m[1] });
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn--primary btn--sm';
    btn.textContent = t('update.btn');
    btn.onclick = () => { location.replace(location.origin + location.pathname + '?v=' + encodeURIComponent(m[1]) + '&t=' + Date.now()); };
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'icon-btn icon-btn--sm';
    x.setAttribute('aria-label', t('ui.close'));
    x.innerHTML = icon('x');
    x.onclick = () => bar.remove();
    bar.append(txt, btn, x);
    document.body.appendChild(bar);
  } catch (e) { /* offline or blocked: ignore */ }
}
checkForUpdate();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });

// Restore saved equation pictures (kept in IndexedDB) for a resumed quiz / past reviews.
(async () => {
  const saved = await idbGet('imgs');
  if (!saved) return;
  imgStore = saved;
  if (state.questions && state.fileName === imgStore.fileName) {
    applyImgStore(state.questions);
    applyImgStore(state.quizQuestions);
  }
  render();
})();
