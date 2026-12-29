"use strict";
/* TOEIC 毎日5分 Ver 1.0.0
   記録はこの端末のブラウザ内（localStorage）にだけ保存する。
   キーは他アプリと衝突しないよう名前空間付き。バージョンとは結び付けない。 */
const APP_VERSION = "1.0.0";
const STORAGE_KEY = "toeic-daily:v1:state";

const GENRES = {
  vocab:     { label: "単語",       pool: () => window.Q_VOCAB || [] },
  part5:     { label: "Part 5",     pool: () => window.Q_PART5 || [] },
  reading:   { label: "長文",       pool: () => window.Q_READING || [] },
  listening: { label: "リスニング", pool: () => window.Q_LISTENING || [] },
};
const DAILY_MIX = [["vocab", 3], ["part5", 3], ["reading", 2], ["listening", 2]];
const EXTRA_COUNT = 5;
const REVIEW_CAP = 20;

/* ---------- 日付ユーティリティ（端末のローカル日付） ---------- */
function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function todayKey() { return dateKey(new Date()); }
function addDays(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return dateKey(dt);
}

/* ---------- 状態 ---------- */
function defaultState() {
  return { days: {}, history: {}, review: {}, today: null };
}
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const s = JSON.parse(raw);
    return Object.assign(defaultState(), s);
  } catch (e) {
    return defaultState();
  }
}
let state = loadState();
function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* 保存できない環境でも続行 */ }
}

