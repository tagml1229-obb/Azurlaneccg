'use strict';
// 게임 규칙 엔진. 서버가 유일한 진실 공급원이며, 클라이언트는 action만 보낸다.
const { CARDS, TYPES } = require('../shared/cards');

const RULES = {
  START_HP: 25,
  REAR_MAX: 4, // 기함이 한 칸을 차지
  FRONT_MAX: 5,
  HAND_MAX: 10,
  FUEL_CAP: 10, // 턴으로 늘어나는 최대 연료 한계
  FUEL_HARD_CAP: 20, // 카드 효과 포함 절대 한계
  LOW_HP: 12,
  SECRET_MAX: 5,
  EQUIP_MAX: 1, // 함선 한 척에 장착할 수 있는 장비 수
  START_HAND: [4, 5],
  LOG_MAX: 80,
};

class RuleError extends Error {}
const fail = (msg) => { throw new RuleError(msg); };

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

class Game {
  /**
   * @param {object} o
   * @param {string[][]} o.decks 두 플레이어의 카드 id 목록
   * @param {string[]} o.names
   * @param {() => number} [o.rng]
   * @param {0|1} [o.first]
   */
  constructor({ decks, names, rng = Math.random, first }) {
    this.rng = rng;
    this.seq = 1;
    this.first = first ?? (rng() < 0.5 ? 0 : 1);
    this.current = this.first;
    this.turnNumber = 0;
    this.winner = null; // 0 | 1 | -1(무승부)
    this.log = [];
    this.players = [0, 1].map((i) => ({
      name: names[i] || `플레이어 ${i + 1}`,
      hp: RULES.START_HP,
      maxFuel: 0,
      fuel: 0,
      deck: shuffle([...decks[i]], rng),
      hand: [],
      rear: [],
      secrets: [],
      fatigue: 0,
      flagPos: 0, // 후방에서 기함 왼쪽에 있는 함선 수 (기함의 칸 위치)
    }));
    this.front = { owner: null, units: [] };

    const second = 1 - this.first;
    this.addLog(`${this.players[this.first].name} 선공, ${this.players[second].name} 후공.`);
    this.draw(this.first, RULES.START_HAND[0]);
    this.draw(second, RULES.START_HAND[1]);
    // 멀리건: 두 플레이어가 교체할 카드를 고른 뒤 게임이 시작된다
    this.phase = 'mulligan';
    this.mulliganDone = [false, false];
    this.addLog('멀리건: 교체할 카드를 고르세요.');
  }

  doMulligan(p, { handIds }) {
    if (this.mulliganDone[p]) fail('이미 멀리건을 마쳤습니다.');
    const pl = this.players[p];
    const ids = Array.isArray(handIds) ? handIds : [];
    const out = pl.hand.filter((h) => ids.includes(h.id));
    pl.hand = pl.hand.filter((h) => !ids.includes(h.id));
    this.draw(p, out.length); // 새 카드를 먼저 뽑고
    for (const h of out) pl.deck.splice(Math.floor(this.rng() * (pl.deck.length + 1)), 0, h.cardId); // 버린 카드는 덱에 섞는다
    this.mulliganDone[p] = true;
    this.addLog(`${pl.name}이(가) 카드 ${out.length}장을 교체했다.`);
    if (this.mulliganDone[0] && this.mulliganDone[1]) {
      this.phase = 'play';
      this.addToHand(1 - this.first, 'supply');
      this.startTurn();
    }
  }

  // ───────── 유틸 ─────────
  addLog(text) {
    this.log.push({ n: this.turnNumber, text });
    if (this.log.length > RULES.LOG_MAX) this.log.shift();
  }
  // 화면 연출용 사건 (공격, 피해, 카드 사용 등). 판정에는 쓰지 않는다.
  emit(ev) {
    if (!this.events) this.events = [];
    this.evSeq = (this.evSeq || 0) + 1;
    this.events.push({ id: this.evSeq, ...ev });
    if (this.events.length > 80) this.events.shift();
  }
  refOf(t) { return t.flag !== undefined ? `f${t.flag}` : t.uid; }
  pick(arr) { return arr.length ? arr[Math.floor(this.rng() * arr.length)] : null; }
  name(p) { return this.players[p].name; }

  unitsOf(p) {
    const units = [...this.players[p].rear];
    if (this.front.owner === p) units.push(...this.front.units);
    return units;
  }
  allUnits() { return [...this.unitsOf(0), ...this.unitsOf(1)]; }

