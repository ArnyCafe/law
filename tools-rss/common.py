"""Shared helpers for the 判決見解新聞 feed."""
import re
ROLE_A = ("上訴人", "再審原告", "原告", "抗告人", "聲請人")
ROLE_B = ("被上訴人", "再審被告", "被告", "相對人")
CUT = ("法定代理人", "訴訟代理人", "代表人", "兼代表人", "共同", "複代理人", "輔助參加人", "參加人", "選定當事人")

def short_name(name):
    for suf in ("股份有限公司", "有限公司"):
        name = name.replace(suf, "")
    return name.strip()

def parties_short(text):
    """Return '甲等 v. 乙等' from the party block at the top of a judgment."""
    a, b = [], []
    cur = None
    for line in text.splitlines()[:60]:
        s = re.sub(r"[\s\u3000]+", "", line)
        if s.startswith("上列當事人"): break
        if not s or re.search(r"字第\d+號|判決|裁定", s): continue
        matched = False
        for role, bucket in [(r, b) for r in ROLE_B] + [(r, a) for r in ROLE_A]:
            if s.startswith(role):
                matched = True; cur = bucket
                name = s[len(role):]
                for c in CUT:
                    if c in name: name = name.split(c)[0]
                if name: bucket.append(short_name(name))
                break
        if not matched:
            if any(s.startswith(c) for c in CUT) or s.endswith("律師"):
                cur = None
            elif cur is not None and len(s) <= 12:
                cur.append(short_name(s))
    if not a and not b: return ""
    fa = (a[0] + ("等" if len(a) > 1 else "")) if a else ""
    fb = (b[0] + ("等" if len(b) > 1 else "")) if b else ""
    return f"{fa} v. {fb}".strip()

def arts(laws):
    """['民法第1164條', '民法第191條之2', '民事訴訟法第477條第1項'] -> '民法§1164、§191-2、民事訴訟法§477'"""
    out, seen = [], set()
    for l in laws:
        if l.endswith("＊"): continue
        cur = ""
        for m in re.finditer(r"([^第、，\s]*?)第(\d+)條(?:之(\d+))?(?:第\d+項)?(?:第\d+款)?(?:前段|後段|中段|本文|但書)?", l):
            if m.group(1): cur = m.group(1).strip()
            law, no, sub = cur, m.group(2), m.group(3)
            if not law: continue
            key = (law, no + ("-" + sub if sub else ""))
            if key in seen: continue
            seen.add(key); out.append(key)
    res, last = [], None
    for law, no in out:
        res.append((law if law != last else "") + "§" + no); last = law
    return "、".join(res)

def norm_case(s):
    s = re.sub(r"\s+", "", s or "").replace("年度", "年")
    m = re.search(r"(\d+)年(\S+?)字第(\d+)號", s)
    return m.groups() if m else None
