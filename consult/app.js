/* 勞工法律諮詢紀錄
 * 流程：當事人進來（計時）→ 錄音（同時即時語音辨識）→ 結束（停止錄音）
 *       → Claude 整理逐字稿並摘要（姓名、性別、主訴、律師回答摘要、法律適用）
 *       → 服務結束：每案一份 Word 文件＋今日服務總表（Word、CSV），打包成 zip 下載。
 * 資料只存在本機瀏覽器（IndexedDB）；整理時逐字稿會送到 Anthropic API。
 */
import { Anthropic, docx, JSZip } from "./vendor/vendor.js";

const MODEL = "claude-opus-5-5";
const $ = (id) => document.getElementById(id);

/* ---------- 設定 ---------- */
const SKEY = "consult-settings";
const settings = Object.assign(
  { apiKey: "", lawyer: "", venue: "", effort: "high", lang: "zh-TW", includeAudio: false },
  JSON.parse(localStorage.getItem(SKEY) || "{}")
);
const saveSettings = () => localStorage.setItem(SKEY, JSON.stringify(settings));

/* ---------- IndexedDB ---------- */
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open("consult-db", 1);
  r.onupgradeneeded = () => {
    const db = r.result;
    const cs = db.createObjectStore("cases", { keyPath: "id" });
    cs.createIndex("date", "date");
    db.createObjectStore("audio", { keyPath: "id" });
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function tx(store, mode, fn) {
  const db = await dbp;
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && "result" in out ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}
const putCase = (c) => tx("cases", "readwrite", (s) => s.put(c));
const getCase = (id) => tx("cases", "readonly", (s) => s.get(id));
const delCase = (id) => tx("cases", "readwrite", (s) => s.delete(id));
const casesOn = (date) => tx("cases", "readonly", (s) => s.index("date").getAll(date))
  .then((l) => l.sort((a, b) => a.seq - b.seq));
const putAudio = (id, blob, type) => tx("audio", "readwrite", (s) => s.put({ id, blob, type }));
const getAudio = (id) => tx("audio", "readonly", (s) => s.get(id));
const delAudio = (id) => tx("audio", "readwrite", (s) => s.delete(id));

/* ---------- 工具 ---------- */
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (t) => (t ? `${pad(new Date(t).getHours())}:${pad(new Date(t).getMinutes())}` : "");
const hms = (sec) => `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}:${pad(Math.floor(sec) % 60)}`;
const mmss = (sec) => `${pad(Math.floor(sec / 60))}:${pad(Math.floor(sec) % 60)}`;
const durMin = (c) => (c.startAt && c.endAt ? Math.max(1, Math.round((c.endAt - c.startAt) / 60000)) : 0);
const rocDate = (s) => { const [y, m, d] = s.split("-"); return `${+y - 1911}年${+m}月${+d}日`; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
const safeFile = (s) => String(s || "").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40);
function notice(msg) { const n = $("notice"); n.textContent = msg; n.hidden = !msg; }

let day = ymd();
let live = null; // 進行中的案件
let tick = null;

/* ---------- 錄音與語音辨識 ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const rec = { stream: null, mr: null, chunks: [], mime: "", sr: null, on: false, paused: false, segStart: 0, pausedMs: 0, pauseAt: 0 };

function pickMime() {
  if (!window.MediaRecorder) return "";
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac"]) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return "";
}
const recSeconds = () => (Date.now() - rec.segStart - rec.pausedMs - (rec.paused ? Date.now() - rec.pauseAt : 0)) / 1000;

async function startRecording() {
  if (!live) return;
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    notice("無法使用麥克風：" + e.message + "。請允許瀏覽器使用麥克風；仍可在下方手動輸入諮詢內容。");
    return;
  }
  rec.mime = pickMime();
  rec.chunks = [];
  if (window.MediaRecorder) {
    rec.mr = new MediaRecorder(rec.stream, rec.mime ? { mimeType: rec.mime } : undefined);
    rec.mr.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
    rec.mr.start(1000);
  }
  rec.on = true; rec.paused = false; rec.segStart = Date.now(); rec.pausedMs = 0;
  live.recStartAt = live.recStartAt || Date.now();
  live.status = "recording";
  await putCase(live);
  startSR();
  renderLive(); renderList();
}

function startSR() {
  if (!SR) {
    notice("此瀏覽器不支援即時語音辨識（建議使用 Chrome、Edge 或 iPad Safari）。錄音仍會進行，請在文字框手動記錄重點，或貼上其他工具產生的逐字稿。");
    return;
  }
  const sr = new SR();
  sr.lang = settings.lang; sr.continuous = true; sr.interimResults = true;
  sr.onresult = (ev) => {
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) appendTranscript(r[0].transcript.trim());
      else interim += r[0].transcript;
    }
    $("interim").textContent = interim;
  };
  sr.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      notice("語音辨識未獲允許（" + e.error + "）。錄音仍持續，請手動記錄或事後貼上逐字稿。");
      rec.sr = null;
    }
  };
  // 瀏覽器在靜默一段時間後會自動停止辨識，錄音中就重新啟動
  sr.onend = () => { if (rec.on && !rec.paused && rec.sr === sr) try { sr.start(); } catch {} };
  rec.sr = sr;
  try { sr.start(); } catch {}
}

function appendTranscript(text) {
  if (!text || !live) return;
  const ta = $("liveTranscript");
  const line = `[${mmss(recSeconds())}] ${text}`;
  ta.value = ta.value ? ta.value.replace(/\s*$/, "") + "\n" + line : line;
  ta.scrollTop = ta.scrollHeight;
  live.rawTranscript = ta.value;
  putCase(live);
}

function pauseRecording() {
  if (!rec.on) return;
  if (!rec.paused) {
    rec.paused = true; rec.pauseAt = Date.now();
    rec.mr?.state === "recording" && rec.mr.pause();
    const sr = rec.sr; rec.sr = null; try { sr?.stop(); } catch {}
  } else {
    rec.paused = false; rec.pausedMs += Date.now() - rec.pauseAt;
    rec.mr?.state === "paused" && rec.mr.resume();
    startSR();
  }
  renderLive();
}

async function stopRecording() {
  if (!rec.on) return;
  rec.on = false;
  const sr = rec.sr; rec.sr = null; try { sr?.stop(); } catch {}
  $("interim").textContent = "";
  if (rec.mr && rec.mr.state !== "inactive") {
    await new Promise((res) => { rec.mr.onstop = res; rec.mr.stop(); });
  }
  rec.stream?.getTracks().forEach((t) => t.stop());
  if (rec.chunks.length && live) {
    const type = rec.mime || rec.chunks[0].type || "audio/webm";
    await putAudio(live.id, new Blob(rec.chunks, { type }), type);
    live.hasAudio = true;
  }
  rec.mr = null; rec.stream = null; rec.chunks = [];
}

/* ---------- 案件流程 ---------- */
async function arrive() {
  if (live) return;
  if (day !== ymd()) { day = ymd(); $("dayPick").value = day; }
  const list = await casesOn(day);
  const seq = (list.at(-1)?.seq || 0) + 1;
  live = { id: `${day}-${Date.now()}`, date: day, seq, startAt: Date.now(), status: "active", rawTranscript: "", result: null };
  await putCase(live);
  $("liveTranscript").value = "";
  notice("");
  tick = setInterval(renderTimer, 500);
  renderLive(); renderList();
}

async function endCase() {
  if (!live) return;
  clearInterval(tick);
  await stopRecording();
  const c = live;
  c.endAt = Date.now();
  c.rawTranscript = $("liveTranscript").value;
  c.status = "processing";
  await putCase(c);
  live = null;
  renderLive(); await renderList();
  summarize(c.id);
}

/* ---------- Claude 整理 ---------- */
const CATEGORIES = ["工資", "加班費", "資遣費", "退休金", "特別休假", "工時休假", "職業災害", "終止勞動契約", "勞保／勞退／就保",
  "性別平等／性騷擾", "職場霸凌", "勞資爭議調解", "外籍勞工", "其他"];

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["client_name", "gender", "case_category", "chief_complaint", "lawyer_answer_summary", "legal_application", "follow_up", "transcript"],
  properties: {
    client_name: { type: "string", description: "當事人姓名；逐字稿未提及時填「未提及」" },
    gender: { type: "string", enum: ["男", "女", "未能判斷"] },
    case_category: { type: "string", enum: CATEGORIES },
    chief_complaint: { type: "string", description: "當事人主訴：事實經過與想問的問題，含雇主、年資、金額、日期等關鍵事實" },
    lawyer_answer_summary: { type: "string", description: "律師回答重點摘要，依律師實際說明整理，分點敘述" },
    legal_application: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["law", "article", "explanation"],
        properties: {
          law: { type: "string", description: "法規名稱，如勞動基準法" },
          article: { type: "string", description: "條次，如第14條第1項第5款" },
          explanation: { type: "string", description: "此條文如何適用於本案" },
        },
      },
    },
    follow_up: { type: "string", description: "建議當事人後續步驟與應準備之文件；未提及則寫「無」" },
    transcript: {
      type: "array",
      description: "整理後的逐字稿",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["speaker", "text"],
        properties: {
          speaker: { type: "string", enum: ["律師", "當事人", "其他"] },
          text: { type: "string" },
        },
      },
    },
  },
};

