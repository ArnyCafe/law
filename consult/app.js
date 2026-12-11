/* 勞工法律諮詢紀錄
 * 流程：當事人進來（計時；首次先選本日服務律師）
 *     → 個資告知與錄音同意：律師說明並勾選 → 播放告知（同時開始錄音）→ 當事人口頭回答
 *         同意：繼續錄音與語音辨識；不同意：停止錄音，改律師手動記錄（不送 AI）
 *     → 結束 → Claude 整理逐字稿並摘要（姓名、性別、主訴、律師回答摘要、法律適用）
 *     → 服務結束：每案一份 Word 文件＋今日服務總表（Word、CSV），打包成 zip 下載。
 * 資料只存在本機瀏覽器（IndexedDB／localStorage）；整理時逐字稿會送到 Anthropic API。
 */
import { Anthropic, docx, JSZip } from "./vendor/vendor.js";

const $ = (id) => document.getElementById(id);

/* ---------- 模型 ---------- */
const MODELS = {
  "claude-opus-5-5": {
    label: "Claude Opus 5.5（預設）— 最仔細｜速度中等｜費用最高",
    help: "法律分析最完整。費用：每百萬 token 輸入 US$4、輸出 US$20。",
    fallback: true,
  },
  "claude-sonnet-5-5": {
    label: "Claude Sonnet 5.5 — 較快｜費用約 Opus 的一半",
    help: "一般案件品質足夠。費用：每百萬 token 輸入 US$2、輸出 US$10。",
    fallback: true,
  },
  "claude-haiku-5-5": {
    label: "Claude Haiku 5.5 — 最快｜費用約 Opus 的 1/40",
    help: "最便宜（每百萬 token 輸入 US$0.10、輸出 US$0.50），法律適用分析較簡略，請律師多加確認。",
    fallback: false, // Haiku 沒有伺服器端 refusal fallback
  },
};
const DEFAULT_MODEL = "claude-opus-5-5";

/* ---------- 設定 ---------- */
const DEFAULT_NOTICE = `您好，為了正確記錄今天的諮詢內容，本次諮詢將會錄音。
新北市政府勞工局蒐集您的姓名、性別及諮詢內容，目的是提供勞工法律諮詢服務及統計。資料由本局保存，只用於這次服務，不會提供給您的雇主。
錄音會轉成文字，並使用人工智慧服務協助整理紀錄，處理的主機可能在國外。
您可以依法請求查詢、閱覽、更正或刪除您的資料。如果您不同意錄音，仍然可以接受諮詢，律師會改用手寫記錄。
請問您是否同意錄音？同意的話，請說「同意」。`;

const SKEY = "consult-settings";
const settings = Object.assign(
  {
    apiKey: "", venue: "新北市政府勞工局 勞工法律諮詢", model: DEFAULT_MODEL, effort: "high", lang: "zh-TW", includeAudio: false,
    lawyers: [], noticeText: DEFAULT_NOTICE, noticeMode: "tts", adminHash: "", adminSalt: "",
  },
  JSON.parse(localStorage.getItem(SKEY) || "{}")
);
if (settings.lawyer) { // 舊版單一律師欄位 → 律師名單
  if (!settings.lawyers.includes(settings.lawyer)) settings.lawyers.push(settings.lawyer);
  delete settings.lawyer;
}
if (!MODELS[settings.model]) settings.model = DEFAULT_MODEL;
const saveSettings = () => localStorage.setItem(SKEY, JSON.stringify(settings));
saveSettings();

/* 本日服務律師（依日期記錄） */
const DLKEY = "consult-day-lawyer";
const dayLawyers = JSON.parse(localStorage.getItem(DLKEY) || "{}");
const getDayLawyer = (d) => dayLawyers[d] || "";
const setDayLawyer = (d, name) => { dayLawyers[d] = name; localStorage.setItem(DLKEY, JSON.stringify(dayLawyers)); };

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
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && "result" in out ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}
const putCase = (c) => tx("cases", "readwrite", (s) => s.put(c));
const getCase = (id) => tx("cases", "readonly", (s) => s.get(id));
const delCase = (id) => tx("cases", "readwrite", (s) => s.delete(id));
const casesOn = (date) => tx("cases", "readonly", (s) => s.index("date").getAll(date))
  .then((l) => l.sort((a, b) => a.seq - b.seq));
const putRaw = (rec) => tx("audio", "readwrite", (s) => s.put(rec));
const getRaw = (id) => tx("audio", "readonly", (s) => s.get(id));
const delAudio = (id) => tx("audio", "readwrite", (s) => s.delete(id));
/* 每案錄音可能有多段（例如頁面重新載入後繼續錄音） */
async function getAudioSegs(id) {
  const a = await getRaw(id);
  if (!a) return [];
  return a.segs || [{ blob: a.blob, type: a.type }];
}
async function addAudioSeg(id, blob, type) {
  const segs = await getAudioSegs(id);
  segs.push({ blob, type });
  await putRaw({ id, segs });
}
const NOTICE_AUDIO_ID = "__notice__";

/* ---------- 工具 ---------- */
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (t) => (t ? `${pad(new Date(t).getHours())}:${pad(new Date(t).getMinutes())}` : "");
const clock = (t) => (t ? `${hm(t)}:${pad(new Date(t).getSeconds())}` : "");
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

/* ---------- 錄音同意紀錄 ---------- */
// c.consent = { explained, explainedAt, noticeMode, decided, agreed, at, method }
const NOTICE_MODE_LABEL = { tts: "iPad 朗讀告知文字", file: "播放預錄告知音檔", oral: "律師口頭說明" };
function consentLine(c) {
  const k = c.consent || {};
  if (!k.decided) return "否（未完成告知或未取得同意）";
  return `${k.agreed ? "是" : "否"}，${clock(k.at)}，方式：${k.method}`;
}
const consentShort = (c) => {
  const k = c.consent || {};
  if (!k.decided) return "否（未取得）";
  return `${k.agreed ? "是" : "否"} ${clock(k.at)} ${k.method}`;
};

