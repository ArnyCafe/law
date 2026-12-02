"""Parse 勞基法附屬法規 (subordinate regulations) downloaded from 全國法規資料庫.

Usage: python3 tools/build_regs.py DIR_WITH_HTML
DIR contains <pcode>.html saved from https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=<pcode>
(the list comes from https://law.moj.gov.tw/LawClass/LawSlaveAll.aspx?pcode=N0030001).
Writes data/raw/regs.json.
"""
import html, json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

import importlib.util
spec = importlib.util.spec_from_file_location('pm', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'parse_moj.py'))
src = open(spec.origin, encoding='utf-8').read().split('\nout = {}')[0]  # reuse parse() without running the CLI part
ns = {}
exec(compile(src, spec.origin, 'exec'), ns)
parse = ns['parse']

# display order: 施行細則 first, then by topic
ORDER = ['N0030002', 'N0030006', 'N0020008', 'N0030025', 'N0030011', 'N0030005', 'N0030004', 'N0030024',
         'N0030009', 'N0030026', 'N0030027', 'N0000014', 'N0000010']
SHORT = {'N0030002': '施行細則', 'N0030006': '請假規則', 'N0020008': '勞資會議', 'N0030025': '第45條認定基準',
         'N0030011': '女性夜間安全衛生', 'N0030005': '墊償基金管理', 'N0030004': '退休準備金提撥',
         'N0030024': '退休準備金監委會', 'N0030009': '退休基金運用', 'N0030026': '準備金資料提供',
         'N0030027': '檢舉案件處理', 'N0000014': '直轄市檢查機構', 'N0000010': '墊償基金管委會'}

d = sys.argv[1]
out = []
for pc in ORDER:
    path = os.path.join(d, pc + '.html')
    s = open(path, encoding='utf-8').read()
    t = html.unescape(re.sub(r'<[^>]+>', '\n', s))
    t = re.sub(r'[ \t\r]+', ' ', t)
    name = re.search(r'法規名稱：\s*\n\s*(\S+)', t)
    date = re.search(r'(修正日期|發布日期|公發布日)：\s*\n\s*民國\s*(\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日', t)
    p = parse(path)
    out.append({
        'pcode': pc, 'name': name.group(1) if name else pc, 'short': SHORT.get(pc, pc),
        'dateKind': date.group(1) if date else '', 'roc': '%s.%02d.%02d' % (date.group(2), int(date.group(3)), int(date.group(4))) if date else '',
        'chapters': p['chapters'], 'articles': p['articles'],
        'url': 'https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=' + pc,
    })
    print(pc, out[-1]['name'], out[-1]['dateKind'], out[-1]['roc'], len(p['articles']))
json.dump(out, open(os.path.join(ROOT, 'data/raw/regs.json'), 'w', encoding='utf-8'), ensure_ascii=False)