let lsaText = "";
function lawContext() {
  if (lsaText) return lsaText;
  const d = window.LSA_DATA;
  if (!d) return "";
  lsaText = `《${d.meta.name}》（${d.meta.modifiedRoc} 修正）現行條文：\n` +
    d.articles.map((a) => `第${a.no.replace("-", "條之")}${a.no.includes("-") ? "" : "條"}　${a.lines.map((l) => l.t).join("")}`).join("\n");
  return lsaText;
}

const SYSTEM_INSTRUCTIONS = `你是協助臺灣地方政府勞工局「勞工法律諮詢服務」的書記，負責把律師與當事人的諮詢錄音辨識文字整理成正式服務紀錄。

輸入是瀏覽器語音辨識的原始文字，可能有錯字、同音字、斷句錯誤，也沒有標示說話者。請：
1. transcript：依語意判斷每段話是「律師」或「當事人」（陪同者等為「其他」），修正明顯的辨識錯字、補上標點，保留原意與口語內容，不要增刪事實；把連續同一人的話合併成一段。
2. client_name：當事人自述或律師稱呼的姓名；只有姓氏時寫「王先生」「陳小姐」這類稱呼；完全沒有提到寫「未提及」。
3. gender：只依明確線索判斷（自稱、律師稱呼先生／小姐、提到懷孕產假等本人情形）；沒有把握就填「未能判斷」，不要依聲音或職業猜測。
4. chief_complaint：當事人主訴，以第三人稱客觀敘述事實經過（雇主、職務、年資、工資、發生日期、爭議金額等），最後列出當事人想問的問題。
5. lawyer_answer_summary：只整理律師實際說過的意見與建議，分點列出；律師沒說的不要補。
6. legal_application：列出本案適用的法規條文（律師提到的優先，也可補上明顯相關者）。勞動基準法條文請以下方提供的現行條文為準；其他法規（勞資爭議處理法、勞工保險條例、勞工退休金條例、就業保險法、性別平等工作法、職業安全衛生法、勞工職業災害保險及保護法、就業服務法、民法等）只在確定條號時引用，不確定時在 article 寫「（條次待查）」，不可杜撰條號。
7. follow_up：律師建議的後續步驟（如申請勞資爭議調解、向勞動檢查單位申訴、蒐集薪資單出勤紀錄等）。
用字使用臺灣正體中文與法律慣用語。`;

