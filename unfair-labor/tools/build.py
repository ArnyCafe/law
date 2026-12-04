#!/usr/bin/env python3
"""把來源總整理表與訴訟明細重整為 data/decisions.json 與 data/decisions.csv。

用法：python3 unfair-labor/tools/build.py
來源：data/source/裁決書總整理_100至115年.csv、data/source/相關訴訟明細.csv
人工修正：data/overrides.json（以裁決字號為鍵，覆寫任一欄位）
"""
import csv
import json
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "source"
OUT = ROOT / "data"

LAW_NAMES = ["不當勞動行為裁決辦法", "勞資爭議處理法", "工會法", "團體協約法", "勞動基準法", "就業服務法",
             "大量解僱勞工保護法", "性別平等工作法", "性別工作平等法", "民法",
             "行政程序法", "勞工保險條例", "勞工退休金條例", "職業安全衛生法"]

# ---------- 雇主簡稱 ----------
SUFFIXES = ["股份有限公司", "股份有公司", "股份有限司", "有限公司", "公司"]
PREFIXES = ["財團法人", "社團法人", "有限責任"]
SHORT_WORDS = [("商業銀行", "銀行"), ("汽車客運", "客運"), ("金融控股", "金控"),
               ("人壽保險", "人壽"), ("產物保險", "產險"), ("國際儲運", "儲運")]


def short_name(name: str) -> str:
    n = name.strip()
    for p in PREFIXES:
        if n.startswith(p):
            n = n[len(p):]
    m = re.match(r"(.+?)(股份有限公司|有限公司)(.+(分公司|廠|醫院|分行))$", n)
    if m:  # 母公司＋分支機構
        return short_name(m.group(1)) + m.group(3)
    for s in SUFFIXES:
        if n.endswith(s) and len(n) > len(s) + 1:
            n = n[: -len(s)]
            break
    for a, b in SHORT_WORDS:
        if n.endswith(a):
            n = n[: -len(a)] + b
    return n or name


# ---------- 法條拆解 ----------
def split_laws(text: str):
    """「工會法第35條第1項、勞資爭議處理法第51條第1項、第2項」→ 完整法條清單。"""
    if not text or text.startswith("（"):
        return []
    items, law, art = [], "", ""
    for tok in re.split(r"[、，,；;]", text):
        tok = tok.strip()
        if not tok:
            continue
        for ln in LAW_NAMES:
            if tok.startswith(ln):
                law = ln
                tok = tok[len(ln):]
                break
        m = re.match(r"(第\d+(?:條之\d+|-\d+)?條?)", tok)
        if m and "條" in m.group(1):
            art = m.group(1)
            rest = tok[len(art):]
        else:
            rest = tok  # 只有「第2項」「第5款」
        items.append(f"{law}{art}{rest}")
    # 「第1款及第5款」不再拆，保留原文
    return items


def classify_laws(text: str):
    laws = split_laws(text)
    proc, other_proc, subst = [], [], []
    for l in laws:
        if l.startswith("勞資爭議處理法") or l.startswith("不當勞動行為裁決辦法"):
            if re.match(r"勞資爭議處理法第(39|51)條", l):
                proc.append(l)
            else:
                other_proc.append(l)
        else:
            subst.append(l)
    stated = sorted({re.match(r"勞資爭議處理法第(\d+)條", p).group(1) for p in proc})
    if stated:
        basis = [f"第{a}條" for a in stated]
        basis_src = "裁決書載明"
    else:
        s = " ".join(subst)
        basis = []
        if re.search(r"工會法第35條第2項|工會法第35條.*第2項", s):
            basis.append("第39條")
        if re.search(r"工會法第35條第1項|工會法第35條(?!第2項)|團體協約法第6條", s):
            basis.append("第51條")
        if not basis and "工會法" in s:
            basis.append("第51條")
        basis_src = "推定" if basis else "待查"
    return {
        "程序依據": basis,
        "程序依據來源": basis_src,
        "判斷法條": subst,
        "其他程序條文": other_proc,
        "原始依據法條": text,
    }



