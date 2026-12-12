'use strict';
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Game, RuleError } = require('./engine');
const { validateDeck, buildStarterDeck, MODES, MAIN_FACTIONS } = require('../shared/deck');
const { FACTIONS } = require('../shared/cards');
const { chooseAction } = require('./ai');

// 카드를 냈으면 화면에 카드가 보일 시간을 더 준다
const botDelay = (last) => (last === 'play' ? 1900 : last === 'attack' ? 1300 : 1000);

const PORT = Number(process.env.PORT) || 3000;
const TURN_MS = Number(process.env.TURN_SECONDS || 90) * 1000;
const RECONNECT_MS = 60 * 1000;

const app = express();
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));
app.get('/healthz', (_req, res) => res.send('ok'));

const server = http.createServer(app);
const io = new Server(server);

/** @type {Map<string, Room>} */
const rooms = new Map();
let quickRoom = null; // 빠른 대전 대기 중인 방 코드

function newCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length: 5 }, () => chars[crypto.randomInt(chars.length)]).join('');
  while (rooms.has(code));
  return code;
}

function cleanName(name) {
  return String(name || '').trim().slice(0, 16) || '지휘관';
}

class Room {
  constructor(mode, isPublic) {
    this.code = newCode();
    this.mode = MODES[mode] ? mode : 'standard';
    this.isPublic = isPublic;
    this.seats = []; // { name, token, socketId, deckList, connected, dropTimer }
    this.game = null;
    this.timer = null;
    this.deadline = null;
    this.turnKey = null;
    this.rematch = new Set();
    rooms.set(this.code, this);
  }

  seatOf(socketId) { return this.seats.findIndex((s) => s.socketId === socketId); }

  start() {
    this.rematch.clear();
    for (const s of this.seats) if (s.bot) Object.assign(s, makeBot());
    this.game = new Game({ decks: this.seats.map((s) => s.deckList), names: this.seats.map((s) => s.name) });
    this.turnKey = null;
    this.sync();
  }

  resetTimer() {
    clearTimeout(this.timer);
    this.timer = null;
    this.deadline = null;
    if (!this.game || this.game.winner !== null || this.practice) return;
    this.deadline = Date.now() + TURN_MS;
    this.timer = setTimeout(() => {
      const g = this.game;
      if (!g || g.winner !== null) return;
      if (g.phase === 'mulligan') {
        [0, 1].forEach((i) => { if (!g.mulliganDone[i]) g.apply(i, { type: 'mulligan', handIds: [] }); });
      } else {
        g.addLog(`${g.name(g.current)}의 시간이 다 되었다.`);
        g.endTurn();
      }
      this.sync();
    }, TURN_MS);
  }

  sync() {
    if (this.game) {
      const key = `${this.game.phase}:${this.game.turnNumber}:${this.game.winner}`;
      if (key !== this.turnKey) { this.turnKey = key; this.resetTimer(); }
    }
    this.seats.forEach((s, i) => {
      if (!s.socketId) return;
      io.to(s.socketId).emit('state', {
        room: {
          code: this.code, mode: this.mode, modeName: MODES[this.mode].name, isPublic: this.isPublic,
          seats: this.seats.map((x) => ({ name: x.name, connected: x.connected })),
          rematch: [...this.rematch],
        },
        game: this.game ? this.game.view(i) : null,
        deadline: this.deadline,
        serverNow: Date.now(),
      });
    });
    this.runBot();
  }

  // AI 차례면 잠깐 쉬었다가 한 수씩 둔다 (사람이 볼 수 있게)
  runBot() {
    if (this.botTimer || !this.game || this.game.winner !== null) return;
    const g = this.game;
    if (g.phase === 'mulligan') {
      // 멀리건은 바로 처리
      this.seats.forEach((st, i) => { if (st.bot && !g.mulliganDone[i]) g.apply(i, chooseAction(g, i)); });
      if (g.phase !== 'mulligan') this.sync();
      return;
    }
    const p = this.game.current;
    if (!this.seats[p] || !this.seats[p].bot) return;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (!rooms.has(this.code) || !this.game || this.game.winner !== null || this.game.current !== p) return;
      try {
        const a = chooseAction(this.game, p);
        this.lastBot = a.type;
        this.game.apply(p, a);
      } catch (err) {
        console.error('AI 오류:', err);
        this.game.apply(p, { type: 'end' });
      }
      this.sync();
    }, botDelay(this.lastBot));
  }

  destroy() {
    clearTimeout(this.timer);
    clearTimeout(this.botTimer);
    this.seats.forEach((s) => clearTimeout(s.dropTimer));
    rooms.delete(this.code);
    if (quickRoom === this.code) quickRoom = null;
  }
}

