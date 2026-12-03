"""Build the six-codes library: data/laws/<pcode>.js + data/laws/catalog.js

Source: 全國法規資料庫 open data, all current laws in one file
  curl -o ChLaw.zip https://law.moj.gov.tw/api/Ch/Law/JSON && unzip ChLaw.zip   # -> ChLaw.json

Usage: python3 -I tools/build_laws.py path/to/ChLaw.json

勞動基準法 (N0030001) keeps the richer data of data/lsa-data.js (article-by-article
amendment history, 大法官解釋, curated 判決 / 函釋); its text is identical to the API's.
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'laws')

# category -> [(law name, short name used in the UI or None)]
CATALOG = [
    ('憲法', [('中華民國憲法', '憲法'), ('中華民國憲法增修條文', '憲法增修條文'), ('憲法訴訟法', None)]),
    ('民事法', [('民法', None), ('消費者保護法', '消保法'), ('涉外民事法律適用法', '涉外民事法'), ('公司法', None), ('土地法', None), ('公寓大廈管理條例', '公寓大廈條例')]),
    ('刑事法', [('中華民國刑法', '刑法'), ('毒品危害防制條例', '毒品條例'), ('貪污治罪條例', '貪污條例'), ('洗錢防制法', None), ('跟蹤騷擾防制法', '跟騷法')]),
    ('行政法', [('行政程序法', None), ('行政罰法', None), ('行政執行法', None), ('訴願法', None), ('國家賠償法', None), ('政府資訊公開法', None), ('地方制度法', None), ('個人資料保護法', '個資法')]),
    ('訴訟法', [('民事訴訟法', '民訴法'), ('刑事訴訟法', '刑訴法'), ('行政訴訟法', '行訴法'), ('強制執行法', None), ('非訟事件法', None), ('家事事件法', None), ('勞動事件法', None)]),
    ('勞動法', [('勞動基準法', '勞基法'), ('勞工退休金條例', '勞退條例'), ('勞工保險條例', '勞保條例'), ('勞工職業災害保險及保護法', '災保法'), ('職業安全衛生法', '職安法'), ('性別平等工作法', '性平工作法'), ('勞資爭議處理法', None), ('工會法', None), ('團體協約法', None), ('就業服務法', '就服法'), ('大量解僱勞工保護法', '大解法')]),
]
# how other statutes refer to these laws in their text (besides the full name)
ALIASES = {'刑法': '中華民國刑法', '憲法': '中華民國憲法', '憲法增修條文': '中華民國憲法增修條文'}

LV = {'編': 1, '章': 2, '節': 3, '款': 4, '目': 5}
CH_RE = re.compile(r'^第\s*[一二三四五六七八九十百〇零]+\s*(編|章|節|款|目)')
ITEM = re.compile(r'^[一二三四五六七八九十百]+、')
SUB = re.compile(r'^（[一二三四五六七八九十百]+）')


def chapter(raw):
    t = re.sub(r'\s+', ' ', raw.strip())
    # 「第 一 編 總則」→「第一編 總則」, 「第 四 章 之 一」→「第四章之一」
    t = re.sub(r'第 (\S+) (編|章|節|款|目)(?: 之 (\S+))?', lambda m: '第%s%s%s' % (m.group(1), m.group(2), '之' + m.group(3) if m.group(3) else ''), t)
    t = re.sub(r'(編|章|節|款|目)之 (\S)', r'\1之\2', t)
    m = CH_RE.match(t)
    lv = LV[m.group(1)] if m else (len(raw) - len(raw.lstrip(' '))) // 3 + 1
    return {'t': t, 'lv': lv}


def lines(content):
    out = []
    for r in content.replace('\r\n', '\n').split('\n'):
        r = r.strip()
        if not r:
            continue
        i = 4 if ITEM.match(r) else 6 if SUB.match(r) else 0
        out.append({'i': i, 't': r})
    return out


def expand(part):
    """'30-1' -> ['30-1']; '1092～1101' -> ['1092'..'1101']; '165-1～165-4' -> [...]"""
    if '～' not in part:
        return [part] if re.fullmatch(r'\d+(?:-\d+)?', part) else []
    a, b = part.split('～', 1)
    if re.fullmatch(r'\d+', a) and re.fullmatch(r'\d+', b) and int(b) - int(a) < 400:
        return [str(i) for i in range(int(a), int(b) + 1)]
    ma, mb = re.fullmatch(r'(\d+)-(\d+)', a), re.fullmatch(r'(\d+)-(\d+)', b)
    if ma and mb and ma.group(1) == mb.group(1):
        return ['%s-%d' % (ma.group(1), i) for i in range(int(ma.group(2)), int(mb.group(2)) + 1)]
    return [x for x in (a, b) if re.fullmatch(r'\d+(?:-\d+)?', x)]


def histories(raw):
    """Split the official history note into entries and find the articles each one names."""
    items, cur = [], None
    for r in (raw or '').replace('\r\n', '\n').split('\n'):
        m = re.match(r'^\s*(\d+)\.\s*(.*)$', r)
        if m:
            cur = [m.group(2).strip()]
            items.append(cur)
        elif cur is not None:
            # a second decree inside the same entry starts on its own line
            cur.append(('\n' if re.match(r'^\s*中華民國', r) else '') + r.strip())
        elif r.strip():
            cur = [r.strip()]
            items.append(cur)
    out = []
    for parts in items:
        # the source hard-wraps lines, even in the middle of numbers: join without spaces
        joined = ''.join(parts)
        t = re.sub(r'(?<=[　-鿿，；、。）])[ \t]+|[ \t]+(?=[　-鿿，；、。（])', '', joined)
        t = re.sub(r'[ \t]{2,}', ' ', t).strip()
        compact = re.sub(r'\s+', '', joined)
        nos = []
        for seg in re.findall(r'第([0-9\-～、]+)條', compact):
            for p in seg.split('、'):
                nos += expand(p)
        out.append({'t': t, 'nos': sorted(set(nos), key=lambda x: [int(y) for y in x.split('-')])})
    return out


def from_api(l, short, cat):
    chapters, arts, c = [], [], -1
    for a in l['LawArticles']:
        if a['ArticleType'] == 'C':
            chapters.append(chapter(a['ArticleContent']))
            c = len(chapters) - 1
        elif a['ArticleType'] == 'A':
            no = re.sub(r'[第條\s]', '', a['ArticleNo'])
            arts.append({'no': no, 'c': c, 'lines': lines(a['ArticleContent'])})
    return {
        'id': l['LawURL'].split('pcode=')[1], 'name': l['LawName'], 'short': short or l['LawName'], 'cat': cat,
        'modified': l['LawModifiedDate'], 'url': l['LawURL'], 'en': l.get('EngLawName', ''),
        'effNote': re.sub(r'\s*\r\n\s*', '', l.get('LawEffectiveNote') or ''),
        'histories': histories(l.get('LawHistories')), 'chapters': chapters, 'articles': arts,
    }


def lsa(base):
    """勞動基準法 from data/lsa-data.js (keeps amendment diff, interpretations, cases)."""
    s = open(os.path.join(ROOT, 'data', 'lsa-data.js'), encoding='utf-8').read()
    d = json.loads(s[s.index('{'):s.rstrip().rstrip(';').rindex('}') + 1])
    chs = [chapter(t) for t in d['chapters']]
    idx = {t: i for i, t in enumerate(d['chapters'])}
    base = dict(base)
    base['articles'] = [{'no': a['no'], 'c': idx.get(a['ch'], -1), 'lines': a['lines']} for a in d['articles']]
    base['chapters'] = chs
    base['amendments'] = d['amendments']
    base['interps'] = d['interps']
    base['cases'] = d.get('cases', [])
    return base


LY = os.path.join(ROOT, 'data', 'raw', 'ly')
HALF_ITEM = re.compile(r'^\(([一二三四五六七八九十百]+)\)')


def norm_text(lines):
    return re.sub(r'[\s\u3000]', '', ''.join(l['t'] for l in lines))


BOOKS = os.path.join(ROOT, 'data', 'raw', 'books')
CN_COURT = {'統': ('大理院', '統字', '解釋'), '解': ('最高法院', '解字', '解釋'), '院': ('司法院', '院字', '解釋'), '院解': ('司法院', '院解字', '解釋')}


def cite_title(cite):
    """'23院1175' → 司法院院字第1175號解釋；'4上212' → 大理院4年上字第212號判例；'65台上2436' → 最高法院65年台上字第2436號判例"""
    m = re.fullmatch(r'釋(\d+)', cite)
    if m:
        return '司法院釋字第%s號解釋' % m.group(1), None
    m = re.fullmatch(r'(\d+)(統|院解|院|解)(\d+)', cite)
    if m:
        court, word, kind = CN_COURT[m.group(2)]
        return '%s%s第%s號%s' % (court, word, m.group(3), kind), '民國%s年' % m.group(1)
    m = re.fullmatch(r'(\d+)([^\d]+)(\d+)', cite)
    if m:
        court = '大理院' if int(m.group(1)) <= 16 else '最高法院'
        return '%s%s年%s字第%s號判例' % (court, m.group(1), m.group(2), m.group(3)), '民國%s年' % m.group(1)
    return cite, None


def book(law):
    """data/raw/books/<pcode>.json: material proofread from a printed compilation (see that file's "source").

    {"source": ..., "reasons": {"1": "謹按…"}, "heads": [{"head": "第一章 法例", "text": ...}],
     "items": [{"t": "J"|"P", "cite": "23院1175", "arts": ["1"], "text": ...}]}
    Only public government texts are kept (立法理由, 解釋, 判例; 著作權法第9條).
    """
    path = os.path.join(BOOKS, law['id'] + '.json')
    if not os.path.exists(path):
        return None
    bk = json.load(open(path, encoding='utf-8'))
    cases = []
    for i, it in enumerate(bk.get('items', [])):
        title, date = cite_title(it['cite'])
        cases.append({'id': 'b%s-%d' % (law['id'], i), 'type': 'J' if it['t'] == 'J' else 'S', 'title': title, 'date': date or '',
                      'topic': '', 'summary': it['text'], 'arts': it['arts'], 'src': bk.get('short', '')})
    law['cases'] = law.get('cases', []) + cases
    key = lambda t: re.sub(r'\s+', '', t)
    idx = {key(c['t']): i for i, c in enumerate(law['chapters'])}
    heads = {}
    for hd in bk.get('heads', []):
        i = idx.get(key(hd['head']))
        if i is not None:
            heads[str(i)] = hd['text']
        else:
            print('    !! 找不到章節：', hd['head'])
    if heads:
        law['headReasons'] = heads
    print('    書面資料：立法理由 %d 條、章節理由 %d、解釋 %d、判例 %d' % (
        len(bk.get('reasons', {})), len(heads), sum(1 for c in cases if c['type'] == 'J'), sum(1 for c in cases if c['type'] == 'S')))
    return bk


def history(law, bk=None):
    """data/raw/ly/<pcode>.json (tools/parse_ly.py) → every version of every article with its reason.

    The latest version is shown with the official current text (全國法規資料庫); when the 立法院 transcription
    differs (mostly punctuation or 之／身份 in the 1929-30 text of 民法) the version keeps a flag `ly`.
    """
    path = os.path.join(LY, law['id'] + '.json')
    if not os.path.exists(path):
        return None
    src = json.load(open(path, encoding='utf-8'))['articles']
    cur = {a['no']: a for a in law['articles']}
    arts, differ = {}, 0
    for no, vs in src.items():
        out = []
        for v in vs:
            lines = []
            for l in v.get('lines', []):
                t = HALF_ITEM.sub(r'（\1）', l['t'])
                lines.append({'i': 4 if ITEM.match(t) else 6 if SUB.match(t) else 0, 't': t})
            x = {'d': v['d'], 'k': v['k'], 'lines': lines}
            if v.get('r'):
                x['r'] = v['r']
            elif bk and v['k'] == '制定' and not out and bk.get('reasons', {}).get(no):
                x['r'] = bk['reasons'][no]  # the 1929-30 立法理由, missing from 立法院's database
                x['rs'] = bk.get('short', '')
            out.append(x)
        if no in cur and out and norm_text(out[-1]['lines']) != norm_text(cur[no]['lines']):
            out[-1]['ly'] = out[-1]['lines']  # 立法院資料庫錄載文字
            out[-1]['lines'] = cur[no]['lines']
            differ += 1
        arts[no] = out
    print('    沿革：%d 條、%d 個版本、%d 則理由（%d 條現行文字與立法院錄載略異）' % (
        len(arts), sum(len(v) for v in arts.values()), sum(1 for v in arts.values() for x in v if 'r' in x), differ))
    return {'source': '立法院法律系統「法條沿革」', 'arts': arts}


def main(api_path):
    data = json.load(open(api_path, encoding='utf-8-sig'))
    by = {l['LawName']: l for l in data['Laws']}
    os.makedirs(OUT, exist_ok=True)
    cats, aliases = [], dict(ALIASES)
    for cat, laws in CATALOG:
        entries = []
        for name, short in laws:
            law = from_api(by[name], short, cat)
            if law['id'] == 'N0030001':
                law = lsa(law)
            bk = book(law)
            aliases[name] = name
            pid = law['id']
            js = '/* 由 tools/build_laws.py 產生，請勿手動修改。資料來源：全國法規資料庫 */\n' \
                 '(self.LAWS = self.LAWS || {})[%s] = %s;\n' % (json.dumps(pid), json.dumps(law, ensure_ascii=False, separators=(',', ':')))
            open(os.path.join(OUT, pid + '.js'), 'w', encoding='utf-8').write(js)
            entries.append({'id': pid, 'name': law['name'], 'short': law['short'], 'n': len(law['articles']), 'modified': law['modified'], 'size': len(js.encode())})
            hist = history(law, bk)
            if hist:
                hj = '/* 由 tools/build_laws.py 產生，請勿手動修改。資料來源：立法院法律系統 */\n' \
                     '(self.LAW_HIST = self.LAW_HIST || {})[%s] = %s;\n' % (json.dumps(pid), json.dumps(hist, ensure_ascii=False, separators=(',', ':')))
                open(os.path.join(OUT, pid + '.hist.js'), 'w', encoding='utf-8').write(hj)
                entries[-1]['hist'] = True
            print('%-14s %-22s %5d 條 %7d bytes' % (pid, name, len(law['articles']), len(js.encode())))
        cats.append({'name': cat, 'laws': entries})
    ids = {e['name']: e['id'] for c in cats for e in c['laws']}
    catalog = {'updated': data.get('UpdateDate', ''), 'cats': cats, 'aliases': {k: ids[v] for k, v in aliases.items()}}
    open(os.path.join(OUT, 'catalog.js'), 'w', encoding='utf-8').write(
        '/* 由 tools/build_laws.py 產生，請勿手動修改 */\nself.LAW_CATALOG = %s;\n' % json.dumps(catalog, ensure_ascii=False, separators=(',', ':')))


if __name__ == '__main__':
    main(sys.argv[1])