/* ---------- 錄音與語音辨識 ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const AC = window.AudioContext || window.webkitAudioContext;
const rec = { ctx: null, stream: null, dest: null, mr: null, chunks: [], mime: "", sr: null, on: false, paused: false, t0: 0, pausedMs: 0, pauseAt: 0 };

function pickMime() {
  if (!window.MediaRecorder) return "";
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/aac"]) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return "";
}
const recSeconds = () => (Date.now() - rec.t0 - rec.pausedMs - (rec.paused ? Date.now() - rec.pauseAt : 0)) / 1000;

/* 在使用者點按時呼叫（iPad 需要在點按當下建立音訊環境） */
function unlockAudio() {
  if (AC && !rec.ctx) rec.ctx = new AC();
  rec.ctx?.resume?.();
  if (window.speechSynthesis) { try { speechSynthesis.speak(new SpeechSynthesisUtterance("")); } catch {} }
}

/* 開始錄音：麥克風（與預錄告知音檔）混入同一個錄音檔 */
async function startCapture() {
  rec.stream = await navigator.mediaDevices.getUserMedia({
    // 關閉回音消除，讓 iPad 朗讀的告知聲音也錄進錄音檔，作為告知證明
    audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true },
  });
  let recordStream = rec.stream;
  rec.dest = null;
  if (rec.ctx && rec.ctx.createMediaStreamDestination) {
    try {
      rec.dest = rec.ctx.createMediaStreamDestination();
      rec.ctx.createMediaStreamSource(rec.stream).connect(rec.dest);
      recordStream = rec.dest.stream;
    } catch { rec.dest = null; recordStream = rec.stream; }
  }
  rec.mime = pickMime();
  rec.chunks = [];
  if (window.MediaRecorder) {
    rec.mr = new MediaRecorder(recordStream, rec.mime ? { mimeType: rec.mime } : undefined);
    rec.mr.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
    rec.mr.start(1000);
  }
  rec.on = true; rec.paused = false; rec.t0 = Date.now(); rec.pausedMs = 0;
}

function startSR() {
  if (!SR) {
    notice("此瀏覽器不支援即時語音辨識（建議使用 iPad Safari、Chrome 或 Edge）。錄音仍會進行；錄音同意請按「同意／不同意」確認，諮詢內容請手動記錄。");
    return;
  }
  if (rec.sr) return;
  const sr = new SR();
  sr.lang = settings.lang; sr.continuous = true; sr.interimResults = true;
  sr.onresult = (ev) => {
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) onFinalSpeech(r[0].transcript.trim());
      else interim += r[0].transcript;
    }
    $("interim").textContent = interim;
    if (live?.phase === "answer") $("consentInterim").textContent = interim ? "辨識中：" + interim : $("consentInterim").textContent;
  };
  sr.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") {
      notice("語音辨識未獲允許（" + e.error + "）。錄音仍持續；錄音同意請按按鈕確認，諮詢內容請手動記錄。");
      rec.sr = null;
    }
  };
  // 瀏覽器在靜默一段時間後會自動停止辨識，錄音中就重新啟動
  sr.onend = () => { if (rec.on && !rec.paused && rec.sr === sr) try { sr.start(); } catch {} };
  rec.sr = sr;
  try { sr.start(); } catch {}
}
function stopSR() { const sr = rec.sr; rec.sr = null; try { sr?.stop(); } catch {} $("interim").textContent = ""; }

function appendLine(text) {
  if (!text || !live) return;
  const ta = $("liveTranscript");
  const stamp = rec.on ? `[${mmss(recSeconds())}]` : `[${hm(Date.now())}]`;
  const line = `${stamp} ${text}`;
  ta.value = ta.value ? ta.value.replace(/\s*$/, "") + "\n" + line : line;
  ta.scrollTop = ta.scrollHeight;
  live.rawTranscript = ta.value;
  putCase(live);
}

function onFinalSpeech(text) {
  if (!text || !live) return;
  appendLine(text);
  if (live.phase === "answer") detectConsent(text);
}

/* 從當事人的口頭回答判斷是否同意 */
function detectConsent(text) {
  const s = text.replace(/[\s，。,.!！?？]/g, "");
  if (/不同意|不要錄|不願意|不可以|不想錄|拒絕/.test(s)) return decideConsent(false, "口頭（語音辨識）");
  if (/同意/.test(s)) return decideConsent(true, "口頭（語音辨識）");
  $("consentInterim").textContent = `聽到「${text}」，無法判斷是否同意。請再詢問一次，或由律師按「同意／不同意」確認。`;
}

