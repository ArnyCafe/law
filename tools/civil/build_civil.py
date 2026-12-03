"""Build civil/data/civil-data.js (民法法典) from civil/data/raw/*.json.

Usage: python3 tools/civil/build_civil.py
"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
R = lambda *p: os.path.join(ROOT, 'civil/data', *p)
law = json.load(open(R('raw/law.json'), encoding='utf-8'))
cases = json.load(open(R('raw/cases.json'), encoding='utf-8')) if os.path.exists(R('raw/cases.json')) else []
impl = json.load(open(R('raw/impl.json'), encoding='utf-8')) if os.path.exists(R('raw/impl.json')) else []
heads_path = R('curated/headings.json')
headings = json.load(open(heads_path, encoding='utf-8')) if os.path.exists(heads_path) else {}
reasons_path = R('curated/reasons.json')
reasons = json.load(open(reasons_path, encoding='utf-8')) if os.path.exists(reasons_path) else {}

last = law['amendments'][-1]
app = {
    'id': 'civil-codex', 'title': '民法法典', 'law': '民法',
    'actRe': '民法(?:總則|債編|物權編|親屬編|繼承編)?', 'selfRe': '本施行法|本法',
    'regsTab': '施行法', 'regsBadge': '施行法', 'regsKind': '施行法', 'regsDesc': '民法各編施行法',
    'regsRefNote': '民法各編施行法中引用本條者',
    'regsNote': '民法各編施行法條文取自法務部全國法規資料庫。條文中「民法總則第○條」「民法債編第○條」等可點選前往民法條文；「本施行法第○條」則前往同一施行法。',
    'disclaimer': '條文、歷次修正條文、大法官解釋、憲法法庭判決與最高法院判例要旨，均取自法務部全國法規資料庫（判例依該資料庫所列相關法條歸類；依 108 年 7 月 4 日施行之法院組織法，判例已不再具通案拘束力，標示「廢」者為已不再援用）。僅供學習參考，實際引用請以原文為準。個人註記僅儲存在本裝置，請定期於「設定」匯出備份。',
    'casePlaceholder': '例：最高法院 112 年度台上字第 123 號判決、法務部 ○○ 函',
    'tocOpenDepth': 1,
    'voids': {
        '166-1': {'badge': '尚未施行', 'text': '本條於民國 88 年 4 月 21 日增訂公布，施行日期由行政院會同司法院另定之；依全國法規資料庫註記，迄今尚未施行。'},
        '1052': {'badge': '第2項但書經112憲判4', 'text': '憲法法庭 112 年憲判字第 4 號判決（112.03.24）：本條第 2 項但書一律不許唯一有責之配偶請求裁判離婚，於可能導致個案顯然過苛之範圍內，與憲法保障婚姻自由之意旨不符；相關機關應於判決宣示之日起 2 年內修正，逾期未完成修法，法院就此等個案應依判決意旨裁判。'},
    },
}
if last['date'] == '20260817':
    app['voids']['1223'] = {'badge': '115.08.17修正・尚未施行', 'text': '本條於民國 115 年 8 月 17 日修正公布，自公布六個月後施行；施行前仍適用修正前條文（見「沿革對照」）。'}

data = {
    'app': app,
    'meta': {'name': '民法', 'en': 'Civil Code', 'pcode': 'B0000001', 'modified': last['date'], 'modifiedRoc': last['roc'],
             'source': 'https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001'},
    'heads': law['heads'],
    'articles': law['articles'],
    'amendments': law['amendments'],
    'interps': [],
    'cases': cases,
    'reasons': reasons,
    'regs': impl,
    'headings': {k: v for k, v in headings.items() if not k.startswith('_')},
}
out = R('civil-data.js')
with open(out, 'w', encoding='utf-8') as f:
    f.write('/* 由 tools/civil/build_civil.py 產生，請勿手動修改 */\n')
    f.write('window.LSA_DATA = ')
    json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    f.write(';\n')
print('articles', len(law['articles']), 'amendments', len(law['amendments']), 'changes', sum(len(a['changes']) for a in law['amendments']),
      'cases', len(cases), 'impl', len(impl), 'bytes', os.path.getsize(out))
