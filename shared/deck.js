// 덱 규칙: 40장, 희귀도별 장수 제한, 동맹 진영 최대 12장, 제네시스 점수 한도.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./cards'));
  else root.AL_DECK = factory(root.AL_CARDS);
})(typeof self !== 'undefined' ? self : this, function ({ CARDS, FACTIONS, COLLECTIBLE }) {
  const DECK_SIZE = 40;
  const ALLY_MAX = 12;
  const RARITY_MAX = { UR: 1, SSR: 2, SR: 3, R: 4 };
  const MODES = {
    standard: { name: '기본', limit: 100 },
    unlimited: { name: '무제한', limit: Infinity },
  };

  // deck: { name, main, ally, cards: { cardId: count } }
  function validateDeck(deck, mode = 'standard') {
    const errors = [];
    if (!deck || typeof deck !== 'object') return { ok: false, errors: ['덱 데이터가 없습니다.'], list: [], points: 0, count: 0, allyCount: 0 };
    const modeInfo = MODES[mode] || MODES.standard;
    const { main, ally } = deck;
    if (!FACTIONS[main]) errors.push('메인 진영을 골라야 합니다.');
    if (!FACTIONS[ally]) errors.push('동맹 진영을 골라야 합니다.');
    if (FACTIONS[main] && FACTIONS[main].tier !== 'main') errors.push(`${FACTIONS[main].name}은(는) 서브 진영이라 메인으로 쓸 수 없습니다.`);
    if (main && main === ally) errors.push('메인과 동맹 진영은 달라야 합니다.');

    const list = [];
    let points = 0, allyCount = 0;
    for (const [id, nRaw] of Object.entries(deck.cards || {})) {
      const n = Math.floor(Number(nRaw));
      if (!n || n < 0) continue;
      const c = CARDS[id];
      if (!c || c.token) { errors.push(`알 수 없는 카드: ${id}`); continue; }
      if (c.faction !== main && c.faction !== ally) errors.push(`${c.name}: 메인/동맹 진영 카드가 아닙니다.`);
      if (n > RARITY_MAX[c.rarity]) errors.push(`${c.name}: ${c.rarity}는 최대 ${RARITY_MAX[c.rarity]}장입니다.`);
      if (c.faction === ally) allyCount += n;
      points += (c.gp || 0) * n;
      for (let i = 0; i < n; i++) list.push(id);
    }
    if (list.length !== DECK_SIZE) errors.push(`덱은 ${DECK_SIZE}장이어야 합니다. (현재 ${list.length}장)`);
    if (allyCount > ALLY_MAX) errors.push(`동맹 진영 카드는 최대 ${ALLY_MAX}장입니다. (현재 ${allyCount}장)`);
    if (points > modeInfo.limit) errors.push(`제네시스 점수가 한도(${modeInfo.limit})를 넘었습니다. (현재 ${points}점)`);
    return { ok: errors.length === 0, errors, list, points, count: list.length, allyCount };
  }

  // 진영 조합으로 자동 구성되는 스타터 덱
  function buildStarterDeck(main, ally, limit = MODES.standard.limit) {
    const cards = {};
    let total = 0, allyN = 0, points = 0;
    const pool = (f) => COLLECTIBLE.map((id) => CARDS[id]).filter((c) => c.faction === f).sort((a, b) => a.cost - b.cost);
    // 스타터 덱은 함선 위주: 장비 최대 8장, 명령·대응 최대 10장 (마지막에 모자라면 제한 해제)
    const kindCap = { equip: 8, tactic: 10, counter: 10 };
    const kindN = {};
    let capped = true;
    const tryAdd = (c, cap) => {
      if (total >= DECK_SIZE) return false;
      const group = c.kind === 'counter' ? 'tactic' : c.kind;
      if (capped && kindCap[group] !== undefined && (kindN[group] || 0) >= kindCap[group]) return false;
      const have = cards[c.id] || 0;
      if (have >= Math.min(cap, RARITY_MAX[c.rarity])) return false;
      if (points + (c.gp || 0) > limit) return false;
      if (c.faction === ally && allyN >= ALLY_MAX) return false;
      cards[c.id] = have + 1; total++; points += c.gp || 0;
      kindN[group] = (kindN[group] || 0) + 1;
      if (c.faction === ally) allyN++;
      return true;
    };
    const mainPool = pool(main), allyPool = pool(ally);
    for (let r = 1; r <= 3; r++) for (const c of mainPool) if (total < 28) tryAdd(c, r);
    for (let r = 1; r <= 2; r++) for (const c of allyPool) if (allyN < 10) tryAdd(c, r);
    for (let r = 1; r <= 4; r++) for (const c of mainPool) tryAdd(c, r);
    for (let r = 1; r <= 4; r++) for (const c of allyPool) tryAdd(c, r);
    capped = false;
    for (let r = 1; r <= 4; r++) for (const c of [...mainPool, ...allyPool]) tryAdd(c, r);
    return { name: `${FACTIONS[main].name} + ${FACTIONS[ally].name}`, main, ally, cards };
  }

  const MAIN_FACTIONS = Object.keys(FACTIONS).filter((k) => FACTIONS[k].tier === 'main');

  return { DECK_SIZE, ALLY_MAX, RARITY_MAX, MODES, MAIN_FACTIONS, validateDeck, buildStarterDeck };
});