function pauseRecording() {
  if (!rec.on) return;
  if (!rec.paused) {
    rec.paused = true; rec.pauseAt = Date.now();
    rec.mr?.state === "recording" && rec.mr.pause();
    stopSR();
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
  stopSR();
  if (rec.mr && rec.mr.state !== "inactive") {
    await new Promise((res) => { rec.mr.onstop = res; rec.mr.stop(); });
  }
  rec.stream?.getTracks().forEach((t) => t.stop());
  if (rec.chunks.length && live) {
    const type = rec.mime || rec.chunks[0].type || "audio/webm";
    await addAudioSeg(live.id, new Blob(rec.chunks, { type }), type);
    live.hasAudio = true;
  }
  rec.mr = null; rec.stream = null; rec.chunks = []; rec.dest = null;
}

/* ---------- 告知播放 ---------- */
let stopPlayback = () => {};

function pickVoice() {
  const vs = window.speechSynthesis?.getVoices() || [];
  const norm = (v) => v.lang.replace("_", "-");
  return vs.find((v) => norm(v) === "zh-TW") || vs.find((v) => /zh-(Hant|TW|HK)/.test(norm(v))) || vs.find((v) => norm(v).startsWith("zh"));
}

/* 瀏覽器朗讀：分句朗讀（避免長文被瀏覽器中斷），全部唸完才結束 */
function speak(text) {
  return new Promise((resolve) => {
    const parts = text.split(/(?<=[。？！?!\n])/).map((s) => s.trim()).filter(Boolean);
    let i = 0, done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(guard); resolve(); } };
    const guard = setTimeout(finish, text.length * 400 + 10000); // 保險：朗讀事件沒有回來時
    stopPlayback = () => { try { speechSynthesis.cancel(); } catch {} finish(); };
    const voice = pickVoice();
    const next = () => {
      if (done) return;
      if (i >= parts.length) return finish();
      const u = new SpeechSynthesisUtterance(parts[i++]);
      u.lang = "zh-TW"; u.rate = 0.95;
      if (voice) u.voice = voice;
      u.onend = next; u.onerror = next;
      speechSynthesis.speak(u);
    };
    next();
  });
}

/* 預錄音檔：同時送到喇叭與錄音檔 */
async function playNoticeFile(blob, toRecorder) {
  const ctx = rec.ctx || (rec.ctx = new AC());
  await ctx.resume();
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  return new Promise((resolve) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    if (toRecorder && rec.dest) src.connect(rec.dest);
    src.onended = () => resolve();
    stopPlayback = () => { try { src.stop(); } catch {} resolve(); };
    src.start();
  });
}

async function noticePlayer() {
  if (settings.noticeMode === "file" && AC) {
    const a = await getRaw(NOTICE_AUDIO_ID);
    if (a?.blob) return { mode: "file", play: (rec) => playNoticeFile(a.blob, rec) };
  }
  if (window.speechSynthesis) return { mode: "tts", play: () => speak(settings.noticeText) };
  return { mode: "oral", play: () => Promise.resolve() };
}

/* ---------- 案件流程 ---------- */
async function arrive() {
  if (live) return;
  unlockAudio();
  if (day !== ymd()) { day = ymd(); $("dayPick").value = day; }
  if (!getDayLawyer(day)) {
    const name = await chooseLawyer();
    if (!name) return;
    setDayLawyer(day, name);
  }
  const list = await casesOn(day);
  const seq = (list.at(-1)?.seq || 0) + 1;
  live = {
    id: `${day}-${Date.now()}`, date: day, seq, startAt: Date.now(), lawyer: getDayLawyer(day),
    phase: "consent", status: "active", rawTranscript: "", result: null, consent: { explained: false },
  };
  await putCase(live);
  $("liveTranscript").value = "";
  $("chkExplained").checked = false;
  $("consentInterim").textContent = "";
  notice("");
  clearInterval(tick); tick = setInterval(renderTimer, 500);
  renderLive(); renderList();
}

async function playNotice() {
  if (!live || live.phase !== "consent" || !live.consent?.explained) return;
  unlockAudio(); // 必須在點按當下
  const player = await noticePlayer();
  try {
    await startCapture();
  } catch (e) {
    notice("無法使用麥克風：" + e.message + "。請允許瀏覽器使用麥克風；或按「不同意」改由律師手動記錄。");
    return;
  }
  live.phase = "playing";
  live.status = "recording";
  live.recStartAt = live.recStartAt || Date.now();
  live.consent.noticeMode = player.mode;
  live.consent.noticeAt = Date.now();
  appendLine("〔個資告知及錄音同意（" + NOTICE_MODE_LABEL[player.mode] + "）〕" + settings.noticeText.replace(/\s*\n\s*/g, " "));
  await putCase(live);
  renderLive(); renderList();
  if (player.mode === "oral") notice("此裝置無法朗讀，請律師口頭唸出告知內容，再請當事人回答。");
  await player.play(true);
  stopPlayback = () => {};
  if (!live || live.phase !== "playing") return; // 播放中律師已手動確認
  live.phase = "answer";
  await putCase(live);
  startSR();
  renderLive();
}

async function decideConsent(agreed, method) {
  if (!live || live.consent?.decided) return;
  stopPlayback();
  const at = Date.now();
  if (!live.consent.noticeAt) {
    // 未播放告知就作出決定：記錄為律師口頭說明，並把告知內容留在紀錄中
    live.consent.noticeMode = "oral";
    live.consent.noticeAt = live.consent.explainedAt || Date.now();
    appendLine("〔個資告知及錄音同意（" + NOTICE_MODE_LABEL.oral + "）〕" + settings.noticeText.replace(/\s*\n\s*/g, " "));
  }
  Object.assign(live.consent, { decided: true, agreed, at, method });
  appendLine(`〔當事人${agreed ? "同意" : "不同意"}錄音｜${clock(at)}｜${method}〕`);
  $("consentInterim").textContent = "";
  if (agreed) {
    live.phase = "recording";
    live.status = "recording";
    startSR();
  } else {
    live.phase = "manual";
    live.status = "active";
    await stopRecording(); // 告知與回答的錄音保留作為證明，之後不再錄音
    notice("當事人不同意錄音：已停止錄音，本案請律師在下方手動記錄，不會送 AI 整理。");
  }
  await putCase(live);
  renderLive(); renderList();
}

async function resumeRecording() {
  if (!live || live.phase !== "recording" || rec.on) return;
  unlockAudio();
  try { await startCapture(); } catch (e) { notice("無法使用麥克風：" + e.message); return; }
  live.status = "recording";
  appendLine("〔繼續錄音〕");
  startSR();
  await putCase(live);
  renderLive(); renderList();
}

const emptyResult = () => ({ client_name: "", gender: "", case_category: "", chief_complaint: "", lawyer_answer_summary: "", legal_application: [], follow_up: "", transcript: [] });