function friendlyError(e) {
  if (e instanceof Anthropic.AuthenticationError) return "API 金鑰無效，請到「設定」重新輸入。";
  if (e instanceof Anthropic.PermissionDeniedError) return "此 API 金鑰沒有使用權限。";
  if (e instanceof Anthropic.RateLimitError) return "請求太頻繁或額度不足，請稍後按「重新整理」。";
  if (e instanceof Anthropic.BadRequestError) return "請求格式錯誤：" + e.message;
  if (e instanceof Anthropic.APIConnectionError) return "無法連線到 Anthropic API，請確認網路後按「重新整理」。";
  if (e instanceof Anthropic.APIError) return `API 錯誤（${e.status}）：${e.message}`;
  return e?.message || String(e);
}

const busy = new Set();
async function summarize(id) {
  if (busy.has(id)) return;
  const c = await getCase(id);
  if (!c) return;
  const raw = (c.rawTranscript || "").trim();
  if (!raw) { c.status = "error"; c.error = "沒有逐字稿內容。請在案件中貼上或輸入諮詢內容後，按「重新整理」。"; await putCase(c); return renderList(); }
  if (!settings.apiKey) { c.status = "error"; c.error = "尚未設定 Claude API 金鑰（右上角「設定」）。設定後按「重新整理」。"; await putCase(c); return renderList(); }

  busy.add(id);
  c.status = "processing"; c.error = ""; await putCase(c); renderList();
  try {
    const client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: settings.effort || "high", format: { type: "json_schema", schema: SCHEMA } },
      system: [
        { type: "text", text: SYSTEM_INSTRUCTIONS + "\n\n" + lawContext(), cache_control: { type: "ephemeral" } },
      ],
      messages: [{
        role: "user",
        content: `服務日期：${rocDate(c.date)}　諮詢時間：${hm(c.startAt)}–${hm(c.endAt)}（約 ${durMin(c)} 分鐘）\n` +
          `服務律師：${settings.lawyer || "（未設定）"}\n\n<語音辨識原始文字>\n${raw}\n</語音辨識原始文字>`,
      }],
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("模型拒絕處理此內容" + (msg.stop_details?.explanation ? "：" + msg.stop_details.explanation : "") + "。可手動填寫紀錄。");
    if (msg.stop_reason === "max_tokens") throw new Error("逐字稿過長，輸出被截斷。請刪減重複內容後重新整理。");
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const r = JSON.parse(text);
    const cur = await getCase(id);
    cur.result = r;
    cur.status = "done"; cur.error = "";
    await putCase(cur);
  } catch (e) {
    const cur = await getCase(id);
    if (cur) { cur.status = "error"; cur.error = friendlyError(e); await putCase(cur); }
  } finally {
    busy.delete(id);
    renderList();
  }
}