/* ---------- 決定的シャッフル（日付シード） ---------- */
function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function seededShuffle(arr, seedStr) {
  const a = arr.slice();
  let seed = hashStr(seedStr) || 1;
  const rand = () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    seed >>>= 0;
    return seed / 4294967296;
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- 問題選択：未出題・久しぶりの問題を優先して重複を避ける ---------- */
function pickQuestions(genre, count, seedStr, excludeIds) {
  const pool = GENRES[genre].pool().filter(q => !(excludeIds && excludeIds.has(q.id)));
  const shuffled = seededShuffle(pool, seedStr);
  const scored = shuffled.map((q, i) => {
    const h = state.history[q.id];
    const seen = h ? h.seen : 0;
    const last = h && h.last ? h.last : "0000-00-00";
    return { q, i, seen, last };
  });
  scored.sort((a, b) => (a.seen - b.seen) || (a.last < b.last ? -1 : a.last > b.last ? 1 : a.i - b.i));
  return scored.slice(0, count).map(s => ({ genre, id: s.q.id }));
}
function findQuestion(genre, id) {
  return GENRES[genre].pool().find(q => q.id === id) || null;
}
function findGenreOf(id) {
  for (const g of Object.keys(GENRES)) {
    if (findQuestion(g, id)) return g;
  }
  return null;
}

/* ---------- セッション ---------- */
let session = null; // {kind:'daily'|'review'|'extra', queue:[{genre,id}], index, correct, answered}

function startDaily() {
  const today = todayKey();
  if (state.today && state.today.date === today && state.today.queue.length) {
    session = { kind: "daily", queue: state.today.queue, index: state.today.index || 0, correct: state.today.correct || 0, answered: false };
  } else {
    let queue = [];
    for (const [genre, count] of DAILY_MIX) {
      queue = queue.concat(pickQuestions(genre, count, `${today}:${genre}`, null));
    }
    queue = seededShuffle(queue, `${today}:order`);
    state.today = { date: today, queue, index: 0, correct: 0 };
    saveState();
    session = { kind: "daily", queue, index: 0, correct: 0, answered: false };
  }
  showQuiz();
}

function dueReviewIds() {
  const today = todayKey();
  return Object.keys(state.review)
    .filter(id => state.review[id].due <= today && findGenreOf(id))
    .sort((a, b) => state.review[a].due < state.review[b].due ? -1 : 1)
    .slice(0, REVIEW_CAP);
}
function startReview() {
  const ids = dueReviewIds();
  if (!ids.length) return;
  const queue = ids.map(id => ({ genre: findGenreOf(id), id }));
  session = { kind: "review", queue, index: 0, correct: 0, answered: false };
  showQuiz();
}
function startExtra(genre) {
  const exclude = new Set();
  if (state.today && state.today.date === todayKey()) {
    state.today.queue.forEach(item => exclude.add(item.id));
  }
  const queue = pickQuestions(genre, EXTRA_COUNT, `${todayKey()}:extra:${genre}:${Date.now()}`, exclude);
  session = { kind: "extra", queue, index: 0, correct: 0, answered: false };
  showQuiz();
}

/* ---------- 画面遷移 ---------- */
const $ = id => document.getElementById(id);
function showScreen(name) {
  for (const n of ["home", "quiz", "result"]) {
    $("screen-" + n).classList.toggle("hidden", n !== name);
  }
  window.scrollTo(0, 0);
}

function streakDays() {
  let cursor = todayKey();
  if (!state.days[cursor]) cursor = addDays(cursor, -1);
  let n = 0;
  while (state.days[cursor]) { n++; cursor = addDays(cursor, -1); }
  return n;
}

function renderHome() {
  $("streakCount").textContent = streakDays();
  const today = todayKey();
  const doneToday = !!state.days[today];
  const inProgress = state.today && state.today.date === today && !doneToday && (state.today.index || 0) > 0;
  $("todayStatus").textContent = doneToday
    ? "今日のノルマは完了！おつかれさま。"
    : inProgress ? "今日のノルマの途中だよ。続きからどうぞ。" : "今日のノルマはまだだよ。5分だけやってみよう。";
  $("btnDaily").textContent = doneToday
    ? "今日のノルマをもう一度やる"
    : inProgress ? "今日のノルマの続きをやる" : "今日のノルマを始める（10問・約5分）";

  // 直近7日
  const labels = ["日", "月", "火", "水", "木", "金", "土"];
  const dots = $("weekDots");
  dots.innerHTML = "";
  for (let i = 6; i >= 0; i--) {
    const key = addDays(today, -i);
    const [y, m, d] = key.split("-").map(Number);
    const dow = new Date(y, m - 1, d).getDay();
    const el = document.createElement("div");
    el.className = "week-dot" + (state.days[key] ? " done" : "") + (i === 0 ? " today" : "");
    el.innerHTML = `<div class="dot">${state.days[key] ? "✓" : ""}</div>${labels[dow]}`;
    dots.appendChild(el);
  }

  const due = dueReviewIds().length;
  const badge = $("reviewCount");
  badge.textContent = due;
  badge.classList.toggle("zero", due === 0);
  $("btnReview").disabled = due === 0;

  // ジャンル別正答率
  const totals = {};
  for (const [id, h] of Object.entries(state.history)) {
    const g = findGenreOf(id);
    if (!g) continue;
    totals[g] = totals[g] || { seen: 0, correct: 0 };
    totals[g].seen += h.seen;
    totals[g].correct += h.correct;
  }
  const rows = Object.keys(GENRES)
    .filter(g => totals[g] && totals[g].seen > 0)
    .map(g => {
      const t = totals[g];
      const pct = Math.round((t.correct / t.seen) * 100);
      return `<div class="stats-row"><span>${GENRES[g].label}</span><span>${t.correct}/${t.seen}問（${pct}%）</span></div>`;
    });
  const totalDays = Object.keys(state.days).length;
  $("statsBody").innerHTML = rows.length
    ? rows.join("") + `<div class="stats-row"><span>ノルマ達成日</span><span>合計 ${totalDays}日</span></div>`
    : "まだ記録がないよ。今日のノルマから始めよう。";

  showScreen("home");
}

/* ---------- クイズ表示 ---------- */
function showQuiz() {
  showScreen("quiz");
  renderQuestion();
}

function renderQuestion() {
  const item = session.queue[session.index];
  const q = findQuestion(item.genre, item.id);
  session.answered = false;
  stopSpeech();

  const kindLabel = session.kind === "daily" ? "今日のノルマ" : session.kind === "review" ? "復習タスク" : "追加問題";
  $("quizProgress").textContent = `${kindLabel} ${session.index + 1} / ${session.queue.length}`;
  $("quizGenre").textContent = GENRES[item.genre].label;
  $("progressFill").style.width = `${(session.index / session.queue.length) * 100}%`;

  const passageBox = $("passageBox");
  if (item.genre === "reading" && q.passage) {
    passageBox.textContent = q.passage;
    passageBox.classList.remove("hidden");
  } else {
    passageBox.classList.add("hidden");
  }

  $("listenBox").classList.toggle("hidden", item.genre !== "listening");
  $("questionText").textContent = q.q;

  // 選択肢は出題ごとに並びを変える（位置で覚えるのを防ぐ）
  const order = seededShuffle(q.choices.map((_, i) => i), `${todayKey()}:${q.id}:${session.kind}:${session.index}`);
  session.currentOrder = order;
  const box = $("choices");
  box.innerHTML = "";
  order.forEach(choiceIdx => {
    const btn = document.createElement("button");
    btn.className = "choice-btn";
    btn.textContent = q.choices[choiceIdx];
    btn.addEventListener("click", () => answer(choiceIdx, btn));
    box.appendChild(btn);
  });

  $("feedback").classList.add("hidden");
  $("scriptBox").classList.add("hidden");
  $("btnNext").classList.add("hidden");
}

function answer(choiceIdx, btn) {
  if (session.answered) return;
  session.answered = true;
  const item = session.queue[session.index];
  const q = findQuestion(item.genre, item.id);
  const isCorrect = choiceIdx === q.answer;
  if (isCorrect) session.correct++;

  // 履歴を保存
  const h = state.history[q.id] || { seen: 0, correct: 0, wrong: 0, last: null };
  h.seen++;
  if (isCorrect) h.correct++; else h.wrong++;
  h.last = todayKey();
  state.history[q.id] = h;

  // 復習スケジュール：間違えたら翌日へ。正解したら間隔を空けて再出題し、最後は卒業。
  if (!isCorrect) {
    state.review[q.id] = { due: addDays(todayKey(), 1), stage: 0 };
  } else if (session.kind === "review" && state.review[q.id]) {
    const stage = state.review[q.id].stage || 0;
    if (stage === 0) state.review[q.id] = { due: addDays(todayKey(), 3), stage: 1 };
    else if (stage === 1) state.review[q.id] = { due: addDays(todayKey(), 7), stage: 2 };
    else delete state.review[q.id];
  } else if (isCorrect && state.review[q.id] && state.review[q.id].due <= todayKey()) {
    // ノルマ・追加で偶然正解しても復習予定は残す（別枠で確認するため）
  }

  if (session.kind === "daily" && state.today && state.today.date === todayKey()) {
    state.today.index = session.index + 1;
    state.today.correct = session.correct;
  }
  saveState();

  // 表示
  const buttons = $("choices").querySelectorAll(".choice-btn");
  buttons.forEach((b, i) => {
    b.disabled = true;
    const idx = session.currentOrder[i];
    if (idx === q.answer) b.classList.add("correct");
    else if (b === btn) b.classList.add("wrong");
  });
  const title = $("feedbackTitle");
  title.textContent = isCorrect ? "正解！" : "おしい、不正解";
  title.className = isCorrect ? "ok" : "ng";
  $("feedbackExp").textContent = q.exp || "";
  if (item.genre === "listening" && q.script) {
    const sb = $("scriptBox");
    sb.textContent = q.script;
    sb.classList.remove("hidden");
  }
  $("feedback").classList.remove("hidden");
  $("btnNext").textContent = session.index + 1 >= session.queue.length ? "結果を見る" : "次へ";
  $("btnNext").classList.remove("hidden");
  $("progressFill").style.width = `${((session.index + 1) / session.queue.length) * 100}%`;
}

function nextQuestion() {
  stopSpeech();
  if (session.index + 1 >= session.queue.length) {
    finishSession();
  } else {
    session.index++;
    renderQuestion();
  }
}

function finishSession() {
  const total = session.queue.length;
  const correct = session.correct;
  if (session.kind === "daily") {
    state.days[todayKey()] = { correct, total };
    saveState();
  }
  const titles = { daily: "今日のノルマ完了！", review: "復習おつかれさま！", extra: "追加問題おつかれさま！" };
  $("resultTitle").textContent = titles[session.kind];
  $("resultScore").textContent = `${correct} / ${total} 問正解`;
  const due = dueReviewIds().length;
  let note = "";
  if (session.kind === "daily") note = `${streakDays()}日連続だよ。この調子でいこう。`;
  if (due > 0) note += (note ? " " : "") + `復習タスクが${due}問待っているよ（別枠）。`;
  else if (session.kind === "review") note = "今日の復習は全部終わったよ。";
  $("resultNote").textContent = note;
  session = null;
  showScreen("result");
}

/* ---------- リスニング音声 ---------- */
function stopSpeech() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}
function playScript() {
  const item = session.queue[session.index];
  const q = findQuestion(item.genre, item.id);
  if (!q || !q.script) return;
  if (!("speechSynthesis" in window)) {
    alert("このブラウザでは音声読み上げが使えないみたい。解答後にスクリプトで確認してね。");
    return;
  }
  stopSpeech();
  // "Woman: ... Man: ..." 形式は話者ごとに読み分け、話者名自体は読まない
  const parts = q.script.split(/\b(Woman|Man|Speaker \d)\s*:\s*/).filter(s => s && s.trim());
  const lines = [];
  if (parts.length > 1) {
    for (let i = 0; i < parts.length; i++) {
      if (/^(Woman|Man|Speaker \d)$/.test(parts[i].trim())) {
        const speaker = parts[i].trim();
        const text = (parts[i + 1] || "").trim();
        if (text) lines.push({ speaker, text });
        i++;
      }
    }
  }
  if (!lines.length) lines.push({ speaker: null, text: q.script });

  const voices = speechSynthesis.getVoices().filter(v => v.lang && v.lang.startsWith("en"));
  const female = voices.find(v => /female|samantha|zira|karen|moira/i.test(v.name)) || voices[0];
  const male = voices.find(v => /male|daniel|david|alex|fred/i.test(v.name)) || voices[1] || voices[0];

  for (const line of lines) {
    const u = new SpeechSynthesisUtterance(line.text);
    u.lang = "en-US";
    u.rate = 0.95;
    if (line.speaker === "Woman" && female) { u.voice = female; u.pitch = 1.1; }
    else if (line.speaker === "Man" && male) { u.voice = male; u.pitch = 0.9; }
    else if (female) u.voice = female;
    speechSynthesis.speak(u);
  }
}

/* ---------- イベント ---------- */
$("btnDaily").addEventListener("click", startDaily);
$("btnReview").addEventListener("click", startReview);
document.querySelectorAll(".genre-btn").forEach(btn => {
  btn.addEventListener("click", () => startExtra(btn.dataset.genre));
});
$("btnNext").addEventListener("click", nextQuestion);
$("btnPlay").addEventListener("click", playScript);
$("btnQuit").addEventListener("click", () => { stopSpeech(); session = null; renderHome(); });
$("btnHome").addEventListener("click", renderHome);

$("versionBadge").textContent = `Ver ${APP_VERSION}`;
renderHome();

/* ---------- Service Worker（オフライン用フォールバック） ---------- */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => { /* 登録できなくても通常利用は可能 */ });
  });
}