async function endCase() {
  if (!live) return;
  stopPlayback();
  clearInterval(tick);
  await stopRecording();
  const c = live;
  c.endAt = Date.now();
  c.rawTranscript = $("liveTranscript").value;
  live = null;
  if (c.consent?.agreed) {
    c.status = "processing";
    await putCase(c);
    renderLive(); await renderList();
    summarize(c.id);
  } else {
    // 未取得錄音同意：不送 AI，由律師手動填寫紀錄
    c.status = "manual";
    c.result = emptyResult();
    await putCase(c);
    openSet.add(c.id);
    renderLive(); await renderList();
  }
  notice("");
}

/* ---------- 律師選擇 ---------- */
function chooseLawyer(current = "") {
  return new Promise((resolve) => {
    const dlg = $("dlgLawyer");
    const sel = $("pickLawyer");
    sel.innerHTML = `<option value="">— 請選擇 —</option>` +
      settings.lawyers.map((n) => `<option ${n === current ? "selected" : ""}>${esc(n)}</option>`).join("");
    $("newLawyer").value = "";
    $("addToRoster").checked = true;
    dlg.returnValue = "";
    dlg.onclose = () => {
      if (dlg.returnValue !== "ok") return resolve(null);
      const typed = $("newLawyer").value.trim();
      const name = typed || sel.value;
      if (typed && $("addToRoster").checked && !settings.lawyers.includes(typed)) { settings.lawyers.push(typed); saveSettings(); }
      resolve(name || null);
    };
    dlg.showModal();
  });
}
$("btnLawyerOk").addEventListener("click", (e) => {
  if (!$("newLawyer").value.trim() && !$("pickLawyer").value) { e.preventDefault(); alert("請選擇或輸入本日服務律師。"); }
});

