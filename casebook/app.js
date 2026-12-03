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
      return rec;
    },
    remove(type, id) {
      Store.set(`r:${type}:${id}`, { id, deleted: true, updatedAt: Date.now() });
      scheduleBadge();
    },
  };

  const DEFAULT_HOLIDAYS = [
    '2026-01-01 元旦', '2026-02-14 春節', '2026-02-15 小年夜', '2026-02-16 除夕', '2026-02-17 春節', '2026-02-18 春節',
    '2026-02-19 春節', '2026-02-20 春節補假', '2026-02-21 春節', '2026-02-22 春節', '2026-02-27 和平紀念日補假', '2026-02-28 和平紀念日',
    '2026-04-03 兒童節補假', '2026-04-04 兒童節', '2026-04-05 清明節', '2026-04-06 清明節補假', '2026-05-01 勞動節',
    '2026-06-19 端午節', '2026-09-25 中秋節', '2026-09-28 教師節', '2026-10-09 國慶日補假', '2026-10-10 國慶日',
    '2026-10-25 臺灣光復節', '2026-10-26 光復節補假', '2026-12-25 行憲紀念日', '2027-01-01 元旦',
  ].join('\n');

  const S = {
    get() {
      return Object.assign({
        firm: '', lawyer: '', rate: 6000, unit: 6, theme: 'auto', evPrefix: '原證',
        holidays: DEFAULT_HOLIDAYS, workdays: '', remindDays: 3,
      }, Store.get('s:settings', {}));
    },
    set(patch) { Store.set('s:settings', Object.assign(S.get(), patch, { updatedAt: Date.now() })); },
  };

  /* ================================================================== *
   * domain constants
   * ================================================================== */
  const EV_TYPES = { hearing: '庭期', deadline: '期限', meeting: '會議', todo: '待辦', other: '其他', renew: '顧問到期' };
  const CASE_KINDS = ['民事', '刑事', '行政', '家事', '勞動', '非訟', '強制執行', '智財', '其他'];
  const STAGES = ['偵查', '調解', '第一審', '第二審', '第三審', '抗告', '再審', '執行', '非訟', '訴願', '其他'];
  const ROLES = ['原告', '被告', '上訴人', '被上訴人', '抗告人', '相對人', '聲請人', '告訴人', '告發人', '自訴人', '債權人', '債務人', '訴願人', '原處分機關', '參加人'];
  const OPP = { 原告: '被告', 被告: '原告', 上訴人: '被上訴人', 被上訴人: '上訴人', 抗告人: '相對人', 聲請人: '相對人', 相對人: '聲請人', 告訴人: '被告', 自訴人: '被告', 債權人: '債務人', 債務人: '債權人', 訴願人: '原處分機關' };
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
  const RULES = [
    { k: 'civ_appeal', n: '民事上訴', d: 20, law: '民事訴訟法第440條', note: '不變期間，自判決送達後起算' },
    { k: 'civ_appeal_reason', n: '第三審上訴理由補提', d: 20, law: '民事訴訟法第471條第1項', note: '自提起上訴後起算' },
    { k: 'civ_kangao', n: '民事抗告', d: 10, law: '民事訴訟法第487條', note: '不變期間，自裁定送達後起算' },
    { k: 'civ_retrial', n: '民事再審', d: 30, law: '民事訴訟法第500條', note: '自判決確定時或知悉再審理由時起算' },
    { k: 'payment_order', n: '支付命令異議', d: 20, law: '民事訴訟法第516條', note: '自支付命令送達後起算' },
    { k: 'family_kangao', n: '家事裁定抗告', d: 10, law: '家事事件法第92條、非訟事件法第42條', note: '' },
    { k: 'crim_appeal', n: '刑事上訴', d: 20, law: '刑事訴訟法第349條', note: '自送達判決後起算' },
    { k: 'crim_kangao', n: '刑事抗告', d: 10, law: '刑事訴訟法第406條', note: '自送達裁定後起算' },
    { k: 'crim_reconsider', n: '聲請再議', d: 10, law: '刑事訴訟法第256條', note: '自接受不起訴處分書後起算' },
    { k: 'crim_trial', n: '聲請准許提起自訴', d: 10, law: '刑事訴訟法第258條之1', note: '自接受駁回再議處分書後起算' },
    { k: 'crim_reason', n: '刑事上訴理由補提', d: 20, law: '刑事訴訟法第361條第3項、第382條', note: '自上訴期間屆滿後起算（未經審判長裁定補正者）' },
    { k: 'admin_appeal', n: '行政訴訟上訴', d: 20, law: '行政訴訟法第241條', note: '自判決送達後起算' },
    { k: 'admin_kangao', n: '行政訴訟抗告', d: 10, law: '行政訴訟法第268條', note: '自裁定送達後起算' },
    { k: 'petition', n: '提起訴願', d: 30, law: '訴願法第14條', note: '自行政處分達到或公告期滿之次日起算' },
    { k: 'admin_suit', n: '撤銷訴訟起訴', d: 60, law: '行政訴訟法第106條', note: '自訴願決定書送達後起算（二個月，請核對月數計算）' },
    { k: 'custom', n: '自訂期間', d: 7, law: '', note: '' },
  ];

  /* 書狀範本 */
  const TPL = {
    civ_complaint: { n: '民事起訴狀', ours: '原告', theirs: '被告', rep: '訴訟代理人', intro: '為請求○○事件，依法提起訴訟事：',
      body: '# 訴之聲明\n一、被告應給付原告新臺幣（下同）○元，及自起訴狀繕本送達翌日起至清償日止，按週年利率百分之五計算之利息。\n二、訴訟費用由被告負擔。\n三、原告願供擔保，請准宣告假執行。\n# 事實及理由\n一、緣\n二、\n三、綜上所述，爰依民法第○條規定，提起本件訴訟，懇請　鈞院鑒核，賜判決如訴之聲明，以維權益。' },
    civ_answer: { n: '民事答辯狀', ours: '被告', theirs: '原告', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依法提出答辯事：',
      body: '# 答辯聲明\n一、原告之訴及假執行之聲請均駁回。\n二、訴訟費用由原告負擔。\n三、如受不利判決，被告願供擔保，請准宣告免為假執行。\n# 答辯理由\n一、\n二、\n三、綜上所述，原告之請求為無理由，懇請　鈞院鑒核，賜判決如答辯聲明，以維權益。' },
    civ_prep: { n: '民事準備書狀', ours: '', theirs: '', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依法提出準備書狀事：',
      body: '一、\n（一）\n（二）\n二、\n三、綜上，懇請　鈞院鑒核，賜判決如○○聲明，以維權益。' },
    civ_appeal: { n: '民事上訴狀', ours: '上訴人', theirs: '被上訴人', rep: '訴訟代理人', intro: '為不服○○法院○年度○字第○號民事判決，於法定期間內提起上訴事：',
      body: '# 上訴聲明\n一、原判決不利於上訴人部分廢棄。\n二、上開廢棄部分，被上訴人在第一審之訴及假執行之聲請均駁回。\n三、第一、二審訴訟費用均由被上訴人負擔。\n# 上訴理由\n一、原判決認定事實及適用法律均有違誤：\n（一）\n二、綜上所述，原判決不利於上訴人部分顯有違誤，懇請　鈞院鑒核，賜判決如上訴聲明，以維權益。' },
    civ_kangao: { n: '民事抗告狀', ours: '抗告人', theirs: '相對人', rep: '代理人', intro: '為不服○○法院○年度○字第○號民事裁定，於法定期間內提起抗告事：',
      body: '# 抗告聲明\n一、原裁定廢棄。\n二、抗告費用由相對人負擔。\n# 抗告理由\n一、\n二、' },
    civ_motion: { n: '民事聲請狀', ours: '聲請人', theirs: '相對人', rep: '代理人', intro: '為聲請○○事：',
      body: '# 聲請事項\n一、\n二、聲請程序費用由相對人負擔。\n# 理由\n一、\n二、' },
    civ_evidence: { n: '民事聲請調查證據狀', ours: '', theirs: '', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依法聲請調查證據事：',
      body: '一、待證事實：\n二、證據方法：\n（一）請求傳喚證人○○○（住：○○），證明\n（二）請求函調\n三、調查必要性：' },
    civ_report: { n: '民事陳報狀', ours: '', theirs: '', rep: '訴訟代理人', intro: '為上列當事人間請求○○事件，依法陳報事：', body: '一、\n二、' },
    crim_complaint: { n: '刑事告訴狀', ours: '告訴人', theirs: '被告', rep: '告訴代理人', intro: '為被告涉犯○○罪嫌，依法提出告訴事：', court: 'prosecutor',
      body: '# 犯罪事實\n一、\n二、\n# 告訴理由\n一、按刑法第○條規定：「」。\n二、\n三、綜上所述，被告涉犯刑法第○條之罪嫌重大，懇請　鈞署迅予偵辦，依法提起公訴，以維法紀。' },
    crim_defense: { n: '刑事辯護意旨狀', ours: '被告', theirs: '', rep: '選任辯護人', intro: '為被告被訴○○案件，依法提出辯護意旨事：',
      body: '一、\n（一）\n（二）\n二、\n三、綜上，懇請　鈞院鑒核，賜為被告無罪之判決，以免冤抑。' },
    crim_appeal: { n: '刑事上訴理由狀', ours: '上訴人即被告', theirs: '', rep: '選任辯護人', intro: '為不服○○法院○年度○字第○號刑事判決，依法補提上訴理由事：',
      body: '一、原判決有下列違背法令之處：\n（一）\n二、懇請　鈞院撤銷原判決，另為適法之判決。' },
    admin_complaint: { n: '行政訴訟起訴狀', ours: '原告', theirs: '被告', rep: '訴訟代理人', intro: '為不服○○訴願決定，依法提起行政訴訟事：',
      body: '# 訴之聲明\n一、訴願決定及原處分均撤銷。\n二、訴訟費用由被告負擔。\n# 事實及理由\n一、\n二、' },
    petition: { n: '訴願書', ours: '訴願人', theirs: '原處分機關', rep: '代理人', intro: '為不服○○機關○年○月○日○字第○號處分，依法提起訴願事：',
      body: '# 訴願請求\n原處分撤銷。\n# 事實\n一、\n# 理由\n一、' },
    blank: { n: '書狀', ours: '', theirs: '', rep: '代理人', intro: '', body: '' },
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
  function holidayMap() {
    const m = new Map();
    S.get().holidays.split('\n').forEach((l) => { const x = l.trim().match(/^(\d{4}-\d{2}-\d{2})\s*(.*)$/); if (x) m.set(x[1], x[2] || '休息日'); });
    return m;
  }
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
  function computeDeadline({ base, days, deposit, travel }) {
    const H = holidayMap(), W = workdaySet();
    const steps = [];
    let start = base;
    if (deposit) {
      start = addDays(base, 10);
      steps.push(`寄存送達：自寄存日 ${dlabel(base)} 起經10日，於 ${dlabel(start)} 發生送達效力（民事訴訟法第138條第2項）`);
    } else steps.push(`送達（起算基準）日：${dlabel(base)}，始日不算入（民法第120條第2項）`);
    const total = (+days || 0) + (+travel || 0);
    if (+travel) steps.push(`法定期間 ${days} 日＋在途期間 ${travel} 日＝${total} 日`);
    else steps.push(`期間 ${total} 日：自 ${dlabel(addDays(start, 1))} 起算`);
    const raw = addDays(start, total);
    let end = raw;
    steps.push(`期間末日（未調整）：${dlabel(raw)}`);
    let r;
    while ((r = restInfo(end, H, W))) {
      steps.push(`${dlabel(end)} 為${r}，順延（民法第122條）`);
      end = addDays(end, 1);
    }
    steps.push(`期間屆滿日：${dlabel(end)}`);
    return { start, raw, end, steps };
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
        ${F.area('notes', '備註', c.notes)}`,
      onSave(d) {
        if (!d.title) { toast('請輸入案由'); return false; }
        Object.assign(c, d); DB.put('case', c);
        toast('已儲存');
        if (isNew) location.hash = '#/case/' + c.id; else render();
      },
      onDelete: isNew ? null : async () => {
        DB.all('event').filter((e) => e.caseId === c.id).forEach((e) => DB.remove('event', e.id));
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
          <h2 style="margin-top:14px">存證信函<span class="sp"></span><button class="btn sm" data-act="newLetter" data-case="${c.id}">＋ 存證信函</button></h2>
          <div class="list">${DB.all('letter').filter((L) => L.caseId === id).sort((a, b) => b.updatedAt - a.updatedAt).map(letterItem).join('') || '<div class="small muted">尚無存證信函</div>'}</div></div>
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
        <div class="tpl-grid">${Object.entries(TPL).map(([k, t], i) => `<label><input type="radio" name="tpl" value="${k}" ${i === 0 ? 'checked' : ''}>${t.n === '書狀' ? '空白書狀' : t.n}</label>`).join('')}</div>`,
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
    const intro = c ? t.intro.replace('請求○○事件', `${c.title.startsWith('請求') ? c.title : '請求' + c.title}事件`).replace(/○○(事件|案件)/, `${c.title}$1`) : t.intro;
    const divParts = ((c && c.division) || '').split(/\s+/).filter(Boolean);
    const courtDiv = divParts.find((x) => /庭$/.test(x)) || (t.court === 'prosecutor' ? '' : (c && c.kind === '刑事' ? '刑事庭' : c && c.kind === '行政' ? '' : '民事庭'));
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
  const ltPages = (L) => Math.max(1, Math.ceil(gridRows(L.body, L.hang !== false).length / LT_ROWS));
  function ltPeople(list) {
    list = (list || []).filter((p) => p.name || p.addr);
    if (!list.length) return { names: '', addrs: '' };
    if (list.length === 1) return { names: list[0].name, addrs: list[0].addr };
    return { names: list.map((p) => p.name).join('、'), addrs: list.map((p) => `${p.name}：${p.addr}`).join('\n') };
  }
  function letterHTML(L) {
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
      <div class="s">${[ltPeople(L.receivers).names && '致 ' + ltPeople(L.receivers).names, c && c.title, L.sentDate ? '寄出 ' + dlabel(L.sentDate) : '更新 ' + new Date(L.updatedAt).toLocaleDateString('zh-TW'), ltPages(L) + ' 頁'].filter(Boolean).map(esc).join('　·　')}</div></div></div>`;
  }
  function newLetterDialog(caseId) {
    formDialog({
      title: '撰寫存證信函', saveText: '建立',
      body: `${F.sel('caseId', '案件', caseOpts('（不連結案件）'), caseId || '', { full: true })}
        <div class="tpl-grid">${Object.entries(LT_TPL).map(([k, t], i) => `<label><input type="radio" name="tpl" value="${k}" ${i === 0 ? 'checked' : ''}>${t.n}</label>`).join('')}</div>
        <p class="small muted" style="grid-column:1/-1;margin:0">選擇案件會自動帶入：委任人為寄件人、對造為收件人；「律師函」以事務所律師為寄件人。</p>`,
      onSave(d) { location.hash = '#/letter/' + makeLetter(d.tpl, d.caseId).id; },
    });
  }
  function makeLetter(k, caseId) {
    const t = LT_TPL[k] || LT_TPL.blank; const c = caseId && DB.get('case', caseId); const st = S.get();
    const senders = t.lawyer
      ? [{ name: `${st.firm ? st.firm + '　' : ''}${lawyerName((c && c.ourLawyer) || st.lawyer || '○○○')}`, addr: st.firmAddr || '' }]
      : [{ name: (c && c.client) || '', addr: '' }];
    let body = t.body;
    if (t.lawyer && c && c.client) body = body.replace('○○○（下稱委任人）', `${c.client}（下稱委任人）`);
    return DB.put('letter', { tpl: k, title: t.n, caseId: caseId || '', status: 'draft', senders, receivers: [{ name: (c && c.opponent) || '', addr: '' }], cc: [], body, hang: true, replyDays: 7 });
  }
  function pageLetters(q) {
    setTitle('存證信函', `<button class="btn primary" data-act="newLetter">＋ 撰寫存證信函</button>`);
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
          ${F.text('title', '名稱（內部用）', L.title)}
          ${F.sel('caseId', '案件', caseOpts('（不連結案件）'), L.caseId)}
          ${F.sel('status', '狀態', Object.entries(LT_STATUS).map(([k, v]) => [k, v[0]]), L.status)}
          ${F.text('sentDate', '交寄日', L.sentDate, { type: 'date' })}
          ${F.text('postOffice', '郵局', L.postOffice, { ph: '臺北○○' })}
          ${F.text('postNo', '存證號碼', L.postNo)}
          ${F.text('attach', '附件張數', L.attach, { inputmode: 'numeric' })}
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
      const n = [...FW(body.value.replace(/\s/g, ''))].length;
      $('#ltInfo', ed).textContent = `${n} 字・${ltPages(L)} 頁`;
      const rows = gridRows(body.value.slice(0, body.selectionStart), $('#ltHang', ed).checked);
      const r = Math.max(0, rows.length - 1); const col = rows.length ? rows[r].length : 0;
      $('#ltPos', ed).textContent = `游標位置：第 ${Math.floor(r / LT_ROWS) + 1} 頁 第 ${r % LT_ROWS + 1} 行 第 ${Math.min(col + 1, LT_COLS)} 格`;
    };
    const doSave = () => {
      const L = DB.get('letter', id); if (!L || !ed.isConnected) return;
      $$('.ed-meta .f input, .ed-meta .f select', ed).forEach((el) => { if (el.name) L[el.name] = el.value; });
      L.replyDays = L.replyDays === '' ? '' : +L.replyDays;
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
    const css = `body{font-family:"標楷體","DFKai-SB","BiauKai",serif;font-size:12pt}table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:1pt 3pt;vertical-align:middle}.lt-grid td{width:4.6%;height:20pt;text-align:center;font-size:15pt}.lt-grid th{font-size:8pt;font-weight:normal}.lt-top{text-align:center;font-size:16pt}.lt-memo,.lt-note,.lt-pg{font-size:8pt}.lt-foot{font-size:10pt;margin:4pt 0}.pre{white-space:pre-wrap}`;
    const inner = letterHTML(L).replace(/<\/div>\s*<div class="paper letter">/g, '</div><br clear="all" style="page-break-before:always"><div class="paper letter">');
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><style>@page{size:21cm 29.7cm;margin:1.5cm 1.5cm 1.5cm 2cm}${css}</style></head><body>${inner}</body></html>`;
    download(`存證信函-${L.title}.doc`, html, 'application/msword');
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
        ${F.area('notes', '備註', r.notes)}`,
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
    setTitle('行事曆', `${icsImportBtn()}<button class="btn" data-act="icsAll">匯出到行事曆</button><button class="btn primary" data-act="newEv" data-date="${sel}">＋ 新增</button>`);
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

  let calcState = { rule: 'civ_appeal', base: today(), days: 20, deposit: false, travel: 0, caseId: '' };
  function pageCalc(q) {
    setTitle('期限計算');
    if (q.get('case')) calcState.caseId = q.get('case');
    const r = RULES.find((x) => x.k === calcState.rule) || RULES[0];
    const res = isDate(calcState.base) ? computeDeadline(calcState) : null;
    return `<div class="grid g2"><div class="card"><h2>法定期間計算</h2>
      <div class="grid" style="grid-template-columns:1fr 1fr;gap:12px" id="calcForm">
        ${F.sel('rule', '期間種類', RULES.map((x) => [x.k, `${x.n}（${x.d}日）`]), calcState.rule, { full: true, hint: r.law ? `${r.law}${r.note ? '：' + r.note : ''}` : '' })}
        ${F.text('base', '送達日／起算基準日', calcState.base, { type: 'date' })}
        ${F.text('days', '期間（日）', calcState.days, { type: 'number' })}
        ${F.text('travel', '在途期間（日）', calcState.travel, { type: 'number', hint: '依「法院訴訟當事人在途期間標準」；委任律師住居法院所在地者通常不加計' })}
        ${F.check('deposit', '寄存送達（經 10 日發生效力）', calcState.deposit)}
        ${F.sel('caseId', '加入案件', caseOpts('（不指定）'), calcState.caseId, { full: true })}
      </div>
      <div class="notice" style="margin-top:14px">計算依民法第120條第2項（始日不算入）及第122條（末日為星期六、日、紀念日或其他休息日，以其次日代之）。國定假日以「設定」中的假日表為準，請依行政院人事行政總處公告及颱風停班等情形核對；本工具僅供參考，請自行確認。</div>
    </div>
    <div class="card"><h2>計算結果</h2>${res ? `<div class="muted small">${esc(r.n)}期間屆滿日</div>
      <div class="result-big">${roc(res.end)}（星期${WD[dow(res.end)]}）</div>
      <div class="small muted">西元 ${res.end}　距今 ${diffDays(today(), res.end)} 日</div>
      <ol class="steps">${res.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      <div class="row" style="margin-top:14px"><button class="btn primary" data-act="calcAdd">加入期日（期限）</button></div>` : '<div class="empty">請輸入起算日</div>'}</div></div>`;
  }
  function bindCalc() {
    const f = $('#calcForm'); if (!f) return;
    f.addEventListener('change', (e) => {
      const el = e.target; const n = el.name;
      if (n === 'rule') { const r = RULES.find((x) => x.k === el.value); calcState.rule = el.value; if (r && r.k !== 'custom') calcState.days = r.d; }
      else if (n === 'deposit') calcState.deposit = el.checked;
      else if (n) calcState[n] = el.type === 'number' ? (+el.value || 0) : el.value;
      render();
    });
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
      <div class="card"><h2>國定假日・休息日</h2><p class="small muted" style="margin-top:0">期限計算與行事曆使用。每行一筆：<code>YYYY-MM-DD 名稱</code>。星期六、日自動視為休息日。颱風停班可自行加入。已預載 2026 年（請依人事行政總處公告核對）。</p>
        <textarea id="holidays" rows="12" style="width:100%;font-family:ui-monospace,Menlo,monospace;font-size:13px">${esc(s.holidays)}</textarea>
        <p class="small muted">補行上班日（週末但需上班，每行一個日期）：</p>
        <textarea id="workdays" rows="2" style="width:100%;font-family:ui-monospace,Menlo,monospace;font-size:13px">${esc(s.workdays)}</textarea>
        <div class="row" style="margin-top:8px"><button class="btn primary" data-act="saveHol">儲存假日</button><button class="btn" data-act="resetHol">還原預設</button></div></div>
      <div class="card"><h2>安裝到 iPad／Mac</h2><div class="small" style="line-height:1.8">
        <b>iPad</b>：用 Safari 開啟本頁 → 分享 → 加入主畫面。之後從主畫面開啟為全螢幕 App，可離線使用。<br>
        <b>Mac</b>：Safari（macOS Sonoma 以上）→ 檔案 → 加入 Dock；或 Chrome → 網址列右側「安裝」。<br>
        <b>行事曆雙向同步</b>：「匯出到行事曆」把期日連同提醒加入 Apple 行事曆／Google 日曆；在行事曆中移動過的事件，或個人行程，可從行事曆匯出 .ics 後按「從行事曆匯入」帶回本 App（Mac 行事曆：檔案 → 匯出；Google 日曆：設定 → 匯入與匯出 → 匯出）。<br>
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
    const letters = DB.all('letter').filter((L) => hit(L.title, L.body, L.postNo, ...['senders', 'receivers', 'cc'].flatMap((k) => (L[k] || []).map((x) => x.name))));
    const sec = (n, arr, f) => arr.length ? `<div class="card"><h2>${n}<span class="badge">${arr.length}</span></h2><div class="list">${arr.slice(0, 30).map(f).join('')}</div></div>` : '';
    const total = cases.length + briefs.length + evs.length + rets.length + times.length + logs.length + letters.length;
    return total ? `<div class="grid g2">
      ${sec('案件', cases, (c) => `<div class="item clickable" data-act="go" data-h="#/case/${c.id}"><div class="main-col"><div class="t">${esc(c.title)}</div><div class="s">${esc([c.client, c.court, caseNo(c)].filter(Boolean).join('　·　'))}</div></div></div>`)}
      ${sec('法律顧問', rets, (r) => `<div class="item clickable" data-act="go" data-h="#/retainer/${r.id}"><div class="main-col"><div class="t">${esc(r.client)}</div></div></div>`)}
      ${sec('書狀', briefs, briefItem)}
      ${sec('存證信函', letters, letterItem)}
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
    const navKey = { case: 'cases', brief: 'briefs', letter: 'letters', retainer: 'retainers', cert: 'retainers', card: 'retainers', search: '' }[name] ?? name;
    $$('.nav, .tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.r === navKey || (a.dataset.r === 'more' && ['time', 'calc', 'settings', 'more', 'letters', 'letter'].includes(name))));
    if (name === 'brief') bindBriefEditor();
    if (name === 'letter') bindLetterEditor();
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
      const r = RULES.find((x) => x.k === calcState.rule); const res = computeDeadline(calcState);
      eventForm({}, { type: 'deadline', caseId: calcState.caseId, date: res.end, title: `${r.k === 'custom' ? '' : r.n}期間屆滿`, basis: `${r.law || ''}（${calcState.days}日${+calcState.travel ? `＋在途${calcState.travel}日` : ''}${calcState.deposit ? '，寄存送達' : ''}，送達日 ${rocShort(calcState.base)}）` });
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
    delLetter: async () => { if (await ask('確定刪除這封存證信函？', '刪除')) { window.__flushBrief = null; DB.remove('letter', ltState.id); location.hash = '#/letters'; } },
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
      if (!isDate(L.sentDate)) { toast('請先填寫交寄日'); return; }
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
    resetHol: () => { $('#holidays').value = DEFAULT_HOLIDAYS; },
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
   * boot
   * ================================================================== */
  (async function boot() {
    await Store.init();
    applyTheme();
    render();
    drawTimer();
    setInterval(drawTimer, 1000);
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
