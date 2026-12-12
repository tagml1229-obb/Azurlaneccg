'use strict';
// 실행: npm test
const assert = require('assert');
const { Game, RuleError } = require('../server/engine');
const { FACTIONS, CARDS } = require('../shared/cards');
const { validateDeck, buildStarterDeck } = require('../shared/deck');

function seeded(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// 1) 메인 진영 × 모든 동맹 조합의 스타터 덱이 규칙을 통과하는지, 서브 진영 메인은 거부되는지
const factions = Object.keys(FACTIONS);
const mains = factions.filter((k) => FACTIONS[k].tier === 'main');
assert.deepStrictEqual(mains.sort(), ['eu', 'mb', 'rn', 'se']);
let combos = 0;
for (const m of factions) for (const a of factions) {
  if (m === a) continue;
  const r = validateDeck(buildStarterDeck(m, a), 'unlimited');
  if (FACTIONS[m].tier === 'main') { assert.ok(r.ok, `${m}+${a}: ${r.errors.join(', ')}`); combos++; }
  else assert.ok(!r.ok && r.errors.some((e) => e.includes('서브 진영')), `${m}(서브)+${a}는 거부돼야 함`);
}
for (const m of mains) for (const a of factions) if (m !== a) assert.ok(validateDeck(buildStarterDeck(m, a), 'standard').ok);
console.log(`✓ 메인 진영 스타터 덱 ${combos}종 유효, 서브 진영 메인은 거부`);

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
  g.apply(0, { type: 'mulligan', handIds: [] });
  g.apply(1, { type: 'mulligan', handIds: [] });
  return g;
}
{
  const g = setup();
  const p0 = g.players[0];
  assert.strictEqual(p0.hand.length, 5); // 4 + 첫 턴 드로우
  assert.strictEqual(g.players[1].hand.length, 6); // 5 + 추가보급
  assert.ok(g.players[1].hand.some((h) => h.cardId === 'supply'));
  // 직접 배치해서 반격 테스트
  const a = g.makeUnit('mb_hipper', 0); a.summoned = false; p0.rear.push(a); a.atk = 4; a.hp = a.maxHp = 4; // CL 4/4
  const b = g.makeUnit('mb_z1', 1); g.front.units.push(b); g.front.owner = 1; b.atk = 2; b.hp = b.maxHp = 3; // DD 2/3
  p0.fuel = 5;
  assert.deepStrictEqual(g.attackTargets(0, a), [b.uid]); // 사거리 1: 전선만
  g.apply(0, { type: 'attack', uid: a.uid, target: b.uid });
  assert.strictEqual(a.hp, 2); assert.strictEqual(g.front.units.length, 0); assert.strictEqual(g.front.owner, null);

  // 항모 + 방공 + 엄호
  const cv = g.makeUnit('eu_lexington', 0); cv.summoned = false; p0.rear.push(cv);
  const cover = g.makeUnit('mb_hipper', 1); const aa = g.makeUnit('mb_leipzig', 1); aa.atk = 3; aa.hp = aa.maxHp = 9; const plain = g.makeUnit('mb_z1', 1);
  g.players[1].rear.push(cover, plain, aa); // plain은 엄호에 보호됨
  const dd = g.makeUnit('mb_z1', 0); dd.summoned = false; g.front.units.push(dd); g.front.owner = 0;
  const ddT = g.attackTargets(0, dd);
  assert.ok(ddT.includes(cover.uid) && !ddT.includes(plain.uid) && !ddT.includes('f1'), '엄호 (첫 칸 엄호가 기함도 보호)');
  assert.deepStrictEqual(g.attackTargets(0, cv), [aa.uid], '방공');
  const hpBefore = cv.hp;
  g.apply(0, { type: 'attack', uid: cv.uid, target: aa.uid });
  assert.strictEqual(cv.hp, hpBefore - 3, '방공 반격');
}
// 엄호: 기함 보호, '유닛 엄호 엄호 유닛'이면 가운데 둘만 공격 가능
{
  const g = setup();
  const atk = g.makeUnit('mb_z1', 0); atk.summoned = false; g.front.units.push(atk); g.front.owner = 0; // 전선 → 적 후방
  const [u1, c1, c2, u2] = ['mb_z1', 'mb_hipper', 'mb_hipper', 'mb_z1'].map((id) => g.makeUnit(id, 1));
  g.players[1].rear.push(u1, c1, c2, u2);
  // 기함 옆(첫 칸)이 엄호가 아니면 기함 공격 가능
  assert.deepStrictEqual(g.attackTargets(0, atk).sort(), [c1.uid, c2.uid, 'f1'].sort(), '유닛 엄호 엄호 유닛');
  // 기함 바로 옆이 엄호면 기함은 보호
  g.players[1].rear = [c1, u1];
  assert.deepStrictEqual(g.attackTargets(0, atk), [c1.uid], '기함 엄호');
  // 항모는 엄호를 무시하고 기함 공격 가능
  const cv = g.makeUnit('eu_lexington', 0); cv.summoned = false; g.players[0].rear.push(cv);
  assert.ok(g.attackTargets(0, cv).includes('f1'), '항모는 엄호 무시');
}
console.log('✓ 반격 / 엄호(기함 보호 포함) / 방공');

