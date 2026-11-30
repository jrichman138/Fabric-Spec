// Parses fabrics.md and drives the UI. No framework, no build step.

'use strict';

const MARKDOWN_PATH = 'fabrics.md';

// ── HTML escaping ─────────────────────────────────────────────────────────────

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── Slug helpers ──────────────────────────────────────────────────────────────
// Must match the Python implementation in sync-fabrics.sh.

function slugify(name) {
  return String(name).toLowerCase()
    .replace(/[\s/]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

// ── Parser ────────────────────────────────────────────────────────────────────

function parseFabrics(md) {
  const fabrics = [];
  let currentGroup = '';
  let currentFabric = null;
  let section = null;

  for (const raw of md.split('\n')) {
    const line = raw.trimEnd();

    if (/^## /.test(line)) {
      currentGroup = line.slice(3).trim();
      continue;
    }

    if (/^### /.test(line)) {
      if (currentFabric) fabrics.push(currentFabric);
      currentFabric = {
        name:     line.slice(4).trim(),
        group:    currentGroup,
        tags:     [],
        machine:  '',
        needle:   { primary: '', alternative: '' },
        thread:   [],
        settings: {},
        tips:     [],
        detail:   '',
      };
      section = null;
      continue;
    }

    if (!currentFabric) continue;

    const tagsMatch = line.match(/^\*\*Tags:\*\*\s*(.+)/);
    if (tagsMatch) {
      currentFabric.tags = [...tagsMatch[1].matchAll(/`([^`]+)`/g)].map(m => m[1]);
      continue;
    }

    const machineMatch = line.match(/^\*\*Machine:\*\*\s*(.+)/);
    if (machineMatch) { currentFabric.machine = machineMatch[1].trim(); continue; }

    const sectionMatch = line.match(/^\*\*(Needle|Thread|Machine Settings|Quick Tips|Detail)\*\*$/);
    if (sectionMatch) { section = sectionMatch[1]; continue; }

    if (!section) continue;

    const bullet = line.match(/^- (.+)/);

    if (section === 'Needle' && bullet) {
      const v = bullet[1];
      if (/^Primary:/i.test(v))          currentFabric.needle.primary     = v.replace(/^Primary:\s*/i, '');
      else if (/^Alternative:/i.test(v)) currentFabric.needle.alternative = v.replace(/^Alternative:\s*/i, '');
    } else if (section === 'Thread' && bullet) {
      currentFabric.thread.push(bullet[1]);
    } else if (section === 'Machine Settings' && bullet) {
      const [key, ...rest] = bullet[1].split(':');
      if (key && rest.length) currentFabric.settings[key.trim()] = rest.join(':').trim();
    } else if (section === 'Quick Tips' && bullet) {
      currentFabric.tips.push(bullet[1]);
    } else if (section === 'Detail') {
      const t = line.trim();
      if (t && t !== '---') currentFabric.detail += (currentFabric.detail ? ' ' : '') + t;
    }
  }

  if (currentFabric) fabrics.push(currentFabric);
  return fabrics;
}

// ── State ─────────────────────────────────────────────────────────────────────

let allFabrics = [];
let focusNameOnRender = false;

// ── DOM refs ──────────────────────────────────────────────────────────────────

const detailViewEl  = document.getElementById('detail-view');
const detailPanelEl = document.getElementById('detail-panel');
const toolbarSelect = document.getElementById('toolbar-select');
const themeToggle   = document.getElementById('theme-toggle');
const detailEl      = document.getElementById('fabric-detail');
const placeholderEl = document.getElementById('placeholder');
const footerEl      = document.getElementById('detail-footer');
const footerCredit  = document.getElementById('footer-credit');
const contactLink   = document.getElementById('contact-link');
const printBtn       = document.getElementById('print-btn');

if (printBtn) {
  printBtn.addEventListener('click', () => window.print());
}

// ── Dropdown population ───────────────────────────────────────────────────────

function buildOptions(selectEl) {
  selectEl.innerHTML = '';

  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = 'Pick your fabric';
  selectEl.appendChild(blank);

  const groups = [...new Set(allFabrics.map(f => f.group))];

  for (const group of groups) {
    const og = document.createElement('optgroup');
    og.label = group;
    allFabrics.forEach((fabric, idx) => {
      if (fabric.group !== group) return;
      const opt = document.createElement('option');
      opt.value = idx;
      opt.textContent = fabric.name;
      og.appendChild(opt);
    });
    selectEl.appendChild(og);
  }
}

// ── Views ─────────────────────────────────────────────────────────────────────

function showPlaceholder() {
  toolbarSelect.value     = '';
  detailEl.hidden         = true;
  footerEl.hidden         = true;
  placeholderEl.hidden    = false;
  detailPanelEl.scrollTop = 0;
  detailViewEl.classList.add('is-empty');
  document.title = 'Fabric Spec';
}

// "2.5–3.0 mm for seams; 3.0–3.5 mm for topstitching" → value "2.5–3.0", unit "mm",
// caption "for seams; 3.0–3.5 mm for topstitching"
function parseSetting(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d+(?:\.\d+)?(?:\s*[–-]\s*\d+(?:\.\d+)?)?)\s*(mm)?(.*)$/i);
  if (!m) return { value: s || '—', unit: '', caption: '' };
  const caption = m[3].trim()
    .replace(/^\((.*?)\)/, '$1')
    .replace(/^[\s;,—–-]+/, '');
  return { value: m[1], unit: (m[2] || '').toLowerCase(), caption };
}

// "Walking foot strongly recommended; …" → value "Walking", caption "strongly recommended; …"
function parsePresser(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\S+)\s+foot\b[\s;,—–-]*(.*)$/i);
  if (!m) return { value: s || '—', unit: '', caption: '' };
  return { value: m[1], unit: '', caption: m[2].trim() };
}

function firstSentence(str) {
  if (!str) return '';
  const m = String(str).match(/^[^.!?]+[.!?]/);
  return m ? m[0].trim() : String(str).trim();
}

function statTile(label, parsed) {
  // <wbr> lets the unit drop below the number when space is tight; the number itself never breaks.
  const unit = parsed.unit ? `<wbr><span class="stat-unit">${esc(parsed.unit)}</span>` : '';
  const caption = parsed.caption ? `<div class="stat-caption">${esc(parsed.caption)}</div>` : '';
  return `
    <div class="stat-tile">
      <div class="stat-label">${esc(label)}</div>
      <div class="stat-value"><span class="stat-num">${esc(parsed.value)}</span>${unit}</div>
      ${caption}
    </div>
  `;
}

function renderDetail(fabric) {
  placeholderEl.hidden = true;
  detailEl.hidden      = false;
  footerEl.hidden      = false;
  detailViewEl.classList.remove('is-empty');

  const stitchLen  = parseSetting(fabric.settings['Stitch length']);
  const stitchW    = parseSetting(fabric.settings['Stitch width']);
  const tension    = parseSetting(fabric.settings['Tension']);
  const presser    = parsePresser(fabric.settings['Presser foot']);
  const tagline    = firstSentence(fabric.detail);
  const machine    = fabric.machine || 'Singer Heavy Duty 4452';

  detailEl.innerHTML = `
    <div class="fabric-eyebrow">
      <span class="eyebrow-group">${esc(fabric.group)}</span>
    </div>

    <h1 class="fabric-name" tabindex="-1">${esc(fabric.name)}</h1>

    ${tagline ? `<p class="fabric-tagline">${esc(tagline)}</p>` : ''}

    <div class="fabric-byline">
      <span>Machine: ${esc(machine)}</span>
    </div>

    <div class="stat-grid">
      ${statTile('Stitch Length', stitchLen)}
      ${statTile('Tension', tension)}
      ${statTile('Width', stitchW)}
      ${statTile('Presser Foot', presser)}
    </div>

    <div class="section">
      <h2 class="section-title">Needle</h2>
      <div class="kv-list">
        <div class="kv-row"><span class="kv-key">Primary</span><span class="kv-val">${esc(fabric.needle.primary)}</span></div>
        <div class="kv-row"><span class="kv-key">Alternative</span><span class="kv-val">${esc(fabric.needle.alternative)}</span></div>
      </div>
    </div>

    <div class="section">
      <h2 class="section-title">Thread</h2>
      <ul class="thread-list">${fabric.thread.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
    </div>

    <div class="section">
      <h2 class="section-title">Quick Tips</h2>
      <ul class="tips-list">${fabric.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
    </div>

    ${fabric.detail ? `
    <div class="section">
      <h2 class="section-title">Detail</h2>
      <p class="detail-text">${esc(fabric.detail)}</p>
    </div>` : ''}

    ${fabric.tags.length ? `
    <div class="section tags-section">
      <h2 class="section-title">Tags</h2>
      <div class="tags">${fabric.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
    </div>` : ''}
  `;

  detailPanelEl.scrollTop = 0;
  document.title = `${fabric.name} · Fabric Spec`;

  // After the user picks a fabric, start screen readers (and keyboard focus) at its name.
  if (focusNameOnRender) {
    focusNameOnRender = false;
    detailEl.querySelector('.fabric-name').focus({ preventScroll: true });
  }
}

// ── Routing ───────────────────────────────────────────────────────────────────
// Root URL `/` uses hash routing (e.g. `/#cordura-500d`).
// Per-fabric pages live at `/fabric/<slug>/` and pre-select via <meta name="initial-fabric">.
// On a per-fabric page, picking a different fabric does a full navigation.

function onFabricPage() {
  return location.pathname.startsWith('/fabric/');
}

function findFabricBySlug(slug) {
  return allFabrics.find(f => slugify(f.name) === slug);
}

function navigateToFabric(fabric) {
  const slug = slugify(fabric.name);
  if (onFabricPage()) {
    location.href = `/fabric/${slug}/`;
    return;
  }
  if (location.hash !== `#${slug}`) location.hash = slug;
  else renderDetail(fabric);
}

function applyRoute() {
  const slug = location.hash.slice(1);
  if (!slug) { showPlaceholder(); return; }
  const fabric = findFabricBySlug(slug);
  if (fabric) renderDetail(fabric);
  else showPlaceholder();
}

function selectFabric(fabric) {
  focusNameOnRender = true;
  navigateToFabric(fabric);
  toolbarSelect.value = '';
}

// ── Theme ─────────────────────────────────────────────────────────────────────

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  if (themeToggle) {
    const ariaLabel = theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
    themeToggle.setAttribute('aria-label', ariaLabel);
  }
}

function toggleTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === 'light' ? 'dark' : 'light';

  const swap = () => {
    applyTheme(next);
    localStorage.setItem('theme', next);
    root.classList.add('theme-switching');
    setTimeout(() => root.classList.remove('theme-switching'), 600);
  };

  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    swap();
    return;
  }

  // Reveal the new theme as a circle growing out of the toggle icon.
  const r = themeToggle.querySelector('.toggle-icon').getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));

  document.startViewTransition(swap).ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 650, easing: 'cubic-bezier(0.3, 0.7, 0.2, 1)', pseudoElement: '::view-transition-new(root)' }
    );
  });
}

