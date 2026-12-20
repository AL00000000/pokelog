"use strict";
/* なき声クイズ：ひとり用と対戦で共通の部品
 * 名前は window.CRY_NAMES（全国図鑑番号順・easy-hayaoshi-quiz/pokemon_names.json と同じ）。番号 id の名前は CRY_NAMES[id-1]。
 * 鳴き声は PokeAPI の cries リポジトリ（latest/<id>.ogg）をその場で読む。
 */
const NAMES = window.CRY_NAMES || [];
const nameOf = (id) => NAMES[id - 1] || "";
const cryUrl = (id) => `https://raw.githubusercontent.com/PokeAPI/cries/main/cries/pokemon/latest/${id}.ogg`;

const GENS = [
  { id: 1, label: '第1世代', sub: 'カントー', range: [1, 151] },
  { id: 2, label: '第2世代', sub: 'ジョウト', range: [152, 251] },
  { id: 3, label: '第3世代', sub: 'ホウエン', range: [252, 386] },
  { id: 4, label: '第4世代', sub: 'シンオウ', range: [387, 493] },
  { id: 5, label: '第5世代', sub: 'イッシュ', range: [494, 649] },
  { id: 6, label: '第6世代', sub: 'カロス', range: [650, 721] },
  { id: 7, label: '第7世代', sub: 'アローラ', range: [722, 809] },
  { id: 8, label: '第8世代', sub: 'ガラル', range: [810, 905] },
  { id: 9, label: '第9世代', sub: 'パルデア', range: [906, 1025] },
];
// シングルトップ30（名前から図鑑番号を引く。元の版は8匹で番号がずれて別のポケモンの声が出ていた）
const TOP30_NAMES = ['ガブリアス','ブリジュラス','マスカーニャ','アシレーヌ','リザードン','アーマーガア','カバルドン','イダイトウ','ルカリオ','ゲンガー',
  'ギャラドス','ギルガルド','キラフロル','ミミロップ','ハッサム','フラエッテ','カイリュー','ウルガモス','ミミッキュ','スターミー',
  'サザンドラ','ロトム','ダイケンキ','ドドゲザン','マフォクシー','ソウブレイズ','ラウドボーン','ゲッコウガ','フシギバナ','ブラッキー'];
const TOP30_IDS = TOP30_NAMES.map((n) => NAMES.indexOf(n) + 1).filter((id) => id > 0);
function idsOfGens(gens) {
  const out = [];
  GENS.forEach((g) => { if (gens.includes(g.id)) for (let i = g.range[0]; i <= g.range[1]; i++) out.push(i); });
  return out;
}
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// ---------- 答え合わせ ----------
function normalize(s) {
  return String(s).replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .toLowerCase().replace(/[ー－―−-]/g, 'ー').replace(/[\s・.．]/g, '').trim();
}
function isCorrect(input, id) {
  const a = normalize(input), b = normalize(nameOf(id));
  if (a === b) return true;
  // ♀♂は「メス/オス」でも可
  return a.replace(/メス$/, '♀').replace(/オス$/, '♂') === b;
}
/** 4択：正解＋同じ出題範囲から3匹（範囲が狭いときは全体から） */
function makeChoices(id, pool) {
  const base = (pool && pool.length >= 8 ? pool : NAMES.map((_, i) => i + 1)).filter((x) => x !== id);
  return shuffle([id, ...shuffle(base).slice(0, 3)]).map(nameOf);
}

// ---------- 音声入力 ----------
const ANS_MODES = [
  { key: 'text', ic: '⌨', label: '文字入力' },
  { key: 'voice', ic: '🎤', label: '音声入力' },
  { key: 'choice', ic: '🔢', label: '4択' },
];
const modeLabel = (k) => (ANS_MODES.find((m) => m.key === k) || ANS_MODES[0]).label;
function editDist(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** 聞き取った候補（複数）から一番近いポケモン名。{name, exact} */
function nearestName(heardList) {
  let best = null, bestD = 1e9, exact = false;
  for (const h of heardList) {
    const k = normalize(h);
    if (!k) continue;
    for (const n of NAMES) {
      const nk = normalize(n);
      if (nk === k) return { name: n, exact: true };
      const dd = editDist(k, nk) / Math.max(nk.length, 1);
      if (dd < bestD) { bestD = dd; best = n; }
    }
  }
  return best && bestD <= 0.5 ? { name: best, exact } : null;
}
let recog = null;
function listen(onHeard, onEnd) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('このブラウザは音声入力に対応していません（Chrome か Edge で開いてください）'); onEnd && onEnd(); return; }
  try { recog && recog.abort(); } catch {}
  recog = new SR();
  recog.lang = 'ja-JP'; recog.maxAlternatives = 5; recog.interimResults = false;
  recog.onresult = (e) => { const r = e.results[0]; onHeard(Array.from(r).map((x) => x.transcript)); };
  recog.onerror = (e) => { if (e.error === 'not-allowed') toast('マイクが許可されていません'); };
  recog.onend = () => { recog = null; onEnd && onEnd(); };
  recog.start();
}