// 기함 위치: 출격 위치에 따라 기함 왼쪽/오른쪽, 엄호 계산도 기함 칸 기준
{
  const g = setup();
  const pl = g.players[0];
  pl.fuel = 10;
  const lane = () => g.rearLane(0).map((x) => (x === 'F' ? 'F' : x.cardId));
  const give = (id) => { const h = { id: `h${g.seq++}`, cardId: id }; pl.hand.push(h); return h.id; };
  g.apply(0, { type: 'play', handId: give('mb_hipper'), pos: 0 }); // 기함 왼쪽
  assert.deepStrictEqual(lane(), ['mb_hipper', 'F']);
  g.apply(0, { type: 'play', handId: give('mb_z1'), pos: 2 }); // 기함 오른쪽 → 유닛 기함 유닛
  assert.deepStrictEqual(lane(), ['mb_hipper', 'F', 'mb_z1']);
  assert.strictEqual(pl.flagPos, 1);
  // 적 입장에서: 기함은 왼쪽 엄호에 보호, z1은 기함이 사이에 있어 보호 안 됨
  const atk = g.makeUnit('mb_z1', 1); atk.summoned = false; g.front.units = [atk]; g.front.owner = 1;
  assert.deepStrictEqual(g.attackTargets(1, atk).sort(), [pl.rear[0].uid, pl.rear[1].uid].sort());
  // 기함 왼쪽 함선이 격침되면 기함이 다시 맨 왼쪽
  pl.rear[0].hp = 0; g.cleanup();
  assert.deepStrictEqual(lane(), ['F', 'mb_z1']);
  assert.ok(g.attackTargets(1, atk).includes('f0'));
}
console.log('✓ 기함 좌우 배치');

// 장비: 함종 제한, 스탯/키워드/효과 부여, 다른 진영 함선에도 장착, 최대 2개
{
  const g = setup();
  const pl = g.players[0];
  pl.fuel = 20;
  const give = (id) => { const h = { id: `h${g.seq++}`, cardId: id }; pl.hand.push(h); return h; };
  const dd = g.makeUnit('nu_gremyashchy', 0); // 노스 유니온 구축함 1/3 (서브 진영 함선)
  const cl = g.makeUnit('mb_leipzig', 0);
  pl.rear.push(dd, cl);
  const torp = give('eq_rn_533quad'); // 구축함 전용 2/1 기습
  assert.deepStrictEqual(g.view(0).hand.find((h) => h.id === torp.id).targets, [dd.uid], '구축함 전용');
  assert.throws(() => g.apply(0, { type: 'play', handId: torp.id, target: cl.uid }), RuleError);
  g.apply(0, { type: 'play', handId: torp.id, target: dd.uid });
  const tq = CARDS.eq_rn_533quad;
  assert.strictEqual(dd.atk, CARDS.nu_gremyashchy.atk + tq.atk); assert.strictEqual(dd.hp, CARDS.nu_gremyashchy.hp + tq.hp); assert.ok(dd.kw.includes('기습'));
  assert.ok(!g.canAttack(0, dd) || g.canAttack(0, dd) === '연료가 부족합니다.', '기습 부여로 출격 턴에도 행동 가능');
  // 장비는 한 척에 1개: 어뢰를 낀 구축함에는 더 못 낌
  assert.ok(!g.cardTargets(0, CARDS.eq_rn_toolbox).includes(dd.uid), '장비 1칸');
  // 부여 효과: 응급수리키트(턴 종료 시 1 회복)를 순양함에 장착 (공용 장비)
  g.apply(0, { type: 'play', handId: give('eq_rn_toolbox').id, target: cl.uid });
  cl.hp -= 2;
  const before = cl.hp;
  g.apply(0, { type: 'end' });
  assert.strictEqual(cl.hp, before + 1, '장비 부여 효과');
}
console.log('✓ 장비 (함종 제한, 스탯/키워드/효과 부여, 한 척에 1개)');

