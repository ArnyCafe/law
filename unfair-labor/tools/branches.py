"""拆分每件裁決的「勞資爭議處理法第39條」與「第51條」分支。

第39條：勞工因工會法第35條第2項所生爭議（解僱、調動、減薪等不利待遇之民事效力）→ 後續為民事訴訟。
第51條：準用裁決程序，處理工會法第35條第1項、團體協約法第6條第1項 → 後續為行政訴訟。

用法：python3 unfair-labor/tools/branches.py
輸出：unfair-labor/data/source/branches.json  {官網案號: {"分支": [...], "第39條依據": [...]}}
判定：
  第39條＝請求裁決事項或主文有「確認相對人…（解僱／調動／減薪／懲處…）…無效」，
          或判斷法條含工會法第35條第2項。
  第51條＝判斷法條含工會法第35條第1項（含各款）或團體協約法第6條，
          或主文提及工會法第35條第1項／團體協約法第6條第1項。
需要 pdftotext（poppler）。
"""
import json, os, re, subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PDF_DIR = Path(os.environ.get("PDF_DIR", "/mnt/project-files/decisions/pdf"))
ACT = (r"解僱|解雇|資遣|終止[^。]{0,10}契約|調動|調職|調任|降調|降職|減薪|減少[^。]{0,8}(工資|薪)|"
       r"懲處|懲戒|記過|記大過|申誡|考績|考核|不續聘|解聘|停職|不予續|處分|扣薪|扣減")
CLAIM39 = re.compile(r"確認相對人[^。；」]{0,160}(" + ACT + r")[^。；」]{0,80}無效")
STATUTE = re.compile(r"勞工因工會法第35條第2項規定所生爭議|應自知悉有違反工會法第35條第2項")
LAW39 = re.compile(r"工會法第35條.*第2項")
LAW51 = re.compile(r"工會法第35條第1項|工會法第35條第[1-5]款|工會法第35條$|團體協約法第6條")
MAIN51 = re.compile(r"工會法第(35|三十五)條第(1|一)項|團體協約法第(6|六)條第(1|一)項")


def pdf_text(name):
    p = PDF_DIR / name
    if not name or not p.exists():
        return ""
    t = subprocess.run(["pdftotext", str(p), "-"], capture_output=True, text=True).stdout
    t = re.sub(r"第\d+頁，共\d+頁", "", t)
    t = re.sub(r"\n\s*\d{1,2}(?=\S)", "\n", t)  # 去除行號
    return re.sub(r"\s+", "", t)


def derive(rec, text):
    body = text + " " + rec["主文"]
    hits = []
    for m in CLAIM39.finditer(body):
        if STATUTE.search(body[max(0, m.start() - 40):m.end()]):
            continue
        s = m.group(0)[-120:]
        if s not in hits:
            hits.append(s)
    b39 = bool(hits) or any(LAW39.search(l) for l in rec["判斷法條"])
    b51 = any(LAW51.search(l) for l in rec["判斷法條"]) or bool(MAIN51.search(rec["主文"]))
    return {"分支": [b for b, f in (("第39條", b39), ("第51條", b51)) if f], "第39條依據": hits[:3]}


def main():
    data = json.loads((ROOT / "data" / "decisions.json").read_text("utf-8"))
    out = {r["官網案號"]: derive(r, pdf_text(r.get("本地PDF", ""))) for r in data}
    (ROOT / "data" / "source" / "branches.json").write_text(
        json.dumps(out, ensure_ascii=False, indent=1, sort_keys=True), "utf-8")
    print(f"{len(out)} 件；第39條分支 {sum('第39條' in v['分支'] for v in out.values())} 件；"
          f"第51條分支 {sum('第51條' in v['分支'] for v in out.values())} 件")


if __name__ == "__main__":
    main()