# ---------- 不當勞動行為態樣 ----------
PATTERN_ORDER = [
    "不利待遇（工會法§35 I①）",
    "拒絕僱用（工會法§35 I②）",
    "附條件僱用（工會法§35 I③）",
    "爭議行為不利待遇（工會法§35 I④）",
    "支配介入（工會法§35 I⑤）",
    "工會法§35 I（未載明款次）",
    "解僱等行為無效（工會法§35 II）",
    "違反誠信協商（團協法§6）",
    "其他",
]
KUAN = {1: 0, 2: 1, 3: 2, 4: 3, 5: 4}


def patterns(laws):
    out = set()
    for law in laws:
        m = re.match(r"工會法第35條(.*)", law)
        if m:
            rest = m.group(1)
            ks = [int(k) for k in re.findall(r"第([1-5])款", rest)]
            for k in ks:
                out.add(PATTERN_ORDER[KUAN[k]])
            if "第2項" in rest:
                out.add(PATTERN_ORDER[6])
            if not ks and "第2項" not in rest:
                out.add(PATTERN_ORDER[5])
        elif law.startswith("團體協約法第6條"):
            out.add(PATTERN_ORDER[7])
        else:
            out.add(PATTERN_ORDER[8])
    # 同一件已有明確款次時，不再另列「未載明款次」
    if out & set(PATTERN_ORDER[:5]):
        out.discard(PATTERN_ORDER[5])
    return [p for p in PATTERN_ORDER if p in out]


# ---------- 雇主業別 ----------
def load_industry():
    f = SRC / "industry.json"
    if not f.exists():
        return None
    return json.loads(f.read_text("utf-8"))


def industries(names, cfg):
    if not cfg:
        return []
    out = set()
    for n in names:
        ind = cfg["個別雇主"].get(n)
        if not ind and re.fullmatch(r".{1,3}(OO|ＯＯ|○○)?|.*律師", n):
            continue  # 自然人
        if not ind:
            for k, pat in cfg["關鍵字"]:
                if re.search(pat, n):
                    ind = k
                    break
        out.add(ind or "其他")
    return [k for k in cfg["業別順序"] if k in out]

# ---------- 訴訟 ----------
def load_litigation():
    by_case = {}
    with open(SRC / "相關訴訟明細.csv", encoding="utf-8-sig") as f:
        for x in csv.DictReader(f):
            no = x["法院裁判字號"]
            if "判決" not in no or "裁定" in no:
                continue
            kind = x["訴訟類別"]
            if kind == "民事訴訟":
                group = "民事"
            elif kind == "行政訴訟" or (kind == "其他訴訟" and re.search(r"年度 簡(更\S*)? 字", no)):
                group = "行政"  # 地方法院行政訴訟庭簡易判決亦歸行政
            else:
                continue  # 刑事、憲法法庭等不列
            court = no.split(" ")[0]
            item = {
                "法院": court,
                "字號": re.sub(r"\s+", "", no),
                "日期": x["裁判日期"],
                "案由": x["案由"],
                "連結": x["司法院裁判書連結"],
            }
            lst = by_case.setdefault(x["裁決字號"], {"民事": [], "行政": []})[group]
            if item["字號"] not in {i["字號"] for i in lst}:
                lst.append(item)
    for v in by_case.values():
        for k in v:
            v[k].sort(key=lambda i: tuple(int(p) for p in re.findall(r"\d+", i["日期"])[:3]))
    return by_case


REVIEW_ORDER = [
    "程序依據未列第39條（有§35 II請求）",
    "程序依據列第39條（無§35 II請求）",
    "程序依據未列第51條（有§35 I／團協§6請求）",
    "程序依據列第51條（無§35 I／團協§6請求）",
    "實質分支無法判定",
    "有民事判決，程序依據未列第39條",
    "有行政判決，程序依據未列第51條",
    "有民事判決，無§35 II請求",
    "有行政判決，無§35 I／團協§6請求",
]


def review_flags(rec):
    """並列三個面向（裁決自載程序依據、依請求內容的實質分支、實際後續訴訟），只標不一致，不判對錯。"""
    proc, sub = set(rec["程序依據"]), set(rec["實質分支"])
    if rec["程序依據來源"].startswith("不適用"):
        return []
    f = []
    if "第39條" in sub and "第39條" not in proc: f.append(REVIEW_ORDER[0])
    if "第39條" in proc and "第39條" not in sub: f.append(REVIEW_ORDER[1])
    if "第51條" in sub and "第51條" not in proc: f.append(REVIEW_ORDER[2])
    if "第51條" in proc and "第51條" not in sub and sub: f.append(REVIEW_ORDER[3])
    if not sub: f.append(REVIEW_ORDER[4])
    if rec["民事判決"] and "第39條" not in proc: f.append(REVIEW_ORDER[5])
    if rec["行政判決"] and "第51條" not in proc: f.append(REVIEW_ORDER[6])
    if rec["民事判決"] and "第39條" not in sub: f.append(REVIEW_ORDER[7])
    if rec["行政判決"] and "第51條" not in sub and sub: f.append(REVIEW_ORDER[8])
    return f


