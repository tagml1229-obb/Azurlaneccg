'use strict';
// 진영 밸런스 시뮬레이션: AI끼리 메인 진영별로 맞붙여 승률을 본다.
// 실행: npm run simulate            (조합당 40판)
//       npm run simulate -- 100     (조합당 100판)
const { Game } = require('../server/engine');
const { chooseAction } = require('../server/ai');
const { FACTIONS } = require('../shared/cards');
const { validateDeck, buildStarterDeck, MAIN_FACTIONS } = require('../shared/deck');

const N = Number(process.argv[2]) || 40;
const factions = Object.keys(FACTIONS);
const randomAlly = (m) => { let a; do a = factions[Math.floor(Math.random() * factions.length)]; while (a === m); return a; };

function play(m0, m1) {
  const decks = [m0, m1].map((m) => validateDeck(buildStarterDeck(m, randomAlly(m))).list);
  const g = new Game({ decks, names: [m0, m1] });
  for (const i of [0, 1]) g.apply(i, chooseAction(g, i));
  for (let steps = 0; g.winner === null && steps < 3000; steps++) g.apply(g.current, chooseAction(g, g.current));
  return { winner: g.winner, first: g.first, turns: g.turnNumber };
}

const stat = {};
for (const f of MAIN_FACTIONS) stat[f] = { w: 0, n: 0 };
const vs = {};
let firstWins = 0, games = 0, turns = 0;
const t0 = Date.now();
for (const a of MAIN_FACTIONS) for (const b of MAIN_FACTIONS) {
  if (a >= b) continue;
  let aw = 0;
  for (let i = 0; i < N; i++) {
    const [x, y] = i % 2 ? [a, b] : [b, a]; // 좌석을 번갈아
    const r = play(x, y);
    games++; turns += r.turns;
    if (r.winner === -1) continue;
    if (r.winner === r.first) firstWins++;
    const win = r.winner === 0 ? x : y;
    if (win === a) aw++;
    stat[win].w++;
  }
  stat[a].n += N; stat[b].n += N;
  vs[`${a}-${b}`] = aw / N;
}
console.log(`AI 대 AI ${games}판 (${((Date.now() - t0) / 1000).toFixed(1)}초, 평균 ${(turns / games).toFixed(1)}턴)\n`);
console.log('진영별 승률');
for (const f of MAIN_FACTIONS) console.log(`  ${FACTIONS[f].name.padEnd(9)} ${(100 * stat[f].w / stat[f].n).toFixed(0).padStart(3)}%`);
console.log('\n맞대결 (왼쪽 진영 승률)');
for (const [k, v] of Object.entries(vs)) {
  const [a, b] = k.split('-');
  console.log(`  ${FACTIONS[a].name} vs ${FACTIONS[b].name}: ${(100 * v).toFixed(0)}%`);
}
console.log(`\n선공 승률 ${(100 * firstWins / games).toFixed(0)}%`);