// 새 키워드: 연격(2회 공격), 방벽(첫 피해 무효), 정밀(엄호 무시), 행동 불능
{
  const g = setup();
  const pl = g.players[0]; pl.fuel = 20;
  const mk = (id, owner, atk, hp, kw = []) => { const u = g.makeUnit(id, owner); u.summoned = false; u.atk = atk; u.hp = u.maxHp = hp; u.kw = kw; return u; };
  const twin = mk('se_ayanami', 0, 1, 9, ['연격']);
  g.front.units.push(twin); g.front.owner = 0;
  const shield = mk('mb_z23', 1, 0, 3, ['방벽']);
  g.players[1].rear.push(shield);
  g.apply(0, { type: 'attack', uid: twin.uid, target: shield.uid });
  assert.strictEqual(shield.hp, 3, '방벽이 첫 피해를 막음'); assert.ok(!shield.kw.includes('방벽'));
  g.apply(0, { type: 'attack', uid: twin.uid, target: shield.uid });
  assert.strictEqual(shield.hp, 2, '연격: 두 번째 공격');
  assert.ok(g.canAttack(0, twin), '연격도 3번째는 불가');
  // 정밀: 엄호 무시
  const cover = mk('mb_hipper', 1, 1, 5, ['엄호']);
  g.players[1].rear.unshift(cover);
  const sniper = mk('rn_exeter', 0, 1, 5, ['정밀']);
  g.front.units.push(sniper);
  const plain = mk('mb_z1', 0, 1, 5);
  g.front.units.push(plain);
  assert.ok(!g.attackTargets(0, plain).includes(shield.uid), '엄호가 옆을 지킴');
  assert.ok(g.attackTargets(0, sniper).includes(shield.uid), '정밀은 엄호 무시');
  // 행동 불능
  plain.stunned = true;
  assert.ok(g.canAttack(0, plain) && g.canMove(0, plain), '행동 불능이면 이동·공격 불가');
  g.apply(0, { type: 'end' });
  assert.ok(!plain.stunned, '자기 턴이 끝나면 행동 불능 해제');
}
console.log('✓ 연격 / 방벽 / 정밀 / 행동 불능');

// 나가토: 적 함선에 6 피해, 남는 피해는 적 기함으로 / 방벽에 막히면 넘치지 않음 / 적 함선이 없으면 기함에 6
{
  const g = setup();
  const pl = g.players[0]; pl.fuel = 30;
  const give = () => { const h = { id: `h${g.seq++}`, cardId: 'se_nagato', costMod: 0 }; pl.hand.push(h); return h; };
  const t = g.makeUnit('mb_z1', 1); t.hp = t.maxHp = 2; t.kw = []; g.players[1].rear.push(t);
  const hp0 = g.players[1].hp;
  g.apply(0, { type: 'play', handId: give().id, pos: 0, target: t.uid });
  assert.strictEqual(g.players[1].hp, hp0 - 4, '남는 피해 4가 기함으로');
  const s2 = g.makeUnit('mb_z1', 1); s2.hp = s2.maxHp = 2; s2.kw = ['방벽']; g.players[1].rear.push(s2);
  g.apply(0, { type: 'play', handId: give().id, pos: 0, target: s2.uid });
  assert.strictEqual(g.players[1].hp, hp0 - 4, '방벽에 막히면 넘치지 않음');
  g.players[1].rear = [];
  g.apply(0, { type: 'play', handId: give().id, pos: 0 });
  assert.strictEqual(g.players[1].hp, hp0 - 10, '적 함선이 없으면 기함에 6');
}
console.log('✓ 나가토 (남는 피해는 적 기함으로)');