def case_key(no: str):
    m = re.match(r"(\d+)年勞裁字第(\d+)號", no)
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)


def main():
    lit = load_litigation()
    overrides_path = OUT / "overrides.json"
    overrides = json.loads(overrides_path.read_text("utf-8")) if overrides_path.exists() else {}
    tp = SRC / "topics.json"
    topics = {k: v for k, v in json.loads(tp.read_text("utf-8")).items() if not k.startswith("_")} if tp.exists() else {}
    ind_cfg = load_industry()
    pp = SRC / "pdf_patterns.json"
    pdf_pat = json.loads(pp.read_text("utf-8")) if pp.exists() else {}
    bp = SRC / "branches.json"
    branches = json.loads(bp.read_text("utf-8")) if bp.exists() else {}
    pdf_dir = Path(os.environ.get("PDF_DIR", "/mnt/project-files/decisions/pdf"))
    pdfs = {p.stem for p in pdf_dir.glob("*.pdf")} if pdf_dir.is_dir() else set()
    out = []
    with open(SRC / "裁決書總整理_100至115年.csv", encoding="utf-8-sig") as f:
        for x in csv.DictReader(f):
            no = x["裁決字號"]
            respondents = [r.strip() for r in x["相對人"].split(", ") if r.strip()]
            remedy = x["是否有救濟命令"]
            rec = {
                "裁決字號": no,
                "官網案號": x["官網案號"],
                "裁決日期": x["裁決日期"],
                "裁決結果": x["裁決結果"],
                "申請人": x["當事人（申請人，工會為主）"],
                "全部申請人": [a.strip() for a in re.split(r",\s*", x["全部申請人（工會置前）"]) if a.strip()],
                "相對人": respondents,
                "相對人簡稱": [short_name(r) for r in respondents],
                "主文": x["主文"],
                **classify_laws(x["依據法條"]),
                "救濟命令": "有" if remedy == "是" else ("待查" if remedy.startswith("待") else "無"),
                "救濟命令說明": remedy,
                "救濟命令類型": [t for t in x["救濟命令類型"].split("、") if t],
                "案件類型": [t.strip() for t in x["案件類型（官網分類）"].split(",") if t.strip() and t.strip() != "-"],
                "民事判決": lit.get(no, {}).get("民事", []),
                "行政判決": lit.get(no, {}).get("行政", []),
                "裁決書網址": x["裁決書下載網址（不自動下載）"],
            }
            key = "%s-%02d" % case_key(no)
            if key == "0-00":  # 更審案號，例如 107-更(一)-01 → 107-更一-01
                key = x["官網案號"].replace("(", "").replace(")", "")
            rec["本地PDF"] = f"{key}.pdf" if key in pdfs else ""
            rec.update(overrides.get(no, {}))
            rec["態樣"] = patterns(rec["判斷法條"])
            rec["態樣來源"] = "判斷法條"
            rec["雇主業別"] = industries(rec["相對人"], ind_cfg)
            rec["專題"] = [{"專題": t, "說明": m[rec["官網案號"]]} for t, m in topics.items() if rec["官網案號"] in m]
            extra = pdf_pat.get(rec["官網案號"])
            if extra and PATTERN_ORDER[5] in rec["態樣"]:
                rec["態樣"] = patterns(rec["判斷法條"] + ["工會法第35條第1項第%d款" % k for k in extra])
                rec["態樣來源"] = "判斷法條＋裁決書內文"
            br = branches.get(rec["官網案號"], {"分支": [], "第39條依據": []})
            rec["實質分支"] = br["分支"]
            rec["第39條依據"] = br["第39條依據"]
            rec["待檢視"] = review_flags(rec)
            out.append(rec)
    out.sort(key=lambda r: case_key(r["裁決字號"]), reverse=True)

    (OUT / "decisions.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), "utf-8")
    (OUT / "decisions.js").write_text(
        "window.UFL_DATA = " + json.dumps(out, ensure_ascii=False) + ";\n", "utf-8")

    j = lambda v: "、".join(v) if isinstance(v, list) else v
    lj = lambda lst: "\n".join(f"{i['字號']}（{i['日期']}）" for i in lst)
    with open(OUT / "decisions.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["裁決字號", "裁決日期", "裁決結果", "申請人", "相對人", "相對人簡稱", "主文",
                    "程序依據（勞爭法）", "程序依據來源", "實質分支", "待檢視", "判斷法條", "不當勞動行為態樣", "專題", "雇主業別", "救濟命令", "救濟命令類型",
                    "案件類型", "民事判決", "行政判決", "裁決書網址"])
        for r in out:
            w.writerow([r["裁決字號"], r["裁決日期"], r["裁決結果"], r["申請人"], j(r["相對人"]),
                        j(r["相對人簡稱"]), r["主文"], j(r["程序依據"]), r["程序依據來源"], j(r["實質分支"]), j(r["待檢視"]),
                        j(r["判斷法條"]), j(r["態樣"]), j([t["專題"] + "：" + t["說明"] for t in r["專題"]]), j(r["雇主業別"]), r["救濟命令"], j(r["救濟命令類型"]), j(r["案件類型"]),
                        lj(r["民事判決"]), lj(r["行政判決"]), r["裁決書網址"]])
    write_xlsx(out)
    print(f"{len(out)} 件裁決；民事判決 {sum(len(r['民事判決']) for r in out)} 筆；"
          f"行政判決 {sum(len(r['行政判決']) for r in out)} 筆")


