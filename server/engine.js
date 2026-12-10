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
  EQUIP_MAX: 2, // 함선 한 척에 장착할 수 있는 장비 수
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
    this.addToHand(second, 'supply');
    this.startTurn();
  }

  // ───────── 유틸 ─────────
  addLog(text) {
    this.log.push({ n: this.turnNumber, text });
    if (this.log.length > RULES.LOG_MAX) this.log.shift();
  }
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
      atk: c.atk, hp: c.hp, maxHp: c.hp, move: c.move, atkCost: c.atkCost,
      kw: [...c.kw], equips: [], summoned: true, moved: false, attacked: false,
    };
  }

  addToHand(p, cardId) {
    const pl = this.players[p];
    if (pl.hand.length >= RULES.HAND_MAX) {
      this.addLog(`${pl.name}의 손패가 가득 차 [${CARDS[cardId].name}]이(가) 버려졌다.`);
      return;
    }
    pl.hand.push({ id: `h${this.seq++}`, cardId });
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
    for (const u of this.unitsOf(p)) { u.summoned = false; u.moved = false; u.attacked = false; }
    this.addLog(`── ${this.turnNumber}턴: ${pl.name} ──`);
    this.draw(p, 1);
    this.checkWinner();
    for (const u of this.unitsOf(p)) {
      if (this.winner !== null) break;
      const fx = this.fx(u, 'turnStart');
      if (fx && this.locate(u)) this.runEffects(p, fx, { self: u });
    }
    this.checkWinner();
  }

  endTurn() {
    const p = this.current;
    for (const u of this.unitsOf(p)) {
      if (this.winner !== null) break;
      const fx = this.fx(u, 'turnEnd');
      if (fx && this.locate(u)) this.runEffects(p, fx, { self: u });
    }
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
    if (n <= 0) return;
    if (t.flag !== undefined) this.players[t.flag].hp -= n;
    else t.hp -= n;
    if (!quiet) this.addLog(`${this.label(t)}에 ${n} 피해.`);
  }

  heal(t, n) {
    if (t.flag !== undefined) {
      const pl = this.players[t.flag];
      pl.hp = Math.min(RULES.START_HP, pl.hp + n);
    } else t.hp = Math.min(t.maxHp, t.hp + n);
    this.addLog(`${this.label(t)}이(가) ${n} 회복.`);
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
    const pl = this.players[p];
    const ships = (ts) => ts.filter((t) => t.flag === undefined && this.locate(t));
    const targets = () => this.resolveTo(p, e.to, ctx).filter((t) => t.flag !== undefined || this.locate(t));
    switch (e.type) {
      case 'if': {
        const ok = e.cond === 'lowHp' ? pl.hp <= RULES.LOW_HP : false;
        this.runEffects(p, ok ? e.then : e.else || [], ctx);
        break;
      }
      case 'dmg': for (const t of targets()) this.damage(t, e.v); break;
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
      if (this.runEffects(owner, c.effects, ctx)) { negated = true; break; }
    }
    return negated;
  }

  // ───────── 행동 가능 여부 ─────────
  canMove(p, u) {
    const loc = this.locate(u);
    if (!loc || loc.zone !== 'rear' || u.owner !== p) return '후방의 함선만 전선으로 이동할 수 있습니다.';
    if (u.moved) return '이미 이동했습니다.';
    if (u.summoned && !u.kw.includes('기습')) return '출격한 턴에는 이동할 수 없습니다.';
    if (u.attacked && u.type !== 'DD') return '공격한 함선은 이동할 수 없습니다 (구축함 제외).';
    if (this.front.owner === 1 - p) return '적이 전선을 점령하고 있습니다.';
    if (this.front.units.length >= RULES.FRONT_MAX) return '전선이 가득 찼습니다.';
    if (this.players[p].fuel < u.move) return '연료가 부족합니다.';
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
    // 엄호: 같은 줄 양옆(기함 포함)을 지킨다. 엄호 함선끼리는 서로 지키지 않는다.
    const covered = (x) => (x.t === 'F' || !x.t.kw.includes('엄호')) &&
      [x.arr[x.i - 1], x.arr[x.i + 1]].some((n) => isShip(n) && n.kw.includes('엄호'));
    return items.filter((x) => !covered(x)).map(id);
  }

  canAttack(p, u) {
    if (u.owner !== p || !this.locate(u)) return '내 함선이 아닙니다.';
    if (u.attacked) return '이미 공격했습니다.';
    if (u.summoned && !u.kw.includes('기습')) return '출격한 턴에는 공격할 수 없습니다.';
    if (u.moved && u.type !== 'DD') return '이동한 함선은 공격할 수 없습니다 (구축함 제외).';
    if (u.atk <= 0) return '공격력이 0입니다.';
    if (this.players[p].fuel < u.atkCost) return '연료가 부족합니다.';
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
    if (pl.fuel < c.cost) return '연료가 부족합니다.';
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

    pl.fuel -= c.cost;
    pl.hand.splice(pl.hand.indexOf(h), 1);

    if (c.kind === 'counter') {
      pl.secrets.push({ id: h.id, cardId: c.id });
      this.addLog(`${pl.name}이(가) 대응 카드를 깔았다.`);
      return;
    }

    if (c.kind === 'tactic') {
      this.addLog(`${pl.name}: 명령 [${c.name}]${tRef ? ` → ${this.label(tRef)}` : ''}`);
      if (this.fireSecrets(1 - p, 'enemyTactic', {})) { this.addLog(`[${c.name}]이(가) 무효화되었다.`); return; }
      this.runEffects(p, c.effects, { target: tRef });
      return;
    }

    if (c.kind === 'equip') {
      const u = tRef;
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
    if (c.on.deploy) this.runEffects(p, c.on.deploy, { self: u, target: tRef });
    if (this.locate(u)) this.fireSecrets(1 - p, 'enemyDeploy', { trigger: u });
    this.cleanup();
  }

  doMove(p, { uid, pos }) {
    const u = this.findUnit(uid);
    if (!u) fail('함선을 찾을 수 없습니다.');
    const why = this.canMove(p, u);
    if (why) fail(why);
    const pl = this.players[p];
    pl.fuel -= u.move;
    this.removeUnit(u);
    const at = Number.isInteger(pos) ? Math.max(0, Math.min(pos, this.front.units.length)) : this.front.units.length;
    this.front.units.splice(at, 0, u);
    this.front.owner = p;
    u.moved = true;
    this.addLog(`${u.name}이(가) 전선으로 이동.`);
    this.fireSecrets(1 - p, 'enemyMove', { trigger: u });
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
    pl.fuel -= u.atkCost;
    u.attacked = true;
    this.addLog(`${u.name} → ${this.label(t)} 공격!`);

    if (t.flag !== undefined) {
      this.fireSecrets(t.flag, 'flagshipAttacked', { trigger: u });
      if (!this.locate(u) || u.hp <= 0) { this.cleanup(); return; }
      this.damage(t, u.atk);
      this.checkWinner();
      return;
    }

    let counter = t.atk;
    if (t.type === 'CV') counter = 0; // 항모는 반격하지 못한다
    if (u.type === 'CV' && !t.kw.includes('방공')) counter = 0; // 항모 공격은 반격받지 않는다
    this.damage(t, u.atk);
    if (counter > 0) this.damage(u, counter, true), this.addLog(`${u.name}이(가) 반격으로 ${counter} 피해.`);
    this.cleanup();
  }

  // ───────── 플레이어별 화면 정보 ─────────
  view(p) {
    const unitView = (u) => ({
      uid: u.uid, cardId: u.cardId, owner: u.owner, name: u.name, type: u.type,
      atk: u.atk, hp: u.hp, maxHp: u.maxHp, move: u.move, atkCost: u.atkCost,
      kw: u.kw, equips: u.equips, summoned: u.summoned, moved: u.moved, attacked: u.attacked,
    });
    const myTurn = this.current === p && this.winner === null;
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
      rules: { REAR_MAX: RULES.REAR_MAX, FRONT_MAX: RULES.FRONT_MAX, START_HP: RULES.START_HP, LOW_HP: RULES.LOW_HP },
      players: this.players.map((pl, i) => ({
        name: pl.name, hp: pl.hp, fuel: pl.fuel, maxFuel: pl.maxFuel,
        deckCount: pl.deck.length, handCount: pl.hand.length, fatigue: pl.fatigue,
        secrets: i === p ? pl.secrets.map((s) => s.cardId) : pl.secrets.length,
        rear: pl.rear.map(unitView), flagPos: pl.flagPos,
      })),
      front: { owner: this.front.owner, units: this.front.units.map(unitView) },
      hand: this.players[p].hand.map((h) => {
        const err = myTurn ? this.canPlay(p, h) : '상대의 턴입니다.';
        return { id: h.id, cardId: h.cardId, playable: !err, err, targets: myTurn ? this.cardTargets(p, CARDS[h.cardId]) : null };
      }),
      actions,
      log: this.log.slice(-40),
    };
  }
}

module.exports = { Game, RuleError, RULES };