// 항모끼리는 서로 피해, 항모가 항모 아닌 함선을 치면 반격 없음
{
  const g = setup();
  g.players[0].fuel = 20;
  const mk = (id, owner, atk, hp, kw = []) => { const u = g.makeUnit(id, owner); u.summoned = false; u.atk = atk; u.hp = u.maxHp = hp; u.kw = kw; return u; };
  const cv1 = mk('eu_lexington', 0, 2, 9); g.players[0].rear.push(cv1);
  const cv2 = mk('mb_zeppelin', 1, 3, 9); const dd = mk('mb_z1', 1, 4, 9);
  g.players[1].rear.push(cv2, dd);
  g.apply(0, { type: 'attack', uid: cv1.uid, target: cv2.uid });
  assert.strictEqual(cv2.hp, 7); assert.strictEqual(cv1.hp, 6, '항모끼리 반격');
  cv1.attacks = 0; cv1.attacked = false;
  g.apply(0, { type: 'attack', uid: cv1.uid, target: dd.uid });
  assert.strictEqual(cv1.hp, 6, '항모가 일반 함선을 치면 반격 없음');
}
console.log('✓ 항모끼리 전투는 서로 피해');

// 4) 무작위 대전 퍼징
// 멀리건: 교체한 장수만큼 새로 뽑고, 둘 다 끝나야 1턴 시작, 그 전에는 다른 행동 불가
{
  const deck = Array.from({ length: 40 }, (_, i) => (i < 20 ? 'mb_z1' : 'mb_z23'));
  const g = new Game({ decks: [deck, deck], names: ['A', 'B'], rng: seeded(7), first: 0 });
  assert.strictEqual(g.phase, 'mulligan');
  assert.strictEqual(g.players[0].hand.length, 4);
  assert.strictEqual(g.players[1].hand.length, 5);
  assert.throws(() => g.apply(0, { type: 'end' }), RuleError);
  const out = g.players[1].hand.slice(0, 3).map((h) => h.id);
  g.apply(1, { type: 'mulligan', handIds: out });
  assert.strictEqual(g.players[1].hand.length, 5);
  assert.ok(!g.players[1].hand.some((h) => out.includes(h.id)), '교체한 카드는 손에 없음');
  assert.strictEqual(g.players[1].deck.length, 35);
  assert.throws(() => g.apply(1, { type: 'mulligan', handIds: [] }), RuleError);
  assert.strictEqual(g.phase, 'mulligan');
  g.apply(0, { type: 'mulligan', handIds: [] });
  assert.strictEqual(g.phase, 'play');
  assert.strictEqual(g.players[0].hand.length, 5); // 4 + 첫 턴 드로우
  assert.ok(g.players[1].hand.some((h) => h.cardId === 'supply'), '후공 추가보급은 멀리건 뒤에');
}
console.log('✓ 멀리건');

function legalActions(g) {
  if (g.phase === 'mulligan') return [{ type: 'mulligan', handIds: g.players[g.mulliganDone[0] ? 1 : 0].hand.filter(() => g.rng() < 0.4).map((h) => h.id) }];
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
  const m0 = mains[s % 4], a0 = f[(s + 3) % 8], m1 = mains[(s * 7) % 4], a1 = f[(s * 7 + 1) % 8];
  const decks = [buildStarterDeck(m0, a0), buildStarterDeck(m1, a1)].map((d) => validateDeck(d).list);
  const g = new Game({ decks, names: ['A', 'B'], rng });
  let steps = 0;
  while (g.winner === null && steps < 3000) {
    const acts = legalActions(g);
    // 턴 종료는 낮은 확률로
    const nonEnd = acts.slice(1);
    const act = nonEnd.length && rng() < 0.85 ? nonEnd[Math.floor(rng() * nonEnd.length)] : acts[0];
    const who = act.type === 'mulligan' ? (g.mulliganDone[0] ? 1 : 0) : g.current;
    try { g.apply(who, act); } catch (e) {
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
    for (const pl of g.players) assert.ok(pl.flagPos >= 0 && pl.flagPos <= pl.rear.length, '기함 위치');
    assert.ok(g.front.units.length === 0 ? g.front.owner === null : g.front.units.every((u) => u.owner === g.front.owner), '전선 소유');
    assert.ok(g.allUnits().every((u) => u.hp > 0), '죽은 함선이 남음');
    steps++;
  }
  assert.ok(g.winner !== null, `seed ${s}: 게임이 끝나지 않음`);
  games++; turns += g.turnNumber; wins[g.winner === -1 ? -1 : g.winner === g.first ? 0 : 1]++;
}
console.log(`✓ 무작위 대전 ${games}판 완료 (평균 ${(turns / games).toFixed(1)}턴, 선공 승 ${wins[0]} / 후공 승 ${wins[1]} / 무 ${wins[-1]})`);
console.log(`  카드 ${Object.values(CARDS).filter((c) => !c.token).length}종`);