/* ---------- 畫面 ---------- */
function renderTimer() {
  $("timer").textContent = live ? hms((Date.now() - live.startAt) / 1000) : "00:00:00";
  if (rec.on) $("recState").textContent = (rec.paused ? "錄音暫停 " : "錄音中 ") + mmss(recSeconds());
}

function renderLive() {
  $("btnArrive").disabled = !!live;
  $("btnRecord").disabled = !live || rec.on;
  $("btnRecord").classList.toggle("on", rec.on);
  $("btnRecord").textContent = rec.on ? "● 錄音中" : "● 錄音";
  $("btnPause").disabled = !rec.on;
  $("btnPause").textContent = rec.paused ? "繼續" : "暫停";
  $("btnEnd").disabled = !live;
  $("liveBody").hidden = !live;
  $("liveLabel").textContent = live ? `第 ${live.seq} 案 諮詢中（${hm(live.startAt)} 開始）` : "目前沒有進行中的案件";
  const rs = $("recState");
  rs.className = "rec-state" + (rec.on && !rec.paused ? " on" : "");
  if (!rec.on) rs.textContent = live ? "尚未錄音" : "";
  renderTimer();
}

const STATUS = { active: "諮詢中", recording: "錄音中", processing: "整理中…", done: "已完成", error: "需處理" };
const openSet = new Set();

async function renderList() {
  const list = await casesOn(day);
  $("listTitle").textContent = `${day === ymd() ? "本日" : rocDate(day)}案件（${list.length} 件）`;
  $("brandSub").textContent = [settings.venue, settings.lawyer && settings.lawyer + " 律師", rocDate(day)].filter(Boolean).join("　");
  const box = $("caseList");
  if (!list.length) { box.innerHTML = `<div class="empty">尚無案件。當事人進來時按「當事人進來」開始計時。</div>`; return; }
  box.innerHTML = list.map(caseHTML).join("");
}