async function changeLawyer() {
  const name = await chooseLawyer(getDayLawyer(day));
  if (!name) return;
  setDayLawyer(day, name);
  if (live) { live.lawyer = name; await putCase(live); }
  renderLive(); renderList();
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
          speaker: { type: "string", enum: ["告知", "律師", "當事人", "其他"] },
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

輸入是瀏覽器語音辨識的原始文字，可能有錯字、同音字、斷句錯誤，也沒有標示說話者。開頭是個資告知與錄音同意的告知內容（以〔個資告知…〕標示）及當事人的回答，以〔 〕括住的是系統紀錄。請：
1. transcript：第一段 speaker 為「告知」，text 照錄告知內容；接著是當事人對錄音同意的回答。其餘依語意判斷每段話是「律師」或「當事人」（陪同者等為「其他」），修正明顯的辨識錯字、補上標點，保留原意與口語內容，不要增刪事實；把連續同一人的話合併成一段。系統紀錄不必放入。
2. client_name：當事人自述或律師稱呼的姓名；只有姓氏時寫「王先生」「陳小姐」這類稱呼；完全沒有提到寫「未提及」。
3. gender：只依明確線索判斷（自稱、律師稱呼先生／小姐、提到懷孕產假等本人情形）；沒有把握就填「未能判斷」，不要依聲音或職業猜測。
4. chief_complaint：當事人主訴，以第三人稱客觀敘述事實經過（雇主、職務、年資、工資、發生日期、爭議金額等），最後列出當事人想問的問題。告知與同意過程不必寫入。
5. lawyer_answer_summary：只整理律師實際說過的意見與建議，分點列出；律師沒說的不要補。
6. legal_application：列出本案適用的法規條文（律師提到的優先，也可補上明顯相關者）。勞動基準法條文請以下方提供的現行條文為準；其他法規（勞資爭議處理法、勞工保險條例、勞工退休金條例、就業保險法、性別平等工作法、職業安全衛生法、勞工職業災害保險及保護法、就業服務法、民法等）只在確定條號時引用，不確定時在 article 寫「（條次待查）」，不可杜撰條號。
7. follow_up：律師建議的後續步驟（如申請勞資爭議調解、向勞動檢查單位申訴、蒐集薪資單出勤紀錄等）。
用字使用臺灣正體中文與法律慣用語。`;

function friendlyError(e) {
  if (e instanceof Anthropic.AuthenticationError) return "API 金鑰無效，請勞工局管理人員到「設定」重新輸入。";
  if (e instanceof Anthropic.PermissionDeniedError) return "此 API 金鑰沒有使用權限。";
  if (e instanceof Anthropic.NotFoundError) return "找不到所選的模型，請到「設定」改選其他模型。";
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
  // 沒有取得錄音同意的案件絕不送出
  if (!c.consent?.agreed) { c.status = "manual"; c.result = c.result || emptyResult(); await putCase(c); return renderList(); }
  const raw = (c.rawTranscript || "").trim();
  if (!raw) { c.status = "error"; c.error = "沒有逐字稿內容。請在案件中貼上或輸入諮詢內容後，按「重新整理」。"; await putCase(c); return renderList(); }
  if (!settings.apiKey) { c.status = "error"; c.error = "尚未設定 Claude API 金鑰（請勞工局管理人員到「設定」輸入）。設定後按「重新整理」。"; await putCase(c); return renderList(); }

  busy.add(id);
  c.status = "processing"; c.error = ""; await putCase(c); renderList();
  try {
    const model = MODELS[settings.model] ? settings.model : DEFAULT_MODEL;
    const client = new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });
    const params = {
      model,
      max_tokens: 64000,
      output_config: { effort: settings.effort || "high", format: { type: "json_schema", schema: SCHEMA } },
      system: [
        { type: "text", text: SYSTEM_INSTRUCTIONS + "\n\n" + lawContext(), cache_control: { type: "ephemeral" } },
      ],
      messages: [{
        role: "user",
        content: `服務日期：${rocDate(c.date)}　諮詢時間：${hm(c.startAt)}–${hm(c.endAt)}（約 ${durMin(c)} 分鐘）\n` +
          `服務律師：${c.lawyer || "（未設定）"}\n\n<語音辨識原始文字>\n${raw}\n</語音辨識原始文字>`,
      }],
    };
    if (MODELS[model].fallback) { params.betas = ["server-side-fallback-2026-07-01"]; params.fallbacks = "default"; }
    const msg = await client.beta.messages.stream(params).finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("模型拒絕處理此內容" + (msg.stop_details?.explanation ? "：" + msg.stop_details.explanation : "") + "。可手動填寫紀錄。");
    if (msg.stop_reason === "max_tokens") throw new Error("逐字稿過長，輸出被截斷。請刪減重複內容後重新整理。");
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const r = JSON.parse(text);
    const cur = await getCase(id);
    cur.result = r;
    cur.model = msg.model || model;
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

const STEP_TEXT = {
  consent: "步驟一：請向當事人說明下列個資告知與錄音同意事項，勾選「已向當事人說明」後按「播放告知」。",
  playing: "播放告知中…（錄音已開始，告知內容會錄在錄音檔開頭作為證明）",
  answer: "步驟二：請當事人口頭回答。辨識到「同意」會自動繼續錄音；辨識不清楚時請律師按「同意」或「不同意」確認。",
};

function renderLive() {
  const ph = live?.phase;
  $("btnArrive").disabled = !!live;
  $("btnRecord").hidden = !(ph === "recording" && !rec.on);
  $("btnRecord").disabled = !(ph === "recording" && !rec.on);
  $("btnPause").disabled = !(rec.on && ph === "recording");
  $("btnPause").textContent = rec.paused ? "繼續" : "暫停";
  $("btnEnd").disabled = !live;
  $("btnEnd").querySelector("small").textContent = ph === "recording" ? "停止錄音並整理" : "結束並存檔";

  const inConsent = ph === "consent" || ph === "playing" || ph === "answer";
  $("consentBox").hidden = !inConsent;
  if (inConsent) {
    $("consentStep").textContent = STEP_TEXT[ph];
    $("consentText").textContent = settings.noticeText;
    const explained = !!live.consent?.explained;
    $("chkExplained").checked = explained;
    $("chkExplained").disabled = ph !== "consent";
    $("btnPlayNotice").disabled = !(ph === "consent" && explained);
    $("btnAgree").disabled = !(ph === "playing" || ph === "answer");
    $("btnRefuse").disabled = !explained;
    $("playHint").textContent = settings.noticeMode === "file" ? "播放預錄音檔，播完請當事人回答" : "iPad 朗讀，播完請當事人回答";
  }
  $("liveBody").hidden = !(ph === "recording" || ph === "manual");
  $("liveHint").textContent = ph === "manual"
    ? "律師手動紀錄（當事人不同意錄音：本案不錄音、不送 AI 整理）"
    : "即時語音辨識（可直接修改；辨識不到的部分也可手動補打）";
  $("liveLabel").textContent = live ? `第 ${live.seq} 案 諮詢中（${hm(live.startAt)} 開始）` : "目前沒有進行中的案件";
  $("dayLawyerName").textContent = (live?.lawyer || getDayLawyer(day)) || "（尚未選擇）";
  const rs = $("recState");
  rs.className = "rec-state" + (rec.on && !rec.paused ? " on" : "");
  if (!rec.on) rs.textContent = !live ? "" : ph === "manual" ? "不錄音（手動紀錄）" : ph === "recording" ? "錄音已中斷，可按「繼續錄音」" : "尚未錄音";
  renderTimer();
}

const STATUS = { active: "諮詢中", recording: "錄音中", processing: "整理中…", done: "已完成", error: "需處理", manual: "手動紀錄" };
const openSet = new Set();

async function renderList() {
  const list = await casesOn(day);
  $("listTitle").textContent = `${day === ymd() ? "本日" : rocDate(day)}案件（${list.length} 件）`;
  const lawyers = [...new Set(list.map((c) => c.lawyer).filter(Boolean))];
  if (!lawyers.length && getDayLawyer(day)) lawyers.push(getDayLawyer(day));
  $("brandSub").textContent = [settings.venue, lawyers.length && lawyers.join("、") + " 律師", rocDate(day)].filter(Boolean).join("　");
  const box = $("caseList");
  if (!list.length) { box.innerHTML = `<div class="empty">尚無案件。當事人進來時按「當事人進來」開始計時。</div>`; return; }
  box.innerHTML = list.map(caseHTML).join("");
}

function caseHTML(c) {
  const r = c.result || {};
  const name = r.client_name || (c.status === "done" ? "未提及" : c.status === "manual" ? "（待律師填寫）" : "（待整理）");
  const isLive = live && live.id === c.id;
  const k = c.consent || {};
  const consentTag = k.decided ? `<span class="consent-tag ${k.agreed ? "yes" : "no"}">錄音同意：${k.agreed ? "是" : "否"}</span>` : (c.endAt ? `<span class="consent-tag no">錄音同意：未取得</span>` : "");
  const lawyerOpts = [...new Set(["", ...settings.lawyers, c.lawyer || ""])];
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
      <span class="meta">${esc(c.lawyer || "")} 律師</span>
      ${consentTag}
      <span class="status ${c.status}">${STATUS[c.status] || c.status}</span>
      <span class="case-actions">
        ${isLive ? "" : `<button class="btn sm" data-act="toggle">${openSet.has(c.id) ? "收合" : "檢視／編輯"}</button>`}
        ${!isLive && k.agreed && c.status !== "processing" ? `<button class="btn sm" data-act="redo">重新整理</button>` : ""}
        ${c.status === "done" || c.status === "manual" ? `<button class="btn sm" data-act="docx">下載 Word</button>` : ""}
        ${c.hasAudio && !isLive ? `<button class="btn sm" data-act="audio">錄音檔</button>` : ""}
        ${isLive ? "" : `<button class="btn sm ghost" data-act="del">刪除</button>`}
      </span>
    </div>
    ${c.error ? `<div class="err">${esc(c.error)}</div>` : ""}
    <div class="case-body">
      <div class="grid">
        <label class="field">當事人姓名<input data-f="client_name" value="${esc(r.client_name || "")}"></label>
        <label class="field">性別<select data-f="gender">${["", "男", "女", "未能判斷"].map((g) => `<option ${g === (r.gender || "") ? "selected" : ""}>${g}</option>`).join("")}</select></label>
        <label class="field">案件類別<select data-f="case_category">${["", ...CATEGORIES].map((g) => `<option ${g === (r.case_category || "") ? "selected" : ""}>${g}</option>`).join("")}</select></label>
        <label class="field">服務律師<select data-c="lawyer">${lawyerOpts.map((g) => `<option ${g === (c.lawyer || "") ? "selected" : ""}>${esc(g)}</option>`).join("")}</select></label>
      </div>
      <div class="meta">錄音同意：${esc(consentLine(c))}${k.noticeMode ? `　告知方式：${esc(NOTICE_MODE_LABEL[k.noticeMode] || k.noticeMode)}` : ""}</div>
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
      <div class="sec-title">${k.agreed ? "語音辨識原始文字（修改後按「重新整理」可重新產生紀錄）" : "律師手動紀錄"}</div>
      <textarea data-raw rows="6">${esc(c.rawTranscript || "")}</textarea>
    </div>
  </div>`;
}