  locate(unit) {
    for (const p of [0, 1]) {
      const i = this.players[p].rear.indexOf(unit);
      if (i >= 0) return { zone: 'rear', arr: this.players[p].rear, idx: i };
    }
    const i = this.front.units.indexOf(unit);
    if (i >= 0) return { zone: 'front', arr: this.front.units, idx: i };
    return null;
  }

  findUnit(uid) { return this.allUnits().find((u) => u.uid === uid) || null; }

  // 'u12' → 유닛, 'f0'/'f1' → 기함
  parseRef(ref) {
    if (typeof ref !== 'string') return null;
    if (ref === 'f0' || ref === 'f1') return { flag: Number(ref[1]) };
    return this.findUnit(ref);
  }
  refId(t) { return t.flag !== undefined ? `f${t.flag}` : t.uid; }

  column(owner, zone) { return zone === 'front' ? 1 : owner === 0 ? 0 : 2; }

  // 함선 카드와 장착한 장비가 가진 같은 종류의 효과를 모은다
  fx(u, key) {
    const list = [...(CARDS[u.cardId].on[key] || [])];
    for (const id of u.equips) list.push(...((CARDS[id].on || {})[key] || []));
    return list.length ? list : null;
  }

  // 기함을 포함한 후방 줄 ('F' = 기함)
  rearLane(p) {
    const pl = this.players[p];
    const lane = [...pl.rear];
    lane.splice(pl.flagPos, 0, 'F');
    return lane;
  }

  // 후방 줄의 pos번째 칸(기함 포함 기준)에 함선을 넣는다
  insertRear(p, u, pos) {
    const pl = this.players[p];
    const lane = this.rearLane(p);
    const at = Number.isInteger(pos) ? Math.max(0, Math.min(pos, lane.length)) : lane.length;
    lane.splice(at, 0, u);
    pl.flagPos = lane.indexOf('F');
    pl.rear.splice(0, pl.rear.length, ...lane.filter((x) => x !== 'F'));
  }

  removeUnit(u) {
    const loc = this.locate(u);
    if (!loc) return;
    if (loc.zone === 'rear') {
      const pl = this.players[u.owner];
      if (loc.idx < pl.flagPos) pl.flagPos--;
    }
    loc.arr.splice(loc.idx, 1);
  }

  makeUnit(cardId, owner) {
    const c = CARDS[cardId];
    return {
      uid: `u${this.seq++}`, cardId, owner, name: c.name, type: c.type,
      atk: c.atk, hp: c.hp, maxHp: c.hp, op: c.op, // op: 운용 코스트 (이동·공격 공통)
      kw: [...c.kw], equips: [], summoned: true, moved: false, attacked: false, attacks: 0, stunned: false,
    };
  }

  addToHand(p, cardId) {
    const pl = this.players[p];
    if (pl.hand.length >= RULES.HAND_MAX) {
      this.addLog(`${pl.name}의 손패가 가득 차 [${CARDS[cardId].name}]이(가) 버려졌다.`);
      return;
    }
    pl.hand.push({ id: `h${this.seq++}`, cardId, costMod: 0 });
  }

  cost(h) { return Math.max(0, CARDS[h.cardId].cost + (h.costMod || 0)); }
  maxAttacks(u) { return u.kw.includes('연격') ? 2 : 1; }

  // 함선들에게 같은 종류의 트리거를 차례로 발동
  trigger(units, key, ctxFn) {
    for (const u of units) {
      if (this.winner !== null) return;
      const fx = this.fx(u, key);
      if (fx && this.locate(u)) this.runEffects(u.owner, fx, ctxFn ? ctxFn(u) : { self: u });
    }
  }

  draw(p, n = 1) {
    const pl = this.players[p];
    for (let i = 0; i < n; i++) {
      if (!pl.deck.length) {
        pl.fatigue++;
        pl.hp -= pl.fatigue;
        this.addLog(`${pl.name}의 덱이 비었다! 탈진으로 기함이 ${pl.fatigue} 피해를 입었다.`);
        continue;
      }
      this.addToHand(p, pl.deck.pop());
    }
  }

  checkWinner() {
    if (this.winner !== null) return;
    const dead = [0, 1].filter((p) => this.players[p].hp <= 0);
    if (dead.length === 2) { this.winner = -1; this.addLog('양쪽 기함이 동시에 격침되었다. 무승부!'); }
    else if (dead.length === 1) {
      this.winner = 1 - dead[0];
      this.addLog(`${this.name(dead[0])}의 기함이 격침되었다. ${this.name(this.winner)} 승리!`);
    }
  }

