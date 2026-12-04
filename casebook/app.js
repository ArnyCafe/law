/* 律師案件簿 — app.js
 * 純前端、無相依套件。資料存在本機 IndexedDB（失敗時退回 localStorage），
 * 刪除以「墓碑」記錄，匯入備份時依 updatedAt 合併，可在 iPad 與 Mac 之間搬移資料。
 */
(function () {
  'use strict';

  /* ================================================================== *
   * helpers
   * ================================================================== */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const money = (n) => (Math.round(+n || 0)).toLocaleString('zh-TW');
  const hrs = (min) => { const v = (+min || 0) / 60; return (Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, '') || '0'; };
  const hm = (min) => { min = Math.round(+min || 0); return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`; };

  /* ---------- dates: all dates are 'YYYY-MM-DD' strings ---------- */
  const pad2 = (n) => String(n).padStart(2, '0');
  const fmt = (d) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const today = () => { const n = new Date(); return `${n.getFullYear()}-${pad2(n.getMonth() + 1)}-${pad2(n.getDate())}`; };
  const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
  const addMonths = (s, n) => {
    const d = parse(s); const day = d.getUTCDate();
    d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last)); return fmt(d);
  };
  const dow = (s) => parse(s).getUTCDay();
  const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const WD = '日一二三四五六';
  const roc = (s) => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return `${y - 1911}年${m}月${d}日`; };
  const rocShort = (s) => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return `${y - 1911}/${pad2(m)}/${pad2(d)}`; };
  const dlabel = (s) => s ? `${rocShort(s)}（${WD[dow(s)]}）` : '';
  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

  /* ---------- Chinese numerals for brief numbering ---------- */
  const CN = '零一二三四五六七八九';
  const toCN = (n) => {
    if (n <= 10) return n === 10 ? '十' : CN[n];
    if (n < 20) return '十' + CN[n - 10];
    const t = Math.floor(n / 10), o = n % 10;
    return CN[t] + '十' + (o ? CN[o] : '');
  };
  const fromCN = (s) => {
    if (!s) return 0;
    if (s === '十') return 10;
    const i = s.indexOf('十');
    if (i < 0) return CN.indexOf(s[0]);
    const t = i === 0 ? 1 : CN.indexOf(s[0]);
    const o = s.length > i + 1 ? CN.indexOf(s[i + 1]) : 0;
    return t * 10 + o;
  };

  /* ================================================================== *
   * storage
   * ================================================================== */
  const Store = {
    cache: new Map(), db: null, mode: 'memory', LS: 'casebook:',
    async init() {
      try {
        this.db = await new Promise((res, rej) => {
          const r = indexedDB.open('casebook', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('kv');
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        const st = this.db.transaction('kv').objectStore('kv');
        const [keys, vals] = await Promise.all([rq(st.getAllKeys()), rq(st.getAll())]);
        keys.forEach((k, i) => this.cache.set(k, vals[i]));
        this.mode = 'idb';
      } catch (e) {
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k.startsWith(this.LS)) this.cache.set(k.slice(this.LS.length), JSON.parse(localStorage.getItem(k)));
          }
          this.mode = 'ls';
        } catch (e2) { this.mode = 'memory'; }
      }
      try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
      function rq(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
    },
    get(k, d) { return this.cache.has(k) ? this.cache.get(k) : d; },
    set(k, v) { this.cache.set(k, v); this._w(k, v); },
    del(k) { this.cache.delete(k); this._w(k, undefined); },
    keys(p = '') { return [...this.cache.keys()].filter((k) => k.startsWith(p)); },
    _w(k, v) {
      try {
        if (this.mode === 'idb') {
          const st = this.db.transaction('kv', 'readwrite').objectStore('kv');
          v === undefined ? st.delete(k) : st.put(v, k);
        } else if (this.mode === 'ls') {
          v === undefined ? localStorage.removeItem(this.LS + k) : localStorage.setItem(this.LS + k, JSON.stringify(v));
        }
      } catch (e) { toast('儲存失敗：' + e.message); }
    },
  };

  /* record collections: case, event, brief, retainer, time, log */
  const DB = {
    all(type) {
      return Store.keys(`r:${type}:`).map((k) => Store.get(k)).filter((r) => r && !r.deleted);
    },
    get(type, id) { const r = id && Store.get(`r:${type}:${id}`); return r && !r.deleted ? r : null; },
    put(type, rec) {
      if (!rec.id) { rec.id = uid(); rec.createdAt = Date.now(); }
      rec.updatedAt = Date.now();
      Store.set(`r:${type}:${rec.id}`, rec);
      scheduleBadge();
      if (type === 'event' && typeof gAutoSync === 'function') gAutoSync();
      return rec;
    },
    remove(type, id) {
      Store.set(`r:${type}:${id}`, { id, deleted: true, updatedAt: Date.now() });
      scheduleBadge();
      if (type === 'event' && typeof gAutoSync === 'function') gAutoSync();
    },
  };

  /* 行政院人事行政總處「政府行政機關辦公日曆表」2025–2027（整理方式參考 Xitilex, MIT License） */
  const DEFAULT_HOLIDAYS = [
    '2025-01-01 開國紀念日', '2025-01-27 小年夜', '2025-01-28 農曆除夕', '2025-01-29 春節', '2025-01-30 春節', '2025-01-31 春節', '2025-02-28 和平紀念日', '2025-04-03 補假', '2025-04-04 兒童節及民族掃墓節', '2025-05-30 補假', '2025-05-31 端午節', '2025-09-28 孔子誕辰紀念日', '2025-09-29 補假', '2025-10-06 中秋節', '2025-10-10 國慶日', '2025-10-24 補假', '2025-10-25 臺灣光復暨金門古寧頭大捷紀念日', '2025-12-25 行憲紀念日',
    '2026-01-01 開國紀念日', '2026-02-15 小年夜', '2026-02-16 農曆除夕', '2026-02-17 春節', '2026-02-18 春節', '2026-02-19 春節', '2026-02-20 補假', '2026-02-27 補假', '2026-02-28 和平紀念日', '2026-04-03 補假', '2026-04-04 兒童節', '2026-04-05 清明節', '2026-04-06 補假', '2026-05-01 勞動節', '2026-06-19 端午節', '2026-09-25 中秋節', '2026-09-28 孔子誕辰紀念日／教師節', '2026-10-09 補假', '2026-10-10 國慶日', '2026-10-25 臺灣光復暨金門古寧頭大捷紀念日', '2026-10-26 補假', '2026-12-25 行憲紀念日',
    '2027-01-01 開國紀念日', '2027-02-04 小年夜', '2027-02-05 農曆除夕', '2027-02-06 春節', '2027-02-07 春節', '2027-02-08 春節', '2027-02-09 補假', '2027-02-10 補假', '2027-02-28 和平紀念日', '2027-03-01 補假', '2027-04-04 兒童節', '2027-04-05 清明節', '2027-04-06 補假', '2027-04-30 補假', '2027-05-01 勞動節', '2027-06-09 端午節', '2027-09-15 中秋節', '2027-09-28 孔子誕辰紀念日／教師節', '2027-10-10 國慶日', '2027-10-11 補假', '2027-10-25 臺灣光復暨金門古寧頭大捷紀念日', '2027-12-24 補假', '2027-12-25 行憲紀念日', '2027-12-31 補假',
  ].join('\n');
  const DEFAULT_WORKDAYS = '2025-02-08';

  const S = {
    get() {
      return Object.assign({
        firm: '', lawyer: '', rate: 6000, unit: 6, theme: 'auto', evPrefix: '原證',
        holidays: DEFAULT_HOLIDAYS, workdays: DEFAULT_WORKDAYS, remindDays: 3,
      }, Store.get('s:settings', {}));
    },
    set(patch) { Store.set('s:settings', Object.assign(S.get(), patch, { updatedAt: Date.now() })); },
  };

  /* ================================================================== *
   * domain constants
   * ================================================================== */
  const EV_TYPES = { hearing: '庭期', deadline: '期限', meeting: '會議', todo: '待辦', other: '其他', renew: '顧問到期' };
  const CASE_KINDS = ['民事', '勞動', '勞動調解', '勞資爭議調解', '仲裁', '刑事', '行政', '家事', '非訟', '強制執行', '智財', '其他'];
  const STAGES = ['訴訟外協商', '勞資爭議調解', '勞動調解', '調解', '仲裁', '偵查', '第一審', '第二審', '第三審', '抗告', '再審', '執行', '非訟', '訴願', '撤銷仲裁判斷', '其他'];
  const ROLES = ['原告', '被告', '上訴人', '被上訴人', '抗告人', '相對人', '聲請人', '告訴人', '告發人', '自訴人', '債權人', '債務人', '訴願人', '原處分機關', '參加人', '仲裁聲請人', '仲裁相對人', '申請人', '他方當事人'];
  const OPP = { 原告: '被告', 被告: '原告', 上訴人: '被上訴人', 被上訴人: '上訴人', 抗告人: '相對人', 聲請人: '相對人', 相對人: '聲請人', 告訴人: '被告', 自訴人: '被告', 債權人: '債務人', 債務人: '債權人', 訴願人: '原處分機關', 仲裁聲請人: '仲裁相對人', 仲裁相對人: '仲裁聲請人', 申請人: '他方當事人' };
  const TIME_CATS = ['諮詢', '電話', '會議', '審閱合約', '撰擬文件', '書狀', '出庭', '研究', '交通', '其他'];
  const COURTS = [
    '臺灣臺北地方法院', '臺灣新北地方法院', '臺灣士林地方法院', '臺灣桃園地方法院', '臺灣新竹地方法院', '臺灣苗栗地方法院', '臺灣臺中地方法院',
    '臺灣南投地方法院', '臺灣彰化地方法院', '臺灣雲林地方法院', '臺灣嘉義地方法院', '臺灣臺南地方法院', '臺灣高雄地方法院', '臺灣橋頭地方法院',
    '臺灣屏東地方法院', '臺灣臺東地方法院', '臺灣花蓮地方法院', '臺灣宜蘭地方法院', '臺灣基隆地方法院', '臺灣澎湖地方法院', '福建金門地方法院', '福建連江地方法院',
    '臺灣高等法院', '臺灣高等法院臺中分院', '臺灣高等法院臺南分院', '臺灣高等法院高雄分院', '臺灣高等法院花蓮分院', '福建高等法院金門分院', '最高法院',
    '臺北高等行政法院', '臺中高等行政法院', '高雄高等行政法院', '最高行政法院', '智慧財產及商業法院', '臺灣高雄少年及家事法院', '懲戒法院',
    '臺灣臺北地方檢察署', '臺灣新北地方檢察署', '臺灣士林地方檢察署', '臺灣桃園地方檢察署', '臺灣新竹地方檢察署', '臺灣臺中地方檢察署',
    '臺灣臺南地方檢察署', '臺灣高雄地方檢察署', '臺灣橋頭地方檢察署', '臺灣高等檢察署',
  ];

  /* 法定期間（期限計算） */
  /* 法定期間。u: d=日、m=月；b: 起算日名稱；plain: 不涉送達（不提供寄存／公示送達） */
  const RULES = [
    { g: '民事', k: 'civ_appeal', n: '民事上訴', d: 20, law: '民事訴訟法第440條', note: '不變期間，自判決送達後起算' },
    { g: '民事', k: 'civ_appeal_reason', n: '第三審上訴理由書', d: 20, law: '民事訴訟法第471條第1項', note: '自提起上訴後起算', b: '提起上訴日', plain: true },
    { g: '民事', k: 'civ_kangao', n: '民事抗告', d: 10, law: '民事訴訟法第487條', note: '不變期間，自裁定送達後起算' },
    { g: '民事', k: 'civ_retrial', n: '民事再審之訴', d: 30, law: '民事訴訟法第500條第1項', note: '自判決確定時起算；再審理由知悉在後者，自知悉時起算', b: '判決確定日／知悉日', plain: true },
    { g: '民事', k: 'payment_order', n: '支付命令異議', d: 20, law: '民事訴訟法第516條第1項', note: '自支付命令送達後起算' },
    { g: '民事', k: 'civ_supplement', n: '聲請補充判決', d: 20, law: '民事訴訟法第233條第1項', note: '自判決送達後起算' },
    { g: '民事', k: 'civ_judicial_officer', n: '對司法事務官處分提出異議', d: 10, law: '民事訴訟法第240條之4第1項', note: '自處分送達後起算' },
    { g: '民事', k: 'civ_restore', n: '聲請回復原狀', d: 10, law: '民事訴訟法第164條第1項', note: '自遲誤之原因消滅後起算', b: '遲誤原因消滅日', plain: true },
    { g: '非訟／家事／消債', k: 'family_kangao', n: '家事裁定抗告', d: 10, law: '家事事件法第92條、第97條準用非訟事件法第42條', note: '' },
    { g: '非訟／家事／消債', k: 'nc_kangao', n: '非訟事件抗告', d: 10, law: '非訟事件法第42條第1項', note: '' },
    { g: '非訟／家事／消債', k: 'cdr_kangao', n: '消債事件抗告', d: 10, law: '消費者債務清理條例第15條準用民事訴訟法第487條', note: '' },
    { g: '勞動事件', k: 'lab_objection', n: '對勞動調解適當方案提出異議', d: 10, law: '勞動事件法第29條', note: '不變期間，自方案送達或受告知日起算；未異議者視為調解成立' },
    { g: '勞動事件', k: 'lab_continue', n: '勞動調解不成立：反對續行訴訟', d: 10, law: '勞動事件法第31條第1項', note: '調解聲請人自受通知或送達後起算；未反對者續行訴訟，視為調解聲請時起訴' },
    { g: '勞動事件', k: 'lab_terminate_worker', n: '勞工依勞基法第14條終止契約', d: 30, law: '勞動基準法第14條第2項', note: '自知悉其情形之日起（第1項第1、4款除外）', b: '知悉日', plain: true },
    { g: '勞動事件', k: 'lab_terminate_employer', n: '雇主依勞基法第12條懲戒解僱', d: 30, law: '勞動基準法第12條第2項', note: '自知悉其情形之日起（第1項第3款除外）', b: '知悉日', plain: true },
    { g: '仲裁', k: 'arb_select', n: '他方選定仲裁人', d: 14, law: '仲裁法第11條第1項', note: '自收受選定通知後起算；逾期未選定者得聲請法院選定' },
    { g: '仲裁', k: 'arb_award', n: '仲裁庭作成判斷書', d: 6, u: 'm', law: '仲裁法第21條第1項', note: '自接獲被選為仲裁人之通知日起6個月；必要時得延長3個月', b: '仲裁人接獲選任通知日', plain: true },
    { g: '仲裁', k: 'arb_annul', n: '撤銷仲裁判斷之訴', d: 30, law: '仲裁法第41條第2項', note: '不變期間，自判斷書交付或送達之日起算' },
    { g: '刑事', k: 'crim_appeal', n: '刑事上訴', d: 20, law: '刑事訴訟法第349條', note: '自送達判決後起算' },
    { g: '刑事', k: 'crim_reason', n: '刑事第三審上訴理由書', d: 20, law: '刑事訴訟法第382條第1項', note: '自提起上訴後起算', b: '提起上訴日', plain: true },
    { g: '刑事', k: 'crim_kangao', n: '刑事抗告', d: 10, law: '刑事訴訟法第406條', note: '自送達裁定後起算' },
    { g: '刑事', k: 'crim_quasi', n: '準抗告', d: 10, law: '刑事訴訟法第416條第3項', note: '' },
    { g: '刑事', k: 'crim_reconsider', n: '聲請再議', d: 10, law: '刑事訴訟法第256條第1項', note: '自接受不起訴處分書後起算' },
    { g: '刑事', k: 'crim_trial', n: '聲請准許提起自訴', d: 10, law: '刑事訴訟法第258條之1第1項', note: '自接受駁回再議處分書後起算' },
    { g: '行政', k: 'petition', n: '提起訴願', d: 30, law: '訴願法第14條第1項', note: '自行政處分達到或公告期滿之次日起算', b: '處分達到日' },
    { g: '行政', k: 'admin_suit', n: '撤銷訴訟起訴', d: 2, u: 'm', law: '行政訴訟法第106條第1項', note: '自訴願決定書送達後2個月' },
    { g: '行政', k: 'admin_appeal', n: '行政訴訟上訴', d: 20, law: '行政訴訟法第241條', note: '自判決送達後起算' },
    { g: '行政', k: 'admin_kangao', n: '行政訴訟抗告', d: 10, law: '行政訴訟法第268條', note: '自裁定送達後起算' },
    { g: '自訂', k: 'custom', n: '自訂天數（補正期間等）', d: 7, law: '', note: '' },
    { g: '自訂', k: 'custom_m', n: '自訂月數', d: 1, u: 'm', law: '', note: '' },
  ];
  const ruleOf = (k) => RULES.find((x) => x.k === k) || RULES[0];
  const isCustomRule = (r) => r.k === 'custom' || r.k === 'custom_m';

  /* ---------------- 裁判費（民事訴訟法第77條之13以下） ---------------- */
  /* 每萬元費率：依臺灣高等法院提高徵收額數標準（括號內為未提高之法定額） */
  const FEE_BR = [[90, 100, 110], [900, 90, 99], [9000, 80, 88], [90000, 70, 77], [Infinity, 60, 66]];
  function feeProperty(a, raise = true) {
    a = Math.max(0, Math.ceil(+a || 0));
    let fee = 1000; let units = a > 100000 ? Math.ceil((a - 100000) / 10000) : 0; const parts = ['10萬元以下部分 1,000 元'];
    const names = ['逾10萬至100萬元', '逾100萬至1,000萬元', '逾1,000萬至1億元', '逾1億至10億元', '逾10億元'];
    FEE_BR.forEach(([cap, base, up], i) => {
      if (units <= 0) return;
      const u = Math.min(units, cap); const rate = raise ? up : base;
      fee += u * rate; parts.push(`${names[i]}部分 ${u} 萬 × ${rate} 元 = ${(u * rate).toLocaleString()} 元`); units -= u;
    });
    return { fee, parts };
  }
  const FEE_KINDS = [
    ['first', '財產權起訴（第一審）', '民事訴訟法第77條之13'],
    ['appeal', '財產權上訴（第二、三審）', '民事訴訟法第77條之16：加徵十分之五'],
    ['nonprop', '非財產權起訴', '民事訴訟法第77條之14：3,000 元'],
    ['nonprop_appeal', '非財產權上訴', '民事訴訟法第77條之16：4,500 元'],
    ['mediation', '聲請調解（含勞動調解）', '民事訴訟法第77條之20'],
    ['payorder', '聲請支付命令', '民事訴訟法第77條之19：500 元'],
    ['kangao', '抗告／再抗告', '民事訴訟法第77條之18：1,000 元'],
    ['provisional', '聲請假扣押／假處分', '民事訴訟法第77條之19：1,000 元'],
    ['promissory', '本票裁定', '非訟事件法第13條'],
  ];
  function courtFee({ kind, amount, raise, labor }) {
    const a = Math.max(0, +amount || 0); const steps = []; let fee = 0;
    if (kind === 'first' || kind === 'appeal') {
      const r = feeProperty(a, raise); fee = r.fee; steps.push(...r.parts);
      steps.push(`第一審裁判費 ${fee.toLocaleString()} 元${raise ? '（含高等法院提高徵收）' : ''}`);
      if (kind === 'appeal') { fee = Math.round(fee * 1.5); steps.push(`上訴加徵十分之五 → ${fee.toLocaleString()} 元`); }
    } else if (kind === 'nonprop') { fee = 3000; steps.push('非財產權訴訟 3,000 元'); }
    else if (kind === 'nonprop_appeal') { fee = 4500; steps.push('非財產權上訴 3,000 × 1.5 = 4,500 元'); }
    else if (kind === 'mediation') {
      fee = a < 100000 ? 0 : a < 1e6 ? 1000 : a < 5e6 ? 2000 : a < 1e7 ? 3000 : 5000;
      steps.push('標的未滿10萬元免徵；10萬以上未滿100萬 1,000；100萬以上未滿500萬 2,000；500萬以上未滿1,000萬 3,000；1,000萬以上 5,000；非財產權免徵');
      steps.push('調解不成立後於法定期間內起訴（或勞動調解續行訴訟）者，調解聲請費得扣抵應繳裁判費（同條第4項）');
    } else if (kind === 'payorder') { fee = 500; steps.push('聲請發支付命令 500 元'); }
    else if (kind === 'kangao') { fee = 1000; steps.push('抗告、再抗告各 1,000 元'); }
    else if (kind === 'provisional') { fee = 1000; steps.push('聲請假扣押、假處分、定暫時狀態處分 1,000 元'); }
    else if (kind === 'promissory') {
      fee = a < 1e5 ? 500 : a < 1e6 ? 1000 : a < 1e7 ? 2000 : a < 5e7 ? 3000 : a < 1e8 ? 4000 : 5000;
      steps.push('未滿10萬 500；10萬以上未滿100萬 1,000；100萬以上未滿1,000萬 2,000；1,000萬以上未滿5,000萬 3,000；5,000萬以上未滿1億 4,000；1億以上 5,000');
    }
    if (labor && ['first', 'appeal', 'nonprop', 'nonprop_appeal'].includes(kind)) {
      const pay = Math.ceil(fee / 3); steps.push(`勞動事件法第12條第1項：勞工或工會就確認僱傭關係、給付工資、退休金或資遣費起訴或上訴，暫免徵收三分之二 → 應繳 ${pay.toLocaleString()} 元（暫免 ${(fee - pay).toLocaleString()} 元）`); fee = pay;
    }
    return { fee, steps };
  }

  /* ---------------- 利益衝突檢查（比對方式參考 Xitilex, MIT） ---------------- */
  const normName = (x) => {
    let t = String(x || '').normalize('NFKC').trim().replace(/(等\d*人|等)$/, '').replace(/[\s　·．・.\-－—()（）「」『』\[\]【】〔〕<>《》"'“”‘’:：]/g, '');
    let prev; do { prev = t; t = t.replace(/(股份有限公司|有限公司|無限公司|有限合夥|公司|事務所)$/, ''); } while (t !== prev);
    return t;
  };
  const splitNames = (x) => String(x || '').split(/[、,，;；/／\n]|\s{2,}/).map((y) => y.trim()).filter((y) => normName(y));
  const sameName = (a, b) => a && b && (a === b || (a.length >= 3 && b.includes(a)) || (b.length >= 3 && a.includes(b)));
  /* side: 'client' | 'opponent' — 回傳 [{name, hits:[{where, role, bad, href}]}] */
  function conflictCheck(list, exclude = {}) {
    const out = [];
    list.forEach(({ name, side }) => splitNames(name).forEach((nm) => {
      const q = normName(nm); if (!q) return;
      const hits = [];
      DB.all('case').forEach((c) => {
        if (c.id === exclude.caseId) return;
        const lab = `${c.title}${caseNo(c) ? '（' + caseNo(c) + '）' : ''}`;
        if (splitNames(c.client).some((x) => sameName(q, normName(x)))) hits.push({ where: lab, role: '本所當事人', bad: side === 'opponent', href: '#/case/' + c.id });
        if (splitNames(c.opponent).some((x) => sameName(q, normName(x)))) hits.push({ where: lab, role: '對造', bad: side === 'client', href: '#/case/' + c.id });
      });
      DB.all('retainer').forEach((r) => {
        if (r.id === exclude.retainerId) return;
        if (sameName(q, normName(r.client))) hits.push({ where: `法律顧問：${r.client}`, role: '顧問客戶', bad: side === 'opponent', href: '#/retainer/' + r.id });
      });
      if (hits.length) out.push({ name: nm, side, hits });
    }));
    return out;
  }
  function conflictHTML(res) {
    if (!res.length) return '<div class="small muted">利益衝突檢查：未發現與其他案件或顧問客戶相同的名稱。</div>';
    const bad = res.some((r) => r.hits.some((h) => h.bad));
    return `<div class="notice ${bad ? 'bad' : ''}"><b>${bad ? '⚠️ 可能有利益衝突' : '利益衝突檢查：有同名紀錄'}</b>${res.map((r) => `<div class="small" style="margin-top:4px">「${esc(r.name)}」（本案${r.side === 'client' ? '委任人' : '對造'}）：${r.hits.map((h) => `<span style="${h.bad ? 'color:var(--red);font-weight:600' : ''}">${esc(h.where)} 的${h.role}</span>`).join('；')}</div>`).join('')}</div>`;
  }

  /* 書狀範本 */
  const TPL = {
    civ_complaint: { g: '民事', n: '民事起訴狀', ours: '原告', theirs: '被告', rep: '訴訟代理人', intro: '為請求○○事件，依法提起訴訟事：',
      body: '# 訴之聲明\n一、被告應給付原告新臺幣（下同）○元，及自起訴狀繕本送達翌日起至清償日止，按週年利率百分之五計算之利息。\n二、訴訟費用由被告負擔。\n三、原告願供擔保，請准宣告假執行。\n# 事實及理由\n一、緣\n二、\n三、綜上所述，爰依民法第○條規定，提起本件訴訟，懇請　鈞院鑒核，賜判決如訴之聲明，以維權益。' },
    civ_answer: { g: '民事', n: '民事答辯狀', ours: '被告', theirs: '原告', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依法提出答辯事：',
      body: '# 答辯聲明\n一、原告之訴及假執行之聲請均駁回。\n二、訴訟費用由原告負擔。\n三、如受不利判決，被告願供擔保，請准宣告免為假執行。\n# 答辯理由\n一、\n二、\n三、綜上所述，原告之請求為無理由，懇請　鈞院鑒核，賜判決如答辯聲明，以維權益。' },
    civ_prep: { g: '民事', n: '民事準備書狀', ours: '', theirs: '', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依法提出準備書狀事：',
      body: '一、\n（一）\n（二）\n二、\n三、綜上，懇請　鈞院鑒核，賜判決如○○聲明，以維權益。' },
    civ_appeal: { g: '民事', n: '民事上訴狀', ours: '上訴人', theirs: '被上訴人', rep: '訴訟代理人', intro: '為不服○○法院○年度○字第○號民事判決，於法定期間內提起上訴事：',
      body: '# 上訴聲明\n一、原判決不利於上訴人部分廢棄。\n二、上開廢棄部分，被上訴人在第一審之訴及假執行之聲請均駁回。\n三、第一、二審訴訟費用均由被上訴人負擔。\n# 上訴理由\n一、原判決認定事實及適用法律均有違誤：\n（一）\n二、綜上所述，原判決不利於上訴人部分顯有違誤，懇請　鈞院鑒核，賜判決如上訴聲明，以維權益。' },
    civ_kangao: { g: '民事', n: '民事抗告狀', ours: '抗告人', theirs: '相對人', rep: '代理人', intro: '為不服○○法院○年度○字第○號民事裁定，於法定期間內提起抗告事：',
      body: '# 抗告聲明\n一、原裁定廢棄。\n二、抗告費用由相對人負擔。\n# 抗告理由\n一、\n二、' },
    civ_motion: { g: '民事', n: '民事聲請狀', ours: '聲請人', theirs: '相對人', rep: '代理人', intro: '為聲請○○事：',
      body: '# 聲請事項\n一、\n二、聲請程序費用由相對人負擔。\n# 理由\n一、\n二、' },
    civ_evidence: { g: '民事', n: '民事聲請調查證據狀', ours: '', theirs: '', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依法聲請調查證據事：',
      body: '一、待證事實：\n二、證據方法：\n（一）請求傳喚證人○○○（住：○○），證明\n（二）請求函調\n三、調查必要性：' },
    civ_report: { g: '民事', n: '民事陳報狀', ours: '', theirs: '', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依法陳報事：', body: '一、\n二、' },
    crim_complaint: { g: '刑事', n: '刑事告訴狀', ours: '告訴人', theirs: '被告', rep: '告訴代理人', intro: '為被告涉犯○○罪嫌，依法提出告訴事：', court: 'prosecutor',
      body: '# 犯罪事實\n一、\n二、\n# 告訴理由\n一、按刑法第○條規定：「」。\n二、\n三、綜上所述，被告涉犯刑法第○條之罪嫌重大，懇請　鈞署迅予偵辦，依法提起公訴，以維法紀。' },
    crim_defense: { g: '刑事', n: '刑事辯護意旨狀', ours: '被告', theirs: '', rep: '選任辯護人', intro: '為被告被訴○○案件，依法提出辯護意旨事：',
      body: '一、\n（一）\n（二）\n二、\n三、綜上，懇請　鈞院鑒核，賜為被告無罪之判決，以免冤抑。' },
    crim_appeal: { g: '刑事', n: '刑事上訴理由狀', ours: '上訴人即被告', theirs: '', rep: '選任辯護人', intro: '為不服○○法院○年度○字第○號刑事判決，依法補提上訴理由事：',
      body: '一、原判決有下列違背法令之處：\n（一）\n二、懇請　鈞院撤銷原判決，另為適法之判決。' },
    admin_complaint: { g: '行政', n: '行政訴訟起訴狀', ours: '原告', theirs: '被告', rep: '訴訟代理人', intro: '為不服○○訴願決定，依法提起行政訴訟事：',
      body: '# 訴之聲明\n一、訴願決定及原處分均撤銷。\n二、訴訟費用由被告負擔。\n# 事實及理由\n一、\n二、' },
    petition: { g: '行政', n: '訴願書', ours: '訴願人', theirs: '原處分機關', rep: '代理人', intro: '為不服○○機關○年○月○日○字第○號處分，依法提起訴願事：',
      body: '# 訴願請求\n原處分撤銷。\n# 事實\n一、\n# 理由\n一、' },
    civ_appeal_reason: { g: '民事', n: '民事上訴理由狀', ours: '上訴人', theirs: '被上訴人', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，上訴人不服○○法院○年度○字第○號第一審判決，依法補提上訴理由事：',
      body: '# 上訴聲明\n一、原判決不利於上訴人部分廢棄。\n二、上開廢棄部分，被上訴人在第一審之訴駁回。\n三、第一、二審訴訟費用均由被上訴人負擔。\n# 上訴理由\n一、原判決認定事實違背證據法則：\n（一）\n二、原判決適用法規不當：\n（一）\n三、綜上所述，懇請　鈞院鑒核，賜判決如上訴聲明，以維權益。' },
    civ_issues: { g: '民事', n: '民事爭點整理狀', ours: '', theirs: '', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依民事訴訟法第270條之1規定，提出爭點整理事：',
      body: '# 不爭執事項\n一、\n二、\n# 爭執事項\n一、\n二、\n# 兩造主張要旨\n一、原告主張：\n二、被告抗辯：\n# 證據及調查方法\n一、' },
    civ_closing: { g: '民事', n: '民事言詞辯論意旨狀', ours: '', theirs: '', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，謹提出言詞辯論意旨事：',
      body: '# 聲明\n如○○狀所載。\n# 事實及理由\n一、本件爭點\n（一）\n二、\n三、綜上所述，懇請　鈞院鑒核，賜判決如聲明，以維權益。' },
    civ_mediation: { g: '民事', n: '民事調解聲請狀', ours: '聲請人', theirs: '相對人', rep: '代理人', intro: '為請求○○事件，依民事訴訟法第403條（第404條）規定，聲請調解事：',
      body: '# 調解標的\n一、相對人應給付聲請人新臺幣（下同）○元，及自調解聲請狀繕本送達翌日起至清償日止，按週年利率百分之五計算之利息。\n二、程序費用由相對人負擔。\n# 事實及理由\n一、\n二、兩造間之爭議，宜由調解委員協助解決，爰依法聲請調解。' },
    civ_payorder: { g: '民事', n: '民事支付命令聲請狀', ours: '債權人', theirs: '債務人', rep: '代理人', intro: '為請求給付○○事件，依民事訴訟法第508條規定，聲請發支付命令事：',
      body: '# 請求標的\n一、債務人應向債權人給付新臺幣（下同）○元，及自支付命令送達翌日起至清償日止，按週年利率百分之五計算之利息。\n二、督促程序費用由債務人負擔。\n# 請求之原因事實\n一、\n二、債務人迄未清償，爰依民事訴訟法第508條規定，聲請　鈞院對債務人發支付命令。' },
    civ_provisional: { g: '民事', n: '民事聲請假扣押狀', ours: '債權人', theirs: '債務人', rep: '代理人', intro: '為聲請假扣押事：',
      body: '# 聲請事項\n一、債權人願供擔保，請准就債務人所有財產於新臺幣（下同）○元之範圍內予以假扣押。\n二、債務人如為債權人供擔保或將請求之金額提存，得免為或撤銷假扣押。\n三、聲請程序費用由債務人負擔。\n# 理由\n一、請求之原因：\n二、假扣押之原因（民事訴訟法第523條）：\n三、釋明：\n四、債權人願供擔保以補釋明之不足（民事訴訟法第526條第2項）。' },
    civ_execution: { g: '民事', n: '民事強制執行聲請狀', ours: '債權人', theirs: '債務人', rep: '代理人', intro: '為聲請強制執行事：',
      body: '# 執行名義\n○○法院○年度○字第○號確定判決（附確定證明書）。\n# 請求實現之權利\n一、債務人應給付債權人新臺幣（下同）○元，及自○年○月○日起至清償日止，按週年利率百分之五計算之利息。\n二、執行費用由債務人負擔。\n# 執行標的\n一、債務人對第三人○○之存款債權。\n二、' },
    civ_withdraw: { g: '民事', n: '民事撤回起訴狀', ours: '原告', theirs: '被告', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依法撤回起訴事：',
      body: '一、原告就本件訴訟全部撤回起訴。\n二、本件係於言詞辯論終結前撤回，依民事訴訟法第83條第1項規定，請准退還所繳裁判費三分之二。' },
    lab_mediation: { g: '勞動', n: '勞動調解聲請狀', ours: '聲請人', theirs: '相對人', rep: '代理人', div: '勞動法庭', intro: '為請求給付○○等勞動事件，依勞動事件法第16條、第18條規定，聲請勞動調解事：',
      body: '# 調解聲請之聲明\n一、相對人應給付聲請人新臺幣（下同）○元，及自聲請狀繕本送達翌日起至清償日止，按週年利率百分之五計算之利息。\n二、相對人應提繳○元至聲請人之勞工退休金個人專戶。\n三、程序費用由相對人負擔。\n# 爭議情形\n一、聲請人自○年○月○日起受僱於相對人，擔任○○，月薪○元。\n二、相對人於○年○月○日以○○為由終止勞動契約。\n# 聲請之理由\n一、\n二、\n# 應證事實及證據\n一、勞動契約、薪資單（聲證1）。\n# 其他（勞動事件法第18條第2項）\n一、勞資爭議調解經過：○○市政府勞動局○年○月○日調解不成立（聲證○）。\n二、期望之調解期日：' },
    lab_complaint: { g: '勞動', n: '勞動事件起訴狀', ours: '原告', theirs: '被告', rep: '訴訟代理人', div: '勞動法庭', intro: '為請求給付資遣費等勞動事件，依法提起訴訟事：',
      body: '# 訴之聲明\n一、被告應給付原告新臺幣（下同）○元，及自起訴狀繕本送達翌日起至清償日止，按週年利率百分之五計算之利息。\n二、被告應提繳○元至原告之勞工退休金個人專戶。\n三、訴訟費用由被告負擔。\n四、原告願供擔保，請准宣告假執行。\n# 事實及理由\n一、原告自○年○月○日起受僱於被告。\n二、被告依勞動基準法第11條第○款終止勞動契約，依勞工退休金條例第12條應給付資遣費○元。\n三、依勞動事件法第12條第1項，本件請求資遣費部分暫免徵收裁判費三分之二。\n四、綜上，懇請　鈞院鑒核，賜判決如訴之聲明。' },
    lab_objection: { g: '勞動', n: '勞動調解方案異議狀', ours: '', theirs: '', rep: '代理人', div: '勞動法庭', intro: '為上列當事人間○○勞動調解事件，對勞動調解委員會所提解決事件之適當方案，於法定期間內提出異議事：',
      body: '一、聲請人（相對人）於○年○月○日收受勞動調解委員會依勞動事件法第28條所提適當方案。\n二、依勞動事件法第29條規定，於法定期間內提出異議，請續行訴訟程序。\n三、異議理由：' },
    lab_dispute: { g: '勞動', n: '勞資爭議調解申請書', ours: '申請人', theirs: '他方當事人', rep: '代理人', to: '○○市政府勞動局', intro: '為勞資爭議事件，依勞資爭議處理法第9條規定，申請調解事：',
      body: '# 請求調解事項\n一、他方當事人應給付申請人資遣費○元。\n二、他方當事人應給付申請人積欠工資○元。\n三、他方當事人應開立非自願離職證明書。\n# 爭議情形\n一、申請人自○年○月○日起任職於他方當事人。\n二、\n# 調解方式\n□由直轄市、縣（市）主管機關指派調解人\n□組成勞資爭議調解委員會' },
    arb_claim: { g: '仲裁', n: '仲裁聲請書', ours: '仲裁聲請人', theirs: '仲裁相對人', rep: '代理人', to: '中華民國仲裁協會', intro: '為兩造間○○爭議事件，依兩造間○年○月○日○○契約第○條仲裁條款及仲裁法第18條規定，提付仲裁事：',
      body: '# 仲裁聲明\n一、相對人應給付聲請人新臺幣（下同）○元，及自仲裁聲請書繕本送達翌日起至清償日止，按週年利率百分之五計算之利息。\n二、仲裁費用由相對人負擔。\n# 仲裁協議\n兩造間○○契約第○條約定：「」（聲證1）。\n# 選定仲裁人\n聲請人選定○○○為仲裁人，並依仲裁法第11條通知相對人於收受通知後十四日內選定仲裁人。\n# 事實及理由\n一、\n二、' },
    arb_answer: { g: '仲裁', n: '仲裁答辯書', ours: '仲裁相對人', theirs: '仲裁聲請人', rep: '代理人', to: '中華民國仲裁協會', intro: '為上列當事人間○○仲裁事件，依法提出答辯事：',
      body: '# 答辯聲明\n一、聲請人之仲裁聲請駁回。\n二、仲裁費用由聲請人負擔。\n# 答辯理由\n一、\n二、' },
    arb_annul: { g: '仲裁', n: '撤銷仲裁判斷起訴狀', ours: '原告', theirs: '被告', rep: '訴訟代理人', intro: '為請求撤銷仲裁判斷事件，依仲裁法第40條規定，提起訴訟事：',
      body: '# 訴之聲明\n一、○○仲裁協會○年度仲聲○字第○號仲裁判斷應予撤銷。\n二、訴訟費用由被告負擔。\n# 事實及理由\n一、原告於○年○月○日收受仲裁判斷書，本件於仲裁法第41條第2項所定三十日之不變期間內起訴。\n二、仲裁判斷有仲裁法第40條第1項第○款之事由：\n（一）\n三、' },
    blank: { g: '其他', n: '書狀', ours: '', theirs: '', rep: '代理人', intro: '', body: '' },
  };

  /* ================================================================== *
   * UI primitives
   * ================================================================== */
  let toastT;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2200);
  }
  function ask(msg, okText = '確定', danger = true) {
    return new Promise((res) => {
      const d = $('#ask');
      d.innerHTML = `<form method="dialog"><div class="mb">${esc(msg)}</div><div class="mf"><button class="btn" value="no">取消</button><button class="btn ${danger ? 'danger' : 'primary'}" value="ok">${esc(okText)}</button></div></form>`;
      d.onclose = () => res(d.returnValue === 'ok');
      d.showModal();
    });
  }
  /* generic form dialog. fields: html string. onSave(data, form) returns false to keep open */
  function formDialog({ title, body, onSave, onDelete, saveText = '儲存', wide }) {
    const d = $('#modal');
    d.style.width = wide ? 'min(860px, 96vw)' : '';
    d.innerHTML = `<form novalidate><div class="mh">${esc(title)}</div><div class="mb">${body}</div>
      <div class="mf">${onDelete ? '<button type="button" class="btn danger" data-x="del">刪除</button><span class="sp"></span>' : ''}
      <button type="button" class="btn" data-x="cancel">取消</button><button type="submit" class="btn primary">${esc(saveText)}</button></div></form>`;
    const form = $('form', d);
    form.onsubmit = (e) => {
      e.preventDefault();
      const data = {};
      new FormData(form).forEach((v, k) => { data[k] = typeof v === 'string' ? v.trim() : v; });
      $$('input[type=checkbox]', form).forEach((c) => { if (c.name) data[c.name] = c.checked; });
      if (onSave(data, form) !== false) d.close();
    };
    $('[data-x=cancel]', d).onclick = () => d.close();
    if (onDelete) $('[data-x=del]', d).onclick = async () => { if (await ask('確定要刪除？此動作無法復原。', '刪除')) { d.close(); onDelete(); } };
    d.showModal();
    return form;
  }
  const F = {
    text: (name, label, v = '', o = {}) => `<label class="f ${o.full ? 'full' : ''}"><span>${label}</span><input type="${o.type || 'text'}" name="${name}" value="${esc(v)}" ${o.list ? `list="${o.list}"` : ''} ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.step ? `step="${o.step}"` : ''} ${o.req ? 'required' : ''} ${o.inputmode ? `inputmode="${o.inputmode}"` : ''}>${o.hint ? `<span class="hint">${o.hint}</span>` : ''}</label>`,
    area: (name, label, v = '', o = {}) => `<label class="f full"><span>${label}</span><textarea name="${name}" rows="${o.rows || 3}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ''}>${esc(v)}</textarea></label>`,
    sel: (name, label, opts, v = '', o = {}) => `<label class="f ${o.full ? 'full' : ''}"><span>${label}</span><select name="${name}">${opts.map((x) => { const [val, lab] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>${o.hint ? `<span class="hint">${o.hint}</span>` : ''}</label>`,
    check: (name, label, v) => `<label class="f check"><input type="checkbox" name="${name}" ${v ? 'checked' : ''}><span>${label}</span></label>`,
  };
  const datalists = () => `<datalist id="dl-courts">${COURTS.map((c) => `<option value="${c}">`).join('')}</datalist><datalist id="dl-roles">${ROLES.map((c) => `<option value="${c}">`).join('')}</datalist>`;
  const caseOpts = (blank = '（不指定案件）') => [['', blank], ...DB.all('case').sort((a, b) => (a.status === '結案') - (b.status === '結案') || b.updatedAt - a.updatedAt).map((c) => [c.id, `${c.title}${c.client ? '／' + c.client : ''}${c.status === '結案' ? '（結案）' : ''}`])];
  const retOpts = (blank = '（不指定顧問客戶）') => [['', blank], ...DB.all('retainer').sort((a, b) => a.client.localeCompare(b.client, 'zh-Hant')).map((r) => [r.id, r.client])];

  /* ================================================================== *
   * holidays & deadline computation
   * ================================================================== */
  function parseHol(txt, m = new Map()) {
    String(txt || '').split('\n').forEach((l) => { const x = l.trim().match(/^(\d{4}-\d{2}-\d{2})\s*(.*)$/); if (x) m.set(x[1], x[2] || '休息日'); });
    return m;
  }
  /* 使用者的假日表為準；使用者表中完全沒有的年度，以內建資料補上（例如舊版只存了 2026 年） */
  function holidayMap() {
    const m = parseHol(S.get().holidays);
    const years = new Set([...m.keys()].map((k) => k.slice(0, 4)));
    parseHol(DEFAULT_HOLIDAYS).forEach((v, k) => { if (!years.has(k.slice(0, 4))) m.set(k, v); });
    return m;
  }
  const holidayYears = () => new Set([...holidayMap().keys()].map((k) => +k.slice(0, 4)));
  function workdaySet() {
    return new Set(S.get().workdays.split('\n').map((l) => l.trim().slice(0, 10)).filter(isDate));
  }
  function restInfo(s, H = holidayMap(), W = workdaySet()) {
    if (H.has(s)) return H.get(s);
    const w = dow(s);
    if ((w === 0 || w === 6) && !W.has(s)) return w === 0 ? '星期日' : '星期六';
    return null;
  }
  /* 民法第120條第2項：始日不算入；第122條：末日為休息日者，以其次日代之 */
  const SERVE = {
    normal: ['一般送達', 0, ''],
    deposit: ['寄存送達', 10, '民事訴訟法第138條第2項：自寄存之日起經10日發生效力'],
    publicCiv: ['公示送達（民事）', 20, '民事訴訟法第152條：自公告之日起經20日發生效力'],
    publicCrim: ['公示送達（刑事）', 30, '刑事訴訟法第60條第2項：自最後登載報紙或通知公告之日起經30日發生效力'],
  };
  const lastDom = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1–12
  /* 民法第121條第2項：以月定期間，不以月之始日起算者，以最後之月與起算日相當日之前一日為末日；無相當日者，以該月末日為末日 */
  function addMonthsPeriod(startDay, n) {
    const [y, m, d] = startDay.split('-').map(Number);
    const p = (yy, mm, dd) => `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    if (d === 1) { const t = m - 1 + n - 1; const ty = y + Math.floor(t / 12), tm = t % 12 + 1; return p(ty, tm, lastDom(ty, tm)); }
    const t = m - 1 + n; const ly = y + Math.floor(t / 12), lm = t % 12 + 1;
    if (d > lastDom(ly, lm)) return p(ly, lm, lastDom(ly, lm));
    return addDays(p(ly, lm, d), -1);
  }
  /* 民法第120條第2項：始日不算入；第122條：末日為休息日者，以其次日代之 */
  function computeDeadline({ base, days, unit = 'd', serve, deposit, travel, plain, baseLabel }) {
    const H = holidayMap(), W = workdaySet();
    const steps = [], warn = [];
    const sv = SERVE[plain ? 'normal' : (serve || (deposit ? 'deposit' : 'normal'))] || SERVE.normal;
    let start = base;
    if (sv[1]) {
      start = addDays(base, sv[1]);
      steps.push(`${sv[0]}：自 ${dlabel(base)} 起經${sv[1]}日，於 ${dlabel(start)} 發生送達效力（${sv[2].split('：')[0]}）`);
    } else steps.push(`${baseLabel || '送達日'}：${dlabel(base)}，始日不算入（民法第120條第2項），自 ${dlabel(addDays(base, 1))} 起算`);
    const n = +days || 0; let raw;
    if (unit === 'm') {
      raw = addMonthsPeriod(addDays(start, 1), n);
      steps.push(`期間 ${n} 個月（民法第121條第2項）→ 末日 ${dlabel(raw)}`);
    } else {
      raw = addDays(start, n);
      steps.push(`期間 ${n} 日 → 末日 ${dlabel(raw)}`);
    }
    if (+travel) { raw = addDays(raw, +travel); steps.push(`加計在途期間 ${travel} 日 → ${dlabel(raw)}`); }
    let end = raw, r, guard = 0;
    while ((r = restInfo(end, H, W)) && guard++ < 40) {
      steps.push(`${dlabel(end)} 為${r}，順延（民法第122條）`);
      end = addDays(end, 1);
    }
    steps.push(`期間屆滿日：${dlabel(end)}`);
    const ys = holidayYears();
    [...new Set([+base.slice(0, 4), +end.slice(0, 4)])].forEach((y) => { if (!ys.has(y)) warn.push(`假日表沒有 ${y} 年資料，只依星期六、日判斷；請到「設定」補上該年度國定假日。`); });
    return { start, raw, end, steps, warn, serve: sv[0] };
  }

  /* ================================================================== *
   * retainer periods & usage
   * ================================================================== */
  const CYCLE_M = { month: 1, quarter: 3, half: 6, year: 12 };
  const CYCLE_N = { month: '每月', quarter: '每季', half: '每半年', year: '每年', contract: '合約期間' };
  function periods(r, upto = today()) {
    if (!isDate(r.start)) return [];
    const end = isDate(r.end) ? r.end : addMonths(r.start, 12 * 5);
    if (r.quotaCycle === 'contract' || !CYCLE_M[r.quotaCycle]) return [{ ps: r.start, pe: end }];
    const out = []; const m = CYCLE_M[r.quotaCycle];
    for (let i = 0; i < 600; i++) {
      const ps = addMonths(r.start, i * m);
      if (ps > end) break;
      let pe = addDays(addMonths(r.start, (i + 1) * m), -1); if (pe > end) pe = end;
      out.push({ ps, pe });
      if (ps > upto) break;
    }
    return out;
  }
  function usedMin(rid, ps, pe) {
    return DB.all('time').filter((t) => t.retainerId === rid && t.billable !== false && t.date >= ps && t.date <= pe).reduce((a, t) => a + (+t.minutes || 0), 0);
  }
  function currentPeriod(r) {
    const t = today(); const ps = periods(r);
    return ps.find((p) => p.ps <= t && t <= p.pe) || (t < r.start ? ps[0] : ps[ps.length - 1]);
  }
  function retStatus(r) {
    const t = today();
    if (isDate(r.end) && r.end < t) return ['已到期', 'b-bad'];
    if (r.start > t) return ['未開始', 'b-other'];
    if (isDate(r.end) && diffDays(t, r.end) <= 30) return [`${diffDays(t, r.end)}日後到期`, 'b-warn'];
    return ['有效', 'b-ok'];
  }
  function usageBar(used, quota) {
    if (!quota) return `<span class="small muted">已用 ${hrs(used)} 小時（未約定時數）</span>`;
    const pct = used / (quota * 60) * 100;
    const cls = pct > 100 ? 'over' : pct >= 80 ? 'warn' : '';
    return `<div class="bar ${cls}"><i style="width:${Math.min(100, pct).toFixed(1)}%"></i></div>
      <div class="row small" style="margin-top:4px"><span>已用 <b>${hrs(used)}</b> / ${quota} 小時</span><span class="sp"></span>
      <span class="${pct > 100 ? '' : 'muted'}" style="${pct > 100 ? 'color:var(--red);font-weight:600' : ''}">${pct > 100 ? `超出 ${hrs(used - quota * 60)} 小時` : `剩餘 ${hrs(quota * 60 - used)} 小時`}</span></div>`;
  }

  /* ================================================================== *
   * events (stored + virtual)
   * ================================================================== */
  function allEvents() {
    const ev = DB.all('event');
    DB.all('retainer').forEach((r) => {
      if (isDate(r.end) && !r.renewed) ev.push({ id: 'renew-' + r.id, virtual: true, type: 'renew', title: `顧問合約到期：${r.client}`, date: r.end, retainerId: r.id, done: false });
    });
    return ev;
  }
  const evSort = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '').localeCompare(b.time || '');
  const caseName = (id) => { const c = DB.get('case', id); return c ? c.title : ''; };
  function evItem(e, { showCase = true, showDate = true } = {}) {
    const t = today();
    const over = e.date && e.date < t && !e.done && ['deadline', 'todo'].includes(e.type);
    const c = e.caseId && DB.get('case', e.caseId);
    const box = showDate && e.date ? `<div class="datebox ${e.date === t ? 'today' : over ? 'over' : ''}"><small>${e.date.slice(5, 7)}月</small><b>${+e.date.slice(8)}</b><small>週${WD[dow(e.date)]}</small></div>` : '';
    const left = e.virtual ? `<span style="width:22px"></span>` : `<button class="chk ${e.done ? 'on' : ''}" data-act="toggleEv" data-id="${e.id}" aria-label="完成">${e.done ? '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>' : ''}</button>`;
    const dleft = e.date && !e.done && ['deadline', 'todo'].includes(e.type) ? diffDays(t, e.date) : null;
    return `<div class="item ${e.done ? 'done' : ''}">${left}${box}
      <div class="main-col clickable" data-act="${e.virtual ? 'openRet' : 'editEv'}" data-id="${e.virtual ? e.retainerId : e.id}">
        <div class="t"><span class="badge b-${e.type}">${EV_TYPES[e.type] || '其他'}</span> ${esc(e.title)}</div>
        <div class="s">${[e.time ? e.time + (e.endTime ? '–' + e.endTime : '') : '', e.location, e.source === 'ics' ? '個人行事曆' : '', showCase && c ? `<a href="#/case/${c.id}" onclick="event.stopPropagation()">${esc(c.title)}</a>` : '', e.basis, dleft !== null ? (dleft < 0 ? `<b style="color:var(--red)">逾期 ${-dleft} 日</b>` : dleft === 0 ? '<b style="color:var(--red)">今日屆滿</b>' : `剩 ${dleft} 日`) : ''].filter(Boolean).join('　·　')}</div>
      </div></div>`;
  }

  function eventForm(e = {}, defaults = {}) {
    const isNew = !e.id;
    e = Object.assign({ type: 'hearing', date: today(), remind: S.get().remindDays }, defaults, e);
    formDialog({
      title: isNew ? '新增期日／待辦' : '編輯期日',
      body: `${F.sel('type', '類別', Object.entries(EV_TYPES).filter(([k]) => k !== 'renew'), e.type)}
        ${F.sel('caseId', '案件', caseOpts(), e.caseId || '')}
        ${F.text('title', '標題', e.title, { full: true, ph: '例：言詞辯論、上訴期間屆滿、準備書狀提出', req: true })}
        ${F.text('date', '日期', e.date, { type: 'date' })}
        ${F.text('time', '時間', e.time, { type: 'time' })}
        ${F.text('endTime', '結束時間', e.endTime, { type: 'time' })}
        ${F.text('location', '地點／法庭', e.location, { ph: '例：第12法庭' })}
        ${F.text('remind', '提前提醒（日）', e.remind, { type: 'number', hint: '匯出至「行事曆」時加入提醒' })}
        ${F.text('basis', '依據／備註', e.basis, { full: true, ph: '例：民事訴訟法第440條' })}
        ${F.area('notes', '筆記', e.notes)}
        ${F.check('done', '已完成', e.done)}`,
      onSave(d) {
        if (!d.title) { toast('請輸入標題'); return false; }
        Object.assign(e, d, { remind: d.remind === '' ? '' : +d.remind });
        DB.put('event', e); toast('已儲存'); render();
      },
      onDelete: isNew ? null : () => { DB.remove('event', e.id); render(); },
    });
  }

  /* ================================================================== *
   * ICS export
   * ================================================================== */
  /* ================================================================== *
   * 行事曆雙向同步：ICS 匯出／匯入（Apple 行事曆、Google 日曆、Outlook）
   * 本 App 事件的 UID 固定為 <id>@casebook，匯入時可對應回原紀錄；
   * 從個人行事曆匯入的事件保留原 UID（icsUid），重複匯入只更新不重複。
   * ================================================================== */
  function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
  const icsUnesc = (s) => String(s || '').replace(/\\n/gi, '\n').replace(/\\([,;:\\])/g, '$1');
  const icsDate = (s) => s.replace(/-/g, '');
  const icsDT = (s, t) => `${icsDate(s)}T${t.replace(':', '')}00`;
  const minToHM = (m) => `${pad2(Math.floor(m / 60) % 24)}:${pad2(m % 60)}`;
  const hmToMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  function icsFold(line) { // RFC 5545: lines ≤ 75 octets
    const out = []; let cur = ''; let bytes = 0;
    for (const ch of line) {
      const b = new TextEncoder().encode(ch).length;
      if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
      cur += ch; bytes += b;
    }
    out.push(cur);
    return out.join('\r\n ');
  }
  function exportICS(events, name = '律師案件簿', o = {}) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//casebook//zh-TW', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsEscape(name)}`, 'X-WR-TIMEZONE:Asia/Taipei'];
    let n = 0;
    events.filter((e) => e.date && (o.includeDone || !e.done) && (o.includeImported || e.source !== 'ics')).forEach((e) => {
      const c = e.caseId && DB.get('case', e.caseId);
      const own = e.source !== 'ics';
      n++;
      L.push('BEGIN:VEVENT', `UID:${icsEscape(e.icsUid || `${e.id}@casebook`)}`, `DTSTAMP:${stamp}`);
      if (e.updatedAt) {
        L.push(`LAST-MODIFIED:${new Date(e.updatedAt).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`);
        L.push(`SEQUENCE:${Math.floor(e.updatedAt / 1000) - 1700000000}`);
      }
      if (e.time) {
        const end = e.endTime && e.endTime > e.time ? e.endTime : minToHM(Math.min(hmToMin(e.time) + 60, 23 * 60 + 59));
        L.push(`DTSTART;TZID=Asia/Taipei:${icsDT(e.date, e.time)}`, `DTEND;TZID=Asia/Taipei:${icsDT(e.date, end)}`);
      } else {
        L.push(`DTSTART;VALUE=DATE:${icsDate(e.date)}`, `DTEND;VALUE=DATE:${icsDate(addDays(e.date, 1))}`);
      }
      L.push(`SUMMARY:${icsEscape(own ? `【${EV_TYPES[e.type] || '其他'}】${e.title}${c ? '－' + c.title : ''}` : e.title)}`);
      if (e.location) L.push(`LOCATION:${icsEscape(e.location)}`);
      const desc = own ? [c && `案件：${c.title} ${caseNo(c)}`, c && c.client && `委任人：${c.client}`, e.basis, e.notes].filter(Boolean).join('\n') : e.notes;
      if (desc) L.push(`DESCRIPTION:${icsEscape(desc)}`);
      L.push(`CATEGORIES:${icsEscape(EV_TYPES[e.type] || '其他')}`, `X-CASEBOOK-TYPE:${e.type}`);
      if (e.caseId) L.push(`X-CASEBOOK-CASE:${e.caseId}`);
      if (e.done) L.push('STATUS:CANCELLED');
      const rem = e.type === 'renew' ? 30 : +e.remind;
      if (own && rem > 0) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(e.title)}`, `TRIGGER:-P${rem}D`, 'END:VALARM');
      if (own && e.time) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(e.title)}`, 'TRIGGER:-PT1H', 'END:VALARM');
      L.push('END:VEVENT');
    });
    L.push('BEGIN:VTIMEZONE', 'TZID:Asia/Taipei', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0800', 'TZOFFSETTO:+0800', 'TZNAME:CST', 'END:STANDARD', 'END:VTIMEZONE');
    L.push('END:VCALENDAR');
    if (!n) { toast('沒有符合條件的事件可匯出'); return 0; }
    download(`${name}.ics`, L.map(icsFold).join('\r\n') + '\r\n', 'text/calendar');
    toast(`已匯出 ${n} 筆`);
    return n;
  }
  function exportDialog() {
    const types = Object.entries(EV_TYPES);
    formDialog({
      title: '匯出到個人行事曆（.ics）', saveText: '匯出',
      body: `${F.sel('range', '範圍', [['future', '今天以後'], ['recent', '近 30 日起'], ['all', '全部']], 'future')}
        ${F.sel('scope', '案件', caseOpts('（全部案件與未分類）'), '')}
        <div class="f full"><span>類別</span><div class="row">${types.map(([k, n]) => `<label class="small" style="display:flex;gap:4px;align-items:center"><input type="checkbox" name="t_${k}" checked>${n}</label>`).join('')}</div></div>
        ${F.check('includeDone', '包含已完成（以「已取消」狀態匯出，可讓行事曆中的舊事件標示取消）', false)}
        ${F.check('includeImported', '包含從個人行事曆匯入的事件', false)}
        <div class="notice full" style="grid-column:1/-1">匯出的每筆事件都有固定識別碼。之後再次匯出、匯入同一個行事曆時會更新原事件，不會重複。<br>
        <b>iPad／iPhone</b>：點下載的檔案 →「加入全部」並選擇行事曆。<b>Mac</b>：在行事曆 App 開啟檔案，選擇行事曆。<b>Google 日曆</b>：設定 → 匯入與匯出 → 匯入。<br>建議在行事曆中另建一個「律師案件簿」行事曆專門接收。</div>`,
      onSave(d) {
        const from = d.range === 'future' ? today() : d.range === 'recent' ? addDays(today(), -30) : '0000';
        const ev = allEvents().filter((e) => e.date && e.date >= from && d['t_' + e.type] && (!d.scope || e.caseId === d.scope));
        return exportICS(ev, d.scope ? caseName(d.scope) : '律師案件簿', d) > 0;
      },
    });
  }

  /* ---------- import ---------- */
  function parseICS(text) {
    const lines = String(text).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
    const evs = []; const stack = []; let cur = null;
    for (const raw of lines) {
      const m = raw.match(/^([A-Za-z0-9-]+)((?:;(?:[^:"]|"[^"]*")*)?):(.*)$/);
      if (!m) continue;
      const name = m[1].toUpperCase(); const val = m[3];
      const params = {};
      (m[2].match(/;[^;]+/g) || []).forEach((p) => { const i = p.indexOf('='); params[p.slice(1, i).toUpperCase()] = p.slice(i + 1).replace(/^"|"$/g, ''); });
      if (name === 'BEGIN') { stack.push(val.toUpperCase()); if (val.toUpperCase() === 'VEVENT') cur = { exdate: [] }; continue; }
      if (name === 'END') { if (stack.pop() === 'VEVENT' && cur) { evs.push(cur); cur = null; } continue; }
      if (!cur || stack[stack.length - 1] !== 'VEVENT') continue;
      if (['SUMMARY', 'LOCATION', 'DESCRIPTION', 'STATUS', 'UID', 'RRULE', 'X-CASEBOOK-TYPE', 'X-CASEBOOK-CASE'].includes(name)) cur[name] = name === 'UID' || name === 'RRULE' ? val : icsUnesc(val);
      else if (['DTSTART', 'DTEND', 'RECURRENCE-ID'].includes(name)) cur[name] = { v: val, p: params };
      else if (name === 'DURATION') cur.DURATION = val;
      else if (name === 'EXDATE') val.split(',').forEach((v) => cur.exdate.push({ v, p: params }));
    }
    return evs;
  }
  function tzToLocal(y, mo, d, h, mi, tz) {
    try {
      const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      const want = Date.UTC(y, mo - 1, d, h, mi); let t = want;
      for (let i = 0; i < 2; i++) {
        const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
        t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
      }
      return new Date(t);
    } catch (e) { return new Date(y, mo - 1, d, h, mi); }
  }
  const localDT = (dt) => ({ date: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`, time: `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}` });
  function icsTime(x) {
    if (!x || !x.v) return null;
    const v = x.v.trim(); const p = x.p || {};
    let m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m || p.VALUE === 'DATE') { m = m || v.match(/^(\d{4})(\d{2})(\d{2})/); return m ? { date: `${m[1]}-${m[2]}-${m[3]}`, time: '' } : null; }
    m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
    if (!m) return null;
    const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
    if (m[7]) return localDT(new Date(Date.UTC(y, mo - 1, d, h, mi)));
    if (p.TZID) return localDT(tzToLocal(y, mo, d, h, mi, p.TZID));
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
  }
  const WDK = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  function occurrences(ev, st, from, to) {
    if (!ev.RRULE) return st.date >= from && st.date <= to ? [st.date] : [];
    const R = Object.fromEntries(ev.RRULE.split(';').map((x) => { const [k, v] = x.split('='); return [k.toUpperCase(), v]; }));
    const iv = +R.INTERVAL || 1, count = +R.COUNT || 0;
    const until = R.UNTIL ? (icsTime({ v: R.UNTIL, p: {} }) || {}).date : null;
    const ex = new Set(ev.exdate.map((x) => (icsTime(x) || {}).date));
    const days = R.FREQ === 'WEEKLY' && R.BYDAY ? R.BYDAY.split(',').map((x) => WDK.indexOf(x.slice(-2))).filter((x) => x >= 0).sort() : null;
    const out = []; let n = 0;
    for (let i = 0; i < 5000; i++) {
      let c;
      if (R.FREQ === 'DAILY') c = [addDays(st.date, i * iv)];
      else if (R.FREQ === 'WEEKLY') { const ws = addDays(st.date, i * 7 * iv - dow(st.date)); c = (days || [dow(st.date)]).map((w) => addDays(ws, w)).filter((d) => d >= st.date); }
      else if (R.FREQ === 'MONTHLY') c = [addMonths(st.date, i * iv)];
      else if (R.FREQ === 'YEARLY') c = [addMonths(st.date, i * 12 * iv)];
      else return st.date >= from && st.date <= to ? [st.date] : [];
      for (const d of c) {
        if ((until && d > until) || d > to) return out;
        n++; if (count && n > count) return out;
        if (d >= from && !ex.has(d)) out.push(d);
      }
    }
    return out;
  }
  const HEAR_RE = /開庭|庭期|言詞辯論|準備程序|宣判|調解|審理|訊問|偵查庭|辯論/;
  const DL_RE = /期限|屆滿|截止|到期|deadline|due/i;
  function guessCase(text) {
    const t = String(text || '');
    return DB.all('case').filter((c) => c.status !== '結案').find((c) => (caseNo(c) && t.includes(caseNo(c))) || (c.caseWord && c.caseNum && t.includes(`${c.caseWord}字第${c.caseNum}號`)) || (c.client && c.client.length >= 2 && !/○/.test(c.client) && t.includes(c.client)) || (c.title.length >= 4 && t.includes(c.title)));
  }
  function buildImportPlan(evs, o) {
    const from = o.range === 'all' ? '0000-01-01' : addDays(today(), -30);
    const to = addDays(today(), 730);
    const overrides = new Map();
    evs.filter((e) => e['RECURRENCE-ID']).forEach((e) => { const r = icsTime(e['RECURRENCE-ID']); if (r) overrides.set(`${e.UID}#${r.date}`, e); });
    const byIcs = new Map(DB.all('event').filter((e) => e.icsUid).map((e) => [e.icsUid, e]));
    const plan = { add: [], upd: [], same: 0, skip: 0 };
    const recs = [];
    evs.forEach((e) => {
      if (e['RECURRENCE-ID'] && evs.some((m) => m.UID === e.UID && !m['RECURRENCE-ID'])) return;
      const st = icsTime(e.DTSTART); if (!st) { plan.skip++; return; }
      occurrences(e, st, from, to).forEach((date) => {
        const ov = e.RRULE ? overrides.get(`${e.UID}#${date}`) : null;
        const src = ov || e;
        const s = ov ? icsTime(ov.DTSTART) || { date, time: st.time } : { date, time: st.time };
        let endTime = '';
        const en = icsTime(src.DTEND);
        if (s.time && en && en.time && en.date === (ov ? s.date : st.date)) endTime = en.time;
        let note = '';
        if (!s.time && en && en.date && diffDays(st.date, en.date) > 1) note = `（至 ${dlabel(addDays(date, diffDays(st.date, en.date) - 1))}）`;
        recs.push({ uid: e.RRULE ? `${e.UID}#${date}` : (e.UID || `noid-${date}-${src.SUMMARY}`), cancelled: /CANCELLED/i.test(src.STATUS || ''), date: s.date, time: s.time, endTime,
          title: (src.SUMMARY || '（無標題）').trim(), location: src.LOCATION || '', notes: [(src.DESCRIPTION || '').trim(), note].filter(Boolean).join('\n'), xtype: src['X-CASEBOOK-TYPE'], xcase: src['X-CASEBOOK-CASE'] });
      });
    });
    recs.forEach((r) => {
      const own = r.uid.match(/^(.+)@casebook$/);
      if (own) {
        if (own[1].startsWith('renew-')) { plan.same++; return; }
        const cur = Store.get(`r:event:${own[1]}`);
        if (cur && cur.deleted) { plan.skip++; return; }
        const c = r.xcase && DB.get('case', r.xcase);
        let title = r.title.replace(/^【[^】]*】/, '');
        const ec = cur ? cur.caseId && DB.get('case', cur.caseId) : c;
        if (ec && title.endsWith('－' + ec.title)) title = title.slice(0, -(ec.title.length + 1));
        if (!cur) {
          if (r.cancelled) { plan.skip++; return; }
          plan.add.push({ id: own[1], type: EV_TYPES[r.xtype] ? r.xtype : 'other', title, date: r.date, time: r.time, endTime: r.endTime, location: r.location, caseId: c ? c.id : '', notes: '', remind: S.get().remindDays, restore: true });
          return;
        }
        const ch = {};
        if (r.date !== cur.date) ch.date = r.date;
        if ((r.time || '') !== (cur.time || '')) ch.time = r.time;
        if (r.time && r.endTime && r.endTime !== (cur.endTime || '') && !(!cur.endTime && hmToMin(r.endTime) - hmToMin(r.time) === 60)) ch.endTime = r.endTime;
        if ((r.location || '') !== (cur.location || '')) ch.location = r.location;
        if (title && title !== cur.title) ch.title = title;
        if (r.cancelled && !cur.done) ch.done = true;
        Object.keys(ch).length ? plan.upd.push({ cur, ch }) : plan.same++;
        return;
      }
      const cur = byIcs.get(r.uid);
      if (cur) {
        const ch = {};
        ['date', 'time', 'endTime', 'title', 'location', 'notes'].forEach((k) => { if ((r[k] || '') !== (cur[k] || '')) ch[k] = r[k]; });
        if (r.cancelled && !cur.done) ch.done = true;
        Object.keys(ch).length ? plan.upd.push({ cur, ch }) : plan.same++;
        return;
      }
      if (r.cancelled) { plan.skip++; return; }
      const blob = `${r.title} ${r.location} ${r.notes}`;
      const type = o.type !== 'auto' ? o.type : HEAR_RE.test(blob) ? 'hearing' : DL_RE.test(blob) ? 'deadline' : 'meeting';
      const c = o.match ? guessCase(blob) : null;
      plan.add.push({ type, title: r.title, date: r.date, time: r.time, endTime: r.endTime, location: r.location, notes: r.notes, caseId: c ? c.id : '', icsUid: r.uid, source: 'ics', remind: '' });
    });
    plan.add.sort((a, b) => evSort(a, b));
    return plan;
  }
  function importDialog(evs, fileName) {
    let plan;
    const form = formDialog({
      title: `從個人行事曆匯入：${fileName}`, saveText: '匯入', wide: true,
      body: `${F.sel('range', '範圍', [['recent', '近 30 日起（含未來兩年）'], ['all', '全部（含過去）']], 'recent')}
        ${F.sel('type', '新事件類別', [['auto', '自動判斷（開庭→庭期、期限→期限，其餘為會議）'], ...Object.entries(EV_TYPES).filter(([k]) => k !== 'renew')], 'auto')}
        ${F.check('match', '依案號、委任人、案由自動對應案件', true)}
        <div id="impPv" class="full" style="grid-column:1/-1"></div>`,
      onSave() {
        let a = 0, u = 0;
        plan.upd.forEach(({ cur, ch }, i) => { if (form[`u_${i}`] && form[`u_${i}`].checked) { Object.assign(cur, ch); DB.put('event', cur); u++; } });
        plan.add.forEach((r, i) => {
          if (!(form[`a_${i}`] && form[`a_${i}`].checked)) return;
          const sel = form[`c_${i}`]; if (sel) r.caseId = sel.value;
          const rec = Object.assign({}, r); delete rec.restore;
          if (r.restore) { rec.createdAt = Date.now(); }
          DB.put('event', rec); a++;
        });
        Store.set('s:lastIcsImport', Date.now());
        toast(`匯入完成：新增 ${a} 筆、更新 ${u} 筆`); render();
      },
    });
    const opts = caseOpts('（不指定）');
    const draw = () => {
      plan = buildImportPlan(evs, { range: form.range.value, type: form.type.value, match: form.match.checked });
      const row = (r, i) => `<tr><td><input type="checkbox" name="a_${i}" checked></td><td style="white-space:nowrap">${dlabel(r.date)}${r.time ? ' ' + r.time : ''}</td><td><span class="badge b-${r.type}">${EV_TYPES[r.type]}</span> ${esc(r.title)}${r.location ? `<div class="small muted">${esc(r.location)}</div>` : ''}</td>
        <td><select name="c_${i}" style="max-width:220px;min-height:30px;font-size:13px">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === r.caseId ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td></tr>`;
      const upd = ({ cur, ch }, i) => `<tr><td><input type="checkbox" name="u_${i}" checked></td><td style="white-space:nowrap">${dlabel(cur.date)}${cur.time ? ' ' + cur.time : ''}</td><td>${esc(cur.title)}<div class="small" style="color:var(--accent-2)">${Object.entries(ch).map(([k, v]) => `${{ date: '日期', time: '時間', endTime: '結束', title: '標題', location: '地點', notes: '筆記', done: '已取消' }[k]}${k === 'done' ? '' : '→' + esc(k === 'date' ? dlabel(v) : String(v).slice(0, 30) || '（清除）')}`).join('　')}</div></td><td class="small muted">${esc(caseName(cur.caseId))}</td></tr>`;
      $('#impPv', form).innerHTML = `<div class="row" style="margin-bottom:8px"><span class="badge b-ok">新增 ${plan.add.length}</span><span class="badge b-hearing">更新 ${plan.upd.length}</span><span class="badge">未變動 ${plan.same}</span>${plan.skip ? `<span class="badge">略過 ${plan.skip}</span>` : ''}
        ${plan.add.length ? '<span class="sp"></span><button type="button" class="btn sm" data-x="none">新增項目全不選</button>' : ''}</div>
        ${plan.upd.length ? `<div class="group-h">更新（在行事曆中被移動或修改的事件）</div><div class="scroll-x"><table class="tbl"><tbody>${plan.upd.map(upd).join('')}</tbody></table></div>` : ''}
        ${plan.add.length ? `<div class="group-h">新增</div><div class="scroll-x" style="max-height:44vh;overflow-y:auto"><table class="tbl"><tbody>${plan.add.slice(0, 400).map(row).join('')}</tbody></table></div>${plan.add.length > 400 ? `<div class="small muted">僅列出前 400 筆，請縮小範圍。</div>` : ''}` : ''}
        ${!plan.add.length && !plan.upd.length ? '<div class="empty">沒有需要新增或更新的事件</div>' : ''}
        <p class="small muted">略過：已在本 App 刪除的事件、行事曆中已取消的事件、無法辨識日期者。重複事件（每週會議等）會展開為各次日期。</p>`;
      const none = $('[data-x=none]', form); if (none) none.onclick = () => $$('input[name^="a_"]', form).forEach((c) => { c.checked = false; });
      if (plan.add.length > 400) plan.add.length = 400;
    };
    ['range', 'type', 'match'].forEach((n) => form[n].addEventListener('change', draw));
    draw();
  }
  async function importICSFile(file) {
    try {
      const evs = parseICS(await file.text());
      if (!evs.length) { toast('檔案中沒有行事曆事件'); return; }
      importDialog(evs, file.name);
    } catch (e) { toast('無法讀取：' + e.message); }
  }
  const icsImportBtn = (label = '從行事曆匯入') => `<label class="btn">${label}<input type="file" accept=".ics,text/calendar" data-act="icsImport" hidden></label>`;

  function download(name, content, type) {
    const blob = new Blob([content], { type: type + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const csv = (rows) => '\ufeff' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');

  /* ================================================================== *
   * cases
   * ================================================================== */
  const lawyerName = (n) => String(n).replace(/\s*律師$/, '') + '律師';
  const caseNo = (c) => c.caseYear || c.caseWord || c.caseNum ? `${c.caseYear || '○'}年度${c.caseWord || '○'}字第${c.caseNum || '○'}號` : '';
  function caseForm(c = {}) {
    const isNew = !c.id;
    c = Object.assign({ kind: '民事', stage: '第一審', status: '進行中', clientRole: '原告', ourLawyer: S.get().lawyer, receivedDate: today(), feeType: '按件' }, c);
    setTimeout(() => {
      const f = $('#modal form'); const box = $('#conflictBox'); if (!f || !box) return;
      const run = () => { box.innerHTML = conflictHTML(conflictCheck([{ name: f.client.value, side: 'client' }, { name: f.opponent.value, side: 'opponent' }], { caseId: c.id })); };
      f.client.addEventListener('input', run); f.opponent.addEventListener('input', run); run();
    }, 0);
    formDialog({
      title: isNew ? '新增案件' : '編輯案件', wide: true,
      body: `${datalists()}
        ${F.text('title', '案由／案件名稱', c.title, { full: true, ph: '例：請求損害賠償、給付資遣費、詐欺', req: true })}
        ${F.sel('kind', '案件類別', CASE_KINDS, c.kind)}
        ${F.sel('stage', '審級／程序', STAGES, c.stage)}
        ${F.text('client', '委任人', c.client)}
        ${F.text('clientRole', '委任人地位', c.clientRole, { list: 'dl-roles' })}
        ${F.text('opponent', '對造', c.opponent)}
        ${F.text('opponentLawyer', '對造律師', c.opponentLawyer)}
        ${F.text('court', '法院／機關', c.court, { list: 'dl-courts' })}
        ${F.text('division', '庭別／股別', c.division, { ph: '例：民事庭 義股' })}
        ${F.text('caseYear', '案號：年度', c.caseYear, { ph: '115', inputmode: 'numeric' })}
        ${F.text('caseWord', '案號：字別', c.caseWord, { ph: '訴、重訴、上、易…' })}
        ${F.text('caseNum', '案號：號', c.caseNum, { inputmode: 'numeric' })}
        ${F.text('judge', '承審法官／檢察官', c.judge)}
        ${F.text('ourLawyer', '承辦律師', c.ourLawyer)}
        ${F.text('amount', '訴訟標的金額', c.amount, { inputmode: 'numeric' })}
        ${F.text('receivedDate', '受任日', c.receivedDate, { type: 'date' })}
        ${F.sel('status', '狀態', ['進行中', '暫停', '結案'], c.status)}
        ${F.sel('feeType', '收費方式', ['按件', '計時', '顧問案件', '法律扶助', '其他'], c.feeType)}
        ${F.text('fee', '委任報酬（元）', c.fee, { inputmode: 'numeric' })}
        ${F.text('hourlyRate', '計時費率（元／時）', c.hourlyRate, { inputmode: 'numeric', ph: String(S.get().rate) })}
        ${F.sel('retainerId', '所屬顧問客戶', retOpts('（無）'), c.retainerId || '')}
        ${F.area('notes', '備註', c.notes)}
        <div class="full" id="conflictBox" style="grid-column:1/-1"></div>`,
      onSave(d) {
        if (!d.title) { toast('請輸入案由'); return false; }
        Object.assign(c, d); DB.put('case', c);
        toast('已儲存');
        if (isNew) location.hash = '#/case/' + c.id; else render();
      },
      onDelete: isNew ? null : async () => {
        DB.all('event').filter((e) => e.caseId === c.id).forEach((e) => DB.remove('event', e.id));
        DB.all('contract').filter((x) => x.caseId === c.id).forEach((x) => DB.remove('contract', x.id));
        DB.all('brief').filter((b) => b.caseId === c.id).forEach((b) => DB.remove('brief', b.id));
        DB.all('letter').filter((L) => L.caseId === c.id).forEach((L) => DB.remove('letter', L.id));
        DB.all('log').filter((l) => l.caseId === c.id).forEach((l) => DB.remove('log', l.id));
        DB.remove('case', c.id); location.hash = '#/cases';
      },
    });
  }

  function pageCases(q) {
    setTitle('案件', `<button class="btn primary" data-act="newCase">＋ 新增案件</button>`);
    const st = q.get('s') || '進行中', kind = q.get('k') || '';
    const next = new Map();
    const t = today();
    DB.all('event').filter((e) => !e.done && e.date >= t && e.caseId).sort(evSort).forEach((e) => { if (!next.has(e.caseId)) next.set(e.caseId, e); });
    let list = DB.all('case').filter((c) => (st === '全部' || c.status === st) && (!kind || c.kind === kind));
    list.sort((a, b) => ((next.get(a.id) || {}).date || '9999').localeCompare((next.get(b.id) || {}).date || '9999') || b.updatedAt - a.updatedAt);
    const seg = ['進行中', '暫停', '結案', '全部'].map((s) => `<button class="${s === st ? 'on' : ''}" data-act="go" data-h="#/cases?s=${s}&k=${kind}">${s}</button>`).join('');
    return `<div class="toolbar"><div class="seg">${seg}</div>
      <select data-act="caseKind">${[['', '全部類別'], ...CASE_KINDS.map((k) => [k, k])].map(([v, l]) => `<option value="${v}" ${v === kind ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <span class="sp"></span><span class="muted small">${list.length} 件</span></div>
      <div class="card scroll-x">${list.length ? `<table class="tbl"><thead><tr><th>案由</th><th>案號／法院</th><th>委任人</th><th>對造</th><th>下一期日</th><th>狀態</th></tr></thead><tbody>
      ${list.map((c) => { const n = next.get(c.id); return `<tr class="clickable" data-act="go" data-h="#/case/${c.id}">
        <td><b>${esc(c.title)}</b><div class="small muted">${esc(c.kind)}・${esc(c.stage)}</div></td>
        <td>${esc(caseNo(c))}<div class="small muted">${esc(c.court || '')} ${esc(c.division || '')}</div></td>
        <td>${esc(c.client || '')}<div class="small muted">${esc(c.clientRole || '')}</div></td>
        <td>${esc(c.opponent || '')}</td>
        <td>${n ? `${dlabel(n.date)}<div class="small"><span class="badge b-${n.type}">${EV_TYPES[n.type]}</span> ${esc(n.title)}</div>` : '<span class="muted">—</span>'}</td>
        <td><span class="badge ${c.status === '進行中' ? 'b-ok' : c.status === '結案' ? 'b-other' : 'b-warn'}">${c.status}</span></td></tr>`; }).join('')}
      </tbody></table>` : `<div class="empty">沒有案件。<br><br><button class="btn primary" data-act="newCase">＋ 新增案件</button></div>`}</div>`;
  }

  function pageCase(id) {
    const c = DB.get('case', id);
    if (!c) return notFound();
    setTitle(c.title, `<button class="btn" data-act="editCase" data-id="${c.id}">編輯</button>
      <button class="btn" data-act="caseIcs" data-id="${c.id}">匯出行事曆</button>`);
    const ev = DB.all('event').filter((e) => e.caseId === id).sort(evSort);
    const up = ev.filter((e) => !e.done), past = ev.filter((e) => e.done);
    const briefs = DB.all('brief').filter((b) => b.caseId === id).sort((a, b) => b.updatedAt - a.updatedAt);
    const logs = DB.all('log').filter((l) => l.caseId === id).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    const times = DB.all('time').filter((t) => t.caseId === id).sort((a, b) => b.date.localeCompare(a.date));
    const tmin = times.reduce((a, t) => a + (+t.minutes || 0), 0);
    const bmin = times.filter((t) => t.billable !== false).reduce((a, t) => a + (+t.minutes || 0), 0);
    const rate = +c.hourlyRate || +S.get().rate;
    const ret = c.retainerId && DB.get('retainer', c.retainerId);
    return `<div class="case-head"><span class="badge ${c.status === '進行中' ? 'b-ok' : 'b-other'}">${c.status}</span>
      <span class="badge">${esc(c.kind)}</span><span class="badge">${esc(c.stage)}</span>
      <span class="no">${esc(c.court || '')} ${esc(caseNo(c))} ${esc(c.division || '')}</span></div>
      <div class="grid g2">
        <div class="card"><h2>基本資料</h2><dl class="kv">
          <dt>委任人</dt><dd>${esc(c.client || '—')}（${esc(c.clientRole || '')}）</dd>
          <dt>對造</dt><dd>${esc(c.opponent || '—')}${c.opponentLawyer ? `／${esc(c.opponentLawyer)}` : ''}</dd>
          <dt>法院／股別</dt><dd>${esc(c.court || '—')} ${esc(c.division || '')}</dd>
          <dt>案號</dt><dd>${esc(caseNo(c) || '—')}</dd>
          <dt>承審</dt><dd>${esc(c.judge || '—')}</dd>
          <dt>承辦律師</dt><dd>${esc(c.ourLawyer || '—')}</dd>
          <dt>標的金額</dt><dd>${c.amount ? '新臺幣 ' + money(c.amount) + ' 元' : '—'}</dd>
          <dt>受任日</dt><dd>${c.receivedDate ? dlabel(c.receivedDate) : '—'}</dd>
          <dt>收費</dt><dd>${esc(c.feeType || '')}${c.fee ? `　報酬 ${money(c.fee)} 元` : ''}${c.feeType === '計時' ? `　費率 ${money(rate)} 元／時` : ''}</dd>
          ${ret ? `<dt>顧問客戶</dt><dd><a href="#/retainer/${ret.id}">${esc(ret.client)}</a></dd>` : ''}
          ${c.notes ? `<dt>備註</dt><dd style="white-space:pre-wrap">${esc(c.notes)}</dd>` : ''}
        </dl></div>
        <div class="card"><h2>期日・期限・待辦<span class="sp"></span>
          <button class="btn sm" data-act="calcFor" data-id="${c.id}">計算期限</button>
          <button class="btn sm primary" data-act="newEv" data-case="${c.id}">＋ 新增</button></h2>
          <div class="list">${up.length ? up.map((e) => evItem(e, { showCase: false })).join('') : '<div class="empty">沒有未完成的期日</div>'}</div>
          ${past.length ? `<details><summary class="small muted" style="margin-top:8px;cursor:pointer">已完成 ${past.length} 筆</summary><div class="list">${past.reverse().map((e) => evItem(e, { showCase: false })).join('')}</div></details>` : ''}
        </div>
        <div class="card"><h2>書狀<span class="sp"></span><button class="btn sm primary" data-act="newBrief" data-case="${c.id}">＋ 撰寫書狀</button></h2>
          <div class="list">${briefs.length ? briefs.map(briefItem).join('') : '<div class="empty">尚無書狀</div>'}</div>
          <h2 style="margin-top:14px">存證信函・律師函<span class="sp"></span><button class="btn sm" data-act="newLetter" data-case="${c.id}">＋ 信函</button></h2>
          <div class="list">${DB.all('letter').filter((L) => L.caseId === id).sort((a, b) => b.updatedAt - a.updatedAt).map(letterItem).join('') || '<div class="small muted">尚無存證信函／律師函</div>'}</div>
          <h2 style="margin-top:14px">契約・和解書<span class="sp"></span><button class="btn sm" data-act="newContract" data-case="${c.id}">＋ 契約</button></h2>
          <div class="list">${DB.all('contract').filter((x) => x.caseId === id).sort((a, b) => b.updatedAt - a.updatedAt).map(contractItem).join('') || '<div class="small muted">尚無契約（委任契約、和解書…）</div>'}</div></div>
        <div class="card"><h2>工時<span class="sp"></span><button class="btn sm" data-act="timerStart" data-case="${c.id}">⏱ 計時</button><button class="btn sm primary" data-act="newTime" data-case="${c.id}">＋ 記錄</button></h2>
          <div class="row small" style="margin-bottom:6px"><span>合計 <b>${hrs(tmin)}</b> 小時</span><span>可請款 <b>${hrs(bmin)}</b> 小時</span>
          ${c.feeType === '計時' ? `<span>應收 <b>${money(bmin / 60 * rate)}</b> 元</span>` : ''}</div>
          <div class="list">${times.slice(0, 8).map(timeItem).join('') || '<div class="empty">尚無工時紀錄</div>'}</div>
          ${times.length > 8 ? `<a class="small" href="#/time?case=${c.id}&m=all">查看全部 ${times.length} 筆 →</a>` : ''}</div>
        <div class="card" style="grid-column:1/-1"><h2>進度紀錄<span class="sp"></span></h2>
          <form class="row" data-form="log" data-case="${c.id}" style="margin-bottom:8px"><input type="date" name="date" value="${today()}"><input type="text" name="text" placeholder="例：收受對造準備書狀、與委任人開會討論和解方案…" style="flex:1;min-width:200px"><button class="btn primary">新增</button></form>
          <div class="list">${logs.map((l) => `<div class="item"><div style="width:110px;flex:none" class="small muted">${dlabel(l.date)}</div><div class="main-col" style="white-space:pre-wrap">${esc(l.text)}</div><button class="link small" data-act="delLog" data-id="${l.id}">刪除</button></div>`).join('') || '<div class="empty">尚無紀錄</div>'}</div>
        </div>
      </div>`;
  }

  /* ================================================================== *
   * briefs
   * ================================================================== */
  const BR_STATUS = { draft: ['草稿', 'b-warn'], final: ['定稿', 'b-hearing'], filed: ['已遞狀', 'b-ok'] };
  function briefItem(b) {
    const c = b.caseId && DB.get('case', b.caseId);
    const [sn, sc] = BR_STATUS[b.status] || BR_STATUS.draft;
    return `<div class="item clickable" data-act="go" data-h="#/brief/${b.id}"><div class="main-col">
      <div class="t">${esc(b.title)} <span class="badge ${sc}">${sn}</span></div>
      <div class="s">${[c && c.title, b.court, b.filedDate ? '遞狀 ' + dlabel(b.filedDate) : '更新 ' + new Date(b.updatedAt).toLocaleDateString('zh-TW')].filter(Boolean).map(esc).join('　·　')}</div></div></div>`;
  }
  function newBriefDialog(caseId) {
    formDialog({
      title: '撰寫新書狀', saveText: '建立',
      body: `${F.sel('caseId', '案件', caseOpts('（不連結案件）'), caseId || '', { full: true })}
        ${['民事', '勞動', '仲裁', '刑事', '行政', '其他'].map((g) => `<div class="small muted" style="margin:10px 0 4px">${g === '勞動' ? '勞動事件・勞資爭議' : g}</div><div class="tpl-grid">${Object.entries(TPL).filter(([, t]) => t.g === g).map(([k, t]) => `<label><input type="radio" name="tpl" value="${k}" ${k === 'civ_complaint' ? 'checked' : ''}>${t.n === '書狀' ? '空白書狀' : t.n}</label>`).join('')}</div>`).join('')}`, wide: true,
      onSave(d) {
        const b = makeBrief(d.tpl, d.caseId);
        location.hash = '#/brief/' + b.id;
      },
    });
  }
  function makeBrief(tplKey, caseId) {
    const t = TPL[tplKey] || TPL.blank; const c = caseId && DB.get('case', caseId); const st = S.get();
    const ours = t.ours || (c && c.clientRole) || '原告';
    const theirs = t.ours ? t.theirs : (OPP[ours] || '');
    const parties = [];
    parties.push({ role: ours, name: (c && c.client) || '', info: '住：\n送達代收人：' });
    const lawyer = (c && c.ourLawyer) || st.lawyer;
    parties.push({ role: t.rep || '代理人', name: lawyer ? lawyerName(lawyer) : '', info: st.firm ? `${st.firm}\n` : '' });
    if (theirs) parties.push({ role: theirs, name: (c && c.opponent) || '', info: '住：' });
    let court = (c && c.court) || '';
    if (t.court === 'prosecutor' && court) court = court.replace('法院', '檢察署');
    if (t.to) court = t.to;
    const intro = c ? t.intro.replace('請求○○事件', `${c.title.startsWith('請求') ? c.title : '請求' + c.title}事件`).replace(/○○(事件|案件)/, `${c.title}$1`) : t.intro;
    const divParts = ((c && c.division) || '').split(/\s+/).filter(Boolean);
    const courtDiv = t.to ? '' : t.div || divParts.find((x) => /庭$/.test(x)) || (t.court === 'prosecutor' ? '' : (c && c.kind === '刑事' ? '刑事庭' : c && c.kind === '行政' ? '' : c && /勞動/.test(c.kind) ? '勞動法庭' : '民事庭'));
    const division = divParts.find((x) => !/庭$/.test(x)) || '';
    const b = {
      tpl: tplKey, title: t.n, caseId: caseId || '', court, courtDiv,
      caseNoText: c ? caseNo(c) : '', division, amount: c && c.amount ? c.amount : '',
      parties, intro, body: t.body, evidences: {}, evPrefix: ours.includes('被') || ours === '相對人' ? '被證' : (ours.includes('上訴') ? '上證' : ours === '告訴人' ? '告證' : st.evPrefix),
      date: today(), signer: '', status: 'draft',
    };
    return DB.put('brief', b);
  }

  /* text → paragraphs with legal numbering levels */
  const LV = [
    { re: /^[一二三四五六七八九十]+、/, pl: 2, ti: -2 },
    { re: /^[（(][一二三四五六七八九十]+[）)]/, pl: 5, ti: -3 },
    { re: /^\d+[.．、]/, pl: 7, ti: -2 },
    { re: /^[（(]\d+[）)]/, pl: 9.5, ti: -2.5 },
  ];
  function renderBody(text) {
    let cur = -1;
    return String(text || '').split('\n').map((line) => {
      const raw = line.replace(/\s+$/, '');
      if (!raw.trim()) return '<p class="blank"></p>';
      if (/^#\s*/.test(raw)) { cur = -1; return `<p class="h">${esc(raw.replace(/^#\s*/, ''))}</p>`; }
      const s = raw.replace(/^[ \u3000]+/, '');
      const i = LV.findIndex((l) => l.re.test(s));
      if (i >= 0) { cur = i; return `<p style="padding-left:${LV[i].pl}em;text-indent:${LV[i].ti}em">${esc(s)}</p>`; }
      if (cur >= 0) return `<p style="padding-left:${LV[cur].pl}em">${esc(s)}</p>`;
      return `<p style="text-indent:2em">${esc(s)}</p>`;
    }).join('');
  }
  const EV_RE = /(原證|被證|上證|告證|聲證|抗證|附件|證物)\s*(\d+)/g;
  function evLabels(b) {
    const seen = new Map();
    for (const m of String(b.body || '').matchAll(EV_RE)) { const k = m[1] + m[2]; if (!seen.has(k)) seen.set(k, [m[1], +m[2]]); }
    return [...seen.entries()].sort((a, b2) => a[1][0].localeCompare(b2[1][0]) || a[1][1] - b2[1][1]).map((x) => x[0]);
  }
  function briefHTML(b) {
    const evs = evLabels(b);
    const dateParts = b.date ? b.date.split('-').map(Number) : null;
    const signRows = b.parties.filter((p) => p.name).map((p) => `<p class="sign">${esc(p.role)}　${esc(p.name)}</p>`).join('');
    return `<div class="paper">
      <h1>${esc(b.title)}</h1>
      <table class="hd"><tr><td>案　　號：${esc(b.caseNoText || '　　年度　　字第　　號')}</td><td style="text-align:right">承辦股別：${esc(b.division || '')}</td></tr>
      ${b.amount ? `<tr><td colspan="2">訴訟標的金額或價額：新臺幣${money(b.amount)}元</td></tr>` : ''}</table>
      <table>${b.parties.map((p) => `<tr><td class="role">${esc(p.role)}</td><td class="name">${esc(p.name)}</td><td class="info">${esc(p.info)}</td></tr>`).join('')}</table>
      ${b.intro ? `<p>${esc(b.intro)}</p>` : ''}
      ${renderBody(b.body)}
      <div class="foot">
        <p style="text-indent:2em">謹狀</p>
        <p>${esc(b.court || '')}${b.courtDiv ? '　' + esc(b.courtDiv) : ''}　公鑒</p>
        ${evs.length ? `<p style="margin-top:8pt">證物名稱及件數：</p><div class="evs">${evs.map((k) => `<p>${esc(k)}：${esc((b.evidences || {})[k] || '')}</p>`).join('')}</div>` : ''}
        <div class="date"><span>中</span><span>華</span><span>民</span><span>國</span><span>${dateParts ? dateParts[0] - 1911 : ''}</span><span>年</span><span>${dateParts ? dateParts[1] : ''}</span><span>月</span><span>${dateParts ? dateParts[2] : ''}</span><span>日</span></div>
        ${b.signer ? `<p class="sign" style="white-space:pre-wrap">${esc(b.signer)}</p>` : `<p style="text-align:right;padding-right:2em">具狀人</p>${signRows}`}
      </div></div>`;
  }

  function pageBriefs(q) {
    setTitle('書狀', `<button class="btn primary" data-act="newBrief">＋ 撰寫書狀</button>`);
    const st = q.get('s') || 'all';
    const list = DB.all('brief').filter((b) => st === 'all' || b.status === st).sort((a, b) => b.updatedAt - a.updatedAt);
    const seg = [['all', '全部'], ['draft', '草稿'], ['final', '定稿'], ['filed', '已遞狀']].map(([k, n]) => `<button class="${k === st ? 'on' : ''}" data-act="go" data-h="#/briefs?s=${k}">${n}</button>`).join('');
    return `<div class="toolbar"><div class="seg">${seg}</div></div>
      <div class="card"><div class="list">${list.map(briefItem).join('') || '<div class="empty">尚無書狀。可從範本開始：民事起訴狀、答辯狀、準備書狀、上訴狀、刑事告訴狀、辯護意旨狀、行政訴訟起訴狀、訴願書…</div>'}</div></div>`;
  }

  let edState = null;
  function pageBrief(id) {
    const b = DB.get('brief', id);
    if (!b) return notFound();
    setTitle(b.title, `<button class="btn" data-act="togglePv">預覽</button>
      <button class="btn" data-act="briefDoc">下載 Word</button>
      <button class="btn primary" data-act="briefPrint">列印／PDF</button>
      <button class="btn danger" data-act="delBrief">刪除</button>`);
    const tab = (edState && edState.id === id && edState.tab) || 'text';
    edState = { id, tab };
    const pv = Store.get('s:pv', true);
    const evs = evLabels(b);
    return `<div class="ed-tabs seg"><button data-act="edTab" data-t="meta" class="${tab === 'meta' ? 'on' : ''}">書狀資料</button><button data-act="edTab" data-t="text" class="${tab === 'text' ? 'on' : ''}">內文</button><button data-act="edTab" data-t="pv" class="${tab === 'pv' ? 'on' : ''}">預覽</button></div>
    <div class="ed ${pv ? '' : 'nopv'}" data-tab="${tab}" id="ed">
      <div class="ed-meta" id="edMeta">${datalists()}
        <div class="sect"><b>書狀</b>
          ${F.text('title', '書狀名稱', b.title)}
          ${F.sel('caseId', '案件', caseOpts('（不連結案件）'), b.caseId)}
          ${F.sel('status', '狀態', Object.entries(BR_STATUS).map(([k, v]) => [k, v[0]]), b.status)}
          ${F.text('filedDate', '遞狀日', b.filedDate, { type: 'date' })}
          ${F.text('date', '具狀日期', b.date, { type: 'date' })}</div>
        <div class="sect"><b>案號・法院</b>
          ${F.text('court', '法院／機關', b.court, { list: 'dl-courts' })}
          ${F.text('courtDiv', '庭別', b.courtDiv, { ph: '民事庭' })}
          ${F.text('caseNoText', '案號', b.caseNoText, { ph: '115年度訴字第123號' })}
          ${F.text('division', '承辦股別', b.division)}
          ${F.text('amount', '訴訟標的金額', b.amount, { inputmode: 'numeric' })}</div>
        <div class="sect"><b>當事人</b><div id="parties">${b.parties.map((p, i) => `<div class="party-row" data-i="${i}"><input type="text" list="dl-roles" data-p="role" value="${esc(p.role)}"><input type="text" data-p="name" value="${esc(p.name)}" placeholder="姓名"><button class="x" data-act="delParty" data-i="${i}">×</button><textarea data-p="info" rows="2" placeholder="住址、身分證字號、送達代收人…">${esc(p.info)}</textarea></div>`).join('<hr style="border:0;border-top:1px dashed var(--line);margin:4px 0">')}</div>
          <button class="btn sm" data-act="addParty">＋ 當事人</button></div>
        <div class="sect"><b>證物（內文自動偵測）</b><div id="evList">${evs.map((k) => `<div class="ev-row"><span>${esc(k)}</span><input type="text" data-ev="${esc(k)}" value="${esc((b.evidences || {})[k] || '')}" placeholder="證物名稱，例：借據影本"></div>`).join('') || '<span class="small muted">在內文輸入「原證1」「被證2」等，即會列在這裡。</span>'}</div></div>
        <div class="sect"><b>具狀人／撰狀人（留空則依當事人欄自動產生）</b><textarea id="signer" rows="3" placeholder="具狀人：原告　王小明\n撰狀人：訴訟代理人　陳大文律師">${esc(b.signer || '')}</textarea></div>
      </div>
      <div class="ed-text">
        <div class="ed-tools">
          <button data-ins="h">標題</button><button data-ins="1">一、</button><button data-ins="2">（一）</button><button data-ins="3">1.</button><button data-ins="4">(1)</button>
          <select id="evPrefix">${['原證', '被證', '上證', '告證', '聲證', '抗證', '附件'].map((p) => `<option ${p === b.evPrefix ? 'selected' : ''}>${p}</option>`).join('')}</select><button data-ins="ev">插入證號</button>
          <button data-ins="date">日期</button><button data-ins="nt">新臺幣</button><button data-ins="ref">鈞院</button>
          <span class="sp"></span><span class="small muted" id="wc"></span>
        </div>
        <input type="text" id="intro" value="${esc(b.intro || '')}" placeholder="開頭語，例：為請求損害賠償事件，依法提起訴訟事：" style="border-radius:0;border-bottom:0">
        <textarea id="body" spellcheck="false" placeholder="以「# 」開頭的行為置中標題（如：# 訴之聲明）；以 一、（一）1.(1) 開頭會自動縮排。">${esc(b.body)}</textarea>
      </div>
      <div class="ed-pv" id="pv">${briefHTML(b)}</div>
    </div>`;
  }
  function bindBriefEditor() {
    const ed = $('#ed'); if (!ed) return;
    const id = edState.id;
    const body = $('#body');
    const doSave = () => {
      const b = DB.get('brief', id); if (!b || !ed.isConnected) return;
      $$('.ed-meta .f input, .ed-meta .f select', ed).forEach((el) => { if (el.name) b[el.name] = el.value; });
      b.parties = $$('.party-row', ed).map((r) => ({ role: $('[data-p=role]', r).value, name: $('[data-p=name]', r).value, info: $('[data-p=info]', r).value }));
      b.evidences = Object.assign({}, b.evidences || {});
      $$('[data-ev]', ed).forEach((el) => { b.evidences[el.dataset.ev] = el.value; });
      b.intro = $('#intro', ed).value; b.body = body.value; b.signer = $('#signer', ed).value; b.evPrefix = $('#evPrefix', ed).value;
      DB.put('brief', b);
      $('#pageTitle').textContent = b.title;
      $('#pv').innerHTML = briefHTML(b); fitPv();
      const have = $$('#evList [data-ev]').map((x) => x.dataset.ev).join('|');
      const labs = evLabels(b);
      if (labs.join('|') !== have) $('#evList').innerHTML = labs.map((k) => `<div class="ev-row"><span>${esc(k)}</span><input type="text" data-ev="${esc(k)}" value="${esc(b.evidences[k] || '')}" placeholder="證物名稱"></div>`).join('') || '<span class="small muted">在內文輸入「原證1」「被證2」等，即會列在這裡。</span>';
      wc();
    };
    const save = debounce(doSave, 350);
    fitPv();
    const wc = () => { $('#wc').textContent = `${body.value.replace(/\s/g, '').length} 字`; };
    wc();
    ed.addEventListener('input', save);
    ed.addEventListener('change', save);
    $('.ed-tools').addEventListener('click', (e) => {
      const k = e.target.dataset.ins; if (!k) return;
      e.preventDefault();
      insertAtCursor(body, insText(k, body));
      save();
    });
    body.addEventListener('keydown', (e) => {
      // Enter after a numbered line → continue numbering at same level
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        const pos = body.selectionStart; const v = body.value;
        const ls = v.lastIndexOf('\n', pos - 1) + 1; const line = v.slice(ls, pos);
        const i = LV.findIndex((l) => l.re.test(line));
        if (i >= 0) {
          const m = line.match(LV[i].re)[0];
          e.preventDefault();
          if (line.trim() === m) { body.setRangeText('', ls, pos, 'end'); insertAtCursor(body, ''); save(); return; } // empty item → end list
          insertAtCursor(body, '\n' + nextLabel(i, v.slice(0, pos) + '\n'));
          save();
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save(); toast('已儲存'); }
    });
    window.__flushBrief = doSave;
  }
  function fitPv() {
    const pv = $('#pv');
    if (!pv || !pv.clientWidth) return;
    $$('.paper, .cert, .cardp', pv).forEach((el) => {
      let z = Math.min(1, (pv.clientWidth - 32) / (+el.dataset.w || 794));
      if (el.dataset.h) z = Math.min(z, Math.max(0.3, (window.innerHeight - pv.getBoundingClientRect().top - 40) / +el.dataset.h));
      el.style.zoom = z.toFixed(3);
    });
  }
  window.addEventListener('resize', debounce(fitPv, 150));
  function insertAtCursor(ta, text) {
    ta.focus();
    const s = ta.selectionStart, e = ta.selectionEnd;
    ta.setRangeText(text, s, e, 'end');
  }
  function nextLabel(level, before) {
    const lines = before.split('\n');
    lines.pop();
    for (let j = lines.length - 1; j >= 0; j--) {
      const s = lines[j].replace(/^[ \u3000]+/, '');
      if (/^#/.test(s)) break;
      const i = LV.findIndex((l) => l.re.test(s));
      if (i >= 0 && i < level) break;
      if (i === level) {
        const m = s.match(LV[i].re)[0];
        const n = (level === 0 || level === 1) ? fromCN(m.replace(/[、（）()]/g, '')) : parseInt(m.replace(/\D/g, ''), 10);
        return label(level, n + 1);
      }
    }
    return label(level, 1);
  }
  const label = (lv, n) => [`${toCN(n)}、`, `（${toCN(n)}）`, `${n}.`, `(${n})`][lv];
  function insText(k, ta) {
    const pos = ta.selectionStart; const v = ta.value;
    const atLineStart = pos === 0 || v[pos - 1] === '\n';
    const nl = atLineStart ? '' : '\n';
    if (k === 'h') return nl + '# ';
    if (/^[1-4]$/.test(k)) return nl + nextLabel(+k - 1, v.slice(0, pos) + nl);
    if (k === 'ev') {
      const p = $('#evPrefix').value; let max = 0;
      for (const m of v.matchAll(EV_RE)) if (m[1] === p) max = Math.max(max, +m[2]);
      return `（${p}${max + 1}）`;
    }
    if (k === 'date') return roc(today()).replace(/^/, '民國');
    if (k === 'nt') return '新臺幣（下同）元';
    if (k === 'ref') return '　鈞院';
    return '';
  }
  function printNode(html) {
    $('#printRoot').innerHTML = html;
    setTimeout(() => { window.print(); }, 50);
  }
  function briefDoc(b) {
    const css = `body{font-family:"標楷體","DFKai-SB","BiauKai",serif;font-size:14pt;line-height:1.85}h1{text-align:center;font-size:22pt;letter-spacing:.3em}table{width:100%;border-collapse:collapse}td{border:1px solid #000;padding:2pt 6pt;vertical-align:top}table.hd td{border:0}p{margin:0}p.h{text-align:center;font-weight:bold}.sign{text-align:right}.date{text-align:justify;text-align-last:justify}`;
    let inner = briefHTML(b).replace(/<div class="date">([\s\S]*?)<\/div>/, (m, x) => `<p class="date" style="text-align:center;letter-spacing:.6em">${x.replace(/<\/?span>/g, ' ')}</p>`);
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>@page{size:21cm 29.7cm;margin:2.2cm 2cm 2.2cm 2.5cm}${css}</style></head><body>${inner}</body></html>`;
    download(`${b.title}${b.caseNoText ? '-' + b.caseNoText : ''}.doc`, html, 'application/msword');
  }

  /* ================================================================== *
   * 存證信函 (postal certified letters) — 每頁 10 行 × 20 格，每格一字
   * ================================================================== */
  const LT_ROWS = 10, LT_COLS = 20;
  const LT_TPL = {
    loan: { n: '催告清償借款', body: '一、緣台端於民國○年○月○日向本人借款新臺幣○元，約定於民國○年○月○日清償，詎屆期迄未清償，經本人多次催討，均置之不理。\n二、爰以本函催告台端於函到○日內清償上開借款，逾期未清償，本人將依法訴追，以維權益。' },
    rent: { n: '催告租金並終止租約', body: '一、緣台端向本人承租坐落○○市○○區○○路○號○樓之房屋，約定每月租金新臺幣○元，詎台端自民國○年○月起即未給付租金，迄今積欠○個月，計新臺幣○元，遲付租金總額已達二個月之租額。\n二、爰依民法第440條規定，以本函催告台端於函到○日內給付積欠租金，如逾期未付，即以本函為終止租賃契約之意思表示，不另通知，台端應即遷讓返還房屋。' },
    rescind: { n: '催告履行並解除契約', body: '一、緣台端與本人於民國○年○月○日簽訂○○契約，約定台端應於民國○年○月○日前○○，詎台端屆期迄未履行。\n二、爰依民法第254條規定，催告台端於函到○日內履行，逾期未履行，即以本函為解除契約之意思表示，不另通知，並保留損害賠償請求權。' },
    revoke: { n: '撤銷意思表示（受詐欺）', body: '一、本人於民國○年○月○日與台端簽訂○○契約，係因台端○○之詐欺行為而陷於錯誤所為之意思表示。\n二、爰依民法第92條第1項規定，以本函撤銷上開意思表示，並請台端於函到○日內返還本人已給付之新臺幣○元，以免訟累。' },
    wage: { n: '勞工催告給付工資', body: '一、本人自民國○年○月○日起受僱於貴公司，擔任○○職務，每月工資新臺幣○元。\n二、貴公司迄未給付本人民國○年○月份工資新臺幣○元，已違反勞動基準法第22條第2項之規定。\n三、爰以本函催告貴公司於函到○日內給付上開工資，逾期未付，本人將依勞動基準法第14條第1項第5款規定終止勞動契約，並依法請求資遣費，以維權益。' },
    terminate: { n: '勞工終止勞動契約', body: '一、本人自民國○年○月○日起受僱於貴公司，擔任○○職務。\n二、貴公司有○○之情事，該當勞動基準法第14條第1項第○款之事由。\n三、爰以本函向貴公司為終止勞動契約之意思表示，並請貴公司於函到○日內給付資遣費新臺幣○元，及發給服務證明書與非自願離職證明書。' },
    lawyer: { n: '律師函', lawyer: true, body: '一、本律師受○○○（下稱委任人）委任，代為函達如下。\n二、緣○○\n三、爰函請台端於函到○日內○○，否則委任人將依法追訴，以維權益，勿謂言之不預也。' },
    blank: { n: '空白存證信函', body: '' },
  };
  const FW = (s) => s.replace(/[\x21-\x7e]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).replace(/ /g, '　');
  /* text → rows of ≤20 cells. 條列（一、（一）…）續行依標號寬度縮排 */
  function gridRows(text, hang = true) {
    const rows = [];
    String(text || '').replace(/\r/g, '').replace(/\s+$/, '').split('\n').forEach((para) => {
      const ch = [...FW(para.replace(/\s+$/, ''))];
      if (!ch.length) { rows.push([]); return; }
      let ind = 0;
      if (hang) { const m = LV.map((l) => para.match(l.re)).find(Boolean); if (m) ind = [...FW(m[0])].length; if (ind > 6) ind = 0; }
      rows.push(ch.slice(0, LT_COLS));
      for (let i = LT_COLS; i < ch.length; i += LT_COLS - ind) rows.push([...Array(ind).fill('　'), ...ch.slice(i, i + LT_COLS - ind)]);
    });
    return rows;
  }
  const ltPages = (L) => (L.fmt === 'firm' ? 1 : Math.max(1, Math.ceil(gridRows(L.body, L.hang !== false).length / LT_ROWS)));
  function ltPeople(list) {
    list = (list || []).filter((p) => p.name || p.addr);
    if (!list.length) return { names: '', addrs: '' };
    if (list.length === 1) return { names: list[0].name, addrs: list[0].addr };
    return { names: list.map((p) => p.name).join('、'), addrs: list.map((p) => `${p.name}：${p.addr}`).join('\n') };
  }
  function letterHTML(L) {
    if (L.fmt === 'firm') return firmLetterHTML(L);
    const rows = gridRows(L.body, L.hang !== false);
    const pages = ltPages(L);
    const S1 = ltPeople(L.senders), R = ltPeople(L.receivers), C = ltPeople(L.cc);
    const hd = (no, lab, P) => `<tr><td class="lab" rowspan="2">${no}、${lab}</td><td class="k">姓名：</td><td class="v">${esc(P.names)}</td></tr><tr><td class="k">詳細地址：</td><td class="v pre">${esc(P.addrs)}</td></tr>`;
    let out = '';
    for (let p = 0; p < pages; p++) {
      let grid = `<tr><th class="corner">行<br>格</th>${Array.from({ length: LT_COLS }, (_, i) => `<th>${i + 1}</th>`).join('')}</tr>`;
      for (let r = 0; r < LT_ROWS; r++) {
        const row = rows[p * LT_ROWS + r] || [];
        grid += `<tr><th>${r + 1}</th>${Array.from({ length: LT_COLS }, (_, i) => `<td>${esc(row[i] || '')}</td>`).join('')}</tr>`;
      }
      out += `<div class="paper letter">
        <div class="lt-top"><span>${esc(L.postOffice || '　　　　')}郵局</span><b>存 證 信 函 用 紙</b><span>存證信函第　${esc(L.postNo || '　　　　')}　號</span></div>
        <table class="lt-hd">${hd('一', '寄件人', S1)}${hd('二', '收件人', R)}${hd('三', '副本<br>收件人', C)}</table>
        <div class="lt-note">（本欄姓名、地址不敷填寫時，請另紙聯記）</div>
        <table class="lt-grid">${grid}</table>
        <div class="lt-foot">本存證信函共　${pages}　頁，正本　　份，存證費　　　元，副本　　份，存證費　　　元，附件　${esc(L.attach || '　')}　張，存證費　　　元，加具副本　　份，存證費　　　元，合計　　　　元。</div>
        <table class="lt-stamp"><tr><td>經　　　　　　郵局<br>　　年　　月　　日證明正本內容完全相同</td><td class="box">郵　戳</td><td class="box">經辦員</td><td class="box">主　管</td></tr></table>
        <div class="lt-memo">備註：一、存證信函需送交郵局辦理證明手續後始有效，自交寄之日起由郵局保存之副本，於三年期滿後銷燬之。二、在一頁內如有塗改增刪，應於備註欄內註明，並蓋用寄件人印章，但塗改增刪每頁至多不得逾二十字。三、每件一式三份，用不脫色筆或打字機複寫，或書寫後複印、影印，每格限書一字，色澤明顯、字跡端正。</div>
        <div class="lt-pg">第 ${p + 1} 頁／共 ${pages} 頁</div>
      </div>`;
    }
    return out;
  }
  const LT_STATUS = { draft: ['草稿', 'b-warn'], sent: ['已寄出', 'b-ok'], replied: ['已回覆', 'b-hearing'] };
  function letterItem(L) {
    const c = L.caseId && DB.get('case', L.caseId);
    const [sn, sc] = LT_STATUS[L.status] || LT_STATUS.draft;
    return `<div class="item clickable" data-act="go" data-h="#/letter/${L.id}"><div class="main-col">
      <div class="t">${esc(L.title)} <span class="badge ${sc}">${sn}</span></div>
      <div class="s">${[ltPeople(L.receivers).names && '致 ' + ltPeople(L.receivers).names, c && c.title, L.sentDate ? '寄出 ' + dlabel(L.sentDate) : '更新 ' + new Date(L.updatedAt).toLocaleDateString('zh-TW'), L.fmt === 'firm' ? '律師函（信箋）' : '存證信函 ' + ltPages(L) + ' 頁'].filter(Boolean).map(esc).join('　·　')}</div></div></div>`;
  }
  function newLetterDialog(caseId) {
    formDialog({
      title: '撰寫存證信函／律師函', saveText: '建立', wide: true,
      body: `${F.sel('caseId', '案件', caseOpts('（不連結案件）'), caseId || '', { full: true })}
        <div class="small muted" style="grid-column:1/-1;margin:6px 0 0">律師函（事務所信箋格式：主旨、說明，可寄掛號或 Email）</div>
        <div class="tpl-grid">${Object.entries(LF_TPL).map(([k, t]) => `<label><input type="radio" name="tpl" value="${k}">${t.n.replace('律師函：', '')}</label>`).join('')}</div>
        <div class="small muted" style="grid-column:1/-1;margin:6px 0 0">存證信函（郵局 10 行 × 20 格格式）</div>
        <div class="tpl-grid">${Object.entries(LT_TPL).map(([k, t], i) => `<label><input type="radio" name="tpl" value="${k}" ${i === 0 ? 'checked' : ''}>${t.n}</label>`).join('')}</div>
        <p class="small muted" style="grid-column:1/-1;margin:0">選擇案件會自動帶入：委任人為寄件人、對造為收件人；律師函以事務所律師為發函人。兩種格式可隨時在「寄件資料 → 格式」切換。</p>`,
      onSave(d) { location.hash = '#/letter/' + makeLetter(d.tpl, d.caseId).id; },
    });
  }
  function makeLetter(k, caseId) {
    const c0 = caseId && DB.get('case', caseId); const st0 = S.get();
    if (LF_TPL[k]) {
      const t = LF_TPL[k]; const fill = (x) => x.replace(/\{委任人\}/g, (c0 && c0.client) || '○○○').replace(/\{N\}/g, '7');
      return DB.put('letter', { tpl: k, fmt: 'firm', title: t.n, caseId: caseId || '', status: 'draft',
        senders: [{ name: `${st0.firm ? st0.firm + '　' : ''}${lawyerName((c0 && c0.ourLawyer) || st0.lawyer || '○○○')}`, addr: st0.firmAddr || '' }],
        receivers: [{ name: (c0 && c0.opponent) || '', addr: '' }], cc: c0 && c0.client ? [{ name: c0.client, addr: '' }] : [], subject: fill(t.subject), body: fill(t.body), hang: true, replyDays: 7, letterDate: today() });
    }
    const t = LT_TPL[k] || LT_TPL.blank; const c = caseId && DB.get('case', caseId); const st = S.get();
    const senders = t.lawyer
      ? [{ name: `${st.firm ? st.firm + '　' : ''}${lawyerName((c && c.ourLawyer) || st.lawyer || '○○○')}`, addr: st.firmAddr || '' }]
      : [{ name: (c && c.client) || '', addr: '' }];
    let body = t.body;
    if (t.lawyer && c && c.client) body = body.replace('○○○（下稱委任人）', `${c.client}（下稱委任人）`);
    return DB.put('letter', { tpl: k, title: t.n, caseId: caseId || '', status: 'draft', senders, receivers: [{ name: (c && c.opponent) || '', addr: '' }], cc: [], body, hang: true, replyDays: 7 });
  }
  function pageLetters(q) {
    setTitle('存證信函・律師函', `<button class="btn primary" data-act="newLetter">＋ 撰寫信函</button>`);
    const st = q.get('s') || 'all';
    const list = DB.all('letter').filter((L) => st === 'all' || L.status === st).sort((a, b) => b.updatedAt - a.updatedAt);
    const seg = [['all', '全部'], ...Object.entries(LT_STATUS).map(([k, v]) => [k, v[0]])].map(([k, n]) => `<button class="${k === st ? 'on' : ''}" data-act="go" data-h="#/letters?s=${k}">${n}</button>`).join('');
    return `<div class="toolbar"><div class="seg">${seg}</div></div>
      <div class="card"><div class="list">${list.map(letterItem).join('') || '<div class="empty">尚無存證信函。範本：催告清償借款、催告租金並終止租約、催告履行並解除契約、撤銷意思表示、勞工催告給付工資、勞工終止勞動契約、律師函。<br>依郵局「存證信函用紙」格式（每頁 10 行 × 20 格）自動排版，直接列印一式三份送郵局。</div>'}</div></div>`;
  }
  const personRows = (key, list) => `<div data-plist="${key}">${(list.length ? list : [{ name: '', addr: '' }]).map((p, i) => `<div class="party-row" data-i="${i}"><input type="text" data-p="name" value="${esc(p.name)}" placeholder="姓名／名稱" style="grid-column:1/3"><button class="x" data-act="ltDelP" data-k="${key}" data-i="${i}">×</button><textarea data-p="addr" rows="2" placeholder="詳細地址">${esc(p.addr)}</textarea></div>`).join('')}</div><button class="btn sm" data-act="ltAddP" data-k="${key}">＋ 新增</button>`;
  let ltState = null;
  function pageLetter(id) {
    const L = DB.get('letter', id);
    if (!L) return notFound();
    setTitle(L.title, `<button class="btn" data-act="togglePv">預覽</button>
      <button class="btn" data-act="letterDoc">下載 Word</button>
      <button class="btn primary" data-act="letterPrint">列印／PDF</button>
      <button class="btn danger" data-act="delLetter">刪除</button>`);
    const tab = (ltState && ltState.id === id && ltState.tab) || 'text';
    ltState = { id, tab }; edState = ltState;
    const pv = Store.get('s:pv', true);
    return `<div class="ed-tabs seg"><button data-act="edTab" data-t="meta" class="${tab === 'meta' ? 'on' : ''}">寄件資料</button><button data-act="edTab" data-t="text" class="${tab === 'text' ? 'on' : ''}">內文</button><button data-act="edTab" data-t="pv" class="${tab === 'pv' ? 'on' : ''}">預覽</button></div>
    <div class="ed ${pv ? '' : 'nopv'}" data-tab="${tab}" id="ed">
      <div class="ed-meta">
        <div class="sect"><b>信函</b>
          ${F.sel('fmt', '格式', [['post', '存證信函（郵局格式）'], ['firm', '律師函（事務所信箋）']], L.fmt || 'post')}
          ${F.text('title', '名稱（內部用）', L.title)}
          ${F.sel('caseId', '案件', caseOpts('（不連結案件）'), L.caseId)}
          ${F.sel('status', '狀態', Object.entries(LT_STATUS).map(([k, v]) => [k, v[0]]), L.status)}
          ${F.text('sentDate', L.fmt === 'firm' ? '寄出日（掛號／Email）' : '交寄日', L.sentDate, { type: 'date' })}
          ${L.fmt === 'firm' ? '' : `${F.text('postOffice', '郵局', L.postOffice, { ph: '臺北○○' })}${F.text('postNo', '存證號碼', L.postNo)}`}
          ${F.text('attach', '附件張數', L.attach, { inputmode: 'numeric' })}
          ${L.fmt === 'firm' ? `${F.text('letterDate', '發文日期', L.letterDate || today(), { type: 'date' })}${F.text('refNo', '發文字號', L.refNo, { ph: '例：115律字第0012號' })}${F.area('subject', '主旨', L.subject, { rows: 3 })}` : ''}
          ${F.text('replyDays', '催告期間（函到 N 日內）', L.replyDays, { type: 'number' })}
          <button class="btn sm" data-act="ltDeadline">加入回覆期限到行事曆</button></div>
        <div class="sect"><b>一、寄件人</b>${personRows('senders', L.senders || [])}</div>
        <div class="sect"><b>二、收件人</b>${personRows('receivers', L.receivers || [])}</div>
        <div class="sect"><b>三、副本收件人</b>${personRows('cc', L.cc || [])}</div>
      </div>
      <div class="ed-text">
        <div class="ed-tools">
          <button data-lins="1">一、</button><button data-lins="2">（一）</button>
          ${['台端', '貴公司', '函到○日內', '新臺幣○元', '民國○年○月○日', '以維權益。'].map((x) => `<button data-lins="t" data-v="${x}">${x}</button>`).join('')}
          <label class="small" style="display:flex;gap:4px;align-items:center"><input type="checkbox" id="ltHang" ${L.hang !== false ? 'checked' : ''}>條列續行縮排</label>
          <span class="sp"></span><span class="small muted" id="ltInfo"></span>
        </div>
        <textarea id="body" spellcheck="false" style="border-top-left-radius:0" placeholder="直接輸入內文；每格一字（英數字自動轉為全形），換行即換到下一行。">${esc(L.body)}</textarea>
        <div class="small muted" style="padding:6px 2px" id="ltPos"></div>
      </div>
      <div class="ed-pv" id="pv">${letterHTML(L)}</div>
    </div>`;
  }
  function bindLetterEditor() {
    const ed = $('#ed'); if (!ed) return;
    const id = ltState.id; const body = $('#body', ed);
    const info = () => {
      const L = DB.get('letter', id); if (!L) return;
      if (L.fmt === 'firm') { $('#ltInfo', ed).textContent = `${[...body.value.replace(/\s/g, '')].length} 字`; $('#ltPos', ed).textContent = ''; return; }
      const n = [...FW(body.value.replace(/\s/g, ''))].length;
      $('#ltInfo', ed).textContent = `${n} 字・${ltPages(L)} 頁`;
      const rows = gridRows(body.value.slice(0, body.selectionStart), $('#ltHang', ed).checked);
      const r = Math.max(0, rows.length - 1); const col = rows.length ? rows[r].length : 0;
      $('#ltPos', ed).textContent = `游標位置：第 ${Math.floor(r / LT_ROWS) + 1} 頁 第 ${r % LT_ROWS + 1} 行 第 ${Math.min(col + 1, LT_COLS)} 格`;
    };
    const doSave = () => {
      const L = DB.get('letter', id); if (!L || !ed.isConnected) return;
      const fmt0 = L.fmt || 'post';
      $$('.ed-meta .f input, .ed-meta .f select, .ed-meta .f textarea', ed).forEach((el) => { if (el.name) L[el.name] = el.value; });
      L.replyDays = L.replyDays === '' ? '' : +L.replyDays;
      if ((L.fmt || 'post') !== fmt0) { if (L.fmt === 'firm' && !L.letterDate) L.letterDate = today(); DB.put('letter', L); window.__flushBrief = null; render(); return; }
      ['senders', 'receivers', 'cc'].forEach((k) => { L[k] = $$(`[data-plist="${k}"] .party-row`, ed).map((r) => ({ name: $('[data-p=name]', r).value, addr: $('[data-p=addr]', r).value })).filter((p) => p.name || p.addr); });
      L.body = body.value; L.hang = $('#ltHang', ed).checked;
      DB.put('letter', L);
      $('#pageTitle').textContent = L.title;
      $('#pv').innerHTML = letterHTML(L); fitPv(); info();
    };
    const save = debounce(doSave, 350);
    ed.addEventListener('input', save);
    ed.addEventListener('change', save);
    ['keyup', 'click', 'select'].forEach((ev) => body.addEventListener(ev, info));
    $('.ed-tools', ed).addEventListener('click', (e) => {
      const b = e.target.closest('[data-lins]'); if (!b) return;
      e.preventDefault();
      const k = b.dataset.lins; const pos = body.selectionStart; const v = body.value;
      const nl = pos === 0 || v[pos - 1] === '\n' ? '' : '\n';
      insertAtCursor(body, k === 't' ? b.dataset.v : nl + nextLabel(+k - 1, v.slice(0, pos) + nl));
      save();
    });
    body.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        const pos = body.selectionStart; const v = body.value;
        const line = v.slice(v.lastIndexOf('\n', pos - 1) + 1, pos);
        const i = LV.findIndex((l) => l.re.test(line));
        if (i >= 0 && i < 2 && line.trim() !== line.match(LV[i].re)[0]) { e.preventDefault(); insertAtCursor(body, '\n' + nextLabel(i, v.slice(0, pos) + '\n')); save(); }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); doSave(); toast('已儲存'); }
    });
    window.__flushBrief = doSave;
    fitPv(); info();
  }
  function letterDoc(L) {
    if (L.fmt === 'firm') {
      const css2 = `body{font-family:"標楷體","DFKai-SB","BiauKai",serif;font-size:13pt;line-height:1.8}h1{text-align:center;font-size:20pt;letter-spacing:.4em}p{margin:0}.lf-firm{text-align:center;font-size:18pt;font-weight:bold}.lf-contact{text-align:center;font-size:10pt;border-bottom:2px solid #000;padding-bottom:4pt}table{border-collapse:collapse}td{padding:1pt 4pt;vertical-align:top}td.k{width:5em}.lf-sign{text-align:right;margin-top:24pt}`;
      return download(`律師函-${L.title}.doc`, `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>@page{size:21cm 29.7cm;margin:2cm 2cm 2cm 2.5cm}${css2}</style></head><body>${firmLetterHTML(L)}</body></html>`, 'application/msword');
    }
    const css = `body{font-family:"標楷體","DFKai-SB","BiauKai",serif;font-size:12pt}table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:1pt 3pt;vertical-align:middle}.lt-grid td{width:4.6%;height:20pt;text-align:center;font-size:15pt}.lt-grid th{font-size:8pt;font-weight:normal}.lt-top{text-align:center;font-size:16pt}.lt-memo,.lt-note,.lt-pg{font-size:8pt}.lt-foot{font-size:10pt;margin:4pt 0}.pre{white-space:pre-wrap}`;
    const inner = letterHTML(L).replace(/<\/div>\s*<div class="paper letter">/g, '</div><br clear="all" style="page-break-before:always"><div class="paper letter">');
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>@page{size:21cm 29.7cm;margin:1.5cm 1.5cm 1.5cm 2cm}${css}</style></head><body>${inner}</body></html>`;
    download(`存證信函-${L.title}.doc`, html, 'application/msword');
  }

  /* ================================================================== *
   * 契約範本
   * ================================================================== */
  const CT_TPL = {
    engage: { g: '律師業務', n: '委任契約書（訴訟／非訟委任）', roles: ['甲方（委任人）', '乙方（受任律師）'], lawyerSide: 1,
      intro: '甲方委任乙方處理後開法律事務，雙方同意訂立本契約，條款如下：',
      body: '第一條　委任事項\n甲方委任乙方處理{案由}事件（下稱本件），委任範圍為○○法院第○審（含○○程序），不含上訴審、強制執行及其他程序。\n第二條　報酬\n一、本件律師報酬為新臺幣（下同）○元（未稅），甲方應於簽訂本契約時給付。\n二、前項報酬不因本件之勝敗、和解、撤回或調解成立而增減。\n第三條　費用\n裁判費、鑑定費、謄本費、交通費及其他必要費用，由甲方另行負擔；乙方代墊者，甲方應於收到通知後七日內償還。\n第四條　雙方義務\n一、乙方應依法令及律師倫理規範，忠實、勤勉處理委任事務，並適時向甲方報告處理進度。\n二、甲方應據實提供事實及證據資料，並配合出庭或製作文書。\n第五條　保密\n乙方對於因處理本件而知悉之甲方秘密，負保密義務；本契約終止後亦同。\n第六條　契約終止\n一、雙方得依民法第549條規定隨時終止本契約。\n二、本契約終止時，已收取之報酬按已處理事務之程度結算，如有溢收，乙方應返還。\n第七條　其他\n本契約未盡事宜，依民法委任相關規定及律師倫理規範辦理。本契約一式二份，雙方各執一份為憑。' },
    retainer: { g: '律師業務', n: '法律顧問契約書', roles: ['甲方（聘任人）', '乙方（法律顧問）'], lawyerSide: 1,
      intro: '甲方聘請乙方擔任常年法律顧問，雙方同意訂立本契約，條款如下：',
      body: '第一條　聘任期間\n自{起日}起至{迄日}止。期滿前一個月內，雙方未以書面表示不續約者，本契約以同一條件延長一年。\n第二條　服務範圍\n{服務範圍}\n第三條　服務時數\n一、乙方每{週期}提供法律服務以{時數}小時為限，未使用之時數不累計至下期。\n二、超過約定時數之部分，按每小時新臺幣{超時費率}元計費，乙方應於每期結束後檢附服務時數報表請款。\n第四條　顧問費\n甲方應{計收}給付乙方顧問費新臺幣{顧問費}元（未稅），於每期開始後十日內給付。\n第五條　不包含之事項\n訴訟、仲裁、調解及其他爭訟程序之代理，及須出具法律意見書之案件，不在本契約服務範圍內，由雙方另行約定委任報酬。\n第六條　保密及利益衝突\n一、乙方對於因提供服務而知悉之甲方營業秘密及個人資料，負保密義務；本契約終止後亦同。\n二、乙方承接與甲方有利益衝突之案件前，應依律師倫理規範辦理。\n第七條　終止\n任一方得於一個月前以書面通知他方終止本契約；已給付之顧問費按實際期間比例結算。\n第八條　其他\n本契約一式二份，雙方各執一份為憑。' },
    settle: { g: '和解', n: '和解書（民事）', roles: ['甲方', '乙方'],
      intro: '緣甲乙雙方間因{案由}事件（{案號}）涉訟，茲經雙方協商，同意和解，條件如下：',
      body: '第一條　和解金額\n乙方同意給付甲方新臺幣（下同）○元，於○年○月○日前匯入甲方指定帳戶（○○銀行○○分行，帳號○○○），以代全部之給付。\n第二條　撤回訴訟\n甲方應於收足前條款項後七日內，具狀撤回對乙方之訴訟（含刑事告訴），並聲請退還裁判費。\n第三條　拋棄其餘請求\n雙方就本件事實，除本和解書所載外，拋棄其餘民事請求權，不得再為任何主張。\n第四條　違約\n乙方未依第一條給付者，視為全部到期，甲方得就未給付部分另加計懲罰性違約金○元請求，並得逕行聲請強制執行。\n第五條　保密\n雙方對本和解內容負保密義務，非經他方同意不得對第三人揭露，但依法令應揭露者不在此限。\n第六條　其他\n本和解書一式○份，雙方各執一份為憑。' },
    labor_settle: { g: '勞動', n: '勞資和解書（合意終止勞動契約）', roles: ['甲方（雇主）', '乙方（勞工）'],
      intro: '甲乙雙方同意合意終止勞動契約，並就相關權利義務和解如下：',
      body: '第一條　契約終止\n雙方同意乙方之勞動契約於○年○月○日合意終止，乙方最後工作日為○年○月○日。\n第二條　給付內容\n一、甲方同意給付乙方下列款項合計新臺幣（下同）○元，於○年○月○日前匯入乙方薪資帳戶：\n（一）○月份工資○元。\n（二）特別休假未休工資○元。\n（三）資遣費（或離職補償金）○元。\n二、甲方應依法提繳勞工退休金至乙方退休金個人專戶至終止日止。\n第三條　離職證明\n甲方應於終止日起七日內，依勞動基準法第19條發給乙方服務證明書，並依就業保險法相關規定開立非自願離職證明書（如適用）。\n第四條　保險\n甲方應於終止日辦理乙方勞工保險、就業保險及全民健康保險退保。\n第五條　拋棄其他請求\n除本和解書所載外，雙方就勞動契約所生之權利，互不再為其他請求；乙方並同意撤回已提出之勞資爭議調解／勞動調解聲請。\n第六條　保密及不貶損\n雙方對本和解書內容負保密義務，並不得為貶損他方名譽之言論。\n第七條　其他\n本和解書一式二份，雙方各執一份為憑。' },
    labor: { g: '勞動', n: '勞動契約書', roles: ['甲方（雇主）', '乙方（勞工）'],
      intro: '甲方僱用乙方，雙方同意依勞動基準法訂立本契約，條款如下：',
      body: '第一條　契約期間\n本契約自○年○月○日起生效，為不定期契約。試用期間○個月，試用期間之權利義務依勞動基準法辦理。\n第二條　工作內容及地點\n乙方擔任○○職務，工作地點為○○。甲方調動乙方工作，應符合勞動基準法第10條之1規定。\n第三條　工作時間\n一、每日正常工作時間8小時，每週不超過40小時；工作時間為○時至○時，休息時間為○時至○時。\n二、延長工作時間，依勞動基準法第24條、第32條規定給付加班費或經乙方同意補休。\n第四條　工資\n一、每月工資新臺幣○元，於次月○日前給付。\n二、甲方應依勞工退休金條例按月提繳乙方工資百分之六至個人退休金專戶。\n第五條　休假\n例假、休息日、國定假日、特別休假及請假，依勞動基準法及勞工請假規則辦理。\n第六條　保密\n乙方對於任職期間所知悉甲方之營業秘密負保密義務，離職後亦同。\n第七條　契約終止\n契約之終止、預告期間及資遣費，依勞動基準法第11條至第18條及勞工退休金條例辦理。\n第八條　其他\n本契約未盡事宜，依勞動基準法及相關法令與甲方工作規則辦理。本契約一式二份，雙方各執一份為憑。' },
    nda: { g: '商務', n: '保密協議書', roles: ['甲方（揭露方）', '乙方（接收方）'],
      intro: '甲乙雙方為評估○○合作事宜（下稱本目的），乙方將自甲方取得機密資訊，雙方同意訂立本協議，條款如下：',
      body: '第一條　機密資訊\n本協議所稱機密資訊，指甲方以書面、口頭、電子或其他方式揭露予乙方之技術、營業、財務、客戶及其他一切非公開資訊，不論是否標示為機密。\n第二條　除外\n下列資訊不屬機密資訊：\n一、揭露時已為公眾所知，或非因乙方違約而成為公眾所知者。\n二、乙方於揭露前已合法持有者。\n三、乙方自有權揭露之第三人合法取得者。\n四、依法令或法院命令應揭露者，但乙方應事先通知甲方。\n第三條　保密義務\n乙方僅得為本目的使用機密資訊，並僅得揭露予為本目的而有知悉必要之員工及顧問，且應使其負擔同等保密義務。\n第四條　返還及銷毀\n甲方請求時或本目的終止時，乙方應返還或銷毀全部機密資訊及其複本，並以書面證明。\n第五條　期間\n本協議有效期間為○年；保密義務於本協議終止後○年內仍繼續有效。\n第六條　違約責任\n乙方違反本協議者，應賠償甲方因此所受之一切損害，並給付懲罰性違約金新臺幣○元；甲方並得請求排除或防止侵害。\n第七條　準據法及管轄\n本協議以中華民國法律為準據法，雙方合意以臺灣臺北地方法院為第一審管轄法院。' },
    loan: { g: '民事', n: '借款契約書', roles: ['甲方（貸與人）', '乙方（借用人）'],
      intro: '甲乙雙方同意訂立借款契約，條款如下：',
      body: '第一條　借款金額及交付\n甲方貸與乙方新臺幣（下同）○元，於本契約簽訂日以匯款方式交付乙方指定帳戶，乙方確認已如數收受。\n第二條　借款期間\n自○年○月○日起至○年○月○日止。\n第三條　利息\n按週年利率百分之○計算，於每月○日給付（約定利率不得超過民法第205條規定）。\n第四條　清償\n乙方應於借款期間屆滿時一次清償本金（或按月攤還本息○元）。\n第五條　期限利益喪失\n乙方有遲延給付本息達○期、或受強制執行、或聲請破產、清算、更生等情事，全部借款視為到期。\n第六條　擔保\n乙方同意簽發同額本票乙紙交甲方收執（或由○○○擔任連帶保證人）。\n第七條　管轄\n因本契約涉訟時，雙方合意以○○地方法院為第一審管轄法院。' },
    lease: { g: '民事', n: '租賃契約書（非住宅簡式）', roles: ['甲方（出租人）', '乙方（承租人）'],
      intro: '甲乙雙方同意就後開租賃標的訂立租賃契約，條款如下（住宅租賃請依內政部「住宅租賃定型化契約應記載及不得記載事項」辦理）：',
      body: '第一條　租賃標的\n坐落○○市○○區○○路○號○樓，面積約○平方公尺，用途：○○。\n第二條　租賃期間\n自○年○月○日起至○年○月○日止。\n第三條　租金\n每月租金新臺幣（下同）○元（含／不含稅），乙方應於每月○日前匯入甲方指定帳戶。\n第四條　押租金\n乙方應於簽約時交付押租金○元（不得超過二個月租金總額），租期屆滿乙方返還租賃標的並結清費用後，甲方應無息返還。\n第五條　使用及修繕\n一、乙方應以善良管理人之注意使用租賃標的，非經甲方書面同意不得轉租或變更用途。\n二、租賃標的之修繕依民法第429條規定，由甲方負擔，但因乙方可歸責事由所致者，由乙方負擔。\n第六條　稅費\n房屋稅、地價稅由甲方負擔；水電、瓦斯、管理費由乙方負擔。\n第七條　終止\n乙方遲付租金達二個月之額，經甲方定相當期限催告仍不支付者，甲方得依民法第440條終止契約。\n第八條　返還\n租期屆滿或契約終止時，乙方應回復原狀返還租賃標的；逾期未返還者，應按日給付相當於月租金○分之一之違約金。' },
    sale: { g: '商務', n: '買賣契約書', roles: ['甲方（出賣人）', '乙方（買受人）'],
      intro: '甲乙雙方同意就下列標的物訂立買賣契約，條款如下：',
      body: '第一條　標的物\n品名：○○；規格：○○；數量：○○。\n第二條　價金及付款\n總價新臺幣（下同）○元（含稅）。乙方應於簽約時給付○%，於驗收合格後○日內給付其餘價金。\n第三條　交付\n甲方應於○年○月○日前將標的物運送至○○交付乙方，運費及運送中之危險由甲方負擔。\n第四條　驗收\n乙方應於收受後○日內驗收；不合格者，甲方應於○日內更換或修補。\n第五條　瑕疵擔保\n甲方保證標的物無權利及物之瑕疵，保固期間為驗收合格後○個月。\n第六條　遲延\n甲方遲延交付者，每逾一日按總價千分之○計付違約金，最高以總價百分之○為限。\n第七條　解除\n任一方違約，經他方定相當期限催告仍不履行者，他方得解除契約並請求損害賠償。\n第八條　管轄\n因本契約涉訟時，雙方合意以○○地方法院為第一審管轄法院。' },
    work: { g: '商務', n: '承攬契約書', roles: ['甲方（定作人）', '乙方（承攬人）'],
      intro: '甲方委由乙方完成後開工作，雙方同意訂立承攬契約，條款如下：',
      body: '第一條　工作內容\n○○（詳附件規格書）。\n第二條　工作期限\n乙方應於○年○月○日開工，○年○月○日前完成並交付。\n第三條　報酬及給付\n承攬報酬總價新臺幣（下同）○元（含稅），依下列方式給付：\n一、簽約後給付○%。\n二、完工驗收合格後給付○%。\n第四條　變更\n甲方變更工作內容者，應以書面為之，報酬及期限由雙方另行議定。\n第五條　驗收及保固\n一、乙方完工後應通知甲方驗收，甲方應於○日內完成驗收。\n二、保固期間為驗收合格後○年，期間內之瑕疵乙方應無償修補。\n第六條　遲延\n乙方逾期完工者，每逾一日按總價千分之○計付違約金，最高以總價百分之二十為限。\n第七條　智慧財產權\n乙方因本契約完成之工作成果，其著作財產權於甲方付清報酬時歸屬甲方。\n第八條　管轄\n因本契約涉訟時，雙方合意以○○地方法院為第一審管轄法院。' },
    poa: { g: '民事', n: '授權書（委託書）', roles: ['授權人', '被授權人'], single: true,
      intro: '立授權書人茲授權被授權人代為處理下列事項：',
      body: '一、授權事項：\n（一）\n（二）\n二、授權期間：自○年○月○日起至○年○月○日止。\n三、被授權人於授權範圍內所為之行為，授權人均予承認，並負其法律上之責任。' },
    blank: { g: '其他', n: '空白契約', roles: ['甲方', '乙方'], intro: '甲乙雙方同意訂立本契約，條款如下：', body: '第一條　\n第二條　\n第三條　' },
  };
  const CT_STATUS = { draft: ['草稿', 'b-warn'], final: ['定稿', 'b-hearing'], signed: ['已簽署', 'b-ok'] };
  const ARTICLE_RE = /^第([一二三四五六七八九十百零〇]+|\d+)條/;
  function cnNum(n) {
    const d = '零一二三四五六七八九';
    if (n < 10) return d[n];
    if (n < 20) return '十' + (n % 10 ? d[n % 10] : '');
    if (n < 100) return d[Math.floor(n / 10)] + '十' + (n % 10 ? d[n % 10] : '');
    return String(n);
  }
  function renumberArticles(text) {
    let n = 0;
    return String(text || '').split('\n').map((l) => (ARTICLE_RE.test(l) ? l.replace(ARTICLE_RE, () => `第${cnNum(++n)}條`) : l)).join('\n');
  }
  function contractFill(text, ctx) {
    return String(text || '').replace(/\{([^{}]+)\}/g, (m, k) => (ctx[k] !== undefined && ctx[k] !== '' ? ctx[k] : '○○'));
  }
  function contractCtx(caseId, retId) {
    const c = caseId && DB.get('case', caseId); const r = retId && DB.get('retainer', retId); const st = S.get();
    return {
      案由: c ? c.title : '', 案號: c ? caseNo(c) : '',
      起日: r ? roc(r.start) : '', 迄日: r ? roc(r.end) : '', 服務範圍: r ? r.scope : '',
      週期: r ? ({ month: '月', quarter: '季', half: '半年', year: '年', contract: '合約期間' })[r.quotaCycle] : '', 時數: r && r.quotaHours ? r.quotaHours : '',
      超時費率: r && r.overRate ? money(r.overRate) : '', 顧問費: r && r.fee ? money(r.fee) : '', 計收: r ? CYCLE_N[r.feeCycle] || '' : '',
      事務所: st.firm || '', 律師: lawyerName(st.lawyer || '○○○'),
    };
  }
  function makeContract(k, caseId, retId) {
    const t = CT_TPL[k] || CT_TPL.blank; const c = caseId && DB.get('case', caseId); const r = retId && DB.get('retainer', retId); const st = S.get();
    const ctx = contractCtx(caseId, retId);
    const lawyerP = { name: `${lawyerName((c && c.ourLawyer) || st.lawyer || '○○○')}${st.firm ? '（' + st.firm + '）' : ''}`, rep: '', idno: '', addr: st.firmAddr || '' };
    const parties = t.roles.map((role, i) => {
      if (t.lawyerSide === i) return { role, ...lawyerP };
      if (i === 0) return { role, name: (r && r.client) || (c && c.client) || '', rep: '', idno: (r && r.taxId) || '', addr: (r && r.address) || '' };
      return { role, name: (c && c.opponent) || '', rep: '', idno: '', addr: '' };
    });
    return DB.put('contract', { tpl: k, title: t.n.replace(/（.*）$/, ''), caseId: caseId || '', retainerId: retId || '', status: 'draft', parties,
      intro: contractFill(t.intro, ctx), body: contractFill(t.body, ctx), date: today(), single: !!t.single, copies: t.single ? '' : 2 });
  }
  function contractHTML(x) {
    const short = (role) => role.replace(/（.*）$/, '');
    const head = x.single
      ? `<p class="ct-parties">${x.parties.map((p) => `${esc(p.role)}：${esc(p.name || '　　　　')}`).join('<br>')}</p>`
      : `<p class="ct-parties">立契約書人　${x.parties.map((p) => `${esc(short(p.role))}：${esc(p.name || '　　　　　　')}（以下簡稱${esc(short(p.role))}）`).join('<br>　　　　　　')}</p>`;
    let body = ''; let cur = -1;
    String(x.body || '').split('\n').forEach((line) => {
      const raw = line.replace(/\s+$/, '');
      if (!raw.trim()) { body += '<p class="blank"></p>'; return; }
      if (ARTICLE_RE.test(raw)) { cur = -1; body += `<p class="ct-art">${esc(raw)}</p>`; return; }
      const t = raw.replace(/^[ 　]+/, ''); const i = LV.findIndex((l) => l.re.test(t));
      if (i >= 0) { cur = i; body += `<p style="padding-left:${LV[i].pl}em;text-indent:${LV[i].ti}em">${esc(t)}</p>`; return; }
      body += `<p style="${cur >= 0 ? `padding-left:${LV[cur].pl}em` : 'padding-left:0'}">${esc(t)}</p>`;
    });
    const dp = x.date ? x.date.split('-').map(Number) : null;
    const sign = x.parties.map((p) => `<div class="ct-sign"><p><b>${esc(short(p.role))}</b>：${esc(p.name || '')}　　　　（簽章）</p>
      ${p.rep ? `<p>代表人／法定代理人：${esc(p.rep)}　　　　（簽章）</p>` : ''}<p>統一編號／身分證字號：${esc(p.idno || '')}</p><p>地址：${esc(p.addr || '')}</p></div>`).join('');
    return `<div class="paper contract"><h1>${esc(x.title)}</h1>${head}
      ${x.intro ? `<p class="ct-intro">${esc(x.intro)}</p>` : ''}${body}
      ${x.copies && !/一式/.test(x.body) ? `<p class="ct-intro" style="margin-top:6pt">本契約一式${cnNum(+x.copies || 2)}份，由雙方各執一份為憑。</p>`.replace('由雙方各執一份為憑。', x.parties.length > 2 ? '由各方各執一份為憑。' : '由雙方各執一份為憑。') : ''}
      <div class="ct-signs">${sign}</div>
      <div class="date"><span>中</span><span>華</span><span>民</span><span>國</span><span>${dp ? dp[0] - 1911 : ''}</span><span>年</span><span>${dp ? dp[1] : ''}</span><span>月</span><span>${dp ? dp[2] : ''}</span><span>日</span></div></div>`;
  }
  function contractItem(x) {
    const c = x.caseId && DB.get('case', x.caseId); const r = x.retainerId && DB.get('retainer', x.retainerId);
    const [sn, sc] = CT_STATUS[x.status] || CT_STATUS.draft;
    return `<div class="item clickable" data-act="go" data-h="#/contract/${x.id}"><div class="main-col">
      <div class="t">${esc(x.title)} <span class="badge ${sc}">${sn}</span></div>
      <div class="s">${[x.parties.map((p) => p.name).filter(Boolean).join('／'), c && c.title, r && '顧問：' + r.client, '更新 ' + new Date(x.updatedAt).toLocaleDateString('zh-TW')].filter(Boolean).map(esc).join('　·　')}</div></div></div>`;
  }
  function newContractDialog(caseId, retId) {
    const groups = [...new Set(Object.values(CT_TPL).map((t) => t.g))];
    formDialog({
      title: '新增契約', saveText: '建立', wide: true,
      body: `${F.sel('caseId', '案件', caseOpts('（不連結案件）'), caseId || '')}
        ${F.sel('retainerId', '顧問客戶', retOpts('（不連結）'), retId || '')}
        ${groups.map((g) => `<div class="small muted" style="grid-column:1/-1;margin:8px 0 0">${g}</div><div class="tpl-grid">${Object.entries(CT_TPL).filter(([, t]) => t.g === g).map(([k, t]) => `<label><input type="radio" name="tpl" value="${k}" ${k === (retId ? 'retainer' : 'engage') ? 'checked' : ''}>${t.n}</label>`).join('')}</div>`).join('')}
        <p class="small muted" style="grid-column:1/-1;margin:0">自動帶入：案件的委任人、對造、案由與案號；顧問客戶的名稱、統編、地址、聘期、時數、費率與服務範圍；事務所與律師資料。</p>`,
      onSave(d) { location.hash = '#/contract/' + makeContract(d.tpl, d.caseId, d.retainerId).id; },
    });
  }
  function pageContracts(q) {
    setTitle('契約', `<button class="btn primary" data-act="newContract">＋ 新增契約</button>`);
    const st = q.get('s') || 'all';
    const list = DB.all('contract').filter((x) => st === 'all' || x.status === st).sort((a, b) => b.updatedAt - a.updatedAt);
    const seg = [['all', '全部'], ...Object.entries(CT_STATUS).map(([k, v]) => [k, v[0]])].map(([k, n]) => `<button class="${k === st ? 'on' : ''}" data-act="go" data-h="#/contracts?s=${k}">${n}</button>`).join('');
    return `<div class="toolbar"><div class="seg">${seg}</div></div>
      <div class="card"><div class="list">${list.map(contractItem).join('') || `<div class="empty">尚無契約。範本：${Object.values(CT_TPL).map((t) => t.n).join('、')}。<br>條文以「第一條」開頭自動編排，可一鍵重新編號；列印／PDF 或下載 Word。</div>`}</div></div>`;
  }
  let ctState = null;
  const ctPartyRows = (list) => `<div id="ctParties">${list.map((p, i) => `<div class="party-row ct-row" data-i="${i}">
      <input type="text" data-p="role" value="${esc(p.role)}" placeholder="地位（甲方）"><input type="text" data-p="name" value="${esc(p.name)}" placeholder="姓名／公司名稱"><button class="x" data-act="ctDelP" data-i="${i}">×</button>
      <input type="text" data-p="rep" value="${esc(p.rep || '')}" placeholder="代表人／法定代理人" style="grid-column:1/-1"><input type="text" data-p="idno" value="${esc(p.idno || '')}" placeholder="統一編號／身分證字號" style="grid-column:1/-1">
      <input type="text" data-p="addr" value="${esc(p.addr || '')}" placeholder="地址" style="grid-column:1/-1"></div>`).join('')}</div><button class="btn sm" data-act="ctAddP">＋ 新增當事人</button>`;
  function pageContract(id) {
    const x = DB.get('contract', id);
    if (!x) return notFound();
    setTitle(x.title, `<button class="btn" data-act="togglePv">預覽</button>
      <button class="btn" data-act="contractDoc">下載 Word</button>
      <button class="btn primary" data-act="contractPrint">列印／PDF</button>
      <button class="btn danger" data-act="delContract">刪除</button>`);
    const tab = (ctState && ctState.id === id && ctState.tab) || 'text';
    ctState = { id, tab }; edState = ctState;
    const pv = Store.get('s:pv', true);
    return `<div class="ed-tabs seg"><button data-act="edTab" data-t="meta" class="${tab === 'meta' ? 'on' : ''}">契約資料</button><button data-act="edTab" data-t="text" class="${tab === 'text' ? 'on' : ''}">條文</button><button data-act="edTab" data-t="pv" class="${tab === 'pv' ? 'on' : ''}">預覽</button></div>
    <div class="ed ${pv ? '' : 'nopv'}" data-tab="${tab}" id="ed">
      <div class="ed-meta">
        <div class="sect"><b>契約</b>
          ${F.text('title', '契約名稱', x.title)}
          ${F.sel('status', '狀態', Object.entries(CT_STATUS).map(([k, v]) => [k, v[0]]), x.status)}
          ${F.sel('caseId', '案件', caseOpts('（不連結案件）'), x.caseId)}
          ${F.sel('retainerId', '顧問客戶', retOpts('（不連結）'), x.retainerId)}
          ${F.text('date', '簽約日', x.date, { type: 'date' })}
          ${F.text('copies', '份數（空白則不印）', x.copies, { type: 'number' })}</div>
        <div class="sect"><b>當事人</b>${ctPartyRows(x.parties)}</div>
        <div class="sect"><b>前言</b><textarea id="ctIntro" rows="3" style="width:100%">${esc(x.intro || '')}</textarea></div>
      </div>
      <div class="ed-text">
        <div class="ed-tools">
          <button data-cins="art">＋ 條</button><button data-cins="1">一、</button><button data-cins="2">（一）</button>
          ${['新臺幣○元', '○年○月○日', '甲方', '乙方', '違約金', '合意以○○地方法院為第一審管轄法院。'].map((v) => `<button data-cins="t" data-v="${v}">${v}</button>`).join('')}
          <button data-act="ctRenumber">條號重新編排</button>
        </div>
        <textarea id="body" spellcheck="false" placeholder="每一條以「第一條　標題」開頭，下一行寫內容；項款用 一、（一）。按「＋ 條」插入下一條。">${esc(x.body)}</textarea>
      </div>
      <div class="ed-pv" id="pv">${contractHTML(x)}</div>
    </div>`;
  }
  function bindContractEditor() {
    const ed = $('#ed'); if (!ed) return;
    const id = ctState.id; const body = $('#body', ed);
    const doSave = () => {
      const x = DB.get('contract', id); if (!x || !ed.isConnected) return;
      $$('.ed-meta .f input, .ed-meta .f select', ed).forEach((el) => { if (el.name) x[el.name] = el.value; });
      x.parties = $$('#ctParties .party-row', ed).map((r) => ({ role: $('[data-p=role]', r).value, name: $('[data-p=name]', r).value, rep: $('[data-p=rep]', r).value, idno: $('[data-p=idno]', r).value, addr: $('[data-p=addr]', r).value }));
      x.intro = $('#ctIntro', ed).value; x.body = body.value;
      DB.put('contract', x);
      $('#pageTitle').textContent = x.title;
      $('#pv').innerHTML = contractHTML(x); fitPv();
    };
    const save = debounce(doSave, 350);
    ed.addEventListener('input', save); ed.addEventListener('change', save);
    $('.ed-tools', ed).addEventListener('click', (e) => {
      const b = e.target.closest('[data-cins]'); if (!b) return;
      e.preventDefault();
      const k = b.dataset.cins; const pos = body.selectionStart; const v = body.value;
      const nl = pos === 0 || v[pos - 1] === '\n' ? '' : '\n';
      if (k === 'art') { const n = v.slice(0, pos).split('\n').filter((l) => ARTICLE_RE.test(l)).length + 1; insertAtCursor(body, `${nl}第${cnNum(n)}條　`); }
      else insertAtCursor(body, k === 't' ? b.dataset.v : nl + nextLabel(+k - 1, v.slice(0, pos) + nl));
      save();
    });
    body.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        const pos = body.selectionStart; const v = body.value;
        const line = v.slice(v.lastIndexOf('\n', pos - 1) + 1, pos);
        const i = LV.findIndex((l) => l.re.test(line));
        if (i >= 0 && line.trim() !== line.match(LV[i].re)[0]) { e.preventDefault(); insertAtCursor(body, '\n' + nextLabel(i, v.slice(0, pos) + '\n')); save(); }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); doSave(); toast('已儲存'); }
    });
    window.__flushBrief = doSave;
    fitPv();
  }
  function contractDoc(x) {
    const css = `body{font-family:"標楷體","DFKai-SB","BiauKai",serif;font-size:13pt;line-height:1.8}h1{text-align:center;font-size:20pt;letter-spacing:.3em}p{margin:0;text-align:justify}.ct-art{font-weight:bold;margin-top:6pt}.ct-sign{margin-top:10pt}.ct-signs{margin-top:14pt}`;
    const inner = contractHTML(x).replace(/<div class="date">([\s\S]*?)<\/div>/, (m, y) => `<p style="text-align:center;letter-spacing:.6em;margin-top:16pt">${y.replace(/<\/?span>/g, ' ')}</p>`);
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>@page{size:21cm 29.7cm;margin:2.2cm 2cm 2.2cm 2.5cm}${css}</style></head><body>${inner}</body></html>`;
    download(`${x.title}${x.parties[0] && x.parties[0].name ? '-' + x.parties[0].name : ''}.doc`, html, 'application/msword');
  }

  /* ================================================================== *
   * 律師函（事務所信箋格式）
   * ================================================================== */
  const LF_TPL = {
    lf_pay: { n: '律師函：催告給付款項', subject: '代委任人{委任人}函催　台端於函到{N}日內給付新臺幣○元，逾期將依法訴追，請查照。',
      body: '一、本律師受{委任人}（下稱委任人）委任，代為函達如上旨。\n二、緣委任人與　台端於民國○年○月○日簽訂○○契約，約定　台端應於民國○年○月○日前給付新臺幣（下同）○元。詎屆期迄未給付，經委任人多次催討，仍置之不理。\n三、爰函請　台端於函到{N}日內，將上開款項匯入委任人指定帳戶（○○銀行○○分行，帳號○○），逾期委任人將依法訴追，並請求遲延利息及相關費用，勿謂言之不預。' },
    lf_infringe: { n: '律師函：侵權警告（停止侵害）', subject: '代委任人{委任人}函知　台端立即停止侵害其○○權利之行為，並於函到{N}日內出面協商損害賠償事宜，請查照。',
      body: '一、本律師受{委任人}（下稱委任人）委任，代為函達如上旨。\n二、委任人為○○之權利人（○○註冊第○號），依法享有專用權。\n三、經查　台端未經委任人同意，於○○販售／使用○○，已侵害委任人之權利，依○○法第○條規定，應負損害賠償責任，並涉有刑事責任。\n四、爰函請　台端立即停止前揭侵害行為、下架並銷毀侵權物品，並於函到{N}日內與本律師聯繫協商賠償事宜；逾期委任人將依法提出民事及刑事訴訟。' },
    lf_terminate: { n: '律師函：終止（解除）契約通知', subject: '代委任人{委任人}函知　台端，兩造間○○契約業經委任人依法終止（解除），請查照。',
      body: '一、本律師受{委任人}（下稱委任人）委任，代為函達如上旨。\n二、緣委任人與　台端於民國○年○月○日簽訂○○契約。\n三、詎　台端有○○之違約情事，經委任人於民國○年○月○日定期催告履行，迄未履行。\n四、爰依民法第254條（第○條）及契約第○條約定，以本函為終止（解除）契約之意思表示，並保留損害賠償請求權。' },
    lf_labor: { n: '律師函：勞工請求資遣費等', subject: '代委任人{委任人}函請　貴公司於函到{N}日內給付資遣費、積欠工資等款項，請查照。',
      body: '一、本律師受{委任人}（下稱委任人）委任，代為函達如上旨。\n二、委任人自民國○年○月○日起受僱於　貴公司，擔任○○，月平均工資新臺幣（下同）○元。\n三、　貴公司於民國○年○月○日依勞動基準法第11條第○款終止勞動契約，依勞工退休金條例第12條應給付資遣費○元，並應依勞動基準法第19條發給服務證明書、依就業保險法開立非自願離職證明書。\n四、另　貴公司積欠委任人○月份工資○元、特別休假未休工資○元。\n五、爰函請　貴公司於函到{N}日內給付上開款項並開立相關證明，逾期委任人將向主管機關申請勞資爭議調解或向法院聲請勞動調解。' },
    lf_reply: { n: '律師函：回覆函', subject: '函復　台端民國○年○月○日函，請查照。',
      body: '一、本律師受{委任人}（下稱委任人）委任，函復如上旨。\n二、　台端來函所述○○，與事實不符：\n（一）\n（二）\n三、委任人並無給付義務，台端如有爭執，請依法處理。' },
  };
  function firmLetterHTML(L) {
    const st = S.get(); const dp = (L.letterDate || L.sentDate || today()).split('-').map(Number);
    const R = (L.receivers || []).filter((p) => p.name || p.addr); const C = (L.cc || []).filter((p) => p.name || p.addr);
    const sender = (L.senders && L.senders[0] && L.senders[0].name) || `${st.firm || ''}　${lawyerName(st.lawyer || '○○○')}`;
    return `<div class="paper firmletter">
      <div class="lf-head"><div class="lf-firm">${esc(st.firm || '○○法律事務所')}</div><div class="lf-contact">${esc([st.firmAddr, st.firmTel && '電話：' + st.firmTel].filter(Boolean).join('　'))}</div></div>
      <h1>律　師　函</h1>
      <table class="lf-meta">
        <tr><td class="k">發文日期</td><td>中華民國${dp[0] - 1911}年${dp[1]}月${dp[2]}日</td></tr>
        ${L.refNo ? `<tr><td class="k">發文字號</td><td>${esc(L.refNo)}</td></tr>` : ''}
        <tr><td class="k">受　文　者</td><td>${R.map((p) => `${esc(p.name)}${p.addr ? `<span class="lf-addr">（${esc(p.addr)}）</span>` : ''}`).join('<br>') || '　'}</td></tr>
        ${C.length ? `<tr><td class="k">副　　　本</td><td>${C.map((p) => `${esc(p.name)}${p.addr ? `<span class="lf-addr">（${esc(p.addr)}）</span>` : ''}`).join('<br>')}</td></tr>` : ''}
        ${+L.attach ? `<tr><td class="k">附　　　件</td><td>${esc(L.attach)} 件</td></tr>` : ''}
      </table>
      <p class="lf-sub"><b>主旨：</b>${esc(L.subject || '')}</p>
      <p class="lf-sub"><b>說明：</b></p>
      <div class="lf-body">${renderBody(L.body).replace(/text-indent:2em/g, 'text-indent:0')}</div>
      <div class="lf-sign"><p>${esc(sender).replace(/　/, '<br>')}</p><p class="lf-seal">（簽章）</p></div>
    </div>`;
  }

  /* ================================================================== *
   * 法律顧問證書／聘書產生器
   * ================================================================== */
  const CERT_THEMES = {
    navy: { n: '藏青・金', ink: '#1d3557', acc: '#a8873a', paper: '#fffdf7' },
    wine: { n: '酒紅・金', ink: '#6e1a26', acc: '#a8873a', paper: '#fffcf6' },
    green: { n: '墨綠・金', ink: '#1f4d3a', acc: '#a8873a', paper: '#fdfdf7' },
    ink: { n: '黑白（省墨）', ink: '#1a1a1a', acc: '#6b6b6b', paper: '#ffffff' },
  };
  const CERT_PRESETS = {
    cert: { title: '法律顧問證書', en: 'Certificate of Legal Counsel',
      body: '茲證明{客戶}聘請本所{律師}擔任常年法律顧問，聘期自{起日}起至{迄日}止，提供法律諮詢、契約審閱及其他法律服務。\n特此證明。',
      issuer: '{事務所}\n主持律師　{主持律師}' },
    appoint: { title: '聘　書', en: 'Letter of Appointment',
      body: '茲敦聘{律師}為本公司常年法律顧問，聘期自{起日}起至{迄日}止。\n此聘。',
      issuer: '{客戶}\n負責人　○○○' },
  };
  const rocFull = (s) => (isDate(s) ? '中華民國' + roc(s) : '中華民國　年　月　日');
  function certDefaults(r) {
    const st = S.get(); const y = +today().slice(0, 4) - 1911;
    const seq = DB.all('retainer').filter((x) => x.cert && String(x.cert.no || '').includes(`第${y}`)).length + 1;
    const pre = CERT_PRESETS.cert;
    return { style: 'cert', title: pre.title, en: pre.en, showEn: true, body: pre.body, issuer: pre.issuer,
      no: `${st.certPrefix || '律顧'}字第${y}${String(seq).padStart(3, '0')}號`,
      lawyers: lawyerName(st.lawyer || '○○○'), date: today(), theme: 'navy', orient: 'landscape', showSeal: true, showContact: true };
  }
  function certFill(tpl, r, c) {
    const st = S.get();
    const map = { 客戶: r.client || '○○○', 律師: c.lawyers || '', 起日: rocFull(r.start), 迄日: rocFull(r.end), 事務所: st.firm || '○○法律事務所', 主持律師: lawyerName(st.lawyer || '○○○') };
    return esc(String(tpl || '')).replace(/\{(客戶|律師|起日|迄日|事務所|主持律師)\}/g, (m, k) => `<b>${esc(map[k])}</b>`);
  }
  /* guilloche frame, rosettes and watermark — units are mm */
  function certSVG(T, W, H) {
    const f = (n) => n.toFixed(2);
    let s = `<svg class="cert-bg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">`;
    s += `<rect width="${W}" height="${H}" fill="${T.paper}"/>`;
    s += `<rect x="7" y="7" width="${W - 14}" height="${H - 14}" fill="none" stroke="${T.ink}" stroke-width="1.1"/>`;
    s += `<rect x="8.6" y="8.6" width="${W - 17.2}" height="${H - 17.2}" fill="none" stroke="${T.acc}" stroke-width=".3"/>`;
    // guilloche band around a rectangle at inset m, amplitude a
    const m = 13, a = 2.6, rw = W - 2 * m, rh = H - 2 * m, P = 2 * (rw + rh);
    const per = P / Math.round(P / 7);
    const at = (t) => { // point + inward normal on the rect perimeter
      if (t < rw) return [m + t, m, 0, 1];
      if (t < rw + rh) return [W - m, m + t - rw, -1, 0];
      if (t < 2 * rw + rh) return [W - m - (t - rw - rh), H - m, 0, -1];
      return [m, H - m - (t - 2 * rw - rh), 1, 0];
    };
    for (let k = 0; k < 6; k++) {
      let d = '';
      for (let t = 0; t <= P; t += 0.6) {
        const [x, y, nx, ny] = at(Math.min(t, P - 0.001));
        const o = a * Math.sin((2 * Math.PI * t) / per + (k * Math.PI) / 3) * (0.55 + 0.45 * Math.cos((2 * Math.PI * t) / (per * 3) + k));
        d += `${t ? 'L' : 'M'}${f(x + nx * o)} ${f(y + ny * o)}`;
      }
      s += `<path d="${d}Z" fill="none" stroke="${k % 2 ? T.acc : T.ink}" stroke-width=".18" opacity="${k % 2 ? 0.9 : 0.55}"/>`;
    }
    s += `<rect x="17.5" y="17.5" width="${W - 35}" height="${H - 35}" fill="none" stroke="${T.acc}" stroke-width=".5"/>`;
    s += `<rect x="18.7" y="18.7" width="${W - 37.4}" height="${H - 37.4}" fill="none" stroke="${T.ink}" stroke-width=".25"/>`;
    const rosette = (cx, cy, R, amp, n, layers, col, sw, op = 1) => {
      let out = '';
      for (let j = 0; j < layers; j++) {
        let d = '';
        for (let i = 0; i <= 360; i++) {
          const th = (i / 360) * 2 * Math.PI;
          const r = R + amp * Math.sin(n * th + (j * Math.PI * 2) / layers / n * 2.5);
          d += `${i ? 'L' : 'M'}${f(cx + r * Math.cos(th))} ${f(cy + r * Math.sin(th))}`;
        }
        out += `<path d="${d}Z" fill="none" stroke="${col}" stroke-width="${sw}" opacity="${op}"/>`;
      }
      return out;
    };
    [[m, m], [W - m, m], [m, H - m], [W - m, H - m]].forEach(([x, y]) => {
      s += `<circle cx="${x}" cy="${y}" r="7.4" fill="${T.paper}" stroke="${T.ink}" stroke-width=".4"/>`;
      s += rosette(x, y, 4.6, 1.6, 9, 4, T.acc, 0.22);
      s += `<circle cx="${x}" cy="${y}" r="1.1" fill="${T.ink}"/>`;
    });
    s += rosette(W / 2, H / 2 + 6, 46, 9, 14, 8, T.ink, 0.25, 0.07);
    s += rosette(W / 2, H / 2 + 6, 30, 5, 10, 6, T.acc, 0.25, 0.10);
    s += '</svg>';
    return s;
  }
  function certHTML(r, c) {
    const T = CERT_THEMES[c.theme] || CERT_THEMES.navy;
    const land = c.orient !== 'portrait'; const W = land ? 297 : 210, H = land ? 210 : 297;
    const st = S.get(); const seal = Store.get('s:seal', '');
    const d = isDate(c.date) ? c.date.split('-').map(Number) : null;
    const dateCells = ['中', '華', '民', '國', d ? d[0] - 1911 : '', '年', d ? d[1] : '', '月', d ? d[2] : '', '日'].map((x) => `<span>${x}</span>`).join('');
    const contact = [st.firmAddr, st.firmTel].filter(Boolean).map(esc).join('　');
    return `<div class="cert ${land ? 'land' : 'port'}" data-w="${land ? 1123 : 794}" style="--ci:${T.ink};--ca:${T.acc}">
      ${certSVG(T, W, H)}
      <div class="cert-in">
        <div class="cert-no">${esc(c.no || '')}</div>
        <div class="cert-title">${esc(c.title || '')}</div>
        ${c.showEn && c.en ? `<div class="cert-en">${esc(c.en)}</div>` : ''}
        <div class="cert-orn"><i></i><b>◆</b><i></i></div>
        <div class="cert-body">${certFill(c.body, r, c).split('\n').map((l) => `<p>${l}</p>`).join('')}</div>
        <div class="cert-sp"></div>
        <div class="cert-foot">
          <div class="cert-contact">${c.showContact && contact ? contact : ''}</div>
          <div class="cert-issuer">${certFill(c.issuer, r, c).split('\n').map((l) => `<div>${l}</div>`).join('')}
            ${c.showSeal ? (seal ? `<img class="cert-seal" src="${seal}" alt="">` : '<span class="cert-seal ph">用印處</span>') : ''}</div>
        </div>
        <div class="cert-date">${dateCells}</div>
      </div></div>`;
  }
  let certState = null;
  function pageCert(id) {
    const r = DB.get('retainer', id);
    if (!r) return notFound();
    if (!r.cert) { r.cert = certDefaults(r); DB.put('retainer', r); }
    const c = r.cert;
    certState = { id };
    setTitle(`${c.style === 'appoint' ? '聘書' : '顧問證書'}：${r.client}`, `<button class="btn" data-act="go" data-h="#/retainer/${r.id}">回顧問</button>
      <button class="btn primary" data-act="certPrint">列印／PDF</button>`);
    const seal = Store.get('s:seal', '');
    return `<div class="cert-ed">
      <div class="ed-meta" id="certForm">
        <div class="sect"><b>樣式</b>
          ${F.sel('style', '種類', [['cert', '法律顧問證書（事務所出具）'], ['appoint', '聘書（公司出具）']], c.style)}
          ${F.sel('theme', '配色', Object.entries(CERT_THEMES).map(([k, v]) => [k, v.n]), c.theme)}
          ${F.sel('orient', '方向', [['landscape', 'A4 橫式'], ['portrait', 'A4 直式']], c.orient)}
          ${F.check('showEn', '顯示英文副標', c.showEn)}
          ${F.check('showContact', '顯示事務所地址電話', c.showContact)}
          ${F.check('showSeal', '印章', c.showSeal)}</div>
        <div class="sect"><b>內容</b>
          ${F.text('no', '證書字號', c.no)}
          ${F.text('title', '標題', c.title)}
          ${F.text('en', '英文副標', c.en)}
          ${F.text('lawyers', '顧問律師（多位以「、」分隔）', c.lawyers)}
          ${F.area('body', '本文', c.body, { rows: 6 })}
          ${F.area('issuer', '出具人', c.issuer, { rows: 3 })}
          ${F.text('date', '出具日期', c.date, { type: 'date' })}
          <p class="small muted" style="margin:0">可用代入欄位：{客戶} {律師} {起日} {迄日} {事務所} {主持律師}。客戶名稱與聘期取自顧問合約（${esc(r.client)}，${rocShort(r.start)}–${rocShort(r.end)}）。</p>
          <button class="btn sm" data-act="certReset">依種類還原預設文字</button></div>
        <div class="sect"><b>事務所印章圖檔</b>
          <p class="small muted" style="margin:0">上傳去背 PNG（掃描印鑑），所有證書共用；未上傳時預覽顯示「用印處」框、列印為空白，可列印後再蓋實體章。</p>
          <div class="row">${seal ? `<img src="${seal}" alt="" style="width:56px;height:56px;object-fit:contain;border:1px solid var(--line);border-radius:6px">` : ''}
          <label class="btn sm">${seal ? '更換' : '上傳'}印章<input type="file" accept="image/*" data-act="certSeal" hidden></label>
          ${seal ? '<button class="btn sm danger" data-act="certSealDel">移除</button>' : ''}</div></div>
      </div>
      <div class="ed-pv" id="pv">${certHTML(r, c)}</div>
    </div>`;
  }
  function bindCert() {
    const form = $('#certForm'); if (!form) return;
    const id = certState.id;
    const doSave = () => {
      const r = DB.get('retainer', id); if (!r || !form.isConnected) return;
      const c = r.cert || {};
      $$('.f input, .f select, .f textarea', form).forEach((el) => { if (!el.name) return; c[el.name] = el.type === 'checkbox' ? el.checked : el.value; });
      r.cert = c; DB.put('retainer', r);
      $('#pv').innerHTML = certHTML(r, c); fitPv();
    };
    const save = debounce(doSave, 300);
    form.addEventListener('input', save);
    form.addEventListener('change', (e) => {
      if (e.target.name === 'style') { // switch preset texts
        const p = CERT_PRESETS[e.target.value];
        ['title', 'en', 'body', 'issuer'].forEach((k) => { form.querySelector(`[name=${k}]`).value = p[k]; });
        $('#pageTitle').textContent = `${e.target.value === 'appoint' ? '聘書' : '顧問證書'}：${DB.get('retainer', id).client}`;
      }
      if (e.target.name) save();
    });
    window.__flushBrief = doSave;
    fitPv();
  }
  function setSeal(file) {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 360 / Math.max(img.width, img.height));
        const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        Store.set('s:seal', cv.toDataURL('image/png')); toast('印章已更新'); render();
      };
      img.onerror = () => toast('無法讀取圖片');
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  }
  function printCert() {
    const f = window.__flushBrief; f && f();
    const r = DB.get('retainer', certState.id);
    const land = r.cert.orient !== 'portrait';
    let st = $('#certPage');
    if (!st) { st = document.createElement('style'); st.id = 'certPage'; document.head.appendChild(st); }
    st.textContent = `@page { size: A4 ${land ? 'landscape' : 'portrait'}; margin: 0; }`;
    printNode(certHTML(r, r.cert));
  }

  /* ================================================================== *
   * 公會證書卡紙套印：只印變動欄位（客戶、聘任期間、律師、出具日期）
   * 座標單位 mm（欄位左緣或中心 x、垂直中心 y），可拖曳／微調／整體位移校正
   * ================================================================== */
  const CF = {
    client: { n: '受聘客戶', x: 91.5, y: 37.5, size: 24, al: 'l', maxW: 100 },
    sy: { n: '起・年', x: 135, y: 160.5, size: 15, al: 'c' }, sm: { n: '起・月', x: 152.5, y: 160.5, size: 15, al: 'c' }, sd: { n: '起・日', x: 169.5, y: 160.5, size: 15, al: 'c' },
    ey: { n: '迄・年', x: 135, y: 178, size: 15, al: 'c' }, em: { n: '迄・月', x: 152.5, y: 178, size: 15, al: 'c' }, ed: { n: '迄・日', x: 169.5, y: 178, size: 15, al: 'c' },
    lawyer: { n: '律師姓名', x: 131, y: 212, size: 28, al: 'l', maxW: 42 },
    iy: { n: '出具・年', x: 135.5, y: 272, size: 16, al: 'c' }, im: { n: '出具・月', x: 159, y: 272, size: 16, al: 'c' }, id: { n: '出具・日', x: 180.5, y: 272, size: 16, al: 'c' },
  };
  const CARD_SIZES = { a4: ['A4（210×297）', 210, 297], b5: ['B5（182×257）', 182, 257], a5: ['A5（148×210）', 148, 210], custom: ['自訂', 0, 0] };
  const CARD_FONTS = { kai: ['標楷體', '"BiauKai","DFKai-SB","標楷體","Kaiti TC","STKaiti",serif'], ming: ['明體', '"Songti TC","STSong","PMingLiU","Noto Serif TC",serif'], hei: ['黑體', '"PingFang TC","Heiti TC","Microsoft JhengHei","Noto Sans TC",sans-serif'] };
  /* 卡紙上的預印文字（灰色模擬底稿，僅供對位參考，不列印）；A4 座標 */
  const CARD_SIM = [
    ['臺北律師公會', 13, 34, 12, 'box'], ['法律顧問證書', 31.5, 82, 36, 'v'],
    ['茲', 80, 37.5, 20], ['聘任為其常年法律顧問', 80, 73, 20, 'wide'], ['倘其權利或法益遭侵害', 80, 95, 20, 'wide'], ['本律師定當依法保障之', 80, 117, 20, 'wide'], ['此證', 80, 138, 20, 'wide'],
    ['聘任', 94, 166, 10], ['期間', 94, 175, 10], ['自', 106, 160.5, 12], ['起', 184, 160.5, 12], ['民國', 113, 169, 10], ['年', 142, 169, 10], ['月', 161, 169, 10], ['日', 177, 169, 10], ['至', 106, 178, 12], ['止', 184, 178, 12],
    ['律師', 99, 212, 24, 'wide'], ['中華民國', 80, 272, 20, 'wide'], ['年', 147, 272, 20], ['月', 169, 272, 20], ['日', 187, 272, 20], ['No', 26, 274, 11],
  ];
  function cardLayout() {
    const L = Store.get('s:cardLayout', null) || {};
    const fields = {};
    Object.entries(CF).forEach(([k, d]) => { fields[k] = Object.assign({ on: true }, d, (L.fields || {})[k] || {}); fields[k].n = d.n; });
    return Object.assign({ size: 'a4', w: 210, h: 297, offX: 0, offY: 0, font: 'kai', pad: true, bold: false }, L, { fields });
  }
  const saveLayout = (L) => Store.set('s:cardLayout', L);
  function cardData(r) {
    const st = S.get();
    return Object.assign({ client: r.client, lawyer: lawyerName(st.lawyer || '').replace(/律師$/, ''), start: r.start, end: r.end, issue: today(), no: '', printed: [] }, r.card || {});
  }
  function cardValues(d, L) {
    const p = (n) => (L.pad ? String(n).padStart(2, '0') : String(n));
    const parts = (s) => (isDate(s) ? s.split('-').map(Number) : null);
    const v = { client: d.client || '', lawyer: d.lawyer || '' };
    [['s', d.start], ['e', d.end], ['i', d.issue]].forEach(([k, s]) => {
      const x = parts(s);
      v[k + 'y'] = x ? String(x[0] - 1911) : ''; v[k + 'm'] = x ? p(x[1]) : ''; v[k + (k === 'i' ? 'd' : 'd')] = x ? p(x[2]) : '';
    });
    v.id = (parts(d.issue) && p(parts(d.issue)[2])) || '';
    return v;
  }
  /* page HTML. mode: 'print' | 'calib' | 'edit' */
  function cardPage(d, L, mode) {
    const V = cardValues(d, L);
    const sx = L.w / 210, sy = L.h / 297;
    const fields = Object.entries(L.fields).filter(([, f]) => f.on).map(([k, f]) => {
      const text = V[k] || (mode === 'print' ? '' : f.n);
      let size = +f.size || 14;
      const chars = [...String(text)].length;
      if (f.maxW && chars) size = Math.min(size, (f.maxW / chars) / 0.3528);
      const x = f.x + L.offX, y = f.y + L.offY;
      return `<span class="cf ${mode === 'edit' ? 'drag' : ''} ${V[k] ? '' : 'ph'}" data-k="${k}" style="left:${x}mm;top:${y}mm;font-size:${size.toFixed(1)}pt;${f.al === 'c' ? 'transform:translate(-50%,-50%)' : 'transform:translateY(-50%)'}">${esc(text)}</span>`
        + (mode === 'calib' ? `<i class="cxh" style="left:${x - 3}mm;top:${y}mm"></i><i class="cxv" style="left:${x}mm;top:${y - 3}mm"></i><small class="cl" style="left:${x + 1}mm;top:${y + 4}mm">${esc(f.n.replace('・', ''))}<br>${+x.toFixed(1)},${+y.toFixed(1)}</small>` : '');
    }).join('');
    let bg = '';
    if (mode === 'edit') {
      const scan = Store.get('s:cardBg', '');
      bg = scan ? `<img class="card-scan" src="${scan}" alt="" style="opacity:${L.scanOp ?? 0.55}">`
        : CARD_SIM.map(([t, x, y, s, kind]) => kind === 'v'
          ? `<span class="sim v" style="left:${x * sx}mm;top:${y * sy}mm;font-size:${s}pt">${t}</span>`
          : `<span class="sim ${kind || ''}" style="left:${x * sx}mm;top:${y * sy}mm;font-size:${s}pt">${t}</span>`).join('')
          + `<i class="sim-line" style="left:${67.5 * sx}mm"></i><i class="sim-emb" style="left:${44 * sx}mm;top:${201 * sy}mm;width:${46 * sx}mm;height:${46 * sx}mm"></i>`;
    }
    if (mode === 'calib') {
      for (let x = 10; x < L.w; x += 10) bg += `<i class="gx" style="left:${x}mm"></i><small class="gl" style="left:${x}mm;top:1mm">${x}</small>`;
      for (let y = 10; y < L.h; y += 10) bg += `<i class="gy" style="top:${y}mm"></i><small class="gl" style="left:1mm;top:${y}mm">${y}</small>`;
    }
    return `<div class="cardp ${mode}" data-w="${Math.round(L.w * 3.7795)}" data-h="${Math.round(L.h * 3.7795)}"style="width:${L.w}mm;height:${L.h}mm;font-family:${CARD_FONTS[L.font][1]};${L.bold ? 'font-weight:700' : ''}">${bg}${fields}</div>`;
  }
  let cardState = null;
  function pageCard(id) {
    const r = DB.get('retainer', id);
    if (!r) return notFound();
    const d = cardData(r); const L = cardLayout();
    cardState = cardState && cardState.id === id ? cardState : { id, sel: 'client' };
    const f = L.fields[cardState.sel];
    setTitle(`公會證書套印：${r.client}`, `<button class="btn" data-act="go" data-h="#/retainer/${r.id}">回顧問</button>
      <button class="btn" data-act="cardCalib">列印校正頁</button>
      <button class="btn primary" data-act="cardPrint">套印列印</button>`);
    return `<div class="cert-ed">
      <div class="ed-meta" id="cardForm">
        <div class="sect"><b>證書資料</b>
          ${F.text('client', '受聘客戶（印在「茲」之後）', d.client)}
          ${F.text('start', '聘任期間：自', d.start, { type: 'date' })}
          ${F.text('end', '聘任期間：至', d.end, { type: 'date' })}
          ${F.text('lawyer', '律師姓名', d.lawyer)}
          ${F.text('issue', '出具日期', d.issue, { type: 'date' })}
          ${F.text('no', '卡紙編號（No，僅記錄不列印）', d.no, { inputmode: 'numeric' })}
          ${d.printed && d.printed.length ? `<div class="small muted">列印紀錄：${d.printed.slice(-5).map((x) => esc(x)).join('、')}</div>` : ''}</div>
        <div class="sect"><b>欄位位置（拖曳預覽中的文字，或在此微調）</b>
          <select id="cfSel">${Object.entries(L.fields).map(([k, x]) => `<option value="${k}" ${k === cardState.sel ? 'selected' : ''}>${x.n}${x.on ? '' : '（不印）'}</option>`).join('')}</select>
          <div class="grid" style="grid-template-columns:1fr 1fr 1fr;gap:6px">
            <label class="f"><span>X（mm）</span><input type="number" step="0.5" data-lf="x" value="${f.x}"></label>
            <label class="f"><span>Y（mm）</span><input type="number" step="0.5" data-lf="y" value="${f.y}"></label>
            <label class="f"><span>字級（pt）</span><input type="number" step="0.5" data-lf="size" value="${f.size}"></label></div>
          <div class="row"><label class="small" style="display:flex;gap:4px;align-items:center"><input type="checkbox" data-lf="on" ${f.on ? 'checked' : ''}>列印此欄</label>
            <select data-lf="al" style="min-height:30px;font-size:13px"><option value="l" ${f.al === 'l' ? 'selected' : ''}>左緣對齊</option><option value="c" ${f.al === 'c' ? 'selected' : ''}>置中對齊</option></select></div>
          <div class="row" style="gap:4px">${[['←', -0.5, 0], ['→', 0.5, 0], ['↑', 0, -0.5], ['↓', 0, 0.5]].map(([t, dx, dy]) => `<button class="btn sm" data-act="cfNudge" data-dx="${dx}" data-dy="${dy}">${t}</button>`).join('')}<span class="small muted">每次 0.5 mm；Mac 可用方向鍵</span></div></div>
        <div class="sect"><b>紙張與整體校正</b>
          ${F.sel('size', '卡紙尺寸', Object.entries(CARD_SIZES).map(([k, v]) => [k, v[0]]), L.size)}
          <div class="grid" style="grid-template-columns:1fr 1fr;gap:6px">
            <label class="f"><span>寬（mm）</span><input type="number" step="0.5" data-lg="w" value="${L.w}"></label>
            <label class="f"><span>高（mm）</span><input type="number" step="0.5" data-lg="h" value="${L.h}"></label>
            <label class="f"><span>整體右移（mm）</span><input type="number" step="0.5" data-lg="offX" value="${L.offX}"></label>
            <label class="f"><span>整體下移（mm）</span><input type="number" step="0.5" data-lg="offY" value="${L.offY}"></label></div>
          ${F.sel('font', '字型', Object.entries(CARD_FONTS).map(([k, v]) => [k, v[0]]), L.font)}
          <label class="small" style="display:flex;gap:4px;align-items:center"><input type="checkbox" data-lg="pad" ${L.pad ? 'checked' : ''}>月、日補零（01、06）</label>
          <label class="small" style="display:flex;gap:4px;align-items:center"><input type="checkbox" data-lg="bold" ${L.bold ? 'checked' : ''}>粗體</label>
          <div class="row"><label class="btn sm">${Store.get('s:cardBg') ? '更換' : '上傳'}卡紙掃描圖（對位用）<input type="file" accept="image/*" data-act="cardBg" hidden></label>
            ${Store.get('s:cardBg') ? `<button class="btn sm" data-act="cardBgDel">移除掃描圖</button><label class="small" style="display:flex;gap:4px;align-items:center">透明度<input type="range" min="0.15" max="1" step="0.05" data-lg="scanOp" value="${L.scanOp ?? 0.55}" style="width:90px"></label>` : ''}</div>
          <button class="btn sm danger" data-act="cardReset">還原預設版面</button>
          <div class="notice">校正步驟：① 上傳卡紙的掃描檔或正面拍照（裁切至卡紙邊緣），將欄位拖到空白處；② 按「列印校正頁」用一般白紙印出，疊在卡紙上對著光檢查；③ 若整批偏移，調整「整體右移／下移」；④ 再以卡紙「套印列印」。列印時紙張大小請選與卡紙相同，縮放選 100%（實際大小）。版面設定所有顧問共用。</div></div>
      </div>
      <div class="ed-pv" id="pv">${cardPage(d, L, 'edit')}</div>
    </div>`;
  }
  function bindCard() {
    const form = $('#cardForm'); if (!form) return;
    const id = cardState.id;
    const redraw = () => { const r = DB.get('retainer', id); $('#pv').innerHTML = cardPage(cardData(r), cardLayout(), 'edit'); markSel(); fitPv(); };
    const markSel = () => $$('#pv .cf').forEach((el) => el.classList.toggle('sel', el.dataset.k === cardState.sel));
    const doSave = () => {
      const r = DB.get('retainer', id); if (!r || !form.isConnected) return;
      const c = cardData(r);
      ['client', 'start', 'end', 'lawyer', 'issue', 'no'].forEach((k) => { const el = form.querySelector(`[name=${k}]`); if (el) c[k] = el.value; });
      r.card = c; DB.put('retainer', r); redraw();
    };
    const save = debounce(doSave, 250);
    form.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.lf) { const L = cardLayout(); const f = L.fields[cardState.sel]; f[t.dataset.lf] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? +t.value : t.value; saveLayout(L); redraw(); return; }
      if (t.dataset.lg) { const L = cardLayout(); L[t.dataset.lg] = t.type === 'checkbox' ? t.checked : +t.value; if (t.dataset.lg === 'w' || t.dataset.lg === 'h') L.size = 'custom'; saveLayout(L); redraw(); return; }
      if (t.name) save();
    });
    form.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'cfSel') { cardState.sel = t.value; render(); return; }
      if (t.dataset.lf === 'al' || t.dataset.lf === 'on') { const L = cardLayout(); L.fields[cardState.sel][t.dataset.lf] = t.type === 'checkbox' ? t.checked : t.value; saveLayout(L); render(); return; }
      if (t.name === 'size' && CARD_SIZES[t.value][1]) { // rescale positions proportionally
        const L = cardLayout(); const [, nw, nh] = CARD_SIZES[t.value];
        const kx = nw / L.w, ky = nh / L.h;
        Object.values(L.fields).forEach((f) => { f.x = Math.round(f.x * kx * 2) / 2; f.y = Math.round(f.y * ky * 2) / 2; if (f.maxW) f.maxW = Math.round(f.maxW * kx); });
        Object.assign(L, { size: t.value, w: nw, h: nh }); saveLayout(L); render(); return;
      }
      if (t.name === 'font') { const L = cardLayout(); L.font = t.value; saveLayout(L); redraw(); return; }
      if (t.name) save();
    });
    // drag fields in the preview
    const pv = $('#pv');
    pv.addEventListener('pointerdown', (e) => {
      const el = e.target.closest('.cf.drag'); if (!el) return;
      e.preventDefault();
      const card = $('.cardp', pv); const rect = card.getBoundingClientRect(); const L = cardLayout();
      const mmX = L.w / rect.width, mmY = L.h / rect.height;
      const k = el.dataset.k; const f = L.fields[k];
      if (cardState.sel !== k) { cardState.sel = k; const s = $('#cfSel'); if (s) s.value = k; markSel(); }
      const x0 = e.clientX, y0 = e.clientY, fx = f.x, fy = f.y;
      el.setPointerCapture(e.pointerId);
      const move = (ev) => {
        f.x = Math.round((fx + (ev.clientX - x0) * mmX) * 2) / 2; f.y = Math.round((fy + (ev.clientY - y0) * mmY) * 2) / 2;
        el.style.left = (f.x + L.offX) + 'mm'; el.style.top = (f.y + L.offY) + 'mm';
      };
      const up = () => {
        el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
        saveLayout(L); render();
      };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
    window.__flushBrief = doSave;
    window.__cardKeys = (e) => {
      if (!$('#cardForm') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!m) return;
      e.preventDefault(); const st = e.shiftKey ? 2 : 0.5;
      cardNudge(m[0] * st, m[1] * st);
    };
    markSel(); fitPv();
  }
  function cardNudge(dx, dy) {
    const L = cardLayout(); const f = L.fields[cardState.sel];
    f.x = Math.round((f.x + dx) * 2) / 2; f.y = Math.round((f.y + dy) * 2) / 2; saveLayout(L);
    const xi = $('[data-lf=x]'), yi = $('[data-lf=y]'); if (xi) xi.value = f.x; if (yi) yi.value = f.y;
    const r = DB.get('retainer', cardState.id); $('#pv').innerHTML = cardPage(cardData(r), L, 'edit'); $$('#pv .cf').forEach((el) => el.classList.toggle('sel', el.dataset.k === cardState.sel)); fitPv();
  }
  function setCardBg(file) {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1400 / Math.max(img.width, img.height));
        const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        Store.set('s:cardBg', cv.toDataURL('image/jpeg', 0.82)); toast('已載入掃描圖'); render();
      };
      img.onerror = () => toast('無法讀取圖片');
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  }
  function printCard(mode) {
    const f = window.__flushBrief; f && f();
    const r = DB.get('retainer', cardState.id); const L = cardLayout(); const d = cardData(r);
    let st = $('#certPage');
    if (!st) { st = document.createElement('style'); st.id = 'certPage'; document.head.appendChild(st); }
    st.textContent = `@page { size: ${L.w}mm ${L.h}mm; margin: 0; }`;
    if (mode === 'print') { d.printed = [...(d.printed || []), `${rocShort(today())}${d.no ? ' No.' + d.no : ''}`].slice(-20); r.card = d; DB.put('retainer', r); }
    printNode(cardPage(d, L, mode));
  }

  /* ================================================================== *
   * retainers (法律顧問)
   * ================================================================== */
  function retainerForm(r = {}) {
    const isNew = !r.id;
    r = Object.assign({ start: today(), end: addDays(addMonths(today(), 12), -1), feeCycle: 'month', quotaCycle: 'month', quotaHours: 5, overRate: S.get().rate }, r);
    setTimeout(() => {
      const f = $('#modal form'); const box = $('#conflictBox'); if (!f || !box) return;
      const run = () => { box.innerHTML = conflictHTML(conflictCheck([{ name: f.client.value, side: 'client' }], { retainerId: r.id })); };
      f.client.addEventListener('input', run); run();
    }, 0);
    formDialog({
      title: isNew ? '新增法律顧問客戶' : '編輯顧問合約', wide: true,
      body: `${F.text('client', '客戶名稱', r.client, { full: true, req: true, ph: '例：○○股份有限公司' })}
        ${F.text('taxId', '統一編號', r.taxId, { inputmode: 'numeric' })}
        ${F.text('contact', '聯絡窗口', r.contact)}
        ${F.text('phone', '電話', r.phone, { type: 'tel' })}
        ${F.text('email', 'Email', r.email, { type: 'email' })}
        ${F.text('address', '地址', r.address, { full: true })}
        ${F.text('start', '合約起日', r.start, { type: 'date' })}
        ${F.text('end', '合約迄日', r.end, { type: 'date' })}
        ${F.text('fee', '顧問費（元）', r.fee, { inputmode: 'numeric' })}
        ${F.sel('feeCycle', '顧問費計收', Object.entries(CYCLE_N), r.feeCycle)}
        ${F.text('quotaHours', '約定服務時數（小時）', r.quotaHours, { type: 'number', step: '0.5', hint: '0 或空白表示不限時數' })}
        ${F.sel('quotaCycle', '時數計算週期', Object.entries(CYCLE_N), r.quotaCycle, { hint: '自合約起日起算，每期重新計算' })}
        ${F.text('overRate', '超時費率（元／時）', r.overRate, { inputmode: 'numeric' })}
        ${F.check('renewed', '已續約／不需到期提醒', r.renewed)}
        ${F.area('scope', '服務範圍', r.scope, { ph: '例：一般法律諮詢、契約審閱每月 5 件、律師函 2 件…' })}
        ${F.area('notes', '備註', r.notes)}
        <div class="full" id="conflictBox" style="grid-column:1/-1"></div>`,
      onSave(d) {
        if (!d.client) { toast('請輸入客戶名稱'); return false; }
        if (!isDate(d.start)) { toast('請輸入合約起日'); return false; }
        Object.assign(r, d, { quotaHours: +d.quotaHours || 0 });
        DB.put('retainer', r); toast('已儲存');
        if (isNew) location.hash = '#/retainer/' + r.id; else render();
      },
      onDelete: isNew ? null : () => { DB.remove('retainer', r.id); location.hash = '#/retainers'; },
    });
  }
  function pageRetainers() {
    setTitle('法律顧問', `<button class="btn primary" data-act="newRet">＋ 新增顧問客戶</button>`);
    const list = DB.all('retainer').sort((a, b) => (a.end || '').localeCompare(b.end || ''));
    const active = list.filter((r) => retStatus(r)[0] !== '已到期'), expired = list.filter((r) => retStatus(r)[0] === '已到期');
    const card = (r) => {
      const [sn, sc] = retStatus(r); const p = currentPeriod(r);
      const used = p ? usedMin(r.id, p.ps, p.pe) : 0;
      return `<div class="card clickable" data-act="go" data-h="#/retainer/${r.id}" style="cursor:pointer">
        <h2>${esc(r.client)}<span class="sp"></span><span class="badge ${sc}">${sn}</span></h2>
        <div class="small muted" style="margin-bottom:8px">${rocShort(r.start)} – ${rocShort(r.end)}　${r.fee ? `顧問費 ${money(r.fee)} 元／${CYCLE_N[r.feeCycle].replace('每', '')}` : ''}</div>
        ${p ? `<div class="small muted" style="margin-bottom:4px">本期（${rocShort(p.ps)}–${rocShort(p.pe)}）</div>${usageBar(used, r.quotaHours)}` : ''}
      </div>`;
    };
    return `${list.length ? '' : '<div class="card empty">尚無顧問客戶。新增後可設定每月／每季／每年約定時數，記錄工時時自動計算已用、剩餘與超時費用。<br><br><button class="btn primary" data-act="newRet">＋ 新增顧問客戶</button></div>'}
      <div class="grid g2">${active.map(card).join('')}</div>
      ${expired.length ? `<div class="group-h" style="margin-top:20px">已到期</div><div class="grid g2">${expired.map(card).join('')}</div>` : ''}`;
  }
  function pageRetainer(id, q) {
    const r = DB.get('retainer', id);
    if (!r) return notFound();
    setTitle(r.client, `<button class="btn" data-act="editRet" data-id="${r.id}">編輯</button>
      <button class="btn" data-act="go" data-h="#/card/${r.id}">公會證書套印</button>
      <button class="btn" data-act="go" data-h="#/cert/${r.id}">顧問證書</button>
      <button class="btn" data-act="newContract" data-ret="${r.id}">顧問契約</button>
      <button class="btn" data-act="timerStart" data-ret="${r.id}">⏱ 開始計時</button>
      <button class="btn primary" data-act="newTime" data-ret="${r.id}">＋ 記錄工時</button>`);
    const ps = periods(r).filter((p) => p.ps <= today()).reverse();
    const sel = q.get('p') || (currentPeriod(r) || {}).ps;
    const P = ps.find((p) => p.ps === sel) || ps[0] || { ps: r.start, pe: r.end };
    const entries = DB.all('time').filter((t) => t.retainerId === id && t.date >= P.ps && t.date <= P.pe).sort((a, b) => b.date.localeCompare(a.date));
    const used = usedMin(id, P.ps, P.pe);
    const over = r.quotaHours ? Math.max(0, used - r.quotaHours * 60) : 0;
    const [sn, sc] = retStatus(r);
    const cases = DB.all('case').filter((c) => c.retainerId === id);
    return `<div class="grid g2">
      <div class="card"><h2>合約資料<span class="sp"></span><span class="badge ${sc}">${sn}</span></h2><dl class="kv">
        <dt>合約期間</dt><dd>${dlabel(r.start)} – ${dlabel(r.end)}</dd>
        <dt>顧問費</dt><dd>${r.fee ? `${money(r.fee)} 元／${CYCLE_N[r.feeCycle].replace('每', '')}` : '—'}</dd>
        <dt>約定時數</dt><dd>${r.quotaHours ? `${CYCLE_N[r.quotaCycle]} ${r.quotaHours} 小時` : '不限'}</dd>
        <dt>超時費率</dt><dd>${r.overRate ? money(r.overRate) + ' 元／時' : '—'}</dd>
        <dt>統一編號</dt><dd>${esc(r.taxId || '—')}</dd>
        <dt>聯絡窗口</dt><dd>${esc(r.contact || '—')} ${r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : ''} ${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}</dd>
        ${r.address ? `<dt>地址</dt><dd>${esc(r.address)}</dd>` : ''}
        ${r.scope ? `<dt>服務範圍</dt><dd style="white-space:pre-wrap">${esc(r.scope)}</dd>` : ''}
        ${r.notes ? `<dt>備註</dt><dd style="white-space:pre-wrap">${esc(r.notes)}</dd>` : ''}
        ${cases.length ? `<dt>相關案件</dt><dd>${cases.map((c) => `<a href="#/case/${c.id}">${esc(c.title)}</a>`).join('、')}</dd>` : ''}
      </dl></div>
      <div class="card"><h2>時數使用<span class="sp"></span>
        ${ps.length > 1 ? `<select data-act="retPeriod" data-id="${id}">${ps.map((p) => `<option value="${p.ps}" ${p.ps === P.ps ? 'selected' : ''}>${rocShort(p.ps)}–${rocShort(p.pe)}</option>`).join('')}</select>` : ''}</h2>
        ${usageBar(used, r.quotaHours)}
        ${over && r.overRate ? `<div class="notice" style="margin-top:10px">本期超時 ${hrs(over)} 小時 × ${money(r.overRate)} 元 ＝ 應另收 <b>${money(over / 60 * r.overRate)}</b> 元</div>` : ''}
        <div class="group-h">各期使用紀錄</div>
        <table class="tbl"><thead><tr><th>期間</th><th class="num">已用</th><th class="num">約定</th><th class="num">超時</th></tr></thead><tbody>
        ${ps.slice(0, 12).map((p) => { const u = usedMin(id, p.ps, p.pe); const o = r.quotaHours ? Math.max(0, u - r.quotaHours * 60) : 0; return `<tr><td>${rocShort(p.ps)}–${rocShort(p.pe)}</td><td class="num">${hrs(u)}</td><td class="num">${r.quotaHours || '—'}</td><td class="num" style="${o ? 'color:var(--red)' : ''}">${o ? hrs(o) : '—'}</td></tr>`; }).join('')}
        </tbody></table></div>
      <div class="card" style="grid-column:1/-1"><h2>本期工時明細（${rocShort(P.ps)}–${rocShort(P.pe)}）<span class="sp"></span>
        <button class="btn sm" data-act="retCsv" data-id="${id}" data-p="${P.ps}">匯出 CSV</button>
        <button class="btn sm" data-act="retReport" data-id="${id}" data-p="${P.ps}">列印時數報表</button></h2>
        ${timeTable(entries, { hideTarget: true })}</div>
    </div>`;
  }
  function retReportHTML(r, P) {
    const entries = DB.all('time').filter((t) => t.retainerId === r.id && t.date >= P.ps && t.date <= P.pe && t.billable !== false).sort((a, b) => a.date.localeCompare(b.date));
    const used = entries.reduce((a, t) => a + (+t.minutes || 0), 0);
    const over = r.quotaHours ? Math.max(0, used - r.quotaHours * 60) : 0;
    const st = S.get();
    return `<div class="report"><h2>法律顧問服務時數報表</h2>
      <div class="meta">客戶：${esc(r.client)}　期間：民國${roc(P.ps)}至${roc(P.pe)}　${esc(st.firm || '')} ${esc(st.lawyer ? st.lawyer + '律師' : '')}</div>
      <table class="tbl"><thead><tr><th>日期</th><th>類別</th><th>工作內容</th><th>承辦</th><th class="num">時數</th></tr></thead><tbody>
      ${entries.map((t) => `<tr><td>${rocShort(t.date)}</td><td>${esc(t.category || '')}</td><td>${esc(t.desc || '')}</td><td>${esc(t.lawyer || '')}</td><td class="num">${hrs(t.minutes)}</td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="4">合計</td><td class="num">${hrs(used)}</td></tr>
      ${r.quotaHours ? `<tr><td colspan="4">約定時數</td><td class="num">${r.quotaHours}</td></tr><tr><td colspan="4">${over ? '超出時數' : '剩餘時數'}</td><td class="num">${hrs(over || r.quotaHours * 60 - used)}</td></tr>` : ''}
      ${over && r.overRate ? `<tr><td colspan="4">超時費用（${money(r.overRate)} 元／時）</td><td class="num">${money(over / 60 * r.overRate)} 元</td></tr>` : ''}
      </tfoot></table></div>`;
  }

  /* ================================================================== *
   * time entries (工時)
   * ================================================================== */
  function timeItem(t) {
    return `<div class="item clickable" data-act="editTime" data-id="${t.id}"><div class="main-col"><div class="t">${esc(t.desc || t.category || '工作')}</div>
      <div class="s">${dlabel(t.date)}　·　${esc(t.category || '')}${t.lawyer ? '　·　' + esc(t.lawyer) : ''}${t.billable === false ? '　·　不計費' : ''}</div></div><b class="pill-num">${hrs(t.minutes)} h</b></div>`;
  }
  function targetName(t) {
    if (t.retainerId) { const r = DB.get('retainer', t.retainerId); return r ? `顧問｜${r.client}` : '（已刪除顧問）'; }
    if (t.caseId) { const c = DB.get('case', t.caseId); return c ? `案件｜${c.title}` : '（已刪除案件）'; }
    return t.client || '—';
  }
  function entryAmount(t) {
    if (t.billable === false) return 0;
    if (t.caseId) { const c = DB.get('case', t.caseId); if (c && c.feeType === '計時') return (+t.minutes / 60) * (+c.hourlyRate || +S.get().rate); }
    if (!t.caseId && !t.retainerId && t.rate) return (+t.minutes / 60) * +t.rate;
    return 0;
  }
  function timeTable(list, { hideTarget } = {}) {
    if (!list.length) return '<div class="empty">沒有工時紀錄</div>';
    const tot = list.reduce((a, t) => a + (+t.minutes || 0), 0);
    const amt = list.reduce((a, t) => a + entryAmount(t), 0);
    return `<div class="scroll-x"><table class="tbl"><thead><tr><th>日期</th>${hideTarget ? '' : '<th>對象</th>'}<th>類別</th><th>內容</th><th>承辦</th><th class="num">時數</th>${amt ? '<th class="num">金額</th>' : ''}</tr></thead><tbody>
      ${list.map((t) => `<tr class="clickable" data-act="editTime" data-id="${t.id}"><td style="white-space:nowrap">${dlabel(t.date)}</td>${hideTarget ? '' : `<td>${esc(targetName(t))}</td>`}<td>${esc(t.category || '')}</td><td>${esc(t.desc || '')}${t.billable === false ? ' <span class="badge">不計費</span>' : ''}</td><td>${esc(t.lawyer || '')}</td><td class="num">${hrs(t.minutes)}</td>${amt ? `<td class="num">${entryAmount(t) ? money(entryAmount(t)) : ''}</td>` : ''}</tr>`).join('')}
      </tbody><tfoot><tr><td colspan="${hideTarget ? 4 : 5}">合計 ${list.length} 筆</td><td class="num">${hrs(tot)}</td>${amt ? `<td class="num">${money(amt)}</td>` : ''}</tr></tfoot></table></div>`;
  }
  function timeForm(t = {}, defaults = {}) {
    const isNew = !t.id; const st = S.get();
    t = Object.assign({ date: today(), minutes: 60, category: '諮詢', lawyer: st.lawyer, billable: true }, defaults, t);
    const target = t.retainerId ? 'r:' + t.retainerId : t.caseId ? 'c:' + t.caseId : '';
    const opts = [['', '（其他／未分類）'], ...DB.all('retainer').map((r) => ['r:' + r.id, `顧問｜${r.client}`]), ...DB.all('case').filter((c) => c.status !== '結案' || 'c:' + c.id === target).map((c) => ['c:' + c.id, `案件｜${c.title}${c.client ? '／' + c.client : ''}`])];
    const form = formDialog({
      title: isNew ? '記錄工時' : '編輯工時',
      body: `${F.text('date', '日期', t.date, { type: 'date' })}
        <label class="f"><span>時數</span><input type="number" name="hours" step="0.05" min="0" value="${hrs(t.minutes)}" inputmode="decimal">
        <span class="quick">${[0.1, 0.25, 0.5, 1, 1.5, 2, 3].map((x) => `<button type="button" class="btn sm" data-h="${x}">${x}</button>`).join('')}</span></label>
        ${F.sel('target', '對象', opts, target, { full: true })}
        ${F.sel('category', '類別', TIME_CATS, t.category)}
        ${F.text('lawyer', '承辦人', t.lawyer)}
        ${F.area('desc', '工作內容', t.desc, { ph: '例：審閱採購合約並提供修改意見' })}
        ${F.text('client', '客戶（未分類時）', t.client)}
        ${F.text('rate', '費率（未分類時，元／時）', t.rate, { inputmode: 'numeric' })}
        ${F.check('billable', '計費／計入顧問時數', t.billable !== false)}`,
      onSave(d) {
        const h = parseFloat(d.hours);
        if (!(h > 0)) { toast('請輸入時數'); return false; }
        const [k, v] = (d.target || ':').split(':');
        Object.assign(t, { date: d.date, minutes: Math.round(h * 60), category: d.category, lawyer: d.lawyer, desc: d.desc, client: d.client, rate: d.rate, billable: d.billable, retainerId: k === 'r' ? v : '', caseId: k === 'c' ? v : '' });
        DB.put('time', t); toast(`已記錄 ${hrs(t.minutes)} 小時`); render();
      },
      onDelete: isNew ? null : () => { DB.remove('time', t.id); render(); },
    });
    $$('.quick button', form).forEach((b) => { b.onclick = () => { form.hours.value = b.dataset.h; }; });
  }
  function pageTime(q) {
    setTitle('工時', `<button class="btn" data-act="timerStart">⏱ 開始計時</button><button class="btn primary" data-act="newTime">＋ 記錄工時</button>`);
    const m = q.get('m') || today().slice(0, 7);
    const who = q.get('who') || '';
    const caseF = q.get('case') || '', retF = q.get('ret') || '';
    let list = DB.all('time').filter((t) => (m === 'all' || t.date.startsWith(m)) && (!who || t.lawyer === who) && (!caseF || t.caseId === caseF) && (!retF || t.retainerId === retF));
    list.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    const lawyers = [...new Set(DB.all('time').map((t) => t.lawyer).filter(Boolean))];
    const tot = list.reduce((a, t) => a + (+t.minutes || 0), 0);
    const bill = list.filter((t) => t.billable !== false).reduce((a, t) => a + (+t.minutes || 0), 0);
    const byTarget = new Map();
    list.forEach((t) => { const k = targetName(t); byTarget.set(k, (byTarget.get(k) || 0) + (+t.minutes || 0)); });
    const top = [...byTarget.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const qs = (o) => '#/time?' + new URLSearchParams(Object.assign({ m, who, case: caseF, ret: retF }, o)).toString();
    window.__timeList = list;
    return `<div class="toolbar">
      <button class="btn sm" data-act="go" data-h="${qs({ m: m === 'all' ? today().slice(0, 7) : addMonths(m + '-01', -1).slice(0, 7) })}">‹</button>
      <input type="month" value="${m === 'all' ? '' : m}" data-act="timeMonth">
      <button class="btn sm" data-act="go" data-h="${qs({ m: m === 'all' ? today().slice(0, 7) : addMonths(m + '-01', 1).slice(0, 7) })}">›</button>
      <button class="btn sm ${m === 'all' ? 'primary' : ''}" data-act="go" data-h="${qs({ m: 'all' })}">全部期間</button>
      ${lawyers.length > 1 ? `<select data-act="timeWho"><option value="">全部承辦人</option>${lawyers.map((l) => `<option ${l === who ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : ''}
      ${caseF || retF ? `<span class="badge b-hearing">${esc(caseF ? caseName(caseF) : (DB.get('retainer', retF) || {}).client)}</span><button class="link small" data-act="go" data-h="${qs({ case: '', ret: '' })}">清除篩選</button>` : ''}
      <span class="sp"></span><button class="btn sm" data-act="timeCsv">匯出 CSV</button></div>
      <div class="grid g4" style="margin-bottom:16px">
        <div class="card stat"><b>${hrs(tot)}</b><span>總時數</span></div>
        <div class="card stat"><b>${hrs(bill)}</b><span>可計費時數</span></div>
        <div class="card stat"><b>${list.length}</b><span>筆數</span></div>
        <div class="card stat"><b>${money(list.reduce((a, t) => a + entryAmount(t), 0))}</b><span>計時案件應收（元）</span></div>
      </div>
      <div class="grid" style="grid-template-columns:minmax(0,1fr)">
      ${top.length ? `<div class="card"><h2>依對象統計</h2><table class="tbl"><tbody>${top.map(([k, v]) => `<tr><td>${esc(k)}</td><td style="width:45%"><div class="bar"><i style="width:${(v / top[0][1] * 100).toFixed(1)}%;background:var(--accent-2)"></i></div></td><td class="num">${hrs(v)} h</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="card">${timeTable(list)}</div></div>`;
  }
  function timeCsv(list, name) {
    const rows = [['日期', '對象', '類別', '工作內容', '承辦人', '時數', '計費', '金額']];
    list.forEach((t) => rows.push([t.date, targetName(t), t.category, t.desc, t.lawyer, hrs(t.minutes), t.billable === false ? '否' : '是', Math.round(entryAmount(t)) || '']));
    download(name + '.csv', csv(rows), 'text/csv');
  }

  /* ---------- running timer ---------- */
  function timerGet() { return Store.get('s:timer', null); }
  function timerStart(o) {
    if (timerGet()) { toast('已有計時進行中'); return; }
    Store.set('s:timer', Object.assign({ start: Date.now() }, o));
    drawTimer(); toast('開始計時');
  }
  function timerStop() {
    const t = timerGet(); if (!t) return;
    Store.del('s:timer');
    const unit = +S.get().unit || 1;
    let min = Math.max(unit, Math.ceil((Date.now() - t.start) / 60000 / unit) * unit);
    drawTimer();
    timeForm({}, { minutes: min, caseId: t.caseId || '', retainerId: t.retainerId || '', date: today() });
  }
  function drawTimer() {
    const t = timerGet();
    const el = $('#timer');
    let fl = $('#timerFloat');
    if (!t) { el.innerHTML = ''; if (fl) fl.remove(); return; }
    const s = Math.floor((Date.now() - t.start) / 1000);
    const clock = `${Math.floor(s / 3600)}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`;
    const what = t.retainerId ? (DB.get('retainer', t.retainerId) || {}).client : t.caseId ? caseName(t.caseId) : '未分類';
    el.innerHTML = `<div class="tw"><span class="small muted">計時中</span><span class="clock">${clock}</span><span class="what">${esc(what || '')}</span><button class="btn sm primary" data-act="timerStop">停止並記錄</button></div>`;
    if (!fl) { fl = document.createElement('button'); fl.id = 'timerFloat'; fl.className = 'timer-float'; fl.dataset.act = 'timerStop'; document.body.appendChild(fl); }
    fl.textContent = `⏱ ${clock} 停止`;
  }

  /* ================================================================== *
   * dashboard, calendar, calc, settings, search
   * ================================================================== */
  function pageDash() {
    setTitle('總覽', `<button class="btn" data-act="newEv">＋ 期日</button><button class="btn" data-act="newTime">＋ 工時</button><button class="btn primary" data-act="newCase">＋ 案件</button>`);
    const t = today(); const ev = allEvents().filter((e) => !e.done && e.date).sort(evSort);
    const overdue = ev.filter((e) => e.date < t && ['deadline', 'todo'].includes(e.type));
    const todays = ev.filter((e) => e.date === t);
    const soon = ev.filter((e) => e.date > t && e.date <= addDays(t, 14));
    const undated = DB.all('event').filter((e) => !e.done && !e.date && e.type === 'todo');
    const activeCases = DB.all('case').filter((c) => c.status === '進行中').length;
    const monthMin = DB.all('time').filter((x) => x.date.startsWith(t.slice(0, 7))).reduce((a, x) => a + (+x.minutes || 0), 0);
    const rets = DB.all('retainer').filter((r) => retStatus(r)[0] !== '已到期');
    const retWarn = rets.map((r) => { const p = currentPeriod(r); return { r, p, used: p ? usedMin(r.id, p.ps, p.pe) : 0 }; })
      .filter((x) => (x.r.quotaHours && x.used >= x.r.quotaHours * 60 * 0.8) || retStatus(x.r)[1] === 'b-warn');
    const drafts = DB.all('brief').filter((b) => b.status === 'draft').sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5);
    const empty = !DB.all('case').length && !DB.all('retainer').length;
    const grouped = (arr) => { let last = ''; return arr.map((e) => { const h = e.date !== last ? `<div class="group-h">${dlabel(e.date)}${e.date === addDays(t, 1) ? '・明天' : ''}</div>` : ''; last = e.date; return h + evItem(e, { showDate: false }); }).join(''); };
    return `${empty ? `<div class="card" style="margin-bottom:16px"><h2>歡迎使用律師案件簿</h2><p class="muted" style="margin:0 0 12px">資料只存在這台裝置。可先載入範例資料看看各功能，之後在「設定」清除即可。</p><div class="row"><button class="btn primary" data-act="newCase">＋ 新增第一件案件</button><button class="btn" data-act="sample">載入範例資料</button></div></div>` : ''}
      <div class="grid g4" style="margin-bottom:16px">
        <a class="card stat ${overdue.length ? 'warn' : ''}" href="#/cal"><b>${overdue.length}</b><span>逾期未完成</span></a>
        <a class="card stat" href="#/cal"><b>${todays.length}</b><span>今日期日</span></a>
        <a class="card stat" href="#/cal"><b>${soon.length}</b><span>未來 14 日</span></a>
        <a class="card stat" href="#/cases"><b>${activeCases}</b><span>進行中案件</span></a>
        <a class="card stat" href="#/time"><b>${hrs(monthMin)}</b><span>本月工時（小時）</span></a>
      </div>
      <div class="grid g2">
        <div class="card"><h2>期日・期限<span class="sp"></span><a class="small" href="#/cal">行事曆 →</a></h2>
          ${overdue.length ? `<div class="group-h red">逾期</div><div class="list">${overdue.map((e) => evItem(e)).join('')}</div>` : ''}
          <div class="group-h">今天 ${dlabel(t)}</div><div class="list">${todays.map((e) => evItem(e, { showDate: false })).join('') || '<div class="small muted" style="padding:6px 4px">今天沒有排定事項</div>'}</div>
          <div class="list">${grouped(soon)}</div>
          ${undated.length ? `<div class="group-h">未排日期的待辦</div><div class="list">${undated.map((e) => evItem(e)).join('')}</div>` : ''}
        </div>
        <div class="grid" style="align-content:start">
          <div class="card"><h2>法律顧問時數提醒<span class="sp"></span><a class="small" href="#/retainers">全部 →</a></h2>
            ${retWarn.length ? retWarn.map((x) => `<div class="item clickable" data-act="go" data-h="#/retainer/${x.r.id}"><div class="main-col"><div class="t">${esc(x.r.client)} <span class="badge ${retStatus(x.r)[1]}">${retStatus(x.r)[0]}</span></div>${x.p ? usageBar(x.used, x.r.quotaHours) : ''}</div></div>`).join('') : `<div class="small muted">${rets.length ? `${rets.length} 位顧問客戶，時數皆在約定範圍內。` : '尚無顧問客戶。'}</div>`}
          </div>
          <div class="card"><h2>草稿書狀<span class="sp"></span><a class="small" href="#/briefs">全部 →</a></h2>
            <div class="list">${drafts.map(briefItem).join('') || '<div class="small muted">沒有草稿</div>'}</div></div>
        </div>
      </div>`;
  }

  function pageCal(q) {
    const t = today();
    const sel = isDate(q.get('d')) ? q.get('d') : t;
    const ym = q.get('m') || sel.slice(0, 7);
    setTitle('行事曆', `${gState().calId ? '<button class="btn" data-act="gSync">⟳ Google 同步</button>' : ''}${icsImportBtn()}<button class="btn" data-act="icsAll">匯出到行事曆</button><button class="btn primary" data-act="newEv" data-date="${sel}">＋ 新增</button>`);
    const first = ym + '-01';
    const gridStart = addDays(first, -dow(first));
    const H = holidayMap(), W = workdaySet();
    const evs = allEvents().filter((e) => e.date);
    const byDate = new Map();
    evs.forEach((e) => { if (!byDate.has(e.date)) byDate.set(e.date, []); byDate.get(e.date).push(e); });
    const colors = { hearing: 'var(--accent-soft);color:var(--accent-2)', deadline: 'var(--red-soft);color:var(--red)', meeting: 'var(--teal-soft);color:var(--teal)', todo: 'var(--amber-soft);color:var(--amber)', renew: 'var(--violet-soft);color:var(--violet)', other: 'var(--line-2)' };
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const d = addDays(gridStart, i);
      if (i === 35 && d.slice(0, 7) !== ym) break;
      const list = (byDate.get(d) || []).sort(evSort);
      const rest = restInfo(d, H, W);
      cells += `<div class="d ${d.slice(0, 7) !== ym ? 'out' : ''} ${d === t ? 'today' : ''} ${d === sel ? 'sel' : ''} ${rest ? 'rest' : ''}" data-act="go" data-h="#/cal?m=${ym}&d=${d}">
        <div class="n"><b>${+d.slice(8)}</b>${H.has(d) ? `<span class="hn">${esc(H.get(d))}</span>` : ''}</div>
        ${list.slice(0, 3).map((e) => `<div class="chip" style="background:${colors[e.type] || colors.other};${e.done ? 'opacity:.5;text-decoration:line-through' : ''}">${e.time ? e.time + ' ' : ''}${esc(e.title)}</div>`).join('')}
        ${list.length > 3 ? `<div class="more">另 ${list.length - 3} 筆</div>` : ''}</div>`;
    }
    const [y, m] = ym.split('-').map(Number);
    const dayList = (byDate.get(sel) || []).sort(evSort);
    const upcoming = evs.filter((e) => !e.done && e.date > sel).sort(evSort).slice(0, 8);
    return `<div class="cal-wrap"><div class="card">
        <div class="toolbar"><button class="btn sm" data-act="go" data-h="#/cal?m=${addMonths(first, -1).slice(0, 7)}&d=${sel}">‹</button>
        <b style="font-size:18px">${y - 1911} 年 ${m} 月</b><span class="muted small">（${y}）</span>
        <button class="btn sm" data-act="go" data-h="#/cal?m=${addMonths(first, 1).slice(0, 7)}&d=${sel}">›</button>
        <button class="btn sm" data-act="go" data-h="#/cal">今天</button></div>
        <div class="cal">${[...WD].map((w) => `<div class="dh">${w}</div>`).join('')}${cells}</div></div>
      <div class="card"><h2>${dlabel(sel)}${restInfo(sel, H, W) ? `<span class="badge b-deadline">${esc(restInfo(sel, H, W))}</span>` : ''}<span class="sp"></span><button class="btn sm primary" data-act="newEv" data-date="${sel}">＋</button></h2>
        <div class="list">${dayList.map((e) => evItem(e, { showDate: false })).join('') || '<div class="small muted">沒有排定事項</div>'}</div>
        ${upcoming.length ? `<div class="group-h">之後</div><div class="list">${upcoming.map((e) => evItem(e)).join('')}</div>` : ''}</div></div>`;
  }

  let calcState = { rule: 'civ_appeal', base: today(), days: 20, serve: 'normal', travel: 0, caseId: '' };
  let feeState = { kind: 'first', amount: '', raise: true, labor: false };
  function pageCalc(q) {
    setTitle('期限計算・裁判費');
    if (q.get('case')) calcState.caseId = q.get('case');
    const r = ruleOf(calcState.rule);
    const unit = r.u || 'd';
    const res = isDate(calcState.base) ? computeDeadline({ ...calcState, unit, plain: r.plain, baseLabel: r.b }) : null;
    const groups = [...new Set(RULES.map((x) => x.g))];
    const ruleSel = `<label class="f full"><span>期間種類</span><select name="rule">${groups.map((g) => `<optgroup label="${g}">${RULES.filter((x) => x.g === g).map((x) => `<option value="${x.k}" ${x.k === r.k ? 'selected' : ''}>${esc(x.n)}${isCustomRule(x) ? '' : `（${x.d}${x.u === 'm' ? '個月' : '日'}）`}</option>`).join('')}</optgroup>`).join('')}</select>${r.law ? `<span class="hint">${esc(r.law)}${r.note ? '：' + esc(r.note) : ''}</span>` : ''}</label>`;
    const fr = courtFee(feeState); const fk = FEE_KINDS.find((x) => x[0] === feeState.kind) || FEE_KINDS[0];
    const needAmt = ['first', 'appeal', 'mediation', 'promissory'].includes(feeState.kind);
    return `<div class="grid g2"><div class="card"><h2>法定期間計算</h2>
      <div class="grid" style="grid-template-columns:1fr 1fr;gap:12px" id="calcForm">
        ${ruleSel}
        ${F.text('base', r.b || '送達日／起算基準日', calcState.base, { type: 'date' })}
        ${F.text('days', unit === 'm' ? '期間（月）' : '期間（日）', calcState.days, { type: 'number' })}
        ${r.plain ? '' : F.sel('serve', '送達方式', Object.entries(SERVE).map(([k, v]) => [k, v[1] ? `${v[0]}（經${v[1]}日生效）` : `${v[0]}（當日生效）`]), calcState.serve)}
        ${F.text('travel', '在途期間（日）', calcState.travel, { type: 'number', hint: '依「法院訴訟當事人在途期間標準」；有住居法院所在地之訴訟代理人者通常不加計' })}
        ${F.sel('caseId', '加入案件', caseOpts('（不指定）'), calcState.caseId, { full: true })}
      </div>
      <div class="notice" style="margin-top:14px">依民法第120條第2項（始日不算入）、第121條（以月定期間）及第122條（末日為星期六、日、紀念日或其他休息日，以其次日代之）計算。國定假日以「設定」中的假日表為準（已內建 2025–2027 年），颱風停班請自行加入。本工具僅供參考，請自行確認。</div>
    </div>
    <div class="card"><h2>計算結果</h2>${res ? `<div class="muted small">${esc(r.n)}期間屆滿日</div>
      <div class="result-big">${roc(res.end)}（星期${WD[dow(res.end)]}）</div>
      <div class="small muted">西元 ${res.end}　距今 ${diffDays(today(), res.end)} 日</div>
      <ol class="steps">${res.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
      ${res.warn.map((w) => `<div class="notice bad small">${esc(w)}</div>`).join('')}
      <div class="row" style="margin-top:14px"><button class="btn primary" data-act="calcAdd">加入期日（期限）</button></div>` : '<div class="empty">請輸入起算日</div>'}</div>
    <div class="card"><h2>裁判費試算</h2>
      <div class="grid" style="grid-template-columns:1fr 1fr;gap:12px" id="feeForm">
        ${F.sel('kind', '種類', FEE_KINDS.map((x) => [x[0], x[1]]), feeState.kind, { full: true, hint: fk[2] })}
        ${needAmt ? F.text('amount', '訴訟標的金額或價額（元）', feeState.amount, { inputmode: 'numeric', full: true }) : ''}
        ${['first', 'appeal'].includes(feeState.kind) ? F.check('raise', '依臺灣高等法院提高徵收額數標準（每萬元加徵十分之一）', feeState.raise) : ''}
        ${['first', 'appeal', 'nonprop', 'nonprop_appeal'].includes(feeState.kind) ? F.check('labor', '勞動事件法第12條：勞工就僱傭關係、工資、退休金、資遣費起訴／上訴（暫免三分之二）', feeState.labor) : ''}
      </div>
      <div class="result-big" style="margin-top:12px">新臺幣 ${fr.fee.toLocaleString()} 元</div>
      <ol class="steps">${fr.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
      <div class="notice small">以一造請求之標的合併計算；因定期給付涉訟者，依民事訴訟法第77條之10（勞動事件法第11條：工資等以權利存續期間計算，最多5年）核定標的價額。試算結果僅供參考，以法院核定為準。</div>
    </div></div>`;
  }
  function bindCalc() {
    const f = $('#calcForm');
    if (f) f.addEventListener('change', (e) => {
      const el = e.target; const n = el.name;
      if (n === 'rule') { const r = ruleOf(el.value); calcState.rule = el.value; calcState.days = r.d; if (r.plain) calcState.serve = 'normal'; }
      else if (n) calcState[n] = el.type === 'number' ? (+el.value || 0) : el.value;
      render();
    });
    const g = $('#feeForm');
    if (g) {
      g.addEventListener('change', (e) => { const el = e.target; if (!el.name) return; feeState[el.name] = el.type === 'checkbox' ? el.checked : el.value; render(); });
      const a = g.querySelector('[name=amount]');
      if (a) a.addEventListener('input', () => { feeState.amount = a.value.replace(/[^\d]/g, ''); const fr = courtFee(feeState); const big = g.parentNode.querySelector('.result-big'); big.textContent = `新臺幣 ${fr.fee.toLocaleString()} 元`; g.parentNode.querySelector('.steps').innerHTML = fr.steps.map((x) => `<li>${esc(x)}</li>`).join(''); });
    }
  }

  function pageSettings() {
    setTitle('設定');
    const s = S.get();
    const counts = ['case', 'event', 'brief', 'retainer', 'time'].map((k) => DB.all(k).length);
    return `<div class="grid g2">
      <div class="card"><h2>事務所與預設值</h2><form data-form="settings" class="grid" style="grid-template-columns:1fr 1fr;gap:12px">
        ${F.text('firm', '事務所名稱', s.firm)}
        ${F.text('lawyer', '律師姓名（預設承辦人）', s.lawyer)}
        ${F.text('firmAddr', '事務所地址（律師函寄件地址）', s.firmAddr, { full: true })}
        ${F.text('firmTel', '事務所電話', s.firmTel)}
        ${F.text('certPrefix', '顧問證書字號字軌', s.certPrefix || '律顧', { hint: '例：律顧 →「律顧字第115001號」' })}
        ${F.text('rate', '預設時薪（元）', s.rate, { inputmode: 'numeric' })}
        ${F.sel('unit', '計時器進位單位', [[1, '1 分鐘'], [6, '6 分鐘（0.1 小時）'], [15, '15 分鐘'], [30, '30 分鐘']], s.unit)}
        ${F.text('remindDays', '期日預設提前提醒（日）', s.remindDays, { type: 'number' })}
        ${F.sel('evPrefix', '預設證物編號', ['原證', '被證', '上證', '告證', '附件'], s.evPrefix)}
        ${F.sel('theme', '外觀', [['auto', '跟隨系統'], ['light', '淺色'], ['dark', '深色']], s.theme)}
        <div class="f full"><button class="btn primary" style="justify-self:start">儲存</button></div></form></div>
      <div class="card"><h2>資料備份與同步</h2>
        <p class="small muted" style="margin-top:0">資料只存在這台裝置的瀏覽器中（目前：${counts[0]} 件案件、${counts[1]} 筆期日、${counts[2]} 份書狀、${counts[3]} 位顧問、${counts[4]} 筆工時）。<br>
        在 iPad 與 Mac 之間搬移資料：在一台「匯出備份」存到 iCloud Drive，另一台「匯入（合併）」，會依每筆資料的最後修改時間合併。</p>
        <div class="row"><button class="btn primary" data-act="backup">匯出備份</button>
        <label class="btn">匯入（合併）<input type="file" accept=".json,application/json" data-act="restore" hidden></label>
        <button class="btn" data-act="icsAll">匯出期日到行事曆</button>${icsImportBtn()}</div>
        <div class="row" style="margin-top:12px"><button class="btn" data-act="sample">載入範例資料</button><button class="btn danger" data-act="wipe">清除全部資料</button></div>
        <p class="small muted">儲存方式：${Store.mode === 'idb' ? 'IndexedDB' : Store.mode === 'ls' ? 'localStorage' : '僅記憶體（無法保存！）'}</p></div>
      ${gsyncCard()}
      <div class="card"><h2>國定假日・休息日</h2><p class="small muted" style="margin-top:0">期限計算與行事曆使用。每行一筆：<code>YYYY-MM-DD 名稱</code>。星期六、日自動視為休息日。颱風停班可自行加入。已預載 2025–2027 年（請依人事行政總處公告核對；表中沒有的年度會自動以內建資料補上）。</p>
        <textarea id="holidays" rows="12" style="width:100%;font-family:ui-monospace,Menlo,monospace;font-size:13px">${esc(s.holidays)}</textarea>
        <p class="small muted">補行上班日（週末但需上班，每行一個日期）：</p>
        <textarea id="workdays" rows="2" style="width:100%;font-family:ui-monospace,Menlo,monospace;font-size:13px">${esc(s.workdays)}</textarea>
        <div class="row" style="margin-top:8px"><button class="btn primary" data-act="saveHol">儲存假日</button><button class="btn" data-act="resetHol">還原預設</button></div></div>
      <div class="card"><h2>安裝到 iPad／Mac</h2><div class="small" style="line-height:1.8">
        <b>iPad</b>：用 Safari 開啟本頁 → 分享 → 加入主畫面。之後從主畫面開啟為全螢幕 App，可離線使用。<br>
        <b>Mac</b>：Safari（macOS Sonoma 以上）→ 檔案 → 加入 Dock；或 Chrome → 網址列右側「安裝」。<br>
        <b>Google 日曆／iPhone</b>：在上方「Google 日曆・iPhone 行事曆同步」設定後即自動雙向同步。<br>
        <b>.ics 檔案</b>：「匯出到行事曆」把期日連同提醒加入 Apple 行事曆／Google 日曆；在行事曆中移動過的事件，或個人行程，可從行事曆匯出 .ics 後按「從行事曆匯入」帶回本 App（Mac 行事曆：檔案 → 匯出；Google 日曆：設定 → 匯入與匯出 → 匯出）。<br>
        <b>快速鍵（Mac）</b>：⌘K 搜尋、⌘S 儲存書狀、⌘P 列印書狀。<br>
        <a class="btn" style="margin-top:10px" href="manual.html">📖 開啟完整使用說明書</a></div></div>
    </div>`;
  }

  function pageSearch(q) {
    const term = (q.get('q') || '').trim();
    setTitle(`搜尋：${term}`);
    if (!term) return '<div class="empty">請輸入關鍵字</div>';
    const T = term.toLowerCase();
    const hit = (...xs) => xs.some((x) => String(x || '').toLowerCase().includes(T));
    const cases = DB.all('case').filter((c) => hit(c.title, c.client, c.opponent, c.court, caseNo(c), c.caseWord + c.caseNum, c.notes, c.judge, c.opponentLawyer));
    const briefs = DB.all('brief').filter((b) => hit(b.title, b.body, b.intro, b.caseNoText, ...(b.parties || []).map((p) => p.name)));
    const evs = DB.all('event').filter((e) => hit(e.title, e.notes, e.location, e.basis)).sort(evSort);
    const rets = DB.all('retainer').filter((r) => hit(r.client, r.contact, r.taxId, r.scope, r.notes));
    const times = DB.all('time').filter((t) => hit(t.desc, t.client, t.category)).sort((a, b) => b.date.localeCompare(a.date));
    const logs = DB.all('log').filter((l) => hit(l.text));
    const contracts = DB.all('contract').filter((x) => hit(x.title, x.body, x.intro, ...(x.parties || []).map((y) => y.name)));
    const letters = DB.all('letter').filter((L) => hit(L.title, L.body, L.subject, L.postNo, ...['senders', 'receivers', 'cc'].flatMap((k) => (L[k] || []).map((x) => x.name))));
    const sec = (n, arr, f) => arr.length ? `<div class="card"><h2>${n}<span class="badge">${arr.length}</span></h2><div class="list">${arr.slice(0, 30).map(f).join('')}</div></div>` : '';
    const total = cases.length + briefs.length + evs.length + rets.length + times.length + logs.length + letters.length + contracts.length;
    return total ? `<div class="grid g2">
      ${sec('案件', cases, (c) => `<div class="item clickable" data-act="go" data-h="#/case/${c.id}"><div class="main-col"><div class="t">${esc(c.title)}</div><div class="s">${esc([c.client, c.court, caseNo(c)].filter(Boolean).join('　·　'))}</div></div></div>`)}
      ${sec('法律顧問', rets, (r) => `<div class="item clickable" data-act="go" data-h="#/retainer/${r.id}"><div class="main-col"><div class="t">${esc(r.client)}</div></div></div>`)}
      ${sec('書狀', briefs, briefItem)}
      ${sec('存證信函・律師函', letters, letterItem)}
      ${sec('契約', contracts, contractItem)}
      ${sec('期日', evs, (e) => evItem(e))}
      ${sec('工時', times, timeItem)}
      ${sec('進度紀錄', logs, (l) => `<div class="item clickable" data-act="go" data-h="#/case/${l.caseId}"><div class="main-col"><div class="t">${esc(l.text)}</div><div class="s">${dlabel(l.date)}　${esc(caseName(l.caseId))}</div></div></div>`)}
      </div>` : `<div class="empty">找不到「${esc(term)}」</div>`;
  }

  function pageMore() {
    setTitle('更多');
    const it = (h, n, p) => `<a class="card" href="${h}"><svg viewBox="0 0 24 24">${p}</svg>${n}</a>`;
    return `<div class="more-grid">
      ${it('#/time', '工時', '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M10 2h4"/>')}
      ${it('#/letters', '存證信函', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>')}
      ${it('#/contracts', '契約', '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>')}
      ${it('#/calc', '期限計算', '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2"/>')}
      ${it('#/settings', '設定・備份', '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>')}
      ${it('manual.html', '使用說明', '<path d="M4 4.5A1.5 1.5 0 015.5 3H20v16H5.5A1.5 1.5 0 004 20.5z"/><path d="M4 20.5A1.5 1.5 0 005.5 22H20v-3M8 7h8M8 11h6"/>')}
    </div>`;
  }
  const notFound = () => { setTitle('找不到'); return '<div class="empty">找不到這筆資料，可能已被刪除。<br><br><a href="#/">回總覽</a></div>'; };

  /* ================================================================== *
   * backup / sample data
   * ================================================================== */
  function backup() {
    const data = {};
    Store.keys('r:').forEach((k) => { data[k] = Store.get(k); });
    data['s:settings'] = Store.get('s:settings', {});
    if (Store.get('s:seal')) data['s:seal'] = Store.get('s:seal');
    if (Store.get('s:cardLayout')) data['s:cardLayout'] = Store.get('s:cardLayout');
    const out = { app: 'casebook', version: 1, exportedAt: new Date().toISOString(), data };
    const n = new Date();
    download(`案件簿備份-${n.getFullYear()}${pad2(n.getMonth() + 1)}${pad2(n.getDate())}-${pad2(n.getHours())}${pad2(n.getMinutes())}.json`, JSON.stringify(out), 'application/json');
    Store.set('s:lastBackup', Date.now());
  }
  async function restore(file) {
    try {
      const j = JSON.parse(await file.text());
      if (j.app !== 'casebook' || !j.data) throw new Error('不是案件簿的備份檔');
      let add = 0, upd = 0;
      Object.entries(j.data).forEach(([k, v]) => {
        if (k.startsWith('r:')) {
          const cur = Store.get(k);
          if (!cur) { Store.set(k, v); add++; } else if ((v.updatedAt || 0) > (cur.updatedAt || 0)) { Store.set(k, v); upd++; }
        } else if (k === 's:seal' || k === 's:cardLayout') {
          if (!Store.get(k)) Store.set(k, v);
        } else if (k === 's:settings') {
          const cur = Store.get(k, {});
          if (!cur.updatedAt || (v.updatedAt || 0) > cur.updatedAt) Store.set(k, v);
        }
      });
      applyTheme(); toast(`匯入完成：新增 ${add} 筆、更新 ${upd} 筆`); render();
    } catch (e) { toast('匯入失敗：' + e.message); }
  }
  function sample() {
    const t = today(); const st = S.get();
    const lawyer = st.lawyer || '陳律師';
    const c1 = DB.put('case', { title: '請求給付資遣費等', kind: '勞動', stage: '第一審', status: '進行中', client: '林○○', clientRole: '原告', opponent: '○○科技股份有限公司', opponentLawyer: '黃○○律師', court: '臺灣臺北地方法院', division: '勞動庭 和股', caseYear: String(+t.slice(0, 4) - 1911), caseWord: '勞訴', caseNum: '158', judge: '', ourLawyer: lawyer, amount: '856000', receivedDate: addDays(t, -60), feeType: '按件', fee: '80000', notes: '委任人主張公司違法解僱，請求資遣費、預告工資及特休未休工資。' });
    const c2 = DB.put('case', { title: '詐欺', kind: '刑事', stage: '偵查', status: '進行中', client: '張○○', clientRole: '告訴人', opponent: '吳○○', court: '臺灣新北地方檢察署', division: '', caseYear: String(+t.slice(0, 4) - 1911), caseWord: '偵', caseNum: '3021', ourLawyer: lawyer, receivedDate: addDays(t, -20), feeType: '計時', hourlyRate: '5000' });
    const c3 = DB.put('case', { title: '請求返還借款', kind: '民事', stage: '第二審', status: '進行中', client: '王○○', clientRole: '被上訴人', opponent: '李○○', court: '臺灣高等法院', division: '民事庭 宙股', caseYear: String(+t.slice(0, 4) - 1911), caseWord: '上', caseNum: '412', ourLawyer: lawyer, amount: '1200000', receivedDate: addDays(t, -120), feeType: '按件', fee: '120000' });
    DB.put('event', { type: 'hearing', caseId: c1.id, title: '言詞辯論', date: addDays(t, 3), time: '10:30', location: '第5法庭', remind: 3 });
    DB.put('event', { type: 'deadline', caseId: c1.id, title: '提出準備(二)狀', date: addDays(t, 1), remind: 2, basis: '審判長諭知 10 日內陳報' });
    DB.put('event', { type: 'hearing', caseId: c3.id, title: '準備程序', date: addDays(t, 9), time: '14:00', location: '第21法庭', remind: 3 });
    const r = computeDeadline({ base: addDays(t, -5), days: 10, deposit: false, travel: 0 });
    DB.put('event', { type: 'deadline', caseId: c2.id, title: '聲請再議期間屆滿', date: r.end, remind: 3, basis: '刑事訴訟法第256條（10日）' });
    DB.put('event', { type: 'todo', caseId: c2.id, title: '整理 LINE 對話截圖作為告證', date: addDays(t, -1) });
    DB.put('event', { type: 'meeting', caseId: c1.id, title: '與委任人討論和解方案', date: addDays(t, 6), time: '16:00', location: '事務所' });
    DB.put('log', { caseId: c1.id, date: addDays(t, -10), text: '收受被告答辯狀，主張係依勞基法第11條第5款資遣。' });
    DB.put('log', { caseId: c1.id, date: addDays(t, -40), text: '起訴狀遞狀。' });
    const b = makeBrief('civ_prep', c1.id);
    b.title = '民事準備(二)狀';
    b.body = '一、被告主張原告「對於所擔任之工作確不能勝任」，顯無理由：\n（一）按勞動基準法第11條第5款規定……雇主須已使用勞動基準法所賦予之各種手段，仍無法改善，始得終止勞動契約（最高法院96年度台上字第2630號判決意旨參照）。\n（二）原告任職期間考核均為甲等（原證5），被告從未提供輔導或調職機會（原證6）。\n二、原告請求特休未休工資部分：\n1.原告113年度尚有特休12日未休（原證7）。\n2.依勞動基準法第38條第4項，被告應發給工資。\n三、綜上，懇請　鈞院鑒核，賜判決如原告訴之聲明，以維權益。';
    b.evidences = { 原證5: '原告歷年考核表影本', 原證6: '電子郵件往來紀錄影本', 原證7: '出勤及特休紀錄' };
    DB.put('brief', b);
    const lt = makeLetter('rent', '');
    Object.assign(lt, { title: '催告租金並終止租約（○○路房屋）', senders: [{ name: '趙○○', addr: '臺北市大安區○○路○段○號○樓' }], receivers: [{ name: '錢○○', addr: '新北市板橋區○○街○號' }],
      body: '一、緣台端向本人承租坐落新北市板橋區○○街○號三樓之房屋，約定每月租金新臺幣（下同）18,000元，詎台端自民國115年9月起即未給付租金，迄今積欠3個月，計54,000元，遲付租金總額已達二個月之租額。\n二、爰依民法第440條第1項、第2項規定，以本函催告台端於函到7日內給付積欠租金，如逾期未付，即以本函為終止租賃契約之意思表示，不另通知，台端應即遷讓返還房屋，並給付相當於租金之不當得利，以維權益。' });
    DB.put('letter', lt);
    const ret = DB.put('retainer', { client: '○○國際股份有限公司', taxId: '12345678', contact: '法務 周小姐', phone: '02-2345-6789', start: addMonths(t, -5).slice(0, 8) + '01', end: addDays(addMonths(addMonths(t, -5).slice(0, 8) + '01', 12), -1), fee: '30000', feeCycle: 'month', quotaHours: 5, quotaCycle: 'month', overRate: '6000', scope: '一般法律諮詢、契約審閱、勞資爭議處理' });
    const ret2 = DB.put('retainer', { client: '○○診所', start: addMonths(t, -11), end: addDays(t, 20), fee: '120000', feeCycle: 'year', quotaHours: 20, quotaCycle: 'year', overRate: '5000' });
    const items = [[-1, 90, '審閱經銷合約並提供修改意見', '審閱合約'], [-3, 30, '電話諮詢：員工競業禁止條款效力', '電話'], [-6, 120, '出席勞資會議', '會議'], [-8, 60, '撰擬存證信函', '撰擬文件'], [-12, 45, '諮詢：個資外洩通報義務', '諮詢']];
    items.forEach(([d, m, desc, cat]) => DB.put('time', { date: addDays(t, d), minutes: m, desc, category: cat, retainerId: ret.id, lawyer, billable: true }));
    DB.put('time', { date: addDays(t, -2), minutes: 150, desc: '撰擬刑事告訴狀', category: '書狀', caseId: c2.id, lawyer, billable: true });
    DB.put('time', { date: addDays(t, -4), minutes: 60, desc: '與告訴人會談', category: '會議', caseId: c2.id, lawyer, billable: true });
    DB.put('time', { date: addDays(t, -9), minutes: 240, desc: '撰擬準備(二)狀', category: '書狀', caseId: c1.id, lawyer, billable: true });
    DB.put('time', { date: addDays(t, -15), minutes: 600, desc: '年度勞動契約範本修訂', category: '撰擬文件', retainerId: ret2.id, lawyer, billable: true });
    toast('已載入範例資料'); render();
  }

  /* ================================================================== *
   * router & events
   * ================================================================== */
  function flushBrief() { const f = window.__flushBrief; window.__flushBrief = null; if (f) f(); }
  function setTitle(t, actions = '') { $('#pageTitle').textContent = t; $('#topActions').innerHTML = actions; document.title = `${t}｜律師案件簿`; }
  function route() {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, qs] = h.split('?');
    const parts = path.split('/');
    return { name: parts[0] || '', id: parts[1], q: new URLSearchParams(qs || '') };
  }
  let lastRoute = '';
  function render() {
    flushBrief();
    const { name, id, q } = route();
    const main = $('#main');
    const keepScroll = lastRoute === location.hash ? main.scrollTop : 0;
    let html;
    switch (name) {
      case '': html = pageDash(); break;
      case 'cal': html = pageCal(q); break;
      case 'cases': html = pageCases(q); break;
      case 'case': html = pageCase(id); break;
      case 'briefs': html = pageBriefs(q); break;
      case 'brief': html = pageBrief(id); break;
      case 'letters': html = pageLetters(q); break;
      case 'letter': html = pageLetter(id); break;
      case 'contracts': html = pageContracts(q); break;
      case 'contract': html = pageContract(id); break;
      case 'retainers': html = pageRetainers(); break;
      case 'retainer': html = pageRetainer(id, q); break;
      case 'cert': html = pageCert(id); break;
      case 'card': html = pageCard(id); break;
      case 'time': html = pageTime(q); break;
      case 'calc': html = pageCalc(q); break;
      case 'settings': html = pageSettings(); break;
      case 'search': html = pageSearch(q); break;
      case 'more': html = pageMore(); break;
      default: html = notFound();
    }
    main.innerHTML = html;
    main.scrollTop = keepScroll;
    lastRoute = location.hash;
    const navKey = { case: 'cases', brief: 'briefs', letter: 'letters', contract: 'contracts', retainer: 'retainers', cert: 'retainers', card: 'retainers', search: '' }[name] ?? name;
    $$('.nav, .tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.r === navKey || (a.dataset.r === 'more' && ['time', 'calc', 'settings', 'more', 'letters', 'letter', 'contracts', 'contract'].includes(name))));
    if (name === 'brief') bindBriefEditor();
    if (name === 'letter') bindLetterEditor();
    if (name === 'contract') bindContractEditor();
    if (name === 'cert') bindCert();
    if (name === 'card') bindCard();
    if (name === 'calc') bindCalc();
    if (name !== 'search') $('#q').value = '';
  }

  const ACT = {
    go: (el) => { location.hash = el.dataset.h; },
    newCase: () => caseForm(),
    editCase: (el) => caseForm(DB.get('case', el.dataset.id)),
    newEv: (el) => eventForm({}, { caseId: el.dataset.case || '', date: el.dataset.date || today() }),
    editEv: (el) => { const e = DB.get('event', el.dataset.id); if (e) eventForm(e); },
    toggleEv: (el) => { const e = DB.get('event', el.dataset.id); if (e) { e.done = !e.done; DB.put('event', e); render(); } },
    openRet: (el) => { location.hash = '#/retainer/' + el.dataset.id; },
    caseIcs: (el) => { const c = DB.get('case', el.dataset.id); exportICS(DB.all('event').filter((e) => e.caseId === c.id), c.title); },
    icsAll: () => exportDialog(),
    calcFor: (el) => { calcState.caseId = el.dataset.id; location.hash = '#/calc'; },
    calcAdd: () => {
      const r = ruleOf(calcState.rule); const res = computeDeadline({ ...calcState, unit: r.u || 'd', plain: r.plain, baseLabel: r.b });
      eventForm({}, { type: 'deadline', caseId: calcState.caseId, date: res.end, title: `${isCustomRule(r) ? '' : r.n}期間屆滿`, basis: `${r.law || ''}（${calcState.days}${r.u === 'm' ? '個月' : '日'}${+calcState.travel ? `＋在途${calcState.travel}日` : ''}${res.serve !== '一般送達' ? '，' + res.serve : ''}，${r.b || '送達日'} ${rocShort(calcState.base)}）` });
    },
    newBrief: (el) => newBriefDialog(el.dataset.case),
    newLetter: (el) => newLetterDialog(el.dataset.case),
    certPrint: () => printCert(),
    cardPrint: () => printCard('print'),
    cardCalib: () => printCard('calib'),
    cfNudge: (el) => cardNudge(+el.dataset.dx, +el.dataset.dy),
    cardBgDel: () => { const f = window.__flushBrief; f && f(); window.__flushBrief = null; Store.del('s:cardBg'); render(); },
    cardReset: async () => { if (await ask('還原所有欄位位置、紙張與校正設定為預設值？', '還原')) { const f = window.__flushBrief; f && f(); window.__flushBrief = null; Store.del('s:cardLayout'); render(); } },
    certReset: () => {
      const r = DB.get('retainer', certState.id); const pz = CERT_PRESETS[r.cert.style] || CERT_PRESETS.cert;
      Object.assign(r.cert, { title: pz.title, en: pz.en, body: pz.body, issuer: pz.issuer }); window.__flushBrief = null; DB.put('retainer', r); render();
    },
    certSealDel: async () => { if (await ask('移除事務所印章圖檔？', '移除')) { const f = window.__flushBrief; f && f(); window.__flushBrief = null; Store.del('s:seal'); render(); } },
    gSync: () => syncGoogle(),
    gPick: async () => { try { if (!gConnected()) await gAuth(true); gPickCalendar(); } catch (e) { if (e.message !== 'no client id') toast(e.message); } },
    gUnlink: async () => {
      if (!(await ask('中斷與 Google 日曆的連結？（Google 日曆中已同步的事件會保留）', '中斷連結'))) return;
      try { const t = gToken(); if (t && window.google && window.google.accounts) window.google.accounts.oauth2.revoke(t, () => {}); sessionStorage.removeItem('casebook:gtok'); } catch (e) { /* ignore */ }
      Store.del('s:gsync'); Store.del('s:gmap'); toast('已中斷連結'); render();
    },
    newContract: (el) => newContractDialog(el.dataset.case, el.dataset.ret),
    contractPrint: () => { window.__flushBrief && window.__flushBrief(); printNode(contractHTML(DB.get('contract', ctState.id))); },
    contractDoc: () => { window.__flushBrief && window.__flushBrief(); contractDoc(DB.get('contract', ctState.id)); },
    delContract: async () => { if (await ask('確定刪除這份契約？', '刪除')) { window.__flushBrief = null; DB.remove('contract', ctState.id); location.hash = '#/contracts'; } },
    ctAddP: () => { flushBrief(); const x = DB.get('contract', ctState.id); x.parties.push({ role: ['甲方', '乙方', '丙方', '丁方', '戊方'][x.parties.length] || '當事人', name: '', rep: '', idno: '', addr: '' }); DB.put('contract', x); render(); },
    ctDelP: (el) => { flushBrief(); const x = DB.get('contract', ctState.id); x.parties.splice(+el.dataset.i, 1); DB.put('contract', x); render(); },
    ctRenumber: () => { const b = $('#body'); b.value = renumberArticles(b.value); b.dispatchEvent(new Event('input', { bubbles: true })); toast('已重新編排條號'); },
    delLetter: async () => { if (await ask('確定刪除這封信函？', '刪除')) { window.__flushBrief = null; DB.remove('letter', ltState.id); location.hash = '#/letters'; } },
    letterPrint: () => { window.__flushBrief && window.__flushBrief(); printNode(letterHTML(DB.get('letter', ltState.id))); },
    letterDoc: () => { window.__flushBrief && window.__flushBrief(); letterDoc(DB.get('letter', ltState.id)); },
    ltAddP: (el) => { flushBrief(); const L = DB.get('letter', ltState.id); const list = [...(L[el.dataset.k] || [])]; if (!list.length) list.push({ name: '', addr: '' }); list.push({ name: '', addr: '' }); L[el.dataset.k] = list; DB.put('letter', L); render(); },
    ltDelP: (el) => {
      flushBrief(); const L = DB.get('letter', ltState.id);
      const row = el.closest('.party-row'); const list = [...(L[el.dataset.k] || [])];
      const i = +el.dataset.i; if (i < list.length) list.splice(i, 1); else row.remove();
      L[el.dataset.k] = list; DB.put('letter', L); render();
    },
    ltDeadline: () => {
      window.__flushBrief && window.__flushBrief(); const L = DB.get('letter', ltState.id);
      if (!isDate(L.sentDate)) { toast(L.fmt === 'firm' ? '請先填寫寄出日' : '請先填寫交寄日'); return; }
      const n = +L.replyDays || 7;
      const res = computeDeadline({ base: addDays(L.sentDate, 1), days: n });
      eventForm({}, { type: 'deadline', caseId: L.caseId, date: res.end, title: `存證信函回覆期限（${ltPeople(L.receivers).names || '收件人'}）`, basis: `${rocShort(L.sentDate)} 交寄存證信函，函到${n}日內；以交寄翌日送達估算，請依回執送達日調整` });
    },
    delBrief: async () => { if (await ask('確定刪除這份書狀？', '刪除')) { DB.remove('brief', edState.id); location.hash = '#/briefs'; } },
    briefPrint: () => (window.__flushBrief && window.__flushBrief(), 0) || printNode(briefHTML(DB.get('brief', edState.id))),
    briefDoc: () => (window.__flushBrief && window.__flushBrief(), 0) || briefDoc(DB.get('brief', edState.id)),
    togglePv: () => {
      const ed = $('#ed');
      if (window.matchMedia('(max-width: 1180px)').matches) { edState.tab = ed.dataset.tab === 'pv' ? 'text' : 'pv'; ed.dataset.tab = edState.tab; $$('.ed-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === edState.tab)); fitPv(); return; }
      const v = !Store.get('s:pv', true); Store.set('s:pv', v); ed.classList.toggle('nopv', !v); fitPv();
    },
    edTab: (el) => { edState.tab = el.dataset.t; $('#ed').dataset.tab = el.dataset.t; $$('.ed-tabs button').forEach((b) => b.classList.toggle('on', b === el)); fitPv(); },
    addParty: () => {
      flushBrief(); const b = DB.get('brief', edState.id);
      b.parties.push({ role: '', name: '', info: '' }); DB.put('brief', b); render();
    },
    delParty: (el) => {
      flushBrief(); const b = DB.get('brief', edState.id);
      b.parties.splice(+el.dataset.i, 1); DB.put('brief', b); render();
    },
    delLog: async (el) => { if (await ask('刪除這筆紀錄？', '刪除')) { DB.remove('log', el.dataset.id); render(); } },
    newRet: () => retainerForm(),
    editRet: (el) => retainerForm(DB.get('retainer', el.dataset.id)),
    retCsv: (el) => { const r = DB.get('retainer', el.dataset.id); const P = periods(r).find((p) => p.ps === el.dataset.p); timeCsv(DB.all('time').filter((t) => t.retainerId === r.id && t.date >= P.ps && t.date <= P.pe).sort((a, b) => a.date.localeCompare(b.date)), `${r.client}-工時-${P.ps}`); },
    retReport: (el) => { const r = DB.get('retainer', el.dataset.id); const P = periods(r).find((p) => p.ps === el.dataset.p); printNode(retReportHTML(r, P)); },
    newTime: (el) => timeForm({}, { caseId: el.dataset.case || '', retainerId: el.dataset.ret || '' }),
    editTime: (el) => { const t = DB.get('time', el.dataset.id); if (t) timeForm(t); },
    timerStart: (el) => timerStart({ caseId: el.dataset.case || '', retainerId: el.dataset.ret || '' }),
    timerStop: () => timerStop(),
    timeCsv: () => timeCsv(window.__timeList || [], `工時-${route().q.get('m') || today().slice(0, 7)}`),
    backup: () => backup(),
    sample: async () => { if (DB.all('case').length && !(await ask('會在現有資料之外加入範例案件、顧問與工時，確定？', '加入', false))) return; sample(); },
    wipe: async () => {
      if (!(await ask('確定清除這台裝置上的全部資料？建議先匯出備份。', '全部清除'))) return;
      Store.keys('').forEach((k) => Store.del(k)); toast('已清除'); applyTheme(); render();
    },
    saveHol: () => { S.set({ holidays: $('#holidays').value, workdays: $('#workdays').value }); toast('假日已儲存'); },
    resetHol: () => { $('#holidays').value = DEFAULT_HOLIDAYS; $('#workdays').value = DEFAULT_WORKDAYS; },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
    const f = ACT[el.dataset.act];
    if (f) { e.preventDefault(); f(el, e); }
  });
  document.addEventListener('change', (e) => {
    const el = e.target; const a = el.dataset.act;
    if (a === 'caseKind') { const q = route().q; location.hash = `#/cases?s=${q.get('s') || '進行中'}&k=${el.value}`; }
    if (a === 'retPeriod') location.hash = `#/retainer/${el.dataset.id}?p=${el.value}`;
    if (a === 'timeMonth' && el.value) { const q = route().q; q.set('m', el.value); location.hash = '#/time?' + q.toString(); }
    if (a === 'timeWho') { const q = route().q; q.set('who', el.value); location.hash = '#/time?' + q.toString(); }
    if (a === 'restore' && el.files[0]) { restore(el.files[0]); el.value = ''; }
    if (a === 'icsImport' && el.files[0]) { importICSFile(el.files[0]); el.value = ''; }
    if (a === 'cardBg' && el.files[0]) { const f = window.__flushBrief; f && f(); window.__flushBrief = null; setCardBg(el.files[0]); el.value = ''; }
    if (a === 'certSeal' && el.files[0]) { const f = window.__flushBrief; f && f(); window.__flushBrief = null; setSeal(el.files[0]); el.value = ''; }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target; const k = f.dataset.form;
    if (k === 'log') {
      e.preventDefault();
      const text = f.text.value.trim(); if (!text) return;
      DB.put('log', { caseId: f.dataset.case, date: f.date.value || today(), text }); render();
    }
    if (k === 'gsync') {
      e.preventDefault();
      S.set({ gClientId: f.gClientId.value.trim() }); gSet({ auto: f.gAuto.checked }); toast('已儲存'); render();
    }
    if (k === 'settings') {
      e.preventDefault();
      const d = {}; new FormData(f).forEach((v, kk) => { d[kk] = String(v).trim(); });
      d.rate = +d.rate || 0; d.unit = +d.unit || 6; d.remindDays = +d.remindDays || 0;
      S.set(d); applyTheme(); toast('已儲存'); render();
    }
  });
  const q = $('#q');
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { location.hash = '#/search?q=' + encodeURIComponent(q.value.trim()); } });
  q.addEventListener('input', debounce(() => { const v = q.value.trim(); if (v.length >= 2 || (v && route().name === 'search')) { const pos = q.selectionStart; location.hash = '#/search?q=' + encodeURIComponent(v); requestAnimationFrame(() => { q.value = v; q.focus(); try { q.setSelectionRange(pos, pos); } catch (er) {} }); } }, 400));
  document.addEventListener('keydown', (e) => {
    if (route().name === 'card' && window.__cardKeys) window.__cardKeys(e);
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); q.focus(); q.select(); }
    if ((e.metaKey || e.ctrlKey) && e.key === 'p' && route().name === 'brief') { e.preventDefault(); ACT.briefPrint(); }
  });
  window.addEventListener('hashchange', render);
  window.addEventListener('afterprint', () => { $('#printRoot').innerHTML = ''; const cp = $('#certPage'); if (cp) cp.textContent = ''; });

  function applyTheme() {
    const t = S.get().theme;
    if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
    const s = S.get(); $('#firmName').textContent = s.firm || s.lawyer || '';
  }
  let badgeT;
  function scheduleBadge() { clearTimeout(badgeT); badgeT = setTimeout(updateBadge, 500); }
  function updateBadge() {
    try {
      const t = today();
      const n = DB.all('event').filter((e) => !e.done && e.date && (e.date === t || (e.date < t && ['deadline', 'todo'].includes(e.type)))).length;
      if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge();
    } catch (e) {}
  }

  /* ================================================================== *
   * Google 日曆雙向同步（Google Identity Services + Calendar API v3）
   * iPhone／iPad：在「設定 → 行事曆 → 帳號」加入同一個 Google 帳號，即與 iPhone 行事曆雙向同步
   * ================================================================== */
  const G_API = 'https://www.googleapis.com/calendar/v3';
  const G_SCOPE = 'https://www.googleapis.com/auth/calendar';
  const G_COLOR = { hearing: '11', deadline: '6', meeting: '9', todo: '2', other: '8' };
  const gState = () => Store.get('s:gsync', {});
  const gSet = (patch) => Store.set('s:gsync', Object.assign(gState(), patch));
  const gMap = () => Store.get('s:gmap', {});
  let gTokenClient = null; let gBusy = false;
  function gToken() {
    try { const t = JSON.parse(sessionStorage.getItem('casebook:gtok') || 'null'); if (t && t.exp > Date.now() + 60000) return t.t; } catch (e) { /* ignore */ }
    return '';
  }
  const gConnected = () => !!gToken();
  function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
    return new Promise((res, rej) => {
      const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
      sc.onload = () => res(); sc.onerror = () => rej(new Error('無法載入 Google 登入元件，請確認網路連線'));
      document.head.appendChild(sc);
    });
  }
  async function gAuth(interactive = true) {
    const cid = (S.get().gClientId || '').trim();
    if (!cid) { toast('請先在「設定 → Google 日曆同步」填入 OAuth 用戶端 ID'); throw new Error('no client id'); }
    await loadGis();
    return new Promise((res, rej) => {
      gTokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: cid, scope: G_SCOPE,
        callback: (r) => {
          if (r.error || !r.access_token) { rej(new Error(r.error_description || r.error || '授權失敗')); return; }
          try { sessionStorage.setItem('casebook:gtok', JSON.stringify({ t: r.access_token, exp: Date.now() + (+r.expires_in || 3600) * 1000 })); } catch (e) { /* ignore */ }
          gSet({ linked: true }); res(r.access_token);
        },
        error_callback: (e) => rej(new Error(e && e.type === 'popup_closed' ? '已取消登入' : '無法開啟 Google 登入視窗（請允許彈出式視窗）')),
      });
      gTokenClient.requestAccessToken({ prompt: interactive && !gState().linked ? 'consent' : '' });
    });
  }
  async function gFetch(method, path, body, query) {
    let tok = gToken(); if (!tok) tok = await gAuth(true);
    const url = G_API + path + (query ? '?' + new URLSearchParams(query) : '');
    const r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + tok, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { try { sessionStorage.removeItem('casebook:gtok'); } catch (e) { /* ignore */ } throw new Error('Google 授權已過期，請再按一次「立即同步」'); }
    if (r.status === 204 || r.status === 410) return null;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error((j.error && j.error.message) || `Google 回應錯誤 ${r.status}`); e.status = r.status; throw e; }
    return j;
  }
  const tpeParts = (iso) => {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
    const g = (t) => f.find((x) => x.type === t).value;
    return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}` };
  };
  function gBody(e) {
    const c = e.caseId && DB.get('case', e.caseId);
    const own = e.source !== 'google' && e.source !== 'ics';
    const b = {
      summary: own ? `${e.done ? '✔︎' : ''}【${EV_TYPES[e.type] || '其他'}】${e.title}${c ? '－' + c.title : ''}` : `${e.done ? '✔︎' : ''}${e.title}`,
      location: e.location || '',
      description: own ? [c && `案件：${c.title} ${caseNo(c)}`, c && c.client && `委任人：${c.client}`, e.basis, e.notes, '（由律師案件簿同步）'].filter(Boolean).join('\n') : (e.notes || ''),
      extendedProperties: { private: { casebookId: e.id, casebookType: e.type || 'other', casebookCase: e.caseId || '' } },
      colorId: G_COLOR[e.type] || '8',
    };
    if (e.time) {
      const end = e.endTime && e.endTime > e.time ? e.endTime : minToHM(Math.min(hmToMin(e.time) + 60, 23 * 60 + 59));
      b.start = { dateTime: `${e.date}T${e.time}:00`, timeZone: 'Asia/Taipei' }; b.end = { dateTime: `${e.date}T${end}:00`, timeZone: 'Asia/Taipei' };
    } else { b.start = { date: e.date }; b.end = { date: addDays(e.date, 1) }; }
    const rem = +e.remind;
    b.reminders = own ? { useDefault: false, overrides: [...(rem > 0 ? [{ method: 'popup', minutes: Math.min(rem * 1440, 40320) }] : []), ...(e.time ? [{ method: 'popup', minutes: 60 }] : [])] } : { useDefault: true };
    return b;
  }
  function gParse(it) {
    let date, time = '', endTime = '';
    if (it.start && it.start.date) date = it.start.date;
    else if (it.start && it.start.dateTime) { const s0 = tpeParts(it.start.dateTime); date = s0.date; time = s0.time; if (it.end && it.end.dateTime) { const e0 = tpeParts(it.end.dateTime); if (e0.date === date) endTime = e0.time; } }
    const done = (it.summary || '').startsWith('✔');
    return { date, time, endTime, location: it.location || '', done, summary: (it.summary || '（無標題）').replace(/^✔︎?/, '') };
  }
  async function gListCalendars() {
    const j = await gFetch('GET', '/users/me/calendarList', null, { minAccessRole: 'writer', maxResults: 250 });
    return (j.items || []).map((c) => ({ id: c.id, name: c.summaryOverride || c.summary, primary: !!c.primary }));
  }
  async function gPickCalendar() {
    let cals;
    try { cals = await gListCalendars(); } catch (e) { toast(e.message); return; }
    const cur = gState().calId || '';
    formDialog({
      title: '選擇要同步的 Google 日曆', saveText: '使用這個日曆',
      body: `<label class="f full"><span>日曆</span><select name="cal"><option value="__new">＋ 建立新日曆「律師案件簿」（建議）</option>${cals.map((c) => `<option value="${esc(c.id)}" ${c.id === cur ? 'selected' : ''}>${esc(c.name)}${c.primary ? '（主要日曆）' : ''}</option>`).join('')}</select></label>
        <div class="notice full" style="grid-column:1/-1">建議使用獨立的「律師案件簿」日曆：App 會把期日同步進去，並把您在 Google 或 iPhone 上對這個日曆的新增、改期帶回 App。換日曆後，下次同步會把全部期日重新寫入新日曆。</div>`,
      async onSave(d) {
        let id = d.cal; let name;
        try {
          if (id === '__new') { const c = await gFetch('POST', '/calendars', { summary: '律師案件簿', timeZone: 'Asia/Taipei' }); id = c.id; name = c.summary; }
          else name = (cals.find((c) => c.id === id) || {}).name;
        } catch (e) { toast(e.message); return; }
        if (id !== gState().calId) { Store.set('s:gmap', {}); gSet({ calId: id, calName: name, lastPull: '' }); }
        toast('已設定日曆：' + name); render();
        syncGoogle();
      },
    });
  }
  /* 雙向同步：先拉回 Google 端的變更，再把 App 端的變更推上去。同一筆兩邊都改時，以較晚修改者為準 */
  async function syncGoogle({ silent = false } = {}) {
    if (gBusy) return; const st = gState();
    if (!st.calId) { if (!silent) gPickCalendar(); return; }
    if (silent && !gConnected()) return;
    gBusy = true; const started = new Date(Date.now() - 10 * 60000).toISOString(); // 重疊 10 分鐘，避免裝置時鐘誤差漏掉變更
    const cal = encodeURIComponent(st.calId);
    const map = gMap(); const byG = new Map(Object.entries(map).map(([lid, m]) => [m.g, lid]));
    const n = { pulledNew: 0, pulledUpd: 0, pulledDel: 0, pushed: 0, deleted: 0 };
    const tag = $('#gsyncStatus'); if (tag) tag.textContent = '同步中…';
    try {
      /* ---- pull ---- */
      const q = { singleEvents: 'true', showDeleted: 'true', maxResults: '250', timeMin: new Date(Date.now() - 60 * 864e5).toISOString(), timeMax: new Date(Date.now() + 730 * 864e5).toISOString() };
      if (st.lastPull) q.updatedMin = st.lastPull;
      let page;
      do {
        const j = await gFetch('GET', `/calendars/${cal}/events`, null, page ? { ...q, pageToken: page } : q);
        for (const it of j.items || []) {
          const pid = it.extendedProperties && it.extendedProperties.private && it.extendedProperties.private.casebookId;
          const lid = byG.get(it.id) || (pid && Store.get(`r:event:${pid}`) ? pid : null);
          const cur = lid && Store.get(`r:event:${lid}`);
          const m = lid && map[lid];
          const gTime = Date.parse(it.updated || 0);
          if (it.status === 'cancelled') {
            if (cur && !cur.deleted && m && m.g === it.id) {
              /* Google／iPhone 端刪除：Google 來源者一併刪除；App 建立者保留在 App，但不再寫回 Google */
              if (cur.source === 'google') DB.remove('event', lid); else Store.set(`r:event:${lid}`, Object.assign(cur, { gOff: true }));
              delete map[lid]; n.pulledDel++;
            }
            continue;
          }
          const g = gParse(it); if (!g.date) continue;
          if (cur && cur.deleted) continue;
          if (cur) {
            if (m && it.updated === m.gu) continue; // 自己上次推送的版本
            const localChanged = !m || cur.updatedAt > m.u;
            if (localChanged && cur.updatedAt > gTime) continue; // App 端較新，稍後推送
            let title = g.summary;
            if (cur.source !== 'google' && cur.source !== 'ics') { title = title.replace(/^【[^】]*】/, ''); const c = cur.caseId && DB.get('case', cur.caseId); if (c && title.endsWith('－' + c.title)) title = title.slice(0, -(c.title.length + 1)); }
            const ch = {};
            ['date', 'time', 'endTime', 'location'].forEach((k) => { if ((g[k] || '') !== (cur[k] || '') && !(k === 'endTime' && !cur.endTime && g.time && hmToMin(g.endTime) - hmToMin(g.time) === 60)) ch[k] = g[k]; });
            if (title && title !== cur.title) ch.title = title;
            if (g.done !== !!cur.done) ch.done = g.done;
            if (cur.source === 'google' && (it.description || '') !== (cur.notes || '')) ch.notes = it.description || '';
            if (Object.keys(ch).length) { Object.assign(cur, ch); DB.put('event', cur); n.pulledUpd++; }
            map[lid] = { g: it.id, u: cur.updatedAt, gu: it.updated };
            continue;
          }
          if (pid) continue; // 本 App 建立但本機已無此筆（例如另一台裝置），不重複建立
          const blob = `${g.summary} ${g.location} ${it.description || ''}`;
          const c = guessCase(blob);
          const rec = DB.put('event', { type: HEAR_RE.test(blob) ? 'hearing' : DL_RE.test(blob) ? 'deadline' : 'meeting', title: g.summary, date: g.date, time: g.time, endTime: g.endTime, location: g.location, notes: it.description || '', caseId: c ? c.id : '', source: 'google', done: g.done, remind: '' });
          map[rec.id] = { g: it.id, u: rec.updatedAt, gu: it.updated }; byG.set(it.id, rec.id); n.pulledNew++;
        }
        page = j.nextPageToken;
      } while (page);
      /* ---- push ---- */
      const from = addDays(today(), -60);
      for (const e of DB.all('event')) {
        if (!e.date || e.source === 'ics' || e.gOff) continue;
        const m = map[e.id];
        if (m && e.updatedAt <= m.u) continue;
        if (!m && (e.date < from || e.done)) continue;
        const body = gBody(e);
        let res;
        try {
          res = m ? await gFetch('PATCH', `/calendars/${cal}/events/${encodeURIComponent(m.g)}`, body) : await gFetch('POST', `/calendars/${cal}/events`, body);
        } catch (err) {
          if (m && (err.status === 404 || err.status === 410)) res = await gFetch('POST', `/calendars/${cal}/events`, body); else throw err;
        }
        if (res) { map[e.id] = { g: res.id, u: e.updatedAt, gu: res.updated }; n.pushed++; }
      }
      /* 本機已刪除者 → 刪除 Google 事件 */
      for (const [lid, m] of Object.entries(map)) {
        const cur = Store.get(`r:event:${lid}`);
        if (!cur || cur.deleted) { await gFetch('DELETE', `/calendars/${cal}/events/${encodeURIComponent(m.g)}`).catch((err) => { if (err.status !== 404) throw err; }); delete map[lid]; n.deleted++; }
      }
      Store.set('s:gmap', map);
      gSet({ lastPull: started, lastSync: Date.now(), lastResult: n });
      const msg = `Google 日曆已同步：帶回新增 ${n.pulledNew}、更新 ${n.pulledUpd}、刪除 ${n.pulledDel}；送出 ${n.pushed}、刪除 ${n.deleted}`;
      if (!silent || n.pulledNew || n.pulledUpd || n.pulledDel) toast(msg);
      if (n.pulledNew || n.pulledUpd || n.pulledDel || !silent) render();
    } catch (err) {
      Store.set('s:gmap', map);
      if (!silent) toast('同步失敗：' + err.message);
      gSet({ lastError: err.message });
      if (tag) tag.textContent = '同步失敗：' + err.message;
    } finally { gBusy = false; }
  }
  const gAutoSync = debounce(() => { if (gState().auto && gState().calId && gConnected()) syncGoogle({ silent: true }); }, 4000);
  function gsyncCard() {
    const s = S.get(); const st = gState();
    const last = st.lastSync ? new Date(st.lastSync).toLocaleString('zh-TW', { hour12: false }) : '尚未同步';
    return `<div class="card"><h2>Google 日曆・iPhone 行事曆同步</h2>
      <p class="small muted" style="margin-top:0">雙向同步：App 的庭期、期限、會議、待辦寫入您的 Google 日曆；在 Google 日曆或 iPhone／iPad／Mac 行事曆（已加入同一個 Google 帳號）新增、改期、刪除的事件，同步時帶回 App。</p>
      <form data-form="gsync" class="grid" style="grid-template-columns:1fr;gap:10px">
        ${F.text('gClientId', 'Google OAuth 用戶端 ID', s.gClientId, { ph: '123456789-xxxx.apps.googleusercontent.com', hint: '在 Google Cloud Console 建立（類型：網頁應用程式，已授權的 JavaScript 來源填本 App 網址）。步驟見使用說明「Google 日曆・iPhone 行事曆同步」一章。' })}
        ${F.check('gAuto', '開啟 App 與修改期日時自動同步（本次登入有效期間）', st.auto)}
        <div class="row"><button class="btn primary">儲存</button></div></form>
      <dl class="kv" style="margin-top:10px"><dt>日曆</dt><dd>${esc(st.calName || '未選擇')}</dd><dt>上次同步</dt><dd id="gsyncStatus">${esc(last)}${st.lastError && !st.lastSync ? '（' + esc(st.lastError) + '）' : ''}</dd><dt>登入狀態</dt><dd>${gConnected() ? '已登入 Google' : '未登入（同步時會開啟 Google 登入視窗）'}</dd></dl>
      <div class="row" style="margin-top:10px"><button class="btn primary" data-act="gSync">立即同步</button><button class="btn" data-act="gPick">選擇日曆</button><button class="btn" data-act="gUnlink">中斷連結</button></div>
      <details class="small" style="margin-top:10px"><summary>iPhone／iPad 行事曆怎麼設定？</summary><div style="line-height:1.8;margin-top:6px">
        iPhone「設定 → App → 行事曆 → 行事曆帳號 → 加入帳號 → Google」，登入同一個 Google 帳號並開啟「行事曆」。之後「律師案件簿」日曆就會出現在 iPhone 行事曆；在 iPhone 上對這個日曆所做的新增或改期，回到 App 按「立即同步」即帶回。<br>
        不使用 Google：仍可用「匯出到行事曆（.ics）」加入 iPhone，並用「從行事曆匯入」帶回（Mac 行事曆：檔案 → 匯出）。</div></details>
    </div>`;
  }

  /* ================================================================== *
   * boot
   * ================================================================== */
  (async function boot() {
    await Store.init();
    applyTheme();
    render();
    drawTimer();
    setInterval(drawTimer, 1000);
    if (gState().auto && gState().calId && gConnected()) setTimeout(() => syncGoogle({ silent: true }), 1500);
    updateBadge();
    let day = today();
    setInterval(() => { if (today() !== day) { day = today(); render(); updateBadge(); } }, 60000);
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      try { navigator.serviceWorker.register('sw.js'); } catch (e) {}
    }
  })();

  // expose pure helpers for tests
  window.__casebook = { computeDeadline, periods, toCN, fromCN, nextLabel, renderBody, addMonths };
})();
