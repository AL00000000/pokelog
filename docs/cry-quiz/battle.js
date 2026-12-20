"use strict";
/* なき声クイズの対戦（2026-12-20 本人の依頼）
 * 親が部屋を作って招待URL（?r=部屋コード）を送り、開いた人は名前を入れて入る。
 * 進行は親の state が正。子は操作を親へ送り、親が判定して全員に state を配る。
 * 全員に同じ鳴き声が流れ、先に正解した人に1点。文字・音声は何度でも答え直せる、4択は1回だけ。
 * 答え方は親が部屋で決める（全員同じ）。
 * 通信は poke-wordle-battle / codename と同じ（P2P を5秒待ち、だめなら MQTT 中継と PeerJS 仲介サーバー中継）。
 * 図鑑番号は子にも送るので、開発者ツールを開けば答えは分かる（身内で遊ぶ前提）。
 */
(() => {
  const $ = (s) => document.querySelector(s);
  const PEER_PREFIX = 'pokecry-';
  const RELAY_URL = 'wss://broker.emqx.io:8084/mqtt', RELAY_NS = 'pokecry-v1/';
  const P2P_WAIT_MS = 5000, RELAY_WAIT_MS = 12000, REVEAL_MS = 4000;
  const MAX_PLAYERS = 8;
  const CHOICES = { total: [5, 10, 20, 30], sec: [15, 20, 30, 45, 60] };

  let mode = null; // host | client
  // タブごとに別の人（同じPCで2つ開いても別の参加者）。読み込み直しでは同じ人のまま
  let myPid = sessionStorage.getItem('cry_pid');
  if (!myPid) { myPid = Math.random().toString(36).slice(2, 10); sessionStorage.setItem('cry_pid', myPid); }
  let state = null, secret = { order: [] }, roomCode = '', peer = null, relay = null, conns = [], hostConn = null, clockOffset = 0;
  const myName = () => (localStorage.getItem('cry_name') || '名無し').slice(0, 12);
  const isHost = () => mode === 'host';
  const now = () => Date.now() - (isHost() ? 0 : clockOffset);

  // ---------- 進行（親だけが動かす） ----------
  function makeState() {
    return { phase: 'wait', players: {}, order: [], settings: { src: 'gens', gens: [1, 2, 3, 4, 5, 6, 7, 8, 9], total: 10, sec: 30, mode: 'text' },
      q: 0, total: 0, id: 0, choices: null, qAt: 0, winner: null, answer: null, passed: [], locked: [], revealAt: 0, game: 0, seq: 0 };
  }
  const online = (s) => s.order.filter((p) => s.players[p] && s.players[p].online);
  function poolOf(st) { return st.src === 'top30' ? TOP30_IDS.slice() : idsOfGens(st.gens); }
  function nextQ(s) {
    if (s.q >= s.total) { s.phase = 'end'; return; }
    s.q++;
    s.id = secret.order[s.q - 1];
    s.choices = s.settings.mode === 'choice' ? makeChoices(s.id, secret.pool) : null;
    s.phase = 'q'; s.qAt = Date.now(); s.winner = null; s.answer = null; s.passed = []; s.locked = [];
  }
  function reveal(s, winner) {
    s.phase = 'reveal'; s.winner = winner || null; s.answer = nameOf(s.id); s.revealAt = Date.now();
    if (winner && s.players[winner]) s.players[winner].score++;
  }
  function applyAction(s, a, pid) {
    const host = pid === myPid;
    switch (a.type) {
      case 'settings': {
        if (!host) return { ok: false };
        if (s.phase === 'q' || s.phase === 'reveal') return { ok: false, error: 'ゲーム中は変えられません' };
        const st = { ...s.settings, ...a.settings };
        st.gens = (st.gens || []).filter((g) => g >= 1 && g <= 9);
        s.settings = st;
        return { ok: true };
      }
      case 'start': {
        if (!host) return { ok: false };
        const pool = poolOf(s.settings);
        if (!pool.length) return { ok: false, error: '世代を1つ以上選んでください' };
        secret.pool = pool;
        secret.order = shuffle(pool).slice(0, s.settings.src === 'top30' ? pool.length : s.settings.total);
        s.total = secret.order.length; s.q = 0; s.game++;
        Object.values(s.players).forEach((p) => (p.score = 0));
        nextQ(s);
        return { ok: true };
      }
      case 'toRoom': {
        if (!host) return { ok: false };
        s.phase = 'wait'; return { ok: true };
      }
      case 'answer': {
        if (s.phase !== 'q' || a.q !== s.q) return { ok: false, error: 'この問題はもう終わっています' };
        if (s.locked.includes(pid)) return { ok: false, error: 'この問題はもう答えられません' };
        if (isCorrect(String(a.text || ''), s.id)) { reveal(s, pid); return { ok: true }; }
        if (s.settings.mode === 'choice') { s.locked.push(pid); checkAllOut(s); return { ok: true, wrong: true, text: a.text }; }
        return { ok: false, wrong: true, error: `「${String(a.text).slice(0, 20)}」ははずれ` };
      }
      case 'pass': {
        if (s.phase !== 'q' || a.q !== s.q) return { ok: false };
        if (!s.passed.includes(pid)) s.passed.push(pid);
        checkAllOut(s);
        return { ok: true };
      }
      case 'rename': {
        if (!s.players[pid]) return { ok: false };
        s.players[pid].name = String(a.name || '').slice(0, 12) || s.players[pid].name;
        return { ok: true };
      }
    }
    return { ok: false };
  }
  function checkAllOut(s) {
    const on = online(s);
    if (on.length && on.every((p) => s.passed.includes(p) || s.locked.includes(p))) reveal(s, null);
  }
  function commit() { state.seq++; state.sentAt = Date.now(); broadcast(); render(); }
  function broadcast() { if (isHost()) conns.forEach((c) => c.open && c.send({ type: 'state', state })); }
  function act(a) {
    if (!state) return;
    if (mode === 'client') { hostConn && hostConn.send({ type: 'action', action: a, pid: myPid }); return; }
    const r = applyAction(state, a, myPid);
    if (r.wrong) onWrong(r);
    else if (!r.ok && r.error) toast(r.error);
    if (r.ok) commit();
  }
  // 時間切れ・次の問題へは親が判定
  setInterval(() => {
    if (!state || !isHost()) return;
    if (state.phase === 'q' && Date.now() - state.qAt >= state.settings.sec * 1000) { reveal(state, null); commit(); }
    else if (state.phase === 'reveal' && Date.now() - state.revealAt >= REVEAL_MS) { nextQ(state); commit(); }
    else if (state.phase === 'q' || state.phase === 'reveal') renderTimer();
  }, 250);
  setInterval(() => { if (state && !isHost()) renderTimer(); }, 250);

  // ---------- 通信（poke-wordle-battle と同じ仕組み） ----------
  function genCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; return Array.from({ length: 5 }, () => A[Math.floor(Math.random() * A.length)]).join(''); }
  const relayTopic = (code) => RELAY_NS + code;
  function relayConnect(will) {
    if (!window.mqtt) return null;
    return mqtt.connect(RELAY_URL, { connectTimeout: 8000, reconnectPeriod: 3000, clean: true, will });
  }
  const PJS_CHUNK = 4000, PJS_CID = 'pc-relay';
  function pjsReady(p) { return !!(p && p.open && p.socket && p.socket._socket && p.socket._socket.readyState === 1); }
  function pjsSend(p, dst, obj) {
    if (!pjsReady(p)) return false;
    const s = JSON.stringify(obj), n = Math.ceil(s.length / PJS_CHUNK) || 1, id = Math.random().toString(36).slice(2, 9);
    for (let k = 0; k < n; k++) p.socket.send({ type: 'CANDIDATE', dst, payload: { type: 'data', candidate: { candidate: '' }, connectionId: PJS_CID, relay: { id, k, n, d: s.slice(k * PJS_CHUNK, (k + 1) * PJS_CHUNK) } } });
    return true;
  }
  function pjsListen(p, onMsg) {
    const parts = new Map();
    p.socket.on('message', (m) => {
      const r = m && m.type === 'CANDIDATE' && m.payload && m.payload.connectionId === PJS_CID && m.payload.relay;
      if (!r) return;
      if (p._lostMessages) p._lostMessages.delete(PJS_CID);
      let s = r.d;
      if (r.n > 1) {
        const key = m.src + '/' + r.id, a = parts.get(key) || [];
        a[r.k] = r.d; parts.set(key, a);
        if (a.filter((x) => x != null).length < r.n) return;
        parts.delete(key); s = a.join('');
      }
      let obj; try { obj = JSON.parse(s); } catch { return; }
      onMsg(obj, m.src);
    });
  }
  function lobbyMsg(t) { $('#lobby-msg').textContent = t; }

  function startHost() {
    if (!window.Peer && !window.mqtt) return lobbyMsg('通信ライブラリが読み込めませんでした。');
    roomCode = genCode();
    lobbyMsg('部屋を作っています…');
    const T = relayTopic(roomCode);
    const ready = () => {
      if (mode === 'host') return;
      mode = 'host';
      state = makeState();
      state.players[myPid] = { name: myName(), score: 0, online: true };
      state.order = [myPid];
      enterRoom(true);
    };
    const relayConn = (pid, send) => {
      let c = conns.find((x) => x._relay && x._pid === pid);
      if (!c) { c = { _relay: true, _pid: pid, open: true }; conns.push(c); }
      c.send = send;
      return c;
    };
    if (window.Peer) {
      peer = new Peer(PEER_PREFIX + roomCode);
      peer.on('open', () => {
        ready();
        pjsListen(peer, (m, src) => {
          if (!m || !m.pid) return;
          const pid = String(m.pid);
          if (m.type === 'bye') { const c = conns.find((x) => x._relay && x._pid === pid); if (c) dropConn(c); return; }
          onHostData(relayConn(pid, (x) => pjsSend(peer, src, x)), m);
        });
      });
      peer.on('connection', (c) => {
        conns.push(c);
        c.on('data', (m) => onHostData(c, m));
        c.on('close', () => dropConn(c));
      });
      peer.on('disconnected', () => { try { peer.reconnect(); } catch {} });
      peer.on('error', (e) => { if (mode !== 'host') lobbyMsg('接続エラー: ' + e.type); else console.warn('peer error', e.type); });
    }
    relay = relayConnect({ topic: T + '/host', payload: JSON.stringify({ type: 'bye' }), qos: 0, retain: false });
    if (relay) {
      relay.on('connect', () => { relay.subscribe(T + '/up'); ready(); });
      relay.on('message', (topic, buf) => {
        let m; try { m = JSON.parse(buf.toString()); } catch { return; }
        if (!m || !m.pid) return;
        const pid = String(m.pid);
        if (m.type === 'bye') { const c = conns.find((x) => x._relay && x._pid === pid); if (c) dropConn(c); return; }
        onHostData(relayConn(pid, (x) => relay.publish(T + '/down/' + pid, JSON.stringify(x))), m);
      });
    }
  }
  function dropConn(c) {
    conns = conns.filter((x) => x !== c);
    if (c._pid && state && state.players[c._pid] && !conns.some((x) => x._pid === c._pid)) {
      state.players[c._pid].online = false;
      if (state.phase === 'q') checkAllOut(state);
      commit();
    }
  }
  function onHostData(c, m) {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'hello') {
      c._pid = String(m.pid);
      const p = state.players[c._pid];
      if (p) { p.online = true; p.name = String(m.name || p.name).slice(0, 12); }
      else {
        if (state.order.length >= MAX_PLAYERS) return c.send({ type: 'error', error: `満員です（${MAX_PLAYERS}人まで）` });
        state.players[c._pid] = { name: String(m.name || '名無し').slice(0, 12), score: 0, online: true };
        state.order.push(c._pid);
      }
      commit();
    } else if (m.type === 'action') {
      const r = applyAction(state, m.action || {}, c._pid);
      if (r.wrong) c.send({ type: 'wrong', text: r.text, error: r.error, locked: !!r.ok });
      else if (!r.ok && r.error) c.send({ type: 'error', error: r.error });
      if (r.ok) commit();
    } else if (m.type === 'ping') c.send({ type: 'pong' });
  }
  function startClient(code) {
    if (!window.Peer && !window.mqtt) return lobbyMsg('通信ライブラリが読み込めませんでした。');
    code = String(code || '').trim().toUpperCase();
    if (!code) return lobbyMsg('部屋コードを入れてください');
    roomCode = code;
    lobbyMsg('つないでいます…');
    const hostId = PEER_PREFIX + code, T = relayTopic(code);
    let via = null;
    const reached = { mqtt: false, pjs: false };
    const onData = (m, path) => {
      if (!m) return;
      if (m.type === 'state') {
        if (via === 'relay' && !hostConn) hostConn = path === 'pjs' ? { send: (x) => pjsSend(peer, hostId, { ...x, pid: myPid }) } : { send: (x) => relay.publish(T + '/up', JSON.stringify({ ...x, pid: myPid })) };
        if (m.state.sentAt) clockOffset = Date.now() - m.state.sentAt;
        if (state && m.state.seq < state.seq) return; // 中継の2経路で古いのが後から届いたとき
        const first = !state; state = m.state;
        if (first) enterRoom(false); else render();
      } else if (m.type === 'wrong') onWrong(m);
      else if (m.type === 'error') toast(m.error);
      else if (m.type === 'bye') toast('部屋を作った人との接続が切れました');
    };
    const useRelay = () => {
      if (via) return;
      via = 'relay'; hostConn = null;
      lobbyMsg('中継サーバー経由でつないでいます…');
      const sayHelloPjs = () => { if (pjsSend(peer, hostId, { type: 'hello', pid: myPid, name: myName() })) reached.pjs = true; };
      if (peer) { if (peer.open) sayHelloPjs(); else peer.on('open', sayHelloPjs); }
      relay = relayConnect({ topic: T + '/up', payload: JSON.stringify({ type: 'bye', pid: myPid }), qos: 0, retain: false });
      if (relay) {
        relay.on('connect', () => {
          reached.mqtt = true; mode = 'client';
          relay.subscribe([T + '/down/' + myPid, T + '/host'], () => relay.publish(T + '/up', JSON.stringify({ type: 'hello', pid: myPid, name: myName() })));
        });
        relay.on('message', (topic, buf) => { let m; try { m = JSON.parse(buf.toString()); } catch { return; } onData(m, 'mqtt'); });
      }
      mode = 'client';
      setTimeout(() => {
        if (state) return;
        if (!reached.mqtt && !reached.pjs) lobbyMsg('中継サーバーにもつながりませんでした。別の回線（スマホのモバイル回線など）で開き直してください。');
        else lobbyMsg('部屋が見つかりません。部屋を作った人がページを開いたままか確認してください。');
      }, RELAY_WAIT_MS);
    };
    if (!window.Peer) return useRelay();
    peer = new Peer();
    const timer = setTimeout(useRelay, P2P_WAIT_MS);
    peer.on('open', () => {
      pjsListen(peer, (m) => onData(m, 'pjs'));
      if (via) return;
      const c = peer.connect(hostId, { reliable: true });
      c.on('open', () => {
        if (via) return c.close();
        via = 'p2p'; clearTimeout(timer);
        hostConn = c; mode = 'client';
        c.send({ type: 'hello', pid: myPid, name: myName() });
      });
      c.on('data', (m) => onData(m, 'p2p'));
      c.on('close', () => { if (via === 'p2p') toast('部屋を作った人との接続が切れました'); });
    });
    peer.on('disconnected', () => { if (via === 'relay') { try { peer.reconnect(); } catch {} } });
    peer.on('error', (e) => { if (!via && e.type !== 'peer-unavailable') { clearTimeout(timer); useRelay(); } });
  }

  // ---------- 画面 ----------
  const inviteUrl = () => location.origin + location.pathname + '?r=' + roomCode;
  async function copyInvite(silent) {
    const url = inviteUrl();
    try { await navigator.clipboard.writeText(url); toast('招待URLをコピーしました'); }
    catch {
      const ta = document.createElement('textarea'); ta.value = url; document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove();
      if (!silent || ok) toast(ok ? '招待URLをコピーしました' : 'コピーできませんでした。URLを選んでコピーしてください');
    }
  }
  function enterRoom(created) {
    lobbyMsg('');
    history.replaceState(null, '', '?r=' + roomCode);
    $('#room-code').textContent = roomCode;
    $('#invite-url').textContent = inviteUrl();
    if (created) copyInvite(true);
    render();
  }
  let lastQKey = '', battleUI = null, myWrong = false;
  function render() {
    if (!state) return;
    const s = state;
    if (s.phase === 'wait' || s.phase === 'end') { showScreen('s-room'); renderRoom(s); lastQKey = ''; return; }
    showScreen('s-battle');
    renderBattle(s);
  }
  function scoreRows(s) {
    return s.order.map((pid) => ({ pid, ...s.players[pid] })).sort((a, b) => b.score - a.score);
  }
  function renderRoom(s) {
    const host = isHost();
    $('#invite').style.display = '';
    // 結果
    if (s.phase === 'end') {
      const rows = scoreRows(s);
      const top = rows[0] ? rows[0].score : 0;
      $('#rank-list').innerHTML = `<div class="result-card" style="padding:1.2rem;margin-bottom:0"><div class="result-rank">結果（全${s.total}問）</div>`
        + rows.map((r, i) => `<div class="player${r.pid === myPid ? ' me' : ''}" style="width:100%"><span>${i + 1}位 ${esc(r.name)}${r.score === top && top > 0 ? ' 👑' : ''}</span><span class="pts">${r.score}点</span></div>`).join('') + '</div>';
    } else $('#rank-list').innerHTML = '';
    $('#room-players').innerHTML = `<div class="lbl" style="font-size:.8rem;color:var(--text2)">参加者（${s.order.length}人・最大${MAX_PLAYERS}人）</div>`
      + s.order.map((pid, i) => { const p = s.players[pid]; return `<div class="player${pid === myPid ? ' me' : ''}${p.online ? '' : ' off'}"><span>${esc(p.name)}${i === 0 ? '<span class="tag">親</span>' : ''}${pid === myPid ? '<span class="tag">あなた</span>' : ''}${p.online ? '' : '<span class="tag">切断中</span>'}</span></div>`; }).join('');
    const st = s.settings, dis = host ? '' : ' disabled';
    const opt = (arr, v, f) => arr.map((x) => `<option value="${x}"${x === v ? ' selected' : ''}>${f(x)}</option>`).join('');
    $('#room-settings').innerHTML = `
      <div class="row">答え方 <select id="rs-mode"${dis}>${ANS_MODES.map((m) => `<option value="${m.key}"${m.key === st.mode ? ' selected' : ''}>${m.label}</option>`).join('')}</select></div>
      <div class="row">出題範囲 <select id="rs-src"${dis}><option value="gens"${st.src === 'gens' ? ' selected' : ''}>世代を選ぶ</option><option value="top30"${st.src === 'top30' ? ' selected' : ''}>シングルトップ30（30問）</option></select></div>
      ${st.src === 'gens' ? `<div class="row"><span>世代</span><span class="gen-checks">${GENS.map((g) => `<button data-g="${g.id}" class="${st.gens.includes(g.id) ? 'on' : ''}"${dis}>${g.id}</button>`).join('')}</span></div>
      <div class="row">問題数 <select id="rs-total"${dis}>${opt(CHOICES.total, st.total, (x) => x + '問')}</select></div>` : ''}
      <div class="row">1問の制限時間 <select id="rs-sec"${dis}>${opt(CHOICES.sec, st.sec, (x) => x + '秒')}</select></div>
      <div class="row" style="font-size:.75rem">全員に同じ鳴き声が流れ、先に正解した人に1点。${st.mode === 'choice' ? '4択は1問1回だけ（外すとその問題は終わり）。' : '外れても時間内なら何度でも答え直せる。'}</div>`;
    if (host) {
      $('#rs-mode').onchange = (e) => act({ type: 'settings', settings: { mode: e.target.value } });
      $('#rs-src').onchange = (e) => act({ type: 'settings', settings: { src: e.target.value } });
      $('#rs-sec').onchange = (e) => act({ type: 'settings', settings: { sec: Number(e.target.value) } });
      if ($('#rs-total')) $('#rs-total').onchange = (e) => act({ type: 'settings', settings: { total: Number(e.target.value) } });
      document.querySelectorAll('.gen-checks button').forEach((b) => (b.onclick = () => {
        const g = Number(b.dataset.g), gens = st.gens.includes(g) ? st.gens.filter((x) => x !== g) : [...st.gens, g].sort();
        act({ type: 'settings', settings: { gens } });
      }));
    }
    $('#btn-start').style.display = host ? '' : 'none';
    $('#btn-start').textContent = s.phase === 'end' ? 'もう一度（点数を0にして始める）' : 'ゲーム開始';
    $('#room-msg').textContent = host ? (s.order.length < 2 ? 'ひとりでも始められます。招待URLを送ると人が増えます。' : '') : '部屋を作った人が始めるのを待っています…';
  }
  function renderBattle(s) {
    const key = s.game + '-' + s.q;
    if (key !== lastQKey) { // 新しい問題
      lastQKey = key; myWrong = false;
      battleUI = buildAnswer($('#battle-ans'), s.settings.mode, s.choices, (text) => act({ type: 'answer', q: s.q, text }));
      battleUI.focus();
      $('#b-msg').textContent = ''; $('#b-msg').className = 'result-msg';
      if (s.phase === 'q') setTimeout(() => playCry(s.id, $('#b-play')), 300);
    }
    $('#b-q').textContent = `${s.q} / ${s.total}`;
    $('#b-fill').style.width = `${(s.q / s.total) * 100}%`;
    $('#b-label').textContent = `早いもの勝ち・${modeLabel(s.settings.mode)}`;
    $('#b-scores').innerHTML = scoreRows(s).map((r) => `<span class="${r.pid === myPid ? 'me' : ''}${s.passed.includes(r.pid) || s.locked.includes(r.pid) ? ' passed' : ''}">${esc(r.name)}<b>${r.score}</b></span>`).join('');
    $('#b-quit').style.display = isHost() ? '' : 'none';
    const out = s.passed.includes(myPid) || s.locked.includes(myPid);
    $('#b-pass').disabled = s.phase !== 'q' || out;
    if (s.phase === 'reveal') {
      battleUI.lock(); battleUI.reveal && battleUI.reveal(s.answer);
      const w = s.winner ? s.players[s.winner] : null;
      const el = $('#b-msg');
      if (w) {
        el.textContent = s.winner === myPid ? `✓ せいかい！「${s.answer}」 +1点` : `${w.name} さんが正解！「${s.answer}」`;
        el.className = 'result-msg ' + (s.winner === myPid ? 'ok' : 'hint-ans');
      } else { el.textContent = `だれも正解できず…「${s.answer}」でした`; el.className = 'result-msg ng'; }
      if (s.revealAt !== renderBattle._beeped) { renderBattle._beeped = s.revealAt; playBeep(s.winner === myPid); }
    } else if (out) {
      battleUI.lock();
      if (!myWrong) { $('#b-msg').textContent = 'パスしました。ほかの人を待っています…'; $('#b-msg').className = 'result-msg'; }
    }
    renderTimer();
  }
  function renderTimer() {
    const el = $('#b-timer');
    if (!state || state.phase !== 'q') { if (el) el.textContent = ''; return; }
    const left = Math.max(0, Math.ceil((state.qAt + state.settings.sec * 1000 - now()) / 1000));
    el.textContent = `⏱ ${left}`;
    el.classList.toggle('low', left <= 5);
  }
  function onWrong(m) {
    playBeep(false);
    const el = $('#b-msg');
    if (state && state.settings.mode === 'choice') {
      myWrong = true;
      battleUI && battleUI.markChoice(m.text, false);
      battleUI && battleUI.lock();
      el.textContent = '✗ はずれ…この問題はもう答えられません';
    } else {
      el.textContent = '✗ ' + (m.error || 'はずれ');
      battleUI && battleUI.clear && battleUI.clear();
      battleUI && battleUI.focus();
    }
    el.className = 'result-msg ng';
  }

  // ---------- ボタン ----------
  function joinWithName(code) {
    code = String(code || '').trim().toUpperCase();
    if (!code) return lobbyMsg('部屋コードを入れてください');
    askName(`部屋 ${code} に入ります。名前を入れてください`, () => startClient(code), () => lobbyMsg('名前を入れて「入る」を押してください'));
  }
  $('#btn-create').onclick = () => askName('あなたの名前', () => startHost());
  $('#btn-join').onclick = () => joinWithName($('#join-code').value);
  $('#join-code').onkeydown = (e) => { if (e.key === 'Enter') joinWithName($('#join-code').value); };
  $('#btn-copy').onclick = () => copyInvite();
  $('#btn-start').onclick = () => act({ type: 'start' });
  $('#b-pass').onclick = () => { if (state && state.phase === 'q') act({ type: 'pass', q: state.q }); };
  $('#b-play').onclick = () => state && state.id && playCry(state.id, $('#b-play'));
  $('#b-quit').onclick = () => { if (isHost() && confirm('この対戦をやめて部屋の画面に戻りますか？')) act({ type: 'toRoom' }); };
  $('#btn-rename').onclick = () => askName('新しい名前', (n) => act({ type: 'rename', name: n }));
  $('#btn-leave').onclick = () => {
    if (isHost() && !confirm('部屋を作った人が出ると、部屋がなくなります。出ますか？')) return;
    location.href = location.pathname;
  };
  const r = new URLSearchParams(location.search).get('r');
  if (r) { $('#join-code').value = r.toUpperCase(); joinWithName(r); }

  // テスト・AI用
  window.cryBattle = { state: () => state, mode: () => mode, act, answer: () => (state ? nameOf(state.id) : null) };
})();