  // ───────── 턴 ─────────
  startTurn() {
    const p = this.current;
    const pl = this.players[p];
    this.turnNumber++;
    if (pl.maxFuel < RULES.FUEL_CAP) pl.maxFuel++;
    pl.fuel = pl.maxFuel;
    for (const u of this.unitsOf(p)) { u.summoned = false; u.moved = false; u.attacked = false; u.attacks = 0; }
    this.addLog(`── ${this.turnNumber}턴: ${pl.name} ──`);
    this.emit({ type: 'turn', p: this.current });
    this.draw(p, 1);
    this.checkWinner();
    this.trigger(this.unitsOf(p), 'turnStart');
    this.checkWinner();
  }

  endTurn() {
    const p = this.current;
    this.trigger(this.unitsOf(p), 'turnEnd');
    for (const u of this.unitsOf(p)) u.stunned = false; // 행동 불능은 자기 턴이 끝나면 풀린다
    this.checkWinner();
    if (this.winner !== null) return;
    this.current = 1 - p;
    this.startTurn();
  }

  // ───────── 대상 ─────────
  validTargets(p, spec) {
    const e = 1 - p;
    const ids = (units) => units.map((u) => u.uid);
    switch (spec) {
      case 'enemyShip': return ids(this.unitsOf(e));
      case 'friendlyShip': return ids(this.unitsOf(p));
      case 'anyShip': return ids(this.allUnits());
      case 'enemyAny': return [...ids(this.unitsOf(e)), `f${e}`];
      case 'any': return [...ids(this.allUnits()), 'f0', 'f1'];
      default: return [];
    }
  }

  resolveTo(p, to, ctx) {
    const e = 1 - p;
    const self = ctx.self;
    switch (to) {
      case 'target': return ctx.target ? [ctx.target] : [];
      case 'self': return self ? [self] : [];
      case 'trigger': return ctx.trigger ? [ctx.trigger] : [];
      case 'enemyShips': return this.unitsOf(e);
      case 'friendlyShips': return this.unitsOf(p);
      case 'otherFriendlyShips': return this.unitsOf(p).filter((u) => u !== self);
      case 'allShips': return this.allUnits();
      case 'enemyFront': return this.front.owner === e ? [...this.front.units] : [];
      case 'randomEnemyShip': return [this.pick(this.unitsOf(e))].filter(Boolean);
      case 'randomOtherShip': return [this.pick(this.allUnits().filter((u) => u !== self))].filter(Boolean);
      case 'randomOtherFriendlyShip': return [this.pick(this.unitsOf(p).filter((u) => u !== self))].filter(Boolean);
      case 'randomEnemyAny': return [this.pick([...this.unitsOf(e), { flag: e }])].filter(Boolean);
      case 'enemyFlagship': return [{ flag: e }];
      case 'ownFlagship': return [{ flag: p }];
      default: return [];
    }
  }

  label(t) { return t.flag !== undefined ? `${this.name(t.flag)}의 기함` : t.name; }

  damage(t, n, quiet) {
    if (n <= 0) return 0;
    if (t.flag !== undefined) this.players[t.flag].hp -= n;
    else {
      if (t.kw.includes('방벽')) {
        t.kw.splice(t.kw.indexOf('방벽'), 1);
        this.addLog(`${t.name}의 방벽이 피해를 막았다.`);
        this.emit({ type: 'shield', ref: t.uid });
        return 0;
      }
      t.hp -= n;
      (this.damagedQueue = this.damagedQueue || []).push(t);
    }
    this.emit({ type: 'damage', ref: this.refOf(t), n });
    if (!quiet) this.addLog(`${this.label(t)}에 ${n} 피해.`);
    return n;
  }

  cond(p, name, ctx) {
    const pl = this.players[p];
    switch (name) {
      case 'lowHp': return pl.hp <= RULES.LOW_HP;
      case 'enemyLowHp': return this.players[1 - p].hp <= RULES.LOW_HP;
      case 'controlFront': return this.front.owner === p;
      case 'enemyFront': return this.front.owner === 1 - p;
      case 'atFront': return !!ctx.self && this.front.units.includes(ctx.self);
      case 'selfDamaged': return !!ctx.self && ctx.self.hp < ctx.self.maxHp;
      case 'targetDead': return !!ctx.target && ctx.target.flag === undefined && !this.locate(ctx.target);
      default: return false;
    }
  }

  heal(t, n) {
    if (t.flag !== undefined) {
      const pl = this.players[t.flag];
      pl.hp = Math.min(RULES.START_HP, pl.hp + n);
    } else t.hp = Math.min(t.maxHp, t.hp + n);
    this.addLog(`${this.label(t)}이(가) ${n} 회복.`);
    this.emit({ type: 'heal', ref: this.refOf(t), n });
  }

