"""Fetch new 最高法院民事 / 最高行政法院 judgments from the 司法院 open-data API (JList/JDoc)
and save basic entries for the RSS feed.
Env: JUDICIAL_API_USER, JUDICIAL_API_PASSWORD. Usage: python3 -I fetch_judgments.py <data_dir>
The API only answers 00:00-06:00 Taiwan time; JList returns changes from 7 days before the call."""
import json, os, re, sys, urllib.request, urllib.parse, urllib.error
from datetime import datetime, timezone, timedelta
import glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import parties_short, arts

API = "https://data.judicial.gov.tw/jdg/api/"
TW = timezone(timedelta(hours=8))
LAW_NAMES = ["民事訴訟法", "行政訴訟法", "家事事件法", "強制執行法", "勞動基準法", "勞動事件法", "勞工保險條例",
  "勞資爭議處理法", "工會法", "團體協約法", "性別平等工作法", "就業服務法", "土地法", "公司法", "所得稅法", "平均地權條例",
  "都市更新條例", "都市計畫法", "建築法", "專利法", "商標法", "著作權法", "性騷擾防治法", "廢棄物清理法", "國家賠償法",
  "消費者保護法", "保險法", "票據法", "行政程序法", "訴願法", "行政罰法", "稅捐稽徵法", "公寓大廈管理條例", "憲法", "民法"]
PREFIXES = {"TPSV": "最高法院民事", "TPSU": "最高法院民事", "TPAA": "最高行政法院"}

def post(path, payload):
    req = urllib.request.Request(API + path, data=json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8-sig"))

def between(t, a, b, n=400):
    m = re.search(a + r"(.*?)" + b, t, re.S)
    return re.sub(r"\s+", "", m.group(1))[:n] if m else ""

def parse(doc):
    jid = doc["JID"]
    text = (doc.get("JFULLX") or {}).get("JFULLCONTENT") or ""
    flat = re.sub(r"[ \t\u3000]+", " ", text)
    head = re.sub(r"\s+", "", flat[:60])
    if "判決" not in head or ("裁定" in head and head.index("裁定") < head.index("判決")):
        return None  # only judgments
    court, year, word, no, date, _ = jid.split(",")
    case = f"{year}年度{word}字第{no}號"
    parties = between(flat, r"第\s*\d+\s*號", r"上列當事人", 300)
    main = between(flat, r"主\s*文", r"理\s*由", 300)
    basis = ""
    m = re.search(r"據上論[結斷].{0,40}?(依[^。]*?)判決如主文", re.sub(r"\s+", "", flat))
    if m: basis = m.group(1)
    names = "|".join(LAW_NAMES)
    laws = sorted(set(re.findall(r"((?:%s)第\d+條(?:之\d+)?(?:第\d+項)?(?:第\d+款)?)" % names, re.sub(r"\s+", "", flat))))[:15]
    d = f"{date[:4]}-{date[4:6]}-{date[6:]}"
    compact = re.sub(r"\s+", "", flat)
    k = max(compact.rfind("本院之判斷"), compact.rfind("本院廢棄發回"), compact.rfind("本院按"), compact.rfind("本院查"), compact.rfind("本院經核"))
    body = compact[k:] if k > 0 else compact[len(compact)//2:]
    m2 = re.search(r"按([^。]{20,}。)", body)
    gist = ("【自動摘錄，待改寫】" + m2.group(1)[:140]) if m2 else ""
    orig = re.search(r"對於中華民國\d+年\d+月\d+日(\S+?法院(?:\S{2}分院)?)", compact)
    brief = f"{doc.get('JTITLE','')}事件" + (f"，不服{orig.group(1)}判決" if orig else "") + "。"
    return {"cat": PREFIXES[court], "court": "最高行政法院" if court == "TPAA" else "最高法院",
            "case": case, "date": d, "short_parties": parties_short(text), "brief": brief, "gist": gist,
            "url": "https://judgment.judicial.gov.tw/FJUD/data.aspx?ty=JD&id=" + urllib.parse.quote(jid, safe=""),
            "title": doc.get("JTITLE", ""), "parties": parties, "facts": "", "result": main,
            "reason": basis, "laws": laws, "special": "", "auto": True, "jid": jid}

def main():
    out_dir = sys.argv[1]
    user, pw = os.environ.get("JUDICIAL_API_USER"), os.environ.get("JUDICIAL_API_PASSWORD")
    if not user or not pw:
        print("JUDICIAL_API_USER / JUDICIAL_API_PASSWORD not set; skipping."); return 0
    auth = post("Auth", {"user": user, "password": pw})
    token = auth.get("Token")
    if not token:
        print("Auth failed:", auth.get("error", "no token")); return 1
    lists = post("JList", {"token": token})
    known = set()
    for f in glob.glob(os.path.join(out_dir, "20*", "items.json")):
        for it in json.load(open(f, encoding="utf-8"))["items"]:
            known.add(urllib.parse.unquote(it["url"]).split("id=")[-1])
    jids = [j for day in lists for j in day.get("list", []) if j.split(",")[0] in PREFIXES and j not in known]
    if not isinstance(lists, list):
        print("JList unexpected response:", str(lists)[:200]); return 1
    print("JList days:", [d.get("date") for d in lists], "matching ids:", len(jids))
    items, raw = [], []
    for jid in jids:
        doc = post("JDoc", {"token": token, "j": jid})
        if "error" in doc:
            continue
        raw.append(doc)
        it = parse(doc)
        if it: items.append(it)
    today = datetime.now(TW).strftime("%Y-%m-%d")
    day_dir = os.path.join(out_dir, today); os.makedirs(day_dir, exist_ok=True)
    edition = {"edition": today, "title": f"零時最高院 判決見解新聞 自動擷取（{today}）",
               "note": "司法院開放資料 JList 7日前異動清單；摘要待補。", "items": items, "news": []}
    path = os.path.join(day_dir, "items.json")
    if os.path.exists(path):  # same-day rerun: keep earlier items (and any hand-written gists)
        old = json.load(open(path, encoding="utf-8"))
        have = {i["url"] for i in old["items"]}
        old["items"] += [i for i in items if i["url"] not in have]
        edition = old
    json.dump(edition, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    ft_dir = os.path.join(os.path.dirname(out_dir.rstrip("/")), "fulltext"); os.makedirs(ft_dir, exist_ok=True)
    keep = [{"JID": r["JID"], "JTITLE": r.get("JTITLE"), "TEXT": (r.get("JFULLX") or {}).get("JFULLCONTENT", "")} for r in raw
            if any(i["jid"] == r["JID"] for i in items)]
    json.dump(keep, open(os.path.join(ft_dir, today + ".json"), "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    print("judgments saved:", len(items))
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except urllib.error.HTTPError as e:
        print("API HTTP error:", e.code, e.reason); sys.exit(1)
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        print("Cannot reach the API (network/geo block or outside 00:00-06:00 Taiwan time):", e); sys.exit(1)