/* 編輯欄位即時存檔 */
$("caseList").addEventListener("change", async (e) => {
  const el = e.target;
  const card = el.closest(".case"); if (!card) return;
  const c = await getCase(card.dataset.id); if (!c) return;
  c.result = c.result || emptyResult();
  if (el.dataset.f) c.result[el.dataset.f] = el.value;
  else if (el.dataset.c) c[el.dataset.c] = el.value;
  else if (el.dataset.law) {
    const i = +el.closest(".law-row").dataset.i;
    c.result.legal_application[i][el.dataset.law] = el.value;
  } else if ("raw" in el.dataset) c.rawTranscript = el.value;
  else return;
  await putCase(c);
  if (el.tagName === "SELECT" || el.dataset.f === "client_name") renderList();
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
  if (act === "audio") {
    const segs = await getAudioSegs(id);
    segs.forEach((s, i) => download(s.blob, caseFileName(c) + (i ? `_${i + 1}` : "") + audioExt(s.type)));
    return;
  }
  if (act === "del") {
    if (!confirm(`刪除第 ${c.seq} 案（含錄音）？此動作無法復原。`)) return;
    await delCase(id); await delAudio(id); return renderList();
  }
  if (act === "addlaw" || act === "dellaw") {
    c.result = c.result || emptyResult();
    c.result.legal_application = c.result.legal_application || [];
    if (act === "addlaw") c.result.legal_application.push({ law: "", article: "", explanation: "" });
    else c.result.legal_application.splice(+b.dataset.i, 1);
    await putCase(c); openSet.add(id); return renderList();
  }
});

$("liveTranscript").addEventListener("input", () => { if (live) { live.rawTranscript = $("liveTranscript").value; putCase(live); } });
$("chkExplained").addEventListener("change", async (e) => {
  if (!live) return;
  live.consent.explained = e.target.checked;
  live.consent.explainedAt = e.target.checked ? Date.now() : null;
  await putCase(live); renderLive();
});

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
  const k = c.consent || {};
  const laws = r.legal_application || [];
  const children = [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, children: [new TextRun({ text: `${settings.venue || "勞工法律諮詢服務"}　諮詢紀錄`, bold: true, size: 34, font: FONT })] }),
    kvTable([
      ["服務日期", rocDate(c.date)],
      ["案件序號", `第 ${c.seq} 案`],
      ["諮詢時間", `${hm(c.startAt)}–${hm(c.endAt)}（約 ${durMin(c)} 分鐘）`],
      ["服務律師", c.lawyer || ""],
      ["當事人姓名", r.client_name || ""],
      ["性別", r.gender || ""],
      ["案件類別", r.case_category || ""],
      ["錄音同意", consentLine(c)],
      ["告知方式", k.noticeMode ? NOTICE_MODE_LABEL[k.noticeMode] + (k.noticeAt ? `（${clock(k.noticeAt)}）` : "") : "未完成告知"],
      ["紀錄方式", k.agreed ? "錄音、語音辨識，AI 輔助整理" : "律師手動記錄（未錄音、未使用 AI 整理）"],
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
    children.push(heading(k.agreed ? "附錄：語音辨識原始文字" : "附錄：告知紀錄及律師手動紀錄"), para(c.rawTranscript, { size: 20 }));
  }
  children.push(para(""), para(k.agreed ? "※ 本紀錄由語音辨識及 AI 輔助整理，內容以律師確認為準。" : "※ 當事人未同意錄音，本紀錄由律師手動記錄。", { size: 18 }));
  children.push(para(""), para(`服務律師簽名：＿＿＿＿＿＿＿＿＿＿（${c.lawyer || ""}）`));
  return Packer.toBlob(new Document({ creator: c.lawyer || "", title: caseFileName(c), styles: STYLES, sections: [{ children }] }));
}

