"""Parse 立法院法律系統「法條沿革」pages into per-article history with reasons.

Usage: python3 -I tools/parse_ly.py OUT.json PAGE1.html [PAGE2.html ...]
(several pages are merged, e.g. 民法's five 編; fetch them with tools/fetch_ly.js)

Output: {"source": ..., "articles": {"30-1": [{"d": "0851206", "k": "增訂", "lines": [{"i":0,"t":...}], "r": "理由…"}, ...]}}
  d  date the Legislative Yuan passed the text (民國 YYYMMDD)
  k  制定 / 增訂 / 修正 (as labelled by the source)
  r  立法理由 or 修正理由 (absent when the source has none, e.g. 民法 as enacted in 1929-1930)
"""
import html, json, re, sys

CN = {'〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}
ITEM = re.compile(r'^[一二三四五六七八九十百]+、')
SUB = re.compile(r'^（[一二三四五六七八九十百]+）')


def cn2n(s):
    n = cur = 0
    for ch in s:
        if ch == '千':
            n += (cur or 1) * 1000; cur = 0
        elif ch == '百':
            n += (cur or 1) * 100; cur = 0
        elif ch == '十':
            n += (cur or 1) * 10; cur = 0
        else:
            cur = CN.get(ch, 0)
    return n + cur


def art_no(s):
    s = re.sub(r'\s+', '', s)
    m = re.fullmatch(r'第([〇零一二三四五六七八九十百千]+)條(?:之([一二三四五六七八九十]+))?', s)
    if not m:
        return None
    return str(cn2n(m.group(1))) + ('-%d' % cn2n(m.group(2)) if m.group(2) else '')


def cell(raw):
    t = re.sub(r'<br\s*/?>', '\n', raw)
    t = html.unescape(re.sub(r'<[^>]+>', '', t))
    return [r.strip().strip('　').strip() for r in t.split('\n') if r.strip().strip('　')]


def lines(raw):
    out = []
    for r in cell(raw):
        out.append({'i': 4 if ITEM.match(r) else 6 if SUB.match(r) else 0, 't': r})
    return out


TOKEN = re.compile(r'<font class="artino">(.*?)</font>|<font class="upddate">\((\d{7})(?:&nbsp;|\s)*([^)]*)\)</font>|<td class="artiupd_TH_2">(.*?)</td>|<td class="artiupd_RS_2">(.*?)</td>', re.S)


def parse(path, arts):
    s = open(path, encoding='utf-8').read()
    no = ver = None
    for m in TOKEN.finditer(s):
        if m.group(1) is not None:
            no = art_no(html.unescape(re.sub(r'<[^>]+>', '', m.group(1))))
            ver = None
            if no and no not in arts:
                arts[no] = []
        elif m.group(2) is not None and no:
            ver = {'d': m.group(2), 'k': m.group(3).strip()}
            arts[no].append(ver)
        elif m.group(4) is not None and ver is not None:
            ver['lines'] = lines(m.group(4))
        elif m.group(5) is not None and ver is not None:
            r = '\n'.join(cell(m.group(5)))
            if r:
                ver['r'] = r


def main(out, pages):
    arts = {}
    for p in pages:
        parse(p, arts)
    for v in arts.values():
        v.sort(key=lambda x: x['d'])
    json.dump({'source': '立法院法律系統（lis.ly.gov.tw）法條沿革', 'articles': arts}, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    nv = sum(len(v) for v in arts.values())
    nr = sum(1 for v in arts.values() for x in v if 'r' in x)
    print('%s: %d 條, %d 個版本, %d 則理由' % (out, len(arts), nv, nr))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
