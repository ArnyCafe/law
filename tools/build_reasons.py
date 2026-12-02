"""Build data/curated/reasons.json from data/raw/ly/*.json (Legislative Yuan API v2).

LY versions are dated by third reading; they are matched in order to the promulgation
dates in data/raw/versions.json (24 each). For every version, articles marked
版本追蹤 == "new" (changed in that version) get their 立法理由.
"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LY = os.path.join(ROOT, 'data/raw/ly')
CN = {'〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}


def cn2n(s):
    n = cur = 0
    for ch in s:
        if ch == '百': n += (cur or 1) * 100; cur = 0
        elif ch == '十': n += (cur or 1) * 10; cur = 0
        else: cur = CN.get(ch, 0)
    return n + cur


def artno(t):
    m = re.match(r'第([〇一二三四五六七八九十百]+)條(?:之([一二三四五六七八九十]+))?', t or '')
    if not m: return None
    return str(cn2n(m.group(1))) + ('-' + str(cn2n(m.group(2))) if m.group(2) else '')


vers = json.load(open(os.path.join(LY, 'versions.json'), encoding='utf-8'))['lawversions']
vers.sort(key=lambda v: v['日期'])
moj_dates = sorted(json.load(open(os.path.join(ROOT, 'data/raw/versions.json'), encoding='utf-8')))
assert len(vers) == len(moj_dates), (len(vers), len(moj_dates))

reasons, report = {}, []
for v, date in zip(vers, moj_dates):
    rows = json.load(open(os.path.join(LY, v['版本編號'].split(':')[1] + '.json'), encoding='utf-8'))
    changed = []
    for r in rows:
        no = artno(r.get('條號'))
        if not no:
            continue
        if v['動作'] != '制定' and r.get('版本追蹤') != 'new':
            continue
        text = (r.get('立法理由') or '').strip()
        if not text:
            continue
        g = v['歷程'][-1] if v.get('歷程') else {}
        src = '立法院法律系統（三讀 %s%s）' % (v['日期'], '，立法紀錄 ' + g['立法紀錄'] if g.get('立法紀錄') else '')
        reasons[date + '|' + no] = {'text': re.sub(r'[ \t]+', '', text.replace('　', '')).rstrip(',，'), 'src': src}
        changed.append(no)
    report.append((date, v['日期'], changed))

json.dump(reasons, open(os.path.join(ROOT, 'data/curated/reasons.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('reasons', len(reasons))
for r in report:
    print(r[0], r[1], len(r[2]), r[2][:12])
