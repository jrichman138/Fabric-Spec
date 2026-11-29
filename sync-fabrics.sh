#!/usr/bin/env bash
# Mirrors fabrics.md into index.html, generates per-fabric SEO pages, and writes sitemap.xml.
# Run after editing fabrics.md. fabrics.md remains the canonical source.

set -euo pipefail
cd "$(dirname "$0")"

[[ -f fabrics.md ]] || { echo "fabrics.md not found"; exit 1; }
[[ -f index.html ]] || { echo "index.html not found"; exit 1; }

python3 - <<'PY'
import re, pathlib, html, datetime, shutil

SITE_URL = 'https://fabricspec.com'

# ── Slug (must match slugify() in app.js) ─────────────────────────────────────

def slugify(name):
    s = re.sub(r'[\s/]+', '-', name.lower())
    s = re.sub(r'[^a-z0-9-]', '', s)
    s = re.sub(r'-+', '-', s)
    return s.strip('-')

# ── Parse fabrics.md (mirrors parseFabrics in app.js) ─────────────────────────

def parse_fabrics(md):
    fabrics, current, group, section = [], None, '', None
    for raw in md.split('\n'):
        line = raw.rstrip()
        if line.startswith('## '):
            group = line[3:].strip(); continue
        if line.startswith('### '):
            if current: fabrics.append(current)
            current = {'name': line[4:].strip(), 'group': group, 'tags': [], 'machine': '',
                       'needle': {'primary': '', 'alternative': ''}, 'thread': [],
                       'settings': {}, 'tips': [], 'detail': ''}
            section = None; continue
        if not current: continue
        m = re.match(r'^\*\*Tags:\*\*\s*(.+)', line)
        if m: current['tags'] = re.findall(r'`([^`]+)`', m.group(1)); continue
        m = re.match(r'^\*\*Machine:\*\*\s*(.+)', line)
        if m: current['machine'] = m.group(1).strip(); continue
        m = re.match(r'^\*\*(Needle|Thread|Machine Settings|Quick Tips|Detail)\*\*$', line)
        if m: section = m.group(1); continue
        if not section: continue
        b = re.match(r'^- (.+)', line)
        if section == 'Needle' and b:
            v = b.group(1)
            if re.match(r'^Primary:', v, re.I):
                current['needle']['primary'] = re.sub(r'^Primary:\s*', '', v, flags=re.I)
            elif re.match(r'^Alternative:', v, re.I):
                current['needle']['alternative'] = re.sub(r'^Alternative:\s*', '', v, flags=re.I)
        elif section == 'Thread' and b:
            current['thread'].append(b.group(1))
        elif section == 'Machine Settings' and b:
            parts = b.group(1).split(':')
            if len(parts) >= 2:
                current['settings'][parts[0].strip()] = ':'.join(parts[1:]).strip()
        elif section == 'Quick Tips' and b:
            current['tips'].append(b.group(1))
        elif section == 'Detail':
            t = line.strip()
            if t and t != '---':
                current['detail'] += (' ' if current['detail'] else '') + t
    if current: fabrics.append(current)
    return fabrics

# ── Render the fabric detail HTML (mirrors renderDetail in app.js) ────────────

def esc(s):
    return html.escape(str(s), quote=True)

# Mirrors parseSetting / parsePresser / firstSentence / statTile in app.js.
def parse_setting(raw):
    s = str(raw or '').strip()
    m = re.match(r'^(\d+(?:\.\d+)?(?:\s*[–-]\s*\d+(?:\.\d+)?)?)\s*(mm)?(.*)$', s, re.I)
    if not m:
        return {'value': s or '—', 'unit': '', 'caption': ''}
    caption = re.sub(r'^\((.*?)\)', r'\1', m.group(3).strip(), count=1)
    caption = re.sub(r'^[\s;,—–-]+', '', caption)
    return {'value': m.group(1), 'unit': (m.group(2) or '').lower(), 'caption': caption}

def parse_presser(raw):
    s = str(raw or '').strip()
    m = re.match(r'^(\S+)\s+foot\b[\s;,—–-]*(.*)$', s, re.I)
    if not m:
        return {'value': s or '—', 'unit': '', 'caption': ''}
    return {'value': m.group(1), 'unit': '', 'caption': m.group(2).strip()}

def first_sentence(s):
    if not s:
        return ''
    m = re.match(r'^[^.!?]+[.!?]', s)
    return m.group(0).strip() if m else s.strip()

