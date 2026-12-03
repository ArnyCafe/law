"""Make dist/artifact.html (勞基法法典) or dist/civil-artifact.html (民法法典, arg `civil`):
the site's index.html without the document skeleton and PWA-only tags, for publishing as a
claude.ai Artifact. Supporting files are published at app.css, app.js and data/<data file>."""
import os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
civil = len(sys.argv) > 1 and sys.argv[1] == 'civil'
s = open(os.path.join(ROOT, 'civil/index.html' if civil else 'index.html'), encoding='utf-8').read()
s = re.sub(r'<!doctype html>\s*|</?html[^>]*>\s*|</?head>\s*|</?body>\s*', '', s, flags=re.I)
s = re.sub(r'\s*<meta (charset|name="viewport"|name="apple|name="mobile|name="theme-color")[^>]*>', '', s)
s = re.sub(r'\s*<link rel="(manifest|icon|apple-touch-icon)"[^>]*>', '', s)
s = s.replace('"../app.css"', '"app.css"').replace('"../app.js"', '"app.js"')
os.makedirs(os.path.join(ROOT, 'dist'), exist_ok=True)
open(os.path.join(ROOT, 'dist/civil-artifact.html' if civil else 'dist/artifact.html'), 'w', encoding='utf-8').write(s.strip() + '\n')
print('ok')
