'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const SUIT_NAME = { S: 'Maça', H: 'Kupa', D: 'Karo', C: 'Sinek' };
  const RANK = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const isRed = (s) => s === 'H' || s === 'D';

  let token = localStorage.getItem('batak_token');
  if (!token) {
    token = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
    localStorage.setItem('batak_token', token);
  }
  const savedName = localStorage.getItem('batak_name') || '';
  $('nameInput').value = savedName;
  const urlCode = new URLSearchParams(location.search).get('oda');
  if (urlCode) $('codeInput').value = urlCode.toUpperCase();

  const socket = io();
  let state = null;
  let joinedCode = null;
  let chatSeen = 0;
  let scoreOpenedFor = null;

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add('hidden'), 3000);
  }

  function show(id) {
    for (const s of ['home', 'lobby', 'table']) $(s).classList.toggle('hidden', s !== id);
  }

  function getName() {
    const n = $('nameInput').value.trim();
    if (!n) { toast('Önce adını yaz.'); $('nameInput').focus(); return null; }
    localStorage.setItem('batak_name', n);
    return n;
  }

  function join(code) {
    const name = getName();
    if (!name) return;
    socket.emit('join', { code, name, token });
  }

  $('createBtn').onclick = () => join(null);
  $('joinBtn').onclick = () => {
    const c = $('codeInput').value.trim().toUpperCase();
    if (!c) return toast('Oda kodunu yaz.');
    join(c);
  };
  $('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });

  socket.on('connect', () => {
    // Sayfa yenilenirse veya bağlantı koparsa aynı odaya geri dön
    const code = joinedCode || (urlCode && savedName ? urlCode : null);
    if (code && (localStorage.getItem('batak_name'))) {
      socket.emit('join', { code, name: localStorage.getItem('batak_name'), token });
    }
  });
  socket.on('joined', ({ code, seat }) => {
    joinedCode = code;
    history.replaceState(null, '', '?oda=' + code);
    if (seat < 0) toast('Masa dolu, izleyici olarak katıldın.');
  });
  socket.on('hata', (msg) => {
    toast(msg);
    if (/bulunamadı/.test(msg)) { joinedCode = null; history.replaceState(null, '', location.pathname); show('home'); }
  });
  socket.on('state', (s) => { state = s; render(); });

  $('copyBtn').onclick = async () => {
    try { await navigator.clipboard.writeText($('shareLink').value); toast('Link kopyalandı!'); }
    catch { $('shareLink').select(); }
  };
  $('fillBotsBtn').onclick = () => socket.emit('fillBots');
  $('startBtn').onclick = () => socket.emit('start');
  $('roundsSel').onchange = (e) => socket.emit('settings', { rounds: Number(e.target.value) });
  $('leaveBtn').onclick = () => {
    socket.emit('leave');
    joinedCode = null; state = null;
    history.replaceState(null, '', location.pathname);
    show('home');
  };
  $('scoreBtn').onclick = () => openScores();
  $('scoreModal').onclick = (e) => { if (e.target === $('scoreModal')) $('scoreModal').classList.add('hidden'); };
  $('chatBtn').onclick = () => { $('chatBox').classList.toggle('hidden'); markChatSeen(); $('chatInput').focus(); };
  $('chatClose').onclick = () => $('chatBox').classList.add('hidden');
  $('chatForm').onsubmit = (e) => {
    e.preventDefault();
    const v = $('chatInput').value.trim();
    if (v) socket.emit('chat', { text: v });
    $('chatInput').value = '';
  };

  // ---------- Yardımcılar ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function cardEl(c) {
    const s = c[0], r = Number(c.slice(1));
    const d = el('div', 'card' + (isRed(s) ? ' red-card' : ''));
    const tl = el('div', 'c-tl', RANK[r] || String(r));
    tl.appendChild(el('i', null, SUIT_SYM[s]));
    d.appendChild(tl);
    d.appendChild(el('div', 'c-mid', SUIT_SYM[s]));
    d.dataset.card = c;
    return d;
  }
  function nameOf(i) { return (state.seats[i] && state.seats[i].name) || '—'; }
  // Bakış açısı: ben alttayım, sıra sağa (saat yönünün tersine) döner
  function posOf(seat) {
    const me = state.mySeat >= 0 ? state.mySeat : 0;
    return ['bottom', 'right', 'top', 'left'][(seat - me + 4) % 4];
  }

  // ---------- Çizim ----------
  function render() {
    if (!state) return;
    if (state.phase === 'lobby') renderLobby();
    else renderTable();
    renderChat();
  }

  function renderLobby() {
    show('lobby');
    $('scoreModal').classList.add('hidden');
    $('lobbyCode').textContent = state.code;
    $('shareLink').value = location.origin + location.pathname + '?oda=' + state.code;
    const list = $('seatList');
    list.innerHTML = '';
    state.seats.forEach((s, i) => {
      const d = el('div', 'seat' + (s ? '' : ' empty'));
      if (s) {
        d.appendChild(el('div', null, (s.bot ? '🤖 ' : '👤 ') + s.name + (i === state.mySeat ? ' (sen)' : '')));
        if (s.host) d.appendChild(el('span', 'tag', 'Ev sahibi'));
        if (!s.connected) d.appendChild(el('span', 'tag off', 'Bağlantı yok'));
        if (state.isHost && i !== state.mySeat) {
          const b = el('button', 'small', s.bot ? 'Botu kaldır' : 'Çıkar');
          b.onclick = () => socket.emit('kick', { seat: i });
          d.appendChild(b);
        }
      } else {
        d.appendChild(el('div', null, 'Boş koltuk'));
        if (state.isHost) {
          const b = el('button', 'small', '+ Bot ekle');
          b.onclick = () => socket.emit('addBot', { seat: i });
          d.appendChild(b);
        }
      }
      list.appendChild(d);
    });
    $('hostControls').classList.toggle('hidden', !state.isHost);
    $('waitHost').classList.toggle('hidden', state.isHost);
    $('roundsSel').value = String(state.settings.rounds);
    const full = state.seats.every(Boolean);
    $('startBtn').disabled = !full;
    $('startBtn').textContent = full ? 'Oyunu başlat' : `Oyunu başlat (${state.seats.filter(Boolean).length}/4)`;
    $('fillBotsBtn').classList.toggle('hidden', full);
  }

  function renderTable() {
    show('table');
    const g = state.game;
    $('tCode').textContent = state.code;
    $('roundInfo').textContent = `El ${g.round}/${g.totalRounds}`;
    const ti = $('trumpInfo');
    ti.textContent = g.trump ? `Koz: ${SUIT_SYM[g.trump]} ${SUIT_NAME[g.trump]}` : (g.highBid ? `İhale: ${g.highBid}` : '');
    ti.className = g.trump && isRed(g.trump) ? 'red' : '';

    // Oyuncular
    for (let i = 0; i < 4; i++) {
      const box = $('p-' + posOf(i));
      box.innerHTML = '';
      const p = el('div', 'pbox' + (g.turn === i && ['bidding', 'trump', 'playing'].includes(state.phase) && !g.paused ? ' turn' : ''));
      const s = state.seats[i];
      p.appendChild(el('div', 'nm', (s && s.bot ? '🤖 ' : '') + nameOf(i) + (i === state.mySeat ? ' (sen)' : '')));
      if (s && !s.connected) p.appendChild(el('div', 'info', '⚠ bağlantı yok'));
      p.appendChild(el('div', 'info', `Puan: ${g.scores[i]}` + (i === g.dealer ? ' · dağıttı' : '')));
      let tag = null;
      if (state.phase === 'bidding') {
        const b = g.bids[i];
        if (b === 'pas') tag = el('span', 'bidtag', 'Pas');
        else if (b != null) tag = el('span', 'bidtag' + (g.bidder === i ? ' win' : ''), `İhale ${b}`);
      } else if (g.bidder != null) {
        const lbl = i === g.bidder ? `${g.tricksWon[i]}/${g.highBid} el` : `${g.tricksWon[i]} el`;
        tag = el('span', 'bidtag' + (i === g.bidder ? ' win' : ''), lbl);
      }
      if (tag) p.appendChild(tag);
      if (posOf(i) !== 'bottom') {
        const backs = el('div', 'backs');
        for (let k = 0; k < Math.min(g.handCounts[i], 13); k++) backs.appendChild(el('span'));
        p.appendChild(backs);
      }
      box.appendChild(p);
    }

    // Ortadaki el
    const tr = $('trick');
    tr.innerHTML = '';
    for (const t of g.trick) {
      const c = cardEl(t.card);
      c.classList.add('t-' + posOf(t.seat));
      if (g.trickWinner === t.seat) c.classList.add('winner');
      tr.appendChild(c);
    }

    // Durum yazısı
    const myTurn = g.turn === state.mySeat;
    let status = '';
    if (g.paused) status = `${nameOf(g.trickWinner)} eli aldı`;
    else if (state.phase === 'bidding') status = myTurn ? 'İhale sırası sende' : `${nameOf(g.turn)} ihale düşünüyor…`;
    else if (state.phase === 'trump') status = myTurn ? 'Kozu seç' : `${nameOf(g.turn)} kozu seçiyor…`;
    else if (state.phase === 'playing') status = myTurn ? 'Sıra sende, kart at' : `${nameOf(g.turn)} oynuyor…`;
    else if (state.phase === 'roundover') status = 'El bitti';
    else if (state.phase === 'gameover') status = 'Oyun bitti';
    $('status').textContent = status;

    // Aksiyon paneli
    const ap = $('actionPanel');
    ap.innerHTML = '';
    ap.classList.add('hidden');
    if (state.phase === 'bidding' && myTurn && g.bidOptions) {
      ap.classList.remove('hidden');
      ap.appendChild(el('h3', null, g.highBid ? `Şu anki ihale: ${g.highBid} (${nameOf(g.bidder)})` : 'İhale ver'));
      const opts = el('div', 'opts');
      if (g.bidOptions.canPass) {
        const p = el('button', 'pass', 'Pas');
        p.onclick = () => socket.emit('bid', { value: 'pas' });
        opts.appendChild(p);
      }
      for (const v of g.bidOptions.values) {
        const b = el('button', null, String(v));
        b.onclick = () => socket.emit('bid', { value: v });
        opts.appendChild(b);
      }
      ap.appendChild(opts);
      if (!g.bidOptions.canPass) ap.appendChild(el('p', 'muted', 'Herkes pas geçti, ihaleyi almak zorundasın.'));
    } else if (state.phase === 'trump' && myTurn) {
      ap.classList.remove('hidden');
      ap.appendChild(el('h3', null, `İhale ${g.highBid} sende! Kozu seç:`));
      const opts = el('div', 'opts');
      for (const s of ['S', 'H', 'D', 'C']) {
        const b = el('button', 'suitbtn' + (isRed(s) ? ' red' : ''), SUIT_SYM[s]);
        b.appendChild(el('small', null, SUIT_NAME[s]));
        b.onclick = () => socket.emit('trump', { suit: s });
        opts.appendChild(b);
      }
      ap.appendChild(opts);
    }

    // Elimdeki kartlar
    const hand = $('hand');
    hand.innerHTML = '';
    const canPlay = state.phase === 'playing' && myTurn && !g.paused;
    hand.classList.toggle('myturn', canPlay);
    for (const c of g.hand) {
      const d = cardEl(c);
      if (canPlay && g.legal.includes(c)) {
        d.classList.add('playable');
        d.onclick = () => socket.emit('play', { card: c });
      }
      hand.appendChild(d);
    }

    // El sonu / oyun sonu
    if (state.phase === 'roundover' || state.phase === 'gameover') {
      const key = state.phase + g.round;
      if (scoreOpenedFor !== key) { scoreOpenedFor = key; openScores(); }
      else if (!$('scoreModal').classList.contains('hidden')) openScores();
    } else if (scoreOpenedFor && scoreOpenedFor.startsWith('roundover')) {
      scoreOpenedFor = null;
      $('scoreModal').classList.add('hidden');
    }
  }

  function openScores() {
    if (!state || !state.game) return;
    const g = state.game;
    const m = $('scoreModal');
    m.classList.remove('hidden');
    const title = $('scoreTitle');
    const acts = $('scoreActions');
    acts.innerHTML = '';
    if (state.phase === 'gameover') {
      const max = Math.max(...g.scores);
      const winners = [0, 1, 2, 3].filter((i) => g.scores[i] === max).map(nameOf);
      title.textContent = `🏆 Oyun bitti! Kazanan: ${winners.join(', ')}`;
      if (state.isHost) {
        const again = el('button', 'primary', 'Yeniden oyna');
        again.onclick = () => socket.emit('start');
        const lob = el('button', null, 'Lobiye dön');
        lob.onclick = () => socket.emit('backToLobby');
        acts.append(again, lob);
      } else acts.appendChild(el('p', 'muted', 'Ev sahibi yeni oyunu başlatabilir.'));
    } else if (state.phase === 'roundover') {
      const r = g.roundResult;
      title.textContent = `${r.round}. el bitti: ${nameOf(r.bidder)} ${r.bid} ihaleyi ${r.made ? 'tutturdu ✅' : 'tutturamadı ❌'}`;
      const nx = el('button', 'primary', 'Sonraki el');
      nx.onclick = () => socket.emit('next');
      acts.appendChild(nx);
      acts.appendChild(el('span', 'muted', '15 sn sonra otomatik başlar'));
    } else {
      title.textContent = 'Puanlar';
      const c = el('button', null, 'Kapat');
      c.onclick = () => m.classList.add('hidden');
      acts.appendChild(c);
    }

    const t = el('table', 'scores');
    const thead = el('thead');
    const hr = el('tr');
    hr.appendChild(el('th', null, 'El'));
    for (let i = 0; i < 4; i++) hr.appendChild(el('th', null, nameOf(i)));
    thead.appendChild(hr);
    t.appendChild(thead);
    const tb = el('tbody');
    for (const r of g.history) {
      const tr = el('tr');
      const td0 = el('td', null, String(r.round));
      td0.appendChild(el('span', 'small-note', `${r.bid} ${SUIT_SYM[r.trump]}`));
      tr.appendChild(td0);
      for (let i = 0; i < 4; i++) {
        const td = el('td', r.delta[i] >= 0 ? 'pos' : 'neg', (r.delta[i] > 0 ? '+' : '') + r.delta[i]);
        td.appendChild(el('span', 'small-note', (i === r.bidder ? '★ ' : '') + r.tricks[i] + ' el'));
        tr.appendChild(td);
      }
      tb.appendChild(tr);
    }
    t.appendChild(tb);
    const tf = el('tfoot');
    const fr = el('tr');
    fr.appendChild(el('td', null, 'Toplam'));
    for (let i = 0; i < 4; i++) fr.appendChild(el('td', null, String(g.scores[i])));
    tf.appendChild(fr);
    t.appendChild(tf);
    const holder = $('scoreTable');
    holder.innerHTML = '';
    if (!g.history.length) holder.appendChild(el('p', 'muted', 'Henüz biten el yok.'));
    else holder.appendChild(t);
  }

  function renderChat() {
    const log = $('chatLog');
    const msgs = state.chat || [];
    const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 10;
    log.innerHTML = '';
    for (const m of msgs) {
      const d = el('div', m.from ? null : 'sys');
      if (m.from) { d.appendChild(el('b', null, m.from + ': ')); d.appendChild(document.createTextNode(m.text)); }
      else d.textContent = m.text;
      log.appendChild(d);
    }
    if (atBottom) log.scrollTop = log.scrollHeight;
    const last = msgs.length ? msgs[msgs.length - 1].t : 0;
    if ($('chatBox').classList.contains('hidden')) $('chatDot').classList.toggle('hidden', last <= chatSeen);
    else markChatSeen();
  }
  function markChatSeen() {
    const msgs = (state && state.chat) || [];
    chatSeen = msgs.length ? msgs[msgs.length - 1].t : 0;
    $('chatDot').classList.add('hidden');
  }
})();