function stats(list) {
  const done = list.filter((c) => c.endAt);
  const g = { 男: 0, 女: 0, 未能判斷: 0 };
  const cat = {}, byLawyer = {};
  let mins = 0, agreed = 0;
  for (const c of done) {
    const r = c.result || {};
    const gk = r.gender || "未填";
    g[gk] = (g[gk] || 0) + 1;
    const ck = r.case_category || "未分類"; cat[ck] = (cat[ck] || 0) + 1;
    const lk = c.lawyer || "未填律師";
    byLawyer[lk] = byLawyer[lk] || { n: 0, mins: 0 };
    byLawyer[lk].n++; byLawyer[lk].mins += durMin(c);
    mins += durMin(c);
    if (c.consent?.agreed) agreed++;
  }
  return { n: done.length, g, cat, byLawyer, mins, agreed };
}
const genderText = (g) => `男 ${g.男} 件、女 ${g.女} 件、未能判斷 ${g.未能判斷} 件` + (g.未填 ? `、未填 ${g.未填} 件` : "");
const minsText = (m) => `${Math.floor(m / 60)} 小時 ${m % 60} 分`;
const lawyerText = (s) => Object.entries(s.byLawyer).map(([k, v]) => `${k} ${v.n} 件（${minsText(v.mins)}）`).join("、") || "無";
const lawsText = (r) => (r?.legal_application || []).map((l) => `${l.law}${l.article}`).join("、");
const SUM_HEAD = ["序號", "時間", "時長(分)", "服務律師", "當事人", "性別", "類別", "錄音同意", "主訴", "律師回答摘要", "法律適用"];
const sumRow = (c) => {
  const r = c.result || {};
  return [String(c.seq), `${hm(c.startAt)}–${hm(c.endAt)}`, String(durMin(c)), c.lawyer || "", r.client_name || "", r.gender || "", r.case_category || "",
    consentShort(c), r.chief_complaint || "", r.lawyer_answer_summary || "", lawsText(r)];
};

