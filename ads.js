/* ════════════════════════════════════════════════════════════════════════
   ADS (Google AdSense)
   ────────────────────────────────────────────────────────────────────────
   Slots stay HIDDEN until AdSense approves the site and you create ad units.
   After approval:
     1. AdSense → Ads → By ad unit → create a "Display" unit per slot below.
     2. Paste each unit's data-ad-slot number into SLOTS.
     3. Set SHOW_AD_SLOTS = true, bump the version (node tools/site.mjs version x.y).
   Placement rule: ads only on the home page, guide pages and the results
   screen, never inside the quiz, next to answers or near Next / Finish.
   Keep AdSense "Auto ads" OFF for this site: auto ads can land inside the quiz.
   ════════════════════════════════════════════════════════════════════════ */
const ADS = {
  SHOW_AD_SLOTS: false,
  CLIENT: 'ca-pub-8544355391343388',
  SLOTS: {
    home:    '',   // home page, between "How it works" and the PDF format section
    results: '',   // results screen, below the score card (away from its buttons)
    guide:   '',   // guide pages, after the article text
  },
};

function adSlotHtml(name, label) {
  const slot = ADS.SLOTS[name];
  if (!ADS.SHOW_AD_SLOTS || !slot) return '';
  return `
    <aside class="ad" aria-label="${label || 'Reklam'}">
      <span class="ad__label">${label || 'Reklam'}</span>
      <ins class="adsbygoogle" style="display:block" data-ad-client="${ADS.CLIENT}" data-ad-slot="${slot}" data-ad-format="auto" data-full-width-responsive="true"></ins>
    </aside>`;
}

// Ask AdSense to fill any new, unfilled ad units on the page.
function fillAdSlots() {
  if (!ADS.SHOW_AD_SLOTS) return;
  document.querySelectorAll('ins.adsbygoogle:not([data-ad-requested])').forEach(el => {
    el.setAttribute('data-ad-requested', '1');
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* blocked */ }
  });
}

// Static pages mark ad positions with <div data-ad="guide"></div>.
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-ad]').forEach(el => {
    const html = adSlotHtml(el.getAttribute('data-ad'), el.getAttribute('data-ad-label'));
    if (html) el.outerHTML = html; else el.remove();
  });
  fillAdSlots();
});