function caseHTML(c) {
  const r = c.result || {};
  const name = r.client_name || (c.status === "done" ? "未提及" : "（待整理）");
  const isLive = live && live.id === c.id;
  const laws = (r.legal_application || []).map((l, i) => `
    <div class="law-row" data-i="${i}">
      <input data-law="law" value="${esc(l.law)}" placeholder="法規">
      <input data-law="article" value="${esc(l.article)}" placeholder="條次">
      <textarea data-law="explanation" rows="2" placeholder="適用說明">${esc(l.explanation)}</textarea>
      <button class="btn sm ghost" data-act="dellaw" data-i="${i}" title="刪除">✕</button>
    </div>`).join("");
  const ts = (r.transcript || []).map((t) => `<p><b>${esc(t.speaker)}：</b>${esc(t.text)}</p>`).join("");
  return `
  <div class="case ${openSet.has(c.id) ? "open" : ""}" data-id="${c.id}">
    <div class="case-top">
      <span class="case-no">第 ${c.seq} 案</span>
      <span class="case-name">${esc(name)}</span>
      <span class="meta">${esc(r.gender || "")} ${esc(r.case_category || "")}</span>
      <span class="meta">${hm(c.startAt)}${c.endAt ? "–" + hm(c.endAt) + `（${durMin(c)} 分）` : ""}</span>
      <span class="status ${c.status}">${STATUS[c.status] || c.status}</span>
      <span class="case-actions">
        ${isLive ? "" : `<button class="btn sm" data-act="toggle">${openSet.has(c.id) ? "收合" : "檢視／編輯"}</button>`}
        ${!isLive && c.status !== "processing" ? `<button class="btn sm" data-act="redo">重新整理</button>` : ""}
        ${c.status === "done" ? `<button class="btn sm" data-act="docx">下載 Word</button>` : ""}
        ${c.hasAudio ? `<button class="btn sm" data-act="audio">錄音檔</button>` : ""}
        ${isLive ? "" : `<button class="btn sm ghost" data-act="del">刪除</button>`}
      </span>
    </div>
    ${c.error ? `<div class="err">${esc(c.error)}</div>` : ""}
    <div class="case-body">
      <div class="grid">
        <label class="field">當事人姓名<input data-f="client_name" value="${esc(r.client_name || "")}"></label>
        <label class="field">性別<select data-f="gender">${["", "男", "女", "未能判斷"].map((g) => `<option ${g === (r.gender || "") ? "selected" : ""}>${g}</option>`).join("")}</select></label>
        <label class="field">案件類別<select data-f="case_category">${["", ...CATEGORIES].map((g) => `<option ${g === (r.case_category || "") ? "selected" : ""}>${g}</option>`).join("")}</select></label>
      </div>
      <div class="sec-title">主訴</div>
      <textarea data-f="chief_complaint" rows="4">${esc(r.chief_complaint || "")}</textarea>
      <div class="sec-title">律師回答摘要</div>
      <textarea data-f="lawyer_answer_summary" rows="5">${esc(r.lawyer_answer_summary || "")}</textarea>
      <div class="sec-title">法律適用</div>
      <div class="laws">${laws}</div>
      <button class="btn sm" data-act="addlaw">＋ 新增條文</button>
      <div class="sec-title">後續建議</div>
      <textarea data-f="follow_up" rows="2">${esc(r.follow_up || "")}</textarea>
      ${ts ? `<div class="sec-title">整理後逐字稿</div><div class="ts">${ts}</div>` : ""}
      <div class="sec-title">語音辨識原始文字（修改後按「重新整理」可重新產生紀錄）</div>
      <textarea data-raw rows="6">${esc(c.rawTranscript || "")}</textarea>
    </div>
  </div>`;
}

/* 編輯欄位即時存檔 */
$("caseList").addEventListener("change", async (e) => {
  const el = e.target;
  const card = el.closest(".case"); if (!card) return;
  const c = await getCase(card.dataset.id); if (!c) return;
  c.result = c.result || { legal_application: [], transcript: [] };
  if (el.dataset.f) c.result[el.dataset.f] = el.value;
  else if (el.dataset.law) {
    const i = +el.closest(".law-row").dataset.i;
    c.result.legal_application[i][el.dataset.law] = el.value;
  } else if ("raw" in el.dataset) c.rawTranscript = el.value;
  else return;
  await putCase(c);
  if (el.dataset.f === "client_name" || el.dataset.f === "gender" || el.dataset.f === "case_category") renderList();
});