function summaryDocx(list) {
  const done = list.filter((c) => c.endAt);
  const s = stats(list);
  const children = [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: `${settings.venue || "勞工法律諮詢服務"}　今日服務總表`, bold: true, size: 34, font: FONT })] }),
    para(`服務日期：${rocDate(day)}`),
    para(`服務件數：${s.n} 件（${genderText(s.g)}）　諮詢總時數：${minsText(s.mins)}　同意錄音：${s.agreed} 件、未錄音：${s.n - s.agreed} 件`),
    para("各律師服務件數：" + lawyerText(s)),
    para("案件類別：" + (Object.entries(s.cat).map(([k, v]) => `${k} ${v} 件`).join("、") || "無")),
    table([SUM_HEAD, ...done.map(sumRow)], [4, 7, 4, 6, 6, 3, 6, 9, 22, 20, 13], 18),
    para(""),
    ...Object.keys(s.byLawyer).map((n) => para(`律師簽名（${n}）：＿＿＿＿＿＿＿＿＿＿`)),
    para("承辦人：＿＿＿＿＿＿＿＿＿＿"),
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
      <span>${esc(settings.venue || "")}</span><span>服務日期：${rocDate(day)}</span>
      <span>件數：${s.n}（${genderText(s.g)}）</span>
      <span>總時數：${minsText(s.mins)}</span>
      <span>同意錄音：${s.agreed}／未錄音：${s.n - s.agreed}</span>
    </div>
    <div class="sum-stats"><span>各律師：${esc(lawyerText(s))}</span></div>
    <div class="sum-stats"><span>類別：${esc(Object.entries(s.cat).map(([k, v]) => `${k} ${v}`).join("、") || "無")}</span></div>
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
  const bad = list.filter((c) => c.status !== "done" && c.status !== "manual");
  if (bad.length && !confirm(`有 ${bad.length} 件尚未完成整理（第 ${bad.map((c) => c.seq).join("、")} 案），仍要匯出嗎？未完成的案件會以現有內容輸出。`)) return;

  const btn = $("btnClose"); btn.disabled = true; btn.firstChild.textContent = "匯出中…";
  try {
    const zip = new JSZip();
    const folder = zip.folder(`${day}_法律服務`);
    for (const c of list.filter((x) => x.endAt)) {
      folder.file(`案件紀錄/${caseFileName(c)}.docx`, await caseDocx(c));
      if (settings.includeAudio && c.hasAudio) {
        const segs = await getAudioSegs(c.id);
        segs.forEach((s, i) => folder.file(`錄音/${caseFileName(c)}${i ? `_${i + 1}` : ""}${audioExt(s.type)}`, s.blob));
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
let adminUnlocked = false;
const adminLocked = () => !!settings.adminHash && !adminUnlocked;

async function hashPw(pw, salt) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + ":" + pw));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function renderRoster() {
  $("roster").innerHTML = settings.lawyers.map((n, i) =>
    `<li>${esc(n)}<button class="btn sm ghost" type="button" data-del="${i}" title="從名單刪除">✕</button></li>`).join("") ||
    `<li class="help">尚未建立名單</li>`;
}

async function renderAdmin() {
  const locked = adminLocked();
  $("lockRow").hidden = !locked;
  $("adminFields").hidden = locked;
  $("btnLock").hidden = !settings.adminHash;
  $("lockState").textContent = locked
    ? `🔒 已鎖定（API 金鑰：${settings.apiKey ? "已設定" : "未設定"}）`
    : settings.adminHash ? "🔓 已解鎖" : "尚未設定管理密碼，建議設定以鎖定金鑰";
  if (!locked) {
    $("setKey").value = settings.apiKey;
    $("setNoticeText").value = settings.noticeText;
    $("setNoticeMode").value = settings.noticeMode;
    const a = await getRaw(NOTICE_AUDIO_ID);
    $("noticeFileName").textContent = a?.blob ? `目前音檔：${a.name || "已上傳"}` : "尚未上傳音檔";
    $("noticeFileRow").hidden = $("setNoticeMode").value !== "file";
  }
}

function openSettings() {
  $("setVenue").value = settings.venue;
  $("setModel").innerHTML = Object.entries(MODELS).map(([id, m]) => `<option value="${id}">${m.label}</option>`).join("");
  $("setModel").value = settings.model;
  $("modelHelp").textContent = MODELS[settings.model].help;
  $("setEffort").value = settings.effort; $("setLang").value = settings.lang; $("setAudio").checked = settings.includeAudio;
  $("adminPw").value = ""; $("newAdminPw").value = ""; $("noticeFile").value = "";
  renderRoster(); renderAdmin();
  $("dlgSettings").showModal();
}
$("setModel").addEventListener("change", (e) => { $("modelHelp").textContent = MODELS[e.target.value].help; });
$("setNoticeMode").addEventListener("change", (e) => { $("noticeFileRow").hidden = e.target.value !== "file"; });
$("roster").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-del]"); if (!b) return;
  const n = settings.lawyers[+b.dataset.del];
  if (!confirm(`從律師名單刪除「${n}」？（已建立的案件不受影響）`)) return;
  settings.lawyers.splice(+b.dataset.del, 1); saveSettings(); renderRoster();
});
$("btnRosterAdd").addEventListener("click", () => {
  const n = $("rosterNew").value.trim();
  if (n && !settings.lawyers.includes(n)) { settings.lawyers.push(n); saveSettings(); }
  $("rosterNew").value = ""; renderRoster();
});
$("rosterNew").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("btnRosterAdd").click(); } });
$("btnUnlock").addEventListener("click", async () => {
  if (await hashPw($("adminPw").value, settings.adminSalt) === settings.adminHash) { adminUnlocked = true; $("adminPw").value = ""; renderAdmin(); }
  else alert("管理密碼錯誤。");
});
$("adminPw").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("btnUnlock").click(); } });
$("btnLock").addEventListener("click", () => { adminUnlocked = false; renderAdmin(); });
$("noticeFile").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f || adminLocked()) return;
  await putRaw({ id: NOTICE_AUDIO_ID, blob: f, type: f.type, name: f.name });
  $("noticeFileName").textContent = `目前音檔：${f.name}`;
});
$("btnNoticeTest").addEventListener("click", async () => {
  unlockAudio();
  const a = await getRaw(NOTICE_AUDIO_ID);
  if (!a?.blob) return alert("尚未上傳音檔。");
  stopPlayback(); playNoticeFile(a.blob, false).catch((err) => alert("無法播放此音檔：" + err.message));
});
$("btnSaveSettings").addEventListener("click", async () => {
  Object.assign(settings, {
    venue: $("setVenue").value.trim(), model: $("setModel").value,
    effort: $("setEffort").value, lang: $("setLang").value, includeAudio: $("setAudio").checked,
  });
  if (!adminLocked()) {
    settings.apiKey = $("setKey").value.trim();
    settings.noticeText = $("setNoticeText").value.trim() || DEFAULT_NOTICE;
    settings.noticeMode = $("setNoticeMode").value;
    const pw = $("newAdminPw").value;
    if (pw) {
      if (!crypto?.subtle) alert("此網址不是 https，無法設定管理密碼。");
      else { settings.adminSalt = crypto.getRandomValues(new Uint32Array(4)).join("-"); settings.adminHash = await hashPw(pw, settings.adminSalt); }
    }
  }
  saveSettings(); renderList(); renderLive();
});
$("dlgSettings").addEventListener("close", () => { adminUnlocked = false; stopPlayback(); });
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
$("btnChangeLawyer").addEventListener("click", changeLawyer);
$("btnPlayNotice").addEventListener("click", playNotice);
$("btnAgree").addEventListener("click", () => decideConsent(true, "口頭（律師確認）"));
$("btnRefuse").addEventListener("click", () => {
  if (!confirm("確認當事人不同意錄音？本案將停止錄音，改由律師手動記錄。")) return;
  decideConsent(false, "口頭（律師確認）");
});
$("btnRecord").addEventListener("click", resumeRecording);
$("btnPause").addEventListener("click", pauseRecording);
$("btnEnd").addEventListener("click", endCase);
$("btnClose").addEventListener("click", closeService);
$("btnPreview").addEventListener("click", renderSummary);
$("btnPrint").addEventListener("click", () => window.print());
$("btnHideSummary").addEventListener("click", () => { $("summaryPanel").hidden = true; });
$("dayPick").addEventListener("change", (e) => { day = e.target.value || ymd(); $("summaryPanel").hidden = true; renderList(); renderLive(); });
window.addEventListener("beforeunload", (e) => { if (live) { e.preventDefault(); e.returnValue = ""; } });
window.speechSynthesis?.getVoices(); // 預先載入語音清單

/* ---------- 啟動 ---------- */
(async () => {
  $("dayPick").value = day;
  // 頁面重新載入時，把中斷的案件恢復處理
  const list = await casesOn(day);
  for (const c of list) {
    if (c.status === "processing") summarize(c.id);
    else if (!c.endAt && (c.status === "active" || c.status === "recording")) {
      live = c;
      live.consent = live.consent || { explained: false };
      // 尚未取得同意就中斷：回到告知步驟重新進行
      if (!live.consent.decided) { live.phase = "consent"; live.consent.explained = false; }
      else live.phase = live.consent.agreed ? "recording" : "manual";
      live.status = "active";
      await putCase(live);
      $("liveTranscript").value = c.rawTranscript || "";
      tick = setInterval(renderTimer, 500);
      notice(live.phase === "recording" ? "已恢復中斷的案件（錄音已中止，可按「繼續錄音」）。" : "已恢復中斷的案件。");
    }
  }
  if (!settings.apiKey) notice((($("notice").textContent || "") + " 請勞工局管理人員先在右上角「設定」輸入 Claude API 金鑰並設定管理密碼。").trim());
  renderLive(); renderList();
})();
