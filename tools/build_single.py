"""Build one self-contained offline file: dist/勞基法法典.html

Inlines app.css, data/lsa-data.js and app.js into index.html and embeds the icon, so the
file can be copied to any computer and opened by double-click (no server, no network).
Then zips it with a short how-to as dist/勞基法法典-mac.zip.
"""
import base64, os, re, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
R = lambda *p: os.path.join(ROOT, *p)
rd = lambda p: open(R(p), encoding='utf-8').read()

html = rd('index.html')
css, data, app = rd('app.css'), rd('data/lsa-data.js'), rd('app.js')
icon = base64.b64encode(open(R('icons/icon-192.png'), 'rb').read()).decode()
touch = base64.b64encode(open(R('icons/apple-touch-icon.png'), 'rb').read()).decode()

# PWA bits only work when served over http(s)
html = re.sub(r'\s*<link rel="manifest"[^>]*>', '', html)
html = html.replace('<link rel="icon" href="icons/icon-192.png">', f'<link rel="icon" href="data:image/png;base64,{icon}">')
html = html.replace('<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">', f'<link rel="apple-touch-icon" href="data:image/png;base64,{touch}">')
# never let inlined code close the surrounding tag
safe = lambda s: s.replace('</script', '<\\/script').replace('</style', '<\\/style')
html = html.replace('<link rel="stylesheet" href="app.css">', '<style>\n' + safe(css) + '\n</style>')
html = html.replace('<script src="data/lsa-data.js"></script>', '<script>\n' + safe(data) + '\n</script>')
html = html.replace('<script src="app.js"></script>', '<script>\n' + safe(app) + '\n</script>')
assert 'src="app.js"' not in html and 'href="app.css"' not in html

os.makedirs(R('dist'), exist_ok=True)
out = R('dist', '勞基法法典.html')
open(out, 'w', encoding='utf-8').write(html)

howto = rd('docs/使用說明.txt') if os.path.exists(R('docs/使用說明.txt')) else ''
z = R('dist', '勞基法法典-mac.zip')
with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as zf:
    zf.write(out, '勞基法法典/勞基法法典.html')
    if howto:
        zf.writestr('勞基法法典/使用說明.txt', howto)
print(out, os.path.getsize(out))
print(z, os.path.getsize(z))
