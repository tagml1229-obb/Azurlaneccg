'use strict';
// 실행: npm test
const assert = require('assert');
const { Game, RuleError } = require('../server/engine');
const { FACTIONS, CARDS } = require('../shared/cards');
const { validateDeck, buildStarterDeck } = require('../shared/deck');

function seeded(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// 1) 모든 진영 조합의 스타터 덱이 규칙을 통과하는지
const factions = Object.keys(FACTIONS);
for (const m of factions) for (const a of factions) {
  if (m === a) continue;
  const r = validateDeck(buildStarterDeck(m, a), 'standard');
  assert.ok(r.ok, `${m}+${a}: ${r.errors.join(', ')}`);
}
console.log('✓ 스타터 덱 56종 모두 유효');

// 2) 덱 규칙 위반 감지
{
  const d = buildStarterDeck('eu', 'rn');
  d.cards.eu_enterprise = 2;
  assert.ok(!validateDeck(d).ok, 'UR 2장은 불가');
}
console.log('✓ 덱 규칙 위반 감지');

// 3) 기본 전투 규칙
function setup() {
  const g = new Game({ decks: [Array(40).fill('mb_z1'), Array(40).fill('mb_z1')], names: ['A', 'B'], rng: seeded(1), first: 0 });
  return g;
}
{
  const g = setup();
  const p0 = g.players[0];
  assert.strictEqual(p0.hand.length, 5); // 4 + 첫 턴 드로우
  assert.strictEqual(g.players[1].hand.length, 6); // 5 + 추가보급
  assert.ok(g.players[1].hand.some((h) => h.cardId === 'supply'));
  // 직접 배치해서 반격 테스트
  const a = g.makeUnit('mb_hipper', 0); a.summoned = false; p0.rear.push(a); // CL 4/4
  const b = g.makeUnit('mb_z23', 1); g.front.units.push(b); g.front.owner = 1; // DD 2/3
  p0.fuel = 5;
  assert.deepStrictEqual(g.attackTargets(0, a), [b.uid]); // 사거리 1: 전선만
  g.apply(0, { type: 'attack', uid: a.uid, target: b.uid });
  assert.strictEqual(a.hp, 2); assert.strictEqual(g.front.units.length, 0); assert.strictEqual(g.front.owner, null);

  // 항모 + 방공 + 엄호
  const cv = g.makeUnit('eu_lexington', 0); cv.summoned = false; p0.rear.push(cv);
  const cover = g.makeUnit('mb_hipper', 1); const aa = g.makeUnit('mb_leipzig', 1); const plain = g.makeUnit('mb_z1', 1);
  g.players[1].rear.push(cover, plain, aa); // plain은 엄호에 보호됨
  const dd = g.makeUnit('mb_z1', 0); dd.summoned = false; g.front.units.push(dd); g.front.owner = 0;
  const ddT = g.attackTargets(0, dd);
  assert.ok(ddT.includes(cover.uid) && !ddT.includes(plain.uid) && ddT.includes('f1'), '엄호');
  assert.deepStrictEqual(g.attackTargets(0, cv), [aa.uid], '방공');
  const hpBefore = cv.hp;
  g.apply(0, { type: 'attack', uid: cv.uid, target: aa.uid });
  assert.strictEqual(cv.hp, hpBefore - 3, '방공 반격');
}
console.log('✓ 반격 / 엄호 / 방공');

// 4) 무작위 대전 퍼징
function legalActions(g) {
  const p = g.current;
  const v = g.view(p);
  const acts = [{ type: 'end' }];
  for (const h of v.hand) {
    if (!h.playable) continue;
    const t = h.targets && h.targets.length ? h.targets : [undefined];
    for (const target of t) acts.push({ type: 'play', handId: h.id, target, pos: Math.floor(g.rng() * 5) });
  }
  for (const [uid, a] of Object.entries(v.actions)) {
    if (a.canMove) acts.push({ type: 'move', uid, pos: 0 });
    for (const target of a.targets) acts.push({ type: 'attack', uid, target });
  }
  return acts;
}

let games = 0, turns = 0;
const wins = { 0: 0, 1: 0, '-1': 0 };
for (let s = 1; s <= 600; s++) {
  const rng = seeded(s);
  const f = factions;
  const m0 = f[s % 8], a0 = f[(s + 3) % 8], m1 = f[(s * 7) % 8], a1 = f[(s * 7 + 1) % 8];
  const decks = [buildStarterDeck(m0, a0), buildStarterDeck(m1, a1)].map((d) => validateDeck(d).list);
  const g = new Game({ decks, names: ['A', 'B'], rng });
  let steps = 0;
  while (g.winner === null && steps < 3000) {
    const acts = legalActions(g);
    // 턴 종료는 낮은 확률로
    const nonEnd = acts.slice(1);
    const act = nonEnd.length && rng() < 0.85 ? nonEnd[Math.floor(rng() * nonEnd.length)] : acts[0];
    try { g.apply(g.current, act); } catch (e) {
      if (e instanceof RuleError) throw new Error(`seed ${s}: 합법이라던 행동이 거부됨 ${JSON.stringify(act)}: ${e.message}`);
      throw e;
    }
    // 불변식
    for (const pl of g.players) {
      assert.ok(pl.rear.length <= 4, '후방 4척 초과');
      assert.ok(pl.hand.length <= 10, '손패 10장 초과');
      assert.ok(pl.fuel >= 0, '연료 음수');
    }
    assert.ok(g.front.units.length <= 5, '전선 5척 초과');
    assert.ok(g.front.units.length === 0 ? g.front.owner === null : g.front.units.every((u) => u.owner === g.front.owner), '전선 소유');
    assert.ok(g.allUnits().every((u) => u.hp > 0), '죽은 함선이 남음');
    steps++;
  }
  assert.ok(g.winner !== null, `seed ${s}: 게임이 끝나지 않음`);
  games++; turns += g.turnNumber; wins[g.winner === -1 ? -1 : g.winner === g.first ? 0 : 1]++;
}
console.log(`✓ 무작위 대전 ${games}판 완료 (평균 ${(turns / games).toFixed(1)}턴, 선공 승 ${wins[0]} / 후공 승 ${wins[1]} / 무 ${wins[-1]})`);
console.log(`  카드 ${Object.values(CARDS).filter((c) => !c.token).length}종`);
