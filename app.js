/* 六法全書 — app.js
 * 純前端、無相依套件。法規資料每部一檔（data/laws/<pcode>.js），需要時才載入。
 * 所有使用者資料（註記、螢光、手寫、書籤、自訂判決函釋）存在本機 IndexedDB
 * （失敗時退回 localStorage），可於「設定」匯出 / 匯入備份。
 * 每條的個人資料鍵值為 `<種類>:<法規代碼>:<條號>`，例如 note:B0000001:184。
 */
(function () {
  'use strict';

  const CAT = window.LAW_CATALOG;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  /* ------------------------------------------------------------------ *
   * storage: IndexedDB key/value with in-memory cache
   * ------------------------------------------------------------------ */
  const Store = {
    cache: new Map(), db: null, mode: 'memory', LS: 'lsa-codex:',
    async init() {
      try {
        this.db = await new Promise((res, rej) => {
          const r = indexedDB.open('lsa-codex', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('kv');
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        const tx = this.db.transaction('kv');
        const st = tx.objectStore('kv');
        const [keys, vals] = await Promise.all([req(st.getAllKeys()), req(st.getAll())]);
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
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
      function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
    },
    get(k, d) { return this.cache.has(k) ? this.cache.get(k) : d; },
    set(k, v) {
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return this.del(k);
      this.cache.set(k, v);
      this._write(k, v);
    },
    del(k) { this.cache.delete(k); this._write(k, undefined); },
    keys(prefix = '') { return [...this.cache.keys()].filter((k) => k.startsWith(prefix)); },
    _write(k, v) {
      try {
        if (this.mode === 'idb') {
          const st = this.db.transaction('kv', 'readwrite').objectStore('kv');
          v === undefined ? st.delete(k) : st.put(v, k);
        } else if (this.mode === 'ls') {
          v === undefined ? localStorage.removeItem(this.LS + k) : localStorage.setItem(this.LS + k, JSON.stringify(v));
        }
      } catch (e) { toast('儲存失敗：' + e.message); }
    },
    async clearAll() {
      for (const k of [...this.cache.keys()]) this.del(k);
    },
  };

  /* ------------------------------------------------------------------ *
   * data helpers
   * ------------------------------------------------------------------ */
  // catalog: every law in the library, in shelf order
  const LAWINFO = new Map();
  CAT.cats.forEach((c) => c.laws.forEach((l) => LAWINFO.set(l.id, { ...l, cat: c.name })));
  const ALL_IDS = [...LAWINFO.keys()];
  const DEFAULT_LAW = 'N0030001';
  // law names as they appear in statute text → id, longest first (民事訴訟法 before 訴訟法 …)
  const ALIAS = Object.entries(CAT.aliases).sort((a, b) => b[0].length - a[0].length);
  // names a reader may type in the search box: full names, short names, aliases
  const TYPED = [...ALIAS, ...[...LAWINFO.values()].filter((l) => l.short !== l.name).map((l) => [l.short, l.id])].sort((a, b) => b[0].length - a[0].length);

  // current law and its indexes (reassigned by setLaw)
  let LAW = null, ARTS = [], ART = new Map(), ORDER = new Map(), ART_CHANGES = new Map(), BUILTIN_CASES = [];

  function indexLaw(law) {
    if (law._art) return law;
    law._art = new Map(law.articles.map((a) => [a.no, a]));
    law._order = new Map(law.articles.map((a, i) => [a.no, i]));
    // chapter ancestry: each chapter's path from the top level (編 › 章 › 節 …)
    const stack = [];
    law.chapters.forEach((c, i) => {
      while (stack.length && law.chapters[stack[stack.length - 1]].lv >= c.lv) stack.pop();
      c.path = [...stack, i];
      stack.push(i);
    });
    return law;
  }
  const loading = new Map();
  function loadLaw(id) {
    if (self.LAWS && self.LAWS[id]) return Promise.resolve(indexLaw(self.LAWS[id]));
    if (!LAWINFO.has(id)) return Promise.reject(new Error('找不到法規 ' + id));
    if (!loading.has(id)) {
      loading.set(id, new Promise((res, rej) => {
        const sc = document.createElement('script');
        sc.src = `data/laws/${id}.js`;
        sc.onload = () => (self.LAWS && self.LAWS[id] ? res(indexLaw(self.LAWS[id])) : rej(new Error('資料格式錯誤')));
        sc.onerror = () => { loading.delete(id); rej(new Error('無法載入（請確認網路，或先在有網路時開啟一次）')); };
        document.head.append(sc);
      }));
    }
    return loading.get(id);
  }
  const loadAll = () => Promise.all(ALL_IDS.map(loadLaw));
  const lawOf = (id) => (id && self.LAWS && self.LAWS[id] ? indexLaw(self.LAWS[id]) : LAW);

  function setLaw(law) {
    LAW = indexLaw(law);
    ARTS = LAW.articles; ART = LAW._art; ORDER = LAW._order;
    ART_CHANGES = new Map();
    (LAW.amendments || []).forEach((am) => am.changes.forEach((c) => {
      if (!ART_CHANGES.has(c.no)) ART_CHANGES.set(c.no, []);
      ART_CHANGES.get(c.no).push({ am, c });
    }));
    BUILTIN_CASES = builtinCases(LAW);
  }
  function builtinCases(law) {
    if (!law._cases) {
      law._cases = [
        ...(law.interps || []).map((j) => ({ id: j.id, type: 'J', title: j.title, date: j.date, topic: j.issue, summary: j.holding, arts: j.arts, url: j.url, src: '全國法規資料庫' })),
        ...(law.cases || []),
      ];
    }
    return law._cases;
  }

  // per-law storage keys
  const kk = (t, no, id = LAW.id) => `${t}:${id}:${no}`; // per article: note / hl / ink / ann / doodle
  const lk = (t, id = LAW.id) => `${t}:${id}`; // per law: stars / last / tocOpen / recent
  const ART_KINDS = ['note', 'hl', 'ink', 'ann', 'doodle'];

  const label = (no) => (no.includes('-') ? `第${no.split('-')[0]}條之${no.split('-')[1]}` : `第${no}條`);
  const shortLabel = (no) => (no.includes('-') ? `${no.split('-')[0]}之${no.split('-')[1]}` : no);
  const rocDate = (d) => (d && d.length === 8 ? `${+d.slice(0, 4) - 1911}.${d.slice(4, 6)}.${d.slice(6, 8)}` : '');
  const rocLong = (d) => (d && d.length === 8 ? `民國 ${+d.slice(0, 4) - 1911} 年 ${+d.slice(4, 6)} 月 ${+d.slice(6, 8)} 日` : '');
  const artText = (a) => a.lines.map((l) => l.t).join('\n');
  const sortNos = (arr, law = LAW) => [...new Set(arr)].sort((a, b) => (law._order.get(a) ?? 1e5) - (law._order.get(b) ?? 1e5));
  // chapter helpers: chPath → 「第二編 債 › 第一章 通則 › 第一節 債之發生」
  const chOf = (a, law = LAW) => (a && a.c >= 0 ? law.chapters[a.c] : null);
  const chPath = (a, law = LAW, sep = ' › ') => { const c = chOf(a, law); return c ? c.path.map((i) => law.chapters[i].t).join(sep) : ''; };
  const chLeaf = (a, law = LAW) => { const c = chOf(a, law); return c ? c.t : ''; };
  const lawName = (id) => (LAWINFO.get(id) || {}).name || '';
  const lawShort = (id) => (LAWINFO.get(id) || {}).short || '';
  const cite = (no, law = LAW) => `${law.name}${label(no)}`;

  function versionsOf(no) {
    const list = ART_CHANGES.get(no) || [];
    const cur = ART.get(no);
    if (!LAW.amendments) return [{ date: LAW.modified, lines: cur ? cur.lines : [], kind: '現行' }];
    if (!list.length) return [{ date: LAW.amendments[0].date, lines: cur ? cur.lines : [], kind: '制定' }];
    const out = [];
    if (list[0].c.type !== 'add') out.push({ date: LAW.amendments[0].date, lines: list[0].c.old, kind: '制定' });
    list.forEach(({ am, c }) => out.push({ date: am.date, lines: c.new, kind: c.type === 'add' ? '增訂' : c.type === 'del' ? '刪除' : '修正' }));
    return out;
  }

  // official history entries that name this article (laws without article-level diff data)
  const histFor = (no, law = LAW) => (law.histories || []).filter((x) => x.nos.includes(no));

  // cases: built-in (curated; 勞基法 only) + 大法官解釋 + user-added (each tagged with its law)
  const TYPE_NAME = { J: '大法官解釋', S: '判決', A: '函釋', O: '其他' };
  const caseLaw = (c) => c.law || DEFAULT_LAW;
  function allCases() { return [...BUILTIN_CASES, ...Store.get('ucases', []).filter((c) => caseLaw(c) === LAW.id)]; }
  function casesFor(no) { return allCases().filter((c) => (c.arts || []).includes(no)); }

  /* ------------------------------------------------------------------ *
   * settings
   * ------------------------------------------------------------------ */
  const DEFAULTS = { showDoodle: true, showAnn: true, fs: 19, font: 'sans', theme: 'auto', pno: 'roman', pencilOnly: true, showNotes: true, showInk: true, xref: true, peek: true };
  let S = {};
  function loadSettings() { S = Object.assign({}, DEFAULTS, Store.get('settings', {})); applySettings(); }
  function saveSettings() { Store.set('settings', S); applySettings(); }
  function applySettings() {
    const r = document.documentElement;
    r.style.setProperty('--fs', S.fs + 'px');
    r.dataset.font = S.font;
    if (S.theme === 'auto') delete r.dataset.theme; else r.dataset.theme = S.theme;
  }

  /* ------------------------------------------------------------------ *
   * text rendering (cross refs + highlights + search hits)
   * ------------------------------------------------------------------ */
  const CN_D = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  function cn2n(s) {
    let n = 0, cur = 0;
    for (const ch of s) {
      if (ch === '千') { n += (cur || 1) * 1000; cur = 0; }
      else if (ch === '百') { n += (cur || 1) * 100; cur = 0; }
      else if (ch === '十') { n += (cur || 1) * 10; cur = 0; }
      else cur = CN_D[ch] ?? 0;
    }
    return n + cur;
  }
  const XREF_RE = /第([〇零一二三四五六七八九十百千]+)條(?:之([一二三四五六七八九十]+))?/g;
  // 「第十一條」→ same law; 「民法第一百八十四條」→ another law in the library
  function xrefs(text, selfNo, law = LAW) {
    const out = [];
    if (!S.xref) return out;
    let m;
    XREF_RE.lastIndex = 0;
    while ((m = XREF_RE.exec(text))) {
      const pre = text.slice(Math.max(0, m.index - 16), m.index);
      const no = cn2n(m[1]) + (m[2] ? '-' + cn2n(m[2]) : '');
      const hit = ALIAS.find(([name]) => pre.endsWith(name));
      if (hit && !/軍刑法$/.test(pre)) {
        const other = hit[1] !== law.id;
        const tl = lawOf(hit[1]);
        if (other && tl.id === hit[1] && !tl._art.has(no)) continue; // loaded and the article does not exist
        if (!other && (!law._art.has(no) || no === selfNo)) continue;
        out.push({ s: m.index - hit[0].length, e: m.index + m[0].length, no, law: other ? hit[1] : null });
        continue;
      }
      if (/(?:條例|規則|細則|辦法|標準|同法|該法|[^本]法|通則|規程)$/.test(pre)) continue;
      if (!law._art.has(no) || no === selfNo) continue;
      out.push({ s: m.index, e: m.index + m[0].length, no, law: law === LAW ? null : law.id });
    }
    return out;
  }

  function renderLineHTML(text, { hls = [], refs = [], hits = [], anns = [] }) {
    const n = text.length;
    if (!n) return '';
    // anns: [{s, e, c, t, idx, end}] — underline s..e; when end=true, show the note after e
    const und = new Array(n).fill('');
    const ins = new Map();
    anns.forEach((a) => {
      for (let i = Math.max(0, a.s); i < Math.min(n, a.e); i++) und[i] = a.c;
      if (a.end) { const p = Math.min(n, Math.max(0, a.e)); if (!ins.has(p)) ins.set(p, []); ins.get(p).push(a); }
    });
    const annHTML = (p) => (ins.get(p) || []).map((a) => `<span class="ann ann-${a.c}" data-ann="${a.idx}" data-t="${esc(a.t)}" role="button" aria-label="註記：${esc(a.t)}"></span>`).join('');
    const col = new Array(n).fill('');
    hls.forEach((r) => { for (let i = Math.max(0, r.s); i < Math.min(n, r.e); i++) col[i] = r.c; });
    const ref = new Array(n).fill(null);
    refs.forEach((r) => { for (let i = r.s; i < r.e; i++) ref[i] = r; });
    const hit = new Array(n).fill(false);
    hits.forEach((r) => { for (let i = r.s; i < r.e; i++) hit[i] = true; });
    let html = annHTML(0), i = 0;
    while (i < n) {
      let j = i + 1;
      while (j < n && col[j] === col[i] && ref[j] === ref[i] && hit[j] === hit[i] && und[j] === und[i] && !ins.has(j)) j++;
      let seg = esc(text.slice(i, j));
      if (hit[i]) seg = `<mark class="h h-hit">${seg}</mark>`;
      if (col[i]) seg = `<mark class="h h-${col[i]}">${seg}</mark>`;
      if (und[i]) seg = `<span class="annu annu-${und[i]}">${seg}</span>`;
      if (ref[i]) seg = `<a class="xref" data-go="${ref[i].no}"${ref[i].law ? ` data-law="${ref[i].law}"` : ''}>${seg}</a>`;
      html += seg + annHTML(j); i = j;
    }
    return html;
  }

  // search terms: whitespace separated, all must match (AND)
  const terms = (q) => String(q || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matchAll = (text, q) => { const t = String(text || '').toLowerCase(); return terms(q).every((w) => t.includes(w)); };
  function findHits(text, q) {
    const out = [];
    const lt = String(text || '').toLowerCase();
    terms(q).forEach((w) => {
      let i = 0;
      while ((i = lt.indexOf(w, i)) >= 0) { out.push({ s: i, e: i + w.length }); i += w.length; }
    });
    return out.sort((a, b) => a.s - b.s);
  }

  const PNO = {
    roman: ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ', 'Ⅺ', 'Ⅻ'],
    circle: ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫'],
  };

  function lineClass(l) { return l.i >= 6 ? 'sub' : l.i >= 4 ? 'item' : 'para'; }

  function articleBodyHTML(a, hitQ, law = LAW) {
    const hl = Store.get(kk('hl', a.no, law.id), []);
    const ann = S.showAnn ? Store.get(kk('ann', a.no, law.id), []) : [];
    const paras = a.lines.filter((l) => l.i === 0).length;
    let p = 0;
    return a.lines.map((l, li) => {
      const cls = lineClass(l);
      let pno = '';
      if (cls === 'para') {
        p++;
        if (paras > 1 && S.pno !== 'none') pno = `<span class="pno" aria-hidden="true">${PNO[S.pno][p - 1] || p}</span>`;
      }
      const inner = renderLineHTML(l.t, { hls: hl.filter((r) => r.l === li), refs: xrefs(l.t, a.no, law), hits: findHits(l.t, hitQ), anns: annsForLine(ann, li) });
      return `<p class="ln ${cls}${cls === 'para' && (paras <= 1 || S.pno === 'none') ? ' single' : ''}" data-li="${li}">${pno}<span class="lt">${inner}</span></p>`;
    }).join('');
  }

  /* ------------------------------------------------------------------ *
   * article card
   * ------------------------------------------------------------------ */
  const openDetail = new Map(); // no -> tab

  function hasMine(no, id = LAW.id) {
    return ART_KINDS.some((t) => Store.cache.has(kk(t, no, id)));
  }

  // inline annotation on the article text: {r:[{l,s,e}], t: text, c: 'r'|'n'|'g'|'v'}
  function annsForLine(list, li) {
    const out = [];
    list.forEach((a, idx) => {
      const last = a.r[a.r.length - 1];
      a.r.forEach((rg) => { if (rg.l === li) out.push({ s: rg.s, e: rg.e, c: a.c, t: a.t, idx, end: rg === last }); });
    });
    return out;
  }
  const ANN_COLORS = [['r', '紅'], ['n', '深藍'], ['g', '綠'], ['v', '紫']];
  function annQuote(no, a, law = LAW) {
    const art = law._art.get(no);
    return a.r.map((rg) => (art.lines[rg.l] || { t: '' }).t.slice(rg.s, rg.e)).join('…');
  }
  function editAnn(no, idx, ranges) {
    const list = Store.get(kk('ann', no), []).slice();
    const isNew = idx == null;
    const a = isNew ? { r: ranges, t: '', c: Store.get('annColor', 'r') } : { ...list[idx] };
    if (!a || !a.r) return;
    let color = a.c;
    const body = h(`<div>
      <p class="muted" style="margin-top:0">${label(no)}：「${esc(annQuote(no, a))}」</p>
      <div class="field"><label for="annText">註記文字（以小字顯示在這段條文後面）</label><textarea id="annText" style="min-height:90px">${esc(a.t)}</textarea></div>
      <div class="field"><label>顏色</label><span class="seg">${ANN_COLORS.map(([k, t]) => `<button data-c="${k}" class="${k === color ? 'on' : ''}"><span class="ann-dot ann-${k}"></span>${t}</button>`).join('')}</span></div>
    </div>`);
    body.querySelector('.seg').onclick = (e) => { const b = e.target.closest('[data-c]'); if (!b) return; color = b.dataset.c; $$('.seg button', body).forEach((x) => x.classList.toggle('on', x === b)); };
    const btns = [{ text: '取消', fn: () => {} }];
    if (!isNew) btns.push({ text: '刪除', cls: 'danger', fn: () => { list.splice(idx, 1); Store.set(kk('ann', no), list); refreshArticle(no); toast('已刪除註記'); } });
    btns.push({ text: '儲存', cls: 'primary', fn: () => {
      const t = $('#annText', body).value.trim();
      if (!t) { toast('請輸入註記文字'); return false; }
      const item = { r: a.r, t, c: color };
      if (isNew) list.push(item); else list[idx] = item;
      list.sort((x, y) => x.r[0].l - y.r[0].l || x.r[0].s - y.r[0].s);
      Store.set(kk('ann', no), list);
      Store.set('annColor', color);
      refreshArticle(no);
    } });
    openDialog(isNew ? '在條文上加註' : '編輯條文註記', body, btns);
    setTimeout(() => { const ta = $('#annText', body); if (ta) ta.focus(); }, 60);
  }

  function badgesHTML(a) {
    const ch = ART_CHANGES.get(a.no) || [];
    const b = [];
    if (ch.length) {
      const last = ch[ch.length - 1];
      const isNew = ch[0].c.type === 'add';
      b.push(`<span class="badge clickable ${isNew && ch.length === 1 ? 'b-new' : 'b-amend'}" data-tab="hist">${isNew && ch.length === 1 ? '增訂' : '修正'} ${last.am.roc}</span>`);
    } else if (!LAW.amendments) {
      const n = histFor(a.no).length;
      if (n) b.push(`<span class="badge clickable b-amend" data-tab="hist" title="修法沿革中提到本條 ${n} 次">修 ${n}</span>`);
    }
    if (a.lines.length === 1 && /^（?刪除）?$/.test(a.lines[0].t)) b.push(`<span class="badge">已刪除</span>`);
    const cs = casesFor(a.no);
    const nJ = cs.filter((c) => c.type === 'J').length, nS = cs.filter((c) => c.type === 'S').length, nA = cs.filter((c) => c.type === 'A').length, nO = cs.filter((c) => c.type === 'O').length;
    if (nJ) b.push(`<span class="badge b-j clickable" data-tab="cases" data-f="J">釋 ${nJ}</span>`);
    if (nS) b.push(`<span class="badge clickable" data-tab="cases" data-f="S">判 ${nS}</span>`);
    if (nA) b.push(`<span class="badge clickable" data-tab="cases" data-f="A">函 ${nA}</span>`);
    if (nO) b.push(`<span class="badge clickable" data-tab="cases" data-f="O">其他 ${nO}</span>`);
    if (LAW.id === 'N0030001' && a.no === '49') b.push(`<span class="badge b-warn">第1項經釋字807失效</span>`);
    return b.join('');
  }

  function renderArticle(a, opts = {}) {
    const starred = Store.get(lk('stars'), []).includes(a.no);
    const el = h(`<article class="art" id="a-${a.no}" data-no="${a.no}">
      <div class="art-head">
        <span class="art-no">${label(a.no)}</span>
        <div class="badges">${badgesHTML(a)}</div>
        <div class="art-tools">
          <button class="icon-btn" data-act="copy" title="複製條文"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg></button>
          <button class="icon-btn ${starred ? 'on' : ''}" data-act="star" title="書籤"><svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg></button>
          <button class="icon-btn" data-act="detail" title="註記／判解／沿革"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg></button>
        </div>
      </div>
      <div class="art-body" data-no="${a.no}">${articleBodyHTML(a, opts.hit)}</div>
    </article>`);
    if (LAW.id === 'N0030001' && a.no === '49') {
      el.querySelector('.art-body').append(h(`<div class="void-note">司法院釋字第807號解釋（110.08.20）：本條第1項規定違反憲法第7條保障性別平等之意旨，應自解釋公布之日起失其效力。</div>`));
    }
    appendPreviews(el, a.no);
    Doodle.observe(el.querySelector('.art-body'));
    if (openDetail.has(a.no)) el.append(renderDetail(a.no, openDetail.get(a.no)));
    return el;
  }

  function appendPreviews(el, no) {
    $$('.note-preview, .ink-preview', el).forEach((x) => x.remove());
    const anchor = el.querySelector('.detail');
    const note = Store.get(kk('note', no));
    if (S.showNotes && note) {
      const p = h(`<div class="note-preview" data-act="open-note"></div>`);
      p.textContent = note;
      el.insertBefore(p, anchor);
    }
    const ink = Store.get(kk('ink', no));
    if (S.showInk && ink && ink.strokes && ink.strokes.length) {
      const p = h(`<div class="ink-preview" data-act="open-ink"><canvas></canvas></div>`);
      el.insertBefore(p, anchor);
      requestAnimationFrame(() => InkPad.renderPreview(p.querySelector('canvas'), ink));
    }
  }

  function refreshArticle(no, keepScroll = true) {
    const old = document.getElementById('a-' + no);
    if (!old) return;
    const a = ART.get(no);
    const main = $('#main');
    const top = old.getBoundingClientRect().top;
    InkPad.disposeIn(old);
    Doodle.unobserve(old.querySelector('.art-body'));
    const nu = renderArticle(a);
    nu.hidden = old.hidden;
    old.replaceWith(nu);
    if (keepScroll) main.scrollTop += nu.getBoundingClientRect().top - top;
    updateTocMarks();
  }

  function refreshBadgesAll() {
    $$('#view-law .art').forEach((el) => { el.querySelector('.badges').innerHTML = badgesHTML(ART.get(el.dataset.no)); });
  }

  /* ------------------------------------------------------------------ *
   * detail panel (tabs)
   * ------------------------------------------------------------------ */
  const TABS = [['note', '註記'], ['ink', '手寫'], ['cases', '判解函釋'], ['hist', '沿革・理由']];

  function renderDetail(no, tab = 'note', filter) {
    const cs = casesFor(no).length;
    const hv = LAW.amendments ? versionsOf(no).length : histFor(no).length;
    const d = h(`<div class="detail" data-no="${no}">
      <div class="tabs">${TABS.map(([k, t]) => `<button class="tab ${k === tab ? 'active' : ''}" data-tabk="${k}">${t}${k === 'cases' && cs ? `<span class="n">${cs}</span>` : ''}${k === 'hist' && hv > (LAW.amendments ? 1 : 0) ? `<span class="n">${hv}${LAW.amendments ? '版' : ''}</span>` : ''}</button>`).join('')}</div>
      <div class="panel"></div>
    </div>`);
    fillPanel(d.querySelector('.panel'), no, tab, filter);
    return d;
  }

  function setDetail(no, tab, filter) {
    const el = document.getElementById('a-' + no);
    if (!el) return;
    const cur = el.querySelector('.detail');
    if (cur) { InkPad.disposeIn(cur); cur.remove(); }
    if (tab === null) { openDetail.delete(no); return; }
    openDetail.set(no, tab);
    el.append(renderDetail(no, tab, filter));
  }

  function fillPanel(panel, no, tab, filter) {
    InkPad.disposeIn(panel);
    panel.innerHTML = '';
    panel._tok = null; // cancels a 沿革 panel that is still loading
    if (tab === 'note') panelNote(panel, no);
    else if (tab === 'ink') panelInk(panel, no);
    else if (tab === 'cases') panelCases(panel, no, filter);
    else if (tab === 'hist') panelHist(panel, no);
  }

  function panelNote(panel, no) {
    const ta = h(`<textarea class="note" placeholder="在此輸入你對 ${label(no)} 的註記、心得、考點、實務見解…（自動儲存）"></textarea>`);
    ta.value = Store.get(kk('note', no), '');
    const status = h(`<span class="saved"></span>`);
    const save = debounce(() => {
      Store.set(kk('note', no), ta.value.trim() ? ta.value : '');
      status.textContent = '已儲存 ' + new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
      const el = document.getElementById('a-' + no);
      if (el) appendPreviews(el, no);
      updateTocMarks();
    }, 500);
    ta.addEventListener('input', save);
    const hl = Store.get(kk('hl', no), []);
    panel.append(ta, h(`<div class="row" style="margin-top:8px;justify-content:space-between"></div>`));
    const row = panel.lastChild;
    row.append(status);
    const dz = h(`<button class="btn small" title="遮蔽註記中的姓名、身分證字號、電話、地址等">去識別化</button>`);
    dz.onclick = () => { if (!ta.value.trim()) { toast('註記是空的'); return; } Deid.open(ta.value, (v) => { ta.value = v; ta.dispatchEvent(new Event('input')); }); };
    row.append(dz);
    if (hl.length) {
      const b = h(`<button class="btn small">清除本條全部螢光（${hl.length}）</button>`);
      b.onclick = async () => { if (await ask('確定清除本條所有螢光標記？', '清除')) { Store.del(kk('hl', no)); refreshArticle(no); } };
      row.append(b);
    }
    const dd = Store.get(kk('doodle', no), []);
    if (dd.length) {
      const b2 = h(`<button class="btn small">清除本條塗鴉（${dd.length} 筆）</button>`);
      b2.onclick = async () => { if (await ask('確定清除本條所有塗鴉？', '清除')) { Store.del(kk('doodle', no)); refreshArticle(no); updateTocMarks(); } };
      row.append(b2);
    }
    panel.append(h(`<p class="muted">提示：在條文上長按並選取文字，可加上螢光標記，或按「加註」把小字註記直接寫在該段條文後面（紅、深藍、綠、紫）。點條文上的註記可編輯或刪除。</p>`));
    setTimeout(() => { if (panel.isConnected && !matchMedia('(pointer:coarse)').matches) ta.focus(); }, 50);
  }

  function panelInk(panel, no) {
    InkPad.mount(panel, no);
  }

  function caseCard(c, opts = {}) {
    const mine = c.id.startsWith('u');
    const cnote = Store.get('cnote:' + c.id, '');
    const el = h(`<div class="case" data-id="${esc(c.id)}">
      <div class="case-h">
        <span class="case-type t-${c.type}">${TYPE_NAME[c.type] || '其他'}</span>
        <span class="case-title">${esc(c.title)}</span>
        <span class="case-date">${esc(c.date || '')}</span>
        ${mine ? '<span class="mine">● 自訂</span>' : ''}
      </div>
      ${c.topic ? `<div class="case-topic">${esc(c.topic)}</div>` : ''}
      <div class="case-body ${opts.clamp ? 'clamp' : ''}">${renderLineHTML(c.summary || '', { hits: findHits(c.summary || '', opts.hit) })}</div>
      ${cnote ? `<div class="case-note">✎ ${esc(cnote)}</div>` : ''}
      <div class="case-foot">
        ${opts.showArts ? `<span class="case-arts">${(c.arts || []).map((n) => `<button data-go="${n}" data-law="${caseLaw(c)}">${caseLaw(c) === LAW.id ? '' : esc(lawShort(caseLaw(c)))}${shortLabel(n)}</button>`).join('')}</span>` : ''}
        ${c.src ? `<span>${esc(c.src)}</span>` : ''}
        ${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">原文 ↗</a>` : ''}
        ${opts.clamp ? `<button class="linkish" data-act="expand">展開全文</button>` : ''}
        <button class="linkish" data-act="cnote">${cnote ? '編輯' : '加'}個人註記</button>
        ${mine ? `<button class="linkish" data-act="edit">編輯</button><button class="linkish" data-act="del" style="color:var(--red)">刪除</button>` : ''}
      </div>
    </div>`);
    return el;
  }

  function panelCases(panel, no, filter) {
    const list = casesFor(no);
    const types = ['J', 'S', 'A', 'O'].filter((t) => list.some((c) => c.type === t));
    let f = filter && types.includes(filter) ? filter : 'all';
    const chips = h(`<div class="chips"></div>`);
    const box = h(`<div></div>`);
    const draw = () => {
      chips.innerHTML = [['all', `全部 ${list.length}`], ...types.map((t) => [t, `${TYPE_NAME[t]} ${list.filter((c) => c.type === t).length}`])]
        .map(([k, t]) => `<button class="chip ${k === f ? 'on' : ''}" data-f="${k}">${t}</button>`).join('');
      box.innerHTML = '';
      const shown = list.filter((c) => f === 'all' || c.type === f).sort(caseSort);
      shown.forEach((c) => box.append(caseCard(c, { clamp: (c.summary || '').length > 260 })));
      if (!shown.length) box.append(h(`<p class="muted">本條尚無收錄的判決、函釋或解釋。你可以按「新增」加入自己整理的資料。</p>`));
    };
    chips.addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) { f = b.dataset.f; draw(); } });
    const add = h(`<div class="row end" style="margin-bottom:10px"><button class="btn primary">＋ 新增判決／函釋</button></div>`);
    add.querySelector('button').onclick = () => editCase(null, no);
    panel.append(add, chips, box);
    draw();
  }

  function caseSort(a, b) {
    const o = { J: 0, S: 1, A: 2, O: 3 };
    return (o[a.type] - o[b.type]) || String(b.date || '').localeCompare(String(a.date || ''), 'zh-Hant');
  }

  /* ---------- 立法院「法條沿革」: every version of an article with its 立法／修正理由 ---------- */
  const histLoading = new Map();
  const hasHist = (id = LAW.id) => !!(LAWINFO.get(id) || {}).hist;
  function loadHist(id) {
    if (self.LAW_HIST && self.LAW_HIST[id]) return Promise.resolve(self.LAW_HIST[id]);
    if (!hasHist(id)) return Promise.resolve(null);
    if (!histLoading.has(id)) {
      histLoading.set(id, new Promise((res, rej) => {
        const sc = document.createElement('script');
        sc.src = `data/laws/${id}.hist.js`;
        sc.onload = () => res(self.LAW_HIST && self.LAW_HIST[id]);
        sc.onerror = () => { histLoading.delete(id); rej(new Error('無法載入沿革資料（請確認網路，或先在有網路時開啟一次）')); };
        document.head.append(sc);
      }));
    }
    return histLoading.get(id);
  }
  // 立法院 dates are 民國 YYYMMDD (the day the Legislative Yuan passed the text)
  const lyDate = (d) => `民國 ${+d.slice(0, 3)} 年 ${+d.slice(3, 5)} 月 ${+d.slice(5, 7)} 日`;
  const lyShort = (d) => `${+d.slice(0, 3)}.${d.slice(3, 5)}.${d.slice(5, 7)}`;
  const REASON = { 制定: '立法理由', 增訂: '增訂理由', 修正: '修正理由' };
  const noReason = (v) => (v.k === '制定' && +v.d.slice(0, 3) < 30 ? '民國 18～19 年制定時的立法理由，立法院資料庫未收錄。' : '立法院資料庫未收錄本次理由。');
  const linesHTML = (lines) => lines.map((l) => `<p class="${lineClass(l)}">${esc(l.t)}</p>`).join('');

  async function panelHistLY(panel, no) {
    const tok = (panel._tok = {});
    panel.append(h(`<p class="muted">載入沿革與理由…</p>`));
    let H;
    try { H = await loadHist(LAW.id); } catch (e) { if (panel._tok === tok) { panel.innerHTML = ''; panel.append(h(`<p class="muted">${esc(e.message)}</p>`)); } return; }
    if (panel._tok !== tok || !panel.isConnected) return;
    panel.innerHTML = '';
    const vs = (H && H.arts[no]) || [];
    const nr = vs.filter((v) => v.r).length;
    panel.append(h(`<div class="hist-h"><h4>${label(no)}的沿革與理由</h4><span class="muted">${vs.length} 個版本・理由 ${nr} 則・日期為立法院三讀通過日・資料來源：立法院法律系統</span></div>`));
    if (!vs.length) { panel.append(h(`<p class="muted">立法院資料庫沒有本條的沿革資料。</p>`)); return; }

    let ctrl = null, sb, sa, out;
    if (vs.length > 1) {
      ctrl = h(`<div class="cmp-ctrl"><b>新舊條文對照</b><select data-k="b"></select><span>對照</span><select data-k="a"></select></div>`);
      const opt = (idx) => vs.map((v, i) => `<option value="${i}" ${i === idx ? 'selected' : ''}>${lyShort(v.d)} ${v.k}${i === vs.length - 1 ? '（現行）' : ''}</option>`).join('');
      sb = ctrl.querySelector('[data-k=b]'); sa = ctrl.querySelector('[data-k=a]');
      sb.innerHTML = opt(vs.length - 1); sa.innerHTML = opt(vs.length - 2);
      out = h(`<div></div>`);
      const draw = () => {
        const nb = vs[+sb.value], na = vs[+sa.value];
        out.innerHTML = '';
        out.append(compareTable(na.lines, nb.lines, `${lyShort(nb.d)} ${nb.k}`, `${lyShort(na.d)} ${na.k}`));
      };
      sb.onchange = sa.onchange = draw;
      ctrl._draw = draw;
      panel.append(ctrl, h(`<div class="legend"><ins class="d">新增文字</ins>　<del class="d">刪除文字</del>　左欄為較新版本，右欄為比較版本</div>`), out);
      draw();
    }

    const list = h(`<div class="vers"></div>`);
    [...vs].reverse().forEach((v, j) => {
      const i = vs.length - 1 - j, isCur = i === vs.length - 1;
      list.append(h(`<div class="ver${isCur ? ' cur' : ''}">
        <div class="ver-h"><span class="tl-date">${lyDate(v.d)}</span><span class="badge ${v.k === '修正' ? 'b-amend' : v.k === '增訂' ? 'b-new' : ''}">${esc(v.k)}</span>${isCur ? '<span class="badge b-j">現行</span>' : ''}
          ${i > 0 ? `<button class="linkish" data-vdiff="${i}">與前一版比較</button>` : ''}</div>
        <div class="ver-r"><div class="vr-h">${REASON[v.k] || '理由'}</div>${v.r ? `<div class="vr-t">${esc(v.r)}</div>` : `<div class="muted">${noReason(v)}</div>`}</div>
        <details class="ver-t"${isCur ? '' : ' open'}><summary>${isCur ? '本版條文（即現行條文）' : '本版條文'}</summary><div class="ver-body">${linesHTML(v.lines)}</div>
          ${v.ly ? `<div class="ver-ly"><span class="muted">立法院資料庫錄載的文字（與現行公布文字的標點或用字略有出入）：</span>${linesHTML(v.ly)}</div>` : ''}</details>
      </div>`));
    });
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-vdiff]');
      if (!b || !ctrl) return;
      const i = +b.dataset.vdiff;
      sb.value = i; sa.value = i - 1; ctrl._draw();
      ctrl.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    panel.append(list);
  }

  function panelHist(panel, no) {
    if (hasHist()) { panelHistLY(panel, no); return; }
    if (!LAW.amendments) {
      // only the official history note is available: list the entries that name this article
      const hs = histFor(no);
      panel.append(h(`<h4>${label(no)}的修法沿革</h4>`));
      if (!hs.length) panel.append(h(`<p class="muted">修法沿革中未逐條列出本條（可能自制定以來未修正，或為全文修正）。完整沿革見上方「修法沿革」。</p>`));
      const ul = h(`<ul class="hist-list"></ul>`);
      hs.forEach((x) => ul.append(h(`<li>${esc(x.t)}</li>`)));
      panel.append(ul, h(`<p class="muted">本法未收錄逐條新舊條文對照；舊條文可至 <a href="${esc(LAW.url.replace('LawAll', 'LawHistory'))}" target="_blank" rel="noopener">全國法規資料庫「法規沿革」</a> 查閱。</p>`));
      return;
    }
    const vs = versionsOf(no);
    if (vs.length === 1) {
      panel.append(h(`<p class="muted">${label(no)}自${rocLong(vs[0].date)}制定公布以來未曾修正。</p>`));
      return;
    }
    const tl = h(`<ul class="timeline"></ul>`);
    vs.forEach((v, i) => {
      tl.append(h(`<li><span class="tl-date">${rocDate(v.date)}</span><span class="tl-type badge ${v.kind === '增訂' ? 'b-new' : v.kind === '制定' ? '' : 'b-amend'}">${v.kind}</span><span>${i === vs.length - 1 ? '（現行）' : ''}</span></li>`));
    });
    panel.append(h(`<h4>條文沿革</h4>`), tl);

    const ctrl = h(`<div class="cmp-ctrl" style="margin-top:14px"><b>新舊條文對照</b>
      <select data-k="b"></select><span>對照</span><select data-k="a"></select></div>`);
    const opt = (sel, idx) => vs.map((v, i) => `<option value="${i}" ${i === idx ? 'selected' : ''}>${rocDate(v.date)} ${v.kind}${i === vs.length - 1 ? '（現行）' : ''}</option>`).join('');
    const sb = ctrl.querySelector('[data-k=b]'), sa = ctrl.querySelector('[data-k=a]');
    sb.innerHTML = opt(sb, vs.length - 1);
    sa.innerHTML = opt(sa, vs.length - 2);
    const out = h(`<div></div>`);
    const draw = () => {
      const nb = vs[+sb.value], na = vs[+sa.value];
      out.innerHTML = '';
      out.append(compareTable(na.lines, nb.lines, `${rocDate(nb.date)} ${nb.kind}`, `${rocDate(na.date)} ${na.kind}`));
    };
    sb.onchange = sa.onchange = draw;
    panel.append(ctrl, h(`<div class="legend"><ins class="d">新增文字</ins>　<del class="d">刪除文字</del>　左欄為較新版本（修正條文），右欄為比較版本（原條文）</div>`), out);
    draw();
  }

  /* ------------------------------------------------------------------ *
   * diff
   * ------------------------------------------------------------------ */
  function diffChars(a, b) {
    let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let s = 0;
    while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    const A = a.slice(p, a.length - s), B = b.slice(p, b.length - s);
    const n = A.length, m = B.length;
    const ops = [];
    if (p) ops.push([0, a.slice(0, p)]);
    if (n === 0 && m) ops.push([1, B]);
    else if (m === 0 && n) ops.push([-1, A]);
    else if (n && m) {
      if (n * m > 4e6) { ops.push([-1, A], [1, B]); }
      else {
        const W = m + 1;
        const dp = new Uint16Array((n + 1) * W);
        for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
          dp[i * W + j] = A[i] === B[j] ? dp[(i + 1) * W + j + 1] + 1 : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
        let i = 0, j = 0;
        const push = (t, c) => { const l = ops[ops.length - 1]; if (l && l[0] === t) l[1] += c; else ops.push([t, c]); };
        while (i < n && j < m) {
          if (A[i] === B[j]) { push(0, A[i]); i++; j++; }
          else if (dp[(i + 1) * W + j] >= dp[i * W + j + 1]) { push(-1, A[i]); i++; }
          else { push(1, B[j]); j++; }
        }
        while (i < n) push(-1, A[i++]);
        while (j < m) push(1, B[j++]);
      }
    }
    if (s) ops.push([0, a.slice(a.length - s)]);
    return cleanup(ops);
  }
  // merge tiny equal islands (≤2 chars) between edits for readability
  function cleanup(ops) {
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 1; i < ops.length - 1; i++) {
        if (ops[i][0] === 0 && ops[i][1].length <= 2 && !ops[i][1].includes('\n') && ops[i - 1][0] !== 0 && ops[i + 1][0] !== 0) {
          const eq = ops[i][1];
          const seq = ops.splice(i - 1, 3);
          let del = '', ins = '';
          seq.forEach(([t, c]) => { if (t <= 0) del += c; if (t >= 0) ins += c; });
          const rep = [];
          if (del) rep.push([-1, del]);
          if (ins) rep.push([1, ins]);
          ops.splice(i - 1, 0, ...rep);
          changed = true;
          break;
        }
      }
      // normalise: combine adjacent same-type and order del before ins
      const norm = [];
      for (const o of ops) {
        const l = norm[norm.length - 1];
        if (l && l[0] === o[0]) l[1] += o[1];
        else norm.push([o[0], o[1]]);
      }
      const n2 = [];
      for (let i = 0; i < norm.length; i++) {
        if (norm[i][0] === 1 && norm[i + 1] && norm[i + 1][0] === -1) { n2.push(norm[i + 1], norm[i]); i++; changed = changed || false; }
        else n2.push(norm[i]);
      }
      ops = n2;
      // merge consecutive del/ins pairs: [-1,a][1,b][-1,c][1,d] -> [-1,a+c][1,b+d]
      for (let i = 0; i + 3 < ops.length; i++) {
        if (ops[i][0] === -1 && ops[i + 1][0] === 1 && ops[i + 2][0] === -1 && ops[i + 3][0] === 1) {
          ops.splice(i, 4, [-1, ops[i][1] + ops[i + 2][1]], [1, ops[i + 1][1] + ops[i + 3][1]]);
          changed = true;
          break;
        }
      }
    }
    return ops;
  }

  function sideLines(ops, keep, tag) {
    const lines = [[]];
    ops.forEach(([t, c]) => {
      if (t !== 0 && t !== keep) return;
      c.split('\n').forEach((part, i) => {
        if (i > 0) lines.push([]);
        if (part) lines[lines.length - 1].push([t, part]);
      });
    });
    return lines.map((segs) => segs.map(([t, c]) => (t === 0 ? esc(c) : `<${tag} class="d">${esc(c)}</${tag}>`)).join(''));
  }

  function compareTable(oldLines, newLines, newTitle, oldTitle) {
    const a = oldLines.map((l) => l.t).join('\n');
    const b = newLines.map((l) => l.t).join('\n');
    const ops = diffChars(a, b);
    const L = (arr, src) => (src.length ? arr.map((x, i) => `<p class="${src[i] ? lineClass(src[i]) : ''}">${x || '&nbsp;'}</p>`).join('') : `<p class="cmp-empty">（無）</p>`);
    return h(`<div class="cmp">
      <div class="cmp-h cmp-new">${esc(newTitle)}</div><div class="cmp-h">${esc(oldTitle)}</div>
      <div class="cmp-new">${L(sideLines(ops, 1, 'ins'), newLines)}</div>
      <div>${L(sideLines(ops, -1, 'del'), oldLines)}</div>
    </div>`);
  }

  /* ------------------------------------------------------------------ *
   * handwriting pad (Apple Pencil friendly)
   * ------------------------------------------------------------------ */
  const InkPad = (() => {
    const LW = 1000; // logical width
    const COLORS = ['#1f2328', '#c0392b', '#1f5fbf', '#1e7f4f', '#b26a00'];
    const pads = new Set();
    let tool = { kind: 'pen', color: COLORS[0], size: 3 };

    function drawStroke(ctx, st, k) {
      const p = st.p;
      if (!p.length) return;
      ctx.save();
      ctx.strokeStyle = st.c; ctx.fillStyle = st.c;
      ctx.globalAlpha = st.a || 1;
      ctx.lineCap = st.a && st.a < 1 ? 'butt' : 'round';
      ctx.lineJoin = 'round';
      if (st.a && st.a < 1) ctx.globalCompositeOperation = 'multiply';
      if (p.length <= 3) {
        ctx.beginPath(); ctx.arc(p[0] * k, p[1] * k, (st.w * k) / 2, 0, Math.PI * 2); ctx.fill();
      } else if (st.a && st.a < 1) {
        ctx.lineWidth = st.w * k;
        ctx.beginPath(); ctx.moveTo(p[0] * k, p[1] * k);
        for (let i = 3; i < p.length; i += 3) ctx.lineTo(p[i] * k, p[i + 1] * k);
        ctx.stroke();
      } else {
        for (let i = 3; i < p.length; i += 3) {
          const pr = (p[i + 2] + p[i - 1]) / 2 || 0.5;
          ctx.lineWidth = Math.max(0.6, st.w * k * (0.45 + pr * 1.1));
          ctx.beginPath(); ctx.moveTo(p[i - 3] * k, p[i - 2] * k); ctx.lineTo(p[i] * k, p[i + 1] * k); ctx.stroke();
        }
      }
      ctx.restore();
    }

    function renderTo(canvas, data, cssW) {
      const dpr = window.devicePixelRatio || 1;
      const k = cssW / LW;
      const cssH = data.h * k;
      canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
      canvas.style.height = cssH + 'px';
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      data.strokes.forEach((s) => drawStroke(ctx, s, k));
      return { ctx, k };
    }

    function renderPreview(canvas, data) {
      const w = canvas.parentElement.clientWidth || 600;
      // crop to used height
      let maxY = 0;
      data.strokes.forEach((s) => { for (let i = 1; i < s.p.length; i += 3) maxY = Math.max(maxY, s.p[i] + s.w); });
      renderTo(canvas, { h: Math.min(data.h, maxY + 20), strokes: data.strokes }, w);
    }

    function mount(panel, no) {
      const data = JSON.parse(JSON.stringify(Store.get(kk('ink', no), { h: 520, strokes: [] })));
      const hist = [];
      const ui = h(`<div>
        <div class="ink-tools">
          ${COLORS.map((c) => `<button class="pen" data-color="${c}" style="background:${c}" aria-label="筆色"></button>`).join('')}
          <span class="seg"><button data-size="2">細</button><button data-size="3">中</button><button data-size="6">粗</button></span>
          <button class="btn small tool" data-kind="hl">螢光筆</button>
          <button class="btn small tool" data-kind="eraser">橡皮擦</button>
          <button class="btn small tool" data-act="undo">復原</button>
          <button class="btn small tool" data-act="more">加長</button>
          <button class="btn small tool danger" data-act="clear">清空</button>
          <button class="btn small tool" data-act="write">✍︎ 書寫模式</button>
        </div>
        <div class="ink-wrap"><canvas></canvas><span class="ink-hint"></span></div>
        <p class="muted">${S.pencilOnly ? '目前設定「僅 Apple Pencil 書寫」：手指可捲動頁面，Pencil 直接書寫。' : '書寫模式開啟時，手指與 Pencil 都能書寫；關閉書寫模式即可用手指捲動。'}（可於設定切換）</p>
      </div>`);
      panel.append(ui);
      const wrap = $('.ink-wrap', ui), canvas = $('canvas', ui), hint = $('.ink-hint', ui);
      let writing = S.pencilOnly ? true : false;
      let ctx, k, cur = null, cssW = 0;

      const syncTools = () => {
        $$('.pen', ui).forEach((b) => b.classList.toggle('on', tool.kind !== 'eraser' && b.dataset.color === tool.color));
        $$('[data-size]', ui).forEach((b) => b.classList.toggle('on', +b.dataset.size === tool.size));
        $$('[data-kind]', ui).forEach((b) => b.classList.toggle('on', b.dataset.kind === tool.kind));
        const wb = $('[data-act=write]', ui);
        wb.classList.toggle('on', writing);
        wb.style.display = S.pencilOnly ? 'none' : '';
        wrap.classList.toggle('writing', writing && !S.pencilOnly);
        hint.textContent = S.pencilOnly ? 'Apple Pencil 書寫' : writing ? '書寫中' : '書寫模式關閉';
      };
      const redraw = () => {
        cssW = wrap.clientWidth;
        if (!cssW) return;
        ({ ctx, k } = renderTo(canvas, data, cssW));
      };
      const save = debounce(() => {
        Store.set(kk('ink', no), data.strokes.length ? data : null);
        const el = document.getElementById('a-' + no);
        if (el) appendPreviews(el, no);
        updateTocMarks();
      }, 400);
      const snap = () => { hist.push(JSON.stringify(data.strokes)); if (hist.length > 40) hist.shift(); };
      const pos = (e) => {
        const r = canvas.getBoundingClientRect();
        return [(e.clientX - r.left) / k, (e.clientY - r.top) / k, e.pressure || 0.5];
      };
      const accept = (e) => {
        if (S.pencilOnly) return e.pointerType === 'pen' || e.pointerType === 'mouse';
        return writing;
      };
      const eraseAt = (x, y) => {
        const r = 14;
        const before = data.strokes.length;
        data.strokes = data.strokes.filter((s) => {
          for (let i = 0; i < s.p.length; i += 3) if (Math.hypot(s.p[i] - x, s.p[i + 1] - y) < r + s.w) return false;
          return true;
        });
        if (data.strokes.length !== before) redraw();
      };

      canvas.addEventListener('pointerdown', (e) => {
        if (!accept(e)) return;
        e.preventDefault();
        canvas.setPointerCapture(e.pointerId);
        snap();
        const [x, y, p] = pos(e);
        if (tool.kind === 'eraser') { cur = { erase: true }; eraseAt(x, y); return; }
        cur = tool.kind === 'hl' ? { c: tool.color === COLORS[0] ? '#ffd400' : tool.color, w: 18, a: 0.35, p: [x, y, p] } : { c: tool.color, w: tool.size, p: [x, y, p] };
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!cur) return;
        e.preventDefault();
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        for (const ev of evs) {
          const [x, y, p] = pos(ev);
          if (cur.erase) { eraseAt(x, y); continue; }
          cur.p.push(x, y, p);
          if (!cur.a) drawStroke(ctx, { c: cur.c, w: cur.w, p: cur.p.slice(-6) }, k);
        }
        if (cur.a) { redraw(); drawStroke(ctx, cur, k); }
      });
      const end = () => {
        if (!cur) return;
        if (!cur.erase) {
          cur.p = cur.p.map((v, i) => (i % 3 === 2 ? Math.round(v * 100) / 100 : Math.round(v * 10) / 10));
          data.strokes.push(cur);
          if (cur.a) redraw();
        }
        cur = null;
        save();
      };
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);
      // Pencil-only: block scrolling only for stylus touches (Safari exposes touchType)
      const blockStylus = (e) => { if (S.pencilOnly && [...e.touches].some((t) => t.touchType === 'stylus')) e.preventDefault(); };
      canvas.addEventListener('touchstart', blockStylus, { passive: false });
      canvas.addEventListener('touchmove', blockStylus, { passive: false });

      ui.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.color) { tool.color = b.dataset.color; if (tool.kind === 'eraser') tool.kind = 'pen'; }
        if (b.dataset.size) { tool.size = +b.dataset.size; if (tool.kind !== 'pen') tool.kind = 'pen'; }
        if (b.dataset.kind) tool.kind = tool.kind === b.dataset.kind ? 'pen' : b.dataset.kind;
        const act = b.dataset.act;
        if (act === 'undo' && hist.length) { data.strokes = JSON.parse(hist.pop()); redraw(); save(); }
        if (act === 'more') { data.h += 300; redraw(); save(); }
        if (act === 'clear' && data.strokes.length) ask('清空本條所有手寫內容？', '清空').then((ok) => { if (ok) { snap(); data.strokes = []; data.h = 520; redraw(); save(); } });
        if (act === 'write') writing = !writing;
        syncTools();
      });

      const ro = new ResizeObserver(() => { if (Math.abs(wrap.clientWidth - cssW) > 1) redraw(); });
      ro.observe(wrap);
      const pad = { panel, dispose: () => ro.disconnect() };
      pads.add(pad);
      syncTools();
      requestAnimationFrame(redraw);
    }

    function disposeIn(el) {
      for (const p of [...pads]) if (el.contains(p.panel) || p.panel === el) { p.dispose(); pads.delete(p); }
    }
    return { mount, disposeIn, renderPreview };
  })();

  /* ------------------------------------------------------------------ *
   * doodle: Apple Pencil drawing directly on the article text.
   * Each stroke is anchored to a character (line index + offset) and stored
   * in em units relative to that character, so it follows the text when the
   * font size or the page width changes.
   * stroke: {l, o, p:[dx,dy,pressure,...] (em), c, w (em), a (alpha)}
   * ------------------------------------------------------------------ */
  const Doodle = (() => {
    const COLORS = [['#c62828', '紅'], ['#1a3a8f', '深藍'], ['#1f2328', '黑'], ['#1b7a43', '綠'], ['#ffd400', '螢光', true]];
    let on = false;
    let tool = { c: COLORS[0][0], w: 0.11, hl: false, eraser: false };
    const undo = [];
    let io = null;
    const bodies = new Set();
    const rendered = new WeakMap(); // canvas -> [{i, pts:[x,y,...] in canvas px}]

    function ensureIO() {
      if (io) return io;
      io = new IntersectionObserver((ents) => ents.forEach((e) => (e.isIntersecting ? attach(e.target) : detach(e.target))), { root: $('#main'), rootMargin: '800px 0px' });
      return io;
    }
    function observe(body) { bodies.add(body); ensureIO().observe(body); }
    function unobserve(body) { if (io) io.unobserve(body); bodies.delete(body); }
    const strokes = (no) => Store.get(kk('doodle', no), []);
    const need = (no) => on || (S.showDoodle && strokes(no).length > 0);

    function textNodes(lt) {
      const out = [];
      const w = document.createTreeWalker(lt, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) out.push(n);
      return out;
    }
    function charRect(body, l, o) {
      const ln = body.querySelector(`.ln[data-li="${l}"] .lt`);
      if (!ln) return null;
      let acc = 0;
      const nodes = textNodes(ln);
      for (const n of nodes) {
        if (o < acc + n.length) {
          const r = document.createRange();
          r.setStart(n, o - acc); r.setEnd(n, o - acc + 1);
          const rs = r.getClientRects();
          return rs[0] || r.getBoundingClientRect();
        }
        acc += n.length;
      }
      return ln.getBoundingClientRect();
    }
    function anchorAt(body, x, y) {
      let best = null;
      $$('.ln', body).forEach((ln) => {
        const lt = ln.querySelector('.lt');
        let acc = 0;
        textNodes(lt).forEach((n) => {
          const r = document.createRange();
          for (let i = 0; i < n.length; i++) {
            r.setStart(n, i); r.setEnd(n, i + 1);
            const rc = r.getClientRects()[0];
            if (!rc) continue;
            const dy = y < rc.top ? rc.top - y : y > rc.bottom ? y - rc.bottom : 0;
            const dx = x < rc.left ? rc.left - x : x > rc.right ? x - rc.right : 0;
            const d = dy * 4 + dx;
            if (!best || d < best.d) best = { d, l: +ln.dataset.li, o: acc + i, rc };
          }
          acc += n.length;
        });
      });
      return best;
    }
    const fsOf = (body) => parseFloat(getComputedStyle(body).fontSize) || 19;

    function strokeStyle(ctx, st, fs) {
      ctx.strokeStyle = st.c; ctx.fillStyle = st.c;
      ctx.globalAlpha = st.a || 1;
      ctx.lineCap = st.a ? 'butt' : 'round'; ctx.lineJoin = 'round';
      ctx.lineWidth = st.w * fs;
    }
    function drawPts(ctx, st, pts, fs) {
      ctx.save();
      strokeStyle(ctx, st, fs);
      if (pts.length <= 3) { ctx.beginPath(); ctx.arc(pts[0], pts[1], (st.w * fs) / 2, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
      if (st.a) {
        ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
        for (let i = 3; i < pts.length; i += 3) ctx.lineTo(pts[i], pts[i + 1]);
        ctx.stroke();
      } else {
        for (let i = 3; i < pts.length; i += 3) {
          const pr = (pts[i + 2] + pts[i - 1]) / 2 || 0.5;
          ctx.lineWidth = Math.max(0.7, st.w * fs * (0.5 + pr));
          ctx.beginPath(); ctx.moveTo(pts[i - 3], pts[i - 2]); ctx.lineTo(pts[i], pts[i + 1]); ctx.stroke();
        }
      }
      ctx.restore();
    }

    function draw(body) {
      const cv = body.querySelector('canvas.doodle');
      if (!cv) return;
      const dpr = window.devicePixelRatio || 1;
      const cr = cv.getBoundingClientRect();
      cv.width = Math.round(cr.width * dpr); cv.height = Math.round(cr.height * dpr);
      const ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cr.width, cr.height);
      const fs = fsOf(body);
      const out = [];
      if (S.showDoodle || on) {
        strokes(body.dataset.no).forEach((st, i) => {
          const rc = charRect(body, st.l, st.o);
          if (!rc) return;
          const ox = rc.left - cr.left, oy = rc.top - cr.top;
          const pts = [];
          for (let k = 0; k < st.p.length; k += 3) pts.push(ox + st.p[k] * fs, oy + st.p[k + 1] * fs, st.p[k + 2]);
          drawPts(ctx, st, pts, fs);
          out.push({ i, pts, w: st.w * fs });
        });
      }
      rendered.set(cv, out);
    }

    function attach(body) {
      if (!body.isConnected || !need(body.dataset.no)) { detach(body); return; }
      let cv = body.querySelector('canvas.doodle');
      if (!cv) {
        cv = document.createElement('canvas');
        cv.className = 'doodle';
        body.append(cv);
        bindCanvas(cv, body);
      }
      draw(body);
    }
    function detach(body) { const cv = body.querySelector('canvas.doodle'); if (cv) cv.remove(); }
    function refreshVisible() {
      const mr = $('#main').getBoundingClientRect();
      for (const b of [...bodies]) {
        if (!b.isConnected) { unobserve(b); continue; }
        if (!need(b.dataset.no)) { detach(b); continue; }
        // measure the card, not the body: off-screen cards are not laid out (content-visibility)
        const r = (b.closest('.art') || b).getBoundingClientRect();
        if (r.bottom > mr.top - 800 && r.top < mr.bottom + 800) attach(b); else detach(b);
      }
    }

    function save(no, list) { Store.set(kk('doodle', no), list); updateTocMarks(); }

    function bindCanvas(cv, body) {
      const no = body.dataset.no;
      let cur = null;
      const accept = (e) => on && (S.pencilOnly ? e.pointerType === 'pen' || e.pointerType === 'mouse' : true);
      const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, e.pressure || 0.5]; };
      const eraseAt = (x, y) => {
        const hits = new Set();
        (rendered.get(cv) || []).forEach((rs) => {
          for (let k = 0; k < rs.pts.length; k += 3) if (Math.hypot(rs.pts[k] - x, rs.pts[k + 1] - y) < 12 + rs.w) { hits.add(rs.i); break; }
        });
        if (!hits.size) return;
        const list = strokes(no);
        undo.push({ no, list });
        save(no, list.filter((_, i) => !hits.has(i)));
        draw(body);
      };
      cv.addEventListener('pointerdown', (e) => {
        if (!accept(e)) return;
        e.preventDefault();
        cv.setPointerCapture(e.pointerId);
        const [x, y, p] = local(e);
        if (tool.eraser) { cur = { erase: true }; eraseAt(x, y); return; }
        cur = { pts: [x, y, p], cx: [e.clientX], cy: [e.clientY] };
      });
      cv.addEventListener('pointermove', (e) => {
        if (!cur) return;
        e.preventDefault();
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        const ctx = cv.getContext('2d');
        const fs = fsOf(body);
        for (const ev of evs) {
          const [x, y, p] = local(ev);
          if (cur.erase) { eraseAt(x, y); continue; }
          cur.pts.push(x, y, p); cur.cx.push(ev.clientX); cur.cy.push(ev.clientY);
          if (!tool.hl) drawPts(ctx, { c: tool.c, w: tool.w }, cur.pts.slice(-6), fs);
        }
        if (tool.hl && !cur.erase) { draw(body); drawPts(ctx, { c: tool.c, w: 0.9, a: 0.32 }, cur.pts, fs); }
      });
      const end = () => {
        if (!cur) return;
        const c = cur; cur = null;
        if (c.erase) return;
        // anchor to the character nearest the stroke's centre
        const minX = Math.min(...c.cx), maxX = Math.max(...c.cx), minY = Math.min(...c.cy), maxY = Math.max(...c.cy);
        cv.style.pointerEvents = 'none';
        const an = anchorAt(body, (minX + maxX) / 2, (minY + maxY) / 2);
        cv.style.pointerEvents = '';
        if (!an) { draw(body); return; }
        const fs = fsOf(body);
        const cr = cv.getBoundingClientRect();
        const ox = an.rc.left - cr.left, oy = an.rc.top - cr.top;
        const rel = [];
        for (let k = 0; k < c.pts.length; k += 3) rel.push(+((c.pts[k] - ox) / fs).toFixed(3), +((c.pts[k + 1] - oy) / fs).toFixed(3), +c.pts[k + 2].toFixed(2));
        const st = tool.hl ? { l: an.l, o: an.o, p: rel, c: tool.c, w: 0.9, a: 0.32 } : { l: an.l, o: an.o, p: rel, c: tool.c, w: tool.w };
        const list = strokes(no);
        undo.push({ no, list });
        if (undo.length > 60) undo.shift();
        save(no, [...list, st]);
        draw(body);
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      const blockStylus = (e) => { if (on && S.pencilOnly && [...e.touches].some((t) => t.touchType === 'stylus')) e.preventDefault(); };
      cv.addEventListener('touchstart', blockStylus, { passive: false });
      cv.addEventListener('touchmove', blockStylus, { passive: false });
    }

    // floating toolbar
    let bar = null;
    function buildBar() {
      bar = h(`<div class="dbar" role="toolbar" aria-label="塗鴉工具">
        ${COLORS.map(([c, t, hl]) => `<button class="sw" data-c="${c}" ${hl ? 'data-hl="1"' : ''} style="background:${c}" aria-label="${t}" title="${t}"></button>`).join('')}
        <span class="sep"></span>
        <span class="seg"><button data-w="0.07">細</button><button data-w="0.11">中</button><button data-w="0.2">粗</button></span>
        <button class="btn small" data-act="eraser">橡皮擦</button>
        <button class="btn small" data-act="undo">復原</button>
        <button class="btn small primary" data-act="done">完成</button>
      </div>`);
      bar.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.c) { tool.c = b.dataset.c; tool.hl = !!b.dataset.hl; tool.eraser = false; }
        if (b.dataset.w) { tool.w = +b.dataset.w; tool.eraser = false; if (tool.hl) { tool.hl = false; tool.c = COLORS[0][0]; } }
        if (b.dataset.act === 'eraser') tool.eraser = !tool.eraser;
        if (b.dataset.act === 'undo') {
          const u = undo.pop();
          if (u) { save(u.no, u.list); const body = $(`#a-${CSS.escape(u.no)} .art-body`); if (body) draw(body); }
          else toast('沒有可復原的筆畫');
        }
        if (b.dataset.act === 'done') { setMode(false); return; }
        sync();
      });
      document.body.append(bar);
    }
    function sync() {
      if (!bar) return;
      $$('.sw', bar).forEach((b) => b.classList.toggle('on', !tool.eraser && b.dataset.c === tool.c && !!b.dataset.hl === tool.hl));
      $$('[data-w]', bar).forEach((b) => b.classList.toggle('on', !tool.hl && !tool.eraser && +b.dataset.w === tool.w));
      $('[data-act=eraser]', bar).classList.toggle('on', tool.eraser);
    }
    function setMode(v) {
      on = v;
      document.body.classList.toggle('doodling', on);
      document.body.classList.toggle('doodle-finger', on && !S.pencilOnly);
      $('#btnDoodle').classList.toggle('on', on);
      if (on) {
        if (!bar) buildBar();
        bar.hidden = false; sync();
        if (curView !== 'law') showView('law');
        window.getSelection().removeAllRanges();
        toast(S.pencilOnly ? '塗鴉模式：用 Apple Pencil 直接在條文上畫，手指照常捲動' : '塗鴉模式：手指或 Pencil 都可直接在條文上畫');
      } else if (bar) bar.hidden = true;
      refreshVisible();
    }
    const onResize = debounce(() => { for (const b of bodies) if (b.isConnected && b.querySelector('canvas.doodle')) draw(b); }, 150);
    window.addEventListener('resize', onResize);
    return { observe, unobserve, setMode, toggle: () => setMode(!on), refreshVisible, get on() { return on; }, redraw: onResize, reset: () => { undo.length = 0; } };
  })();

  /* ------------------------------------------------------------------ *
   * highlight via text selection
   * ------------------------------------------------------------------ */
  const hlbar = $('#hlbar');
  let selInfo = null;

  function offsetIn(lineEl, node, off) {
    const lt = lineEl.querySelector('.lt');
    const r = document.createRange();
    r.setStart(lt, 0);
    try { r.setEnd(node, off); } catch (e) { return 0; }
    return r.toString().length;
  }

  function readSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const rg = sel.getRangeAt(0);
    const body = (rg.commonAncestorContainer.nodeType === 1 ? rg.commonAncestorContainer : rg.commonAncestorContainer.parentElement).closest('.art-body');
    if (!body) return null;
    const no = body.dataset.no;
    const lines = $$('.ln', body);
    const ranges = [];
    lines.forEach((ln) => {
      const lt = ln.querySelector('.lt');
      if (!rg.intersectsNode(lt)) return;
      const len = lt.textContent.length;
      let s = 0, e = len;
      if (lt.contains(rg.startContainer)) s = offsetIn(ln, rg.startContainer, rg.startOffset);
      if (lt.contains(rg.endContainer)) e = offsetIn(ln, rg.endContainer, rg.endOffset);
      if (e > s) ranges.push({ l: +ln.dataset.li, s, e });
    });
    if (!ranges.length) return null;
    return { no, ranges, text: sel.toString(), rect: rg.getBoundingClientRect() };
  }

  const onSel = debounce(() => {
    selInfo = readSelection();
    if (!selInfo) { hlbar.hidden = true; return; }
    hlbar.hidden = false;
    const r = selInfo.rect, bw = hlbar.offsetWidth, bh = hlbar.offsetHeight;
    let top = r.bottom + 12;
    if (top + bh > window.innerHeight - 10) top = r.top - bh - 12;
    hlbar.style.top = Math.max(70, top) + 'px';
    hlbar.style.left = Math.min(window.innerWidth - bw - 8, Math.max(8, r.left + r.width / 2 - bw / 2)) + 'px';
  }, 180);
  document.addEventListener('selectionchange', onSel);

  function applyHighlight(no, ranges, c) {
    let hl = Store.get(kk('hl', no), []).slice();
    ranges.forEach((nr) => {
      const next = [];
      hl.forEach((r) => {
        if (r.l !== nr.l || r.e <= nr.s || r.s >= nr.e) { next.push(r); return; }
        if (r.s < nr.s) next.push({ ...r, e: nr.s });
        if (r.e > nr.e) next.push({ ...r, s: nr.e });
      });
      if (c !== 'x') next.push({ l: nr.l, s: nr.s, e: nr.e, c });
      hl = next;
    });
    hl.sort((a, b) => a.l - b.l || a.s - b.s);
    Store.set(kk('hl', no), hl);
    refreshArticle(no);
  }

  hlbar.addEventListener('pointerdown', (e) => e.preventDefault()); // keep selection
  hlbar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !selInfo) return;
    const { no, ranges, text } = selInfo;
    if (b.dataset.c) applyHighlight(no, ranges, b.dataset.c);
    if (b.dataset.act === 'note') editAnn(no, null, ranges);
    if (b.dataset.act === 'copy') copyText(`「${text.trim()}」（${cite(no)}）`, '已複製並附上出處');
    window.getSelection().removeAllRanges();
    hlbar.hidden = true;
  });

  /* ------------------------------------------------------------------ *
   * views
   * ------------------------------------------------------------------ */
  let curView = 'law';
  function showView(v, push = true) {
    curView = v;
    closePeek();
    if (document.activeElement !== $('#search')) $('#searchPop').hidden = true;
    $$('.view').forEach((x) => x.classList.toggle('active', x.id === 'view-' + v));
    $$('.view-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    if (v === 'lib') renderLib();
    if (v === 'amend') renderAmend();
    if (v === 'cases') renderCasesView();
    if (v === 'mine') renderMine();
    if (v !== 'law' && v !== 'search') $('#main').scrollTop = 0;
    if (push && v !== 'search') history.replaceState(null, '', location.pathname + location.search + (v === 'law' ? '' : '#' + v));
    document.body.classList.remove('toc-open');
  }

  function renderLaw() {
    const v = $('#view-law');
    InkPad.disposeIn(v);
    v.innerHTML = '';
    v.append(h(`<div class="law-head"><div class="lh-cat">${esc(LAWINFO.get(LAW.id).cat)}</div><h1>${esc(LAW.name)}</h1>
      <div class="meta">現行法　${rocLong(LAW.modified)}修正公布｜全 ${ARTS.length} 條｜資料來源：<a href="${esc(LAW.url)}" target="_blank" rel="noopener">全國法規資料庫</a></div>
      ${LAW.effNote ? `<details class="eff-note"><summary>施行日期附註</summary><div>${esc(LAW.effNote)}</div></details>` : ''}</div>`));
    let last = -1;
    const frag = document.createDocumentFragment();
    ARTS.forEach((a) => {
      // emit every heading between the previous article's chapter and this one (編 › 章 › 節 …)
      if (a.c > last) {
        for (let i = last + 1; i <= a.c; i++) {
          const c = LAW.chapters[i];
          frag.append(h(`<div class="chapter-title lv-${Math.min(c.lv, 4)}" id="ch-${i}" data-lv="${c.lv}">${esc(c.t)}</div>`));
        }
        last = a.c;
      }
      frag.append(renderArticle(a));
    });
    v.append(h(`<div class="lawbar" id="lawbar">
      <span class="lb-ch" id="lbCh"></span>
      <span class="lb-filter" role="group" aria-label="篩選條文">${LAW_FILTERS.map(([k, t]) => `<button class="chip ${k === lawFilter ? 'on' : ''}" data-lf="${k}">${t}</button>`).join('')}</span>
      <span class="lb-nav"><button class="icon-btn" data-nav="-1" aria-label="上一條" title="上一條（K）"><svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg></button><button class="icon-btn" data-nav="1" aria-label="下一條" title="下一條（J）"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button></span>
    </div>`));
    v.append(frag);
    v.append(h(`<div class="empty lf-empty" hidden></div>`));
    v.append(h(`<div class="disclaimer">條文取自法務部全國法規資料庫（${esc(CAT.updated.split(' ')[0])} 版）${LAW.interps ? '；歷次修正條文與大法官解釋亦同；判決要旨係摘錄自司法院裁判書系統中法院引用之文字，函釋則為法院判決中引用之主管機關函號與內容摘錄' : ''}。僅供學習參考，實際引用請以原文為準。個人註記僅儲存在本裝置，請定期於「設定」匯出備份。</div>`));
    observeArticles();
    applyLawFilter();
  }

  /* ---------- law view filter (全部 / 書籤 / 有筆記) ---------- */
  const LAW_FILTERS = [['all', '全部'], ['star', '★ 書籤'], ['mine', '✎ 有筆記']];
  let lawFilter = 'all';
  function applyLawFilter() {
    const v = $('#view-law');
    let shown = 0;
    $$('.art', v).forEach((el) => {
      const no = el.dataset.no;
      const ok = lawFilter === 'all' || (lawFilter === 'star' ? Store.get(lk('stars'), []).includes(no) : hasMine(no));
      el.hidden = !ok;
      if (ok) shown++;
    });
    // hide chapter titles whose articles are all hidden
    $$('.chapter-title', v).forEach((t) => {
      const lv = +t.dataset.lv;
      let n = t.nextElementSibling, any = false;
      while (n && (n.classList.contains('art') || (n.classList.contains('chapter-title') && +n.dataset.lv > lv))) {
        if (n.classList.contains('art') && !n.hidden) { any = true; break; }
        n = n.nextElementSibling;
      }
      t.hidden = !any;
    });
    $$('#lawbar [data-lf]').forEach((b) => b.classList.toggle('on', b.dataset.lf === lawFilter));
    const empty = $('.lf-empty', v);
    if (empty) {
      empty.hidden = !!shown;
      empty.textContent = lawFilter === 'star' ? '還沒有書籤。點條文右上角的星號即可加入。' : '還沒有做過筆記的條文。';
    }
    Doodle.refreshVisible();
  }
  function setLawFilter(f) {
    lawFilter = f;
    applyLawFilter();
    const bar = $('#lawbar');
    if (bar) $('#main').scrollTop = Math.min($('#main').scrollTop, bar.offsetTop);
  }

  function renderToc() {
    const toc = $('#toc');
    $('#tocTitle').textContent = LAW.short + '・目錄';
    // group articles by their 章 (or 編 when a law has no 章); a 編 above a group becomes a header
    const chs = LAW.chapters;
    const gl = chs.some((c) => c.lv === 2) ? 2 : Math.min(...chs.map((c) => c.lv), 9);
    const groupOf = (a) => { const c = chOf(a); if (!c) return -1; const anc = c.path.filter((i) => chs[i].lv <= gl); return anc.length ? anc[anc.length - 1] : -1; };
    const groups = [];
    ARTS.forEach((a) => { const g = groupOf(a); if (!groups.length || groups[groups.length - 1].g !== g) groups.push({ g, arts: [] }); groups[groups.length - 1].arts.push(a); });
    const big = ARTS.length > 200;
    const saved = Store.get(lk('tocOpen'));
    const openSet = new Set(saved || (big ? [] : groups.map((x) => String(x.g))));
    let part = null, html = '';
    groups.forEach((x) => {
      const c = chs[x.g];
      const top = c && c.path.length > 1 && chs[c.path[0]].lv < c.lv ? c.path[0] : null;
      if (top !== null && top !== part) { part = top; html += `<div class="toc-part">${esc(chs[top].t)}</div>`; }
      html += `<details ${openSet.has(String(x.g)) ? 'open' : ''} data-g="${x.g}"><summary><span>${esc(c ? c.t : '條文')}</span><span class="cnt">${x.arts.length} 條</span></summary>
        <div class="arts">${x.arts.map((a) => `<button data-go="${a.no}" id="t-${a.no}">${shortLabel(a.no)}</button>`).join('')}</div></details>`;
    });
    toc.innerHTML = html;
    $('#btnCollapseAll').textContent = $$('#toc details[open]').length ? '全部收合' : '全部展開';
    if (!toc.dataset.bound) {
      toc.dataset.bound = 1;
      toc.addEventListener('toggle', () => Store.set(lk('tocOpen'), $$('details[open]', toc).map((d) => d.dataset.g)), true);
    }
    updateTocMarks();
  }
  function updateTocMarks() {
    const stars = new Set(Store.get(lk('stars'), []));
    ARTS.forEach((a) => {
      const b = document.getElementById('t-' + a.no);
      if (!b) return;
      b.innerHTML = `${shortLabel(a.no)}${hasMine(a.no) ? '<span class="dot"></span>' : ''}${stars.has(a.no) ? '<span class="star">★</span>' : ''}`;
    });
  }

  let io, curTop = null;
  function observeArticles() {
    if (io) io.disconnect();
    const vis = new Map();
    io = new IntersectionObserver((ents) => {
      ents.forEach((e) => (e.isIntersecting ? vis.set(e.target.dataset.no, e.boundingClientRect.top) : vis.delete(e.target.dataset.no)));
      if (!vis.size || curView !== 'law') return;
      const top = [...vis.keys()].sort((a, b) => ORDER.get(a) - ORDER.get(b))[0];
      curTop = top;
      const lb = $('#lbCh');
      if (lb) lb.textContent = [LAW.short, chPath(ART.get(top)), label(top)].filter(Boolean).join(' › ');
      $$('.toc .arts button.cur').forEach((b) => b.classList.remove('cur'));
      const tb = document.getElementById('t-' + top);
      if (tb) tb.classList.add('cur');
      saveLast(top);
    }, { root: $('#main'), rootMargin: '-10% 0px -70% 0px' });
    $$('#view-law .art').forEach((el) => io.observe(el));
  }
  const saveLast = debounce((no) => Store.set(lk('last'), no), 800);

  // jump to an article of any law in the library
  async function goTo(id, no, opts = {}) {
    if (id && id !== LAW.id) {
      if (opts.remember && curView === 'law' && curTop) Nav.push(curTop);
      try { await openLaw(id, { noScroll: true }); } catch (e) { toast(e.message); return; }
      opts = { ...opts, remember: false };
    }
    if (no) goArticle(no, opts); else if (curView !== 'law') showView('law');
  }

  function goArticle(no, opts = {}) {
    if (!ART.has(no)) { toast(`找不到${LAW.short}${label(no)}`); return; }
    if (opts.remember && curView === 'law' && curTop && curTop !== no) Nav.push(curTop);
    if (curView !== 'law') showView('law');
    const el = document.getElementById('a-' + no);
    if (!el) return;
    if (el.hidden) { lawFilter = 'all'; applyLawFilter(); }
    Nav.recent(no);
    if (opts.hit) {
      const nu = renderArticle(ART.get(no), { hit: opts.hit });
      el.replaceWith(nu);
      setTimeout(() => refreshArticle(no), 6000);
    }
    const target = document.getElementById('a-' + no);
    target.scrollIntoView({ block: 'start', behavior: opts.smooth ? 'smooth' : 'auto' });
    target.classList.remove('flash'); void target.offsetWidth; target.classList.add('flash');
    afterJump();
    if (opts.tab) setDetail(no, opts.tab, opts.filter);
    document.body.classList.remove('toc-open');
  }

  // after a programmatic jump, attach doodle canvases right away instead of waiting for observers
  const afterJump = () => requestAnimationFrame(() => Doodle.refreshVisible());

  /* ---------- navigation: back after jumping, recent, prev / next ---------- */
  const Nav = {
    stack: [],
    pos(no) {
      const el = document.getElementById('a-' + no);
      return el ? el.getBoundingClientRect().top - $('#main').getBoundingClientRect().top : 0;
    },
    push(no) {
      this.stack.push({ law: LAW.id, no, dy: this.pos(no) });
      if (this.stack.length > 30) this.stack.shift();
      this.sync();
    },
    async back() {
      const it = this.stack.pop();
      this.sync();
      if (!it) return;
      if (it.law !== LAW.id) await openLaw(it.law, { noScroll: true });
      if (curView !== 'law') showView('law');
      const el = document.getElementById('a-' + it.no);
      if (!el) return;
      if (el.hidden) { lawFilter = 'all'; applyLawFilter(); }
      $('#main').scrollTop += this.pos(it.no) - it.dy;
      afterJump();
    },
    clear() { this.stack = []; this.sync(); },
    sync() {
      const b = $('#btnBack');
      const it = this.stack[this.stack.length - 1];
      b.hidden = !it;
      if (it) b.innerHTML = `<span>↩ 返回${it.law !== (LAW && LAW.id) ? lawShort(it.law) : ''}${label(it.no)}</span><span class="x" data-x="1" aria-label="不用返回">✕</span>`;
    },
    recent(no) {
      Store.set(lk('recent'), [no, ...Store.get(lk('recent'), []).filter((x) => x !== no)].slice(0, 12));
    },
    step(dir) {
      if (curView !== 'law') showView('law');
      const list = $$('#view-law .art').filter((el) => !el.hidden);
      if (!list.length) return;
      let i = list.findIndex((el) => el.dataset.no === curTop);
      if (i < 0) i = dir > 0 ? -1 : list.length;
      const t = list[Math.max(0, Math.min(list.length - 1, i + dir))];
      t.scrollIntoView({ block: 'start' });
      curTop = t.dataset.no;
      afterJump();
    },
  };

  /* ---------- peek: preview a referenced article without leaving ---------- */
  const peek = $('#peek');
  let peekNo = null, peekLaw = null, peekAnchored = false;
  async function openPeek(no, anchor, lawId) {
    let law = LAW;
    if (lawId && lawId !== LAW.id) {
      try { law = await loadLaw(lawId); } catch (e) { toast(e.message); return; }
    }
    const a = law._art.get(no);
    if (!a) { toast(`${law.short}沒有${label(no)}`); return; }
    peekNo = no; peekLaw = law;
    const other = law !== LAW;
    const starred = Store.get(lk('stars', law.id), []).includes(no);
    peek.innerHTML = `<div class="pk-h"><b>${other ? esc(law.short) : ''}${label(no)}</b><span class="pk-ch">${esc(chPath(a, law))}</span><div class="badges">${other ? '' : badgesHTML(a)}</div>
        <button class="icon-btn" data-pk="close" aria-label="關閉"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="pk-b">${articleBodyHTML(a, '', law)}</div>
      <div class="pk-f"><button class="btn small" data-pk="copy">複製條文</button><button class="btn small" data-pk="star">${starred ? '★ 已加書籤' : '☆ 加書籤'}</button><button class="btn small primary" data-pk="go">前往${other ? esc(law.short) : ''}${label(no)} →</button></div>`;
    $$('.badge', peek).forEach((b) => b.classList.remove('clickable'));
    peek.hidden = false;
    peek.scrollTop = 0;
    const narrow = window.innerWidth < 700 || !anchor;
    peekAnchored = !narrow;
    peek.classList.toggle('sheet', narrow);
    if (narrow) { peek.style.left = peek.style.top = ''; return; }
    const r = anchor.getBoundingClientRect();
    const w = peek.offsetWidth, ph = peek.offsetHeight;
    let top = r.bottom + 8;
    if (top + ph > window.innerHeight - 12) top = Math.max(70, r.top - ph - 8);
    peek.style.top = top + 'px';
    peek.style.left = Math.min(window.innerWidth - w - 12, Math.max(12, r.left + r.width / 2 - w / 2)) + 'px';
  }
  function closePeek() { if (!peek.hidden) { peek.hidden = true; peekNo = null; peekLaw = null; } }
  peek.addEventListener('click', (e) => {
    const t = e.target;
    const x = t.closest('.xref[data-go]');
    if (x) { openPeek(x.dataset.go, x, x.dataset.law || (peekLaw && peekLaw.id)); return; }
    const act = t.closest('[data-pk]')?.dataset.pk;
    if (act === 'close') closePeek();
    if (act === 'copy') copyArticle(peekNo, peekLaw);
    if (act === 'star') { toggleStar(peekNo, peekLaw.id); t.closest('[data-pk]').textContent = Store.get(lk('stars', peekLaw.id), []).includes(peekNo) ? '★ 已加書籤' : '☆ 加書籤'; }
    if (act === 'go') { const no = peekNo, id = peekLaw.id; closePeek(); goTo(id, no, { remember: true, smooth: true }); }
  });

  /* ---------- copy ---------- */
  function articlePlain(no, law = LAW) {
    const a = law._art.get(no);
    const paras = a.lines.filter((l) => l.i === 0).length;
    let p = 0;
    return a.lines.map((l) => {
      if (l.i === 0) { p++; return (paras > 1 ? `${PNO.roman[p - 1] || p} ` : '') + l.t; }
      return (l.i >= 6 ? '　　　' : '　　') + l.t;
    }).join('\n');
  }
  function copyArticle(no, law = LAW) {
    copyText(`${cite(no, law)}\n${articlePlain(no, law)}`, `已複製${law.short}${label(no)}`);
  }
  function copyText(text, msg) {
    const fallback = () => {
      const body = h(`<div><p class="muted" style="margin-top:0">此環境無法直接寫入剪貼簿，請全選後複製：</p><div class="field"><textarea readonly style="min-height:180px"></textarea></div></div>`);
      const ta = $('textarea', body);
      ta.value = text;
      openDialog('複製文字', body, [{ text: '完成', cls: 'primary', fn: () => {} }]);
      setTimeout(() => { ta.focus(); ta.select(); }, 60);
    };
    try {
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => toast(msg || '已複製'), fallback);
      else fallback();
    } catch (e) { fallback(); }
  }

  function toggleStar(no, id = LAW.id) {
    const st = new Set(Store.get(lk('stars', id), []));
    st.has(no) ? st.delete(no) : st.add(no);
    Store.set(lk('stars', id), sortNos([...st], lawOf(id)));
    if (id === LAW.id) {
      const b = $(`#a-${CSS.escape(no)} [data-act=star]`);
      if (b) b.classList.toggle('on', st.has(no));
      updateTocMarks();
    }
    toast(st.has(no) ? `已加入書籤：${lawShort(id)}${label(no)}` : '已移除書籤');
  }

  /* ---------- 背誦模式: highlighted text becomes blanks, tap to reveal ---------- */
  function setCloze(v) {
    document.body.classList.toggle('cloze', v);
    $('#btnCloze').classList.toggle('on', v);
    if (!v) { $$('#view-law mark.rev').forEach((m) => m.classList.remove('rev')); return; }
    if (curView !== 'law') showView('law');
    const n = Store.keys(`hl:${LAW.id}:`).reduce((k, key) => k + Store.get(key, []).length, 0);
    toast(n ? `背誦模式：${n} 處螢光標記變成填空，點一下顯示答案` : '背誦模式：先在條文上用螢光筆標出要背的關鍵字，就會變成填空');
  }

  /* ---------- search history popup ---------- */
  function addSearchHist(q) {
    q = q.trim();
    if (!q || parseRef(q)) return;
    Store.set('qhist', [q, ...Store.get('qhist', []).filter((x) => x !== q)].slice(0, 10));
  }
  function showSearchPop() {
    const si = $('#search'), pop = $('#searchPop');
    const hist = Store.get('qhist', []), rec = Store.get(lk('recent'), []).filter((no) => ART.has(no));
    if (si.value.trim() || document.activeElement !== si) { pop.hidden = true; return; }
    pop.innerHTML = (rec.length ? `<div class="sp-h">${esc(LAW.short)}・最近瀏覽</div><div class="sp-arts">${rec.map((no) => `<button data-sp-go="${no}">${shortLabel(no)}</button>`).join('')}</div>` : '') +
      (hist.length ? `<div class="sp-h">最近搜尋<button class="text-btn" data-sp-clear="1">清除</button></div>${hist.map((q) => `<button class="sp-q" data-sp-q="${esc(q)}"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>${esc(q)}</button>`).join('')}` : '') +
      `<div class="sp-tip">搜尋範圍：${searchAll ? '全部法規' : esc(LAW.name)}（可在結果頁切換）<br>空格分隔可同時搜尋多個關鍵字（例：損害賠償 故意）<br>輸入條號（184）或「法規＋條號」（民法184、刑訴法159-1）按 Enter 直接跳轉</div>`;
    pop.hidden = false;
  }

  /* ---------- personal data across laws ---------- */
  // laws that hold bookmarks, notes, highlights or user cases, in shelf order
  function lawsWithData() {
    const ids = new Set();
    Store.keys().forEach((k) => { const m = k.match(/^(?:note|hl|ink|ann|doodle|stars):([A-Z]\d{7})(?::|$)/); if (m) ids.add(m[1]); });
    Store.get('ucases', []).forEach((c) => ids.add(caseLaw(c)));
    return ALL_IDS.filter((id) => ids.has(id));
  }
  // number of annotated or bookmarked articles per law
  function mineCounts() {
    const m = new Map();
    const add = (id, no) => { if (!m.has(id)) m.set(id, new Set()); m.get(id).add(no); };
    Store.keys().forEach((k) => {
      const a = k.match(/^(?:note|hl|ink|ann|doodle):([A-Z]\d{7}):(.+)$/);
      if (a) add(a[1], a[2]);
      const b = k.match(/^stars:([A-Z]\d{7})$/);
      if (b) Store.get(k, []).forEach((no) => add(b[1], no));
    });
    return m;
  }
  const casesOfLaw = (law) => [...builtinCases(law), ...Store.get('ucases', []).filter((c) => caseLaw(c) === law.id)];
  const notedNos = (law) => law.articles.map((a) => a.no).filter((no) => hasMine(no, law.id));

  /* ---------- notes → Markdown (all laws; their data is loaded by the 我的筆記 view) ---------- */
  // deid: mask personal data in notes, annotations and user-added cases (the statutes stay as they are)
  function notesMarkdown(deid) {
    if (deid) {
      const seen = [];
      notesMarkdown.u = (t) => { seen.push(t); return t; };
      notesMarkdown();
      const ctx = Deid.context(seen.join('\n'));
      notesMarkdown.u = (t) => Deid.apply(t, ctx);
      try { return notesMarkdown().replace('# 六法全書 筆記整理', '# 六法全書 筆記整理（已去識別化）'); } finally { notesMarkdown.u = null; }
    }
    const u = notesMarkdown.u || ((t) => t);
    const ids = lawsWithData().filter((id) => self.LAWS && self.LAWS[id]);
    const out = ['# 六法全書 筆記整理', '', `匯出日期：${new Date().toLocaleDateString('zh-TW')}　法規資料：全國法規資料庫 ${CAT.updated.split(' ')[0]} 版`, ''];
    let any = false;
    ids.forEach((id) => {
      const law = lawOf(id);
      const stars = new Set(Store.get(lk('stars', id), []));
      const cs = casesOfLaw(law);
      const nos = law.articles.map((a) => a.no).filter((no) => stars.has(no) || hasMine(no, id) || cs.some((c) => (c.arts || []).includes(no) && Store.get('cnote:' + c.id)));
      const uc = Store.get('ucases', []).filter((c) => caseLaw(c) === id);
      if (!nos.length && !uc.length) return;
      any = true;
      out.push(`## ${law.name}`, '', `${rocLong(law.modified)}修正`, '');
      let ch = null;
      nos.forEach((no) => {
        const a = law._art.get(no);
        const cp = chPath(a, law);
        if (cp && cp !== ch) { ch = cp; out.push(`**${cp}**`, ''); }
        out.push(`### ${law.short}${label(no)}${stars.has(no) ? ' ★' : ''}`, '');
        articlePlain(no, law).split('\n').forEach((l) => out.push('> ' + l));
        out.push('');
        const hl = Store.get(kk('hl', no, id), []);
        if (hl.length) out.push('**螢光標記**：' + hl.map((r) => `「${(a.lines[r.l] || { t: '' }).t.slice(r.s, r.e)}」`).join('、'), '');
        const anns = Store.get(kk('ann', no, id), []);
        if (anns.length) { out.push('**條文註記**：'); anns.forEach((x) => out.push(`- 「${annQuote(no, x, law)}」：${u(x.t)}`)); out.push(''); }
        const note = Store.get(kk('note', no, id));
        if (note) out.push('**註記**：', '', u(note.trim()), '');
        const cn = cs.filter((c) => (c.arts || []).includes(no) && Store.get('cnote:' + c.id));
        if (cn.length) { out.push('**判解函釋筆記**：'); cn.forEach((c) => out.push(`- ${c.title}：${u(Store.get('cnote:' + c.id))}`)); out.push(''); }
        const extra = [Store.get(kk('ink', no, id)) && '手寫筆記', Store.get(kk('doodle', no, id)) && '條文塗鴉'].filter(Boolean);
        if (extra.length) out.push(`*（另有${extra.join('、')}，請在 App 中查看）*`, '');
      });
      if (uc.length) {
        out.push(`### 自訂判決／函釋（${law.short}）`, '');
        uc.forEach((c) => {
          out.push(`#### ${TYPE_NAME[c.type] || '其他'}｜${c.title}${c.date ? `（${c.date}）` : ''}`, '');
          if (c.topic) out.push(`**爭點**：${u(c.topic)}`, '');
          if (c.summary) out.push(u(c.summary), '');
          out.push(`相關條文：${(c.arts || []).map((n) => law.short + label(n)).join('、')}`, '');
          if (Store.get('cnote:' + c.id)) out.push(`**個人註記**：${u(Store.get('cnote:' + c.id))}`, '');
        });
      }
    });
    if (!any) out.push('（尚無書籤或筆記）');
    return out.join('\n');
  }
  const deidExport = () => !!Store.get('deidExport', false);
  function exportNotesMd() {
    const d = new Date();
    const name = `六法全書筆記${deidExport() ? '（去識別化）' : ''}-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.md`;
    saveFile(name, notesMarkdown(deidExport()), 'text/markdown', '可貼到「備忘錄」、Notion、Word 或任何 Markdown 編輯器。');
  }

  /* ------------------------------------------------------------------ *
   * 去識別化 (de-identification) for case facts, judgments and notes.
   * Rule based, runs entirely on the device. Names are found after party
   * roles (原告、被告、上訴人…) and in the reader's own list, then replaced
   * everywhere with one consistent stand-in (王○明 or 甲、乙、丙).
   * ------------------------------------------------------------------ */
  const Deid = (() => {
    const KINDS = [
      ['name', '人名'], ['id', '身分證／居留證號'], ['phone', '電話'], ['email', 'Email'],
      ['addr', '地址'], ['acct', '帳號／統編'], ['birth', '出生日期'], ['plate', '車牌'],
    ];
    const DEFAULT = { kinds: KINDS.map(([k]) => k), style: 'mask', custom: '' };
    const ROLE = /(原告|被告|上訴人|被上訴人|抗告人|再抗告人|相對人|聲請人|反聲請人|聲明異議人|異議人|告訴人|告發人|自訴人|被害人|證人|鑑定人|參加人|債權人|債務人|受刑人|受處分人|訴願人|申請人|法定代理人|監護人|輔助人|關係人|勞工|員工|即)\s*/g;
    const COMPOUND = /^(歐陽|司馬|諸葛|上官|司徒|東方|皇甫|令狐|張簡|范姜|張廖)/;
    const AFTER = /[，,。．、；;：:（(）)「」『』\s與及和暨即等對之均於係為所在就向因]/;
    // a 3-character name may also be followed directly by a verb (證人林美玉證稱、被告陳小華主張)
    const VERB = /[證陳供自表起提請以經則亦並已未曾再也將依應乃遂另主辯答稱指認簽受任到出前離]/;
    // common Taiwanese surnames: a candidate must start with one (keeps words like 「解僱」 out)
    const SURNAME = new Set('陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴徐周葉蘇莊江呂何蕭羅高潘簡朱鍾游彭詹胡施沈余盧梁趙顏柯翁魏孫戴范方宋鄧杜傅侯曹薛丁卓阮馬董溫唐藍石蔣古紀姚連馮歐程湯田康姜白汪鄒尤巫鐘黎涂龔嚴韓袁金童陸夏柳凃邵錢伍倪于譚駱熊任甘秦顧毛章史官萬俞雷粘饒闕凌崔尹孔辛武辜陶段龍韋葛池孟褚殷麥賀賈莫文管關向包丘梅華利裴樊房全佘左花晏鄞宮那苗耿蒲郝岳車易祝衛舒聶喬盛鮑邢單常甯冉應封牛桂談卜商翟塗留戚覃符危榮鄔蘭'.split(''));
    const BAD = /[之於為與及對向在係就均亦應已未不得所其此該等並或而但由將被使又也都皆還再僅只尚曾因故則若是無非否某甲乙丙丁○＊*]|公司|法院|律師|代理|機關|政府|銀行|醫院|學校|本人|雙方|兩造|主張|部分|全部|上開|前開|系爭/;
    const CODES = '甲乙丙丁戊己庚辛壬癸'.split('');
    const opts = () => Object.assign({}, DEFAULT, Store.get('deid', {}));

    function nameAt(s, i) {
      const comp = COMPOUND.test(s.slice(i, i + 2));
      if (!comp && !SURNAME.has(s[i])) return null;
      for (const n of comp ? [4, 3] : [3, 2]) {
        const w = s.slice(i, i + n), nx = s[i + n];
        const okNext = nx === undefined || AFTER.test(nx) || (n >= 3 && VERB.test(nx));
        if (w.length === n && /^[\u4e00-\u9fff]+$/.test(w) && !BAD.test(w) && okNext) return w;
      }
      return null;
    }
    function maskName(w) {
      if (w.length <= 2) return w[0] + '○';
      const head = COMPOUND.test(w) && w.length >= 4 ? 2 : 1;
      return w.slice(0, head) + '○'.repeat(w.length - head - 1) + w.slice(-1);
    }

    // build a replacement context from a sample (all the text that will be processed)
    function context(sample, o = opts()) {
      const on = new Set(o.kinds);
      const map = new Map(); // original -> replacement
      const hits = []; // {kind, from, to}
      const add = (kind, from, to) => { if (!map.has(from)) { map.set(from, to); hits.push({ kind, from, to }); } };
      // reader's own list first: 「大明科技股份有限公司=A公司」 or just 「王大明」
      let code = 0;
      const nextCode = () => (code < CODES.length ? CODES[code++] : '甲' + (++code - CODES.length));
      String(o.custom || '').split(/\n/).map((l) => l.trim()).filter(Boolean).forEach((l) => {
        const [from, to] = l.split(/\s*[=＝→]\s*/);
        if (from) add('custom', from, to || (o.style === 'code' ? nextCode() : maskName(from)));
      });
      if (on.has('name')) {
        let m;
        ROLE.lastIndex = 0;
        while ((m = ROLE.exec(sample))) {
          const w = nameAt(sample, m.index + m[0].length);
          if (w && !map.has(w)) add('name', w, o.style === 'code' ? nextCode() : maskName(w));
        }
      }
      return { map, hits, on, o };
    }

    const RULES = [
      ['id', /(?<![A-Za-z0-9])([A-Z])([1289A-D])\d{8}(?![A-Za-z0-9])/g, (m, a, b) => `${a}${b}********`],
      ['phone', /(?<!\d)09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/g, () => '09**-***-***'],
      ['phone', /(?<![\d-])(\(0\d{1,2}\)|0\d{1,2}-)\s?\d{3,4}-?\d{4}(?!\d)/g, (m, area) => `${area}****-****`],
      ['email', /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g, (m, a, d) => `${a}***@${d}`],
      ['acct', /(帳號|帳戶|戶頭|卡號|統一編號|統編)([：:\s為]*)([0-9０-９][0-9０-９-]{5,22})/g, (m, k, sep, n) => `${k}${sep}${'*'.repeat(Math.max(4, n.length - 4))}${/統/.test(k) ? '' : n.slice(-4)}`],
      ['birth', /(出生日期|出生於|出生|生日|生於)([：:\s為]*)((?:民國)?\s*\d{2,4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{2,4}[./-]\d{1,2}[./-]\d{1,2})/g, (m, k, sep) => `${k}${sep}○○年○○月○○日`],
      ['birth', /((?:民國)?\s*\d{2,4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日)(\s*)(出生|生)(?![效活產])/g, (m, d, sp, k) => `○○年○○月○○日${sp}${k}`],
      ['plate', /(?<![A-Za-z0-9-])([A-Z]{2,3}-\d{3,4}|\d{3,4}-[A-Z]{2,3})(?![A-Za-z0-9-])/g, () => '***-****'],
      ['addr', /([臺台]?[\u4e00-\u9fff]{1,3}[縣市])([\u4e00-\u9fff]{1,3}[區鄉鎮市])?((?:[\u4e00-\u9fff]{1,3}[村里])?(?:[\d０-９]+鄰)?[\u4e00-\u9fff\d０-９]{1,10}?(?:路|街|大道)(?:[\u4e00-\u9fff\d０-９]{1,3}段)?(?:[\d０-９]+巷)?(?:[\d０-９]+弄)?[\d０-９]+(?:之[\d０-９]+)?號(?:[\d０-９]+樓(?:之[\d０-９]+)?)?)/g, (m, city, dist) => `${city}${dist || ''}○○○○`],
    ];

    function apply(text, ctx) {
      let t = String(text || '');
      // names and custom terms, longest first so 「王大明」 is replaced before 「王大」
      [...ctx.map.keys()].sort((a, b) => b.length - a.length).forEach((from) => { t = t.split(from).join(ctx.map.get(from)); });
      RULES.forEach(([kind, re, fn]) => {
        if (!ctx.on.has(kind)) return;
        t = t.replace(re, (...a) => { const to = fn(...a); if (to !== a[0]) ctx.hits.push({ kind, from: a[0], to }); return to; });
      });
      return t;
    }
    const run = (text, o) => { const ctx = context(text, o); return { text: apply(text, ctx), hits: ctx.hits }; };
    const kindName = (k) => (k === 'custom' ? '自訂' : (KINDS.find((x) => x[0] === k) || [, k])[1]);

    // the tool: paste text → de-identified text; optional onApply writes it back to a field
    function open(initial = '', onApply) {
      const d = $('#deidDlg');
      const o = opts();
      d.innerHTML = '';
      const body = h(`<div class="deid">
        <div class="dlg-h"><span>去識別化</span><button class="icon-btn" data-x="1" aria-label="關閉"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
        <div class="dlg-b">
          <p class="muted" style="margin-top:0">貼上判決、案例事實或筆記，自動遮蔽當事人姓名、身分證字號、電話、地址等個人資料。全部在本機處理，不會上傳。自動辨識無法保證完整，分享前請再檢查一次。</p>
          <div class="field"><label for="deidIn">原文</label><textarea id="deidIn" placeholder="例：原告王大明（身分證字號A123456789，住臺北市大安區和平東路一段10號5樓，電話0912-345-678）主張被告陳小華…"></textarea></div>
          <div class="deid-kinds">${KINDS.map(([k, t]) => `<label class="ck"><input type="checkbox" data-k="${k}" ${o.kinds.includes(k) ? 'checked' : ''}>${t}</label>`).join('')}</div>
          <div class="set-row"><span class="lbl">人名改為<small>王○明：法院公開判決的寫法；甲、乙：依出現順序給代號</small></span>
            <span class="seg" data-k="style"><button data-v="mask" class="${o.style === 'mask' ? 'on' : ''}">王○明</button><button data-v="code" class="${o.style === 'code' ? 'on' : ''}">甲、乙、丙</button></span></div>
          <div class="field" style="margin-top:10px"><label for="deidCustom">另外要隱藏的名稱（一行一個，例如公司、學校；可指定代稱：大明科技公司=A公司）</label><textarea id="deidCustom" style="min-height:64px">${esc(o.custom)}</textarea></div>
          <div class="field"><label for="deidOut">結果</label><textarea id="deidOut" readonly></textarea></div>
          <div class="deid-hits"></div>
        </div>
        <div class="dlg-f">${onApply ? '<button class="btn" data-act="cancel">取消</button><button class="btn primary" data-act="apply">套用到原欄位</button>' : '<button class="btn" data-act="clear">清除</button><button class="btn primary" data-act="copy">複製結果</button>'}</div>
      </div>`);
      d.append(body);
      const inp = $('#deidIn', body), out = $('#deidOut', body), cus = $('#deidCustom', body), hitsEl = $('.deid-hits', body);
      inp.value = initial;
      const save = () => Store.set('deid', o);
      const update = () => {
        const r = run(inp.value, o);
        out.value = r.text;
        const uniq = new Map();
        r.hits.forEach((x) => { const k = x.kind + '\u0000' + x.from; if (!uniq.has(k)) uniq.set(k, { ...x, n: 0 }); uniq.get(k).n++; });
        hitsEl.innerHTML = uniq.size ? `<table><thead><tr><th>類型</th><th>原文</th><th>取代為</th></tr></thead><tbody>${[...uniq.values()].map((x) => `<tr><td>${kindName(x.kind)}</td><td>${esc(x.from)}</td><td>${esc(x.to)}</td></tr>`).join('')}</tbody></table>`
          : (inp.value.trim() ? '<p class="muted">沒有找到需要遮蔽的資料。若有漏掉的姓名或名稱，請加到上方「另外要隱藏的名稱」。</p>' : '');
      };
      inp.addEventListener('input', debounce(update, 150));
      cus.addEventListener('input', debounce(() => { o.custom = cus.value; save(); update(); }, 200));
      body.addEventListener('change', (e) => {
        const c = e.target.closest('input[data-k]');
        if (!c) return;
        o.kinds = $$('input[data-k]', body).filter((x) => x.checked).map((x) => x.dataset.k);
        save(); update();
      });
      body.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.x || b.dataset.act === 'cancel') d.close();
        if (b.closest('.seg')) { o.style = b.dataset.v; $$('.seg button', body).forEach((x) => x.classList.toggle('on', x === b)); save(); update(); }
        if (b.dataset.act === 'clear') { inp.value = ''; update(); inp.focus(); }
        if (b.dataset.act === 'copy') copyText(out.value, '已複製去識別化結果');
        if (b.dataset.act === 'apply') { onApply(out.value); d.close(); toast('已套用去識別化'); }
      });
      update();
      d.showModal();
      if (!initial) setTimeout(() => inp.focus(), 60);
    }
    return { run, context, apply, open, opts };
  })();

  /* ---------- library (書架) ---------- */
  function renderLib() {
    const v = $('#view-lib');
    const counts = mineCounts();
    const recent = Store.get('recentLaws', []).filter((id) => LAWINFO.has(id));
    const card = (l) => {
      const n = counts.has(l.id) ? counts.get(l.id).size : 0;
      return `<button class="lib-card${LAW && LAW.id === l.id ? ' cur' : ''}" data-law-open="${l.id}">
        <span class="lc-name">${esc(l.name)}</span>
        <span class="lc-meta">${l.n} 條・${rocDate(l.modified)} 修正</span>
        ${n ? `<span class="lc-mine" title="有書籤或筆記的條文">✎ ${n}</span>` : ''}</button>`;
    };
    v.innerHTML = `<div class="page-h"><h2>六法全書</h2><span class="muted">${LAWINFO.size} 部法規・全國法規資料庫 ${esc(CAT.updated.split(' ')[0])} 版・下載後可離線</span></div>
      ${recent.length ? `<div class="lib-recent"><span class="muted">最近閱讀</span>${recent.map((id) => `<button class="chip ${LAW && LAW.id === id ? 'on' : ''}" data-law-open="${id}">${esc(lawShort(id))}</button>`).join('')}</div>` : ''}
      ${CAT.cats.map((c) => `<section class="lib-sec"><h3 class="lib-cat">${esc(c.name)}<span>${c.laws.length} 部</span></h3><div class="lib-grid">${c.laws.map(card).join('')}</div></section>`).join('')}
      <div class="disclaimer">條文取自法務部全國法規資料庫，僅供學習參考，實際引用請以原文為準。勞動基準法另附逐條新舊條文對照、大法官解釋、最高法院判決與函釋。條文中寫到其他法規的條號（例如「民法第一百八十四條」）可直接點開預覽。</div>`;
  }

  // switch the whole app to another law
  async function openLaw(id, opts = {}) {
    if (LAW && LAW.id === id) { if (!opts.stay) showView('law'); return; }
    const info = LAWINFO.get(id);
    const tid = setTimeout(() => toast(`載入${info ? info.name : ''}…`), 250);
    let law;
    try { law = await loadLaw(id); } finally { clearTimeout(tid); }
    closePeek();
    openDetail.clear();
    Doodle.reset();
    curTop = null;
    lawFilter = 'all';
    setLaw(law);
    Store.set('curLaw', id);
    Store.set('recentLaws', [id, ...Store.get('recentLaws', []).filter((x) => x !== id)].slice(0, 8));
    $('#brandTitle').textContent = LAW.short;
    $('#brandSub').textContent = `${rocDate(LAW.modified)} 修正・切換 ▾`;
    document.title = `${LAW.short}｜六法全書`;
    renderToc();
    renderLaw();
    delete $('#view-amend').dataset.done;
    Nav.sync();
    if (opts.stay) return;
    showView('law');
    if (!opts.noScroll) {
      const last = Store.get(lk('last'));
      const el = last && document.getElementById('a-' + last);
      if (el) el.scrollIntoView({ block: 'start' }); else $('#main').scrollTop = 0;
    }
    afterJump();
  }

  /* ---------- amendments view ---------- */
  function renderAmend() {
    const v = $('#view-amend');
    if (v.dataset.done) return;
    v.dataset.done = 1;
    if (!LAW.amendments) {
      const hs = LAW.histories || [];
      v.innerHTML = `<div class="page-h"><h2>${esc(LAW.short)}・修法沿革</h2><span class="muted">共 ${hs.length} 筆，取自全國法規資料庫；點條號可跳到現行條文</span>
        <a class="btn small" style="margin-left:auto" href="${esc(LAW.url.replace('LawAll', 'LawHistory'))}" target="_blank" rel="noopener">歷次條文原文 ↗</a></div>`;
      [...hs].reverse().forEach((x, i) => {
        const nos = x.nos.filter((no) => ART.has(no));
        v.append(h(`<div class="hist-item"><span class="hi-n">${hs.length - i}</span><div><div class="hi-t">${esc(x.t)}</div>
          ${nos.length ? `<div class="hi-arts">${nos.map((no) => `<button data-go="${no}">${shortLabel(no)}</button>`).join('')}</div>` : ''}</div></div>`));
      });
      if (!hs.length) v.append(h(`<div class="empty">沒有修法沿革資料</div>`));
      return;
    }
    v.innerHTML = `<div class="page-h"><h2>修法沿革與新舊條文對照</h2><span class="muted">共 ${LAW.amendments.length} 次公布，點選展開對照表</span></div>
      <div class="legend"><ins class="d">新增文字</ins>　<del class="d">刪除文字</del>　左欄為修正後條文，右欄為修正前條文</div>`;
    [...LAW.amendments].reverse().forEach((am, idx) => {
      const arts = am.changes.map((c) => `${shortLabel(c.no)}${c.type === 'add' ? '（增）' : c.type === 'del' ? '（刪）' : ''}`).join('、');
      const d = h(`<details class="amend" ${idx === 0 ? 'open' : ''}><summary><span class="a-date">${am.roc}</span><span class="a-arts">${am.changes.length ? '第 ' + arts + ' 條' : '制定公布全文'}</span></summary><div class="a-body"><div class="a-desc">${esc(am.desc)}</div></div></details>`);
      const body = d.querySelector('.a-body');
      const fill = () => {
        if (body.dataset.done) return;
        body.dataset.done = 1;
        am.changes.forEach((c) => {
          const t = h(`<div class="a-art"><span>${label(c.no)}</span><span class="badge ${c.type === 'add' ? 'b-new' : 'b-amend'}">${c.type === 'add' ? '增訂' : c.type === 'del' ? '刪除' : '修正'}</span><button class="btn small" data-go="${c.no}">看現行條文</button></div>`);
          body.append(t, compareTable(c.old, c.new, `修正條文（${am.roc}）`, c.type === 'add' ? '原條文（無）' : '修正前條文'));
          if (hasHist()) {
            const slot = h(`<div class="ver-r am-r"></div>`);
            body.append(slot);
            // match this change to the 立法院 version of the same article (same order of amendments)
            loadHist(LAW.id).then((H) => {
              const vs = (H && H.arts[c.no]) || [];
              const mine = ART_CHANGES.get(c.no) || [];
              const off = vs.length && vs[0].k === '制定' ? 1 : 0;
              const j = mine.findIndex((x) => x.am === am);
              const v = vs.length === mine.length + off && j >= 0 ? vs[j + off] : null;
              if (v && v.r) slot.innerHTML = `<div class="vr-h">${REASON[v.k] || '理由'}（立法院 ${lyShort(v.d)} 通過）</div><div class="vr-t">${esc(v.r)}</div>`;
              else slot.remove();
            }).catch(() => slot.remove());
          }
        });
        if (!am.changes.length) body.append(h(`<p class="muted">${esc(am.desc)}</p>`));
      };
      if (idx === 0) fill();
      d.addEventListener('toggle', () => d.open && fill());
      v.append(d);
    });
  }

  /* ---------- cases view ---------- */
  let cvFilter = 'all', cvQuery = '';
  function renderCasesView() {
    const v = $('#view-cases');
    const list = allCases();
    v.innerHTML = `<div class="page-h"><h2>${esc(LAW.short)}・判解函釋</h2><span class="muted">大法官解釋 ${list.filter((c) => c.type === 'J').length}・判決 ${list.filter((c) => c.type === 'S').length}・函釋 ${list.filter((c) => c.type === 'A').length}${list.some((c) => c.type === 'O') ? '・其他 ' + list.filter((c) => c.type === 'O').length : ''}</span>
      <button class="btn primary" style="margin-left:auto" data-act="add">＋ 新增</button></div>
      ${LAW.interps ? '' : `<p class="muted" style="margin-top:0">本法尚未內建判解資料。可按「新增」整理你讀到的大法官解釋／憲法法庭判決、最高法院判決或函釋，並標註相關條號；之後在該條的「判解函釋」分頁就看得到。</p>`}
      <div class="chips">${[['all', '全部'], ['J', '大法官解釋'], ['S', '判決'], ['A', '函釋'], ['O', '其他'], ['u', '我新增的']].map(([k, t]) => `<button class="chip ${k === cvFilter ? 'on' : ''}" data-f="${k}">${t}</button>`).join('')}</div>
      <div class="field"><input type="search" placeholder="在判解函釋中搜尋（字號、要旨、條號；空格分隔多個關鍵字）" value="${esc(cvQuery)}"></div>
      <div class="cv-list"></div>`;
    const box = $('.cv-list', v);
    const draw = () => {
      box.innerHTML = '';
      const q = cvQuery.trim();
      const shown = list.filter((c) => (cvFilter === 'all' || c.type === cvFilter || (cvFilter === 'u' && c.id.startsWith('u'))) &&
        (!q || matchAll([c.title, c.summary, c.topic, c.date, Store.get('cnote:' + c.id, ''), ...(c.arts || []).map(label)].join(' '), q)))
        .sort((a, b) => (ORDER.get((a.arts || [])[0]) ?? 1e5) - (ORDER.get((b.arts || [])[0]) ?? 1e5) || caseSort(a, b));
      shown.forEach((c) => box.append(caseCard(c, { showArts: true, clamp: (c.summary || '').length > 220, hit: q })));
      if (!shown.length) box.append(h(`<div class="empty">沒有符合的資料</div>`));
    };
    v.querySelector('.chips').onclick = (e) => { const b = e.target.closest('[data-f]'); if (!b) return; cvFilter = b.dataset.f; $$('.chip', v).forEach((x) => x.classList.toggle('on', x === b)); draw(); };
    v.querySelector('input').oninput = (e) => { cvQuery = e.target.value; draw(); };
    v.querySelector('[data-act=add]').onclick = () => editCase(null, null);
    draw();
  }

  /* ---------- my notes view (all laws) ---------- */
  let mineToken = 0;
  async function renderMine() {
    const v = $('#view-mine');
    const my = ++mineToken;
    const ids = lawsWithData();
    if (ids.some((id) => !(self.LAWS && self.LAWS[id]))) {
      v.innerHTML = `<div class="page-h"><h2>我的筆記</h2><span class="muted">載入中…</span></div>`;
      await Promise.all(ids.map((id) => loadLaw(id).catch(() => null)));
      if (my !== mineToken || curView !== 'mine') return;
    }
    const loaded = ids.filter((id) => self.LAWS && self.LAWS[id]);
    // current law first, then shelf order
    loaded.sort((a, b) => (b === LAW.id) - (a === LAW.id));
    let nStar = 0, nNote = 0;
    const ucAll = Store.get('ucases', []);
    loaded.forEach((id) => { nStar += Store.get(lk('stars', id), []).length; nNote += notedNos(lawOf(id)).length; });
    v.innerHTML = `<div class="page-h"><h2>我的筆記</h2><span class="muted">${loaded.length} 部法規・書籤 ${nStar}・有註記的條文 ${nNote}・自訂判解 ${ucAll.length}</span>
      <span class="row" style="margin-left:auto"><button class="btn" data-act="md">匯出筆記（Markdown）</button><button class="btn" data-act="copymd">複製筆記</button><button class="btn" data-act="deid">去識別化工具</button></span></div>
      <label class="ck deid-ck"><input type="checkbox" data-act="deidexp" ${deidExport() ? 'checked' : ''}>匯出、複製筆記時去識別化（遮蔽註記與自訂判解中的姓名、身分證字號、電話、地址等；條文不變）</label>`;
    v.querySelector('[data-act=md]').onclick = exportNotesMd;
    v.querySelector('[data-act=copymd]').onclick = () => copyText(notesMarkdown(deidExport()), deidExport() ? '已複製筆記（已去識別化）' : '已複製全部筆記');
    v.querySelector('[data-act=deid]').onclick = () => Deid.open();
    v.querySelector('[data-act=deidexp]').onchange = (e) => Store.set('deidExport', e.target.checked);
    if (loaded.length > 1) v.append(h(`<div class="chips mine-jump">${loaded.map((id) => `<button class="chip" data-jump="${id}">${esc(lawShort(id))}</button>`).join('')}</div>`));
    if (!loaded.length) v.append(h(`<div class="empty">還沒有書籤或筆記。<br>在任何一部法規的條文上點星號加書籤、長按文字加螢光或註記，就會整理在這裡。</div>`));
    const sec = (t) => v.appendChild(h(`<h4 class="mine-sec">${t}</h4>`));
    loaded.forEach((id) => {
      const law = lawOf(id);
      const stars = sortNos(Store.get(lk('stars', id), []), law).filter((no) => law._art.has(no));
      const noted = notedNos(law);
      const uc = ucAll.filter((c) => caseLaw(c) === id);
      v.append(h(`<h3 class="mine-law" id="mine-${id}"><span>${esc(law.name)}</span><button class="btn small" data-law-open="${id}">開啟 →</button></h3>`));
      if (stars.length) { sec(`★ 書籤 ${stars.length}`); stars.forEach((no) => v.append(resultItem(no, artText(law._art.get(no)).slice(0, 90) + '…', false, law))); }
      if (noted.length) {
        sec(`✎ 註記、螢光與手寫 ${noted.length}`);
        noted.forEach((no) => {
          const a = law._art.get(no);
          const hl = Store.get(kk('hl', no, id), []);
          const parts = [];
          const note = Store.get(kk('note', no, id));
          if (note) parts.push(esc(note).slice(0, 160));
          if (hl.length) parts.push(`<span class="muted">螢光 ${hl.length} 處：</span>` + hl.slice(0, 3).map((r) => `<mark class="h h-${r.c}">${esc((a.lines[r.l] || { t: '' }).t.slice(r.s, r.e))}</mark>`).join('　'));
          const anns = Store.get(kk('ann', no, id), []);
          if (anns.length) parts.push(`<span class="muted">條文註記 ${anns.length} 則：</span>` + anns.slice(0, 4).map((x) => `「${esc(annQuote(no, x, law))}」<span class="ann-inline ann-${x.c}">${esc(x.t)}</span>`).join('　'));
          if (Store.get(kk('ink', no, id))) parts.push('<span class="muted">✍︎ 含手寫筆記</span>');
          if (Store.get(kk('doodle', no, id))) parts.push(`<span class="muted">🖍 條文上有塗鴉 ${Store.get(kk('doodle', no, id)).length} 筆</span>`);
          v.append(resultItem(no, parts.join('<br>'), true, law));
        });
      }
      if (uc.length) { sec(`自訂判決／函釋 ${uc.length}`); uc.forEach((c) => v.append(caseCard(c, { showArts: true }))); }
    });
  }
  function resultItem(no, html, raw, law = LAW) {
    return h(`<div class="result" data-go="${no}" data-law="${law.id}"><div class="r-h">${law === LAW ? '' : esc(law.short)}${label(no)}　${esc(chPath(law._art.get(no), law))}</div><div class="r-t">${raw ? html : esc(html)}</div></div>`);
  }

  /* ---------- search ---------- */
  // 「184」「第184條之1」「９之１」→ normalised article number, or null
  function parseNo(q) {
    const m = q.replace(/\s/g, '').match(/^(?:第)?([0-9０-９]+)(?:條)?(?:(?:之|-|－)([0-9０-９]+))?(?:條)?$/);
    if (!m) return null;
    const z = (s) => String(+s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
    return z(m[1]) + (m[2] ? '-' + z(m[2]) : '');
  }
  function parseArtNo(q, law = LAW) {
    const no = parseNo(q);
    return no && law._art.has(no) ? no : null;
  }
  // 「184」→ this law;「民法184」「刑訴法 第159條之1」→ that law
  function parseRef(q) {
    const t = q.replace(/\s/g, '');
    const hit = TYPED.find(([name]) => t.startsWith(name) && parseNo(t.slice(name.length)));
    if (hit) {
      const no = parseNo(t.slice(hit[0].length));
      const law = lawOf(hit[1]);
      if (law.id === hit[1] && !law._art.has(no)) return null;
      return { law: hit[1], no };
    }
    const no = parseArtNo(t);
    return no ? { law: LAW.id, no } : null;
  }
  let lastView = 'law', searchToken = 0, searchAll = false;
  const MAX_RESULTS = 300;
  async function doSearch(q) {
    q = q.trim();
    const v = $('#view-search');
    if (!q) { if (curView === 'search') showView(lastView); return; }
    if (curView !== 'search') lastView = curView;
    showView('search', false);
    const my = ++searchToken;
    if (searchAll && ALL_IDS.some((id) => !(self.LAWS && self.LAWS[id]))) {
      v.innerHTML = `<div class="page-h"><h2>搜尋中…</h2><span class="muted">第一次搜尋全部法規，正在載入 ${LAWINFO.size} 部法規</span></div>`;
      await Promise.all(ALL_IDS.map((id) => loadLaw(id).catch(() => null)));
      if (my !== searchToken) return;
    }
    const laws = searchAll ? ALL_IDS.filter((id) => self.LAWS && self.LAWS[id]).map(lawOf) : [LAW];
    // 立法／修正理由 are searchable too (loaded on demand)
    await Promise.all(laws.filter((l) => hasHist(l.id)).map((l) => loadHist(l.id).catch(() => null)));
    if (my !== searchToken) return;
    $('#main').scrollTop = 0;
    const ref = parseRef(q);
    // snippet around the first hit; with several keywords, show a window that covers as many as possible
    const snip = (t, n = 40) => {
      const hs = findHits(t, q);
      const i = hs.length ? hs[0].s : 0;
      const last = hs.filter((x) => x.e - i <= n * 3).pop();
      const s = Math.max(0, i - n), e = Math.min(t.length, Math.max(last ? last.e : i, i + 4) + n);
      return (s ? '…' : '') + renderLineHTML(t.slice(s, e), { hits: findHits(t.slice(s, e), q) }) + (e < t.length ? '…' : '');
    };
    const ra = [], rn = [], rc = [], rr = [], perLaw = new Map();
    laws.forEach((law) => {
      law.articles.forEach((a) => {
        const t = artText(a);
        if (matchAll(t, q)) { perLaw.set(law.id, (perLaw.get(law.id) || 0) + 1); if (ra.length < MAX_RESULTS) ra.push({ law, no: a.no, html: snip(t), n: findHits(t, q).length }); else ra.over = (ra.over || 0) + 1; }
        const note = [Store.get(kk('note', a.no, law.id), ''), ...Store.get(kk('ann', a.no, law.id), []).map((x) => x.t)].filter(Boolean).join('　');
        if (note && matchAll(note, q)) rn.push({ law, no: a.no, html: snip(note) });
      });
      casesOfLaw(law).forEach((c) => {
        const t = [c.title, c.topic, c.summary, Store.get('cnote:' + c.id, '')].join('　');
        if (matchAll(t, q)) rc.push({ law, c, html: snip(t, 50) });
      });
      const H = self.LAW_HIST && self.LAW_HIST[law.id];
      if (H) law.articles.forEach((a) => (H.arts[a.no] || []).forEach((v) => { if (v.r && rr.length < MAX_RESULTS && matchAll(v.r, q)) rr.push({ law, no: a.no, v, html: snip(v.r, 50) }); }));
    });
    const total = ra.length + (ra.over || 0);
    const nm = (law) => (searchAll ? esc(law.short) : '');
    v.innerHTML = `<div class="page-h"><h2>搜尋「${esc(terms(q).join('」＋「'))}」</h2>
      <span class="seg sc-scope"><button data-scope="law" class="${searchAll ? '' : 'on'}">${esc(LAW.short)}</button><button data-scope="all" class="${searchAll ? 'on' : ''}">全部法規</button></span>
      <span class="muted">條文 ${total}・註記 ${rn.length}・判解函釋 ${rc.length}${rr.length ? `・立法／修正理由 ${rr.length}` : ''}</span></div>`;
    if (searchAll && perLaw.size > 1) v.append(h(`<div class="chips sc-laws">${[...perLaw].map(([id, n]) => `<button class="chip" data-jump-res="${id}">${esc(lawShort(id))} ${n}</button>`).join('')}</div>`));
    if (ref) {
      const law = lawOf(ref.law);
      const a = law.id === ref.law ? law._art.get(ref.no) : null;
      v.append(h(`<div class="result" data-go="${ref.no}" data-law="${ref.law}" style="border-color:var(--accent-2)"><div class="r-h">跳至條號</div><div class="r-t"><b>${esc(lawShort(ref.law))}${label(ref.no)}</b>　${a ? esc(artText(a).slice(0, 60)) + '…' : ''}</div></div>`));
    }
    const sec = (t) => v.appendChild(h(`<h3 style="margin:16px 0 8px;font-size:15px;color:var(--ink-2)">${t}</h3>`));
    if (ra.length) {
      sec('條文');
      let prev = null;
      ra.forEach((r) => {
        if (searchAll && r.law !== prev) { prev = r.law; v.append(h(`<div class="sr-law" id="sr-${r.law.id}">${esc(r.law.name)}<span>${perLaw.get(r.law.id)} 條</span></div>`)); }
        v.append(h(`<div class="result" data-go="${r.no}" data-law="${r.law.id}" data-hit="${esc(q)}"><div class="r-h">${nm(r.law)}${label(r.no)}${r.n > 1 ? `（${r.n} 處）` : ''}　${esc(chLeaf(r.law._art.get(r.no), r.law))}</div><div class="r-t">${r.html}</div></div>`));
      });
      if (ra.over) v.append(h(`<p class="muted">另有 ${ra.over} 條未列出，請再加一個關鍵字縮小範圍。</p>`));
    }
    if (rn.length) { sec('我的註記'); rn.forEach((r) => v.append(h(`<div class="result" data-go="${r.no}" data-law="${r.law.id}" data-tab="note"><div class="r-h">${nm(r.law)}${label(r.no)}・註記</div><div class="r-t">${r.html}</div></div>`))); }
    if (rc.length) { sec('判解函釋'); rc.forEach((r) => v.append(h(`<div class="result" data-go="${(r.c.arts || [])[0] || ''}" data-law="${r.law.id}" data-tab="cases"><div class="r-h">${TYPE_NAME[r.c.type]}・${esc(r.c.title)}　${nm(r.law)}${(r.c.arts || []).map(label).join('、')}</div><div class="r-t">${r.html}</div></div>`))); }
    if (rr.length) { sec('立法／修正理由'); rr.forEach((r) => v.append(h(`<div class="result" data-go="${r.no}" data-law="${r.law.id}" data-tab="hist"><div class="r-h">${nm(r.law)}${label(r.no)}・${REASON[r.v.k] || '理由'}（${lyShort(r.v.d)} ${esc(r.v.k)}）</div><div class="r-t">${r.html}</div></div>`))); }
    if (!total && !rn.length && !rc.length && !rr.length && !ref) v.append(h(`<div class="empty">找不到「${esc(q)}」${searchAll ? '' : `<br><button class="btn" data-scope="all" style="margin-top:12px">改搜尋全部法規</button>`}</div>`));
  }

  /* ------------------------------------------------------------------ *
   * dialogs
   * ------------------------------------------------------------------ */
  const dlg = $('#dlg');
  function openDialog(title, bodyEl, buttons) {
    dlg.innerHTML = '';
    const head = h(`<div class="dlg-h"><span>${esc(title)}</span><button class="icon-btn" aria-label="關閉"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`);
    head.querySelector('button').onclick = () => dlg.close();
    const b = h(`<div class="dlg-b"></div>`); b.append(bodyEl);
    const f = h(`<div class="dlg-f"></div>`);
    (buttons || []).forEach((bt) => { const x = h(`<button class="btn ${bt.cls || ''}">${esc(bt.text)}</button>`); x.onclick = () => { if (bt.fn() !== false) dlg.close(); }; f.append(x); });
    dlg.append(head, b);
    if (buttons && buttons.length) dlg.append(f);
    dlg.showModal();
  }

  function editCase(id, no) {
    const list = Store.get('ucases', []);
    const c = id ? list.find((x) => x.id === id) : { type: 'S', title: '', date: '', topic: '', summary: '', arts: no ? [no] : [], url: '', law: LAW.id };
    const law = lawOf(caseLaw(c));
    const body = h(`<div>
      <div class="field"><label>類型</label><select name="type">${['S', 'A', 'J', 'O'].map((t) => `<option value="${t}" ${c.type === t ? 'selected' : ''}>${TYPE_NAME[t]}</option>`).join('')}</select></div>
      <div class="field"><label>字號 / 名稱</label><input name="title" placeholder="例：最高法院 110 年度台上字第 123 號判決、勞動部 ○○ 函" value="${esc(c.title)}"></div>
      <div class="field"><label>日期</label><input name="date" placeholder="例：民國 110 年 5 月 12 日" value="${esc(c.date)}"></div>
      <div class="field"><label>爭點 / 主題</label><input name="topic" value="${esc(c.topic)}"></div>
      <div class="field"><label style="display:flex;justify-content:space-between;align-items:center">要旨 / 內容<button type="button" class="btn small" data-act="deid">去識別化</button></label><textarea name="summary">${esc(c.summary)}</textarea></div>
      <div class="field"><label>相關條號：${esc(law.name)}（以逗號分隔，例如 24, 32-1, 9之1）</label><input name="arts" value="${esc((c.arts || []).map(shortLabel).join(', '))}"></div>
      <div class="field"><label>原文連結（選填）</label><input name="url" type="url" value="${esc(c.url)}"></div>
    </div>`);
    body.querySelector('[data-act=deid]').onclick = () => {
      const ta = body.querySelector('[name=summary]');
      if (!ta.value.trim()) { toast('請先貼上要旨或內容'); return; }
      Deid.open(ta.value, (v) => { ta.value = v; });
    };
    openDialog(id ? '編輯判決／函釋' : '新增判決／函釋', body, [
      { text: '取消', fn: () => {} },
      {
        text: '儲存', cls: 'primary', fn: () => {
          const g = (n) => body.querySelector(`[name=${n}]`).value.trim();
          const arts = g('arts').split(/[,，、\s]+/).map((x) => parseArtNo(x, law)).filter(Boolean);
          if (!g('title')) { toast('請輸入字號或名稱'); return false; }
          if (!arts.length) { toast('請至少輸入一個正確的條號'); return false; }
          const item = { id: id || 'u' + Date.now().toString(36), law: law.id, type: g('type'), title: g('title'), date: g('date'), topic: g('topic'), summary: g('summary'), arts: sortNos(arts, law), url: g('url'), src: '自訂' };
          const nl = id ? list.map((x) => (x.id === id ? item : x)) : [...list, item];
          Store.set('ucases', nl);
          afterCaseChange(law.id === LAW.id ? item.arts.concat(c.arts || []) : []);
          toast('已儲存');
        },
      },
    ]);
  }

  function afterCaseChange(nos) {
    refreshBadgesAll();
    sortNos(nos.filter((no) => ART.has(no))).forEach((no) => { if (openDetail.get(no) === 'cases') setDetail(no, 'cases'); });
    if (curView === 'cases') renderCasesView();
    if (curView === 'mine') renderMine();
  }

  function editCaseNote(id) {
    const c = allCases().find((x) => x.id === id) || Store.get('ucases', []).find((x) => x.id === id);
    const body = h(`<div><p class="muted" style="margin-top:0">${esc(c.title)}</p><div class="field"><textarea name="n" placeholder="你對這則判決／函釋的筆記">${esc(Store.get('cnote:' + id, ''))}</textarea></div></div>`);
    openDialog('個人註記', body, [{ text: '取消', fn: () => {} }, { text: '儲存', cls: 'primary', fn: () => { Store.set('cnote:' + id, body.querySelector('textarea').value.trim()); afterCaseChange(caseLaw(c) === LAW.id ? c.arts || [] : []); } }]);
  }

  function openSettings() {
    const seg = (k, opts) => `<span class="seg" data-k="${k}">${opts.map(([v, t]) => `<button data-v="${v}" class="${String(S[k]) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</span>`;
    const cnt = { ann: Store.keys('ann:').reduce((n, k) => n + Store.get(k, []).length, 0), note: Store.keys('note:').length, hl: Store.keys('hl:').length, ink: Store.keys('ink:').length, u: Store.get('ucases', []).length };
    const body = h(`<div>
      <div class="set-row"><span class="lbl">條文字級</span><span class="row"><button class="btn small" data-fs="-1">A−</button><b id="fsv">${S.fs}</b><button class="btn small" data-fs="1">A＋</button></span></div>
      <div class="set-row"><span class="lbl">條文字體</span>${seg('font', [['sans', '黑體'], ['serif', '明體']])}</div>
      <div class="set-row"><span class="lbl">外觀</span>${seg('theme', [['auto', '自動'], ['light', '淺色'], ['sepia', '護眼'], ['dark', '深色']])}</div>
      <div class="set-row"><span class="lbl">項次標示</span>${seg('pno', [['roman', 'Ⅰ Ⅱ'], ['circle', '① ②'], ['none', '不標示']])}</div>
      <div class="set-row"><span class="lbl">顯示條文上的塗鴉</span>${seg('showDoodle', [[true, '顯示'], [false, '隱藏']])}</div>
      <div class="set-row"><span class="lbl">手寫與塗鴉<small>「僅 Pencil」時手指捲動、Apple Pencil 書寫</small></span>${seg('pencilOnly', [[true, '僅 Pencil'], [false, '手指也可寫']])}</div>
      <div class="set-row"><span class="lbl">顯示條文上的小字註記</span>${seg('showAnn', [[true, '顯示'], [false, '隱藏']])}</div>
      <div class="set-row"><span class="lbl">條文下顯示我的註記</span>${seg('showNotes', [[true, '顯示'], [false, '隱藏']])}</div>
      <div class="set-row"><span class="lbl">條文下顯示手寫筆記</span>${seg('showInk', [[true, '顯示'], [false, '隱藏']])}</div>
      <div class="set-row"><span class="lbl">條文內引用條號可點選</span>${seg('xref', [[true, '開'], [false, '關']])}</div>
      <div class="set-row"><span class="lbl">點選引用條號時<small>預覽：先在小視窗看條文，不離開目前位置</small></span>${seg('peek', [[true, '預覽'], [false, '直接跳轉']])}</div>
      <h4 style="margin:18px 0 6px">鍵盤快捷鍵（外接鍵盤）</h4>
      <p class="muted" style="margin-top:0"><kbd>/</kbd> 或 <kbd>⌘K</kbd> 搜尋・<kbd>J</kbd> <kbd>K</kbd> 下一條／上一條・<kbd>B</kbd> 書籤目前條文・<kbd>[</kbd> 返回跳轉前位置・<kbd>Esc</kbd> 關閉</p>
      <h4 style="margin:18px 0 6px">去識別化</h4>
      <p class="muted" style="margin-top:0">貼上判決、案例事實或筆記，遮蔽當事人姓名、身分證字號、電話、地址、帳號等個人資料後再複製分享；全部在本機處理。</p>
      <div class="row"><button class="btn" data-act="deidtool">開啟去識別化工具</button></div>
      <h4 style="margin:18px 0 6px">備份與還原</h4>
      <p class="muted" style="margin-top:0">條文小字註記 ${cnt.ann} 則・註記本 ${cnt.note} 條・螢光 ${cnt.hl} 條・手寫 ${cnt.ink} 條・自訂判解 ${cnt.u} 則。資料只存在這台裝置的瀏覽器（${Store.mode === 'idb' ? 'IndexedDB' : Store.mode === 'ls' ? 'localStorage' : '暫存記憶體，關閉後會消失'}），建議定期匯出備份到「檔案」或 iCloud Drive。</p>
      <div class="row"><button class="btn primary" data-act="export">匯出備份</button><button class="btn" data-act="import">匯入備份</button><button class="btn danger" data-act="wipe">清除全部個人資料</button></div>
      <input type="file" accept="application/json,.json" hidden>
      <h4 style="margin:18px 0 6px">安裝到主畫面</h4>
      <p class="muted" style="margin-top:0">在 iPad Safari 點「分享」→「加入主畫面」，即可像 App 一樣全螢幕開啟並離線使用。</p>
      <p class="muted">法規資料：全國法規資料庫 ${esc(CAT.updated.split(' ')[0])} 版，共 ${LAWINFO.size} 部法規；勞動基準法另附逐條新舊條文對照、大法官解釋、最高法院判決與函釋。</p>
    </div>`);
    body.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const sg = b.closest('.seg');
      if (sg) {
        const k = sg.dataset.k; let v = b.dataset.v;
        if (v === 'true') v = true; else if (v === 'false') v = false;
        S[k] = v; saveSettings();
        if (k === 'pencilOnly') document.body.classList.toggle('doodle-finger', Doodle.on && !S.pencilOnly);
        $$('button', sg).forEach((x) => x.classList.toggle('on', x === b));
        rerenderAll();
      }
      if (b.dataset.fs) { S.fs = Math.min(30, Math.max(14, S.fs + +b.dataset.fs)); $('#fsv', body).textContent = S.fs; saveSettings(); }
      if (b.dataset.act === 'export') exportData();
      if (b.dataset.act === 'deidtool') Deid.open();
      if (b.dataset.act === 'import') body.querySelector('input[type=file]').click();
      if (b.dataset.act === 'wipe') ask('確定清除所有註記、螢光、手寫、書籤與自訂判解？此動作無法復原（建議先匯出備份）。', '全部清除').then((ok) => {
        if (ok) Store.clearAll().then(() => { Store.set('curLaw', LAW.id); loadSettings(); rerenderAll(); dlg.close(); toast('已清除'); });
      });
    });
    body.querySelector('input[type=file]').onchange = (e) => { const f = e.target.files[0]; if (f) importData(f); };
    openDialog('設定與備份', body);
  }

  function rerenderAll() {
    const main = $('#main');
    const anchor = Store.get(lk('last'));
    renderLaw(); renderToc();
    if (curView === 'lib') renderLib();
    if (curView === 'law' && anchor) { const el = document.getElementById('a-' + anchor); if (el) el.scrollIntoView({ block: 'start' }); }
    const amend = $('#view-amend'); delete amend.dataset.done;
    if (curView === 'amend') renderAmend();
    if (curView === 'cases') renderCasesView();
    if (curView === 'mine') renderMine();
    void main;
  }

  function exportData() {
    const data = {};
    Store.keys().forEach((k) => { data[k] = Store.get(k); });
    const payload = { app: 'lsa-codex', version: 1, exported: new Date().toISOString(), data };
    const d = new Date();
    const name = `六法全書備份-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
    saveFile(name, JSON.stringify(payload), 'application/json', '之後可用「匯入備份」選擇該檔案還原。');
    Store.set('lastExport', Date.now());
  }

  // share sheet on iPad (save to Files / iCloud), download elsewhere, copy text in sandboxed viewers
  function saveFile(name, text, mime, hint) {
    const blob = new Blob([text], { type: mime });
    const file = typeof File === 'function' ? new File([blob], name, { type: mime }) : null;
    const sandboxed = /claude|anthropic|usercontent/.test(location.hostname);
    if (sandboxed) showExportText(text, name, hint);
    else if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch((e) => { if (e && e.name !== 'AbortError') download(); });
    } else download();
    function download() {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
  }

  function importData(file) {
    const r = new FileReader();
    r.onload = () => {
      try {
        const p = JSON.parse(r.result);
        if (p.app !== 'lsa-codex' || !p.data) throw new Error('不是本 App 的備份檔');
        const n = Object.keys(p.data).length;
        ask(`備份檔含 ${n} 筆資料（${(p.exported || '').slice(0, 10)}）。要如何匯入？`, '完全取代目前資料', '合併（同一條以備份為準）').then(async (r) => {
          if (r === null) return;
          if (r === true) await Store.clearAll();
          Object.entries(p.data).forEach(([k, v]) => Store.set(k, v));
          migrate();
          loadSettings(); rerenderAll(); dlg.close();
          toast('匯入完成');
        });
      } catch (e) { toast('匯入失敗：' + e.message); }
    };
    r.readAsText(file);
  }

  // in-page confirm (window.confirm is unavailable in some embedded viewers)
  function ask(msg, okText, altText) {
    return new Promise((res) => {
      const d = $('#ask');
      d.innerHTML = '';
      const body = h(`<div class="dlg-b" style="max-height:none"></div>`);
      body.textContent = msg;
      const f = h(`<div class="dlg-f"></div>`);
      const mk = (t, cls, v) => { const b = h(`<button class="btn ${cls}">${esc(t)}</button>`); b.onclick = () => { done = true; d.close(); res(v); }; f.append(b); };
      let done = false;
      mk('取消', '', altText ? null : false);
      if (altText) mk(altText, '', false);
      mk(okText || '確定', 'primary', true);
      d.append(body, f);
      d.onclose = () => { if (!done) res(altText ? null : false); };
      d.showModal();
    });
  }

  function showExportText(json, name, hint = '') {
    const body = h(`<div><p class="muted" style="margin-top:0">此環境無法直接下載檔案。請按「複製」後貼到「備忘錄」或存成 ${esc(name)}。${esc(hint)}</p>
      <div class="field"><textarea id="exportText" readonly style="min-height:200px;font-family:ui-monospace,monospace;font-size:12px"></textarea></div></div>`);
    $('textarea', body).value = json;
    openDialog('匯出', body, [{ text: '複製', cls: 'primary', fn: () => {
      const ta = $('textarea', body);
      navigator.clipboard.writeText(json).then(() => toast('已複製'), () => { ta.focus(); ta.select(); toast('請手動全選複製'); });
      return false;
    } }]);
  }

  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2400);
  }

  /* ------------------------------------------------------------------ *
   * global events
   * ------------------------------------------------------------------ */
  function bind() {
    $('#btnDoodle').onclick = () => Doodle.toggle();
    $('#btnToc').onclick = () => {
      if (window.innerWidth >= 1024) document.body.classList.toggle('toc-hidden');
      else document.body.classList.toggle('toc-open');
    };
    $('#scrim').onclick = () => document.body.classList.remove('toc-open');
    $('#btnSettings').onclick = openSettings;
    $('#btnLaw').onclick = () => { $('#search').value = ''; showView('lib'); };
    $('#btnCollapseAll').onclick = () => { const ds = $$('#toc details'); const anyOpen = ds.some((d) => d.open); ds.forEach((d) => (d.open = !anyOpen)); $('#btnCollapseAll').textContent = anyOpen ? '全部展開' : '全部收合'; };
    $$('.view-btn').forEach((b) => (b.onclick = () => { $('#search').value = ''; showView(b.dataset.view); }));
    const si = $('#search');
    const ds = debounce(() => doSearch(si.value), 250);
    si.addEventListener('input', ds);
    si.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const ref = parseRef(si.value);
        if (ref) { si.value = ''; si.blur(); goTo(ref.law, ref.no); }
        else { addSearchHist(si.value); doSearch(si.value); si.blur(); }
      }
      if (e.key === 'Escape') { si.value = ''; doSearch(''); si.blur(); }
    });
    si.addEventListener('focus', showSearchPop);
    si.addEventListener('input', showSearchPop);
    si.addEventListener('blur', () => setTimeout(showSearchPop, 150));
    const pop = $('#searchPop');
    pop.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the input
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.spGo) { si.blur(); pop.hidden = true; goArticle(b.dataset.spGo); }
      if (b.dataset.spQ) { si.value = b.dataset.spQ; addSearchHist(si.value); doSearch(si.value); si.blur(); }
      if (b.dataset.spClear) { Store.del('qhist'); showSearchPop(); }
    });

    $('#btnCloze').onclick = () => setCloze(!document.body.classList.contains('cloze'));
    $('#btnBack').onclick = (e) => { if (e.target.closest('[data-x]')) Nav.clear(); else Nav.back(); };
    $('#btnTop').onclick = () => { $('#main').scrollTop = 0; };
    const main = $('#main'), prog = $('#progress'), topBtn = $('#btnTop');
    const onScroll = () => {
      const max = main.scrollHeight - main.clientHeight;
      prog.style.transform = `scaleX(${max > 0 ? main.scrollTop / max : 0})`;
      topBtn.hidden = main.scrollTop < 1500;
      if (peekAnchored) closePeek();
    };
    main.addEventListener('scroll', onScroll, { passive: true });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closePeek(); $('#searchPop').hidden = true; document.body.classList.remove('toc-open'); return; }
      const tg = e.target;
      if (tg.closest && tg.closest('input, textarea, select, [contenteditable]')) return;
      if ($('#dlg').open || $('#ask').open) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); si.focus(); si.select(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === '/') { e.preventDefault(); si.focus(); }
      else if (k === 'j') Nav.step(1);
      else if (k === 'k') Nav.step(-1);
      else if (k === '[') Nav.back();
      else if (k === 'b' && curView === 'law' && curTop) toggleStar(curTop);
    });

    document.addEventListener('click', (e) => {
      const t = e.target;
      if (t.closest('#peek')) return;
      if (!peek.hidden && !t.closest('.xref')) closePeek();
      // 背誦模式: tap a blank to reveal / hide it
      if (document.body.classList.contains('cloze')) {
        const m = t.closest('.art-body mark.h:not(.h-hit)');
        if (m) { m.classList.toggle('rev'); return; }
      }
      // cross reference inside an article: preview it in place
      const xr = t.closest('.art-body .xref[data-go]');
      if (xr && S.peek) { e.preventDefault(); openPeek(xr.dataset.go, xr, xr.dataset.law); return; }
      const lo = t.closest('[data-law-open]');
      if (lo) { $('#search').value = ''; openLaw(lo.dataset.lawOpen).catch((er) => toast(er.message)); return; }
      const sc = t.closest('[data-scope]');
      if (sc) { searchAll = sc.dataset.scope === 'all'; Store.set('searchAll', searchAll); doSearch($('#search').value); return; }
      const jp = t.closest('[data-jump], [data-jump-res]');
      if (jp) { const el = document.getElementById(jp.dataset.jump ? 'mine-' + jp.dataset.jump : 'sr-' + jp.dataset.jumpRes); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
      const lf = t.closest('[data-lf]');
      if (lf) { setLawFilter(lf.dataset.lf); return; }
      const nv = t.closest('[data-nav]');
      if (nv) { Nav.step(+nv.dataset.nav); return; }
      // navigation
      const go = t.closest('[data-go]');
      if (go && !t.closest('.toc') && go.dataset.go) {
        e.preventDefault();
        const hit = go.dataset.hit;
        if (go.closest('#view-search')) { addSearchHist($('#search').value); $('#search').value = ''; }
        goTo(go.dataset.law || null, go.dataset.go, { hit, tab: go.dataset.tab, smooth: !!go.closest('.art-body'), remember: !!go.closest('.art-body') });
        return;
      }
      if (go && t.closest('.toc')) { goArticle(go.dataset.go); return; }

      const art = t.closest('.art');
      if (art) {
        const no = art.dataset.no;
        const act = t.closest('[data-act]')?.dataset.act;
        if (act === 'star') { toggleStar(no); return; }
        if (act === 'copy') { copyArticle(no); return; }
        if (act === 'detail') { openDetail.has(no) ? setDetail(no, null) : setDetail(no, 'note'); return; }
        if (act === 'open-note') { setDetail(no, 'note'); return; }
        if (act === 'open-ink') { setDetail(no, 'ink'); return; }
        const annEl = t.closest('.ann');
        if (annEl) { editAnn(no, +annEl.dataset.ann); return; }
        const badge = t.closest('.badge[data-tab]');
        if (badge) { setDetail(no, badge.dataset.tab, badge.dataset.f); return; }
        const tab = t.closest('.tab');
        if (tab) {
          const d = tab.closest('.detail');
          $$('.tab', d).forEach((x) => x.classList.toggle('active', x === tab));
          openDetail.set(no, tab.dataset.tabk);
          fillPanel($('.panel', d), no, tab.dataset.tabk);
          return;
        }
      }
      const card = t.closest('.case');
      if (card) {
        const act = t.closest('[data-act]')?.dataset.act;
        const id = card.dataset.id;
        if (act === 'expand') { const b = $('.case-body', card); b.classList.toggle('clamp'); t.textContent = b.classList.contains('clamp') ? '展開全文' : '收合'; }
        if (act === 'cnote') editCaseNote(id);
        if (act === 'edit') editCase(id);
        if (act === 'del') ask('刪除這則自訂資料？', '刪除').then((ok) => {
          if (!ok) return;
          const list = Store.get('ucases', []);
          const c = list.find((x) => x.id === id);
          Store.set('ucases', list.filter((x) => x.id !== id));
          Store.del('cnote:' + id);
          afterCaseChange(c ? c.arts : []);
        });
      }
    });

    window.addEventListener('hashchange', () => route());
    $('#main').addEventListener('scroll', () => { if (!hlbar.hidden && !window.getSelection().toString()) hlbar.hidden = true; }, { passive: true });
  }

  // #lib #amend #cases #mine | #a184 (this law) | #B0000001 | #B0000001/184
  function route(hash = location.hash) {
    const hs = decodeURIComponent(hash.slice(1));
    const m = hs.match(/^([A-Z]\d{7})(?:\/(.+))?$/);
    if (m && LAWINFO.has(m[1])) goTo(m[1], m[2] || null);
    else if (['lib', 'amend', 'cases', 'mine'].includes(hs)) showView(hs, false);
    else if (/^a/.test(hs) && ART.has(hs.slice(1))) goArticle(hs.slice(1));
  }

  // v1 (勞基法法典) stored keys without a law code: move them under 勞動基準法
  function migrate() {
    let moved = 0;
    Store.keys().forEach((k) => {
      const m = k.match(/^(note|hl|ink|ann|doodle):(\d+(?:-\d+)?)$/);
      if (m) { Store.set(kk(m[1], m[2], DEFAULT_LAW), Store.get(k)); Store.del(k); moved++; }
    });
    ['stars', 'last', 'recent'].forEach((t) => { if (Store.cache.has(t)) { Store.set(lk(t, DEFAULT_LAW), Store.get(t)); Store.del(t); moved++; } });
    if (Store.cache.has('tocOpen')) Store.del('tocOpen');
    if (moved && !Store.get('curLaw')) Store.set('curLaw', DEFAULT_LAW);
  }

  /* ------------------------------------------------------------------ *
   * boot
   * ------------------------------------------------------------------ */
  async function boot() {
    await Store.init();
    migrate();
    loadSettings();
    searchAll = !!Store.get('searchAll', false);
    bind();
    // a law is always loaded; first-time readers start at the bookshelf
    const first = !Store.get('curLaw');
    const hash = location.hash; // read before openLaw rewrites the URL
    const hm = decodeURIComponent(hash.slice(1)).match(/^([A-Z]\d{7})/);
    const start = [hm && hm[1], Store.get('curLaw'), 'B0000001'].find((id) => id && LAWINFO.has(id));
    try { await openLaw(start); } catch (e) { toast(e.message); return; }
    if (hash) route(hash);
    else if (first) showView('lib');
    if (Store.mode === 'memory') toast('此環境無法永久儲存，關閉後註記會消失，請記得匯出備份');
    const le = Store.get('lastExport');
    const hasData = Store.keys('note:').length + Store.keys('hl:').length + Store.keys('ink:').length + Store.keys('ann:').length > 0;
    if (hasData && (!le || Date.now() - le > 14 * 864e5)) setTimeout(() => toast('提醒：已超過兩週未備份註記，可至「設定」匯出'), 2500);

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !/claude|anthropic|usercontent/.test(location.hostname)) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  // expose for tests
  window.__LSA = { Deid, diffChars, cn2n, parseArtNo, parseRef, Store, xrefs, findHits, notesMarkdown, openLaw, loadLaw, get law() { return LAW; } };
  boot();
})();
