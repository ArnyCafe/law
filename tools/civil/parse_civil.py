"""Parse the pages fetched by tools/civil/fetch_moj.py (+ fetch_rela.py) into compact JSON.

Usage: python3 tools/civil/parse_civil.py FETCHDIR
Writes civil/data/raw/law.json   現行條文、編章節款、各條制定日、歷次公布及修正條文（新舊對照）
       civil/data/raw/cases.json 大法官解釋、憲法法庭判決、最高法院判例（依條號歸類）
       civil/data/raw/impl.json  民法各編施行法
"""
import glob, hashlib, html, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'civil/data/raw')
F = sys.argv[1]

ROW = re.compile(r'<div class="h3 char-(\d)">(.*?)</div>|<div class="row"><div class="col-no">(.*?)</div><div class="col-data(?:"><div class="law-article">(.*?)</div>\s*</div></div>| text-pre">(.*?)</div></div>)', re.S)
LINE = re.compile(r'<div class="(line-\d+)( show-number)?">(.*?)</div>', re.S)
ITEM = re.compile(r'^[一二三四五六七八九十]+(?:、|　|\s{2})')
ITEM_FIX = re.compile(r'^([一二三四五六七八九十]+)(?:　|\s{2,})')
SUB = re.compile(r'^（[一二三四五六七八九十]+）')
CN = {'〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}


def clean(s):
    return html.unescape(re.sub(r'<[^>]+>', '', s)).strip()


def width(s):
    return sum(1 if ord(c) < 0x2E80 else 2 for c in s)


def unwrap(raw):
    """Old (歷史法規) pages are pre-formatted with hard wraps; rebuild logical lines."""
    rows = html.unescape(re.sub(r'<[^>]+>', '', raw)).split('\n')
    rows = [r.rstrip() for r in rows if r.strip()]
    W = max(width(r) for r in rows) if rows else 0
    out, prevfull = [], False
    for r in rows:
        if out and (r.startswith(' ') or r.startswith('　') or re.match(r'^[，。、；：）」』]', r.strip()) or (prevfull and not ITEM.match(r) and not SUB.match(r) and not out[-1]['t'].endswith(('。', '：')))):
            out[-1]['t'] += r.strip()
        else:
            it, sub = bool(ITEM.match(r)), bool(SUB.match(r))
            out.append({'i': 4 if it else (6 if sub else 0), 't': r.strip()})
        prevfull = width(r) >= W - 2
    for o in out:
        o['t'] = ITEM_FIX.sub(r'\1、', o['t'])
    return out


def parse(path):
    s = open(path, encoding='utf-8').read()
    heads, arts, cur = [], [], -1
    for m in ROW.finditer(s):
        if m.group(1) is not None:
            heads.append({'t': re.sub(r'\s+', ' ', clean(m.group(2))), 'lv': int(m.group(1))})
            cur = len(heads) - 1
            continue
        no = re.sub(r'[第條\s]', '', clean(m.group(3)))
        if m.group(4) is None:
            lines = unwrap(m.group(5))
        else:
            lines = [{'i': int(lm.group(1)[5:]), 't': clean(lm.group(3))} for lm in LINE.finditer(m.group(4))]
        arts.append({'no': no, 'h': cur, 'lines': lines})
    return {'heads': heads, 'articles': arts}


def norm(lines):
    return re.sub(r'\s', '', ''.join(l['t'] for l in lines))


def cn2n(s):
    n = cur = 0
    for ch in s:
        if ch == '千': n += (cur or 1) * 1000; cur = 0
        elif ch == '百': n += (cur or 1) * 100; cur = 0
        elif ch == '十': n += (cur or 1) * 10; cur = 0
        else: cur = CN.get(ch, 0)
    return n + cur


def key(no):
    return [int(p) for p in no.split('-')]


def roc(d):
    return '%d.%s.%s' % (int(d[:4]) - 1911, d[4:6], d[6:])


# ---------------------------------------------------------------- versions
hist = json.load(open(os.path.join(F, 'history.json'), encoding='utf-8'))
dates = sorted({h['date'] for h in hist})
cur = parse(os.path.join(F, 'ver', 'current.html'))
vers = {d: parse(os.path.join(F, 'ver', d + '.html')) for d in dates if os.path.exists(os.path.join(F, 'ver', d + '.html'))}
if dates[-1] not in vers:  # 最新一次公布即現行條文（歷史法規頁不提供）
    vers[dates[-1]] = cur
last = vers[max(vers)]
assert [norm(a['lines']) for a in last['articles']] == [norm(a['lines']) for a in cur['articles']], 'latest old version != current'

ENACT = [d for d in dates if any(h['date'] == d and '制定公布' in h['text'] for h in hist)]

# canonical line structure: newest version having the same text (current pages are well structured)
canon = {}
for d in sorted(vers, reverse=True):
    for a in vers[d]['articles']:
        canon.setdefault((a['no'], norm(a['lines'])), a['lines'])
for a in cur['articles']:
    canon[(a['no'], norm(a['lines']))] = a['lines']

DEL = re.compile(r'^[（(]刪除[)）]$')


def named(texts):
    """Article numbers listed in the promulgation orders (第 159、160、1113-2～1113-10 條)."""
    out = set()
    for t in texts:
        for seg in re.findall(r'第\s*([0-9\-～、，\s]+?)\s*條', t):
            for part in re.split(r'[、，\s]+', seg):
                if not part:
                    continue
                if '～' in part:
                    a, b = part.split('～')
                    if '-' in a and '-' in b and a.split('-')[0] == b.split('-')[0]:
                        base = a.split('-')[0]
                        out.update('%s-%d' % (base, i) for i in range(int(a.split('-')[1]), int(b.split('-')[1]) + 1))
                    elif '-' not in a and '-' not in b:
                        out.update(str(i) for i in range(int(a), int(b) + 1))
                    else:
                        out.update([a, b])
                else:
                    out.add(part)
    return out


# Pages of the database get editorial fixes (punctuation, typos) over time. A text difference is
# an amendment only when the order names the article or the article is added / deleted; any
# other difference is an editorial correction, and the corrected wording is used for older versions.
alias = {}  # (no, old norm) -> newer norm


def final(no, t):
    seen = set()
    while (no, t) in alias and t not in seen:
        seen.add(t)
        t = alias[(no, t)]
    return t


enact_of, amendments, prev, editorial = {}, [], {}, 0
raw = []  # (entry, no, typ, old lines, new lines)
for d in dates:
    now = {a['no']: a for a in vers[d]['articles']} if d in vers else prev
    texts = [h['text'] for h in hist if h['date'] == d]
    nm = named(texts)
    entry = {'date': d, 'roc': roc(d), 'desc': '\n'.join(texts), 'changes': []}
    if d in ENACT:
        entry['enact'] = True
        m = [re.search(r'制定公布(.*?全文.*?條)', t) for t in texts]
        entry['short'] = '制定公布' + '、'.join(x.group(1) for x in m if x).replace('  ', ' ')
    for no in sorted(set(prev) | set(now), key=key):
        o, n = prev.get(no), now.get(no)
        if n and not o:
            if d in ENACT:
                enact_of[no] = d
                continue
            typ = 'add'
        elif o and not n:
            typ = 'del'
        else:
            on, nn = norm(o['lines']), norm(n['lines'])
            if on == nn:
                continue
            typ = 'del' if DEL.match(nn) else ('add' if DEL.match(on) else 'mod')
            if typ == 'mod' and no not in nm:
                alias[(no, on)] = nn
                editorial += 1
                continue
        raw.append((entry, no, typ, o['lines'] if o else [], n['lines'] if n else []))
    amendments.append(entry)
    prev = now

for entry, no, typ, ol, nl in raw:
    on, nn = final(no, norm(ol)) if ol else '', final(no, norm(nl)) if nl else ''
    if ol and nl and on == nn:
        continue
    entry['changes'].append({'no': no, 'type': typ,
                             'old': canon.get((no, on), ol) if ol else [],
                             'new': canon.get((no, nn), nl) if nl else []})
for entry in amendments:
    if not entry['changes'] and not entry.get('enact'):
        entry['short'] = re.sub(r'^.*?號\s*令', '', entry['desc'].replace('\n', ' '))[:60]
print('editorial corrections ignored:', editorial)

articles = [{'no': a['no'], 'ch': a['h'], 'lines': a['lines']} for a in cur['articles']]
first = dates[0]
for a in articles:
    e = enact_of.get(a['no'])
    if e and e != first:
        a['e'] = e

# 現行法修正日期（最後一次公布）
law = {'heads': cur['heads'], 'articles': articles, 'amendments': amendments}
json.dump(law, open(os.path.join(OUT, 'law.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('heads', len(cur['heads']), 'articles', len(articles), 'versions', len(dates))
for am in amendments:
    print(am['roc'], am.get('short', '') or '', len(am['changes']), ' '.join(c['no'] + c['type'][0] for c in am['changes'][:20]))

# ---------------------------------------------------------------- related cases
TY = {'C': 'J', 'CJ': 'K', 'J': 'P'}
cases = {}
order = {a['no']: i for i, a in enumerate(articles)}
for fn in glob.glob(os.path.join(F, 'rela', '*.json')):
    no = os.path.basename(fn)[:-5]
    r = json.load(open(fn, encoding='utf-8'))
    for ty, lst in r.items():
        for it in lst:
            t = TY[ty]
            title = re.sub(r'\s+', ' ', it['title']).strip()
            cid = t + hashlib.md5((t + title + it.get('url', '')).encode()).hexdigest()[:8]
            m = re.search(r'民國\s*(\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日', it.get('date', ''))
            c = cases.setdefault(cid, {
                'id': cid, 'type': t, 'title': title,
                'date': '%s.%02d.%02d' % (m.group(1), int(m.group(2)), int(m.group(3))) if m else it.get('date', ''),
                'd': (int(m.group(1)) + 1911) * 10000 + int(m.group(2)) * 100 + int(m.group(3)) if m else 0,
                'summary': re.sub(r'(?<=[^\x00-\x7f])\s+(?=[^\x00-\x7f])', '', it.get('text', '')).strip(),
                'arts': [], 'url': it.get('url', ''), 'src': '全國法規資料庫'})
            if it.get('flag'):
                c['flag'] = it['flag']
            if no not in c['arts']:
                c['arts'].append(no)
for c in cases.values():
    c['arts'].sort(key=lambda n: order.get(n, 9999))
cl = sorted(cases.values(), key=lambda c: ('JKP'.index(c['type']), -c['d']))
json.dump(cl, open(os.path.join(OUT, 'cases.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('cases', len(cl), {t: sum(1 for c in cl if c['type'] == t) for t in 'JKP'})

# ---------------------------------------------------------------- 施行法
SHORT = {'B0000002': '總則施行法', 'B0000003': '債編施行法', 'B0000004': '物權編施行法', 'B0000005': '親屬編施行法', 'B0000006': '繼承編施行法'}
impl = []
for pc in SHORT:
    path = os.path.join(F, 'impl', pc + '.html')
    s = open(path, encoding='utf-8').read()
    t = re.sub(r'[ \t\r]+', ' ', html.unescape(re.sub(r'<[^>]+>', '\n', s)))
    name = re.search(r'法規名稱：\s*\n\s*(\S+)', t)
    date = re.search(r'(修正日期|公布日期)：\s*\n\s*民國\s*(\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日', t)
    p = parse(path)
    impl.append({'pcode': pc, 'name': name.group(1) if name else pc, 'short': SHORT[pc],
                 'dateKind': date.group(1) if date else '',
                 'roc': '%s.%02d.%02d' % (date.group(2), int(date.group(3)), int(date.group(4))) if date else '',
                 'articles': [{'no': a['no'], 'ch': p['heads'][a['h']]['t'] if a['h'] >= 0 else None, 'lines': a['lines']} for a in p['articles']],
                 'url': 'https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=' + pc})
    print(pc, impl[-1]['name'], impl[-1]['roc'], len(p['articles']))
json.dump(impl, open(os.path.join(OUT, 'impl.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