  // ───────── 효과 ─────────
  runEffects(p, effects, ctx) {
    let negated = false;
    for (const e of effects) {
      if (this.winner !== null) break;
      if (this.runEffect(p, e, ctx)) negated = true;
      this.cleanup();
    }
    return negated;
  }

  runEffect(p, e, ctx) {
    if (e.times > 1) {
      for (let i = 0; i < e.times && this.winner === null; i++) { this.runEffect(p, { ...e, times: 1 }, ctx); this.cleanup(); }
      return false;
    }
    const pl = this.players[p];
    const ships = (ts) => ts.filter((t) => t.flag === undefined && this.locate(t));
    const targets = () => this.resolveTo(p, e.to, ctx).filter((t) => t.flag !== undefined || this.locate(t));
    const val = (v) => (v === 'selfAtk' ? (ctx.self ? ctx.self.atk : 0) : v);
    switch (e.type) {
      case 'if': {
        this.runEffects(p, this.cond(p, e.cond, ctx) ? e.then : e.else || [], ctx);
        break;
      }
      case 'dmg': for (const t of targets()) this.damage(t, val(e.v)); break;
      case 'dmgOverflow': { // 함선에 피해를 주고, 체력을 넘는 만큼은 적 기함에 (방벽에 막히면 넘치지 않음)
        const flag = this.parseRef(`f${1 - p}`);
        const ts = ships(targets());
        if (!ts.length) { this.damage(flag, val(e.v)); break; }
        for (const t of ts) {
          const before = Math.max(0, t.hp);
          const over = this.damage(t, val(e.v)) ? val(e.v) - before : 0;
          if (over > 0) { this.addLog(`남는 피해 ${over}이(가) 적 기함으로!`); this.damage(flag, over); }
        }
        break;
      }
      case 'stun':
        for (const t of ships(targets())) { t.stunned = true; this.addLog(`${t.name} 행동 불능!`); }
        break;
      case 'refresh':
        for (const t of ships(targets())) { t.attacks = 0; t.attacked = false; t.moved = false; t.summoned = false; this.addLog(`${t.name}이(가) 다시 행동할 수 있다.`); }
        break;
      case 'op':
        for (const t of ships(targets())) { t.op = Math.max(0, t.op + e.v); this.addLog(`${t.name}의 운용 코스트가 ${t.op}이(가) 되었다.`); }
        break;
      case 'addCard':
        for (let i = 0; i < (e.n || 1); i++) this.addToHand(e.who === 'enemy' ? 1 - p : p, e.card);
        this.addLog(`${(e.who === 'enemy' ? this.players[1 - p] : pl).name}의 손에 [${CARDS[e.card].name}] ${e.n || 1}장.`);
        break;
      case 'tutor': {
        const f = e.filter || {};
        const i = pl.deck.findLastIndex((id) => {
          const c = CARDS[id];
          return (!f.kind || c.kind === f.kind) && (!f.type || c.type === f.type) && (f.maxCost === undefined || c.cost <= f.maxCost);
        });
        if (i >= 0) { const [id] = pl.deck.splice(i, 1); this.addToHand(p, id); this.addLog(`${pl.name}이(가) 덱에서 카드를 찾아왔다.`); }
        break;
      }
      case 'handCost':
        for (const h of pl.hand) {
          const c = CARDS[h.cardId];
          if (!e.kind || c.kind === e.kind) h.costMod = (h.costMod || 0) + e.v;
        }
        this.addLog(`${pl.name}의 손패 ${e.kind === 'ship' ? '함선' : e.kind === 'tactic' ? '명령' : '카드'} 비용 ${e.v}.`);
        break;
      case 'advance':
        for (const t of ships(targets())) {
          if (this.front.owner === 1 - t.owner || this.front.units.length >= RULES.FRONT_MAX || this.locate(t).zone === 'front') continue;
          this.removeUnit(t);
          this.front.units.push(t);
          this.front.owner = t.owner;
          this.addLog(`${t.name}이(가) 전선으로 돌입했다.`);
        }
        break;
      case 'dmgRand': {
        for (const t of targets()) this.damage(t, e.min + Math.floor(this.rng() * (e.max - e.min + 1)));
        break;
      }
      case 'heal': for (const t of targets()) this.heal(t, e.v); break;
      case 'buff':
        for (const t of ships(targets())) {
          t.atk = Math.max(0, t.atk + (e.atk || 0));
          t.hp += e.hp || 0; t.maxHp += e.hp || 0;
          this.addLog(`${t.name} ${e.atk >= 0 ? '+' : ''}${e.atk || 0}/+${e.hp || 0}.`);
        }
        break;
      case 'draw':
        this.draw(p, e.v);
        if (e.who === 'both') this.draw(1 - p, e.v);
        break;
      case 'fuel': pl.fuel += e.v; this.addLog(`${pl.name}이(가) 연료 ${e.v}을(를) 얻었다.`); break;
      case 'maxFuel':
        pl.maxFuel = Math.min(RULES.FUEL_HARD_CAP, pl.maxFuel + e.v);
        this.addLog(`${pl.name}의 최대 연료 +${e.v}.`);
        break;
      case 'destroy': for (const t of ships(targets())) { t.hp = 0; this.addLog(`${t.name} 격침 명령!`); } break;
      case 'bounce':
        for (const t of ships(targets())) {
          this.removeUnit(t);
          this.addLog(`${t.name}이(가) 손으로 돌아갔다.${t.equips.length ? ' 장비는 사라졌다.' : ''}`);
          this.addToHand(t.owner, t.cardId);
        }
        this.updateFront();
        break;
      case 'swap':
        for (const t of ships(targets())) this.swapStats(t);
        break;
      case 'swapAll':
        for (const t of this.allUnits()) if (t !== ctx.self) this.swapStats(t);
        break;
      case 'setAtk': for (const t of ships(targets())) { t.atk = e.v; this.addLog(`${t.name}의 공격력이 ${e.v}이(가) 되었다.`); } break;
      case 'kw':
        for (const t of ships(targets())) if (!t.kw.includes(e.kw)) { t.kw.push(e.kw); this.addLog(`${t.name}이(가) ${e.kw}을(를) 얻었다.`); }
        break;
      case 'summon':
        for (let i = 0; i < (e.n || 1); i++) {
          if (pl.rear.length >= RULES.REAR_MAX) break;
          pl.rear.push(this.makeUnit(e.card, p));
          this.addLog(`${CARDS[e.card].name} 소환.`);
        }
        break;
      case 'negate': return true;
      default: break;
    }
    return false;
  }

