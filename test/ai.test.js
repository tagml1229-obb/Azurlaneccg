'use strict';
// 실행: node test/ai.test.js — AI가 무작위 플레이어를 이기는지, AI끼리 게임이 끝나는지
const assert = require('assert');
const { Game } = require('../server/engine');
const { chooseAction } = require('../server/ai');
const { FACTIONS } = require('../shared/cards');
const { validateDeck, buildStarterDeck } = require('../shared/deck');

const f = Object.keys(FACTIONS);
const MAINS = f.filter((k) => FACTIONS[k].tier === 'main');
function randomAction(g) {
  const v = g.view(g.current);
  const acts = [];
  for (const h of v.hand) if (h.playable) acts.push({ type: 'play', handId: h.id, target: h.targets && h.targets[0] });
  for (const [uid, a] of Object.entries(v.actions)) {
    if (a.canMove) acts.push({ type: 'move', uid });
    for (const target of a.targets) acts.push({ type: 'attack', uid, target });
  }
  return acts.length && Math.random() < 0.85 ? acts[Math.floor(Math.random() * acts.length)] : { type: 'end' };
}

function play(n, bots) {
  const res = { ai: 0, other: 0, draw: 0, ms: 0, steps: 0 };
  for (let s = 0; s < n; s++) {
    const decks = [0, 1].map(() => { const m = MAINS[Math.floor(Math.random() * MAINS.length)]; let a; do a = f[Math.floor(Math.random() * 8)]; while (a === m); return validateDeck(buildStarterDeck(m, a)).list; });
    const g = new Game({ decks, names: ['A', 'B'] });
    for (const i of [0, 1]) g.apply(i, bots[i] ? chooseAction(g, i) : { type: 'mulligan', handIds: [] });
    let steps = 0;
    while (g.winner === null && steps < 4000) {
      const t = Date.now();
      const a = bots[g.current] ? chooseAction(g, g.current) : randomAction(g);
      res.ms = Math.max(res.ms, Date.now() - t);
      g.apply(g.current, a);
      steps++;
    }
    assert.ok(g.winner !== null, '게임이 끝나지 않음');
    res.steps += steps;
    if (g.winner === -1) res.draw++; else if (bots[g.winner] && !bots[1 - g.winner]) res.ai++; else res.other++;
  }
  return res;
}

const N = Number(process.env.AI_GAMES) || 30;
const r1 = play(N, [true, false]);
console.log(`AI vs 무작위 ${N}판: AI ${r1.ai}승 / 무작위 ${r1.other}승 / 무 ${r1.draw} (한 수 최대 ${r1.ms}ms)`);
assert.ok(r1.ai >= N * 0.8, 'AI가 무작위 플레이어를 충분히 이기지 못함');
const r2 = play(20, [true, true]);
console.log(`AI vs AI 20판 정상 종료 (한 수 최대 ${r2.ms}ms, 평균 ${(r2.steps / 20).toFixed(0)}수)`);