function makeBot() {
  const fs = Object.keys(FACTIONS);
  const main = MAIN_FACTIONS[crypto.randomInt(MAIN_FACTIONS.length)];
  let ally;
  do ally = fs[crypto.randomInt(fs.length)]; while (ally === main);
  return {
    name: `AI · ${FACTIONS[main].name}`, bot: true, token: null, socketId: null, connected: true, dropTimer: null,
    deckList: validateDeck(buildStarterDeck(main, ally), 'unlimited').list,
  };
}

const humansGone = (room) => room.seats.every((s) => s.bot || !s.connected);

function addSeat(room, socket, name, deckList) {
  const token = crypto.randomBytes(16).toString('hex');
  room.seats.push({ name: cleanName(name), token, socketId: socket.id, deckList, connected: true, dropTimer: null });
  socket.data.room = room.code;
  socket.join(room.code);
  return { token, seat: room.seats.length - 1 };
}

function leaveCurrent(socket) {
  const room = rooms.get(socket.data.room);
  socket.data.room = null;
  if (!room) return;
  const i = room.seatOf(socket.id);
  if (i < 0) return;
  socket.leave(room.code);
  if (!room.game) {
    room.seats.splice(i, 1);
    if (!room.seats.length) room.destroy(); else room.sync();
    return;
  }
  if (room.game.winner === null) {
    room.game.apply(i, { type: 'concede' });
  }
  room.seats[i].socketId = null;
  room.seats[i].connected = false;
  room.sync();
  if (humansGone(room)) room.destroy();
}

