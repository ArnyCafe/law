"""Build one self-contained offline file per codex:
   dist/勞基法法典.html (+ dist/勞基法法典-mac.zip)   python3 tools/build_single.py
   dist/民法法典.html  (+ dist/民法法典-mac.zip)     python3 tools/build_single.py civil

Inlines app.css, the data file and app.js into the site's index.html and embeds the icon, so the
file can be copied to any computer and opened by double-click (no server, no network).
"""
import base64, os, re, sys, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
R = lambda *p: os.path.join(ROOT, *p)
rd = lambda p: open(R(p), encoding='utf-8').read()

SITES = {
    'lsa': {'dir': '', 'name': '勞基法法典', 'data': 'data/lsa-data.js', 'howto': 'docs/使用說明.txt'},
    'civil': {'dir': 'civil', 'name': '民法法典', 'data': 'data/civil-data.js', 'howto': 'docs/民法法典使用說明.txt'},
}
site = SITES[sys.argv[1] if len(sys.argv) > 1 else 'lsa']
D = site['dir']
up = '../' if D else ''

html = rd(os.path.join(D, 'index.html'))
css, data, app = rd('app.css'), rd(os.path.join(D, site['data'])), rd('app.js')
icon = base64.b64encode(open(R(D, 'icons/icon-192.png'), 'rb').read()).decode()
touch = base64.b64encode(open(R(D, 'icons/apple-touch-icon.png'), 'rb').read()).decode()

# PWA bits only work when served over http(s)
html = re.sub(r'\s*<link rel="manifest"[^>]*>', '', html)
html = html.replace('<link rel="icon" href="icons/icon-192.png">', f'<link rel="icon" href="data:image/png;base64,{icon}">')
html = html.replace('<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">', f'<link rel="apple-touch-icon" href="data:image/png;base64,{touch}">')
# never let inlined code close the surrounding tag
safe = lambda s: s.replace('</script', '<\\/script').replace('</style', '<\\/style')
html = html.replace(f'<link rel="stylesheet" href="{up}app.css">', '<style>\n' + safe(css) + '\n</style>')
html = html.replace(f'<script src="{site["data"]}"></script>', '<script>\n' + safe(data) + '\n</script>')
html = html.replace(f'<script src="{up}app.js"></script>', '<script>\n' + safe(app) + '\n</script>')
assert 'app.js"' not in html and 'app.css"' not in html and site['data'] + '"' not in html

os.makedirs(R('dist'), exist_ok=True)
name = site['name']
out = R('dist', name + '.html')
open(out, 'w', encoding='utf-8').write(html)

howto = rd(site['howto']) if os.path.exists(R(site['howto'])) else ''
z = R('dist', name + '-mac.zip')
with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as zf:
    zf.write(out, f'{name}/{name}.html')
    if howto:
        zf.writestr(f'{name}/使用說明.txt', howto)
print(out, os.path.getsize(out))
print(z, os.path.getsize(z))
