"""Make dist/casebook-artifact.html: casebook/ with CSS and JS inlined, PWA-only tags removed
(for publishing as a claude.ai Artifact preview)."""
import os, re
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CB = os.path.join(ROOT, 'casebook')
s = open(os.path.join(CB, 'index.html'), encoding='utf-8').read()
css = open(os.path.join(CB, 'app.css'), encoding='utf-8').read()
js = open(os.path.join(CB, 'app.js'), encoding='utf-8').read()
s = re.sub(r'<!doctype html>\s*|</?html[^>]*>\s*|</?head>\s*|</?body>\s*', '', s, flags=re.I)
s = re.sub(r'\s*<meta (charset|name="viewport"|name="apple|name="mobile|name="theme-color")[^>]*>', '', s)
s = re.sub(r'\s*<link rel="(manifest|icon|apple-touch-icon)"[^>]*>', '', s)
s = s.replace('<link rel="stylesheet" href="app.css">', '<style>\n' + css + '\n</style>')
s = s.replace('<script src="app.js"></script>', '<script>\n' + js + '\n</script>')
s = s.replace('</header>', '</header>\n    <div class="notice" style="margin:10px 20px 0">試用版：此預覽中無法列印、下載 Word／CSV、匯出行事曆、連結 Google 日曆或備份。正式使用請部署 casebook/ 後在 iPad／Mac 加入主畫面。</div>', 1)
MANUAL = 'https://claude.ai/artifact/WL6TG6o1yKNS3RMV1yXpTL'  # 使用說明書的線上版本
s = s.replace('href="manual.html"', 'href="' + MANUAL + '" target="_blank" rel="noopener"')
s = s.replace("it('manual.html'", "it('" + MANUAL + "'").replace('href="manual.html"', 'href="' + MANUAL + '" target="_blank"')
os.makedirs(os.path.join(ROOT, 'dist'), exist_ok=True)
open(os.path.join(ROOT, 'dist/casebook-artifact.html'), 'w', encoding='utf-8').write(s.strip() + '\n')
print('ok', len(s))
