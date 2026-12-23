"""Build the RSS feed and the 檢索表 from daily items.json files.
Usage: python3 -I build_rss.py <data_dir> <out.xml> [table.md]"""
import json, sys, glob, os
from email.utils import format_datetime
from datetime import datetime, timezone, timedelta
from xml.sax.saxutils import escape
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import arts

TW = timezone(timedelta(hours=8))
base, out = sys.argv[1], sys.argv[2]
table_path = sys.argv[3] if len(sys.argv) > 3 else None
MAXN = 300

def score(it):
    return sum(1 for k in ("facts", "reason", "special", "gist", "brief") if it.get(k) and not str(it.get(k)).startswith("【自動"))

judg, news = {}, []
for f in sorted(glob.glob(os.path.join(base, "20*", "items.json")), reverse=True):
    d = json.load(open(f, encoding="utf-8"))
    ed = datetime.strptime(d["edition"], "%Y-%m-%d").replace(hour=8, tzinfo=TW)
    for it in d["items"]:
        u = it["url"]
        if u in judg and score(judg[u][0]) >= score(it):
            continue
        judg[u] = (it, ed)
    for n in d.get("news", []):
        news.append((n, ed))

def court_of(it):
    return it.get("court") or ("最高行政法院" if "行政" in it.get("cat", "") else "最高法院")

def desc(it):
    a = arts(it.get("laws", []))
    lines = [f"字號：{court_of(it)} {it['case']}（{it['date']}）"]
    if it.get("short_parties"): lines.append(f"當事人：{it['short_parties']}")
    if it.get("gist"): lines.append(f"要旨：{it['gist']}")
    if a: lines.append(f"相關法條：{a}")
    if it.get("brief"): lines.append(f"事實簡述：{it['brief']}")
    if it.get("result"): lines.append(f"結果：{it['result']}")
    if it.get("special"): lines.append(f"特別見解：{it['special']}")
    lines.append(f"連結：{it['url']}")
    lines.append("法典：" + ("已收錄" if it.get("in_fadian") else "尚未收錄"))
    return "\n".join(lines)

entries = []
for it, ed in sorted(judg.values(), key=lambda x: (x[1], x[0]["date"]), reverse=True):
    entries.append(dict(title=f"{court_of(it)} {it['case']}｜{it.get('title','')}", link=it["url"], guid=it["url"],
                        desc=desc(it), cat=it.get("cat", ""), date=ed))
for n, ed in news:
    entries.append(dict(title=f"{n['src']}｜{n['title']}", link=n["url"], guid=n["url"],
                        desc=f"{n['src']}（{n['date']}）", cat=n["src"], date=ed))
entries = entries[:MAXN]
now = format_datetime(datetime.now(TW))
x = ['<?xml version="1.0" encoding="UTF-8"?>', '<rss version="2.0">', '<channel>',
     '<title>零時最高院｜判決見解新聞</title>', '<link>https://github.com/ArnyCafe/law/blob/rss/rss/%E6%AA%A2%E7%B4%A2%E8%A1%A8.md</link>',
     '<description>最高法院民事、最高行政法院新進判決要旨，以及勞動、民事、憲法與新公布法律之官方訊息</description>',
     '<language>zh-tw</language>', f'<lastBuildDate>{now}</lastBuildDate>']
for e in entries:
    x += ['<item>', f"<title>{escape(e['title'])}</title>", f"<link>{escape(e['link'])}</link>",
          f"<guid isPermaLink=\"true\">{escape(e['guid'])}</guid>", f"<category>{escape(e['cat'])}</category>",
          f"<pubDate>{format_datetime(e['date'])}</pubDate>", f"<description>{escape(e['desc'])}</description>", '</item>']
x += ['</channel>', '</rss>']
open(out, 'w', encoding='utf-8').write('\n'.join(x))
print(len(entries), 'items ->', out)

if table_path:
    def cell(s):
        return str(s or "").replace("|", "／").replace("\n", " ")
    rows = sorted(judg.values(), key=lambda x: x[0]["date"], reverse=True)
    t = ["# 判決檢索表", "",
         "最高法院民事、最高行政法院新進判決。最後一欄 ✅ 表示已進入法典，☐ 表示尚未收錄（每天自動比對法典資料）。標示「自動摘錄」者為程式擷取，尚待改寫。",
         "", f"更新：{datetime.now(TW).strftime('%Y-%m-%d %H:%M')}（台灣時間）｜共 {len(rows)} 件", "",
         "| 案號 | 判決日期 | 當事人簡稱 | 事實簡述 | 要旨 | 相關法條 | 連結 | 法典 |",
         "|---|---|---|---|---|---|---|---|"]
    for it, _ in rows:
        t.append("| " + " | ".join([
            cell(f"{court_of(it)} {it['case']}"), cell(it["date"]), cell(it.get("short_parties")),
            cell(it.get("brief")), cell(it.get("gist")), cell(arts(it.get("laws", []))),
            f"[原文]({it['url']})", "✅" if it.get("in_fadian") else "☐"]) + " |")
    open(table_path, "w", encoding="utf-8").write("\n".join(t) + "\n")
    print(len(rows), "rows ->", table_path)
