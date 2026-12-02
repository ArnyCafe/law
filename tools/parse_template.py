"""Parse 勞動部《簽訂團體協約參考手冊》附錄一「團體協約參考條文」 into data/cba/curated/template.json.

Input : data/cba/raw/template_lines.json  (pdfplumber text lines, with positions, of the appendix pages of
        https://www.mol.gov.tw/media/jttpdttp/如何簽訂團體協約參考手冊.pdf)
Output: data/cba/curated/template.json
The wording is kept verbatim (including the original's typos); only the PDF's hard line wraps,
running heads and page numbers are removed.
"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = json.load(open(os.path.join(ROOT, 'data/cba/raw/template_lines.json'), encoding='utf-8'))
lines = [dict(l, t=l['t'].strip()) for l in RAW
         if l['t'].strip() and '參 考 手 冊' not in l['t'] and not re.fullmatch(r'\s*\d{1,3}\s*', l['t'])]
RMAX = {}
for l in lines:  # right text edge of each page (odd/even pages differ)
    RMAX[l['pg']] = max(RMAX.get(l['pg'], 0), l['x1'])
for l in lines:
    l['full'] = l['x1'] >= RMAX[l['pg']] - 0.9 * l['sz']

# skip the table of contents: the body starts at the second 「前 言」
starts = [i for i, l in enumerate(lines) if re.fullmatch(r'前\s*言', l['t'])]
lines = lines[starts[-1] + 1:]


def paras(block):
    """Re-join the PDF's hard-wrapped lines: a line continues the previous one when the previous line
    runs to the right margin. Returns [(text, number_of_pdf_lines)]."""
    out = []
    for l in block:
        if out and prev['full']:
            out[-1][0] += l['t']
            out[-1][1] += 1
        else:
            out.append([l['t'], 1])
        prev = l
    return [(re.sub(r'(?<=[\u4e00-\u9fff）」，。、；：])\s+(?=[\u4e00-\u9fff（「])', '', t), n) for t, n in out]


def items(ps):
    """Body paragraphs: single-line paragraphs right after one ending in 「：」 are list items
    (the PDF's item numbers are in a symbol font that does not extract)."""
    out, in_list = [], False
    for t, n in ps:
        if in_list and '；' not in t and t.count('，') <= 1 and len(t) <= 50 and not re.match(r'^[（(][一二三四五六七八九十\d]+[）)]', t):
            out.append({'t': t, 'li': True})
            continue
        in_list = t.endswith('：')
        out.append({'t': t})
    return out


CH = re.compile(r'^第([一二三四五六七八九十]+)章\s*(.+)$')
CL = re.compile(r'^第[○ＯO]條\s*[（(]([^）)]+)[）)]\s*(.*)$')
PART = re.compile(r'^團體協約之(債務|規範)篇$')

intro, parts, cur_part, cur_ch, cur_cl, mode = [], [], None, None, None, 'intro'
buf = []


def flush():
    global buf
    if mode == 'intro':
        intro.extend(t for t, _ in paras(buf))
    elif mode == 'chintro':
        cur_ch['intro'].extend(t for t, _ in paras(buf))
    elif mode == 'body':
        cur_cl['body'].extend(items(paras(buf)))
    elif mode == 'expl':
        cur_cl['expl'].extend(t for t, _ in paras(buf))
    buf = []


n = 0
for L in lines:
    l = L['t']
    m = PART.match(l)
    if m:
        flush()
        cur_part = {'name': l, 'chapters': []}
        parts.append(cur_part)
        mode = 'none'
        continue
    m = CH.match(l)
    if m and cur_part:
        flush()
        cur_ch = {'name': '第%s章 %s' % (m.group(1), m.group(2).strip()), 'intro': [], 'clauses': []}
        cur_part['chapters'].append(cur_ch)
        mode = 'chintro'
        continue
    m = CL.match(l)
    if m and cur_ch:
        flush()
        n += 1
        cur_cl = {'id': 't%d' % n, 'title': m.group(1).strip(), 'body': [], 'expl': []}
        cur_ch['clauses'].append(cur_cl)
        mode = 'body'
        if m.group(2).strip():
            buf.append(dict(L, t=m.group(2).strip()))
        continue
    if l.startswith('【解說】'):
        flush()
        mode = 'expl'
        rest = l[len('【解說】'):].strip()
        if rest:
            buf.append(dict(L, t=rest))
        continue
    buf.append(L)
flush()

tpl = {
    'title': '團體協約參考條文',
    'source': '勞動部《簽訂團體協約參考手冊》附錄一（原行政院勞工委員會編印，GPN 1010000236）',
    'url': 'https://www.mol.gov.tw/1607/28162/28296/28314/28318/nodelist',
    'pdf': 'https://www.mol.gov.tw/media/jttpdttp/如何簽訂團體協約參考手冊.pdf?mediaDL=true',
    'note': '本範本以雇主與企業工會簽訂之概括性團體協約為例，「第○條」由當事人自行編號，「○○」處請依實際情形填入。解說撰寫於現行工會法（100年5月1日施行）前，所引工會法條次（如第12條、施行細則第10條）為修正前舊法；「勞工安全衛生法」已更名為「職業安全衛生法」。勞動部另於113年7月編訂「團體協約撰擬條款注意事項及參考案例」，可一併參考。',
    'related': {'name': '團體協約撰擬條款注意事項及參考案例（113年7月編訂）', 'url': 'https://www.mol.gov.tw/media/u5sbhfd3/團體協約撰擬條款注意事項及參考案例-113年7月編訂.pdf?mediaDL=true'},
    'intro': intro,
    'parts': parts,
}
out = os.path.join(ROOT, 'data/cba/curated/template.json')
json.dump(tpl, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('clauses', n, 'parts', [(p['name'], [(c['name'], len(c['clauses'])) for c in p['chapters']]) for p in parts])
