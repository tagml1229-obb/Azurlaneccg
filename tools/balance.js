'use strict';
// 카드 밸런스 점검: 비용 대비 가치를 계산해 기준에서 벗어난 카드를 보여준다.
// 실행: npm run balance            (벗어난 카드만)
//       npm run balance -- --all   (전체)
const { CARDS, FACTIONS } = require('../shared/cards');

// ───────── 기준 ─────────
const BASE_OP = { DD: 1, CL: 1, BB: 2, CV: 2 }; // 함종별 기준 운용 코스트
const TYPE_VALUE = { DD: 0.5, CL: 0, BB: 1, CV: 2 }; // 구축: 이동+공격, 전함: 사거리 2, 항모: 반격 없음
const OP_STEP = 1.5; // 운용 코스트 1 차이의 가치
const shipBudget = (c) => 2 * c + 2;
const equipBudget = (c) => 1.5 * c + 0.5;
const spellBudget = (c) => 1.1 * c + 0.4;
const TOL = { ship: 1.5, equip: 1.2, spell: 1.5 };
// 희귀도가 높을수록 기준보다 강해도 된다 (제네시스 점수로 덱 제한)
const RARITY_BONUS = { R: 0, SR: 0.5, SSR: 1, UR: 2 };

function kwValue(k, atk = 0) {
  switch (k) {
    case '엄호': return 1;
    case '방공': return 0.5;
    case '정밀': return 1;
    case '기습': return 1 + atk * 0.25;
    case '방벽': return 1.5 + atk * 0.4; // 실제 대전에서 공식보다 강해서 높게 잡음
    case '연격': return atk * 0.6;
    default: return 0;
  }
}

// 대상 범위에 따른 배율
function spread(to, sign = 1) {
  switch (to) {
    case 'enemyShips': return 2.5;
    case 'friendlyShips': return 2;
    case 'otherFriendlyShips': return 1.6;
    case 'allShips': return 0.4;
    case 'enemyFront': return 1.6;
    case 'randomEnemyShip': case 'randomEnemyAny': case 'randomOtherFriendlyShip': return 0.8;
    case 'randomOtherShip': return 0.4;
    case 'enemyFlagship': return 0.7;
    case 'ownFlagship': return sign > 0 ? 1 : -0.5;
    default: return 1;
  }
}

function effectValue(e, self) {
  const times = e.times || 1;
  let v = 0;
  const num = (x) => (x === 'selfAtk' ? (self ? self.atk : 3) : x);
  switch (e.type) {
    case 'dmg': v = num(e.v) * 0.8 * spread(e.to, -1); break;
    case 'dmgOverflow': v = num(e.v) * 0.85; break; // 함선 제거 + 남는 피해는 기함으로
    case 'dmgRand': v = ((e.min + e.max) / 2) * 0.8 * spread(e.to, -1); break;
    case 'heal': v = Math.min(e.v, 6) * (e.to === 'ownFlagship' ? 0.45 : 0.35) * (e.to === 'ownFlagship' ? 1 : spread(e.to)); break;
    case 'buff': {
      const amt = (e.atk || 0) + (e.hp || 0);
      v = (amt >= 0 ? amt * 0.85 : -amt * 0.8) * spread(e.to);
      break;
    }
    case 'draw': v = e.v * (e.who === 'both' ? 0.6 : 1.6); break;
    case 'fuel': v = e.v * 0.9; break;
    case 'maxFuel': v = e.v * 2; break;
    case 'destroy': v = e.to === 'target' ? 5 : 2.5; break;
    case 'bounce': v = e.to === 'target' ? 3 : 2.5; break;
    case 'swap': v = 1.5; break;
    case 'swapAll': v = 2; break;
    case 'setAtk': v = 2; break;
    case 'kw': v = kwValue(e.kw, 3) * spread(e.to); break;
    case 'summon': { const t = CARDS[e.card]; v = (t.atk + t.hp) * (e.n || 1); break; }
    case 'stun': v = 1.8 * spread(e.to); break;
    case 'refresh': v = 2.5; break;
    case 'op': v = -e.v * OP_STEP * spread(e.to); break;
    case 'addCard': v = (e.n || 1) * (e.card === 'supply' ? 1 : 1.6); break;
    case 'tutor': v = 1.8; break;
    case 'handCost': v = -e.v * 1.5; break;
    case 'advance': v = 1; break;
    case 'negate': v = 4; break;
    case 'if': v = 0.6 * sum(e.then, self) + 0.4 * sum(e.else || [], self); break;
    default: v = 0;
  }
  return v * times;
}
const sum = (fx, self) => (fx || []).reduce((a, e) => a + effectValue(e, self), 0);

// 반복해서 발동하는 효과는 더 비싸다
const TRIGGER_WEIGHT = { deploy: 1, equip: 1, death: 0.7, turnStart: 2, turnEnd: 2, attack: 1.8, kill: 1, damaged: 1.2, allyDeploy: 1.8, tactic: 1.5, move: 1 };

function onValue(on, self) {
  let v = 0;
  for (const [k, fx] of Object.entries(on || {})) v += sum(fx, self) * (TRIGGER_WEIGHT[k] || 1);
  return v;
}

function rate(c) {
  if (c.kind === 'ship') {
    const parts = c.atk + c.hp + c.kw.reduce((a, k) => a + kwValue(k, c.atk), 0)
      + TYPE_VALUE[c.type] + (BASE_OP[c.type] - c.op) * OP_STEP + onValue(c.on, c);
    return { value: parts, budget: shipBudget(c.cost), tol: TOL.ship };
  }
  if (c.kind === 'equip') {
    const parts = c.atk + c.hp + c.kw.reduce((a, k) => a + kwValue(k, c.atk + 2), 0) + onValue(c.on, null);
    return { value: parts, budget: equipBudget(c.cost), tol: TOL.equip };
  }
  return { value: sum(c.effects, null), budget: spellBudget(c.cost), tol: TOL.spell };
}

function report(all) {
  const rows = [];
  for (const c of Object.values(CARDS)) {
    if (c.token) continue;
    const r = rate(c);
    const allowed = r.tol + RARITY_BONUS[c.rarity];
    const diff = r.value - r.budget;
    const status = diff > allowed ? '강함' : diff < -r.tol ? '약함' : '적정';
    rows.push({ c, ...r, diff, status });
  }
  rows.sort((a, b) => a.c.faction.localeCompare(b.c.faction) || a.c.cost - b.c.cost);
  const off = rows.filter((r) => r.status !== '적정');
  for (const r of all ? rows : off) {
    const f = FACTIONS[r.c.faction] ? FACTIONS[r.c.faction].name : r.c.faction;
    const kind = r.c.kind === 'ship' ? r.c.type : r.c.kind;
    console.log(`${r.status === '적정' ? '  ' : r.status === '강함' ? '▲ ' : '▼ '}${f.padEnd(9)} ${kind.padEnd(7)} ${r.c.rarity.padEnd(3)} ${String(r.c.cost).padStart(2)}코 ${r.c.name.padEnd(16)} 가치 ${r.value.toFixed(1).padStart(5)} / 기준 ${r.budget.toFixed(1).padStart(5)}  (${r.diff >= 0 ? '+' : ''}${r.diff.toFixed(1)}) ${r.status}`);
  }
  console.log(`\n전체 ${rows.length}장 중 기준에서 벗어난 카드 ${off.length}장 (강함 ${off.filter((r) => r.status === '강함').length}, 약함 ${off.filter((r) => r.status === '약함').length})`);
  return off;
}

if (require.main === module) report(process.argv.includes('--all'));
module.exports = { rate, report };