io.on('connection', (socket) => {
  const checkDeck = (deck, mode) => {
    const r = validateDeck(deck, mode);
    return r.ok ? { list: r.list } : { error: r.errors[0] };
  };

  socket.on('room:create', ({ name, deck, mode } = {}, cb = () => {}) => {
    leaveCurrent(socket);
    const room = new Room(mode, false);
    const d = checkDeck(deck, room.mode);
    if (d.error) { room.destroy(); return cb({ error: d.error }); }
    const seat = addSeat(room, socket, name, d.list);
    cb({ ok: true, code: room.code, ...seat });
    room.sync();
  });

  socket.on('room:join', ({ code, name, deck } = {}, cb = () => {}) => {
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return cb({ error: '방을 찾을 수 없습니다.' });
    if (room.seats.length >= 2 || room.game) return cb({ error: '이미 가득 찬 방입니다.' });
    const d = checkDeck(deck, room.mode);
    if (d.error) return cb({ error: d.error });
    leaveCurrent(socket);
    const seat = addSeat(room, socket, name, d.list);
    cb({ ok: true, code: room.code, ...seat });
    room.start();
  });

  socket.on('room:quick', ({ name, deck } = {}, cb = () => {}) => {
    const d = checkDeck(deck, 'standard');
    if (d.error) return cb({ error: d.error });
    leaveCurrent(socket);
    let room = quickRoom && rooms.get(quickRoom);
    if (room && room.seats.length === 1 && !room.game) {
      quickRoom = null;
      const seat = addSeat(room, socket, name, d.list);
      cb({ ok: true, code: room.code, ...seat });
      room.start();
    } else {
      room = new Room('standard', true);
      quickRoom = room.code;
      const seat = addSeat(room, socket, name, d.list);
      cb({ ok: true, code: room.code, ...seat });
      room.sync();
    }
  });

  socket.on('room:practice', ({ name, deck } = {}, cb = () => {}) => {
    const d = checkDeck(deck, 'unlimited');
    if (d.error) return cb({ error: d.error });
    leaveCurrent(socket);
    const room = new Room('unlimited', false);
    room.practice = true;
    const seat = addSeat(room, socket, name, d.list);
    room.seats.push(makeBot());
    cb({ ok: true, code: room.code, ...seat });
    room.start();
  });

  socket.on('room:rejoin', ({ code, token } = {}, cb = () => {}) => {
    const room = rooms.get(code);
    const i = room ? room.seats.findIndex((s) => s.token === token) : -1;
    if (i < 0) return cb({ error: '다시 접속할 방이 없습니다.' });
    const seat = room.seats[i];
    clearTimeout(seat.dropTimer);
    seat.socketId = socket.id;
    seat.connected = true;
    socket.data.room = room.code;
    socket.join(room.code);
    cb({ ok: true, code: room.code, seat: i, token });
    room.sync();
  });

  socket.on('room:leave', (_ = {}, cb = () => {}) => { leaveCurrent(socket); cb({ ok: true }); });

  socket.on('game:action', (action, cb = () => {}) => {
    const room = rooms.get(socket.data.room);
    if (!room || !room.game) return cb({ error: '진행 중인 게임이 없습니다.' });
    const i = room.seatOf(socket.id);
    if (i < 0) return cb({ error: '플레이어가 아닙니다.' });
    try {
      room.game.apply(i, action);
    } catch (err) {
      if (err instanceof RuleError) return cb({ error: err.message });
      console.error(err);
      return cb({ error: '서버 오류가 발생했습니다.' });
    }
    cb({ ok: true });
    room.sync();
  });

  socket.on('game:rematch', (_ = {}, cb = () => {}) => {
    const room = rooms.get(socket.data.room);
    if (!room || !room.game || room.game.winner === null) return cb({ error: '아직 게임이 끝나지 않았습니다.' });
    const i = room.seatOf(socket.id);
    if (i < 0) return cb({ error: '플레이어가 아닙니다.' });
    if (room.seats.some((s) => !s.connected)) return cb({ error: '상대가 나갔습니다.' });
    room.rematch.add(i);
    room.seats.forEach((s, k) => s.bot && room.rematch.add(k));
    cb({ ok: true });
    if (room.rematch.size === 2) room.start(); else room.sync();
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.room);
    if (!room) return;
    const i = room.seatOf(socket.id);
    if (i < 0) return;
    const seat = room.seats[i];
    if (!room.game) { leaveCurrent(socket); return; }
    seat.connected = false;
    seat.socketId = null;
    room.sync();
    seat.dropTimer = setTimeout(() => {
      if (seat.connected) return;
      if (room.game && room.game.winner === null) {
        room.game.addLog(`${seat.name}의 연결이 끊어졌다.`);
        room.game.apply(i, { type: 'concede' });
        room.sync();
      }
      if (humansGone(room)) room.destroy();
    }, RECONNECT_MS);
  });
});

// ───────── 접속 현황 ─────────
let peakOnline = 0;
const startedAt = Date.now();
function stats() {
  let pvp = 0, ai = 0;
  for (const r of rooms.values()) {
    if (!r.game || r.game.winner !== null) continue;
    if (r.practice || r.seats.some((x) => x.bot)) ai++; else pvp++;
  }
  const online = io.engine.clientsCount;
  peakOnline = Math.max(peakOnline, online);
  const q = quickRoom && rooms.get(quickRoom);
  return { online, pvpGames: pvp, aiGames: ai, quickWaiting: q && !q.game ? 1 : 0, peakOnline, uptimeMin: Math.round((Date.now() - startedAt) / 60000) };
}
app.get('/stats', (_req, res) => res.json(stats()));
// 바뀌었을 때만 모두에게 알린다 (2초마다 확인)
let lastStats = '';
setInterval(() => {
  const st = stats();
  const key = JSON.stringify([st.online, st.pvpGames, st.aiGames, st.quickWaiting]);
  if (key !== lastStats) { lastStats = key; io.emit('stats', st); }
}, 2000);
io.on('connection', (socket) => socket.emit('stats', stats()));

server.listen(PORT, () => {
  console.log(`벽람항로 CCG 서버: http://localhost:${PORT}`);
});
