"""Generate casebook/ app icons."""
import os
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT = '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'

def icon(size, path, pad=0.0):
    s = size
    im = Image.new('RGB', (s, s), '#1d3557')
    d = ImageDraw.Draw(im)
    m = int(s * (0.18 + pad))
    d.rounded_rectangle([m, m, s - m, s - m], radius=int(s * 0.06), fill='#fdfcf8')
    d.rectangle([m, m, s - m, m + int(s * 0.1)], fill='#c8553d')
    f = ImageFont.truetype(FONT, int(s * (0.36 - pad)))
    bb = d.textbbox((0, 0), '律', font=f)
    d.text(((s - (bb[2] - bb[0])) / 2 - bb[0], (s - (bb[3] - bb[1])) / 2 - bb[1] + s * 0.05), '律', font=f, fill='#1d3557')
    im.save(path)

icon(512, os.path.join(ROOT, 'casebook/icons/icon-512.png'), pad=0.05)
icon(192, os.path.join(ROOT, 'casebook/icons/icon-192.png'))
icon(180, os.path.join(ROOT, 'casebook/icons/apple-touch-icon.png'))
print('ok')
