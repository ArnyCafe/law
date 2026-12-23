"""Build RSS 2.0 feed from daily items.json files. Usage: python3 -I build_rss.py <base_dir> <out.xml> [max_items]"""
import json, sys, glob, os
from email.utils import format_datetime
from datetime import datetime, timezone, timedelta
from xml.sax.saxutils import escape
TW = timezone(timedelta(hours=8))
base, out = sys.argv[1], sys.argv[2]
maxn = int(sys.argv[3]) if len(sys.argv) > 3 else 200
entries = []
best = {}
for f in sorted(glob.glob(os.path.join(base, '20*', 'items.json')), reverse=True):
    d = json.load(open(f, encoding='utf-8'))
    ed = datetime.strptime(d['edition'], '%Y-%m-%d').replace(hour=8, tzinfo=TW)
    for it in d['items']:
        score = sum(1 for k in ('facts','reason','special','parties','result') if it.get(k))
        if it['url'] in best and best[it['url']] >= score: continue
        if it['url'] in best: entries[:] = [e for e in entries if e['guid'] != it['url']]
        best[it['url']] = score
        parts = [f"【{it['cat']}】{it['case']}（裁判日 {it['date']}）"]
        for k, lab in (("parties","當事人"),("facts","事實"),("result","結果"),("reason","理由"),("special","特別見解")):
            if it.get(k): parts.append(f"{lab}：{it[k]}")
        if it.get("laws"): parts.append("涉及法條：" + "、".join(it["laws"]))
        desc = "\n".join(parts)
        entries.append(dict(title=f"{it['cat']}｜{it['case']}｜{it['title']}", link=it['url'], guid=it['url'],
                            desc=desc, cat=it['cat'], date=ed))
    for n in d.get('news', []):
        entries.append(dict(title=f"{n['src']}｜{n['title']}", link=n['url'], guid=n['url'],
                            desc=f"{n['src']}（{n['date']}）", cat=n['src'], date=ed))
entries = entries[:maxn]
now = format_datetime(datetime.now(TW))
x = ['<?xml version="1.0" encoding="UTF-8"?>', '<rss version="2.0">', '<channel>',
     '<title>零時最高院｜判決見解新聞</title>', '<link>https://judgment.judicial.gov.tw/FJUD/default.aspx</link>',
     '<description>最高法院民事、最高行政法院新進判決見解，以及勞動、民事、憲法與新公布法律之官方訊息</description>',
     '<language>zh-tw</language>', f'<lastBuildDate>{now}</lastBuildDate>']
for e in entries:
    x += ['<item>', f"<title>{escape(e['title'])}</title>", f"<link>{escape(e['link'])}</link>",
          f"<guid isPermaLink=\"true\">{escape(e['guid'])}</guid>", f"<category>{escape(e['cat'])}</category>",
          f"<pubDate>{format_datetime(e['date'])}</pubDate>", f"<description>{escape(e['desc'])}</description>", '</item>']
x += ['</channel>', '</rss>']
open(out, 'w', encoding='utf-8').write('\n'.join(x))
print(len(entries), 'items ->', out)
