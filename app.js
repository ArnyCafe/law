/* 法典 App（勞基法法典、團體協約法典共用）— app.js
 * 純前端、無相依套件。資料檔（window.LSA_DATA）決定是哪一部法典；
 * 所有使用者資料（註記、螢光、手寫、書籤、自訂判決函釋）存在本機 IndexedDB
 * （失敗時退回 localStorage），可於「設定」匯出 / 匯入備份。
 */
(function () {
  'use strict';

  const D = window.LSA_DATA;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  // per-codex configuration (defaults = 勞基法法典, the original app)
  const APP = Object.assign({
    id: 'lsa-codex', db: 'lsa-codex', short: '勞基法法典',
    annPos: 'i', refTap: 'jump', flags: {}, notes: {},
    enact: '民國 73 年 7 月 30 日制定公布',
    disclaimer: '條文、歷次修正條文與大法官解釋取自法務部全國法規資料庫；判決要旨係摘錄自司法院裁判書系統中法院引用之文字，函釋則為法院判決中引用之主管機關函號與內容摘錄，僅供學習參考，實際引用請以原文為準。個人註記僅儲存在本裝置，請定期於「設定」匯出備份。',
    others: [],
  }, D.app || {});

  /* ------------------------------------------------------------------ *
   * storage: IndexedDB key/value with in-memory cache
   * ------------------------------------------------------------------ */
  const Store = {
    cache: new Map(), db: null, mode: 'memory', LS: APP.db + ':',
    async init() {
      try {
        this.db = await new Promise((res, rej) => {
          const r = indexedDB.open(APP.db, 1);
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
  const ARTS = D.articles;
  const ART = new Map(ARTS.map((a) => [a.no, a]));
  const ORDER = new Map(ARTS.map((a, i) => [a.no, i]));
  const label = (no) => (no.includes('-') ? `第${no.split('-')[0]}條之${no.split('-')[1]}` : `第${no}條`);
  const shortLabel = (no) => (no.includes('-') ? `${no.split('-')[0]}之${no.split('-')[1]}` : no);
  const chName = (ch) => (ch || '').replace(/\s+/g, ' ').replace(/^第 (.+?) 章/, (m, x) => `第${x.replace(/ /g, '')}章`);
  const rocDate = (d) => `${+d.slice(0, 4) - 1911}.${d.slice(4, 6)}.${d.slice(6, 8)}`;
  const artText = (a) => a.lines.map((l) => l.t).join('\n');
  const sortNos = (arr) => [...new Set(arr)].sort((a, b) => (ORDER.get(a) ?? 999) - (ORDER.get(b) ?? 999));

  // article → amendment list
  const ART_CHANGES = new Map();
  D.amendments.forEach((am) => am.changes.forEach((c) => {
    if (!c.no) return; // 舊法條文刪除、無對應新條文
    if (!ART_CHANGES.has(c.no)) ART_CHANGES.set(c.no, []);
    ART_CHANGES.get(c.no).push({ am, c });
  }));

  function versionsOf(no) {
    const list = ART_CHANGES.get(no) || [];
    const cur = ART.get(no);
    if (!list.length) return [{ date: D.amendments[0].date, lines: cur ? cur.lines : [], kind: '制定' }];
    const out = [];
    if (list[0].c.type !== 'add') out.push({ date: D.amendments[0].date, lines: list[0].c.old, kind: '制定', oldNos: list[0].c.oldNos });
    list.forEach(({ am, c }) => out.push({ date: am.date, lines: c.new, kind: c.type === 'add' ? '增訂' : c.type === 'del' ? '刪除' : am.full ? '全文修正' : '修正' }));
    return out;
  }

  // cases: built-in (curated) + 大法官解釋 + user
  const BUILTIN_CASES = [
    ...D.interps.map((j) => ({ id: j.id, type: 'J', title: j.title, date: j.date, topic: j.issue, summary: j.holding, arts: j.arts, url: j.url, src: '全國法規資料庫' })),
    ...(D.cases || []),
  ];
  const TYPE_NAME = { J: '大法官解釋', S: '判決', W: '裁決', A: '函釋', O: '其他' };
  const TYPES = ['J', 'S', 'W', 'A', 'O'];
  const oldLabel = (nos) => `原第${nos.map(shortLabel).join('、')}條`;
  // 團體協約參考條文（範本）
  const TPL = D.template || null;
  const TPL_CL = [];
  if (TPL) TPL.parts.forEach((pt) => pt.chapters.forEach((ch) => ch.clauses.forEach((cl) => TPL_CL.push(Object.assign(cl, { part: pt.name, chapter: ch.name, n: TPL_CL.length + 1 })))));
  const tplFor = (no) => TPL_CL.filter((c) => (c.arts || []).includes(no));
  const tplText = (cl) => `第○條（${cl.title}）\n` + cl.body.map((x) => x.t).join('\n');

  function allCases() { return [...BUILTIN_CASES, ...Store.get('ucases', [])]; }
  function casesFor(no) { return allCases().filter((c) => (c.arts || []).includes(no)); }

  /* ------------------------------------------------------------------ *
   * settings
   * ------------------------------------------------------------------ */
  const DEFAULTS = { showDoodle: true, showAnn: true, fs: 19, font: 'sans', theme: 'auto', pno: 'roman', pencilOnly: true, showNotes: true, showInk: true, xref: true, annTap: 'both', refTap: APP.refTap, refAll: false, tplExpl: false };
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
      if (ch === '百') { n += (cur || 1) * 100; cur = 0; }
      else if (ch === '十') { n += (cur || 1) * 10; cur = 0; }
      else cur = CN_D[ch] ?? 0;
    }
    return n + cur;
  }

  /* 引用條文：本法「第○條」「前條」與資料檔內附條文之其他法律（如工會法第○條） */
  const NUM = '[〇一二三四五六七八九十百]+';
  const REF_LAWS = D.refLaws || {};
  const LAW_KEY = new Map(Object.entries(REF_LAWS).map(([k, v]) => [v.name, k]));
  const lawName = (k) => (k ? REF_LAWS[k].name : D.meta.name);
  const EXT_RE = LAW_KEY.size ? new RegExp(`(${[...LAW_KEY.keys()].join('|')})第(${NUM})條(?:之(${NUM}))?(?:第(${NUM})項)?(?:第(${NUM})款)?`, 'g') : null;
  const XREF_RE = new RegExp(`第(${NUM})條(?:之(${NUM}))?(?:第(${NUM})項)?(?:第(${NUM})款)?`, 'g');
  const PREV_RE = new RegExp(`前([二三四五])?條(?:第(${NUM})項)?(?:第(${NUM})款)?`, 'g');
  const refArt = (law, no) => (law ? (REF_LAWS[law] && REF_LAWS[law].arts[no]) : ART.get(no)?.lines);
  const REF_BY_NO = new Map(); // article no -> [{key, s, e, t:[{law,no,p,k}], why}]

  function xrefs(text, selfNo, li) {
    const out = [];
    if (!S.xref) return out;
    const taken = (s, e) => out.some((r) => s < r.e && e > r.s);
    const push = (s, e, t) => { if (!taken(s, e)) out.push({ s, e, t }); };
    ((D.links || {})[selfNo] || []).forEach((k) => { if (k.l === li) push(k.s, k.e, k.refs.map(([law, no, p, kk]) => ({ law, no, p: p || 0, k: kk || 0 }))); });
    let m;
    if (EXT_RE) {
      EXT_RE.lastIndex = 0;
      while ((m = EXT_RE.exec(text))) {
        const law = LAW_KEY.get(m[1]);
        const no = cn2n(m[2]) + (m[3] ? '-' + cn2n(m[3]) : '');
        if (refArt(law, no)) push(m.index, m.index + m[0].length, [{ law, no, p: m[4] ? cn2n(m[4]) : 0, k: m[5] ? cn2n(m[5]) : 0 }]);
      }
    }
    XREF_RE.lastIndex = 0;
    while ((m = XREF_RE.exec(text))) {
      const pre = text.slice(Math.max(0, m.index - 6), m.index);
      if (/(?:條例|規則|細則|辦法|標準|民法|刑法|同法|該法|[^本]法)$/.test(pre)) continue;
      const no = cn2n(m[1]) + (m[2] ? '-' + cn2n(m[2]) : '');
      if (!ART.has(no) || no === selfNo) continue;
      push(m.index, m.index + m[0].length, [{ law: '', no, p: m[3] ? cn2n(m[3]) : 0, k: m[4] ? cn2n(m[4]) : 0 }]);
    }
    {
      PREV_RE.lastIndex = 0;
      const i0 = ORDER.get(selfNo);
      while ((m = PREV_RE.exec(text))) {
        const k = m[1] ? cn2n(m[1]) : 1;
        if (i0 == null || i0 - k < 0) continue;
        push(m.index, m.index + m[0].length, ARTS.slice(i0 - k, i0).map((a) => ({ law: '', no: a.no, p: k === 1 && m[2] ? cn2n(m[2]) : 0, k: k === 1 && m[3] ? cn2n(m[3]) : 0 })));
      }
    }
    return out.sort((a, b) => a.s - b.s).map((r, i) => Object.assign(r, { key: li + ':' + i }));
  }

  function renderLineHTML(text, { hls = [], refs = [], hits = [], anns = [] }) {
    const n = text.length;
    if (!n) return '';
    // anns: [{s, e, c, t, id, pos:'a'|'b'|'i', first, end, collapsed, sys}]
    const und = new Array(n).fill('');
    const ins = new Map(), pins = new Map();
    const add = (m, p, x) => { if (!m.has(p)) m.set(p, []); m.get(p).push(x); };
    anns.forEach((a) => {
      for (let i = Math.max(0, a.s); i < Math.min(n, a.e); i++) und[i] = a.c + '|' + a.id;
      const endP = Math.min(n, Math.max(0, a.e));
      const sys = a.sys ? ' ann-sys' : '';
      if (a.collapsed) {
        if (a.end) add(ins, endP, `<span class="ann-mark ann-${a.c}${sys}" data-ann="${a.id}" role="button" aria-label="顯示註記"></span>`);
      } else if (a.pos === 'a' || a.pos === 'b') {
        if (a.first) add(pins, Math.min(n - 1, Math.max(0, a.s)), `<span class="ann-pin ann-pin-${a.pos} ann-${a.c}${sys}"><span class="ann-note" data-ann="${a.id}" data-t="${esc(a.t)}" role="button" aria-label="註記：${esc(a.t)}"></span></span>`);
      } else if (a.end) {
        add(ins, endP, `<span class="ann ann-${a.c}${sys}" data-ann="${a.id}" data-t="${esc(a.t)}" role="button" aria-label="註記：${esc(a.t)}"></span>`);
      }
    });
    const col = new Array(n).fill('');
    hls.forEach((r) => { for (let i = Math.max(0, r.s); i < Math.min(n, r.e); i++) col[i] = r.c; });
    const ref = new Array(n).fill(null);
    refs.forEach((r) => { for (let i = r.s; i < r.e; i++) ref[i] = r; });
    const hit = new Array(n).fill(false);
    hits.forEach((r) => { for (let i = r.s; i < r.e; i++) hit[i] = true; });
    const brk = new Set([...ins.keys(), ...pins.keys(), ...[...pins.keys()].map((p) => p + 1)]);
    const wrap = (i, j) => {
      let seg = esc(text.slice(i, j));
      if (hit[i]) seg = `<mark class="h h-hit">${seg}</mark>`;
      if (col[i]) seg = `<mark class="h h-${col[i]}">${seg}</mark>`;
      if (und[i]) { const [c, id] = und[i].split('|'); seg = `<span class="annu annu-${c}" data-ann="${id}">${seg}</span>`; }
      const r = ref[i];
      if (r) {
        const jump = r.t.length === 1 && !r.t[0].law && S.refTap !== 'peek';
        seg = jump ? `<a class="xref" data-go="${r.t[0].no}">${seg}</a>` : `<a class="xref${r.t[0].law ? ' xref-ext' : ''}" data-ref="${r.key}">${seg}</a>`;
      }
      return seg;
    };
    let html = '', i = 0;
    while (i < n) {
      if (ins.has(i)) html += ins.get(i).join('');
      let j = i + 1;
      while (j < n && !brk.has(j) && col[j] === col[i] && ref[j] === ref[i] && hit[j] === hit[i] && und[j] === und[i]) j++;
      const seg = wrap(i, j);
      html += pins.has(i) ? `<span class="ann-hold">${pins.get(i).join('')}${seg}</span>` : seg;
      i = j;
    }
    if (ins.has(n)) html += ins.get(n).join('');
    return html;
  }

  function findHits(text, q) {
    const out = [];
    if (!q) return out;
    let i = 0;
    const lt = text.toLowerCase(), lq = q.toLowerCase();
    while ((i = lt.indexOf(lq, i)) >= 0) { out.push({ s: i, e: i + q.length }); i += q.length; }
    return out;
  }

  const PNO = {
    roman: ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ', 'Ⅺ', 'Ⅻ'],
    circle: ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫'],
  };

  function lineClass(l) { return l.i >= 6 ? 'sub' : l.i >= 4 ? 'item' : 'para'; }

  function articleBodyHTML(a, hitQ) {
    const hl = Store.get('hl:' + a.no, []);
    const anns = annList(a.no);
    const paras = a.lines.filter((l) => l.i === 0).length;
    const refList = [];
    REF_BY_NO.set(a.no, refList);
    let p = 0;
    const body = a.lines.map((l, li) => {
      const cls = lineClass(l);
      let pno = '';
      if (cls === 'para') {
        p++;
        if (paras > 1 && S.pno !== 'none') pno = `<span class="pno" aria-hidden="true">${PNO[S.pno][p - 1] || p}</span>`;
      }
      const refs = xrefs(l.t, a.no, li);
      refList.push(...refs);
      const inner = renderLineHTML(l.t, { hls: hl.filter((r) => r.l === li), refs, hits: findHits(l.t, hitQ), anns: annsForLine(a.no, anns, li) });
      return `<p class="ln ${cls}${cls === 'para' && (paras <= 1 || S.pno === 'none') ? ' single' : ''}" data-li="${li}">${pno}<span class="lt">${inner}</span></p>`;
    }).join('');
    const rel = S.xref ? (D.related || {})[a.no] || [] : [];
    rel.forEach((r, i) => refList.push({ key: 'r:' + i, t: [{ law: r.law, no: r.no, p: r.p || 0, k: r.k || 0 }], why: r.why }));
    const relHTML = rel.length ? `<div class="rel-row"><span class="rel-h">相關法條</span>${rel.map((r, i) => `<button class="rel" data-ref="r:${i}">${esc(r.law ? REF_LAWS[r.law].short || REF_LAWS[r.law].name : '本法')} ${shortLabel(r.no)}${r.p ? `<sub>${PNO.roman[r.p - 1] || r.p}</sub>` : ''}${r.why ? `<small>${esc(r.why)}</small>` : ''}</button>`).join('')}</div>` : '';
    return body + relHTML;
  }

  /* ---------- 引用條文小字（點選展開） ---------- */
  const openPeeks = new Map(), closedPeeks = new Map(); // no -> Set(key)
  const peekIsOpen = (no, key) => (S.refAll ? !(closedPeeks.get(no) || new Set()).has(key) : (openPeeks.get(no) || new Set()).has(key));
  function togglePeek(no, key) {
    const m = S.refAll ? closedPeeks : openPeeks;
    if (!m.has(no)) m.set(no, new Set());
    const st = m.get(no);
    st.has(key) ? st.delete(key) : st.add(key);
    const body = document.querySelector(`#a-${CSS.escape(no)} .art-body`);
    if (body) { renderPeeks(body); Doodle.redrawBody(body); }
  }
  function peekBlock(t) {
    const lines = refArt(t.law, t.no) || [];
    const paras = lines.filter((l) => l.i === 0).length;
    const tp = t.p || (t.k ? 1 : 0);
    let p = 0, k = 0;
    const body = lines.map((l) => {
      if (l.i === 0) { p++; k = 0; } else if (l.i < 6) k++;
      const on = tp && p === tp && (!t.k || (l.i !== 0 && l.i < 6 && k === t.k));
      const pno = l.i === 0 && paras > 1 ? `<b class="pk-no">${PNO.roman[p - 1] || p}</b>` : '';
      return `<p class="pk-ln ${lineClass(l)}${on ? ' on' : ''}">${pno}${esc(l.t)}</p>`;
    }).join('');
    const where = `${t.p ? `第${t.p}項` : ''}${t.k ? `第${t.k}款` : ''}`;
    const law = t.law ? REF_LAWS[t.law] : null;
    const link = law ? (law.pcode ? `<a href="https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=${law.pcode}&flno=${encodeURIComponent(t.no)}" target="_blank" rel="noopener">全國法規資料庫 ↗</a>` : '') : `<button class="linkish" data-go="${t.no}">前往${label(t.no)} →</button>`;
    return `<div class="pk-b"><div class="pk-h"><b>${esc(lawName(t.law))}${label(t.no)}</b>${where ? `<span class="pk-w">（${where}）</span>` : ''}${link}</div>${body || '<p class="pk-ln muted">（條文未收錄）</p>'}</div>`;
  }
  function renderPeeks(body) {
    const no = body.dataset.no;
    $$('.ref-peek', body).forEach((x) => x.remove());
    $$('.xref.on, .rel.on', body).forEach((x) => x.classList.remove('on'));
    const after = new Map();
    (REF_BY_NO.get(no) || []).forEach((r) => {
      if (!peekIsOpen(no, r.key)) return;
      const anchor = r.key.startsWith('r:') ? body.querySelector('.rel-row') : body.querySelector(`.ln[data-li="${r.key.split(':')[0]}"]`);
      if (!anchor) return;
      $$(`[data-ref="${r.key}"]`, body).forEach((x) => x.classList.add('on'));
      const el = h(`<div class="ref-peek" data-key="${r.key}">
        <button class="pk-x" data-act="close-peek" aria-label="收合">✕</button>
        ${r.why ? `<div class="pk-why">${esc(r.why)}</div>` : ''}${r.t.map(peekBlock).join('')}</div>`);
      const prev = after.get(anchor) || anchor;
      prev.after(el);
      after.set(anchor, el);
    });
  }

  /* ------------------------------------------------------------------ *
   * article card
   * ------------------------------------------------------------------ */
  const openDetail = new Map(); // no -> tab

  function hasMine(no) {
    return !!(Store.get('note:' + no) || Store.get('hl:' + no) || Store.get('ink:' + no) || Store.get('ann:' + no) || Store.get('doodle:' + no));
  }

  /* 條文上的小字註記：{r:[{l,s,e}], t: 文字, c: 'r'|'n'|'g'|'v', p: 'a'(上方)|'b'(下方)|'i'(文字後), h: 已隱藏}
   * 內建註記（APP.notes，依官方沿革整理）同樣顯示，可隱藏但不可編輯。 */
  const peek = new Set(); // 全部隱藏時，暫時點開的註記
  function annList(no) {
    const user = Store.get('ann:' + no, []).map((a, i) => ({ ...a, id: String(i) }));
    const sysH = Store.get('sysHidden', []);
    const sys = (APP.notes[no] || []).map((a, j) => ({ ...a, c: a.c || 'r', id: 's' + j, sys: true, h: sysH.includes(no + '|s' + j) }));
    return [...user, ...sys];
  }
  const annVisible = (no, a) => (S.showAnn ? !a.h : peek.has(no + '|' + a.id));
  function annsForLine(no, list, li) {
    const out = [];
    list.forEach((a) => {
      const first = a.r[0], last = a.r[a.r.length - 1];
      const collapsed = !annVisible(no, a);
      a.r.forEach((rg) => { if (rg.l === li) out.push({ s: rg.s, e: rg.e, c: a.c, t: a.t, id: a.id, sys: a.sys, pos: a.p || APP.annPos, first: rg === first, end: rg === last, collapsed }); });
    });
    return out;
  }
  function toggleAnn(no, id) {
    const k = no + '|' + id;
    if (!S.showAnn) { peek.has(k) ? peek.delete(k) : peek.add(k); }
    else if (id[0] === 's') {
      const hs = new Set(Store.get('sysHidden', []));
      hs.has(k) ? hs.delete(k) : hs.add(k);
      Store.set('sysHidden', [...hs]);
    } else {
      const list = Store.get('ann:' + no, []).slice();
      const a = list[+id];
      if (!a) return;
      const nu = { ...a };
      if (a.h) delete nu.h; else nu.h = true;
      list[+id] = nu;
      Store.set('ann:' + no, list);
    }
    refreshArticle(no);
  }
  // 本條註記全部顯示／隱藏
  function setAnnsAll(no, hide) {
    if (!S.showAnn) { annList(no).forEach((a) => (hide ? peek.delete(no + '|' + a.id) : peek.add(no + '|' + a.id))); refreshArticle(no); return; }
    const list = Store.get('ann:' + no, []).map((a) => { const x = { ...a }; if (hide) x.h = true; else delete x.h; return x; });
    if (list.length) Store.set('ann:' + no, list);
    const hs = new Set(Store.get('sysHidden', []));
    (APP.notes[no] || []).forEach((_, j) => (hide ? hs.add(no + '|s' + j) : hs.delete(no + '|s' + j)));
    Store.set('sysHidden', [...hs]);
    refreshArticle(no);
  }
  const ANN_COLORS = [['r', '紅'], ['n', '深藍'], ['g', '綠'], ['v', '紫']];
  const ANN_POS = [['a', '文字上方'], ['b', '文字下方'], ['i', '接在文字後']];
  function annQuote(no, a) {
    const art = ART.get(no);
    return a.r.map((rg) => (art.lines[rg.l] || { t: '' }).t.slice(rg.s, rg.e)).join('…');
  }
  function editAnn(no, idx, ranges) {
    if (idx != null && String(idx)[0] === 's') { sysAnnDialog(no, String(idx)); return; }
    if (idx != null) idx = +idx;
    const list = Store.get('ann:' + no, []).slice();
    const isNew = idx == null;
    const a = isNew ? { r: ranges, t: '', c: Store.get('annColor', 'r'), p: Store.get('annPos', APP.annPos) } : { ...list[idx] };
    if (!a || !a.r) return;
    let color = a.c, pos = a.p || APP.annPos;
    const body = h(`<div>
      <p class="muted" style="margin-top:0">${label(no)}：「${esc(annQuote(no, a))}」</p>
      <div class="field"><label for="annText">註記文字（以小字顯示在這段條文的上方或下方）</label><textarea id="annText" style="min-height:90px">${esc(a.t)}</textarea></div>
      <div class="field"><label>位置</label><span class="seg" data-g="pos">${ANN_POS.map(([k, t]) => `<button data-p="${k}" class="${k === pos ? 'on' : ''}">${t}</button>`).join('')}</span></div>
      <div class="field"><label>顏色</label><span class="seg" data-g="c">${ANN_COLORS.map(([k, t]) => `<button data-c="${k}" class="${k === color ? 'on' : ''}"><span class="ann-dot ann-${k}"></span>${t}</button>`).join('')}</span></div>
      <p class="muted">提示：用手指或 Apple Pencil 點一下註記（或畫底線的文字）即可隱藏／顯示；長按註記可再編輯。</p>
    </div>`);
    body.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.c) color = b.dataset.c;
      if (b.dataset.p) pos = b.dataset.p;
      $$('.seg button', b.closest('.seg')).forEach((x) => x.classList.toggle('on', x === b));
    });
    const btns = [{ text: '取消', fn: () => {} }];
    if (!isNew) btns.push({ text: '刪除', cls: 'danger', fn: () => { list.splice(idx, 1); Store.set('ann:' + no, list); refreshArticle(no); toast('已刪除註記'); } });
    btns.push({ text: '儲存', cls: 'primary', fn: () => {
      const t = $('#annText', body).value.trim();
      if (!t) { toast('請輸入註記文字'); return false; }
      const item = { r: a.r, t, c: color, p: pos };
      if (isNew) list.push(item); else list[idx] = item;
      list.sort((x, y) => x.r[0].l - y.r[0].l || x.r[0].s - y.r[0].s);
      Store.set('ann:' + no, list);
      Store.set('annColor', color);
      Store.set('annPos', pos);
      refreshArticle(no);
    } });
    openDialog(isNew ? '在條文上加註' : '編輯條文註記', body, btns);
    setTimeout(() => { const ta = $('#annText', body); if (ta) ta.focus(); }, 60);
  }
  function sysAnnDialog(no, id) {
    const a = annList(no).find((x) => x.id === id);
    if (!a) return;
    const body = h(`<div><p class="muted" style="margin-top:0">${label(no)}：「${esc(annQuote(no, a))}」</p><p class="ann-inline ann-${a.c}" style="margin-left:0">${esc(a.t)}</p>${a.src ? `<p class="muted">資料來源：${esc(a.src)}</p>` : ''}<p class="muted">這是內建註記，無法編輯；點一下註記即可隱藏或顯示。</p></div>`);
    openDialog('內建註記', body, [{ text: a.h ? '顯示' : '隱藏', fn: () => toggleAnn(no, id) }, { text: '關閉', cls: 'primary', fn: () => {} }]);
  }

  function badgesHTML(a) {
    const ch = ART_CHANGES.get(a.no) || [];
    const b = [];
    if (ch.length) {
      const last = ch[ch.length - 1];
      const isNew = ch[0].c.type === 'add';
      b.push(`<span class="badge clickable ${isNew && ch.length === 1 ? 'b-new' : 'b-amend'}" data-tab="hist">${isNew && ch.length === 1 ? '增訂' : last.am.full ? '全文修正' : '修正'} ${last.am.roc}</span>`);
    }
    const cs = casesFor(a.no);
    const NB = { J: ['釋', 'b-j'], S: ['判', ''], W: ['裁', 'b-w'], A: ['函', ''], O: ['其他', ''] };
    TYPES.forEach((t) => { const n = cs.filter((c) => c.type === t).length; if (n) b.push(`<span class="badge clickable ${NB[t][1]}" data-tab="cases" data-f="${t}">${NB[t][0]} ${n}</span>`); });
    const nt = tplFor(a.no).length;
    if (nt) b.push(`<span class="badge clickable b-tpl" data-tplart="${a.no}" title="勞動部團體協約參考條文">範本 ${nt}</span>`);
    const f = APP.flags[a.no];
    if (f && f.badge) b.push(`<span class="badge ${f.cls || 'b-warn'}">${esc(f.badge)}</span>`);
    return b.join('');
  }

  function renderArticle(a, opts = {}) {
    const starred = Store.get('stars', []).includes(a.no);
    const nAnn = annList(a.no).length;
    const el = h(`<article class="art" id="a-${a.no}" data-no="${a.no}">
      <div class="art-head">
        <span class="art-no">${label(a.no)}</span>
        <div class="badges">${badgesHTML(a)}</div>
        <div class="art-tools">
          ${nAnn ? `<button class="icon-btn ann-tog" data-act="anns" title="本條註記全部顯示／隱藏"><svg viewBox="0 0 24 24"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/></svg></button>` : ''}
          <button class="icon-btn ${starred ? 'on' : ''}" data-act="star" title="書籤"><svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg></button>
          <button class="icon-btn" data-act="detail" title="註記／判解／沿革"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg></button>
        </div>
      </div>
      <div class="art-body" data-no="${a.no}">${articleBodyHTML(a, opts.hit)}</div>
    </article>`);
    const body = el.querySelector('.art-body');
    const f = APP.flags[a.no];
    if (f && f.note) body.append(h(`<div class="void-note${f.cls === 'b-info' ? ' info' : ''}">${esc(f.note)}</div>`));
    if (body.querySelector('.ann-pin')) body.classList.add('has-pins');
    renderPeeks(body);
    appendPreviews(el, a.no);
    Doodle.observe(body);
    if (openDetail.has(a.no)) el.append(renderDetail(a.no, openDetail.get(a.no)));
    AnnLayout.queue(body);
    return el;
  }

  function appendPreviews(el, no) {
    $$('.note-preview, .ink-preview', el).forEach((x) => x.remove());
    const anchor = el.querySelector('.detail');
    const note = Store.get('note:' + no);
    if (S.showNotes && note) {
      const p = h(`<div class="note-preview" data-act="open-note"></div>`);
      p.textContent = note;
      el.insertBefore(p, anchor);
    }
    const ink = Store.get('ink:' + no);
    if (S.showInk && ink && ink.strokes && ink.strokes.length) {
      const p = h(`<div class="ink-preview" data-act="open-ink"><canvas></canvas></div>`);
      el.insertBefore(p, anchor);
      requestAnimationFrame(() => InkPad.renderPreview(p.querySelector('canvas'), ink));
    }
  }

  /* ---------- 上／下方小字註記的排版：pin 為零寬 inline-block，以 vertical-align 撐開該行行距 ---------- */
  const AnnLayout = (() => {
    const dirty = new Set();
    let raf = 0;
    function queue(body) {
      if (body) dirty.add(body); else $$('#view-law .art-body.has-pins').forEach((b) => dirty.add(b));
      if (!raf) raf = requestAnimationFrame(flush);
    }
    function flush() { raf = 0; const list = [...dirty]; dirty.clear(); list.forEach(layout); }
    function layout(body) {
      if (!body.isConnected) return;
      const pins = $$('.ann-pin', body);
      if (!pins.length) return;
      const cs = getComputedStyle(body);
      const fs = parseFloat(cs.fontSize) || 19;
      const br = body.getBoundingClientRect();
      if (!br.width) { dirty.add(body); return; }
      const cl = br.left + parseFloat(cs.paddingLeft), cr = br.right - parseFloat(cs.paddingRight);
      const cw = cr - cl;
      pins.forEach((p) => { p.style.verticalAlign = ''; const n = p.firstElementChild; n.style.left = '0px'; n.style.width = ''; n.style.maxWidth = cw + 'px'; });
      const items = pins.map((p) => { const r = p.getBoundingClientRect(); const n = p.firstElementChild; return { p, n, x: r.left, y: Math.round(r.top), side: p.classList.contains('ann-pin-a') ? 'a' : 'b', w: Math.ceil(n.getBoundingClientRect().width) + 1 }; });
      items.sort((a, b) => a.y - b.y || a.x - b.x);
      const rows = new Map();
      const minW = fs * 6.6;
      items.forEach((it) => {
        const key = it.side + it.y;
        if (!rows.has(key)) rows.set(key, []);
        const placed = rows.get(key);
        const avail = cr - it.x;
        let L = it.x, w = Math.min(it.w, cw);
        if (w > avail) {
          if (avail >= Math.min(w, minW)) w = avail;
          else { w = Math.min(w, minW); L = Math.max(cl, cr - w); }
        }
        it.n.style.maxWidth = '';
        it.n.style.width = w + 'px';
        it.n.style.left = (L - it.x) + 'px';
        const H = it.n.offsetHeight;
        const cands = [0, ...placed.map((q) => q.bot + 1)].sort((a, b) => a - b);
        const top = cands.find((c) => placed.every((q) => q.R + 6 <= L || L + w + 6 <= q.L || c + H <= q.top || c >= q.bot));
        placed.push({ L, R: L + w, top, bot: top + H });
        it.p.style.verticalAlign = it.side === 'b' ? `${-(fs * 0.36 + top + H)}px` : `${fs * 0.98 + top + H}px`;
      });
      Doodle.redrawBody(body);
    }
    return { queue };
  })();

  function refreshArticle(no, keepScroll = true) {
    const old = document.getElementById('a-' + no);
    if (!old) return;
    const a = ART.get(no);
    const main = $('#main');
    const top = old.getBoundingClientRect().top;
    InkPad.disposeIn(old);
    Doodle.unobserve(old.querySelector('.art-body'));
    const nu = renderArticle(a);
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
  const TABS = [['note', '註記'], ['ink', '手寫'], ['cases', '判解函釋'], ['hist', '沿革對照']];

  function renderDetail(no, tab = 'note', filter) {
    const cs = casesFor(no).length;
    const hv = versionsOf(no).length;
    const d = h(`<div class="detail" data-no="${no}">
      <div class="tabs">${TABS.map(([k, t]) => `<button class="tab ${k === tab ? 'active' : ''}" data-tabk="${k}">${t}${k === 'cases' && cs ? `<span class="n">${cs}</span>` : ''}${k === 'hist' && hv > 1 ? `<span class="n">${hv}版</span>` : ''}</button>`).join('')}</div>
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
    if (tab === 'note') panelNote(panel, no);
    else if (tab === 'ink') panelInk(panel, no);
    else if (tab === 'cases') panelCases(panel, no, filter);
    else if (tab === 'hist') panelHist(panel, no);
  }

  function panelNote(panel, no) {
    const ta = h(`<textarea class="note" placeholder="在此輸入你對 ${label(no)} 的註記、心得、考點、實務見解…（自動儲存）"></textarea>`);
    ta.value = Store.get('note:' + no, '');
    const status = h(`<span class="saved"></span>`);
    const save = debounce(() => {
      Store.set('note:' + no, ta.value.trim() ? ta.value : '');
      status.textContent = '已儲存 ' + new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
      const el = document.getElementById('a-' + no);
      if (el) appendPreviews(el, no);
      updateTocMarks();
    }, 500);
    ta.addEventListener('input', save);
    const hl = Store.get('hl:' + no, []);
    panel.append(ta, h(`<div class="row" style="margin-top:8px;justify-content:space-between"></div>`));
    const row = panel.lastChild;
    row.append(status);
    if (hl.length) {
      const b = h(`<button class="btn small">清除本條全部螢光（${hl.length}）</button>`);
      b.onclick = async () => { if (await ask('確定清除本條所有螢光標記？', '清除')) { Store.del('hl:' + no); refreshArticle(no); } };
      row.append(b);
    }
    const dd = Store.get('doodle:' + no, []);
    if (dd.length) {
      const b2 = h(`<button class="btn small">清除本條塗鴉（${dd.length} 筆）</button>`);
      b2.onclick = async () => { if (await ask('確定清除本條所有塗鴉？', '清除')) { Store.del('doodle:' + no); refreshArticle(no); updateTocMarks(); } };
      row.append(b2);
    }
    const anns = annList(no);
    if (anns.length) {
      const box = h(`<div class="ann-list"><h4>條文上的小字註記（${anns.length}）</h4></div>`);
      anns.forEach((a) => {
        const row = h(`<div class="ann-row"><span class="q">「${esc(annQuote(no, a))}」</span><span class="ann-inline ann-${a.c}">${esc(a.t)}</span>${a.sys ? '<span class="badge">內建</span>' : ''}<span class="sp"></span><button class="btn small" data-x="tog">${annVisible(no, a) ? '隱藏' : '顯示'}</button>${a.sys ? '' : '<button class="btn small" data-x="edit">編輯</button>'}</div>`);
        row.onclick = (e) => { const b = e.target.closest('[data-x]'); if (!b) return; if (b.dataset.x === 'tog') toggleAnn(no, a.id); else editAnn(no, +a.id); };
        box.append(row);
      });
      panel.append(box);
    }
    panel.append(h(`<p class="muted">提示：在條文上長按並選取文字，可加上螢光標記，或按「加註」把小字註記寫在該段條文的上方或下方（紅、深藍、綠、紫）。用手指或 Apple Pencil 點一下註記即可隱藏／顯示，長按註記可編輯或刪除。</p>`));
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
        ${opts.showArts ? `<span class="case-arts">${(c.arts || []).map((n) => `<button data-go="${n}">${shortLabel(n)}</button>`).join('')}</span>` : ''}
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
    const types = TYPES.filter((t) => list.some((c) => c.type === t));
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
    const o = { J: 0, S: 1, W: 2, A: 3, O: 4 };
    return (o[a.type] - o[b.type]) || String(b.date || '').localeCompare(String(a.date || ''), 'zh-Hant');
  }

  function panelHist(panel, no) {
    const vs = versionsOf(no);
    if (vs.length === 1) {
      panel.append(h(`<p class="muted">${label(no)}自${esc(APP.enact)}以來未曾修正。</p>`));
      return;
    }
    const tl = h(`<ul class="timeline"></ul>`);
    vs.forEach((v, i) => {
      tl.append(h(`<li><span class="tl-date">${rocDate(v.date)}</span><span class="tl-type badge ${v.kind === '增訂' ? 'b-new' : v.kind === '制定' ? '' : 'b-amend'}">${v.kind}</span><span>${v.oldNos ? `（${oldLabel(v.oldNos)}）` : ''}${i === vs.length - 1 ? '（現行）' : ''}</span></li>`));
    });
    panel.append(h(`<h4>條文沿革</h4>`), tl);

    const ctrl = h(`<div class="cmp-ctrl" style="margin-top:14px"><b>新舊條文對照</b>
      <select data-k="b"></select><span>對照</span><select data-k="a"></select></div>`);
    const vname = (v, i) => `${rocDate(v.date)} ${v.kind}${v.oldNos ? `（${oldLabel(v.oldNos)}）` : ''}${i === vs.length - 1 ? '（現行）' : ''}`;
    const opt = (sel, idx) => vs.map((v, i) => `<option value="${i}" ${i === idx ? 'selected' : ''}>${vname(v, i)}</option>`).join('');
    const sb = ctrl.querySelector('[data-k=b]'), sa = ctrl.querySelector('[data-k=a]');
    sb.innerHTML = opt(sb, vs.length - 1);
    sa.innerHTML = opt(sa, vs.length - 2);
    const out = h(`<div></div>`);
    const draw = () => {
      const nb = vs[+sb.value], na = vs[+sa.value];
      out.innerHTML = '';
      out.append(compareTable(na.lines, nb.lines, vname(nb, +sb.value), vname(na, +sa.value)));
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
      const data = JSON.parse(JSON.stringify(Store.get('ink:' + no, { h: 520, strokes: [] })));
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
        Store.set('ink:' + no, data.strokes.length ? data : null);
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
    const strokes = (no) => Store.get('doodle:' + no, []);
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
        const r = b.getBoundingClientRect();
        if (r.bottom > mr.top - 800 && r.top < mr.bottom + 800) attach(b); else detach(b);
      }
    }

    function save(no, list) { Store.set('doodle:' + no, list); updateTocMarks(); }

    // 塗鴉模式下，手指（或 Pencil 輕點）仍可點選註記、引用條文
    function tapThrough(cv, x, y) {
      cv.style.pointerEvents = 'none';
      const el = document.elementFromPoint(x, y);
      cv.style.pointerEvents = '';
      const t = el && el.closest('.ann-note, .ann-mark, .ann, .annu[data-ann], .xref, .rel, [data-act=close-peek]');
      if (t) { t.click(); return true; }
      return false;
    }
    function bindCanvas(cv, body) {
      const no = body.dataset.no;
      let cur = null, other = null;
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
        if (!accept(e)) { other = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() }; return; }
        e.preventDefault();
        cv.setPointerCapture(e.pointerId);
        const [x, y, p] = local(e);
        if (tool.eraser) { cur = { erase: true }; eraseAt(x, y); return; }
        cur = { pts: [x, y, p], cx: [e.clientX], cy: [e.clientY], t0: performance.now() };
      });
      cv.addEventListener('pointerup', (e) => {
        if (!other || other.id !== e.pointerId) return;
        const o = other; other = null;
        if (Math.hypot(e.clientX - o.x, e.clientY - o.y) < 10 && performance.now() - o.t < 600) tapThrough(cv, e.clientX, e.clientY);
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
        // a quick Pencil tap on a note toggles it instead of leaving a dot
        if (maxX - minX < 6 && maxY - minY < 6 && performance.now() - c.t0 < 350 && tapThrough(cv, (minX + maxX) / 2, (minY + maxY) / 2)) { draw(body); return; }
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
    const redrawBody = (body) => { if (body && body.querySelector('canvas.doodle')) draw(body); };
    return { observe, unobserve, setMode, toggle: () => setMode(!on), refreshVisible, get on() { return on; }, redraw: onResize, redrawBody };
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
    let hl = Store.get('hl:' + no, []).slice();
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
    Store.set('hl:' + no, hl);
    refreshArticle(no);
  }

  hlbar.addEventListener('pointerdown', (e) => e.preventDefault()); // keep selection
  hlbar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !selInfo) return;
    const { no, ranges, text } = selInfo;
    if (b.dataset.c) applyHighlight(no, ranges, b.dataset.c);
    if (b.dataset.act === 'note') { void text; editAnn(no, null, ranges); }
    window.getSelection().removeAllRanges();
    hlbar.hidden = true;
  });

  /* ------------------------------------------------------------------ *
   * views
   * ------------------------------------------------------------------ */
  let curView = 'law';
  function showView(v, push = true) {
    curView = v;
    $$('.view').forEach((x) => x.classList.toggle('active', x.id === 'view-' + v));
    $$('.view-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    if (v === 'amend') renderAmend();
    if (v === 'cases') renderCasesView();
    if (v === 'mine') renderMine();
    if (v === 'tpl') renderTpl();
    if (v === 'law') AnnLayout.queue();
    if (v !== 'law' && v !== 'search') $('#main').scrollTop = 0;
    if (push && v !== 'search') history.replaceState(null, '', v === 'law' ? location.pathname + location.search : '#' + v);
    document.body.classList.remove('toc-open');
  }

  function renderLaw() {
    const v = $('#view-law');
    v.innerHTML = '';
    v.append(h(`<div class="law-head"><h1>${esc(D.meta.name)}</h1>
      <div class="meta">現行法　民國 ${D.meta.modifiedRoc.replace(/\./g, ' 年 ').replace(/ 年 (\d+)$/, ' 月 $1 日')}修正公布｜全 ${ARTS.length} 條｜資料來源：<a href="${D.meta.source}" target="_blank" rel="noopener">全國法規資料庫</a></div>
      ${APP.intro ? `<div class="meta intro">${APP.intro}</div>` : ''}</div>`));
    let ch = null;
    const frag = document.createDocumentFragment();
    ARTS.forEach((a) => {
      if (a.ch !== ch) { ch = a.ch; frag.append(h(`<div class="chapter-title" id="ch-${esc(ch)}">${esc(chName(ch))}</div>`)); }
      frag.append(renderArticle(a));
    });
    v.append(frag);
    v.append(h(`<div class="disclaimer">${esc(APP.disclaimer)}</div>`));
    observeArticles();
  }

  function renderToc() {
    const toc = $('#toc');
    const groups = [];
    ARTS.forEach((a) => { if (!groups.length || groups[groups.length - 1].ch !== a.ch) groups.push({ ch: a.ch, arts: [] }); groups[groups.length - 1].arts.push(a); });
    const openSet = new Set(Store.get('tocOpen', groups.map((g) => g.ch)));
    toc.innerHTML = groups.map((g) => `<details ${openSet.has(g.ch) ? 'open' : ''} data-ch="${esc(g.ch)}"><summary><span>${esc(chName(g.ch))}</span><span class="cnt">${g.arts.length} 條</span></summary>
      <div class="arts">${g.arts.map((a) => `<button data-go="${a.no}" id="t-${a.no}">${shortLabel(a.no)}</button>`).join('')}</div></details>`).join('');
    toc.addEventListener('toggle', () => Store.set('tocOpen', $$('details[open]', toc).map((d) => d.dataset.ch)), true);
    updateTocMarks();
  }
  function updateTocMarks() {
    const stars = new Set(Store.get('stars', []));
    ARTS.forEach((a) => {
      const b = document.getElementById('t-' + a.no);
      if (!b) return;
      b.innerHTML = `${shortLabel(a.no)}${hasMine(a.no) ? '<span class="dot"></span>' : ''}${stars.has(a.no) ? '<span class="star">★</span>' : ''}`;
    });
  }

  let io;
  function observeArticles() {
    if (io) io.disconnect();
    const vis = new Map();
    io = new IntersectionObserver((ents) => {
      ents.forEach((e) => (e.isIntersecting ? vis.set(e.target.dataset.no, e.boundingClientRect.top) : vis.delete(e.target.dataset.no)));
      if (!vis.size || curView !== 'law') return;
      const top = [...vis.keys()].sort((a, b) => ORDER.get(a) - ORDER.get(b))[0];
      $$('.toc .arts button.cur').forEach((b) => b.classList.remove('cur'));
      const tb = document.getElementById('t-' + top);
      if (tb) tb.classList.add('cur');
      saveLast(top);
    }, { root: $('#main'), rootMargin: '-10% 0px -70% 0px' });
    $$('#view-law .art').forEach((el) => io.observe(el));
  }
  const saveLast = debounce((no) => Store.set('last', no), 800);

  function goArticle(no, opts = {}) {
    if (!ART.has(no)) { toast(`找不到${label(no)}`); return; }
    if (curView !== 'law') showView('law');
    const el = document.getElementById('a-' + no);
    if (!el) return;
    if (opts.hit) {
      const nu = renderArticle(ART.get(no), { hit: opts.hit });
      el.replaceWith(nu);
      setTimeout(() => refreshArticle(no), 6000);
    }
    const target = document.getElementById('a-' + no);
    target.scrollIntoView({ block: 'start', behavior: opts.smooth ? 'smooth' : 'auto' });
    target.classList.remove('flash'); void target.offsetWidth; target.classList.add('flash');
    if (opts.tab) setDetail(no, opts.tab, opts.filter);
    document.body.classList.remove('toc-open');
  }

  /* ---------- amendments view ---------- */
  function renderAmend() {
    const v = $('#view-amend');
    if (v.dataset.done) return;
    v.dataset.done = 1;
    v.innerHTML = `<div class="page-h"><h2>修法沿革與新舊條文對照</h2><span class="muted">共 ${D.amendments.length} 次公布，點選展開對照表</span></div>
      <div class="legend"><ins class="d">新增文字</ins>　<del class="d">刪除文字</del>　左欄為修正後條文，右欄為修正前條文</div>`;
    [...D.amendments].reverse().forEach((am, idx) => {
      const arts = am.changes.filter((c) => c.no).map((c) => `${shortLabel(c.no)}${c.type === 'add' ? '（增）' : c.type === 'del' ? '（刪）' : ''}`).join('、');
      const d = h(`<details class="amend" ${idx === 0 ? 'open' : ''}><summary><span class="a-date">${am.roc}</span><span class="a-arts">${esc(am.title || (am.changes.length ? '第 ' + arts + ' 條' : '制定公布'))}</span></summary><div class="a-body"><div class="a-desc">${esc(am.desc)}</div></div></details>`);
      const body = d.querySelector('.a-body');
      const fill = () => {
        if (body.dataset.done) return;
        body.dataset.done = 1;
        if (am.note) body.append(h(`<p class="muted">${esc(am.note)}</p>`));
        am.changes.forEach((c) => {
          const kind = c.type === 'add' ? '增訂' : c.type === 'del' ? '刪除' : '修正';
          const head = c.no ? `${label(c.no)}${c.oldNos ? `<small class="muted">（${oldLabel(c.oldNos)}）</small>` : ''}` : `${oldLabel(c.oldNos || [])}`;
          const t = h(`<div class="a-art"><span>${head}</span><span class="badge ${c.type === 'add' ? 'b-new' : 'b-amend'}">${kind}</span>${c.no ? `<button class="btn small" data-go="${c.no}">看現行條文</button>` : ''}</div>`);
          const oldT = c.type === 'add' ? '原條文（無）' : c.oldNos ? `修正前條文（${oldLabel(c.oldNos)}）` : '修正前條文';
          body.append(t, compareTable(c.old, c.new, c.type === 'del' ? '（刪除）' : `修正條文（${am.roc}）`, oldT));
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
    v.innerHTML = `<div class="page-h"><h2>判解函釋</h2><span class="muted">${TYPES.filter((t) => list.some((c) => c.type === t)).map((t) => `${TYPE_NAME[t]} ${list.filter((c) => c.type === t).length}`).join('・')}</span>
      <button class="btn primary" style="margin-left:auto" data-act="add">＋ 新增</button></div>
      <div class="chips">${[['all', '全部'], ...TYPES.filter((t) => t === 'O' || list.some((c) => c.type === t)).map((t) => [t, TYPE_NAME[t]]), ['u', '我新增的']].map(([k, t]) => `<button class="chip ${k === cvFilter ? 'on' : ''}" data-f="${k}">${t}</button>`).join('')}</div>
      <div class="field"><input type="search" placeholder="在判解函釋中搜尋（字號、要旨、條號）" value="${esc(cvQuery)}"></div>
      <div class="cv-list"></div>`;
    const box = $('.cv-list', v);
    const draw = () => {
      box.innerHTML = '';
      const q = cvQuery.trim();
      const shown = list.filter((c) => (cvFilter === 'all' || c.type === cvFilter || (cvFilter === 'u' && c.id.startsWith('u'))) &&
        (!q || [c.title, c.summary, c.topic, c.date, ...(c.arts || []).map(label)].join(' ').includes(q)))
        .sort((a, b) => (ORDER.get((a.arts || [])[0]) ?? 999) - (ORDER.get((b.arts || [])[0]) ?? 999) || caseSort(a, b));
      shown.forEach((c) => box.append(caseCard(c, { showArts: true, clamp: (c.summary || '').length > 220, hit: q })));
      if (!shown.length) box.append(h(`<div class="empty">沒有符合的資料</div>`));
    };
    v.querySelector('.chips').onclick = (e) => { const b = e.target.closest('[data-f]'); if (!b) return; cvFilter = b.dataset.f; $$('.chip', v).forEach((x) => x.classList.toggle('on', x === b)); draw(); };
    v.querySelector('input').oninput = (e) => { cvQuery = e.target.value; draw(); };
    v.querySelector('[data-act=add]').onclick = () => editCase(null, null);
    draw();
  }

  /* ---------- 團體協約參考條文（範本） ---------- */
  let tplArt = '', tplQuery = '';
  const tplLink = (t) => esc(t).replace(/團體協約法第(\d+)條/g, (m, n) => (ART.has(n) ? `<a class="xref" data-go="${n}">${m}</a>` : m));
  function tplClauseEl(cl, q) {
    const note = Store.get('tnote:' + cl.id, '');
    const hl = (t) => (q ? renderLineHTML(t, { hits: findHits(t, q) }) : tplLink(t));
    const el = h(`<article class="tpl-cl" id="tpl-${cl.id}" data-tpl="${cl.id}">
      <div class="tpl-h">
        <span class="tpl-no">範本 ${cl.n}</span>
        <span class="tpl-title">第○條（${esc(cl.title)}）</span>
        <span class="tpl-arts">${(cl.arts || []).map((n) => `<button data-go="${n}" title="${label(n)}">§${shortLabel(n)}</button>`).join('')}</span>
      </div>
      <div class="tpl-body">${cl.body.map((x) => `<p class="${x.li ? 'li' : ''}">${hl(x.t)}</p>`).join('')}</div>
      ${note ? `<div class="case-note">✎ ${esc(note)}</div>` : ''}
      <details class="tpl-ex" ${S.tplExpl || (q && cl.expl.join('').toLowerCase().includes(q.toLowerCase())) ? 'open' : ''}><summary>解說</summary>${cl.expl.map((t) => `<p>${hl(t)}</p>`).join('')}</details>
      <div class="case-foot"><span>${esc(cl.part)}・${esc(cl.chapter)}</span>
        <button class="linkish" data-tact="copy">複製條文</button>
        <button class="linkish" data-tact="note">${note ? '編輯' : '加'}個人註記</button></div>
    </article>`);
    return el;
  }
  function renderTpl() {
    const v = $('#view-tpl');
    if (!v || !TPL) return;
    const arts = sortNos(TPL_CL.flatMap((c) => c.arts || []));
    v.innerHTML = `<div class="page-h"><h2>${esc(TPL.title)}</h2><span class="muted">勞動部範本・${TPL_CL.length} 條・附解說</span></div>
      <div class="tpl-src muted">出處：<a href="${esc(TPL.url)}" target="_blank" rel="noopener">${esc(TPL.source)}</a>（<a href="${esc(TPL.pdf)}" target="_blank" rel="noopener">PDF ↗</a>）。另參：<a href="${esc(TPL.related.url)}" target="_blank" rel="noopener">${esc(TPL.related.name)} ↗</a></div>
      <div class="void-note info tpl-note">編按：${esc(TPL.note)}</div>
      <div class="row tpl-ctrl">
        <div class="field" style="flex:1;min-width:200px;margin:0"><input type="search" id="tplQ" placeholder="在範本中搜尋（條文與解說）" value="${esc(tplQuery)}"></div>
        <span class="seg" data-k="tplExpl"><button data-v="false" class="${S.tplExpl ? '' : 'on'}">收合解說</button><button data-v="true" class="${S.tplExpl ? 'on' : ''}">展開解說</button></span>
      </div>
      <div class="chips tpl-arts-f"><span class="muted">依本法條文篩選</span><button class="chip ${tplArt ? '' : 'on'}" data-a="">全部</button>${arts.map((n) => `<button class="chip ${tplArt === n ? 'on' : ''}" data-a="${n}" title="團體協約法${label(n)}">§${shortLabel(n)}</button>`).join('')}</div>
      <nav class="tpl-toc"></nav><div class="tpl-list"></div>`;
    const draw = () => {
      const q = tplQuery.trim();
      const box = $('.tpl-list', v), toc = $('.tpl-toc', v);
      box.innerHTML = ''; toc.innerHTML = '';
      if (!tplArt && !q) {
        const intro = h(`<details class="tpl-intro"><summary>前言（範本說明）</summary>${TPL.intro.map((t) => `<p>${tplLink(t)}</p>`).join('')}</details>`);
        box.append(intro);
      }
      let shown = 0;
      TPL.parts.forEach((pt) => {
        const ph = h(`<h3 class="tpl-part">${esc(pt.name)}</h3>`);
        let partShown = 0;
        const frag = document.createDocumentFragment();
        pt.chapters.forEach((ch, ci) => {
          const cls = ch.clauses.filter((c) => (!tplArt || (c.arts || []).includes(tplArt)) && (!q || [c.title, ...c.body.map((x) => x.t), ...c.expl].join('').toLowerCase().includes(q.toLowerCase())));
          if (!cls.length) return;
          const pn = pt.name.replace(/^團體協約之|篇$/g, '');
          const cid = 'tplch-' + pn + ci;
          frag.append(h(`<div class="chapter-title tpl-ch" id="${cid}">${esc(ch.name)}</div>`));
          if (!tplArt && !q && ch.intro.length) frag.append(h(`<details class="tpl-intro"><summary>本章說明</summary>${ch.intro.map((t) => `<p>${tplLink(t)}</p>`).join('')}</details>`));
          cls.forEach((c) => frag.append(tplClauseEl(c, q)));
          toc.append(h(`<button class="chip" data-tch="${cid}">${esc(pn)}篇・${esc(ch.name)}（${cls.length}）</button>`));
          partShown += cls.length; shown += cls.length;
        });
        if (partShown) box.append(ph, frag);
      });
      if (!shown) box.append(h(`<div class="empty">沒有符合的範本條款</div>`));
    };
    $('#tplQ', v).oninput = debounce((e) => { tplQuery = e.target.value; draw(); }, 200);
    v.querySelector('.tpl-arts-f').onclick = (e) => { const b = e.target.closest('[data-a]'); if (!b) return; tplArt = b.dataset.a; $$('.tpl-arts-f .chip', v).forEach((x) => x.classList.toggle('on', x === b)); draw(); };
    v.querySelector('.seg[data-k=tplExpl]').onclick = (e) => {
      const b = e.target.closest('[data-v]'); if (!b) return;
      S.tplExpl = b.dataset.v === 'true'; saveSettings();
      $$('.seg[data-k=tplExpl] button', v).forEach((x) => x.classList.toggle('on', x === b));
      $$('.tpl-ex', v).forEach((d) => (d.open = S.tplExpl));
    };
    v.querySelector('.tpl-toc').onclick = (e) => { const b = e.target.closest('[data-tch]'); if (b) document.getElementById(b.dataset.tch).scrollIntoView({ block: 'start', behavior: 'smooth' }); };
    draw();
  }
  function goTpl(id, art) {
    if (art !== undefined) { tplArt = art; tplQuery = ''; }
    showView('tpl');
    if (id) {
      const el = document.getElementById('tpl-' + id);
      if (el) { el.scrollIntoView({ block: 'start' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
    }
  }
  function tplAction(cl, act, el) {
    if (act === 'copy') {
      const txt = tplText(cl);
      const done = () => toast('已複製條文，可貼到你的協約草案');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, () => fallback());
      else fallback();
      function fallback() {
        const ta = h(`<textarea style="position:fixed;opacity:0"></textarea>`); ta.value = txt; document.body.append(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { toast('無法複製，請手動選取文字'); }
        ta.remove();
      }
    }
    if (act === 'note') {
      const body = h(`<div><p class="muted" style="margin-top:0">範本 ${cl.n}　第○條（${esc(cl.title)}）</p><div class="field"><textarea name="n" placeholder="例如：我方草案寫法、對方回應、協商紀錄…">${esc(Store.get('tnote:' + cl.id, ''))}</textarea></div></div>`);
      openDialog('範本條款個人註記', body, [{ text: '取消', fn: () => {} }, { text: '儲存', cls: 'primary', fn: () => {
        Store.set('tnote:' + cl.id, body.querySelector('textarea').value.trim());
        const nu = tplClauseEl(cl, tplQuery.trim()); el.replaceWith(nu);
      } }]);
    }
  }

  /* ---------- my notes view ---------- */
  function renderMine() {
    const v = $('#view-mine');
    const stars = Store.get('stars', []);
    const noted = ARTS.filter((a) => hasMine(a.no));
    const ucases = Store.get('ucases', []);
    v.innerHTML = `<div class="page-h"><h2>我的筆記</h2><span class="muted">書籤 ${stars.length}・有註記的條文 ${noted.length}・自訂判解 ${ucases.length}</span></div>`;
    const sec = (t) => v.appendChild(h(`<h3 style="margin:18px 0 8px;font-size:16px;color:var(--ink-2)">${t}</h3>`));
    sec('★ 書籤');
    if (!stars.length) v.append(h(`<p class="muted">點條文右上角的星號即可加入書籤。</p>`));
    sortNos(stars).forEach((no) => v.append(resultItem(no, ART.get(no) ? artText(ART.get(no)).slice(0, 90) + '…' : '')));
    sec('✎ 註記、螢光與手寫');
    if (!noted.length) v.append(h(`<p class="muted">尚無註記。展開任一條文的「註記」或「手寫」分頁開始做筆記。</p>`));
    noted.forEach((a) => {
      const hl = Store.get('hl:' + a.no, []);
      const parts = [];
      if (Store.get('note:' + a.no)) parts.push(esc(Store.get('note:' + a.no)).slice(0, 160));
      if (hl.length) parts.push(`<span class="muted">螢光 ${hl.length} 處：</span>` + hl.slice(0, 3).map((r) => `<mark class="h h-${r.c}">${esc((a.lines[r.l] || { t: '' }).t.slice(r.s, r.e))}</mark>`).join('　'));
      const anns = Store.get('ann:' + a.no, []);
      if (anns.length) parts.push(`<span class="muted">條文註記 ${anns.length} 則：</span>` + anns.slice(0, 4).map((x) => `「${esc(annQuote(a.no, x))}」<span class="ann-inline ann-${x.c}">${esc(x.t)}</span>`).join('　'));
      if (Store.get('ink:' + a.no)) parts.push('<span class="muted">✍︎ 含手寫筆記</span>');
      if (Store.get('doodle:' + a.no)) parts.push(`<span class="muted">🖍 條文上有塗鴉 ${Store.get('doodle:' + a.no).length} 筆</span>`);
      v.append(resultItem(a.no, parts.join('<br>'), true));
    });
    if (TPL) {
      const tn = TPL_CL.filter((c) => Store.get('tnote:' + c.id));
      sec('團體協約範本註記');
      if (!tn.length) v.append(h(`<p class="muted">在「協約範本」頁任一條款按「加個人註記」。</p>`));
      tn.forEach((c) => v.append(h(`<div class="result" data-tplgo="${c.id}"><div class="r-h">範本 ${c.n}　第○條（${esc(c.title)}）</div><div class="r-t">${esc(Store.get('tnote:' + c.id))}</div></div>`)));
    }
    sec('自訂判決／函釋');
    if (!ucases.length) v.append(h(`<p class="muted">在任一條文的「判解函釋」分頁或「判解函釋」頁面按「新增」。</p>`));
    ucases.forEach((c) => v.append(caseCard(c, { showArts: true })));
  }
  function resultItem(no, html, raw) {
    const el = h(`<div class="result" data-go="${no}"><div class="r-h">${label(no)}　${esc(chName(ART.get(no)?.ch))}</div><div class="r-t">${raw ? html : esc(html)}</div></div>`);
    return el;
  }

  /* ---------- search ---------- */
  function parseArtNo(q) {
    const m = q.replace(/\s/g, '').match(/^(?:第)?([0-9０-９]+)(?:條)?(?:(?:之|-|－)([0-9０-９]+))?(?:條)?$/);
    if (!m) return null;
    const z = (s) => String(+s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
    const no = z(m[1]) + (m[2] ? '-' + z(m[2]) : '');
    return ART.has(no) ? no : null;
  }
  let lastView = 'law';
  function doSearch(q) {
    q = q.trim();
    const v = $('#view-search');
    if (!q) { if (curView === 'search') showView(lastView); return; }
    if (curView !== 'search') lastView = curView;
    showView('search', false);
    $('#main').scrollTop = 0;
    const no = parseArtNo(q);
    const snip = (t, i, n = 40) => {
      const s = Math.max(0, i - n), e = Math.min(t.length, i + q.length + n);
      return (s ? '…' : '') + renderLineHTML(t.slice(s, e), { hits: findHits(t.slice(s, e), q) }) + (e < t.length ? '…' : '');
    };
    const ra = [], rn = [], rc = [];
    ARTS.forEach((a) => {
      const t = artText(a);
      const i = t.toLowerCase().indexOf(q.toLowerCase());
      if (i >= 0) ra.push({ no: a.no, html: snip(t, i), n: findHits(t, q).length });
      const note = [Store.get('note:' + a.no, ''), ...Store.get('ann:' + a.no, []).map((x) => x.t)].filter(Boolean).join('　');
      const j = note.toLowerCase().indexOf(q.toLowerCase());
      if (j >= 0) rn.push({ no: a.no, html: snip(note, j) });
    });
    allCases().forEach((c) => {
      const t = [c.title, c.topic, c.summary, Store.get('cnote:' + c.id, '')].join('　');
      const i = t.toLowerCase().indexOf(q.toLowerCase());
      if (i >= 0) rc.push({ c, html: snip(t, i, 50) });
    });
    const rt = [];
    TPL_CL.forEach((c) => {
      const t = [c.title, ...c.body.map((x) => x.t), ...c.expl, Store.get('tnote:' + c.id, '')].join('　');
      const i = t.toLowerCase().indexOf(q.toLowerCase());
      if (i >= 0) rt.push({ c, html: snip(t, i, 50) });
    });
    v.innerHTML = `<div class="page-h"><h2>搜尋「${esc(q)}」</h2><span class="muted">條文 ${ra.length}・註記 ${rn.length}・判解函釋 ${rc.length}${TPL ? `・範本 ${rt.length}` : ''}</span></div>`;
    if (no) v.append(h(`<div class="result" data-go="${no}" style="border-color:var(--accent-2)"><div class="r-h">跳至條號</div><div class="r-t"><b>${label(no)}</b>　${esc(artText(ART.get(no)).slice(0, 60))}…</div></div>`));
    const sec = (t) => v.appendChild(h(`<h3 style="margin:16px 0 8px;font-size:15px;color:var(--ink-2)">${t}</h3>`));
    if (ra.length) { sec('條文'); ra.forEach((r) => { const el = h(`<div class="result" data-go="${r.no}" data-hit="${esc(q)}"><div class="r-h">${label(r.no)}${r.n > 1 ? `（${r.n} 處）` : ''}</div><div class="r-t">${r.html}</div></div>`); v.append(el); }); }
    if (rn.length) { sec('我的註記'); rn.forEach((r) => v.append(h(`<div class="result" data-go="${r.no}" data-tab="note"><div class="r-h">${label(r.no)}・註記</div><div class="r-t">${r.html}</div></div>`))); }
    if (rc.length) { sec('判解函釋'); rc.forEach((r) => v.append(h(`<div class="result" data-go="${(r.c.arts || [])[0] || ''}" data-tab="cases"><div class="r-h">${TYPE_NAME[r.c.type]}・${esc(r.c.title)}　${(r.c.arts || []).map(label).join('、')}</div><div class="r-t">${r.html}</div></div>`))); }
    if (rt.length) { sec('團體協約範本'); rt.forEach((r) => v.append(h(`<div class="result" data-tplgo="${r.c.id}"><div class="r-h">範本 ${r.c.n}　第○條（${esc(r.c.title)}）</div><div class="r-t">${r.html}</div></div>`))); }
    if (!ra.length && !rn.length && !rc.length && !rt.length && !no) v.append(h(`<div class="empty">找不到「${esc(q)}」</div>`));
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
    const c = id ? list.find((x) => x.id === id) : { type: 'S', title: '', date: '', topic: '', summary: '', arts: no ? [no] : [], url: '' };
    const body = h(`<div>
      <div class="field"><label>類型</label><select name="type">${['S', 'W', 'A', 'J', 'O'].map((t) => `<option value="${t}" ${c.type === t ? 'selected' : ''}>${TYPE_NAME[t]}</option>`).join('')}</select></div>
      <div class="field"><label>字號 / 名稱</label><input name="title" placeholder="例：最高法院 110 年度台上字第 123 號判決、勞動部 ○○ 函" value="${esc(c.title)}"></div>
      <div class="field"><label>日期</label><input name="date" placeholder="例：民國 110 年 5 月 12 日" value="${esc(c.date)}"></div>
      <div class="field"><label>爭點 / 主題</label><input name="topic" value="${esc(c.topic)}"></div>
      <div class="field"><label>要旨 / 內容</label><textarea name="summary">${esc(c.summary)}</textarea></div>
      <div class="field"><label>相關條號（以逗號分隔，例如 24, 32-1, 9之1）</label><input name="arts" value="${esc((c.arts || []).map(shortLabel).join(', '))}"></div>
      <div class="field"><label>原文連結（選填）</label><input name="url" type="url" value="${esc(c.url)}"></div>
    </div>`);
    openDialog(id ? '編輯判決／函釋' : '新增判決／函釋', body, [
      { text: '取消', fn: () => {} },
      {
        text: '儲存', cls: 'primary', fn: () => {
          const g = (n) => body.querySelector(`[name=${n}]`).value.trim();
          const arts = g('arts').split(/[,，、\s]+/).map((x) => parseArtNo(x)).filter(Boolean);
          if (!g('title')) { toast('請輸入字號或名稱'); return false; }
          if (!arts.length) { toast('請至少輸入一個正確的條號'); return false; }
          const item = { id: id || 'u' + Date.now().toString(36), type: g('type'), title: g('title'), date: g('date'), topic: g('topic'), summary: g('summary'), arts: sortNos(arts), url: g('url'), src: '自訂' };
          const nl = id ? list.map((x) => (x.id === id ? item : x)) : [...list, item];
          Store.set('ucases', nl);
          afterCaseChange(item.arts.concat(c.arts || []));
          toast('已儲存');
        },
      },
    ]);
  }

  function afterCaseChange(nos) {
    refreshBadgesAll();
    sortNos(nos).forEach((no) => { if (openDetail.get(no) === 'cases') setDetail(no, 'cases'); });
    if (curView === 'cases') renderCasesView();
    if (curView === 'mine') renderMine();
  }

  function editCaseNote(id) {
    const c = allCases().find((x) => x.id === id);
    const body = h(`<div><p class="muted" style="margin-top:0">${esc(c.title)}</p><div class="field"><textarea name="n" placeholder="你對這則判決／函釋的筆記">${esc(Store.get('cnote:' + id, ''))}</textarea></div></div>`);
    openDialog('個人註記', body, [{ text: '取消', fn: () => {} }, { text: '儲存', cls: 'primary', fn: () => { Store.set('cnote:' + id, body.querySelector('textarea').value.trim()); afterCaseChange(c.arts || []); } }]);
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
      <div class="set-row"><span class="lbl">條文上的小字註記<small>隱藏時只留「註」字標記，點一下可暫時打開</small></span>${seg('showAnn', [[true, '顯示'], [false, '全部隱藏']])}</div>
      <div class="set-row"><span class="lbl">點一下註記即隱藏／顯示<small>長按註記可編輯</small></span>${seg('annTap', [['both', 'Pencil 與手指'], ['pen', '僅 Pencil'], ['touch', '僅手指']])}</div>
      <div class="set-row"><span class="lbl">點選條文中引用的條號<small>小字顯示該條（含其他法律，如工會法）</small></span>${seg('refTap', [['peek', '顯示小字'], ['jump', '跳至該條']])}</div>
      <div class="set-row"><span class="lbl">引用條文小字</span>${seg('refAll', [[false, '點選才展開'], [true, '全部展開']])}</div>
      <div class="set-row"><span class="lbl">條文下顯示我的註記</span>${seg('showNotes', [[true, '顯示'], [false, '隱藏']])}</div>
      <div class="set-row"><span class="lbl">條文下顯示手寫筆記</span>${seg('showInk', [[true, '顯示'], [false, '隱藏']])}</div>
      <div class="set-row"><span class="lbl">條文內引用條號可點選</span>${seg('xref', [[true, '開'], [false, '關']])}</div>
      <h4 style="margin:18px 0 6px">備份與還原</h4>
      <p class="muted" style="margin-top:0">條文小字註記 ${cnt.ann} 則・註記本 ${cnt.note} 條・螢光 ${cnt.hl} 條・手寫 ${cnt.ink} 條・自訂判解 ${cnt.u} 則。資料只存在這台裝置的瀏覽器（${Store.mode === 'idb' ? 'IndexedDB' : Store.mode === 'ls' ? 'localStorage' : '暫存記憶體，關閉後會消失'}），建議定期匯出備份到「檔案」或 iCloud Drive。</p>
      <div class="row"><button class="btn primary" data-act="export">匯出備份</button><button class="btn" data-act="import">匯入備份</button><button class="btn danger" data-act="wipe">清除全部個人資料</button></div>
      <input type="file" accept="application/json,.json" hidden>
      <h4 style="margin:18px 0 6px">安裝到主畫面</h4>
      <p class="muted" style="margin-top:0">在 iPad Safari 點「分享」→「加入主畫面」，即可像 App 一樣全螢幕開啟並離線使用。</p>
      <p class="muted">資料版本：現行條文 ${D.meta.modifiedRoc}・公布 ${D.amendments.length} 次・${TYPES.filter((t) => BUILTIN_CASES.some((c) => c.type === t)).map((t) => `${TYPE_NAME[t]} ${BUILTIN_CASES.filter((c) => c.type === t).length} 則`).join('・')}${Object.keys(REF_LAWS).length ? `・附錄相關法律：${Object.values(REF_LAWS).map((l) => `${l.name} ${Object.keys(l.arts).length} 條`).join('、')}` : ''}</p>
      ${APP.others.length && !/claude|anthropic|usercontent/.test(location.hostname) ? `<h4 style="margin:18px 0 6px">其他法典</h4><div class="row">${APP.others.map((o) => `<a class="btn" href="${esc(o.href)}">${esc(o.name)}</a>`).join('')}</div>` : ''}
    </div>`);
    body.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const sg = b.closest('.seg');
      if (sg) {
        const k = sg.dataset.k; let v = b.dataset.v;
        if (v === 'true') v = true; else if (v === 'false') v = false;
        S[k] = v; saveSettings();
        if (k === 'showAnn') { peek.clear(); syncAnnBtn(); }
        if (k === 'pencilOnly') document.body.classList.toggle('doodle-finger', Doodle.on && !S.pencilOnly);
        $$('button', sg).forEach((x) => x.classList.toggle('on', x === b));
        rerenderAll();
      }
      if (b.dataset.fs) { S.fs = Math.min(30, Math.max(14, S.fs + +b.dataset.fs)); $('#fsv', body).textContent = S.fs; saveSettings(); }
      if (b.dataset.act === 'export') exportData();
      if (b.dataset.act === 'import') body.querySelector('input[type=file]').click();
      if (b.dataset.act === 'wipe') ask('確定清除所有註記、螢光、手寫、書籤與自訂判解？此動作無法復原（建議先匯出備份）。', '全部清除').then((ok) => {
        if (ok) Store.clearAll().then(() => { loadSettings(); rerenderAll(); dlg.close(); toast('已清除'); });
      });
    });
    body.querySelector('input[type=file]').onchange = (e) => { const f = e.target.files[0]; if (f) importData(f); };
    openDialog('設定與備份', body);
  }

  function rerenderAll() {
    const main = $('#main');
    const anchor = Store.get('last');
    renderLaw(); renderToc();
    if (curView === 'law' && anchor) { const el = document.getElementById('a-' + anchor); if (el) el.scrollIntoView({ block: 'start' }); }
    const amend = $('#view-amend'); delete amend.dataset.done;
    if (curView === 'amend') renderAmend();
    if (curView === 'cases') renderCasesView();
    if (curView === 'mine') renderMine();
    if (curView === 'tpl') renderTpl();
    void main;
  }

  function exportData() {
    const data = {};
    Store.keys().forEach((k) => { data[k] = Store.get(k); });
    const payload = { app: APP.id, version: 1, exported: new Date().toISOString(), data };
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const d = new Date();
    const name = `${APP.short}備份-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
    const file = typeof File === 'function' ? new File([blob], name, { type: 'application/json' }) : null;
    const sandboxed = /claude|anthropic|usercontent/.test(location.hostname);
    if (sandboxed) showExportText(JSON.stringify(payload), name);
    else if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch((e) => { if (e && e.name !== 'AbortError') download(); });
    } else download();
    function download() {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    Store.set('lastExport', Date.now());
  }

  function importData(file) {
    const r = new FileReader();
    r.onload = () => {
      try {
        const p = JSON.parse(r.result);
        if (p.app !== APP.id || !p.data) throw new Error(p.app && p.data ? '這是其他法典的備份檔' : '不是本 App 的備份檔');
        const n = Object.keys(p.data).length;
        ask(`備份檔含 ${n} 筆資料（${(p.exported || '').slice(0, 10)}）。要如何匯入？`, '完全取代目前資料', '合併（同一條以備份為準）').then(async (r) => {
          if (r === null) return;
          if (r === true) await Store.clearAll();
          Object.entries(p.data).forEach(([k, v]) => Store.set(k, v));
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

  function showExportText(json, name) {
    const body = h(`<div><p class="muted" style="margin-top:0">此環境無法直接下載檔案。請按「複製」後貼到「備忘錄」或存成 ${esc(name)}；之後可用「匯入備份」選擇該檔案還原。</p>
      <div class="field"><textarea id="exportText" readonly style="min-height:200px;font-family:ui-monospace,monospace;font-size:12px"></textarea></div></div>`);
    $('textarea', body).value = json;
    openDialog('匯出備份', body, [{ text: '複製', cls: 'primary', fn: () => {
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
  function syncAnnBtn() {
    const b = $('#btnAnn');
    if (!b) return;
    b.classList.toggle('off', !S.showAnn);
    b.title = S.showAnn ? '隱藏全部小字註記' : '顯示全部小字註記';
  }
  // 點一下註記：Pencil／手指皆可（依設定）；長按：編輯
  const TAP = { type: 'mouse', x: 0, y: 0, lp: 0, fired: false };
  const tapOK = () => S.annTap === 'both' || (S.annTap === 'pen' ? TAP.type === 'pen' : TAP.type !== 'pen');

  function bind() {
    $('#btnDoodle').onclick = () => Doodle.toggle();
    const ba = $('#btnAnn');
    if (ba) ba.onclick = () => {
      S.showAnn = !S.showAnn; peek.clear(); saveSettings(); syncAnnBtn();
      $$('#view-law .art').forEach((el) => { if (annList(el.dataset.no).length) refreshArticle(el.dataset.no); });
      toast(S.showAnn ? '已顯示全部小字註記' : '已隱藏全部小字註記（點「註」字可暫時打開）');
    };
    syncAnnBtn();
    const main = $('#main');
    const noteSel = '.ann-note, .ann-mark, .ann';
    main.addEventListener('pointerdown', (e) => {
      TAP.type = e.pointerType || 'mouse'; TAP.x = e.clientX; TAP.y = e.clientY; TAP.fired = false;
      clearTimeout(TAP.lp);
      const n = e.target.closest && e.target.closest(noteSel);
      if (n) TAP.lp = setTimeout(() => { TAP.fired = true; editAnn(n.closest('.art').dataset.no, n.dataset.ann); }, 550);
    }, true);
    main.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - TAP.x, e.clientY - TAP.y) > 10) clearTimeout(TAP.lp); }, true);
    main.addEventListener('pointerup', () => clearTimeout(TAP.lp), true);
    main.addEventListener('pointercancel', () => clearTimeout(TAP.lp), true);
    main.addEventListener('contextmenu', (e) => { if (e.target.closest(noteSel)) e.preventDefault(); });
    main.addEventListener('dblclick', (e) => {
      const n = e.target.closest(noteSel);
      if (n && TAP.type === 'mouse') { e.preventDefault(); editAnn(n.closest('.art').dataset.no, n.dataset.ann); }
    });
    $('#btnToc').onclick = () => {
      if (window.innerWidth >= 1024) document.body.classList.toggle('toc-hidden');
      else document.body.classList.toggle('toc-open');
    };
    $('#scrim').onclick = () => document.body.classList.remove('toc-open');
    $('#btnSettings').onclick = openSettings;
    $('#btnCollapseAll').onclick = () => { const ds = $$('#toc details'); const anyOpen = ds.some((d) => d.open); ds.forEach((d) => (d.open = !anyOpen)); $('#btnCollapseAll').textContent = anyOpen ? '全部展開' : '全部收合'; };
    $$('.view-btn').forEach((b) => (b.onclick = () => { $('#search').value = ''; showView(b.dataset.view); }));
    const si = $('#search');
    const ds = debounce(() => doSearch(si.value), 250);
    si.addEventListener('input', ds);
    si.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const no = parseArtNo(si.value);
        if (no) { si.value = ''; si.blur(); goArticle(no); }
        else doSearch(si.value);
      }
      if (e.key === 'Escape') { si.value = ''; doSearch(''); }
    });

    document.addEventListener('click', (e) => {
      const t = e.target;
      const tg = t.closest('[data-tplgo]');
      if (tg) { if (tg.closest('#view-search')) $('#search').value = ''; goTpl(tg.dataset.tplgo, ''); return; }
      const ta = t.closest('.badge[data-tplart]');
      if (ta) { goTpl(null, ta.dataset.tplart); return; }
      const tb = t.closest('[data-tact]');
      if (tb) { const el = tb.closest('.tpl-cl'); const cl = TPL_CL.find((c) => c.id === el.dataset.tpl); if (cl) tplAction(cl, tb.dataset.tact, el); return; }
      // navigation
      const go = t.closest('[data-go]');
      if (go && !t.closest('.toc') && go.dataset.go) {
        e.preventDefault();
        const hit = go.dataset.hit;
        if (go.closest('#view-search')) $('#search').value = '';
        goArticle(go.dataset.go, { hit, tab: go.dataset.tab, smooth: !!go.closest('.art-body') });
        return;
      }
      if (go && t.closest('.toc')) { goArticle(go.dataset.go); return; }

      const art = t.closest('.art');
      if (art) {
        const no = art.dataset.no;
        const act = t.closest('[data-act]')?.dataset.act;
        if (act === 'star') {
          const st = new Set(Store.get('stars', []));
          st.has(no) ? st.delete(no) : st.add(no);
          Store.set('stars', sortNos([...st]));
          t.closest('[data-act]').classList.toggle('on', st.has(no));
          updateTocMarks();
          toast(st.has(no) ? `已加入書籤：${label(no)}` : '已移除書籤');
          return;
        }
        if (act === 'detail') { openDetail.has(no) ? setDetail(no, null) : setDetail(no, 'note'); return; }
        if (act === 'open-note') { setDetail(no, 'note'); return; }
        if (act === 'open-ink') { setDetail(no, 'ink'); return; }
        if (act === 'anns') { setAnnsAll(no, annList(no).some((a) => annVisible(no, a))); return; }
        if (act === 'close-peek') { togglePeek(no, t.closest('.ref-peek').dataset.key); return; }
        const refEl = t.closest('[data-ref]');
        if (refEl && refEl.closest('.art-body')) { togglePeek(no, refEl.dataset.ref); return; }
        const annEl = t.closest('.ann-note, .ann-mark, .ann, .annu[data-ann]');
        if (annEl && annEl.closest('.art-body')) {
          if (TAP.fired) { TAP.fired = false; return; }
          if (window.getSelection().toString()) return;
          if (tapOK()) toggleAnn(no, annEl.dataset.ann);
          else if (!annEl.classList.contains('annu')) toast(S.annTap === 'pen' ? '已設定僅以 Apple Pencil 點按切換註記' : '已設定僅以手指點按切換註記');
          return;
        }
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

    window.addEventListener('hashchange', route);
    $('#main').addEventListener('scroll', () => { if (!hlbar.hidden && !window.getSelection().toString()) hlbar.hidden = true; }, { passive: true });
  }

  function route() {
    const hs = decodeURIComponent(location.hash.slice(1));
    if (['amend', 'cases', 'mine'].includes(hs) || (hs === 'tpl' && TPL)) showView(hs, false);
    else if (/^tpl-t\d+$/.test(hs) && TPL) goTpl(hs.slice(4));
    else if (/^a/.test(hs) && ART.has(hs.slice(1))) goArticle(hs.slice(1));
  }

  /* ------------------------------------------------------------------ *
   * boot
   * ------------------------------------------------------------------ */
  async function boot() {
    await Store.init();
    loadSettings();
    $('#brandSub').textContent = `${D.meta.modifiedRoc} 修正・離線法典`;
    renderToc();
    renderLaw();
    bind();
    if (window.ResizeObserver) { let w = 0; new ResizeObserver((es) => { const nw = Math.round(es[0].contentRect.width); if (nw !== w) { w = nw; AnnLayout.queue(); } }).observe($('#view-law')); }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => AnnLayout.queue());
    if (location.hash) route();
    else {
      const last = Store.get('last');
      if (last && ART.has(last)) { const el = document.getElementById('a-' + last); if (el) el.scrollIntoView({ block: 'start' }); }
    }
    if (Store.mode === 'memory') toast('此環境無法永久儲存，關閉後註記會消失，請記得匯出備份');
    const le = Store.get('lastExport');
    const hasData = Store.keys('note:').length + Store.keys('hl:').length + Store.keys('ink:').length > 0;
    if (hasData && (!le || Date.now() - le > 14 * 864e5)) setTimeout(() => toast('提醒：已超過兩週未備份註記，可至「設定」匯出'), 2500);

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !/claude|anthropic|usercontent/.test(location.hostname)) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  // expose for tests
  window.__LSA = { diffChars, cn2n, parseArtNo, Store, xrefs, APP, AnnLayout };
  boot();
})();
