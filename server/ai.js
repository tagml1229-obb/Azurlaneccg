'use strict';
// 연습용 AI. 가능한 행동을 하나씩 복제된 게임에서 시뮬레이션해 보고,
// 판세 점수가 가장 많이 오르는 행동을 고른다(탐욕적 탐색). 더 좋아지는 게 없으면 턴 종료.
const { Game } = require('./engine');
const { CARDS } = require('../shared/cards');

function cloneGame(g, p) {
  const c = Object.create(Game.prototype);
  const data = structuredClone({ players: g.players, front: g.front });
  Object.assign(c, {
    rng: Math.random, seq: g.seq, first: g.first, current: g.current,
    turnNumber: g.turnNumber, winner: g.winner, log: [], phase: g.phase, mulliganDone: [...g.mulliganDone],
    players: data.players, front: data.front,
  });
  c.players[1 - p].secrets = []; // 상대 대응 카드는 모르는 것으로 한다
  return c;
}

function unitValue(u) {
  let v = u.atk * 1.2 + u.hp;
  if (u.kw.includes('엄호')) v += 1;
  if (u.kw.includes('방공')) v += 0.8;
  if (u.kw.includes('방벽')) v += 1 + u.atk * 0.3;
  if (u.kw.includes('연격')) v += u.atk * 0.6;
  if (u.kw.includes('정밀')) v += 0.8;
  if (u.type === 'BB' || u.type === 'CV') v += 1.5;
  v -= u.op * 0.4; // 운용 코스트가 낮을수록 굴리기 쉽다
  const on = CARDS[u.cardId].on;
  for (const k of ['turnStart', 'turnEnd', 'attack', 'kill', 'damaged', 'allyDeploy', 'tactic', 'move']) if (on[k]) v += 1.5;
  if (u.stunned) v *= 0.7;
  return Math.max(0.5, v);
}

// 엄호로 보호받는 함선 수 ('F' = 기함은 따로 계산)
function coverBonus(arr) {
  let n = 0;
  arr.forEach((u, i) => {
    if (u === 'F' || u.kw.includes('엄호')) return;
    if ([arr[i - 1], arr[i + 1]].some((x) => x && x !== 'F' && x.kw.includes('엄호'))) n++;
  });
  return n;
}
const flagCovered = (lane) => {
  const i = lane.indexOf('F');
  return [lane[i - 1], lane[i + 1]].some((x) => x && x.kw.includes('엄호'));
};

const hpScore = (h) => h * 1.5 + Math.min(h, 10) * 1.2;

function evaluate(g, p) {
  if (g.winner === p) return 1e6;
  if (g.winner === 1 - p) return -1e6;
  if (g.winner === -1) return -1e5;
  const me = g.players[p], op = g.players[1 - p];
  let s = hpScore(me.hp) - hpScore(op.hp);
  for (const u of g.unitsOf(p)) s += unitValue(u);
  for (const u of g.unitsOf(1 - p)) s -= unitValue(u) * 1.1;
  if (g.front.owner === p) s += 2 + g.front.units.length * 0.5;
  else if (g.front.owner === 1 - p) s -= 2;
  const lane = g.rearLane(p);
  s += coverBonus(lane) * 1.2;
  if (flagCovered(lane)) s += Math.max(2, 12 - me.hp * 0.4); // 기함 엄호
  for (const u of g.unitsOf(p)) s += u.equips.length * 0.3;
  if (g.front.owner === p) s += coverBonus(g.front.units) * 1.2;
  s += me.hand.filter((h) => h.cardId !== 'supply').length * 1.5;
  s += me.maxFuel * 1.2 + me.secrets.length * 3 + me.fuel * 0.05;
  return s;
}

function legalActions(g, p) {
  const v = g.view(p);
  const acts = [];
  for (const h of v.hand) {
    if (!h.playable) continue;
    const c = CARDS[h.cardId];
    const targets = h.targets && h.targets.length ? h.targets : [undefined];
    const positions = c.kind === 'ship' ? [...Array(g.players[p].rear.length + 2).keys()] : [undefined]; // 기함 포함 줄 기준
    for (const target of targets) for (const pos of positions) acts.push({ type: 'play', handId: h.id, target, pos });
  }
  for (const [uid, a] of Object.entries(v.actions)) {
    if (a.canMove) for (let pos = 0; pos <= g.front.units.length; pos++) acts.push({ type: 'move', uid, pos });
    for (const target of a.targets) acts.push({ type: 'attack', uid, target });
  }
  return acts;
}

// 멀리건: 비싼 카드와 함선이 없으면 쓸모없는 카드(장비)는 바꾼다. 싼 함선은 남긴다.
function chooseMulligan(g, p) {
  const hand = g.players[p].hand;
  const cheapShips = hand.filter((h) => CARDS[h.cardId].kind === 'ship' && CARDS[h.cardId].cost <= 3).length;
  const out = hand.filter((h) => {
    const c = CARDS[h.cardId];
    if (c.kind === 'ship') return c.cost >= 5;
    if (c.kind === 'equip') return cheapShips === 0 || c.cost >= 3;
    return c.cost >= 4;
  });
  return { type: 'mulligan', handIds: out.map((h) => h.id) };
}

/** 현재 플레이어(p)가 할 다음 행동 하나를 고른다. */
function chooseAction(g, p) {
  if (g.phase === 'mulligan') return chooseMulligan(g, p);
  const base = evaluate(g, p);
  let best = { type: 'end' }, bestScore = base + 0.3; // 행동할 가치가 약간은 있어야 함
  for (const a of legalActions(g, p)) {
    let total = 0;
    // 무작위 효과가 있는 카드는 몇 번 굴려서 평균
    const tries = a.type === 'play' && /random|Rand|randomOther/.test(JSON.stringify(CARDS[g.players[p].hand.find((h) => h.id === a.handId).cardId])) ? 3 : 1;
    try {
      for (let i = 0; i < tries; i++) {
        const c = cloneGame(g, p);
        c.apply(p, a);
        total += evaluate(c, p);
      }
    } catch { continue; }
    const score = total / tries;
    if (score > bestScore) { bestScore = score; best = a; }
  }
  return best;
}

module.exports = { chooseAction, evaluate };
