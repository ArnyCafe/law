"""Fetch 民法 (B0000001) from law.moj.gov.tw: amendment history, current text and every
historical version (LawOldVer.aspx?lnndate=YYYYMMDD), plus the 施行法 of each 編.

Usage: python3 tools/civil/fetch_moj.py OUTDIR
Writes OUTDIR/hist.html, OUTDIR/ver/YYYYMMDD.html, OUTDIR/impl/PCODE.html, OUTDIR/history.json
"""
import html, json, os, re, sys, time, urllib.request

OUT = sys.argv[1]
BASE = 'https://law.moj.gov.tw/LawClass/'
PCODE = 'B0000001'
IMPL = ['B0000002', 'B0000003', 'B0000004', 'B0000005', 'B0000006']  # 民法總則／債編／物權編／親屬編／繼承編施行法
CN = {'〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}


def get(url, fn, tries=6):
    if os.path.exists(fn) and os.path.getsize(fn) > 20000:
        return open(fn, encoding='utf-8').read()
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (civil-codex)'})
            with urllib.request.urlopen(req, timeout=90) as r:
                s = r.read().decode('utf-8')
            if 'col-no' in s or 'LawHistory' in url:
                open(fn, 'w', encoding='utf-8').write(s)
                time.sleep(2)
                return s
        except Exception as e:  # noqa
            print('retry', url, e, flush=True)
        time.sleep(5 * (i + 1))
    raise RuntimeError('failed ' + url)


def cn2n(s):
    n = cur = 0
    for ch in s:
        if ch == '百': n += (cur or 1) * 100; cur = 0
        elif ch == '十': n += (cur or 1) * 10; cur = 0
        elif ch == '千': n += (cur or 1) * 1000; cur = 0
        else: cur = CN.get(ch, 0)
    return n + cur


def history(s):
    """Return [{date, text}] — one entry per presidential order, oldest first."""
    t = re.sub(r'<script.*?</script>|<style.*?</style>', '', s, flags=re.S)
    m = re.search(r'<div class="law-reg-content">(.*?)</div>\s*</div>', t, re.S) or re.search(r'沿革</h2>(.*)', t, re.S)
    t = html.unescape(re.sub(r'<[^>]+>', '\n', t))
    t = t[t.index('立法歷程'):] if '立法歷程' in t else t
    flat = re.sub(r'\s*\n\s*', '', t)
    flat = flat.split(':::')[0]
    parts = re.split(r'(?:\d+\.)?(?=中華民國[〇零一二三四五六七八九十百]+年[一二三四五六七八九十]+月[一二三四五六七八九十]+日(?:國民政府|總統))', flat)
    out = []
    for p in parts[1:]:
        m = re.match(r'中華民國([〇零一二三四五六七八九十百]+)年([一二三四五六七八九十]+)月([一二三四五六七八九十]+)日', p)
        if not m:
            continue
        y, mo, d = cn2n(m.group(1)) + 1911, cn2n(m.group(2)), cn2n(m.group(3))
        txt = re.sub(r'\d+\.$', '', p.strip())
        txt = re.sub(r'(\d)\s+(\d)', r'\1\2', txt)
        out.append({'date': '%04d%02d%02d' % (y, mo, d), 'text': txt})
    out.sort(key=lambda x: x['date'])
    return out


os.makedirs(os.path.join(OUT, 'ver'), exist_ok=True)
os.makedirs(os.path.join(OUT, 'impl'), exist_ok=True)
h = get(BASE + 'LawHistory.aspx?pcode=' + PCODE, os.path.join(OUT, 'hist.html'))
hist = history(h)
json.dump(hist, open(os.path.join(OUT, 'history.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
dates = sorted({x['date'] for x in hist})
print(len(hist), 'orders', len(dates), 'dates', flush=True)
for d in dates:
    if os.path.exists(os.path.join(OUT, 'ver', d + '.nover')):
        continue
    try:
        get(BASE + 'LawOldVer.aspx?pcode=%s&lnndate=%s&lser=001' % (PCODE, d), os.path.join(OUT, 'ver', d + '.html'), tries=3)
        print('ver', d, flush=True)
    except RuntimeError:
        # e.g. an order that only sets the effective date: no separate version exists
        open(os.path.join(OUT, 'ver', d + '.nover'), 'w').close()
        print('no version for', d, flush=True)
get(BASE + 'LawAll.aspx?pcode=' + PCODE, os.path.join(OUT, 'ver', 'current.html'))
for p in IMPL:
    get(BASE + 'LawAll.aspx?pcode=' + p, os.path.join(OUT, 'impl', p + '.html'))
    print('impl', p, flush=True)