$("caseList").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-act]"); if (!b) return;
  const id = b.closest(".case").dataset.id;
  const act = b.dataset.act;
  const c = await getCase(id);
  if (act === "toggle") { openSet.has(id) ? openSet.delete(id) : openSet.add(id); return renderList(); }
  if (act === "redo") {
    if (c.result && !confirm("重新整理會以目前的語音辨識原始文字重新產生紀錄，覆蓋已修改的內容。確定？")) return;
    return summarize(id);
  }
  if (act === "docx") return download(await caseDocx(c), caseFileName(c) + ".docx");
  if (act === "audio") { const a = await getAudio(id); if (a) download(a.blob, caseFileName(c) + audioExt(a.type)); return; }
  if (act === "del") {
    if (!confirm(`刪除第 ${c.seq} 案（含錄音）？此動作無法復原。`)) return;
    await delCase(id); await delAudio(id); return renderList();
  }
  if (act === "addlaw" || act === "dellaw") {
    c.result = c.result || { legal_application: [], transcript: [] };
    c.result.legal_application = c.result.legal_application || [];
    if (act === "addlaw") c.result.legal_application.push({ law: "", article: "", explanation: "" });
    else c.result.legal_application.splice(+b.dataset.i, 1);
    await putCase(c); openSet.add(id); return renderList();
  }
});

$("liveTranscript").addEventListener("input", () => { if (live) { live.rawTranscript = $("liveTranscript").value; putCase(live); } });

/* ---------- 文件產生 ---------- */
const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, AlignmentType, PageOrientation } = docx;
const FONT = { ascii: "Times New Roman", hAnsi: "Times New Roman", eastAsia: "標楷體", cs: "Times New Roman" };
const STYLES = { default: { document: { run: { font: FONT, size: 24 } } } };

const audioExt = (t = "") => (t.includes("mp4") || t.includes("aac") ? ".m4a" : ".webm");
const caseFileName = (c) => `${c.date}_第${pad(c.seq)}案_${safeFile(c.result?.client_name || "未具名")}`;

const para = (text, opts = {}) => new Paragraph({
  spacing: { after: 80 },
  ...opts,
  children: String(text ?? "").split("\n").flatMap((line, i) => [
    ...(i ? [new TextRun({ break: 1 })] : []), new TextRun({ text: line, bold: opts.bold, size: opts.size }),
  ]),
});
const heading = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 80 }, children: [new TextRun({ text: t, bold: true, size: 28, font: FONT })] });
const cell = (t, o = {}) => new TableCell({ width: o.w ? { size: o.w, type: WidthType.PERCENTAGE } : undefined, shading: o.head ? { fill: "E8E6DF" } : undefined, children: [para(t, { bold: o.head, size: o.size })] });
const table = (rows, widths, size) => new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  rows: rows.map((r, ri) => new TableRow({ tableHeader: ri === 0, children: r.map((t, ci) => cell(t, { w: widths?.[ci], head: ri === 0, size })) })),
});
const kvTable = (pairs) => new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  rows: pairs.map(([k, v]) => new TableRow({ children: [cell(k, { w: 22, head: true }), cell(v, { w: 78 })] })),
});

function caseDocx(c) {
  const r = c.result || {};
  const laws = r.legal_application || [];
  const children = [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, children: [new TextRun({ text: `${settings.venue || "勞工法律諮詢服務"}　諮詢紀錄`, bold: true, size: 34, font: FONT })] }),
    kvTable([
      ["服務日期", rocDate(c.date)],
      ["案件序號", `第 ${c.seq} 案`],
      ["諮詢時間", `${hm(c.startAt)}–${hm(c.endAt)}（約 ${durMin(c)} 分鐘）`],
      ["服務律師", settings.lawyer || ""],
      ["當事人姓名", r.client_name || ""],
      ["性別", r.gender || ""],
      ["案件類別", r.case_category || ""],
    ]),
    heading("一、主訴"), para(r.chief_complaint || ""),
    heading("二、律師回答摘要"), para(r.lawyer_answer_summary || ""),
    heading("三、法律適用"),
    laws.length ? table([["法規", "條次", "適用說明"], ...laws.map((l) => [l.law, l.article, l.explanation])], [22, 20, 58]) : para("無"),
    heading("四、後續建議"), para(r.follow_up || "無"),
  ];
  if (r.transcript?.length) {
    children.push(heading("附錄：逐字稿"));
    for (const t of r.transcript) children.push(new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: `${t.speaker}：`, bold: true }), new TextRun(t.text)] }));
  } else if (c.rawTranscript) {
    children.push(heading("附錄：語音辨識原始文字"), para(c.rawTranscript, { size: 20 }));
  }
  children.push(para(""), para("※ 本紀錄由語音辨識及 AI 輔助整理，內容以律師確認為準。", { size: 18 }));
  return Packer.toBlob(new Document({ creator: settings.lawyer || "", title: caseFileName(c), styles: STYLES, sections: [{ children }] }));
}

