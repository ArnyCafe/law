"""從裁決書 PDF 內文補判斷款次（判斷法條只寫「工會法第35條第1項」的案件）。

用法：python3 unfair-labor/tools/pdf_patterns.py
輸出：unfair-labor/data/source/pdf_patterns.json  {官網案號: [款次, ...]}
規則：內文提及「工會法第35條第1項第N款」至少 2 次的款次才列入。
需要 pdftotext（poppler）。
"""
import json, os, re, subprocess
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PDF_DIR = Path(os.environ.get("PDF_DIR", "/mnt/project-files/decisions/pdf"))
CN = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5}
PAT = re.compile(r"第\s*(?:35|三十五)\s*條\s*第?\s*(?:1|一)\s*項\s*第\s*([1-5一二三四五])\s*款")


def main():
    data = json.loads((ROOT / "data" / "decisions.json").read_text("utf-8"))
    out = {}
    for r in data:
        if "工會法§35 I（未載明款次）" not in r.get("態樣", []) or not r.get("本地PDF"):
            continue
        pdf = PDF_DIR / r["本地PDF"]
        if not pdf.exists():
            continue
        txt = subprocess.run(["pdftotext", str(pdf), "-"], capture_output=True, text=True).stdout
        c = Counter(CN.get(k, k) if not k.isdigit() else int(k) for k in PAT.findall(txt))
        ks = sorted(k for k, n in c.items() if n >= 2)
        if ks:
            out[r["官網案號"]] = ks
    (ROOT / "data" / "source" / "pdf_patterns.json").write_text(
        json.dumps(out, ensure_ascii=False, indent=1, sort_keys=True), "utf-8")
    print(f"{len(out)} 件由內文補得款次")


if __name__ == "__main__":
    main()