def write_xlsx(out):
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font
    except ImportError:
        print("（未安裝 openpyxl，略過 Excel）")
        return
    j = lambda v: "、".join(v) if isinstance(v, list) else v
    wb = Workbook()
    ws = wb.active
    ws.title = "裁決總表"
    head = ["裁決字號", "裁決日期", "裁決結果", "申請人", "相對人", "相對人簡稱", "主文",
            "程序依據（勞爭法）", "程序依據來源", "實質分支", "待檢視", "判斷法條", "不當勞動行為態樣", "專題", "雇主業別", "救濟命令", "救濟命令類型",
            "案件類型", "民事判決數", "行政判決數", "本地PDF", "裁決書網址"]
    ws.append(head)
    for r in out:
        ws.append([r["裁決字號"], r["裁決日期"], r["裁決結果"], r["申請人"], j(r["相對人"]),
                   j(r["相對人簡稱"]), r["主文"], j(r["程序依據"]), r["程序依據來源"], j(r["實質分支"]), j(r["待檢視"]),
                   j(r["判斷法條"]), j(r["態樣"]), j([t["專題"] + "：" + t["說明"] for t in r["專題"]]), j(r["雇主業別"]), r["救濟命令"], j(r["救濟命令類型"]), j(r["案件類型"]),
                   len(r["民事判決"]), len(r["行政判決"]), r.get("本地PDF", ""), r["裁決書網址"]])
    ws2 = wb.create_sheet("相關判決")
    ws2.append(["裁決字號", "相對人簡稱", "類別", "法院", "判決字號", "判決日期", "案由", "連結"])
    for r in out:
        for kind in ("民事", "行政"):
            for i in r[kind + "判決"]:
                ws2.append([r["裁決字號"], j(r["相對人簡稱"]), kind, i["法院"], i["字號"],
                            i["日期"], i["案由"], i["連結"]])
    for sh in (ws, ws2):
        sh.freeze_panes = "B2"
        sh.auto_filter.ref = sh.dimensions
        for c in sh[1]:
            c.font = Font(bold=True)
    widths = [18, 11, 15, 26, 26, 18, 60, 14, 12, 14, 30, 40, 8, 30, 24, 8, 8, 20, 30]
    for i, w in enumerate(widths):
        ws.column_dimensions[chr(65 + i)].width = w
    for row in ws.iter_rows(min_row=2):
        row[6].alignment = Alignment(wrap_text=True, vertical="top")
    wb.save(OUT / "不當勞動行為裁決總表.xlsx")


if __name__ == "__main__":
    main()
