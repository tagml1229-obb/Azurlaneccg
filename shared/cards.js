// 카드 데이터. 서버(require)와 브라우저(window.AL_CARDS) 양쪽에서 사용한다.
//
// 함선 카드:  kind 'ship'   — cost(출격), atk, hp, op(운용 코스트: 이동과 공격에 똑같이 드는 연료)
// 명령 카드:  kind 'tactic' — effects
// 대응 카드:  kind 'counter'— trigger, effects (상대에게 숨겨짐)
// 장비 카드:  kind 'equip'  — types(장착 가능 함종, null=공용), atk/hp(장착 함선에 더함), kw(부여)
//                            on.equip(장착 즉시 효과, self=장착 함선), on.turnStart/turnEnd/death(장착 함선에 부여)
//                            진영과 관계없이 내 함선에만 장착. 함선 한 척에 1개.
//
// 효과(effect) 형식: { type, to, v, ... }
//   type: dmg | dmgRand | heal | buff | draw | fuel | maxFuel | destroy | bounce
//         swap | swapAll | setAtk | kw | summon | negate | if
//   to:   target | self | trigger | enemyShips | friendlyShips | otherFriendlyShips
//         allShips | enemyFront | randomEnemyShip | randomOtherShip | randomEnemyAny
//         randomOtherFriendlyShip | enemyFlagship | ownFlagship
//   if:   { type:'if', cond:'lowHp', then:[...], else:[...] }  (lowHp = 아군 기함 내구도 12 이하)
//
// target(카드에서 직접 고르는 대상): enemyShip | friendlyShip | anyShip | enemyAny | any
// gp: 제네시스 점수 (없으면 0)
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.AL_CARDS = mod;
})(typeof self !== 'undefined' ? self : this, function () {
  const FACTIONS = {
    // tier 'main': 메인·동맹 모두 가능 / 'sub': 동맹으로만 사용 가능
    eu: { name: '이글 유니온', tier: 'main', color: '#3d7be0', desc: '램프(연료 펌핑), 수비적' },
    rn: { name: '로열 네이비', tier: 'main', color: '#c9a640', desc: '명령, 대응 위주' },
    mb: { name: '메탈 블러드', tier: 'main', color: '#b03a3a', desc: '미드레인지, 밸런스' },
    se: { name: '사쿠라 엠파이어', tier: 'main', color: '#e07aa8', desc: '어그로' },
    sd: { name: '사르데냐 엠파이어', tier: 'sub', color: '#3ba36b', desc: '특이한 효과' },
    nu: { name: '노스 유니온', tier: 'sub', color: '#8fb8d8', desc: '안티 어그로' },
    ir: { name: '아이리스 리브레', tier: 'sub', color: '#9b7be0', desc: '메인 진영 보조' },
    vi: { name: '비시아 성좌', tier: 'sub', color: '#6b6b8a', desc: '자해, 낮은 체력일 때 이득' },
  };

  const TYPES = {
    DD: { name: '구축함', range: 1, icon: '⛵' },
    CL: { name: '순양함', range: 1, icon: '🚢' },
    BB: { name: '전함', range: 2, icon: '🛳️' },
    CV: { name: '항공모함', range: 2, icon: '✈️' },
  };

  const KEYWORDS = {
    기습: '출격한 턴에 바로 이동·공격할 수 있다.',
    엄호: '같은 열에서 자기 양옆의 아군 함선과 기함을 지킨다. 적은 엄호 함선을 먼저 격침해야 그 양옆을 공격할 수 있다. 엄호 함선끼리는 서로 지키지 않는다.',
    방공: '적 항모는 방공 함선만 목표로 고를 수 있다. 항모가 방공 함선을 공격하면 반격 피해를 받는다.',
    연격: '한 턴에 두 번 공격할 수 있다 (공격할 때마다 운용 코스트를 낸다).',
    방벽: '처음 받는 피해 한 번을 무효로 하고 사라진다.',
    정밀: '공격할 때 엄호를 무시하고 아무 목표나 고를 수 있다.',
  };

  const list = [];
  const S = (id, name, faction, rarity, type, cost, atk, hp, op, x = {}) =>
    list.push({ id, name, faction, rarity, kind: 'ship', type, cost, atk, hp, op,
      kw: x.kw || [], on: x.on || {}, target: x.target || null, text: x.text || '', gp: x.gp || 0, token: !!x.token });
  const T = (id, name, faction, rarity, cost, x) =>
    list.push({ id, name, faction, rarity, kind: 'tactic', cost, effects: x.effects,
      target: x.target || null, text: x.text, gp: x.gp || 0, token: !!x.token });
  const K = (id, name, faction, rarity, cost, trigger, x) =>
    list.push({ id, name, faction, rarity, kind: 'counter', cost, trigger, effects: x.effects,
      target: null, text: x.text, gp: x.gp || 0 });

  // E(id, 이름, 진영, 희귀도, 비용, 함종[] 또는 null, 공격력, 체력, { kw, on, text, gp })
  const E = (id, name, faction, rarity, cost, types, atk, hp, x = {}) =>
    list.push({ id, name, faction, rarity, kind: 'equip', cost, types, atk, hp,
      kw: x.kw || [], on: x.on || {}, target: null, text: x.text || '', gp: x.gp || 0 });
  const DD = ['DD'], CL = ['CL'], BB = ['BB'], CV = ['CV'], LIGHT = ['DD', 'CL'];

  const dmg = (to, v) => ({ type: 'dmg', to, v });
  const heal = (to, v) => ({ type: 'heal', to, v });
  const buff = (to, atk, hp) => ({ type: 'buff', to, atk, hp });
  const draw = (v, who) => ({ type: 'draw', v, who });
  const lowHp = (then, els) => ({ type: 'if', cond: 'lowHp', then, else: els || [] });

  // ───────── 공용 토큰 ─────────
  T('supply', '추가보급', 'none', 'R', 0, { token: true, effects: [{ type: 'fuel', v: 1 }], text: '이번 턴에만 연료 1을 얻는다.' });
  S('sd_mas', 'MAS 어뢰정', 'sd', 'R', 'DD', 1, 1, 1, 0, { token: true });

  // 조건부 효과, 상태 효과 도우미
  const when = (cond, then, els) => ({ type: 'if', cond, then, else: els || [] });
  const stun = (to) => ({ type: 'stun', to });
  const grant = (to, kw) => ({ type: 'kw', to, kw });

  // ───────── 이글 유니온: 램프, 수비, 방공 ─────────
  S('eu_benson', '벤슨', 'eu', 'R', 'DD', 1, 1, 3, 1, { kw: ['엄호'] });
  S('eu_laffey', '라피', 'eu', 'SR', 'DD', 2, 2, 3, 1, { on: { damaged: [buff('self', 1, 0)] }, text: '피격 시: 살아남으면 공격력 +1.' });
  S('eu_cleveland', '클리블랜드', 'eu', 'R', 'CL', 2, 2, 2, 1, { kw: ['방공'], target: 'friendlyShip', on: { deploy: [grant('target', '방공')] }, text: '출격: 다른 아군 함선 하나에 방공을 부여한다.' });
  S('eu_helena', '헬레나', 'eu', 'SR', 'CL', 3, 2, 4, 1, { gp: 5, on: { deploy: [{ type: 'maxFuel', v: 1 }] }, text: '출격: 최대 연료 +1.' });
  S('eu_baltimore', '볼티모어', 'eu', 'R', 'CL', 4, 3, 6, 1, { kw: ['엄호'] });
  S('eu_sandiego', '샌디에이고', 'eu', 'SR', 'CL', 4, 3, 5, 1, { kw: ['방공'], on: { attack: [dmg('randomEnemyShip', 1)] }, text: '공격 시: 무작위 적 함선 하나에 1 피해.' });
  S('eu_northcarolina', '노스캐롤라이나', 'eu', 'R', 'BB', 5, 4, 6, 2, { kw: ['방공'], on: { deploy: [heal('ownFlagship', 3)] }, text: '출격: 아군 기함 내구도 3 회복.' });
  S('eu_southdakota', '사우스다코타', 'eu', 'SR', 'BB', 6, 5, 7, 2, { kw: ['방공', '엄호'] });
  S('eu_lexington', '렉싱턴', 'eu', 'R', 'CV', 4, 2, 5, 2, { on: { turnEnd: [heal('ownFlagship', 1)] }, text: '내 턴 종료 시: 아군 기함 내구도 1 회복.' });
  S('eu_essex', '에식스', 'eu', 'SSR', 'CV', 5, 3, 5, 2, { gp: 10, on: { deploy: [{ type: 'maxFuel', v: 1 }] }, text: '출격: 최대 연료 +1.' });
  S('eu_enterprise', '엔터프라이즈', 'eu', 'UR', 'CV', 7, 5, 6, 2, { gp: 20, kw: ['연격'], on: { deploy: [dmg('randomEnemyShip', 3)] }, text: '출격: 무작위 적 함선 하나에 3 피해.' });
  T('eu_production', '전시 생산', 'eu', 'R', 2, { effects: [{ type: 'maxFuel', v: 1 }, draw(1)], text: '최대 연료 +1. 카드 1장을 뽑는다.' });
  T('eu_repair', '함대 정비', 'eu', 'R', 2, { target: 'friendlyShip', effects: [heal('target', 99), grant('target', '방벽')], text: '아군 함선 하나의 체력을 모두 회복하고 방벽을 부여한다.' });
  T('eu_logistics', '기동 부대 보급', 'eu', 'SR', 2, { effects: [{ type: 'handCost', kind: 'ship', v: -1 }, draw(1)], text: '손패의 함선 카드 비용 -1. 카드 1장을 뽑는다.' });
  T('eu_arsenal', '민주주의의 무기고', 'eu', 'SSR', 4, { gp: 10, effects: [{ type: 'maxFuel', v: 2 }, draw(1)], text: '최대 연료 +2. 카드 1장을 뽑는다.' });

  // ───────── 로열 네이비: 명령, 대응, 드로우 ─────────
  S('rn_javelin', '재블린', 'rn', 'R', 'DD', 1, 1, 1, 1, { on: { deploy: [draw(1)] }, text: '출격: 카드 1장을 뽑는다.' });
  S('rn_jervis', '저비스', 'rn', 'R', 'DD', 2, 2, 2, 1, { target: 'enemyShip', on: { deploy: [dmg('target', 1)] }, text: '출격: 적 함선 하나에 1 피해.' });
  S('rn_sheffield', '셰필드', 'rn', 'R', 'CL', 2, 1, 3, 1, { kw: ['방공'], on: { tactic: [buff('self', 1, 0)] }, text: '내가 명령을 쓸 때마다: 공격력 +1.' });
  S('rn_exeter', '엑서터', 'rn', 'R', 'CL', 3, 3, 4, 1, { kw: ['정밀'] });
  S('rn_belfast', '벨파스트', 'rn', 'SSR', 'CL', 4, 3, 4, 1, { gp: 10, on: { deploy: [draw(2)] }, text: '출격: 카드 2장을 뽑는다.' });
  S('rn_queenelizabeth', '퀸 엘리자베스', 'rn', 'SSR', 'BB', 6, 5, 6, 2, { gp: 5, on: { deploy: [{ type: 'handCost', kind: 'tactic', v: -1 }, draw(1)] }, text: '출격: 카드 1장을 뽑는다. 손패의 명령 카드 비용 -1.' });
  S('rn_hood', '후드', 'rn', 'SR', 'BB', 6, 5, 6, 2, { target: 'enemyShip', on: { deploy: [dmg('target', 3)] }, text: '출격: 적 함선 하나에 3 피해.' });
  S('rn_warspite', '워스파이트', 'rn', 'UR', 'BB', 5, 4, 5, 2, { gp: 20, kw: ['정밀'], target: 'enemyShip', on: { deploy: [dmg('target', 3)] }, text: '출격: 적 함선 하나에 3 피해.' });
  S('rn_arkroyal', '아크로열', 'rn', 'SR', 'CV', 4, 2, 3, 2, { target: 'enemyShip', on: { deploy: [stun('target')] }, text: '출격: 적 함선 하나를 행동 불능으로 만든다 (그 함선의 다음 턴 동안).' });
  S('rn_illustrious', '일러스트리어스', 'rn', 'SSR', 'CV', 6, 3, 6, 2, { gp: 10, kw: ['방공'], on: { deploy: [grant('otherFriendlyShips', '방벽')] }, text: '출격: 다른 아군 함선 모두에 방벽을 부여한다.' });
  T('rn_salvo', '일제 사격', 'rn', 'R', 2, { target: 'enemyAny', effects: [dmg('target', 3)], text: '적 함선 또는 기함 하나에 3 피해.' });
  T('rn_command', '함대 지휘', 'rn', 'R', 3, { effects: [draw(2)], text: '카드 2장을 뽑는다.' });
  T('rn_regroup', '전대 재정비', 'rn', 'SR', 1, { target: 'friendlyShip', effects: [{ type: 'refresh', to: 'target' }], text: '아군 함선 하나가 이번 턴에 다시 행동할 수 있다.' });
  T('rn_barrage', '집중 포화', 'rn', 'SSR', 5, { gp: 10, effects: [dmg('enemyShips', 2), draw(1)], text: '모든 적 함선에 2 피해. 카드 1장을 뽑는다.' });
  K('rn_ambush', '매복', 'rn', 'R', 2, 'enemyDeploy', { effects: [dmg('trigger', 3)], text: '대응: 적이 함선을 출격시키면 그 함선에 3 피해.' });
  K('rn_mine', '기뢰 부설', 'rn', 'R', 2, 'enemyMove', { effects: [dmg('trigger', 2), stun('trigger')], text: '대응: 적 함선이 전선으로 이동하면 그 함선에 2 피해를 주고 행동 불능으로 만든다.' });
  K('rn_guard', '기함 방어', 'rn', 'SR', 2, 'flagshipAttacked', { effects: [dmg('trigger', 4)], text: '대응: 적 함선이 아군 기함을 공격하면 그 함선에 먼저 4 피해. 격침되면 공격은 무효.' });
  K('rn_codebreak', '암호 해독', 'rn', 'SR', 3, 'enemyTactic', { effects: [{ type: 'negate' }, draw(1)], text: '대응: 적이 명령 카드를 사용하면 무효화하고 카드 1장을 뽑는다.' });

  // ───────── 메탈 블러드: 미드레인지, 장갑, 격침 성장 ─────────
  S('mb_z1', 'Z1', 'mb', 'R', 'DD', 1, 2, 1, 1, { on: { kill: [buff('self', 1, 1)] }, text: '적 함선을 격침시키면: +1/+1.' });
  S('mb_z23', 'Z23', 'mb', 'R', 'DD', 2, 2, 2, 1, { kw: ['방벽'] });
  S('mb_leipzig', '라이프치히', 'mb', 'R', 'CL', 3, 2, 3, 1, { kw: ['방공'], target: 'enemyShip', on: { deploy: [dmg('target', 1)] }, text: '출격: 적 함선 하나에 1 피해.' });
  S('mb_hipper', '아드미랄 히퍼', 'mb', 'R', 'CL', 4, 3, 4, 1, { kw: ['엄호'] });
  S('mb_prinz', '프린츠 오이겐', 'mb', 'SSR', 'CL', 5, 3, 6, 1, { gp: 5, kw: ['엄호', '방공'] });
  S('mb_scharnhorst', '샤른호르스트', 'mb', 'SR', 'BB', 5, 4, 3, 2, { kw: ['기습'] });
  S('mb_gneisenau', '브륀힐드', 'mb', 'R', 'BB', 5, 3, 5, 2, { on: { kill: [heal('self', 3)] }, text: '적 함선을 격침시키면: 체력 3 회복.' });
  S('mb_tirpitz', '티르피츠', 'mb', 'SSR', 'BB', 6, 4, 5, 2, { gp: 5, kw: ['엄호'], on: { damaged: [buff('self', 1, 0)] }, text: '피격 시: 살아남으면 공격력 +1.' });
  S('mb_bismarck', '비스마르크', 'mb', 'UR', 'BB', 7, 6, 7, 2, { gp: 20, target: 'enemyShip', on: { deploy: [dmg('target', 3)], kill: [buff('self', 1, 1)] }, text: '출격: 적 함선 하나에 3 피해.\n적 함선을 격침시키면: +1/+1.' });
  S('mb_zeppelin', '그라프 체펠린', 'mb', 'SSR', 'CV', 6, 3, 4, 2, { gp: 10, on: { deploy: [dmg('enemyShips', 1)] }, text: '출격: 모든 적 함선에 1 피해.' });
  T('mb_will', '철혈의 의지', 'mb', 'R', 2, { target: 'friendlyShip', effects: [buff('target', 2, 2)], text: '아군 함선 하나에 +2/+2.' });
  T('mb_refit', '함선 개장', 'mb', 'R', 2, { target: 'friendlyShip', effects: [buff('target', 1, 0), grant('target', '방벽')], text: '아군 함선 하나에 +1/+0, 방벽을 부여한다.' });
  T('mb_blitz', '전격전', 'mb', 'SR', 3, { target: 'enemyShip', effects: [dmg('target', 2), draw(1)], text: '적 함선 하나에 2 피해. 카드 1장을 뽑는다.' });
  T('mb_rheinubung', '라인 연습 작전', 'mb', 'SR', 5, { effects: [buff('friendlyShips', 1, 1)], text: '아군 함선 모두 +1/+1.' });

  // ───────── 사쿠라 엠파이어: 어그로, 돌입, 기함 피해 ─────────
  S('se_mutsuki', '히비키', 'se', 'R', 'DD', 1, 2, 2, 1, { on: { deploy: [{ type: 'advance', to: 'self' }] }, text: '출격: 가능하면 즉시 전선으로 돌입한다.' });
  S('se_yukikaze', '유키카제', 'se', 'SR', 'DD', 1, 1, 2, 1, { kw: ['방벽'] });
  S('se_kagero', '카게로', 'se', 'R', 'DD', 2, 3, 2, 1, { kw: ['기습'] });
  S('se_ayanami', '아야나미', 'se', 'SR', 'DD', 3, 3, 3, 1, { kw: ['기습', '연격'] });
  S('se_atago', '아타고', 'se', 'R', 'CL', 3, 4, 4, 1, { on: { deploy: [{ type: 'advance', to: 'self' }] }, text: '출격: 가능하면 즉시 전선으로 돌입한다.' });
  S('se_takao', '타카오', 'se', 'SR', 'CL', 3, 3, 4, 1, { on: { deploy: [dmg('enemyFlagship', 2)] }, text: '출격: 적 기함에 2 피해.' });
  S('se_kirishima', '키리시마', 'se', 'R', 'BB', 4, 4, 4, 1, {});
  S('se_kongo', '콘고', 'se', 'SR', 'BB', 5, 4, 5, 2, { on: { attack: [dmg('enemyFlagship', 1)] }, text: '공격 시: 적 기함에 1 피해.' });
  S('se_nagato', '나가토', 'se', 'UR', 'BB', 6, 6, 5, 2, { gp: 20, target: 'enemyShip', on: { deploy: [{ type: 'dmgOverflow', to: 'target', v: 6 }] }, text: '출격: 적 함선 하나에 6 피해. 남는 피해는 적 기함에 준다. (적 함선이 없으면 적 기함에 6 피해)' });
  S('se_shokaku', '쇼카쿠', 'se', 'R', 'CV', 4, 3, 4, 2, { on: { attack: [dmg('randomEnemyAny', 1)] }, text: '공격 시: 무작위 적(함선 또는 기함)에 1 피해.' });
  S('se_akagi', '아카기', 'se', 'SSR', 'CV', 5, 4, 3, 1, { gp: 10, kw: ['기습'] });
  S('se_kaga', '카가', 'se', 'SR', 'CV', 5, 4, 5, 2, { on: { deploy: [dmg('enemyFlagship', 2)] }, text: '출격: 적 기함에 2 피해.' });
  T('se_torpedo', '야간 어뢰전', 'se', 'R', 1, { target: 'enemyAny', effects: [dmg('target', 2)], text: '적 함선 또는 기함 하나에 2 피해.' });
  T('se_surprise', '기습 공격', 'se', 'R', 1, { target: 'friendlyShip', effects: [buff('target', 1, 0), grant('target', '기습')], text: '아군 함선 하나에 +1/+0, 기습을 부여한다.' });
  T('se_charge', '돌격 명령', 'se', 'SR', 2, { effects: [buff('friendlyShips', 1, 0), when('controlFront', [draw(1)])], text: '아군 함선 모두 +1/+0. 전선을 점령 중이면 카드 1장을 뽑는다.' });
  T('se_decisive', '결전', 'se', 'SSR', 3, { gp: 10, effects: [dmg('enemyFlagship', 4), when('enemyLowHp', [dmg('enemyFlagship', 2)])], text: '적 기함에 4 피해. 적 기함 내구도가 12 이하면 2 피해 추가.' });

  // ───────── 사르데냐 엠파이어: 특이한 효과 ─────────
  S('sd_carabiniere', '카라비니에레', 'sd', 'R', 'DD', 1, 1, 1, 1, { target: 'anyShip', on: { deploy: [{ type: 'swap', to: 'target' }] }, text: '출격: 함선 하나의 공격력과 체력을 맞바꾼다.' });
  S('sd_soldato', '리베치오', 'sd', 'R', 'DD', 2, 2, 2, 1, { on: { death: [{ type: 'summon', card: 'sd_mas', n: 1 }] }, text: '격침 시: 1/1 MAS 어뢰정을 후방에 소환한다.' });
  S('sd_trento', '트렌토', 'sd', 'R', 'CL', 2, 1, 4, 1, { on: { damaged: [dmg('randomEnemyShip', 1)] }, text: '피격 시: 무작위 적 함선 하나에 1 피해.' });
  S('sd_zara', '차라', 'sd', 'R', 'CL', 3, 3, 3, 1, { on: { death: [dmg('randomEnemyShip', 3)] }, text: '격침 시: 무작위 적 함선 하나에 3 피해.' });
  S('sd_pola', '폴라', 'sd', 'SR', 'CL', 3, 2, 4, 1, { on: { death: [draw(2)] }, text: '격침 시: 카드 2장을 뽑는다.' });
  S('sd_cavour', '콘테 디 카보우르', 'sd', 'R', 'BB', 4, 3, 5, 2, { on: { deploy: [draw(2, 'both')] }, text: '출격: 양쪽 플레이어가 카드 2장씩 뽑는다.' });
  S('sd_littorio', '리토리오', 'sd', 'SR', 'BB', 6, 5, 5, 2, { on: { deploy: [{ type: 'destroy', to: 'randomOtherShip' }] }, text: '출격: 이 함선을 제외한 무작위 함선 하나(양측)를 격침한다.' });
  S('sd_cesare', '줄리오 체사레', 'sd', 'SSR', 'BB', 5, 4, 5, 2, { gp: 10, on: { deploy: [{ type: 'bounce', to: 'randomEnemyShip' }] }, text: '출격: 무작위 적 함선 하나를 상대 손으로 되돌린다.' });
  S('sd_veneto', '비토리오 베네토', 'sd', 'UR', 'BB', 7, 7, 7, 2, { gp: 15, on: { deploy: [{ type: 'swapAll' }] }, text: '출격: 이 함선을 제외한 모든 함선의 공격력과 체력을 맞바꾼다.' });
  S('sd_aquila', '아퀼라', 'sd', 'SSR', 'CV', 5, 3, 4, 2, { gp: 5, on: { deploy: [{ type: 'setAtk', to: 'randomEnemyShip', v: 1 }] }, text: '출격: 무작위 적 함선 하나의 공격력을 1로 만든다.' });
  T('sd_fantasia', '환상곡', 'sd', 'SR', 2, { target: 'anyShip', effects: [{ type: 'swap', to: 'target' }, draw(1)], text: '함선 하나의 공격력과 체력을 맞바꾼다. 카드 1장을 뽑는다.' });
  T('sd_recall', '귀환 명령', 'sd', 'R', 2, { target: 'anyShip', effects: [{ type: 'bounce', to: 'target' }], text: '함선 하나를 주인의 손으로 되돌린다.' });
  T('sd_gamble', '도박 포격', 'sd', 'R', 1, { effects: [{ type: 'dmgRand', to: 'randomEnemyAny', min: 1, max: 4 }], text: '무작위 적 함선 또는 적 기함에 1~4 피해.' });

  // ───────── 노스 유니온: 안티 어그로, 결빙(행동 불능) ─────────
  S('nu_gremyashchy', '그리먀시', 'nu', 'R', 'DD', 1, 1, 2, 1, { kw: ['엄호'] });
  S('nu_tashkent', '타슈켄트', 'nu', 'SR', 'DD', 2, 2, 2, 1, { target: 'enemyShip', on: { deploy: [stun('target')] }, text: '출격: 적 함선 하나를 행동 불능으로 만든다.' });
  S('nu_kirov', '키로프', 'nu', 'R', 'CL', 2, 1, 4, 1, { kw: ['방공'], on: { damaged: [heal('ownFlagship', 1)] }, text: '피격 시: 아군 기함 내구도 1 회복.' });
  S('nu_avrora', '아브로라', 'nu', 'R', 'CL', 3, 2, 4, 1, { on: { deploy: [heal('ownFlagship', 3)] }, text: '출격: 아군 기함 내구도 3 회복.' });
  S('nu_chapayev', '차파예프', 'nu', 'SR', 'CL', 4, 3, 5, 1, { kw: ['엄호', '방공'] });
  S('nu_gangut', '강구트', 'nu', 'SR', 'BB', 5, 3, 6, 2, { kw: ['엄호'], on: { damaged: [stun('randomEnemyShip')] }, text: '피격 시: 무작위 적 함선 하나를 행동 불능으로 만든다.' });
  S('nu_rossiya', '소비에츠카야 로시야', 'nu', 'SSR', 'BB', 6, 4, 7, 2, { gp: 5, on: { turnEnd: [heal('ownFlagship', 2)] }, text: '내 턴 종료 시: 아군 기함 내구도 2 회복.' });
  S('nu_belorussiya', '소비에츠카야 벨로루시야', 'nu', 'UR', 'BB', 8, 6, 8, 2, { gp: 20, kw: ['엄호'], on: { deploy: [dmg('enemyShips', 2)] }, text: '출격: 모든 적 함선에 2 피해.' });
  T('nu_frost', '서리', 'nu', 'R', 1, { target: 'enemyShip', effects: [stun('target'), buff('target', -1, 0)], text: '적 함선 하나를 행동 불능으로 만들고 공격력 -1.' });
  T('nu_fortress', '북방 요새', 'nu', 'R', 2, { target: 'friendlyShip', effects: [buff('target', 0, 3), grant('target', '엄호')], text: '아군 함선 하나에 +0/+3, 엄호를 부여한다.' });
  T('nu_blizzard', '혹한의 바다', 'nu', 'SR', 3, { gp: 5, effects: [dmg('enemyFront', 2), stun('enemyFront')], text: '전선의 적 함선 모두에 2 피해를 주고 행동 불능으로 만든다.' });
  T('nu_icebreak', '쇄빙 보급', 'nu', 'R', 3, { effects: [heal('ownFlagship', 5), draw(1)], text: '아군 기함 내구도 5 회복. 카드 1장을 뽑는다.' });

  // ───────── 아이리스 리브레: 보조, 버프, 운용 코스트 ─────────
  S('ir_fantasque', '로피니아트르', 'ir', 'R', 'DD', 1, 1, 2, 1, { target: 'friendlyShip', on: { deploy: [buff('target', 1, 0)] }, text: '출격: 다른 아군 함선 하나에 +1/+0.' });
  S('ir_triomphant', '르 트리옹팡', 'ir', 'R', 'DD', 2, 2, 2, 1, { target: 'friendlyShip', on: { deploy: [buff('target', 1, 1)] }, text: '출격: 다른 아군 함선 하나에 +1/+1.' });
  S('ir_bertin', '에밀 베르탱', 'ir', 'R', 'CL', 3, 2, 3, 1, { kw: ['방공'], on: { deploy: [buff('otherFriendlyShips', 0, 1)] }, text: '출격: 다른 아군 함선 모두 +0/+1.' });
  S('ir_jeanne', '잔 다르크', 'ir', 'SR', 'CL', 3, 2, 3, 1, { on: { turnEnd: [buff('randomOtherFriendlyShip', 1, 1)] }, text: '내 턴 종료 시: 무작위 다른 아군 함선 하나에 +1/+1.' });
  S('ir_lorraine', '리옹', 'ir', 'R', 'BB', 4, 3, 5, 2, { target: 'friendlyShip', on: { deploy: [{ type: 'op', to: 'target', v: -1 }] }, text: '출격: 다른 아군 함선 하나의 운용 코스트 -1.' });
  S('ir_bearn', '베아른', 'ir', 'SR', 'CV', 4, 2, 4, 2, { on: { allyDeploy: [buff('trigger', 1, 0)] }, text: '다른 아군 함선이 출격할 때마다: 그 함선에 +1/+0.' });
  S('ir_richelieu', '리슐리외', 'ir', 'SSR', 'BB', 6, 4, 6, 2, { gp: 10, on: { deploy: [buff('otherFriendlyShips', 1, 1)] }, text: '출격: 다른 아군 함선 모두 +1/+1.' });
  S('ir_gascogne', '가스코뉴', 'ir', 'UR', 'BB', 5, 3, 5, 2, { gp: 15, kw: ['엄호'], on: { turnStart: [buff('otherFriendlyShips', 1, 0)] }, text: '내 턴 시작 시: 다른 아군 함선 모두 +1/+0.' });
  T('ir_flag', '영광의 깃발', 'ir', 'R', 1, { target: 'friendlyShip', effects: [buff('target', 1, 2)], text: '아군 함선 하나에 +1/+2.' });
  T('ir_alliance', '연합 작전', 'ir', 'R', 2, { target: 'friendlyShip', effects: [{ type: 'op', to: 'target', v: -1 }, draw(1)], text: '아군 함선 하나의 운용 코스트 -1. 카드 1장을 뽑는다.' });
  T('ir_liberty', '자유의 함성', 'ir', 'SR', 3, { effects: [buff('friendlyShips', 1, 1)], text: '아군 함선 모두 +1/+1.' });

  // ───────── 비시아 성좌: 자해, 낮은 체력일 때 이득 ─────────
  S('vi_maille', '마이예 브레제', 'vi', 'R', 'DD', 1, 2, 2, 1, { on: { deploy: [dmg('ownFlagship', 2)] }, text: '출격: 아군 기함에 2 피해.' });
  S('vi_mogador', '보클랭', 'vi', 'R', 'DD', 2, 2, 2, 1, { on: { deploy: [lowHp([buff('self', 2, 1), grant('self', '기습')])] }, text: '출격: 아군 기함 내구도가 12 이하면 +2/+1, 기습을 얻는다.' });
  S('vi_malin', '르 말랭', 'vi', 'SR', 'DD', 2, 3, 2, 1, { kw: ['기습'], on: { deploy: [dmg('ownFlagship', 2)] }, text: '출격: 아군 기함에 2 피해.' });
  S('vi_galissonniere', '라 갈리소니에르', 'vi', 'R', 'CL', 3, 3, 3, 1, { on: { deploy: [lowHp([buff('self', 2, 2)])] }, text: '출격: 아군 기함 내구도가 12 이하면 +2/+2.' });
  S('vi_montcalm', '마르세예즈', 'vi', 'SR', 'CL', 3, 2, 3, 1, { on: { deploy: [dmg('ownFlagship', 3), draw(2)] }, text: '출격: 아군 기함에 3 피해. 카드 2장을 뽑는다.' });
  S('vi_algerie', '알제리', 'vi', 'SSR', 'CL', 4, 4, 4, 1, { gp: 5, on: { turnStart: [dmg('ownFlagship', 1), { type: 'fuel', v: 1 }] }, text: '내 턴 시작 시: 아군 기함에 1 피해, 연료 1을 얻는다.' });
  S('vi_dunkerque', '됭케르크', 'vi', 'SR', 'BB', 5, 5, 4, 2, { on: { deploy: [lowHp([grant('self', '기습'), grant('self', '정밀')])] }, text: '출격: 아군 기함 내구도가 12 이하면 기습과 정밀을 얻는다.' });
  S('vi_jeanbart', '장 바르', 'vi', 'UR', 'BB', 6, 6, 5, 2, { gp: 20, on: { deploy: [dmg('ownFlagship', 4), lowHp([dmg('enemyShips', 3)])] }, text: '출격: 아군 기함에 4 피해. 그 후 아군 기함 내구도가 12 이하면 모든 적 함선에 3 피해.' });
  T('vi_resolve', '결사 항전', 'vi', 'R', 0, { effects: [dmg('ownFlagship', 3), { type: 'fuel', v: 2 }], text: '아군 기함에 3 피해. 이번 턴에 연료 2를 얻는다.' });
  T('vi_adversity', '역경의 함대', 'vi', 'R', 2, { effects: [lowHp([buff('friendlyShips', 2, 0)], [buff('friendlyShips', 1, 0)])], text: '아군 함선 모두 +1/+0. 아군 기함 내구도가 12 이하면 대신 +2/+0.' });
  T('vi_blood', '피의 대가', 'vi', 'SR', 2, { target: 'enemyAny', effects: [dmg('ownFlagship', 2), dmg('target', 4)], text: '아군 기함에 2 피해. 적 함선 또는 기함 하나에 4 피해.' });
  T('vi_last', '최후의 일격', 'vi', 'SSR', 4, { gp: 5, target: 'enemyShip', effects: [lowHp([{ type: 'destroy', to: 'target' }], [dmg('target', 4)])], text: '적 함선 하나에 4 피해. 아군 기함 내구도가 12 이하면 대신 격침한다.' });

  // ═════════ 장비 ═════════
  // 이글 유니온
  E('eq_eu_127twin', '127mm 연장 양용포 Mk12', 'eu', 'R', 1, LIGHT, 1, 1, { kw: ['방공'] });
  E('eq_eu_533quint', '533mm 5연장 어뢰 Mk17', 'eu', 'R', 2, DD, 3, 0);
  E('eq_eu_152triple', '시제형 152mm 3연장포', 'eu', 'R', 2, CL, 2, 1);
  E('eq_eu_406triple', '406mm 3연장 주포 Mk6', 'eu', 'SR', 3, BB, 3, 2);
  E('eq_eu_hellcat', 'F6F 헬캣', 'eu', 'SR', 2, CV, 2, 1, { kw: ['방공'] });
  E('eq_eu_avenger', 'TBF 어벤저', 'eu', 'SR', 2, CV, 2, 0, { on: { equip: [dmg('randomEnemyShip', 2)] }, text: '장착: 무작위 적 함선 하나에 2 피해.' });
  E('eq_eu_bofors', '40mm 4연장 보포스 기관포', 'eu', 'R', 1, null, 0, 1, { kw: ['방공'] });
  E('eq_eu_sg', 'SG 레이더', 'eu', 'SSR', 2, null, 0, 1, { gp: 5, on: { equip: [{ type: 'maxFuel', v: 1 }] }, text: '장착: 최대 연료 +1.' });

  // 로열 네이비
  E('eq_rn_533quad', '533mm 4연장 어뢰', 'rn', 'R', 3, DD, 2, 1, { kw: ['기습'] });
  E('eq_rn_113twin', '113mm 연장 고사포', 'rn', 'R', 1, LIGHT, 1, 1, { kw: ['방공'] });
  E('eq_rn_152triple', '152mm 3연장 주포 Mk XXIII', 'rn', 'R', 2, CL, 2, 1);
  E('eq_rn_381twin', '381mm 연장 주포', 'rn', 'SR', 3, BB, 3, 1, { on: { equip: [draw(1)] }, text: '장착: 카드 1장을 뽑는다.' });
  E('eq_rn_swordfish', '소드피시', 'rn', 'R', 2, CV, 2, 0, { on: { equip: [dmg('randomEnemyShip', 1)] }, text: '장착: 무작위 적 함선 하나에 1 피해.' });
  E('eq_rn_firefly', '파이어플라이', 'rn', 'SR', 3, CV, 2, 2, { kw: ['방공'] });
  E('eq_rn_type281', '대공 레이더', 'rn', 'SR', 1, null, 0, 1, { on: { equip: [draw(1)] }, text: '장착: 카드 1장을 뽑는다.' });
  E('eq_rn_toolbox', '응급수리키트', 'rn', 'R', 1, null, 0, 2, { on: { turnEnd: [heal('self', 1)] }, text: '부여: 내 턴 종료 시 이 함선의 체력 1 회복.' });

  // 메탈 블러드
  E('eq_mb_128twin', '128mm SK C/41 연장 양용포', 'mb', 'R', 2, LIGHT, 1, 2, { kw: ['방공'] });
  E('eq_mb_533mag', '533mm 4연장 자기 어뢰', 'mb', 'R', 2, DD, 2, 1, { on: { death: [dmg('randomEnemyShip', 2)] }, text: '부여: 격침 시 무작위 적 함선 하나에 2 피해.' });
  E('eq_mb_203twin', '203mm SK C/34 연장 주포', 'mb', 'R', 2, CL, 2, 2);
  E('eq_mb_380twin', '380mm SK C/34 연장 주포', 'mb', 'SR', 3, BB, 3, 2);
  E('eq_mb_me155', 'Me-155A 함상전투기', 'mb', 'R', 2, CV, 2, 1);
  E('eq_mb_ju87', 'Ju-87C 슈투카', 'mb', 'SSR', 3, CV, 3, 0, { gp: 5, on: { equip: [dmg('randomEnemyShip', 2)] }, text: '장착: 무작위 적 함선 하나에 2 피해.' });
  E('eq_mb_37twin', '37mm 기관포', 'mb', 'R', 1, null, 0, 1, { kw: ['방공'] });
  E('eq_mb_armor', '크루프 강화 장갑판', 'mb', 'SR', 2, null, 0, 3, { kw: ['엄호'] });

  // 사쿠라 엠파이어
  E('eq_se_610quad', '610mm 4연장 산소어뢰', 'se', 'SR', 3, LIGHT, 3, 0, { kw: ['기습'] });
  E('eq_se_127twin', '127mm 연장 주포 3년식', 'se', 'R', 1, DD, 1, 1);
  E('eq_se_203twin', '203mm 연장 주포 3년식 2호', 'se', 'R', 2, CL, 2, 1);
  E('eq_se_410twin', '410mm 연장 주포', 'se', 'R', 3, BB, 3, 1);
  E('eq_se_460triple', '460mm 3연장 주포', 'se', 'SSR', 4, BB, 4, 1, { gp: 10, on: { equip: [dmg('enemyFlagship', 2)] }, text: '장착: 적 기함에 2 피해.' });
  E('eq_se_zero', '영식 함상전투기 52형', 'se', 'R', 3, CV, 2, 1, { kw: ['기습'] });
  E('eq_se_tenzan', '천산 함상공격기', 'se', 'SR', 2, CV, 3, 0, { on: { equip: [dmg('enemyFlagship', 1)] }, text: '장착: 적 기함에 1 피해.' });
  E('eq_se_25triple', '25mm 3연장 기관포', 'se', 'R', 1, null, 1, 0, { kw: ['방공'] });

  // 사르데냐 엠파이어 (서브)
  E('eq_sd_533triple', '533mm 3연장 어뢰', 'sd', 'R', 1, DD, 2, 0, { on: { death: [dmg('randomEnemyShip', 2)] }, text: '부여: 격침 시 무작위 적 함선 하나에 2 피해.' });
  E('eq_sd_381triple', '381mm 3연장 주포 Model 1934', 'sd', 'SR', 3, BB, 2, 2, { on: { equip: [{ type: 'swap', to: 'randomEnemyShip' }] }, text: '장착: 무작위 적 함선 하나의 공격력과 체력을 맞바꾼다.' });
  E('eq_sd_re2001', 'Re.2001 OR 함상전투기', 'sd', 'R', 2, CV, 2, 1);

  // 노스 유니온 (서브)
  E('eq_nu_130twin', '130mm B-2LM 연장 주포', 'nu', 'R', 1, DD, 1, 2);
  E('eq_nu_152triple', '152mm B-38 3연장 주포', 'nu', 'SR', 2, CL, 1, 2, { kw: ['엄호'] });
  E('eq_nu_406triple', '406mm B-37 3연장 주포', 'nu', 'SR', 3, BB, 2, 3);
  E('eq_nu_37', '37mm 70-K 기관포', 'nu', 'R', 1, null, 0, 1, { kw: ['방공'] });

  // 아이리스 리브레 (서브)
  E('eq_ir_138', '138.6mm 단장 주포 Mle 1929', 'ir', 'R', 1, DD, 2, 0);
  E('eq_ir_380quad', '380mm 4연장 주포 Mle 1935', 'ir', 'SR', 3, BB, 3, 2);
  E('eq_ir_d790', '드부아틴 D.790', 'ir', 'R', 2, CV, 1, 1, { on: { equip: [buff('randomOtherFriendlyShip', 1, 0)] }, text: '장착: 무작위 다른 아군 함선 하나에 +1/+0.' });

  // 비시아 성좌 (서브)
  E('eq_vi_550triple', '550mm 3연장 어뢰', 'vi', 'R', 1, DD, 3, 0, { on: { equip: [dmg('ownFlagship', 1)] }, text: '장착: 아군 기함에 1 피해.' });
  E('eq_vi_330quad', '330mm 4연장 주포 Mle 1931', 'vi', 'SR', 3, BB, 3, 1, { on: { equip: [dmg('ownFlagship', 2), lowHp([buff('self', 2, 0)])] }, text: '장착: 아군 기함에 2 피해. 그 후 아군 기함 내구도가 12 이하면 추가로 +2/+0.' });
  E('eq_vi_152triple', '152mm 3연장 주포 Mle 1930', 'vi', 'R', 2, CL, 2, 1, { on: { equip: [lowHp([buff('self', 1, 1)])] }, text: '장착: 아군 기함 내구도가 12 이하면 추가로 +1/+1.' });

  const CARDS = {};
  for (const c of list) CARDS[c.id] = c;
  const COLLECTIBLE = list.filter((c) => !c.token).map((c) => c.id);

  const equipLimit = (c) => (!c.types ? '공용' : c.types.map((t) => TYPES[t].name).join('·') + ' 전용');

  return { CARDS, FACTIONS, TYPES, KEYWORDS, COLLECTIBLE, equipLimit };
});