def stat_tile(label, p):
    unit = f'<wbr><span class="stat-unit">{esc(p["unit"])}</span>' if p['unit'] else ''
    caption = f'<div class="stat-caption">{esc(p["caption"])}</div>' if p['caption'] else ''
    return f'''
    <div class="stat-tile">
      <div class="stat-label">{esc(label)}</div>
      <div class="stat-value"><span class="stat-num">{esc(p['value'])}</span>{unit}</div>
      {caption}
    </div>'''

def render_detail(f):
    s = f['settings']
    tagline = first_sentence(f['detail'])
    machine = f['machine'] or 'Singer Heavy Duty 4452'
    thread = ''.join(f'<li>{esc(t)}</li>' for t in f['thread'])
    tips = ''.join(f'<li>{esc(t)}</li>' for t in f['tips'])
    tags = ''.join(f'<span class="tag">{esc(t)}</span>' for t in f['tags'])
    tagline_block = f'<p class="fabric-tagline">{esc(tagline)}</p>' if tagline else ''
    detail_block = f'''
    <div class="section">
      <h2 class="section-title">Detail</h2>
      <p class="detail-text">{esc(f['detail'])}</p>
    </div>''' if f['detail'] else ''
    tags_block = f'''
    <div class="section tags-section">
      <h2 class="section-title">Tags</h2>
      <div class="tags">{tags}</div>
    </div>''' if f['tags'] else ''
    return f'''
    <div class="fabric-eyebrow">
      <span class="eyebrow-group">{esc(f['group'])}</span>
    </div>

    <h1 class="fabric-name" tabindex="-1">{esc(f['name'])}</h1>

    {tagline_block}

    <div class="fabric-byline">
      <span>Machine: {esc(machine)}</span>
    </div>

    <div class="stat-grid">
      {stat_tile('Stitch Length', parse_setting(s.get('Stitch length')))}
      {stat_tile('Tension', parse_setting(s.get('Tension')))}
      {stat_tile('Width', parse_setting(s.get('Stitch width')))}
      {stat_tile('Presser Foot', parse_presser(s.get('Presser foot')))}
    </div>

    <div class="section">
      <h2 class="section-title">Needle</h2>
      <div class="kv-list">
        <div class="kv-row"><span class="kv-key">Primary</span><span class="kv-val">{esc(f['needle']['primary'])}</span></div>
        <div class="kv-row"><span class="kv-key">Alternative</span><span class="kv-val">{esc(f['needle']['alternative'])}</span></div>
      </div>
    </div>

    <div class="section">
      <h2 class="section-title">Thread</h2>
      <ul class="thread-list">{thread}</ul>
    </div>

    <div class="section">
      <h2 class="section-title">Quick Tips</h2>
      <ul class="tips-list">{tips}</ul>
    </div>
{detail_block}
{tags_block}
  '''

def og_description(f):
    needle = f['needle']['primary'] or 'standard'
    thread = f['thread'][0] if f['thread'] else 'standard polyester'
    return (f"Sewing {f['name']} on the Singer Heavy Duty 4452. "
            f"Needle: {needle}. Thread: {thread}.")

# ── Read source files ─────────────────────────────────────────────────────────

md = pathlib.Path('fabrics.md').read_text()
html_src = pathlib.Path('index.html').read_text()
fabrics = parse_fabrics(md)

# ── 1. Mirror fabrics.md into the inline <script> block in index.html ─────────

start = '<script type="text/markdown" id="fabrics-data">'
end_after_start = '</script>'
i = html_src.find(start)
if i < 0: raise SystemExit('Could not find #fabrics-data block in index.html')
j = html_src.find(end_after_start, i)
if j < 0: raise SystemExit('Unclosed #fabrics-data block')

html_src = html_src[:i + len(start)] + '\n' + md.rstrip() + '\n  ' + html_src[j:]

# ── 2. Generate /fabric/<slug>/index.html for each fabric ─────────────────────

def replace_once(page, old, new, what):
    """Replace the first `old` in `page`, or abort if it isn't there.

    Every replace here targets markup copied from index.html. A silent miss
    ships broken pages (it once dropped all pre-rendered content), so a
    missing anchor stops the sync before anything is written.
    """
    if old not in page:
        raise SystemExit(
            f'sync-fabrics.sh: could not find the {what} in index.html.\n'
            f'Update sync-fabrics.sh to match the current markup. Expected:\n{old}'
        )
    return page.replace(old, new, 1)

# Must match the #placeholder + #fabric-detail markup in index.html exactly.
placeholder_block = '''<div id="placeholder">
            <div id="placeholder-logo">Fabric<br>Spec</div>
          </div>
          <div id="fabric-detail" hidden></div>'''