/**
 * 答える場所を作る。el に、mode（text/voice/choice）の入力を作り、答えたら onAnswer(文字列) を呼ぶ。
 * 戻り値 { lock(), markChoice(name, ok), focus() }
 */
function buildAnswer(el, mode, choices, onAnswer) {
  el.innerHTML = '';
  let locked = false;
  const api = { lock() { locked = true; el.querySelectorAll('input,button').forEach((x) => (x.disabled = true)); }, markChoice() {}, focus() {} };
  if (mode === 'choice') {
    const g = document.createElement('div'); g.className = 'choice-grid';
    (choices || []).forEach((n, i) => {
      const b = document.createElement('button'); b.className = 'choice-btn'; b.textContent = n;
      b.dataset.k = String(i + 1);
      b.onclick = () => { if (!locked) onAnswer(n); };
      g.appendChild(b);
    });
    el.appendChild(g);
    api.markChoice = (name, ok) => g.querySelectorAll('.choice-btn').forEach((b) => {
      if (b.textContent === name) b.classList.add(ok ? 'ok' : 'ng');
    });
    api.reveal = (answer) => g.querySelectorAll('.choice-btn').forEach((b) => {
      if (b.textContent === answer) b.classList.add('ok'); else if (!b.classList.contains('ng')) b.classList.add('dim');
    });
    return api;
  }
  const row = document.createElement('div'); row.className = 'input-row';
  const inp = document.createElement('input'); inp.className = 'ans-input'; inp.autocomplete = 'off';
  inp.placeholder = mode === 'voice' ? '聞き取った名前がここに入ります' : 'ポケモンの名前を入力…';
  const ok = document.createElement('button'); ok.className = 'decide-btn'; ok.textContent = '決定';
  const submit = () => { const v = inp.value.trim(); if (v && !locked) onAnswer(v); };
  ok.onclick = submit;
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); submit(); } });
  row.append(inp, ok);
  api.focus = () => { if (mode === 'text') inp.focus(); };
  api.clear = () => { inp.value = ''; };
  if (mode === 'voice') {
    const mic = document.createElement('button'); mic.className = 'mic-btn'; mic.textContent = '🎤 押して名前を言う';
    const heard = document.createElement('div'); heard.className = 'heard';
    mic.onclick = () => {
      if (locked) return;
      mic.classList.add('listening'); mic.textContent = '🎤 聞いています…';
      listen((alts) => {
        const hit = nearestName(alts);
        heard.textContent = `聞き取り：「${alts[0] || ''}」` + (hit ? ` → ${hit.name}` : ' → 近い名前が見つかりません');
        if (!hit) return;
        inp.value = hit.name;
        if (hit.exact) submit(); // 名前どおりに聞き取れたらそのまま回答。近いだけなら確かめて「決定」
        else heard.textContent += '（合っていれば「決定」）';
      }, () => { mic.classList.remove('listening'); mic.textContent = '🎤 押して名前を言う'; });
    };
    el.append(mic, heard, row);
    api.listen = () => mic.click();
    return api;
  }
  el.appendChild(row);
  return api;
}

// ---------- 画面・音 ----------
function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}
let toastTimer;
function toast(t) { const el = document.getElementById('toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 2600); }
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function playCry(id, btn) {
  if (!id) return;
  const a = new Audio(cryUrl(id));
  a.volume = 0.7;
  const done = () => { if (btn) { btn.textContent = '▶'; btn.classList.remove('playing'); } };
  if (btn) { btn.textContent = '↻'; btn.classList.add('playing'); }
  a.play().then(() => { a.onended = done; }).catch(() => { done(); toast('再生できませんでした。▶を押してください'); });
}
function playBeep(ok) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    const t = ctx.currentTime;
    if (ok) { o.frequency.setValueAtTime(523, t); o.frequency.setValueAtTime(659, t + .1); o.frequency.setValueAtTime(784, t + .2); }
    else { o.frequency.setValueAtTime(200, t); o.frequency.setValueAtTime(150, t + .12); }
    g.gain.setValueAtTime(.15, t); g.gain.exponentialRampToValueAtTime(.001, t + .45);
    o.start(t); o.stop(t + .45);
  } catch (e) {}
}
/** 名前を聞く小窓 */
function askName(title, onOk, onCancel, initial) {
  const dlg = document.getElementById('name-dlg'), inp = document.getElementById('name-dlg-input');
  document.getElementById('name-dlg-title').textContent = title;
  inp.value = initial != null ? initial : (localStorage.getItem('cry_name') || '');
  dlg.classList.remove('hidden');
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
  const close = () => dlg.classList.add('hidden');
  document.getElementById('name-dlg-ok').onclick = () => {
    const n = inp.value.trim().slice(0, 12);
    if (!n) return toast('名前を入れてください');
    localStorage.setItem('cry_name', n);
    close(); onOk(n);
  };
  document.getElementById('name-dlg-cancel').onclick = () => { close(); onCancel && onCancel(); };
  inp.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) document.getElementById('name-dlg-ok').click(); };
}
