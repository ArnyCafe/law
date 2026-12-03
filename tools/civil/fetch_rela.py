"""Fetch, for every article of 民法, the related 大法官解釋 (ty=C), 憲法法庭判決 (ty=CJ) and
最高法院判例 (ty=J) listed by law.moj.gov.tw (LawSingleRela.aspx), with their summaries.

Usage: python3 tools/civil/fetch_rela.py LawAll.html OUTDIR
Writes OUTDIR/NO.json = {"C": [...], "CJ": [...], "J": [...]} (one file per article, resumable).
"""
import html, json, os, re, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
nos = [re.sub(r'[第條\s]', '', x) for x in re.findall(r'<div class="col-no">(.*?)</div>', open(SRC, encoding='utf-8').read())]
nos = [re.sub(r'<[^>]+>', '', n) for n in nos]
URL = 'https://law.moj.gov.tw/LawClass/LawSingleRela.aspx?PCODE=B0000001&FLNO=%s&ty=%s'
ITEM = re.compile(r'<tr>\s*<td>\s*\d+\.</td>(.*?)</tr>', re.S)
FIELD = re.compile(r'<div class="col-th">\s*(.*?)：?</div>\s*<div class="col-td[^"]*">(.*?)</div>', re.S)


def clean(s):
    t = html.unescape(re.sub(r'<[^>]+>', '', s))
    # MOJ pre-formatted text: hard wraps at ~35 full-width chars
    return re.sub(r'\s*\n\s*', '', t).strip()


def parse(s):
    i = s.find('id="pnJudge"')
    if i < 0:
        return []
    s = s[i:s.find('</table>', i)]
    out = []
    for m in ITEM.finditer(s):
        body = m.group(1)
        f = {re.sub(r'\s|：', '', k): v for k, v in FIELD.findall(body)}
        a = re.search(r'href="([^"]+)"[^>]*>(.*?)</a>', body, re.S)
        it = {'title': clean(a.group(2)) if a else '', 'url': 'https://law.moj.gov.tw' + html.unescape(a.group(1)) if a else ''}
        for k, v in f.items():
            if k.endswith('日期'):
                it['date'] = clean(v)
            elif k in ('要旨', '解釋文', '主文'):
                it['text'] = clean(v)
        lab = re.findall(r'<span class="label-[a-z]+">(.*?)</span>', body)
        if lab:
            it['flag'] = ''.join(clean(x) for x in lab)
        out.append(it)
    return out


def get(url, tries=6):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (civil-codex)'})
            with urllib.request.urlopen(req, timeout=90) as r:
                s = r.read().decode('utf-8')
            if 'pnJudge' in s or '查無資料' in s or 'law-article' in s:
                return s
        except Exception as e:  # noqa
            err = e
        time.sleep(4 * (i + 1))
    raise RuntimeError('failed ' + url)


def work(no):
    fn = os.path.join(OUT, no + '.json')
    if os.path.exists(fn):
        return
    res = {}
    for ty in ('C', 'CJ', 'J'):
        res[ty] = parse(get(URL % (no, ty)))
        time.sleep(0.4)
    json.dump(res, open(fn, 'w', encoding='utf-8'), ensure_ascii=False)
    n = sum(len(v) for v in res.values())
    if n:
        print(no, {k: len(v) for k, v in res.items()}, flush=True)


print(len(nos), 'articles', flush=True)
with ThreadPoolExecutor(3) as ex:
    for f in [ex.submit(work, n) for n in nos]:
        try:
            f.result()
        except Exception as e:
            print('ERR', e, flush=True)
print('done')
