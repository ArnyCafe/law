"""Mark items already in 法典 (ArnyCafe/Civil-Code). Usage: python3 -I check_fadian.py <data_dir>"""
import json, glob, os, re, sys, urllib.request, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import norm_case
RAW = "https://raw.githubusercontent.com/ArnyCafe/Civil-Code/claude/gifted-bohr-sgg1uh/data/"
def get(name):
    with urllib.request.urlopen(RAW + urllib.parse.quote(name), timeout=60) as r:
        return json.loads(r.read().decode("utf-8-sig"))
def court_of(text):
    if "TPAA" in text or "最高行政法院" in text: return "最高行政法院"
    if "TPS" in text or "最高法院" in text: return "最高法院"
    return ""
def main():
    data_dir = sys.argv[1]
    try:
        index, featured, news = get("ruling-index.json"), get("featured.json"), get("news.json")
    except Exception as e:
        print("法典 data not reachable, ticks unchanged:", e); return 0
    hits = {}  # (year, word, no) -> set(courts or '?')
    for row in index:
        k = norm_case(row[0])
        if k:
            c = court_of(row[0]) or ("最高法院" if k[1].startswith("台") else "?")
            hits.setdefault(k, set()).add(c)
    for it in featured.get("items", []):
        k = norm_case(it.get("caseNo", ""))
        if k: hits.setdefault(k, set()).add(court_of(json.dumps(it, ensure_ascii=False)) or "?")
    for src in news.get("sources", []):
        for it in src.get("items", []):
            blob = it.get("title", "") + " " + urllib.parse.unquote(it.get("url", ""))
            for m in re.findall(r"\d+\s*年度?\s*\S{1,6}?字第\s*\d+\s*號", blob):
                k = norm_case(m)
                if k: hits.setdefault(k, set()).add(court_of(blob) or "?")
            mm = re.search(r"id=(TP\w+),(\d+),([^,]+),(\d+),", urllib.parse.unquote(it.get("url", "")))
            if mm: hits.setdefault((mm.group(2), mm.group(3), mm.group(4)), set()).add(court_of(mm.group(1)))
    n = 0
    for f in glob.glob(os.path.join(data_dir, "20*", "items.json")):
        d = json.load(open(f, encoding="utf-8")); changed = False
        for it in d["items"]:
            courts = hits.get(norm_case(it["case"]), set())
            court = it.get("court") or ("最高行政法院" if "行政" in it["cat"] else "最高法院")
            val = court in courts
            if it.get("in_fadian") != val: it["in_fadian"] = val; changed = True
            n += val
        if changed: json.dump(d, open(f, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("items already in 法典:", n)
    return 0
if __name__ == "__main__":
    sys.exit(main())
