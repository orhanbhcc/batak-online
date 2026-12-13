'use strict';
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { BatakGame } = require('./game');
const bot = require('./bot');

const PORT = process.env.PORT || 3000;
const BOT_DELAY = Number(process.env.BOT_DELAY ?? 900);
const TRICK_PAUSE = Number(process.env.TRICK_PAUSE ?? 1500);
const AWAY_TIMEOUT = 20000; // bağlantısı kopan oyuncu yerine bot oynar
const BOT_NAMES = ['Bot Ayşe', 'Bot Mehmet', 'Bot Zeynep', 'Bot Ali', 'Bot Fatma', 'Bot Can'];

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/saglik', (req, res) => res.send('ok'));
const server = http.createServer(app);
const io = new Server(server);

const rooms = new Map();

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPRSTUVYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function createRoom() {
  const room = {
    code: makeCode(),
    seats: [null, null, null, null], // {token, name, bot, socketId, connected, awaySince}
    hostToken: null,
    settings: { rounds: 10 },
    game: null,
    displayTrick: null,
    lockUntil: 0,
    timers: new Set(),
    chat: [],
    lastActive: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}

function later(room, ms, fn) {
  const t = setTimeout(() => {
    room.timers.delete(t);
    fn();
  }, ms);
  room.timers.add(t);
}

function seatOfToken(room, token) {
  return room.seats.findIndex((s) => s && !s.bot && s.token === token);
}

function cleanName(n) {
  return String(n || '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Oyuncu';
}

function publicSeat(room, s, i) {
  if (!s) return null;
  return {
    name: s.name,
    bot: !!s.bot,
    connected: s.bot ? true : !!s.connected,
    host: !s.bot && s.token === room.hostToken,
    seat: i,
  };
}

function stateFor(room, seat) {
  const g = room.game;
  const base = {
    code: room.code,
    mySeat: seat,
    isHost: seat >= 0 && room.seats[seat] && room.seats[seat].token === room.hostToken,
    seats: room.seats.map((s, i) => publicSeat(room, s, i)),
    settings: room.settings,
    chat: room.chat.slice(-30),
    phase: g ? g.phase : 'lobby',
  };
  if (!g) return base;
  base.game = {
    round: g.round,
    totalRounds: g.totalRounds,
    dealer: g.dealer,
    turn: g.turn,
    bids: g.bids,
    highBid: g.highBid,
    bidder: g.bidder,
    trump: g.trump,
    trick: room.displayTrick ? room.displayTrick.cards : g.trick,
    trickWinner: room.displayTrick ? room.displayTrick.winner : null,
    paused: !!room.displayTrick,
    tricksWon: g.tricksWon,
    scores: g.scores,
    handCounts: g.hands.map((h) => h.length),
    hand: seat >= 0 ? g.hands[seat] : [],
    legal: seat >= 0 && !room.displayTrick ? g.legalFor(seat) : [],
    bidOptions: seat >= 0 ? g.bidOptions(seat) : null,
    roundResult: g.roundResult,
    history: g.history,
  };
  return base;
}

function broadcast(room) {
  room.lastActive = Date.now();
  const sockets = io.sockets.adapter.rooms.get(room.code);
  if (!sockets) return;
  for (const sid of sockets) {
    const sock = io.sockets.sockets.get(sid);
    if (!sock) continue;
    const seat = room.seats.findIndex((s) => s && !s.bot && s.socketId === sid);
    sock.emit('state', stateFor(room, seat));
  }
}

function addChat(room, from, text) {
  room.chat.push({ from, text: String(text).slice(0, 200), t: Date.now() });
  if (room.chat.length > 60) room.chat.shift();
}

// Sıradaki koltuk bot ya da uzun süredir yoksa otomatik oyna
function scheduleAuto(room) {
  const g = room.game;
  if (!g || room.displayTrick) return;
  if (!['bidding', 'trump', 'playing'].includes(g.phase)) return;
  const seat = g.turn;
  const s = room.seats[seat];
  if (!s) return;
  let delay;
  if (s.bot) delay = BOT_DELAY;
  else if (!s.connected) delay = Math.max(0, AWAY_TIMEOUT - (Date.now() - (s.awaySince || Date.now())));
  else return;
  const key = `${g.round}-${g.phase}-${seat}-${g.hands[seat].length}-${g.trick.length}`;
  room.autoKey = key;
  later(room, delay, () => {
    if (room.autoKey !== key || room.game !== g) return;
    const cur = room.seats[seat];
    if (!cur || !(cur.bot || !cur.connected) || g.turn !== seat) return;
    try {
      if (g.phase === 'bidding') g.placeBid(seat, bot.chooseBid(g, seat));
      else if (g.phase === 'trump') g.chooseTrump(seat, bot.chooseTrump(g, seat));
      else if (g.phase === 'playing') return doPlay(room, seat, bot.chooseCard(g, seat));
    } catch (e) {
      console.error('bot hatası', e);
      return;
    }
    afterAction(room);
  });
}

function afterAction(room) {
  broadcast(room);
  scheduleAuto(room);
  const g = room.game;
  if (g && g.phase === 'roundover') {
    const r = g.round;
    room.autoKey = null;
    later(room, 15000, () => {
      if (room.game === g && g.phase === 'roundover' && g.round === r) nextRound(room);
    });
  }
}

function doPlay(room, seat, card) {
  const g = room.game;
  const res = g.playCard(seat, card);
  if (res.trickDone) {
    room.displayTrick = g.lastTrick;
    broadcast(room);
    later(room, TRICK_PAUSE, () => {
      room.displayTrick = null;
      afterAction(room);
    });
  } else {
    afterAction(room);
  }
}

function nextRound(room) {
  const g = room.game;
  if (!g || g.phase !== 'roundover') return;
  g.startRound();
  afterAction(room);
}

function startGame(room) {
  room.game = new BatakGame({ rounds: room.settings.rounds });
  room.displayTrick = null;
  room.game.startRound();
  addChat(room, null, 'Oyun başladı! İyi eğlenceler.');
  afterAction(room);
}

io.on('connection', (socket) => {
  let room = null;

  const fail = (msg) => socket.emit('hata', msg);
  const mySeat = () => (room ? room.seats.findIndex((s) => s && !s.bot && s.socketId === socket.id) : -1);
  const isHost = () => {
    const i = mySeat();
    return i >= 0 && room.seats[i].token === room.hostToken;
  };

  socket.on('join', ({ code, name, token } = {}) => {
    if (!token || typeof token !== 'string') return fail('Geçersiz oturum');
    name = cleanName(name);
    if (code) {
      room = rooms.get(String(code).toUpperCase().trim());
      if (!room) return fail('Oda bulunamadı. Kodu kontrol et.');
    } else {
      room = createRoom();
      room.hostToken = token;
    }
    socket.join(room.code);
    let seat = seatOfToken(room, token);
    if (seat >= 0) {
      const s = room.seats[seat];
      s.socketId = socket.id;
      s.connected = true;
      s.awaySince = null;
      s.name = name;
    } else {
      seat = room.seats.findIndex((s) => s === null);
      if (seat < 0) seat = room.seats.findIndex((s) => s && s.bot); // botun yerine geç
      if (seat < 0 && room.game) {
        // oyun sürerken bağlantısı kopmuş birinin yerini alma yok; izleyici ol
      }
      if (seat >= 0) {
        room.seats[seat] = { token, name, bot: false, socketId: socket.id, connected: true };
        addChat(room, null, `${name} masaya oturdu.`);
      }
    }
    if (!room.seats.some((s) => s && !s.bot && s.token === room.hostToken)) {
      // ev sahibi yoksa ilk insan oyuncu ev sahibi olur
      const h = room.seats.find((s) => s && !s.bot);
      if (h) room.hostToken = h.token;
    }
    socket.emit('joined', { code: room.code, seat });
    afterAction(room);
  });

  socket.on('addBot', ({ seat } = {}) => {
    if (!room || !isHost() || room.seats[seat] !== null) return;
    const used = room.seats.filter(Boolean).map((s) => s.name);
    const name = BOT_NAMES.find((n) => !used.includes(n)) || 'Bot';
    room.seats[seat] = { bot: true, name };
    afterAction(room);
  });

  socket.on('fillBots', () => {
    if (!room || !isHost()) return;
    room.seats.forEach((s, i) => {
      if (s === null) {
        const used = room.seats.filter(Boolean).map((x) => x.name);
        room.seats[i] = { bot: true, name: BOT_NAMES.find((n) => !used.includes(n)) || 'Bot' };
      }
    });
    afterAction(room);
  });

  socket.on('kick', ({ seat } = {}) => {
    if (!room || !isHost() || room.game) return;
    const s = room.seats[seat];
    if (!s || seat === mySeat()) return;
    if (!s.bot && s.socketId) io.sockets.sockets.get(s.socketId)?.emit('hata', 'Ev sahibi seni masadan çıkardı.');
    room.seats[seat] = null;
    afterAction(room);
  });

  socket.on('settings', ({ rounds } = {}) => {
    if (!room || !isHost() || room.game) return;
    const r = Number(rounds);
    if ([1, 3, 5, 10, 15, 20].includes(r)) room.settings.rounds = r;
    afterAction(room);
  });

  socket.on('start', () => {
    if (!room || !isHost()) return;
    if (room.seats.some((s) => s === null)) return fail('4 koltuk dolmadan başlayamazsın. Boş yerlere bot ekleyebilirsin.');
    if (room.game && room.game.phase !== 'gameover') return;
    startGame(room);
  });

  socket.on('backToLobby', () => {
    if (!room || !isHost() || !room.game || room.game.phase !== 'gameover') return;
    room.game = null;
    afterAction(room);
  });

  socket.on('bid', ({ value } = {}) => {
    if (!room || !room.game) return;
    try {
      room.game.placeBid(mySeat(), value);
      afterAction(room);
    } catch (e) {
      fail(e.message);
    }
  });

  socket.on('trump', ({ suit } = {}) => {
    if (!room || !room.game) return;
    try {
      room.game.chooseTrump(mySeat(), suit);
      afterAction(room);
    } catch (e) {
      fail(e.message);
    }
  });

  socket.on('play', ({ card } = {}) => {
    if (!room || !room.game || room.displayTrick) return;
    try {
      doPlay(room, mySeat(), String(card));
    } catch (e) {
      fail(e.message);
    }
  });

  socket.on('next', () => {
    if (!room || !room.game) return;
    if (mySeat() < 0) return;
    nextRound(room);
  });

  socket.on('chat', ({ text } = {}) => {
    if (!room) return;
    const i = mySeat();
    if (i < 0 || !text || !String(text).trim()) return;
    addChat(room, room.seats[i].name, String(text).trim());
    broadcast(room);
  });

  socket.on('leave', () => {
    if (!room) return;
    const i = mySeat();
    if (i >= 0) {
      const name = room.seats[i].name;
      if (room.game) {
        room.seats[i] = { bot: true, name: name + ' (bot)' };
      } else {
        room.seats[i] = null;
      }
      addChat(room, null, `${name} masadan kalktı.`);
    }
    socket.leave(room.code);
    const r = room;
    room = null;
    afterAction(r);
  });

  socket.on('disconnect', () => {
    if (!room) return;
    const i = mySeat();
    if (i >= 0) {
      const s = room.seats[i];
      s.connected = false;
      s.awaySince = Date.now();
      if (!room.game) {
        // lobideyken 60 sn içinde dönmezse koltuğu boşalt
        const token = s.token;
        const r = room;
        later(r, 60000, () => {
          const j = seatOfToken(r, token);
          if (j >= 0 && !r.seats[j].connected && !r.game) {
            r.seats[j] = null;
            afterAction(r);
          }
        });
      }
    }
    afterAction(room);
  });
});

// Boş odaları temizle
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyone = room.seats.some((s) => s && !s.bot && s.connected);
    if (!anyone && now - room.lastActive > 60 * 60 * 1000) {
      room.timers.forEach(clearTimeout);
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000).unref();

server.listen(PORT, () => console.log(`Batak sunucusu http://localhost:${PORT} adresinde çalışıyor`));
