"use strict";
/* ひとりで遊ぶ。ライフは2026-12-20に本人の指示で廃止（間違えても最後の問題まで続く） */
let enabledGens = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]);
let soloMode = localStorage.getItem('cry_mode') || 'text';
let TOTAL = 10, score = 0, qNum = 0, cur = null, answered = false, gameActive = false;
let isTop30Mode = false, order = [], soloPool = [], soloUI = null;

function buildModeRow() {
  const row = document.getElementById('mode-row');
  row.innerHTML = ANS_MODES.map((m) => `<button class="mode-btn${m.key === soloMode ? ' on' : ''}" data-k="${m.key}"><span class="ic">${m.ic}</span>${m.label}</button>`).join('');
  row.querySelectorAll('.mode-btn').forEach((b) => (b.onclick = () => { soloMode = b.dataset.k; localStorage.setItem('cry_mode', soloMode); buildModeRow(); }));
}
function buildGenGrid() {
  const grid = document.getElementById('gen-grid');
  grid.innerHTML = '';
  GENS.forEach((g) => {
    const btn = document.createElement('button');
    btn.className = 'gen-btn' + (enabledGens.has(g.id) ? ' on' : '');
    btn.innerHTML = `<span class="gen-num">${g.label}</span><span>${g.sub}</span><span class="gen-count">${g.range[0]}〜${g.range[1]}</span>`;
    btn.onclick = () => { enabledGens.has(g.id) ? enabledGens.delete(g.id) : enabledGens.add(g.id); buildGenGrid(); };
    grid.appendChild(btn);
  });
  const none = enabledGens.size === 0;
  document.getElementById('no-pokemon-msg').style.display = none ? 'block' : 'none';
  ['btn-10', 'btn-30', 'btn-50'].forEach((id) => (document.getElementById(id).disabled = none));
}
function toggleAllGen() {
  if (enabledGens.size === GENS.length) enabledGens.clear(); else GENS.forEach((g) => enabledGens.add(g.id));
  buildGenGrid();
}

function startGame(total) {
  if (enabledGens.size === 0) return;
  isTop30Mode = false; TOTAL = total;
  soloPool = idsOfGens([...enabledGens]);
  begin(shuffle(soloPool).slice(0, total));
}
function startTop30() {
  isTop30Mode = true; TOTAL = TOP30_IDS.length;
  soloPool = TOP30_IDS.slice();
  begin(shuffle(soloPool));
}
function begin(ids) { order = ids; TOTAL = ids.length; score = 0; qNum = 0; gameActive = true; loadQ(); }
function retryGame() { isTop30Mode ? startTop30() : startGame(TOTAL); }
function quitSolo() { gameActive = false; showScreen('s-title'); }

function loadQ() {
  if (qNum >= TOTAL) return showEnd();
  qNum++; answered = false;
  cur = { id: order[qNum - 1] };
  cur.name = nameOf(cur.id);
  showScreen('s-game');
  updateHeader();
  const rm = document.getElementById('result-msg'); rm.textContent = ''; rm.className = 'result-msg';
  document.getElementById('next-wrap').innerHTML = '';
  soloUI = buildAnswer(document.getElementById('solo-ans'), soloMode, soloMode === 'choice' ? makeChoices(cur.id, soloPool) : null, submitAnswer);
  soloUI.focus();
  setTimeout(() => playCurrentCry(), 400);
}
function updateHeader() {
  document.getElementById('score-badge').textContent = `★ ${score}`;
  document.getElementById('q-label').textContent = `${qNum} / ${TOTAL}`;
  document.getElementById('prog-fill').style.width = `${(qNum / TOTAL) * 100}%`;
}
function playCurrentCry() { if (cur) playCry(cur.id, document.getElementById('play-btn')); }

function submitAnswer(val) {
  if (answered || !gameActive) return;
  answered = true;
  const ok = isCorrect(val, cur.id);
  const rm = document.getElementById('result-msg');
  if (ok) { score++; rm.textContent = '✓ せいかい！'; rm.className = 'result-msg ok'; }
  else { rm.textContent = `✗ はずれ…「${cur.name}」でした`; rm.className = 'result-msg ng'; }
  playBeep(ok);
  soloUI.markChoice(val, ok);
  finishQ();
}
function showAnswer() {
  if (!gameActive || answered) return;
  answered = true;
  const rm = document.getElementById('result-msg'); rm.textContent = `💡 こたえ：「${cur.name}」`; rm.className = 'result-msg hint-ans';
  finishQ();
}
function skipQ() {
  if (!gameActive || answered) return;
  answered = true;
  const rm = document.getElementById('result-msg'); rm.textContent = `⏭ スキップ…「${cur.name}」でした`; rm.className = 'result-msg ng';
  finishQ();
}
function finishQ() {
  soloUI.lock(); soloUI.reveal && soloUI.reveal(cur.name);
  updateHeader();
  const wrap = document.getElementById('next-wrap');
  const nb = document.createElement('button');
  nb.className = 'next-btn';
  nb.textContent = qNum >= TOTAL ? '▶ 結果を見る　[Enter]' : '▶ つぎへ　[Enter]';
  const go = () => { document.removeEventListener('keydown', onEnter); loadQ(); };
  const onEnter = (e) => { if (e.key === 'Enter' && document.getElementById('s-game').classList.contains('active')) go(); };
  nb.onclick = go;
  wrap.appendChild(nb);
  setTimeout(() => document.addEventListener('keydown', onEnter), 50); // 回答の Enter で飛ばない
}
function showEnd() {
  gameActive = false;
  const p = Math.round(score / TOTAL * 100);
  const ranks = [[.9, 'ポケモンマスター！', '完璧だ！すごい！'], [.7, 'ジムリーダー級', 'よくできました！'], [.5, 'トレーナー', 'なかなかです！'], [.3, 'けんきゅうせい', 'まだまだこれから！'], [0, 'みならい', 'もっと練習しよう！']];
  const [, rank, msg] = ranks.find(([r]) => score / TOTAL >= r);
  document.getElementById('res-rank').textContent = rank;
  document.getElementById('res-score').textContent = `${score} / ${TOTAL}`;
  document.getElementById('res-pct').textContent = `せいかいりつ ${p}%（答え方：${modeLabel(soloMode)}）`;
  document.getElementById('res-msg').textContent = msg;
  showScreen('s-result');
}

buildModeRow();
buildGenGrid();