function stats(list) {
  const done = list.filter((c) => c.endAt);
  const g = { 男: 0, 女: 0, 未能判斷: 0 };
  const cat = {};
  let mins = 0;
  for (const c of done) {
    const r = c.result || {};
    g[r.gender || "未能判斷"] = (g[r.gender || "未能判斷"] || 0) + 1;
    const k = r.case_category || "未分類"; cat[k] = (cat[k] || 0) + 1;
    mins += durMin(c);
  }
  return { n: done.length, g, cat, mins };
}
const lawsText = (r) => (r?.legal_application || []).map((l) => `${l.law}${l.article}`).join("、");
const SUM_HEAD = ["序號", "時間", "時長(分)", "當事人", "性別", "類別", "主訴", "律師回答摘要", "法律適用"];
const sumRow = (c) => {
  const r = c.result || {};
  return [String(c.seq), `${hm(c.startAt)}–${hm(c.endAt)}`, String(durMin(c)), r.client_name || "", r.gender || "", r.case_category || "",
    r.chief_complaint || "", r.lawyer_answer_summary || "", lawsText(r)];
};

function summaryDocx(list) {
  const s = stats(list);
  const children = [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: `${settings.venue || "勞工法律諮詢服務"}　今日服務總表`, bold: true, size: 34, font: FONT })] }),
    para(`服務日期：${rocDate(day)}　　服務律師：${settings.lawyer || ""}`),
    para(`服務件數：${s.n} 件（男 ${s.g.男} 件、女 ${s.g.女} 件、未能判斷 ${s.g.未能判斷} 件）　諮詢總時數：${Math.floor(s.mins / 60)} 小時 ${s.mins % 60} 分`),
    para("案件類別：" + (Object.entries(s.cat).map(([k, v]) => `${k} ${v} 件`).join("、") || "無")),
    table([SUM_HEAD, ...list.filter((c) => c.endAt).map(sumRow)], [4, 8, 5, 8, 4, 7, 24, 24, 16], 18),
    para(""), para("律師簽名：＿＿＿＿＿＿＿＿＿＿　　承辦人：＿＿＿＿＿＿＿＿＿＿"),
  ];
  return Packer.toBlob(new Document({
    title: `${day} 今日服務總表`, styles: STYLES,
    sections: [{ properties: { page: { size: { orientation: PageOrientation.LANDSCAPE }, margin: { top: 720, bottom: 720, left: 720, right: 720 } } }, children }],
  }));
}

