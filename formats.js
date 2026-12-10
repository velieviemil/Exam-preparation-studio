/* ════════════════════════════════════════════════════════════════════════
   IMPORT FORMATS  (everything except the original • / √ PDF parser)
   ────────────────────────────────────────────────────────────────────────
   Turns text, Word, CSV and Excel files into the same question objects the
   PDF parser in script.js produces:
     { id, question, options: [{ letter, text }], answer, type: 'mcq', noCheckmark }
   The original • / √ PDF parser in script.js is NOT changed; it still runs
   first for PDFs (see parseAnyFile in script.js).

   Text formats are auto-detected:
     • / √ lines            Azerbaijani test-bank style, typed or from Word
     A) B) C) + "Answer: B"  answer line under each question (also Aiken)
     A) B) C) + answer key   "Answers: 1-B 2-C …" at the end
     *B) / B) … *            correct option marked with an asterisk
   Tables (CSV / XLSX): a question column, option columns, an answer column.
   ════════════════════════════════════════════════════════════════════════ */
const ImportFormats = (() => {
  const CYR = { 'А': 'A', 'Б': 'B', 'В': 'C', 'Г': 'D', 'Д': 'E', 'Е': 'F',
                'а': 'A', 'б': 'B', 'в': 'C', 'г': 'D', 'д': 'E', 'е': 'F' };
  const LETTERS = 'ABCDEFGH';
  const toLetter = ch => {
    if (!ch) return '';
    const c = CYR[ch] || ch.toUpperCase();
    return LETTERS.includes(c) ? c : '';
  };

  // Words that introduce an answer, in English, Azerbaijani, Russian, Turkish, Uzbek.
  const ANSWER_WORDS = [
    'correct answer', 'right answer', 'answer', 'answers', 'ans', 'key', 'correct', 'solution',
    'düzgün cavab', 'doğru cavab', 'cavab', 'cavablar', 'düzgün variant',
    'правильный ответ', 'верный ответ', 'ответ', 'ответы', 'ключ',
    'doğru cevap', 'cevap', 'cevaplar', 'yanıt',
    "to'g'ri javob", 'javob', 'javoblar',
  ].sort((a, b) => b.length - a.length).map(w => w.replace(/[.*+?^${}()|[\]\\']/g, m => m === "'" ? "['’]" : '\\' + m)).join('|');

  const RX_ANSWER_LINE = new RegExp(`^\\s*(?:${ANSWER_WORDS})\\s*[:：\\-–—=]\\s*\\(?\\s*([A-Ha-hА-Еа-е])\\s*\\)?\\s*[.)]?\\s*(?:$|[-–—:]|\\s)`, 'iu');
  const RX_KEY_HEADER  = new RegExp(`^\\s*(?:${ANSWER_WORDS})\\s*(?:key|açarı|ключ)?\\s*[:：]?\\s*$`, 'iu');
  const RX_KEY_INLINE  = new RegExp(`^\\s*(?:${ANSWER_WORDS})\\s*(?:key|açarı|ключ)?\\s*[:：]\\s*(\\d.*)$`, 'iu');
  // Option line: "A) text", "A. text", "(A) text", "a) text", "А) текст"; optional * before/after = correct.
  const RX_OPTION = /^\s*(\*)?\s*(?:\(\s*([A-Ha-hА-Еа-е])\s*\)|([A-Ha-hА-Еа-е])\s*[).:])\s+(.*\S)?\s*$/u;
  const RX_QNUM   = /^\s*(?:(?:Q|Question|Sual|Вопрос|Soru|Savol)\s*)?(\d{1,4})\s*[.)\-:–]\s*(.*)$/iu;
  const RX_CHECK  = /^\s*[√✓✔✅☑]\s*/u;
  const RX_BULLET = /^\s*[•·●◦▪■○‣⁃∙]\s*/u;

  function normalize(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[   ]/g, ' ')
      .replace(/\t/g, '  ')
      .split('\n').map(l => l.replace(/\s+$/, ''));
  }

  const finish = (questions, extra = {}) => {
    questions.forEach((q, i) => {
      q.id = i + 1;
      q.type = 'mcq';
      q.imageMode = false;
      q.stemImageMode = false;
      if (!q.answer || !q.options.some(o => o.letter === q.answer)) {
        q.answer = q.options[0].letter;
        q.noCheckmark = true;
      } else q.noCheckmark = false;
    });
    questions.discardedItems = extra.discarded || [];
    questions.discardedCount = questions.discardedItems.length;
    questions.format = extra.format || '';
    return questions;
  };
  const answeredCount = qs => qs.filter(q => !q.noCheckmark).length;

  /* ── • / √ typed text (Word, pasted) ───────────────────────────────── */
  function parseCheckmarkText(lines) {
    const out = [], discarded = [];
    let stem = [], opts = [];
    const flush = () => {
      if (opts.length >= 2) {
        const q = { question: stem.join('\n').trim(), options: [], answer: '' };
        opts.forEach((o, i) => {
          q.options.push({ letter: LETTERS[i] || String(i + 1), text: o.text });
          if (o.correct && !q.answer) q.answer = LETTERS[i];
        });
        out.push(q);
      } else if (stem.length || opts.length) {
        discarded.push({ id: discarded.length + 1, question: stem.join(' ').slice(0, 200),
                         optionCount: opts.length, options: opts.map(o => o.text) });
      }
      stem = []; opts = [];
    };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const isCheck = RX_CHECK.test(line), isBullet = RX_BULLET.test(line);
      if (isCheck || isBullet) {
        opts.push({ text: line.replace(isCheck ? RX_CHECK : RX_BULLET, '').trim(), correct: isCheck });
      } else {
        if (opts.length) flush();
        stem.push(line);
      }
    }
    flush();
    return finish(out, { discarded, format: 'checkmark' });
  }

  /* ── A) B) C) with answer lines, an answer key, or * marks (incl. Aiken) ── */
  // "A) 3   B) 4   C) 5" on one line -> three option lines (only when the letters run A, B, C…).
  function splitInlineOptions(lines) {
    const out = [];
    for (const line of lines) {
      const parts = line.split(/\s{2,}|\s(?=\(?[B-H]\)\s|[B-H][.)]\s)/u);
      if (parts.length >= 2 && /^\s*\(?A[).]\s?\)?\s*\S/.test(parts[0])) {
        const letters = parts.map(p => (p.trim().match(/^\(?([A-H])[).]/) || [])[1]);
        if (letters.every((l, i) => l === LETTERS[i])) { out.push(...parts.map(p => p.trim())); continue; }
      }
      out.push(line);
    }
    return out;
  }

  function parseLettered(lines) {
    lines = splitInlineOptions(lines);
    const out = [], discarded = [];
    let cur = null;            // { num, stem: [], options: [{letter,text}], answer }
    let keyText = null;        // text after an "Answer key" heading
    const newQ = (num, firstLine) => ({ num, stem: firstLine ? [firstLine] : [], options: [], answer: '' });
    const close = () => {
      if (!cur) return;
      if (cur.options.length >= 2) {
        out.push({ num: cur.num, question: cur.stem.join('\n').trim(), options: cur.options, answer: cur.answer });
      } else if (cur.stem.length || cur.options.length) {
        discarded.push({ id: discarded.length + 1, question: cur.stem.join(' ').slice(0, 200),
                         optionCount: cur.options.length, options: cur.options.map(o => o.text) });
      }
      cur = null;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (keyText !== null) { keyText += ' ' + line; continue; }
      if (!line) continue;

      if (RX_KEY_HEADER.test(line) && (!cur || cur.options.length >= 2 || !cur.options.length)) {
        close(); keyText = ''; continue;
      }
      // "Answers: 1-B 2-C 3-A" on one line (at least two number–letter pairs).
      const inlineKey = line.match(RX_KEY_INLINE);
      if (inlineKey && (inlineKey[1].match(/\d{1,4}\s*[.)\-:–]?\s*\(?[A-Ha-hА-Еа-е]\b/gu) || []).length >= 2) {
        close(); keyText = inlineKey[1]; continue;
      }
      const ans = line.match(RX_ANSWER_LINE);
      if (ans && cur) { cur.answer = toLetter(ans[1]); continue; }

      const om = line.match(RX_OPTION);
      if (om) {
        const letter = toLetter(om[2] || om[3]);
        const expected = LETTERS[cur ? cur.options.length : 0];
        if (letter && letter === expected && (cur && (cur.stem.length || cur.options.length))) {
          let text = (om[4] || '').trim(), starred = !!om[1];
          if (/\s\*$|^\*\s?|\(correct\)$/i.test(text)) { starred = true; text = text.replace(/\s*\*$|^\*\s*|\s*\(correct\)$/i, ''); }
          cur.options.push({ letter, text });
          if (starred && !cur.answer) cur.answer = letter;
          continue;
        }
        if (letter === 'A' && cur && cur.options.length >= 2) {
          // A new option list right after a finished one: question without a stem line.
          close(); cur = newQ(null); cur.options.push({ letter: 'A', text: (om[4] || '').trim() });
          continue;
        }
      }

      const qm = line.match(RX_QNUM);
      if (!cur) { cur = qm ? newQ(+qm[1], qm[2]) : newQ(null, line); continue; }
      if (!cur.options.length) { cur.stem.push(qm && !cur.stem.length ? qm[2] : line); continue; }
      // Text after options: a new question, unless it clearly continues the last option.
      const continues = !qm && !cur.answer && !/[?:：]$/.test(line) && /^[\p{Ll}\d(]/u.test(line);
      if (continues) { cur.options[cur.options.length - 1].text += ' ' + line; continue; }
      close();
      cur = qm ? newQ(+qm[1], qm[2]) : newQ(null, line);
    }
    close();

    // Answer key at the end: "1-B 2) C 3.D 4 A" (also "1B").
    if (keyText) {
      const key = {};
      const rx = /(\d{1,4})\s*[.)\-:–]?\s*\(?([A-Ha-hА-Еа-е])\b/gu;
      let m;
      while ((m = rx.exec(keyText))) key[+m[1]] = toLetter(m[2]);
      const numbered = out.length && out.every(q => q.num != null);
      out.forEach((q, i) => {
        if (q.answer) return;
        const k = numbered ? key[q.num] : key[i + 1];
        if (k) q.answer = k;
      });
    }
    out.forEach(q => delete q.num);
    return finish(out, { discarded, format: keyText !== null ? 'answer-key' : 'lettered' });
  }

  /** Auto-detect the text format and parse it. */
  function parseText(text) {
    const lines = normalize(text);
    const checks  = lines.filter(l => RX_CHECK.test(l)).length;
    const bullets = lines.filter(l => RX_BULLET.test(l)).length;
    const letters = lines.filter(l => RX_OPTION.test(l)).length;
    const tries = [];
    if (checks >= 1 && checks + bullets >= 4) tries.push(parseCheckmarkText(lines));
    if (letters >= 2) tries.push(parseLettered(lines));
    if (!tries.length) tries.push(parseCheckmarkText(lines), parseLettered(lines));
    // Pick the result with the most questions that have a real answer, then the most questions.
    tries.sort((a, b) => answeredCount(b) - answeredCount(a) || b.length - a.length);
    return tries[0];
  }

  /* ── Tables: CSV and Excel ─────────────────────────────────────────── */
  function parseCSV(text) {
    text = String(text).replace(/^﻿/, '');
    const firstLine = text.split(/\r?\n/, 1)[0];
    const delim = [',', ';', '\t'].map(d => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(c => String(c).trim()));
  }

  function parseTable(rows) {
    rows = rows.map(r => r.map(c => (c == null ? '' : String(c)).trim()));
    rows = rows.filter(r => r.some(Boolean));
    if (!rows.length) return finish([], { format: 'table' });
    const head = rows[0].map(c => c.toLowerCase());
    const isQ   = h => /^(question|questions|sual|suallar|вопрос|soru|savol|q|stem|text)$/.test(h) || /question|sual|вопрос/.test(h);
    const isAns = h => /answer|correct|key|cavab|ответ|cevap|javob|düzgün|doğru/.test(h);
    const optLetter = h => {
      const m = h.match(/^(?:option|opt|choice|variant|вариант|seçim|variant)?\s*[\s_-]?\(?([a-hа-е])\)?$/iu) || h.match(/^(?:option|choice|variant|вариант)\s*[\s_-]?(\d)$/iu);
      if (!m) return '';
      return /\d/.test(m[1]) ? LETTERS[+m[1] - 1] || '' : toLetter(m[1]);
    };
    let qCol = -1, aCol = -1, optCols = [];
    const hasHeader = head.some(isQ) || head.some(isAns) || head.filter(h => optLetter(h)).length >= 2;
    if (hasHeader) {
      head.forEach((h, i) => {
        if (qCol < 0 && isQ(h) && !isAns(h)) qCol = i;
        else if (aCol < 0 && isAns(h)) aCol = i;
        else if (optLetter(h)) optCols.push(i);
      });
      if (qCol < 0) qCol = 0;
      if (!optCols.length) optCols = head.map((_, i) => i).filter(i => i !== qCol && i !== aCol);
    } else {
      // No header: question, options…, answer (answer column only if it looks like letters).
      const last = rows[0].length - 1;
      const lastLooksLikeAnswer = rows.every(r => !r[last] || /^[A-Ha-hА-Еа-е1-8]$/u.test(r[last]) || r.slice(1, last).includes(r[last]));
      qCol = 0; aCol = lastLooksLikeAnswer ? last : -1;
      optCols = rows[0].map((_, i) => i).filter(i => i !== qCol && i !== aCol);
    }
    const body = hasHeader ? rows.slice(1) : rows;
    const out = [], discarded = [];
    for (const r of body) {
      const question = r[qCol] || '';
      const texts = optCols.map(i => r[i] || '').filter(Boolean);
      if (!question || texts.length < 2) {
        if (question || texts.length) discarded.push({ id: discarded.length + 1, question: question.slice(0, 200), optionCount: texts.length, options: texts });
        continue;
      }
      const options = texts.map((t, i) => ({ letter: LETTERS[i], text: t }));
      let answer = '';
      const a = aCol >= 0 ? (r[aCol] || '') : '';
      if (a) {
        if (/^[1-8]$/.test(a)) answer = LETTERS[+a - 1];
        else if (/^\(?[A-Ha-hА-Еа-е]\)?\.?$/u.test(a)) answer = toLetter(a.replace(/[().]/g, ''));
        else { const hit = options.find(o => o.text.toLowerCase() === a.toLowerCase()); if (hit) answer = hit.letter; }
      }
      out.push({ question, options, answer });
    }
    return finish(out, { discarded, format: 'table' });
  }

  /* ── Word (.docx) and Excel (.xlsx) are zip files of XML ───────────── */
  const JSZIP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
  let jszipPromise = null;
  function loadJSZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (!jszipPromise) jszipPromise = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = JSZIP_URL; s.async = true;
      s.onload = () => window.JSZip ? res(window.JSZip) : rej(new Error('JSZip failed to load'));
      s.onerror = () => { jszipPromise = null; rej(new Error('Could not load the Word/Excel reader. Check your connection.')); };
      document.head.appendChild(s);
    });
    return jszipPromise;
  }
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const attr = (el, name) => el && (el.getAttributeNS(W, name) || el.getAttribute('w:' + name));

  // Symbol / Wingdings characters Word uses for ticks and bullets.
  const SYM = { F0D6: '√', F0FC: '√', F0FE: '√', F0B7: '•', F0A7: '•', F06C: '•', F06E: '•', F0A8: '•', F0D8: '•' };

  async function docxToText(arrayBuffer) {
    const JSZip = await loadJSZip();
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docFile = zip.file('word/document.xml');
    if (!docFile) throw new Error('This .docx has no document text.');
    const doc = xml(await docFile.async('string'));
    // Numbering definitions: so automatic lists keep their "1." / "a)" / "•" / "√".
    const levels = {};          // numId -> ilvl -> { fmt, text, start }
    const numFile = zip.file('word/numbering.xml');
    if (numFile) {
      const nd = xml(await numFile.async('string'));
      const abstract = {};
      for (const an of nd.getElementsByTagNameNS(W, 'abstractNum')) {
        const lv = {};
        for (const l of an.getElementsByTagNameNS(W, 'lvl')) {
          const fmt = attr(l.getElementsByTagNameNS(W, 'numFmt')[0], 'val') || 'decimal';
          const text = attr(l.getElementsByTagNameNS(W, 'lvlText')[0], 'val') || '';
          const start = +(attr(l.getElementsByTagNameNS(W, 'start')[0], 'val') || 1);
          lv[attr(l, 'ilvl')] = { fmt, text, start };
        }
        abstract[attr(an, 'abstractNumId')] = lv;
      }
      for (const n of nd.getElementsByTagNameNS(W, 'num')) {
        levels[attr(n, 'numId')] = abstract[attr(n.getElementsByTagNameNS(W, 'abstractNumId')[0], 'val')] || {};
      }
    }
    // List formatting can also come from a paragraph style ("List Bullet", "List Number").
    const styleNum = {};        // styleId -> { numId, ilvl }
    const stylesFile = zip.file('word/styles.xml');
    if (stylesFile) {
      const sd = xml(await stylesFile.async('string'));
      for (const st of sd.getElementsByTagNameNS(W, 'style')) {
        const np = st.getElementsByTagNameNS(W, 'numPr')[0];
        if (!np) continue;
        const id = attr(np.getElementsByTagNameNS(W, 'numId')[0], 'val');
        if (id) styleNum[attr(st, 'styleId')] = { numId: id, ilvl: attr(np.getElementsByTagNameNS(W, 'ilvl')[0], 'val') || '0' };
      }
    }
    const counters = {};
    const label = (numId, ilvl) => {
      const lv = (levels[numId] || {})[ilvl];
      if (!lv) return '';
      if (lv.fmt === 'bullet') {
        const ch = lv.text.charCodeAt(0);
        const hex = ch ? ch.toString(16).toUpperCase().padStart(4, '0') : '';
        return (SYM[hex] || (/[√✓✔]/.test(lv.text) ? '√' : '•')) + ' ';
      }
      const k = numId + ':' + ilvl;
      counters[k] = (counters[k] || lv.start - 1) + 1;
      // Deeper levels restart when a higher level advances.
      Object.keys(counters).forEach(o => { const [n, l] = o.split(':'); if (n === numId && +l > +ilvl) delete counters[o]; });
      const v = counters[k];
      const val = lv.fmt === 'lowerLetter' ? LETTERS[v - 1].toLowerCase()
        : lv.fmt === 'upperLetter' ? LETTERS[v - 1]
        : String(v);
      return lv.text.replace(/%\d/, val) + ' ';
    };
    const lines = [];
    for (const p of doc.getElementsByTagNameNS(W, 'p')) {
      let s = '';
      const walk = node => {
        for (const ch of node.childNodes) {
          if (ch.namespaceURI !== W) continue;
          const n = ch.localName;
          if (n === 't') s += ch.textContent;
          else if (n === 'tab') s += ' ';
          else if (n === 'br' || n === 'cr') s += '\n';
          else if (n === 'sym') { const c = (attr(ch, 'char') || '').toUpperCase(); s += SYM[c] || ''; }
          else if (n !== 'pPr' && n !== 'rPr') walk(ch);
        }
      };
      walk(p);
      const numPr = p.getElementsByTagNameNS(W, 'numPr')[0];
      const pStyle = attr(p.getElementsByTagNameNS(W, 'pStyle')[0], 'val');
      let numId = numPr && attr(numPr.getElementsByTagNameNS(W, 'numId')[0], 'val');
      let ilvl = numPr && attr(numPr.getElementsByTagNameNS(W, 'ilvl')[0], 'val');
      if (!numId && pStyle && styleNum[pStyle]) ({ numId, ilvl } = styleNum[pStyle]);
      if (numId && numId !== '0' && s.trim()) s = label(numId, ilvl || '0') + s;
      lines.push(s);
    }
    return lines.join('\n').replace(/[]/g, '√').replace(/[]/g, '•');
  }

  async function xlsxToRows(arrayBuffer) {
    const JSZip = await loadJSZip();
    const zip = await JSZip.loadAsync(arrayBuffer);
    const shared = [];
    const ss = zip.file('xl/sharedStrings.xml');
    if (ss) for (const si of xml(await ss.async('string')).getElementsByTagName('si')) {
      shared.push([...si.getElementsByTagName('t')].map(t => t.textContent).join(''));
    }
    // First sheet in workbook order.
    let sheetPath = 'xl/worksheets/sheet1.xml';
    const wb = zip.file('xl/workbook.xml'), rels = zip.file('xl/_rels/workbook.xml.rels');
    if (wb && rels) {
      const first = xml(await wb.async('string')).getElementsByTagName('sheet')[0];
      const rid = first && (first.getAttribute('r:id') || first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'));
      for (const r of xml(await rels.async('string')).getElementsByTagName('Relationship')) {
        if (r.getAttribute('Id') === rid) { const t = r.getAttribute('Target'); sheetPath = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, ''); }
      }
    }
    const sheet = zip.file(sheetPath);
    if (!sheet) throw new Error('This Excel file has no sheet.');
    const colIndex = ref => { const m = ref.match(/^[A-Z]+/); let n = 0; for (const c of m[0]) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
    const rows = [];
    for (const r of xml(await sheet.async('string')).getElementsByTagName('row')) {
      const row = [];
      for (const c of r.getElementsByTagName('c')) {
        const t = c.getAttribute('t'), ref = c.getAttribute('r');
        let v = '';
        if (t === 's') v = shared[+(c.getElementsByTagName('v')[0] || {}).textContent] || '';
        else if (t === 'inlineStr') v = [...c.getElementsByTagName('t')].map(x => x.textContent).join('');
        else v = (c.getElementsByTagName('v')[0] || {}).textContent || '';
        row[ref ? colIndex(ref) : row.length] = v;
      }
      rows.push(Array.from(row, x => x || ''));
    }
    return rows;
  }

  /** Read any supported non-PDF file. Returns questions (with .format). */
  async function parseFile(file) {
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.docx')) return parseText(await docxToText(await file.arrayBuffer()));
    if (name.endsWith('.xlsx')) return parseTable(await xlsxToRows(await file.arrayBuffer()));
    if (name.endsWith('.csv') || name.endsWith('.tsv')) return parseTable(parseCSV(await file.text()));
    if (name.endsWith('.txt') || name.endsWith('.md') || file.type.startsWith('text/')) return parseText(await file.text());
    throw new Error('unsupported');
  }

  return { parseText, parseTable, parseCSV, parseFile, answeredCount };
})();
