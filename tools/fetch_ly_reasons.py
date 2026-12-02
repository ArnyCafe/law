"""Fetch every Labor Standards Act version from the Legislative Yuan API v2 (ly.govapi.tw,
maintained by OpenFun; data from the Legislative Yuan) and save raw JSON to data/raw/ly/.

Usage: python3 tools/fetch_ly_reasons.py
"""
import json, os, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data/raw/ly')
API = 'https://ly.govapi.tw/v2'


def get(path, params=None, tries=5):
    url = API + path + ('?' + urllib.parse.urlencode(params) if params else '')
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'lsa-codex'}), timeout=60) as r:
                return json.load(r)
        except Exception as e:
            err = e
            time.sleep(10 * (i + 1))
    raise err


os.makedirs(OUT, exist_ok=True)
vers = get('/laws/01139/versions', {'limit': 100})
json.dump(vers, open(os.path.join(OUT, 'versions.json'), 'w', encoding='utf-8'), ensure_ascii=False)
for v in vers['lawversions']:
    vid = v['版本編號']
    fn = os.path.join(OUT, vid.split(':')[1] + '.json')
    if os.path.exists(fn):
        continue
    rows, page = [], 1
    while True:
        d = get('/law_contents', {'版本編號': vid, 'limit': 100, 'page': page})
        rows += d['lawcontents']
        if page >= d.get('total_page', 1):
            break
        page += 1
        time.sleep(3)
    json.dump(rows, open(fn, 'w', encoding='utf-8'), ensure_ascii=False)
    print(vid, len(rows), flush=True)
    time.sleep(3)