  swapStats(t) {
    [t.atk, t.hp] = [t.hp, t.atk];
    t.maxHp = Math.max(t.hp, 1);
    this.addLog(`${t.name}의 공격력과 체력이 바뀌었다 (${t.atk}/${t.hp}).`);
  }

  updateFront() { if (!this.front.units.length) this.front.owner = null; }

  // 격침 처리. 격침 시 효과가 또 격침을 만들 수 있으므로 반복한다.
  cleanup() {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      for (let guard = 0; guard < 50; guard++) {
        const dead = this.allUnits().filter((u) => u.hp <= 0);
        if (!dead.length) break;
        for (const u of dead) {
          this.removeUnit(u);
          this.addLog(`${u.name} 격침.`);
        }
        this.updateFront();
        for (const u of dead) {
          const fx = this.fx(u, 'death');
          if (fx && this.winner === null) {
            for (const e of fx) this.runEffect(u.owner, e, { self: u });
          }
        }
        this.updateFront();
      }
      // 피격 후 살아남은 함선의 '피격 시' 효과
      for (let guard = 0; guard < 20 && this.damagedQueue && this.damagedQueue.length && this.winner === null; guard++) {
        const hit = [...new Set(this.damagedQueue)].filter((u) => this.locate(u) && u.hp > 0);
        this.damagedQueue = [];
        this.cleaning = false;
        this.trigger(hit, 'damaged');
        this.cleaning = true;
      }
      this.damagedQueue = [];
    } finally {
      this.cleaning = false;
    }
    this.checkWinner();
  }

  // 대응 카드 발동. 무효화 되었으면 true.
  fireSecrets(owner, trigger, ctx) {
    const pl = this.players[owner];
    let negated = false;
    for (const s of [...pl.secrets]) {
      const c = CARDS[s.cardId];
      if (c.trigger !== trigger || this.winner !== null) continue;
      pl.secrets.splice(pl.secrets.indexOf(s), 1);
      this.addLog(`${pl.name}의 대응 [${c.name}] 발동!`);
      this.emit({ type: 'secret', p: owner, cardId: c.id });
      if (this.runEffects(owner, c.effects, ctx)) { negated = true; break; }
    }
    return negated;
  }

  // ───────── 행동 가능 여부 ─────────
  canMove(p, u) {
    const loc = this.locate(u);
    if (!loc || loc.zone !== 'rear' || u.owner !== p) return '후방의 함선만 전선으로 이동할 수 있습니다.';
    if (u.stunned) return '행동 불능 상태입니다.';
    if (u.moved) return '이미 이동했습니다.';
    if (u.summoned && !u.kw.includes('기습')) return '출격한 턴에는 이동할 수 없습니다.';
    if (u.attacks > 0 && u.type !== 'DD') return '공격한 함선은 이동할 수 없습니다 (구축함 제외).';
    if (this.front.owner === 1 - p) return '적이 전선을 점령하고 있습니다.';
    if (this.front.units.length >= RULES.FRONT_MAX) return '전선이 가득 찼습니다.';
    if (this.players[p].fuel < u.op) return '연료가 부족합니다.';
    return null;
  }

  attackTargets(p, u) {
    const loc = this.locate(u);
    if (!loc || u.owner !== p) return [];
    const e = 1 - p;
    const col = this.column(p, loc.zone);
    const range = TYPES[u.type].range;
    const lanes = []; // 'F' = 적 기함
    if (this.front.owner === e) {
      const d = Math.abs(col - 1);
      if (d > 0 && d <= range) lanes.push([...this.front.units]);
    }
    if (Math.abs(col - this.column(e, 'rear')) <= range) lanes.push(this.rearLane(e));

    const items = [];
    for (const arr of lanes) arr.forEach((t, i) => items.push({ t, arr, i }));
    const id = (x) => (x.t === 'F' ? `f${e}` : x.t.uid);
    const isShip = (x) => x && x !== 'F';
    if (u.type === 'CV') {
      // 항모는 엄호를 무시. 방공 함선이 있으면 방공 함선만.
      const aa = items.filter((x) => isShip(x.t) && x.t.kw.includes('방공'));
      return (aa.length ? aa : items).map(id);
    }
    if (u.kw.includes('정밀')) return items.map(id); // 정밀: 엄호 무시
    // 엄호: 같은 줄 양옆(기함 포함)을 지킨다. 엄호 함선끼리는 서로 지키지 않는다.
    const covered = (x) => (x.t === 'F' || !x.t.kw.includes('엄호')) &&
      [x.arr[x.i - 1], x.arr[x.i + 1]].some((n) => isShip(n) && n.kw.includes('엄호'));
    return items.filter((x) => !covered(x)).map(id);
  }

  canAttack(p, u) {
    if (u.owner !== p || !this.locate(u)) return '내 함선이 아닙니다.';
    if (u.stunned) return '행동 불능 상태입니다.';
    if (u.attacks >= this.maxAttacks(u)) return '이미 공격했습니다.';
    if (u.summoned && !u.kw.includes('기습')) return '출격한 턴에는 공격할 수 없습니다.';
    if (u.moved && u.type !== 'DD') return '이동한 함선은 공격할 수 없습니다 (구축함 제외).';
    if (u.atk <= 0) return '공격력이 0입니다.';
    if (this.players[p].fuel < u.op) return '연료가 부족합니다.';
    return null;
  }

  cardTargets(p, c) {
    if (c.kind === 'equip') {
      // 장비: 내 함선 중 함종이 맞고 장비 칸이 남은 함선 (진영 무관)
      return this.unitsOf(p).filter((u) => (!c.types || c.types.includes(u.type)) && u.equips.length < RULES.EQUIP_MAX).map((u) => u.uid);
    }
    return c.target ? this.validTargets(p, c.target) : null;
  }

  canPlay(p, h) {
    const c = CARDS[h.cardId];
    const pl = this.players[p];
    if (pl.fuel < this.cost(h)) return '연료가 부족합니다.';
    if (c.kind === 'ship' && pl.rear.length >= RULES.REAR_MAX) return '후방이 가득 찼습니다.';
    if (c.kind === 'tactic' && c.target && !this.validTargets(p, c.target).length) return '대상이 없습니다.';
    if (c.kind === 'equip' && !this.cardTargets(p, c).length) return '장착할 수 있는 함선이 없습니다.';
    if (c.kind === 'counter') {
      if (pl.secrets.some((s) => s.cardId === c.id)) return '같은 대응 카드가 이미 깔려 있습니다.';
      if (pl.secrets.length >= RULES.SECRET_MAX) return '대응 카드는 최대 5장입니다.';
    }
    return null;
  }

  // ───────── 행동 처리 ─────────
  apply(p, action) {
    if (this.winner !== null) fail('게임이 끝났습니다.');
    if (!action || typeof action !== 'object') fail('잘못된 행동입니다.');
    if (action.type === 'concede') {
      this.winner = 1 - p;
      this.addLog(`${this.name(p)} 항복. ${this.name(1 - p)} 승리!`);
      return;
    }
    if (this.phase === 'mulligan') {
      if (action.type !== 'mulligan') fail('먼저 멀리건을 마쳐야 합니다.');
      this.doMulligan(p, action);
      return;
    }
    if (p !== this.current) fail('상대의 턴입니다.');
    switch (action.type) {
      case 'play': this.doPlay(p, action); break;
      case 'move': this.doMove(p, action); break;
      case 'attack': this.doAttack(p, action); break;
      case 'end': this.endTurn(); break;
      default: fail('알 수 없는 행동입니다.');
    }
    this.checkWinner();
  }

  doPlay(p, { handId, target, pos }) {
    const pl = this.players[p];
    const h = pl.hand.find((x) => x.id === handId);
    if (!h) fail('손에 없는 카드입니다.');
    const c = CARDS[h.cardId];
    const why = this.canPlay(p, h);
    if (why) fail(why);

    let tRef = null;
    if (c.target || c.kind === 'equip') {
      const valid = this.cardTargets(p, c);
      if (valid.length) {
        if (!valid.includes(target)) fail('대상을 골라야 합니다.');
        tRef = this.parseRef(target);
      }
    }

    pl.fuel -= this.cost(h);
    pl.hand.splice(pl.hand.indexOf(h), 1);

    if (c.kind === 'counter') {
      pl.secrets.push({ id: h.id, cardId: c.id });
      this.addLog(`${pl.name}이(가) 대응 카드를 깔았다.`);
      this.emit({ type: 'play', p, cardId: c.id, kind: 'counter' });
      return;
    }

    if (c.kind === 'tactic') {
      this.addLog(`${pl.name}: 명령 [${c.name}]${tRef ? ` → ${this.label(tRef)}` : ''}`);
      this.emit({ type: 'play', p, cardId: c.id, kind: 'tactic', target: tRef ? this.refOf(tRef) : null });
      if (this.fireSecrets(1 - p, 'enemyTactic', {})) { this.addLog(`[${c.name}]이(가) 무효화되었다.`); return; }
      this.runEffects(p, c.effects, { target: tRef });
      this.trigger(this.unitsOf(p), 'tactic');
      return;
    }

    if (c.kind === 'equip') {
      const u = tRef;
      this.emit({ type: 'play', p, cardId: c.id, kind: 'equip', target: u.uid });
      u.equips.push(c.id);
      u.atk += c.atk; u.hp += c.hp; u.maxHp += c.hp;
      for (const k of c.kw) if (!u.kw.includes(k)) u.kw.push(k);
      this.addLog(`${pl.name}: ${u.name}에 [${c.name}] 장착 (+${c.atk}/+${c.hp}${c.kw.length ? ', ' + c.kw.join(', ') : ''}).`);
      if (c.on && c.on.equip) this.runEffects(p, c.on.equip, { self: u });
      this.cleanup();
      return;
    }

    // 함선 출격 (pos: 기함을 포함한 후방 줄 기준 칸)
    const u = this.makeUnit(c.id, p);
    this.insertRear(p, u, pos);
    this.addLog(`${pl.name}: ${c.name} 출격.`);
    this.emit({ type: 'play', p, cardId: c.id, kind: 'ship', uid: u.uid, target: tRef ? this.refOf(tRef) : null });
    if (c.on.deploy) this.runEffects(p, c.on.deploy, { self: u, target: tRef });
    if (this.locate(u)) this.trigger(this.unitsOf(p).filter((o) => o !== u), 'allyDeploy', (o) => ({ self: o, trigger: u }));
    if (this.locate(u)) this.fireSecrets(1 - p, 'enemyDeploy', { trigger: u });
    this.cleanup();
  }

  doMove(p, { uid, pos }) {
    const u = this.findUnit(uid);
    if (!u) fail('함선을 찾을 수 없습니다.');
    const why = this.canMove(p, u);
    if (why) fail(why);
    const pl = this.players[p];
    pl.fuel -= u.op;
    this.removeUnit(u);
    const at = Number.isInteger(pos) ? Math.max(0, Math.min(pos, this.front.units.length)) : this.front.units.length;
    this.front.units.splice(at, 0, u);
    this.front.owner = p;
    u.moved = true;
    this.addLog(`${u.name}이(가) 전선으로 이동.`);
    this.trigger([u], 'move');
    if (this.locate(u)) this.fireSecrets(1 - p, 'enemyMove', { trigger: u });
    this.cleanup();
  }

  doAttack(p, { uid, target }) {
    const u = this.findUnit(uid);
    if (!u) fail('함선을 찾을 수 없습니다.');
    const why = this.canAttack(p, u);
    if (why) fail(why);
    if (!this.attackTargets(p, u).includes(target)) fail('공격할 수 없는 목표입니다.');
    const t = this.parseRef(target);
    const pl = this.players[p];
    pl.fuel -= u.op;
    u.attacked = true;
    u.attacks++;
    this.addLog(`${u.name} → ${this.label(t)} 공격!`);
    this.emit({ type: 'attack', p, from: u.uid, to: target, atype: u.type });
    this.trigger([u], 'attack', () => ({ self: u, target: t }));
    if (!this.locate(u) || this.winner !== null) return;
    if (t.flag === undefined && !this.locate(t)) return; // 공격 시 효과로 목표가 이미 격침

    if (t.flag !== undefined) {
      this.fireSecrets(t.flag, 'flagshipAttacked', { trigger: u });
      if (!this.locate(u) || u.hp <= 0) { this.cleanup(); return; }
      this.damage(t, u.atk);
      this.checkWinner();
      return;
    }

    let counter = t.atk;
    if (!(u.type === 'CV' && t.type === 'CV')) { // 항모끼리는 서로 피해를 준다
      if (t.type === 'CV') counter = 0; // 항모는 (항모가 아닌 상대에게) 반격하지 못한다
      if (u.type === 'CV' && !t.kw.includes('방공')) counter = 0; // 항모 공격은 반격받지 않는다 (방공 제외)
    }
    this.damage(t, u.atk);
    if (counter > 0) {
      this.emit({ type: 'counter', p: t.owner, from: t.uid, to: u.uid, atype: t.type });
      if (this.damage(u, counter, true)) this.addLog(`${u.name}이(가) 반격으로 ${counter} 피해.`);
    }
    this.cleanup();
    if (!this.locate(t) && this.locate(u)) this.trigger([u], 'kill', () => ({ self: u, trigger: t }));
  }

  // ───────── 플레이어별 화면 정보 ─────────
  view(p) {
    const unitView = (u) => ({
      uid: u.uid, cardId: u.cardId, owner: u.owner, name: u.name, type: u.type,
      atk: u.atk, hp: u.hp, maxHp: u.maxHp, op: u.op,
      kw: u.kw, equips: u.equips, summoned: u.summoned, moved: u.moved, attacked: u.attacked,
      attacks: u.attacks, maxAttacks: this.maxAttacks(u), stunned: u.stunned,
    });
    const myTurn = this.current === p && this.winner === null && this.phase === 'play';
    const actions = {};
    if (myTurn) {
      for (const u of this.unitsOf(p)) {
        const moveErr = this.canMove(p, u);
        const atkErr = this.canAttack(p, u);
        actions[u.uid] = {
          canMove: !moveErr, moveErr,
          targets: atkErr ? [] : this.attackTargets(p, u), atkErr,
        };
      }
    }
    return {
      you: p,
      current: this.current,
      first: this.first,
      turnNumber: this.turnNumber,
      winner: this.winner,
      phase: this.phase,
      mulliganDone: this.mulliganDone,
      rules: { REAR_MAX: RULES.REAR_MAX, FRONT_MAX: RULES.FRONT_MAX, START_HP: RULES.START_HP, LOW_HP: RULES.LOW_HP },
      players: this.players.map((pl, i) => ({
        name: pl.name, hp: pl.hp, fuel: pl.fuel, maxFuel: pl.maxFuel,
        deckCount: pl.deck.length, handCount: pl.hand.length, fatigue: pl.fatigue,
        secrets: i === p ? pl.secrets.map((s) => s.cardId) : pl.secrets.length,
        rear: pl.rear.map(unitView), flagPos: pl.flagPos,
      })),
      front: { owner: this.front.owner, units: this.front.units.map(unitView) },
      hand: this.players[p].hand.map((h) => {
        const err = myTurn ? this.canPlay(p, h) : this.phase === 'mulligan' ? '멀리건 중입니다.' : '상대의 턴입니다.';
        return { id: h.id, cardId: h.cardId, cost: this.cost(h), playable: !err, err, targets: myTurn ? this.cardTargets(p, CARDS[h.cardId]) : null };
      }),
      actions,
      log: this.log.slice(-40),
      // 상대가 깐 대응 카드는 이름을 숨긴다
      events: (this.events || []).map((e) => (e.type === 'play' && e.kind === 'counter' && e.p !== p ? { ...e, cardId: null } : e)),
    };
  }
}

module.exports = { Game, RuleError, RULES };