function summaryCSV(list) {
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["日期", ...SUM_HEAD, "後續建議"], ...list.filter((c) => c.endAt).map((c) => [c.date, ...sumRow(c), c.result?.follow_up || ""])];
  return new Blob(["﻿" + rows.map((r) => r.map(q).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

async function renderSummary() {
  const list = (await casesOn(day)).filter((c) => c.endAt);
  const s = stats(list);
  $("summaryView").innerHTML = `
    <div class="sum-stats">
      <span>${esc(settings.venue || "")}</span><span>服務日期：${rocDate(day)}</span><span>律師：${esc(settings.lawyer || "")}</span>
      <span>件數：${s.n}（男 ${s.g.男}／女 ${s.g.女}／未能判斷 ${s.g.未能判斷}）</span>
      <span>總時數：${Math.floor(s.mins / 60)} 時 ${s.mins % 60} 分</span>
      <span>類別：${esc(Object.entries(s.cat).map(([k, v]) => `${k} ${v}`).join("、") || "無")}</span>
    </div>
    <div class="table-wrap"><table class="sum-table"><thead><tr>${SUM_HEAD.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
    <tbody>${list.map((c) => `<tr>${sumRow(c).map((v) => `<td>${esc(v).replace(/\n/g, "<br>")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  $("summaryPanel").hidden = false;
  $("summaryPanel").scrollIntoView({ behavior: "smooth" });
}

async function closeService() {
  if (live) return alert("還有進行中的案件，請先按「結束」。");
  const list = await casesOn(day);
  if (!list.length) return alert("這一天沒有案件。");
  const pending = list.filter((c) => c.status === "processing");
  if (pending.length) return alert(`還有 ${pending.length} 件正在整理中，請稍候再按「服務結束」。`);
  const bad = list.filter((c) => c.status !== "done");
  if (bad.length && !confirm(`有 ${bad.length} 件尚未完成整理（第 ${bad.map((c) => c.seq).join("、")} 案），仍要匯出嗎？未完成的案件會以現有內容輸出。`)) return;

  const btn = $("btnClose"); btn.disabled = true; btn.firstChild.textContent = "匯出中…";
  try {
    const zip = new JSZip();
    const folder = zip.folder(`${day}_法律服務`);
    for (const c of list.filter((x) => x.endAt)) {
      folder.file(`案件紀錄/${caseFileName(c)}.docx`, await caseDocx(c));
      if (settings.includeAudio && c.hasAudio) {
        const a = await getAudio(c.id);
        if (a) folder.file(`錄音/${caseFileName(c)}${audioExt(a.type)}`, a.blob);
      }
    }
    folder.file(`${day}_今日服務總表.docx`, await summaryDocx(list));
    folder.file(`${day}_今日服務總表.csv`, summaryCSV(list));
    download(await zip.generateAsync({ type: "blob" }), `${day}_法律服務.zip`);
    await renderSummary();
  } catch (e) {
    alert("匯出失敗：" + e.message);
  } finally {
    btn.disabled = false; btn.firstChild.textContent = "服務結束";
  }
}

/* ---------- 設定視窗 ---------- */
function openSettings() {
  $("setVenue").value = settings.venue; $("setLawyer").value = settings.lawyer; $("setKey").value = settings.apiKey;
  $("setEffort").value = settings.effort; $("setLang").value = settings.lang; $("setAudio").checked = settings.includeAudio;
  $("dlgSettings").showModal();
}
$("btnSaveSettings").addEventListener("click", () => {
  Object.assign(settings, {
    venue: $("setVenue").value.trim(), lawyer: $("setLawyer").value.trim(), apiKey: $("setKey").value.trim(),
    effort: $("setEffort").value, lang: $("setLang").value, includeAudio: $("setAudio").checked,
  });
  saveSettings(); renderList();
});
$("btnWipe").addEventListener("click", async () => {
  if (live) return alert("請先結束進行中的案件。");
  const list = await casesOn(day);
  if (!list.length) return alert("這一天沒有資料。");
  if (!confirm(`刪除 ${rocDate(day)} 全部 ${list.length} 件案件與錄音？請確認已匯出。此動作無法復原。`)) return;
  for (const c of list) { await delCase(c.id); await delAudio(c.id); }
  $("dlgSettings").close(); $("summaryPanel").hidden = true; renderList();
});

/* ---------- 綁定 ---------- */
$("btnSettings").addEventListener("click", openSettings);
$("btnArrive").addEventListener("click", arrive);
$("btnRecord").addEventListener("click", startRecording);
$("btnPause").addEventListener("click", pauseRecording);
$("btnEnd").addEventListener("click", endCase);
$("btnClose").addEventListener("click", closeService);
$("btnPreview").addEventListener("click", renderSummary);
$("btnPrint").addEventListener("click", () => window.print());
$("btnHideSummary").addEventListener("click", () => { $("summaryPanel").hidden = true; });
$("dayPick").addEventListener("change", (e) => { day = e.target.value || ymd(); $("summaryPanel").hidden = true; renderList(); });
window.addEventListener("beforeunload", (e) => { if (live) { e.preventDefault(); e.returnValue = ""; } });

/* ---------- 啟動 ---------- */
(async () => {
  $("dayPick").value = day;
  // 頁面重新載入時，把中斷的案件恢復處理
  const list = await casesOn(day);
  for (const c of list) {
    if (c.status === "processing") summarize(c.id);
    else if ((c.status === "active" || c.status === "recording") && !c.endAt) {
      live = c; live.status = "active"; await putCase(live);
      $("liveTranscript").value = c.rawTranscript || "";
      tick = setInterval(renderTimer, 500);
      notice("已恢復中斷的案件（錄音已中止，可再按「錄音」繼續）。");
    }
  }
  if (!settings.apiKey) notice((($("notice").textContent || "") + " 請先在右上角「設定」輸入 Claude API 金鑰、服務單位與律師姓名。").trim());
  renderLive(); renderList();
})();