pages = {}
for f in fabrics:
    slug = slugify(f['name'])
    page_url = f'{SITE_URL}/fabric/{slug}/'
    title = f"{f['name']} · Fabric Spec"
    desc = og_description(f)
    pre_rendered = render_detail(f)

    page = html_src

    # Title.
    page = replace_once(page, '<title>Fabric Spec</title>', f'<title>{esc(title)}</title>', '<title>')

    # Canonical.
    page = replace_once(page,
        '<link rel="canonical" href="https://fabricspec.com/">',
        f'<link rel="canonical" href="{page_url}">', 'canonical link'
    )

    # OG / Twitter — replace title, description, url for this fabric.
    page = replace_once(page,
        '<meta property="og:title" content="Fabric Spec">',
        f'<meta property="og:title" content="{esc(title)}">', 'og:title meta'
    )
    page = replace_once(page,
        '<meta property="og:description" content="Sewing reference for the Singer Heavy Duty 4452. Needle sizes, thread weights, and machine settings for Cordura, X-Pac, duck canvas, silnylon, fleece, and more.">',
        f'<meta property="og:description" content="{esc(desc)}">', 'og:description meta'
    )
    page = replace_once(page,
        '<meta property="og:url" content="https://fabricspec.com/">',
        f'<meta property="og:url" content="{page_url}">', 'og:url meta'
    )
    page = replace_once(page,
        '<meta name="twitter:title" content="Fabric Spec">',
        f'<meta name="twitter:title" content="{esc(title)}">', 'twitter:title meta'
    )
    page = replace_once(page,
        '<meta name="twitter:description" content="Sewing reference for the Singer Heavy Duty 4452. Needle sizes, thread weights, and machine settings for Cordura, X-Pac, duck canvas, silnylon, fleece, and more.">',
        f'<meta name="twitter:description" content="{esc(desc)}">', 'twitter:description meta'
    )

    # Initial fabric marker (the app reads this on load to pre-select).
    page = replace_once(page,
        '<link rel="canonical"',
        f'<meta name="initial-fabric" content="{slug}">\n  <link rel="canonical"', 'canonical link (for initial-fabric meta)'
    )

    # Rewrite relative asset paths to absolute so they resolve from /fabric/<slug>/.
    page = re.sub(r'href="(images|fonts)/', r'href="/\1/', page)
    page = re.sub(r'content="(images)/', r'content="/\1/', page)
    page = replace_once(page, 'href="manifest.json"', 'href="/manifest.json"', 'manifest link')
    page = replace_once(page, 'href="style.css?', 'href="/style.css?', 'style.css link')
    page = replace_once(page, 'src="app.js?', 'src="/app.js?', 'app.js script')

    # Pre-render the fabric detail into the body, hide the placeholder, show the detail.
    # Derived from placeholder_block so the two can't drift apart.
    pre_html = replace_once(placeholder_block,
        '<div id="placeholder">', '<div id="placeholder" hidden>', 'placeholder open tag')
    pre_html = replace_once(pre_html,
        '<div id="fabric-detail" hidden></div>', f'<div id="fabric-detail">{pre_rendered}</div>', 'empty fabric-detail div')
    page = replace_once(page, placeholder_block, pre_html, '#placeholder / #fabric-detail block')

    pages[slug] = page

# Every page built cleanly; only now touch the files on disk.
pathlib.Path('index.html').write_text(html_src)
print(f'Synced fabrics.md → index.html  ({len(fabrics)} fabrics)')

# Clean out the existing fabric/ tree so removed fabrics don't linger.
fabric_root = pathlib.Path('fabric')
if fabric_root.exists():
    shutil.rmtree(fabric_root)
fabric_root.mkdir()

for slug, page in pages.items():
    out_dir = fabric_root / slug
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / 'index.html').write_text(page)

print(f'Generated {len(fabrics)} per-fabric pages in fabric/')

# ── 3. Generate sitemap.xml ───────────────────────────────────────────────────

today = datetime.date.today().isoformat()
urls = [f'  <url><loc>{SITE_URL}/</loc><lastmod>{today}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>']
for f in fabrics:
    urls.append(
        f'  <url><loc>{SITE_URL}/fabric/{slugify(f["name"])}/</loc>'
        f'<lastmod>{today}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>'
    )

sitemap = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + '\n'.join(urls) + '\n'
    '</urlset>\n'
)
pathlib.Path('sitemap.xml').write_text(sitemap)
print(f'Wrote sitemap.xml  ({len(urls)} URLs)')
PY
