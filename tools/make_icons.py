"""Generate app icons (book with a character).

Usage: python3 tools/make_icons.py                       # 勞基法法典 → icons/
       python3 tools/make_icons.py 民 民法典 "#6b2b2b" civil/icons
"""
import os, sys
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT = '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'

CH, SUB, BG, DIR = (sys.argv[1:5] if len(sys.argv) > 4 else ('勞', '基準法', '#1f3a5f', 'icons'))

def icon(size, path, pad=0.0):
    im = Image.new('RGB', (size, size), BG)
    d = ImageDraw.Draw(im)
    s = size
    # page
    m = int(s * (0.16 + pad))
    d.rounded_rectangle([m, int(s * 0.14 + pad * s), s - m, s - int(s * 0.14 + pad * s)], radius=int(s * 0.05), fill='#fffdf8')
    d.rectangle([m, int(s * 0.14 + pad * s), m + int(s * 0.06), s - int(s * 0.14 + pad * s)], fill='#c9a24a')
    f = ImageFont.truetype(FONT, int(s * (0.42 - pad * 0.8)))
    t = CH
    bb = d.textbbox((0, 0), t, font=f)
    d.text(((s - (bb[2] - bb[0])) / 2 - bb[0] + s * 0.03, (s - (bb[3] - bb[1])) / 2 - bb[1] - s * 0.04), t, font=f, fill=BG)
    f2 = ImageFont.truetype(FONT, int(s * (0.09 - pad * 0.1)))
    t2 = SUB
    bb = d.textbbox((0, 0), t2, font=f2)
    d.text(((s - (bb[2] - bb[0])) / 2 - bb[0] + s * 0.03, s * (0.70 - pad * 0.3)), t2, font=f2, fill='#57606a')
    im.save(path)

icon(512, os.path.join(ROOT, DIR, 'icon-512.png'), pad=0.04)
icon(192, os.path.join(ROOT, DIR, 'icon-192.png'))
icon(180, os.path.join(ROOT, DIR, 'apple-touch-icon.png'))
print('ok')