// ── Footer setup ──────────────────────────────────────────────────────────────
footerCredit.innerHTML = `<span>Fabric Spec</span>`;
contactLink.href = `mailto:${'jrichman138'}@${'gmail.com'}`;

(function initTheme() {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const saved = localStorage.getItem('theme') || (systemDark ? 'dark' : 'light');
  applyTheme(saved);
  if (themeToggle) themeToggle.addEventListener('click', toggleTheme);
}());

// ── Bootstrap ─────────────────────────────────────────────────────────────────

async function init() {
  let md;
  const inline = document.getElementById('fabrics-data');
  if (inline && inline.textContent.trim()) {
    md = inline.textContent;
  } else {
    try {
      const res = await fetch(MARKDOWN_PATH);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      md = await res.text();
    } catch (err) {
      console.warn('Could not load fabrics.md:', err.message);
      placeholderEl.innerHTML = `
        <div style="text-align:center;max-width:320px;padding:24px">
          <p style="margin-bottom:8px">Unable to load fabric data.</p>
        </div>`;
      return;
    }
  }

  allFabrics = parseFabrics(md);

  buildOptions(toolbarSelect);

  // Show the picker's focus ring only to keyboard users (see style.css).
  const rootClasses = document.documentElement.classList;
  document.addEventListener('pointerdown', () => rootClasses.add('using-pointer'), true);
  document.addEventListener('keydown', () => rootClasses.remove('using-pointer'), true);

  // A closed <select> changes value on arrow keys and type-ahead (always on Windows). Treat
  // those changes as a preview and open the fabric on Enter, so keyboard users can browse.
  // Mouse and touch picks still open immediately.
  let keyedChange = false;
  let previewing = false;

  const openSelected = () => {
    previewing = false;
    const idx = parseInt(toolbarSelect.value, 10);
    if (!isNaN(idx) && allFabrics[idx]) selectFabric(allFabrics[idx]);
  };

  toolbarSelect.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      openSelected();
    } else if (/^(Arrow|Page|Home|End)/.test(e.key) || e.key.length === 1) {
      keyedChange = true;
      setTimeout(() => { keyedChange = false; });
    }
  });

  toolbarSelect.addEventListener('change', () => {
    if (keyedChange) previewing = true;
    else openSelected();
  });

  toolbarSelect.addEventListener('blur', () => {
    if (previewing) {
      previewing = false;
      toolbarSelect.value = '';
    }
  });

  const initialMeta = document.querySelector('meta[name="initial-fabric"]');
  const initialSlug = (initialMeta && initialMeta.content) || location.hash.slice(1);
  if (initialSlug) {
    const fabric = findFabricBySlug(initialSlug);
    if (fabric) renderDetail(fabric);
  }

  window.addEventListener('hashchange', () => {
    if (onFabricPage()) return;
    applyRoute();
  });
}

init();

const isLocalhost = location.hostname === 'localhost'
  || location.hostname === '127.0.0.1'
  || location.hostname === '[::1]';

if ('serviceWorker' in navigator && !location.pathname.startsWith('/fabric/') && !isLocalhost) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
} else if ('serviceWorker' in navigator && isLocalhost) {
  navigator.serviceWorker.getRegistrations().then(regs => regs.forEach(r => r.unregister()));
  if (window.caches) caches.keys().then(keys => keys.forEach(k => caches.delete(k)));
}
