/* global io, AL_CARDS, AL_DECK */
'use strict';
const { CARDS, FACTIONS, TYPES, KEYWORDS, COLLECTIBLE, equipLimit } = AL_CARDS;
const { validateDeck, buildStarterDeck, MODES, RARITY_MAX, DECK_SIZE, ALLY_MAX, MAIN_FACTIONS } = AL_DECK;

const $ = (s) => document.querySelector(s);
// 일러스트가 있는 카드 (tools/import_art.py 가 shared/art.js 를 만든다)
const ART = new Set((window.AL_ART && window.AL_ART.ids) || []);
const artVar = (id) => (ART.has(id) ? `--art:url('art/${id}.webp');` : '');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const RARITY_ORDER = { R: 0, SR: 1, SSR: 2, UR: 3 };

// ───────── 저장소 ─────────
const STARTERS = [['eu', 'nu'], ['rn', 'ir'], ['mb', 'vi'], ['se', 'sd'], ['eu', 'rn'], ['rn', 'se'], ['mb', 'eu'], ['se', 'mb']]
  .map(([m, a]) => ({ ...buildStarterDeck(m, a), key: `starter:${m}-${a}`, starter: true }));

// 저장소가 막힌 환경(시크릿 모드, 샌드박스)에서도 메모리로 동작
const memStore = {};
function sget(area, k) { try { return window[area].getItem(k); } catch { return memStore[area + k] ?? null; } }
function sset(area, k, v) {
  try { if (v === null) window[area].removeItem(k); else window[area].setItem(k, v); }
  catch { memStore[area + k] = v; }
}
const store = {
  get name() { return sget('localStorage', 'al_name') || ''; },
  set name(v) { sset('localStorage', 'al_name', v); },
  get decks() { try { return JSON.parse(sget('localStorage', 'al_decks')) || []; } catch { return []; } },
  set decks(v) { sset('localStorage', 'al_decks', JSON.stringify(v)); },
  get deckKey() { return sget('localStorage', 'al_deck') || STARTERS[0].key; },
  set deckKey(v) { sset('localStorage', 'al_deck', v); },
  get session() { try { return JSON.parse(sget('sessionStorage', 'al_session')); } catch { return null; } },
  set session(v) { sset('sessionStorage', 'al_session', v ? JSON.stringify(v) : null); },
};

// confirm() 대신: 버튼을 한 번 더 누르면 확정
function confirmClick(btn, label) {
  if (btn.dataset.armed) return true;
  const old = btn.textContent;
  btn.dataset.armed = '1';
  btn.textContent = label;
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 3000);
  return false;
}

if (window.AL_OFFLINE) document.body.classList.add('offline');
function allDecks() { return [...store.decks.map((d) => ({ ...d, key: `my:${d.id}` })), ...STARTERS]; }
function currentDeck() { return allDecks().find((d) => d.key === store.deckKey) || STARTERS[0]; }
const tierName = (k) => (FACTIONS[k].tier === 'main' ? '메인' : '서브');

// ───────── 공통 UI ─────────
let toastTimer;
function toast(msg, info) {
  if (!msg) return;
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (info ? ' info' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
}

function showScreen(name) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${name}`));
  document.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === name));
  document.querySelector('.topnav nav').classList.toggle('hidden', name === 'game');
  if (name === 'decks') renderDeckEditor();
  if (name === 'lobby') renderLobby();
}
document.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => showScreen(b.dataset.nav)));

const SHORT_TYPE = { DD: '구축', CL: '순양', BB: '전함', CV: '항모' };
// 직접 그린 작은 아이콘 (이모티콘 대신)
const svg = (body, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const HULL = '<path d="M1.5 14.5h21l-3.2 4.5H4.7z"/>';
const ICON = {
  DD: svg(`${HULL}<path d="M8 11h5v3.5H8z"/><path d="M14 8.5h2.2v6H14z"/>`),
  CL: svg(`${HULL}<path d="M4.5 11.5h4v3h-4zM15.5 11.5h4v3h-4z"/><path d="M10 8h4v6.5h-4z"/>`),
  BB: svg(`${HULL}<path d="M3.5 11.5h4v3h-4zM16.5 11.5h4v3h-4z"/><path d="M9.5 4.5h5v10h-5z"/><path d="M8.5 8h7v2h-7z"/>`),
  CV: svg('<path d="M1 12.5h22v2H1z"/><path d="M3 14.5h18l-2.5 4.5h-13z"/><path d="M16 8.5h3v4h-3z"/><path d="M5 10.6l4-1 4 1-4 .6z"/>'),
  tactic: svg('<path d="M10.2 3h3.6l-.6 11h-2.4z"/><circle cx="12" cy="18.5" r="2"/>'),
  counter: svg('<path d="M12 2.5l8 3v5.5c0 5-3.4 8.8-8 10.5C7.4 19.8 4 16 4 11V5.5z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10.8 7h2.4l-.3 6h-1.8z"/><circle cx="12" cy="16" r="1.4"/>'),
  equip: svg('<circle cx="12" cy="12" r="3.4" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M10.6 1.8h2.8l.5 3.1 2.2.9 2.5-1.8 2 2-1.8 2.5.9 2.2 3.1.5v2.8l-3.1.5-.9 2.2 1.8 2.5-2 2-2.5-1.8-2.2.9-.5 3.1h-2.8l-.5-3.1-2.2-.9-2.5 1.8-2-2 1.8-2.5-.9-2.2-3.1-.5v-2.8l3.1-.5.9-2.2-1.8-2.5 2-2 2.5 1.8 2.2-.9z" fill="none" stroke="currentColor" stroke-width="1.6"/>'),
  엄호: svg('<path d="M12 1.8l8.5 3.2v6c0 5.4-3.6 9.4-8.5 11.2C7.1 20.4 3.5 16.4 3.5 11V5z"/>'),
  보호: svg('<path d="M12 2.5l8 3v5.5c0 5-3.4 8.8-8 10.5C7.4 19.8 4 16 4 11V5.5z" fill="none" stroke="currentColor" stroke-width="2.4"/>'),
  방공: svg('<path d="M21 15.5v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0v5l-8 5v2l8-2.5V18l-2 1.5V21l3.5-1 3.5 1v-1.5L13 18v-4.5z"/>'),
  방벽: svg('<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="2" opacity=".7"/>'),
  기습: svg('<path d="M13.5 1.5L4 14h6.5l-1.5 8.5L19 9.5h-6.5z"/>'),
  연격: svg('<path d="M3 5l7 7-7 7M12 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="3"/>'),
  정밀: svg('<circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M11 1h2v6h-2zM11 17h2v6h-2zM1 11h6v2H1zM17 11h6v2h-6z"/><circle cx="12" cy="12" r="1.8"/>'),
  stun: svg('<path d="M11 1h2v22h-2z"/><path d="M11 1h2v22h-2z" transform="rotate(60 12 12)"/><path d="M11 1h2v22h-2z" transform="rotate(-60 12 12)"/>'),
  sleep: svg('<path d="M4 4h8v2l-5 6h5v2H4v-2l5-6H4zM14 12h6v1.6l-3.6 4.4H20V20h-6v-1.6l3.6-4.4H14z"/>'),
  gear: '',
};
ICON.gear = ICON.equip;
const KW_ORDER = ['엄호', '방공', '방벽', '기습', '연격', '정밀'];

// 카드: 위 띠(코스트·운용·이름) / 큰 그림(아래쪽에 공격력·함종·체력) / 아래 설명 칸
function cardHTML(cardId, { extra = '', cls = '', attrs = '', cost } = {}) {
  const c = CARDS[cardId];
  const f = FACTIONS[c.faction];
  const costCls = cost === undefined || cost === c.cost ? '' : cost < c.cost ? 'cheaper' : 'pricier';
  const typeName = c.kind === 'ship' ? TYPES[c.type].name
    : c.kind === 'tactic' ? '명령' : c.kind === 'equip' ? `${c.types ? c.types.map((t) => SHORT_TYPE[t]).join('·') : '공용'} 장비` : '대응';
  const centerIcon = c.kind === 'ship' ? ICON[c.type] : ICON[c.kind];
  const badges = c.kind === 'ship'
    ? `<span class="cb atk">${c.atk}</span><span class="cb typ" title="${typeName}">${centerIcon}</span><span class="cb hp">${c.hp}</span>`
    : c.kind === 'equip'
      ? `<span class="cb atk">+${c.atk}</span><span class="cb typ" title="${typeName}">${centerIcon}</span><span class="cb hp">+${c.hp}</span>`
      : `<span class="cb typ" title="${typeName}">${centerIcon}</span>`;
  const kws = c.kw || [];
  const kwLine = kws.length ? `<div class="ckw">${kws.map((k) => `<span>${ICON[k] || ''}${k}</span>`).join('')}${c.kind === 'equip' ? '<span class="muted">부여</span>' : ''}</div>` : '';
  return `<div class="card r-${c.rarity} k-${c.kind} ${ART.has(c.id) ? 'has-art' : ''} ${cls}" style="--fc:${f ? f.color : '#666'};${artVar(c.id)}" data-card="${c.id}" ${attrs}>
    <div class="chead">
      <div class="ccost ${costCls}" title="${c.kind === 'ship' ? '출격 비용 / 운용 코스트' : '비용'}">${cost === undefined ? c.cost : cost}${c.kind === 'ship' ? `<sub title="운용 코스트">${c.op}</sub>` : ''}</div>
      <div class="cname">${esc(c.name)}</div>
    </div>
    <div class="cart">${ART.has(c.id) ? '' : `<div class="cart-ph">${centerIcon}</div>`}<div class="cbadges">${badges}</div></div>
    <div class="cbody">${kwLine}<div class="ctext">${esc(c.text || '')}</div><div class="cfoot"><span class="cfac">${f ? f.name : ''}</span> · ${typeName}</div></div>
    ${extra}
  </div>`;
}

// ───────── 소켓 ─────────
const socket = io();
let S = null; // 서버에서 받은 최신 상태 { room, game, deadline, serverNow }
let clockSkew = 0;

socket.on('connect', () => {
  $('#conn').textContent = window.AL_OFFLINE ? 'AI 연습 전용판' : '서버 연결됨';
  $('#conn').className = 'conn ok';
  const sess = store.session;
  if (sess) {
    socket.emit('room:rejoin', sess, (r) => {
      if (r.error) { store.session = null; S = null; showScreen('lobby'); }
    });
  }
});
// 접속 현황 (서버판에서만 옴)
socket.on('stats', (st) => {
  const el = $('#online');
  if (!el) return;
  el.innerHTML = `<i></i><span>접속 <b>${st.online}</b>명 · 대전 <b>${st.pvpGames}</b>판 · AI 연습 <b>${st.aiGames}</b>판${st.quickWaiting ? ' · <span class="q">빠른 대전 상대 기다리는 중</span>' : ''}</span>`;
  el.classList.remove('hidden');
});
socket.on('disconnect', () => { $('#conn').textContent = '연결 끊김 — 재접속 중…'; $('#conn').className = 'conn bad'; });

socket.on('state', (st) => {
  const prev = S;
  S = st;
  clockSkew = st.serverNow - Date.now();
  if (st.game) {
    if (!prev || !prev.game || prev.game.turnNumber !== st.game.turnNumber) sel = null;
    if (!$('#screen-game').classList.contains('active')) showScreen('game');
    // 새 게임(첫 접속·재접속·재대결)이면 지난 연출 없이 바로 그린다
    const evs = st.game.events || [];
    const maxId = evs.length ? evs[evs.length - 1].id : 0;
    const fresh = !prev || !prev.game || maxId < lastEv;
    if (fresh) {
      lastEv = maxId;
      ['#lane-opp', '#lane-front', '#lane-me', '#hand'].forEach((q) => { $(q).innerHTML = ''; });
    }
    renderGame(fresh ? null : prev.game);
  } else {
    renderWaiting();
  }
});

function enterRoom(r) {
  if (r.error) return toast(r.error);
  store.session = { code: r.code, token: r.token };
}
function act(action) {
  clearArrow();
  socket.emit('game:action', action, (r) => { if (r && r.error) toast(r.error); });
  sel = null;
}

// ───────── 로비 ─────────
function renderLobby() {
  $('#in-name').value = store.name;
  const sel = $('#in-deck');
  const mine = store.decks;
  sel.innerHTML =
    (mine.length ? `<optgroup label="내 덱">${mine.map((d) => `<option value="my:${d.id}">${esc(d.name)}</option>`).join('')}</optgroup>` : '') +
    `<optgroup label="스타터 덱">${STARTERS.map((d) => `<option value="${d.key}">${esc(d.name)}</option>`).join('')}</optgroup>`;
  sel.value = currentDeck().key;
  $('#in-mode').innerHTML = Object.entries(MODES).map(([k, m]) => `<option value="${k}">${m.name} 모드${isFinite(m.limit) ? ` (${m.limit}점)` : ''}</option>`).join('');
  updateDeckStatus();
  renderWaiting();
}
function updateDeckStatus() {
  const d = currentDeck();
  const std = validateDeck(d, 'standard');
  const unl = validateDeck(d, 'unlimited');
  $('#deck-status').innerHTML = `${d.count ?? std.count}장 · 제네시스 ${std.points}점 · ` +
    (std.ok ? '<span style="color:var(--green)">기본 모드 사용 가능</span>' : unl.ok ? '<span style="color:var(--gold)">무제한 모드만 가능</span>' : `<span style="color:var(--red)">${esc(std.errors[0])}</span>`);
}
$('#in-name').addEventListener('change', (e) => { store.name = e.target.value.trim(); });
$('#in-deck').addEventListener('change', (e) => { store.deckKey = e.target.value; updateDeckStatus(); });

function lobbyPayload() {
  store.name = $('#in-name').value.trim();
  const d = currentDeck();
  return { name: store.name || '지휘관', deck: { main: d.main, ally: d.ally, cards: d.cards } };
}
$('#btn-practice').addEventListener('click', () => socket.emit('room:practice', lobbyPayload(), enterRoom));
$('#btn-quick').addEventListener('click', () => socket.emit('room:quick', lobbyPayload(), enterRoom));
$('#btn-create').addEventListener('click', () => socket.emit('room:create', { ...lobbyPayload(), mode: $('#in-mode').value }, enterRoom));
$('#btn-join').addEventListener('click', () => socket.emit('room:join', { ...lobbyPayload(), code: $('#in-code').value }, enterRoom));
$('#btn-cancel').addEventListener('click', () => {
  socket.emit('room:leave', {}, () => {});
  store.session = null; S = null; renderWaiting();
});
$('#btn-copy').addEventListener('click', () => {
  if (!S) return;
  const url = `${location.origin}${location.pathname}?room=${S.room.code}`;
  navigator.clipboard.writeText(url).then(() => toast('초대 링크를 복사했습니다.', true), () => toast(url, true));
});

function renderWaiting() {
  const waiting = S && S.room && !S.game;
  $('#waiting').classList.toggle('hidden', !waiting);
  if (!waiting) return;
  $('#wait-code').textContent = S.room.isPublic ? '매칭 중' : S.room.code;
  $('#wait-desc').textContent = S.room.isPublic ? '빠른 대전 상대를 찾고 있습니다…' : `${S.room.modeName} 모드 · 친구에게 코드나 링크를 보내 주세요.`;
  $('#btn-copy').classList.toggle('hidden', S.room.isPublic);
}

// URL의 ?room=CODE 로 바로 참가
{
  const code = new URLSearchParams(location.search).get('room');
  if (code) $('#in-code').value = code.toUpperCase();
}

// ───────── 덱 편집 ─────────
let editing = null; // { id, name, main, ally, cards }
function newDeck() {
  return { id: Date.now().toString(36), name: '새 덱', main: 'eu', ally: 'nu', cards: {} };
}
function renderDeckEditor() {
  if (!editing) {
    const cur = currentDeck();
    editing = cur.starter ? { ...newDeck(), name: cur.name, main: cur.main, ally: cur.ally, cards: { ...cur.cards } }
      : JSON.parse(JSON.stringify(store.decks.find((d) => `my:${d.id}` === cur.key)));
  }
  if (FACTIONS[editing.main].tier !== 'main') {
    toast(`${FACTIONS[editing.main].name}은(는) 서브 진영이라 메인으로 쓸 수 없어 메인 진영을 바꿨습니다.`, true);
    editing.main = MAIN_FACTIONS.find((k) => k !== editing.ally);
    for (const id of Object.keys(editing.cards)) if (![editing.main, editing.ally].includes(CARDS[id].faction)) delete editing.cards[id];
  }
  // 내 덱 목록
  $('#my-decks').innerHTML = store.decks.map((d) => `<div class="deck-item ${editing.id === d.id ? 'sel' : ''}" data-id="${d.id}">${esc(d.name)}<div class="small">${FACTIONS[d.main].name} + ${FACTIONS[d.ally].name}</div></div>`).join('') ||
    '<div class="small">저장된 덱이 없습니다.</div>';
  const fOpts = (keys, v) => keys.map((k) => `<option value="${k}" ${k === v ? 'selected' : ''}>${FACTIONS[k].name} (${tierName(k)})</option>`).join('');
  $('#de-name').value = editing.name;
  $('#de-main').innerHTML = fOpts(MAIN_FACTIONS, editing.main);
  $('#de-ally').innerHTML = fOpts(Object.keys(FACTIONS).filter((k) => k !== editing.main), editing.ally);
  renderCollection();
  renderDeckContents();
}
function renderCollection() {
  const filter = $('#de-filter').value;
  const facs = filter === 'main' ? [editing.main] : filter === 'ally' ? [editing.ally] : [editing.main, editing.ally];
  const kind = $('#de-kind').value;
  const kindOk = (c) => kind === 'all' || (kind === 'tactic' ? ['tactic', 'counter'].includes(c.kind) : c.kind === kind);
  const ids = COLLECTIBLE.filter((id) => facs.includes(CARDS[id].faction) && kindOk(CARDS[id]))
    .sort((a, b) => (CARDS[a].faction === editing.main ? 0 : 1) - (CARDS[b].faction === editing.main ? 0 : 1) || CARDS[a].cost - CARDS[b].cost || CARDS[a].name.localeCompare(CARDS[b].name));
  $('#de-cards').innerHTML = ids.map((id) => {
    const n = editing.cards[id] || 0;
    return cardHTML(id, { cls: n >= RARITY_MAX[CARDS[id].rarity] ? 'dim' : '', extra: n ? `<div class="owned">${n}/${RARITY_MAX[CARDS[id].rarity]}</div>` : '' });
  }).join('');
}
function renderDeckContents() {
  const v = validateDeck(editing, 'standard');
  const ids = Object.keys(editing.cards).filter((id) => editing.cards[id] > 0)
    .sort((a, b) => CARDS[a].cost - CARDS[b].cost || CARDS[a].name.localeCompare(CARDS[b].name));
  $('#de-title').textContent = editing.name || '덱';
  $('#de-stats').innerHTML = `카드 <b>${v.count}</b>/${DECK_SIZE} · 동맹 <b>${v.allyCount}</b>/${ALLY_MAX} · 제네시스 <b>${v.points}</b>/${MODES.standard.limit}점`;
  const unl = validateDeck(editing, 'unlimited');
  $('#de-errors').className = 'errors' + (v.ok ? ' ok' : '');
  $('#de-errors').innerHTML = v.ok ? '✓ 기본 모드 사용 가능' : v.errors.map(esc).join('<br>') + (unl.ok ? '<br><span style="color:var(--gold)">무제한 모드는 사용 가능</span>' : '');
  $('#de-list').innerHTML = ids.map((id) => {
    const c = CARDS[id];
    return `<div class="deck-row" data-card="${id}" style="--fc:${FACTIONS[c.faction].color}"><span class="c">${c.cost}</span><span class="n">${esc(c.name)}</span><span class="x">×${editing.cards[id]}</span></div>`;
  }).join('');
}
function changeCount(id, d) {
  const c = CARDS[id];
  const n = Math.max(0, Math.min(RARITY_MAX[c.rarity], (editing.cards[id] || 0) + d));
  if (n) editing.cards[id] = n; else delete editing.cards[id];
  renderCollection(); renderDeckContents();
}
// 덱 편집: 카드를 덱 칸으로 끌어 놓으면 추가, 왼쪽 클릭은 상세 정보(제네시스 점수 포함), 우클릭은 빼기
let deDrag = null;
$('#de-cards').addEventListener('click', (e) => {
  if (deDrag && deDrag.done) { deDrag = null; return; }
  const el = e.target.closest('[data-card]');
  if (!el) return;
  if (hoverEl === el) return hideInfo();
  hideInfo(); hoverEl = el; showInfo(el);
});
$('#de-cards').addEventListener('dblclick', (e) => { const el = e.target.closest('[data-card]'); if (el) { hideInfo(); changeCount(el.dataset.card, 1); } });
$('#de-cards').addEventListener('contextmenu', (e) => { const el = e.target.closest('[data-card]'); if (el) { e.preventDefault(); hideInfo(); changeCount(el.dataset.card, -1); } });
$('#de-list').addEventListener('click', (e) => { const el = e.target.closest('[data-card]'); if (el) changeCount(el.dataset.card, -1); });
document.addEventListener('click', (e) => {
  if ($('#screen-decks').classList.contains('active') && !e.target.closest('#de-cards')) hideInfo();
});
$('#de-cards').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const el = e.target.closest('[data-card]');
  if (el) deDrag = { el, id: el.dataset.card, x0: e.clientX, y0: e.clientY };
});
document.addEventListener('pointermove', (e) => {
  if (!deDrag || deDrag.done) return;
  if (!deDrag.ghost) {
    if (Math.hypot(e.clientX - deDrag.x0, e.clientY - deDrag.y0) < 7) return;
    hideInfo();
    const r = deDrag.el.getBoundingClientRect();
    deDrag.w = r.width; deDrag.h = r.height;
    deDrag.ghost = nodeFrom(cardHTML(deDrag.id, { cls: 'dragcard' }));
    deDrag.ghost.style.width = `${r.width}px`;
    document.body.appendChild(deDrag.ghost);
    deDrag.el.classList.add('drag-src');
  }
  const over = inside($('.deck-contents').getBoundingClientRect(), e.clientX, e.clientY);
  $('.deck-contents').classList.toggle('drop-target', over);
  deDrag.ghost.classList.toggle('will-play', over);
  deDrag.ghost.style.transform = `translate(${e.clientX - deDrag.w / 2}px, ${e.clientY - deDrag.h * 0.4}px) rotate(${Math.max(-8, Math.min(8, (e.clientX - deDrag.x0) / 40))}deg) scale(.85)`;
});
document.addEventListener('pointerup', (e) => {
  if (!deDrag || deDrag.done) { if (deDrag && !deDrag.ghost) deDrag = null; return; }
  const d = deDrag;
  if (!d.ghost) { deDrag = null; return; } // 그냥 클릭
  d.done = true; // 이어지는 click은 무시
  setTimeout(() => { if (deDrag === d) deDrag = null; }, 0);
  const deck = $('.deck-contents');
  deck.classList.remove('drop-target');
  d.el.classList.remove('drag-src');
  const gh = d.ghost;
  if (inside(deck.getBoundingClientRect(), e.clientX, e.clientY)) {
    const before = editing.cards[d.id] || 0;
    changeCount(d.id, 1);
    if ((editing.cards[d.id] || 0) === before) toast(`${CARDS[d.id].rarity} 카드는 ${RARITY_MAX[CARDS[d.id].rarity]}장까지 넣을 수 있습니다.`);
    const row = document.querySelector(`#de-list [data-card="${d.id}"]`);
    if (row) { row.scrollIntoView({ block: 'nearest' }); row.animate([{ background: 'rgba(242,193,78,.5)' }, { background: 'rgba(0,0,0,.2)' }], { duration: 600 }); }
    gh.animate([{ opacity: 1 }, { opacity: 0, transform: gh.style.transform + ' scale(.6)' }], { duration: 180 }).finished.then(() => gh.remove(), () => gh.remove());
  } else {
    const r = d.el.getBoundingClientRect();
    gh.style.transition = 'transform .22s ease-out';
    gh.style.transform = `translate(${r.left}px, ${r.top}px)`;
    setTimeout(() => gh.remove(), 230);
  }
});
$('#de-name').addEventListener('input', (e) => { editing.name = e.target.value; $('#de-title').textContent = editing.name; });
$('#de-filter').addEventListener('change', renderCollection);
$('#de-kind').addEventListener('change', renderCollection);
function onFactionChange() {
  editing.main = $('#de-main').value;
  editing.ally = $('#de-ally').value;
  if (editing.main === editing.ally) editing.ally = Object.keys(FACTIONS).find((k) => k !== editing.main);
  for (const id of Object.keys(editing.cards)) if (![editing.main, editing.ally].includes(CARDS[id].faction)) delete editing.cards[id];
  renderDeckEditor();
}
$('#de-main').addEventListener('change', onFactionChange);
$('#de-ally').addEventListener('change', onFactionChange);
$('#btn-autofill').addEventListener('click', () => {
  if (editing.main === editing.ally) return toast('메인과 동맹 진영은 달라야 합니다.');
  editing.cards = buildStarterDeck(editing.main, editing.ally).cards;
  renderCollection(); renderDeckContents();
});
$('#btn-clear').addEventListener('click', () => { editing.cards = {}; renderCollection(); renderDeckContents(); });
$('#btn-newdeck').addEventListener('click', () => { editing = newDeck(); renderDeckEditor(); });
$('#btn-save').addEventListener('click', () => {
  editing.name = editing.name.trim() || '이름 없는 덱';
  const decks = store.decks;
  const i = decks.findIndex((d) => d.id === editing.id);
  if (i >= 0) decks[i] = editing; else decks.push(editing);
  store.decks = decks;
  store.deckKey = `my:${editing.id}`;
  editing = JSON.parse(JSON.stringify(editing));
  toast('저장했습니다. 로비에서 이 덱이 선택됩니다.', true);
  renderDeckEditor();
});
$('#btn-delete').addEventListener('click', () => {
  if (!store.decks.some((d) => d.id === editing.id)) { editing = newDeck(); return renderDeckEditor(); }
  if (!confirmClick($('#btn-delete'), '한 번 더 누르면 삭제')) return;
  store.decks = store.decks.filter((d) => d.id !== editing.id);
  if (store.deckKey === `my:${editing.id}`) store.deckKey = STARTERS[0].key;
  editing = newDeck();
  renderDeckEditor();
});
$('#my-decks').addEventListener('click', (e) => {
  const el = e.target.closest('[data-id]');
  if (!el) return;
  editing = JSON.parse(JSON.stringify(store.decks.find((d) => d.id === el.dataset.id)));
  renderDeckEditor();
});
document.addEventListener('mouseover', (e) => {
  if (!$('#screen-decks').classList.contains('active')) return;
  const el = e.target.closest('#de-list [data-card]');
  if (el) el.title = CARDS[el.dataset.card].text || '';
});

// ───────── 게임 화면 ─────────
let sel = null;
// sel: { kind:'play', id, step:'pos'|'target', pos } | { kind:'unit', uid }

function G() { return S && S.game; }
function me() { return G().players[G().you]; }
function opp() { return G().players[1 - G().you]; }
function myTurn() { return G().current === G().you && G().winner === null && G().phase !== 'mulligan'; }
function findUnitView(ref) {
  const g = G();
  if (!g) return null;
  return [...g.players[0].rear, ...g.players[1].rear, ...g.front.units].find((u) => u.uid === ref) || null;
}

function targetSet() {
  const g = G();
  if (!sel || !myTurn()) return new Set();
  if (sel.kind === 'unit') return new Set((g.actions[sel.uid] || {}).targets || []);
  if (sel.kind === 'play' && sel.step === 'target') {
    const h = g.hand.find((x) => x.id === sel.id);
    return new Set((h && h.targets) || []);
  }
  return new Set();
}

function fuelHTML(p) {
  const cells = [];
  const n = Math.max(p.maxFuel, p.fuel);
  for (let i = 0; i < n; i++) cells.push(`<i class="${i < p.fuel ? (i >= p.maxFuel ? 'extra' : 'on') : ''}"></i>`);
  return `<div class="fuel" title="연료">⛽ ${p.fuel}/${p.maxFuel} ${cells.join('')}</div>`;
}

function unitHTML(u, { mine, targets, covered }) {
  const g = G();
  const c = CARDS[u.cardId];
  const a = mine && myTurn() ? g.actions[u.uid] : null;
  const ready = a && (a.canMove || a.targets.length);
  const cls = ['unit',
    ART.has(u.cardId) ? 'has-art' : '',
    u.kw.includes('방벽') ? 'shielded' : '',
    u.stunned ? 'stunned' : '',
    ready ? 'ready' : '',
    mine && myTurn() && !ready ? 'done' : '',
    sel && sel.kind === 'unit' && sel.uid === u.uid ? 'sel' : '',
    targets.has(u.uid) ? 'targetable' : '',
  ].join(' ');
  // 오른쪽 작은 아이콘: 키워드, 보호받는 중, 장비, 상태
  const icons = [];
  for (const k of KW_ORDER) if (u.kw.includes(k)) icons.push(`<i class="ki k-${k}" title="${k}: ${esc(KEYWORDS[k])}">${ICON[k]}${k === '연격' && u.attacks ? `<b>${u.attacks}/${u.maxAttacks}</b>` : ''}</i>`);
  if (covered) icons.push(`<i class="ki k-보호" title="엄호를 받는 중: 옆의 엄호 함선을 먼저 격침해야 공격할 수 있음">${ICON.보호}</i>`);
  if (u.equips.length) icons.push(`<i class="ki k-equip" title="${esc(u.equips.map((id) => CARDS[id].name).join(', '))}">${ICON.gear}</i>`);
  if (u.stunned) icons.push(`<i class="ki k-stun" title="행동 불능">${ICON.stun}</i>`);
  else if (u.summoned && !u.kw.includes('기습')) icons.push(`<i class="ki k-sleep" title="이번 턴에 출격 (행동 불가)">${ICON.sleep}</i>`);
  return `<div class="${cls}" data-ref="${u.uid}" data-flip="${u.uid}" data-card="${u.cardId}" style="--fc:${FACTIONS[c.faction].color};${artVar(u.cardId)}">
    <div class="uhead"><span class="uop" title="운용 코스트">${u.op}</span><span class="uname">${esc(u.name)}</span></div>
    ${ART.has(u.cardId) ? '' : `<div class="uph">${ICON[u.type]}</div>`}
    <div class="ukis">${icons.join('')}</div>
    <div class="ubadges"><span class="cb atk ${u.atk > c.atk ? 'buffed' : u.atk < c.atk ? 'nerfed' : ''}">${u.atk}</span><span class="cb typ" title="${TYPES[u.type].name}">${ICON[u.type]}</span><span class="cb hp ${u.hp < u.maxHp ? 'hurt' : u.maxHp > c.hp ? 'buffed' : ''}">${u.hp}</span></div>
  </div>`;
}

function flagHTML(pIdx, targets, covered) {
  const p = G().players[pIdx];
  const low = p.hp <= G().rules.LOW_HP;
  return `<div class="flag ${targets.has('f' + pIdx) ? 'targetable' : ''}" data-ref="f${pIdx}" data-flip="f${pIdx}" style="--fc:${p.color || '#f2c14e'}">
    <div class="flabel">기함</div><div class="fhp ${low ? 'low' : ''}">${p.hp}</div>
    ${covered ? `<div class="ukis"><i class="ki k-보호" title="엄호를 받는 중">${ICON.보호}</i></div>` : ''}</div>`;
}

// 엄호 판정 (엔진과 같은 규칙): 엄호 함선 양옆(기함 포함)은 보호받는다. 엄호 함선끼리는 서로 지키지 않는다.
function coveredSet(items) {
  const isCover = (x) => x && x !== 'F' && x !== 'P' && x.kw.includes('엄호');
  const out = new Set();
  items.forEach((x, i) => {
    if (x === 'P' || isCover(x)) return;
    if (isCover(items[i - 1]) || isCover(items[i + 1])) out.add(x === 'F' ? 'F' : x.uid);
  });
  return out;
}

// 줄 하나의 내용물: [{ key, html }]. 같은 key의 요소는 다시 만들지 않고 재사용한다 (그래야 움직임이 이어진다).
// flag: 기함 주인(후방 줄일 때). 기함은 flagPos 칸에 들어가고, 칸 번호(data-pos)는 기함을 포함해 센다.
function laneItems(label, units, { mine, gaps, targets, flag, pending }) {
  const items = [...units];
  if (flag !== undefined) items.splice(G().players[flag].flagPos, 0, 'F');
  if (pending) items.splice(pending.pos, 0, 'P');
  const out = [{ key: 'label', html: `<div class="lane-label">${label}</div>` }];
  const cov = coveredSet(items.filter((x) => x !== 'P'));
  items.forEach((u, i) => {
    if (gaps) out.push({ key: `gap${i}`, html: `<div class="gap" data-pos="${i}"></div>` });
    if (u === 'F') out.push({ key: 'flag', html: flagHTML(flag, targets, cov.has('F')) });
    else if (u === 'P') {
      const c = CARDS[pending.cardId];
      out.push({ key: 'pending', html: `<div class="unit pending ${ART.has(c.id) ? 'has-art' : ''}" id="pending" data-card="${c.id}" style="--fc:${FACTIONS[c.faction].color};${artVar(c.id)}">
        <div class="uhead"><span class="uop">${c.op}</span><span class="uname">${esc(c.name)}</span></div>
        ${ART.has(c.id) ? '' : `<div class="uph">${ICON[c.type]}</div>`}
        <div class="ubadges"><span class="cb atk">${c.atk}</span><span class="cb typ">${ICON[c.type]}</span><span class="cb hp">${c.hp}</span></div></div>` });
    } else out.push({ key: u.uid, html: unitHTML(u, { mine, targets, covered: cov.has(u.uid) }) });
  });
  if (gaps) out.push({ key: `gap${items.length}`, html: `<div class="gap" data-pos="${items.length}"></div>` });
  return out;
}

const tpl = document.createElement('template');
function nodeFrom(html) { tpl.innerHTML = html.trim(); return tpl.content.firstElementChild; }
function syncChildren(el, items) {
  const old = new Map();
  for (const c of el.children) if (c.dataset.k) old.set(c.dataset.k, c);
  items.forEach((it, i) => {
    let node = old.get(it.key);
    if (node && node.__html !== it.html) {
      const fresh = nodeFrom(it.html);
      for (const a of [...node.attributes]) if (a.name !== 'data-k') node.removeAttribute(a.name);
      for (const a of fresh.attributes) node.setAttribute(a.name, a.value);
      node.innerHTML = fresh.innerHTML;
      node.__html = it.html;
    }
    if (!node) { node = nodeFrom(it.html); node.dataset.k = it.key; node.__html = it.html; }
    old.delete(it.key);
    if (el.children[i] !== node) el.insertBefore(node, el.children[i] || null);
  });
  for (const n of old.values()) n.remove();
}

// ───────── 움직임 (FLIP) ─────────
// 그리기 전 위치를 기억해 두었다가, 새 위치로 옮겨진 요소를 원래 자리에서 미끄러지듯 옮긴다.
function snapshot() {
  const m = new Map();
  document.querySelectorAll('#screen-game [data-flip]').forEach((el) => {
    m.set(el.dataset.flip, { rect: el.getBoundingClientRect(), el, clone: el.cloneNode(true) });
  });
  return m;
}
const ghosts = new Map(); // 사라진 함선의 잔상 (격침 연출용)
function applyFlip(snap, hitAt) {
  const seen = new Set();
  document.querySelectorAll('#screen-game [data-flip]').forEach((el) => {
    const k = el.dataset.flip;
    seen.add(k);
    const o = snap.get(k);
    if (!o) {
      if (!snap.size) return; // 첫 화면은 그냥 보여 준다
      const fromDeck = k.startsWith('h');
      el.animate(fromDeck
        ? [{ transform: 'translate(160px, 40px) rotate(8deg)', opacity: 0 }, { transform: 'none', opacity: 1 }]
        : [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1.08)', opacity: 1, offset: .7 }, { transform: 'none' }],
      { duration: fromDeck ? 380 : 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
      return;
    }
    const r = el.getBoundingClientRect();
    const dx = o.rect.left - r.left, dy = o.rect.top - r.top;
    if (Math.abs(dx) + Math.abs(dy) > 1) {
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  });
  for (const [k, o] of snap) {
    if (seen.has(k) || k.startsWith('h') || !o.el.classList.contains('unit')) continue;
    const gh = o.clone;
    gh.classList.add('ghost');
    Object.assign(gh.style, { position: 'fixed', left: `${o.rect.left}px`, top: `${o.rect.top}px`, width: `${o.rect.width}px`, height: `${o.rect.height}px`, margin: 0 });
    document.body.appendChild(gh);
    ghosts.set(k, gh);
    const delay = (hitAt.get(k) ?? -150) + 250;
    gh.animate([
      { opacity: 1, transform: 'none', filter: 'none' },
      { opacity: 1, transform: 'scale(1.05)', filter: 'brightness(2) saturate(0)', offset: .25 },
      { opacity: 0, transform: 'scale(.6) rotate(-8deg) translateY(20px)', filter: 'brightness(.5) saturate(0)' },
    ], { duration: 650, delay, easing: 'ease-in', fill: 'both' }).finished.then(() => { gh.remove(); ghosts.delete(k); }, () => { gh.remove(); ghosts.delete(k); });
  }
}

function elOf(ref) { return ghosts.get(ref) || document.querySelector(`#screen-game [data-flip="${ref}"]`); }
function rectOf(ref, snap) {
  const el = elOf(ref);
  if (el && el.isConnected) return el.getBoundingClientRect();
  return snap.get(ref)?.rect || null;
}

// ───────── 사건 연출 ─────────
let lastEv = 0;
// 함종별 공격 연출에서 첫 명중까지 걸리는 시간(ms)과 전체 길이
const FX_HIT = { DD: 260, CL: 360, BB: 560, CV: 820 };
const FX_LEN = { DD: 620, CL: 760, BB: 900, CV: 1250 };
function eventTimes(evs) {
  // 각 사건이 몇 ms 뒤에 보일지 정하고, 함선별 마지막으로 맞은 시각을 기록한다 (격침 연출을 그 뒤로 미룸)
  let t = 0;
  let impact = null; // 직전 공격이 명중하는 시각: 뒤따르는 피해 숫자를 여기에 맞춘다
  const hitAt = new Map();
  const plan = [];
  for (const e of evs) {
    if (e.type === 'play') { impact = null; if (e.p !== G().you) { plan.push([e, t]); t += 650; } }
    else if (e.type === 'secret') { impact = null; plan.push([e, t]); t += 650; }
    else if (e.type === 'attack') {
      plan.push([e, t]);
      impact = t + (FX_HIT[e.atype] || 300);
      t += FX_LEN[e.atype] || 600;
    } else if (e.type === 'counter') {
      const start = Math.max(impact ?? t, (impact ?? t) + 120);
      plan.push([e, start]);
      impact = start + (FX_HIT[e.atype] || 300);
      t = Math.max(t, start + (FX_LEN[e.atype] || 600));
    } else if (e.type === 'damage' || e.type === 'heal' || e.type === 'shield') {
      const at = impact ?? Math.max(0, t - 120);
      plan.push([e, at]);
      if (e.type === 'damage') hitAt.set(e.ref, at);
    } else plan.push([e, t]);
  }
  return { plan, hitAt };
}
function playEvents(plan, snap) {
  for (const [e, t] of plan) {
    setTimeout(() => {
      if (!G()) return;
      switch (e.type) {
        case 'play': return showPlayed(e.cardId, e.kind === 'counter' ? '대응 카드를 깔았다' : e.kind === 'ship' ? '출격' : e.kind === 'equip' ? '장착' : '명령');
        case 'secret': return showPlayed(e.cardId, '대응 발동!');
        case 'attack': case 'counter': return fireFx(e.atype, e.from, e.to, snap);
        case 'damage': return floatNum(e.ref, `-${e.n}`, 'dmg', snap);
        case 'heal': return floatNum(e.ref, `+${e.n}`, 'heal', snap);
        case 'shield': return floatNum(e.ref, '방벽!', 'shield', snap);
        case 'turn': if (e.p === G().you && G().winner === null) banner('내 턴'); return;
        default:
      }
    }, t);
  }
}

// ───────── 함종별 공격 연출 ─────────
function fxEl(cls, x, y, html = '') {
  const d = document.createElement('div');
  d.className = `fx ${cls}`;
  d.innerHTML = html;
  d.style.left = `${x}px`; d.style.top = `${y}px`;
  document.body.appendChild(d);
  return d;
}
function fxAnim(el, frames, opt) { return el.animate(frames, { fill: 'forwards', ...opt }).finished.then(() => el.remove(), () => el.remove()); }
// a → b 로 날아가는 탄 (arc: 위로 휘는 정도)
function shot(a, b, { cls, dur, delay = 0, arc = 0, spread = 0 }) {
  const ox = (Math.random() - 0.5) * spread, oy = (Math.random() - 0.5) * spread;
  const bx = b[0] + ox, by = b[1] + oy;
  const el = fxEl(cls, a[0], a[1]);
  const frames = [];
  for (let i = 0; i <= 10; i++) {
    const k = i / 10;
    const x = a[0] + (bx - a[0]) * k, y = a[1] + (by - a[1]) * k - Math.sin(Math.PI * k) * arc;
    const nx = a[0] + (bx - a[0]) * (k + 0.05), ny = a[1] + (by - a[1]) * (k + 0.05) - Math.sin(Math.PI * Math.min(1, k + 0.05)) * arc;
    const ang = Math.atan2(ny - y, nx - x) * 180 / Math.PI;
    frames.push({ transform: `translate(${x - a[0]}px, ${y - a[1]}px) translate(-50%, -50%) rotate(${ang}deg)`, offset: k });
  }
  el.style.opacity = 0;
  setTimeout(() => { el.style.opacity = 1; }, delay);
  fxAnim(el, frames, { duration: dur, delay, easing: 'linear' });
  return [bx, by];
}
function boom(x, y, size, delay = 0, kind = 'boom') {
  setTimeout(() => {
    const el = fxEl(kind, x, y);
    el.style.width = el.style.height = `${size}px`;
    fxAnim(el, [
      { transform: 'translate(-50%, -50%) scale(.15)', opacity: 1 },
      { transform: 'translate(-50%, -50%) scale(1)', opacity: .95, offset: .35 },
      { transform: 'translate(-50%, -50%) scale(1.25)', opacity: 0 },
    ], { duration: kind === 'spark' ? 220 : size > 80 ? 700 : 450, easing: 'ease-out' });
  }, delay);
}
function muzzle(x, y, size, delay = 0) { boom(x, y, size, delay, 'muzzle'); }
function shake(el, power, delay = 0, dur = 260) {
  if (!el) return;
  setTimeout(() => el.animate([
    { transform: 'none' }, { transform: `translate(${-power}px, ${power / 2}px)` }, { transform: `translate(${power}px, ${-power / 2}px)` },
    { transform: `translate(${-power / 2}px, ${power / 3}px)` }, { transform: 'none' },
  ], { duration: dur }), delay);
}
function recoil(el, a, b, dist, delay = 0) {
  if (!el) return;
  const dx = a[0] - b[0], dy = a[1] - b[1], l = Math.hypot(dx, dy) || 1;
  setTimeout(() => el.animate([{ transform: 'none' }, { transform: `translate(${dx / l * dist}px, ${dy / l * dist}px)`, offset: .2 }, { transform: 'none' }], { duration: 320, easing: 'ease-out' }), delay);
}
function fireFx(type, from, to, snap) {
  const ra = rectOf(from, snap), rb = rectOf(to, snap);
  if (!ra || !rb) return;
  const a = [ra.left + ra.width / 2, ra.top + ra.height / 2];
  const b = [rb.left + rb.width / 2, rb.top + rb.height / 2];
  const src = elOf(from), dst = elOf(to);
  if (type === 'DD') {
    // 타다당: 빠른 예광탄 연사
    for (let i = 0; i < 6; i++) {
      const d = i * 65;
      muzzle(a[0] + (Math.random() - .5) * 20, a[1] - 10, 22, d);
      const hit = shot(a, b, { cls: 'tracer', dur: 200, delay: d, spread: 34 });
      boom(hit[0], hit[1], 26, d + 200, 'spark');
    }
    recoil(src, a, b, 4, 0); recoil(src, a, b, 4, 180);
    shake(dst, 4, FX_HIT.DD, 380);
  } else if (type === 'CL') {
    // 펑펑: 중간 포탄 세 발
    for (let i = 0; i < 3; i++) {
      const d = i * 150;
      muzzle(a[0], a[1] - 8, 40, d);
      recoil(src, a, b, 6, d);
      const hit = shot(a, b, { cls: 'shell', dur: 300, delay: d, arc: 40, spread: 30 });
      boom(hit[0], hit[1], 64, d + 300);
      shake(dst, 6, d + 300, 200);
    }
  } else if (type === 'BB') {
    // 묵직한 한 발: 큰 포구 화염, 높게 휘는 큰 포탄, 큰 폭발과 화면 흔들림
    muzzle(a[0], a[1] - 10, 90, 0);
    recoil(src, a, b, 14, 0);
    shake($('.board'), 3, 0, 200);
    const hit = shot(a, b, { cls: 'bigshell', dur: 520, delay: 40, arc: 110 });
    boom(hit[0], hit[1], 150, 560, 'bigboom');
    boom(hit[0], hit[1], 220, 600, 'ring');
    shake(dst, 12, 560, 420);
    shake($('.board'), 9, 560, 450);
  } else if (type === 'CV') {
    // 항모: 검은 비행기 그림자 편대가 목표 위를 지나간 뒤 연속 폭발
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    const ux = dx / l, uy = dy / l, px = -uy, py = ux;
    const ang = Math.atan2(dy, dx) * 180 / Math.PI + 90;
    const start = [a[0] - ux * 60, a[1] - uy * 60], end = [b[0] + ux * 320, b[1] + uy * 320];
    [[0, 0], [-34, 28], [34, 28]].forEach(([side, back], i) => {
      const s0 = [start[0] + px * side - ux * back, start[1] + py * side - uy * back];
      const e0 = [end[0] + px * side - ux * back, end[1] + py * side - uy * back];
      const el = fxEl('plane', s0[0], s0[1], ICON.방공);
      fxAnim(el, [
        { transform: `translate(-50%, -50%) rotate(${ang}deg) scale(.9)`, opacity: 0 },
        { opacity: .75, offset: .15 },
        { opacity: .75, offset: .8 },
        { transform: `translate(${e0[0] - s0[0]}px, ${e0[1] - s0[1]}px) translate(-50%, -50%) rotate(${ang}deg) scale(1.15)`, opacity: 0 },
      ], { duration: 1000, delay: i * 60, easing: 'cubic-bezier(.35,.1,.6,1)' });
    });
    for (let i = 0; i < 4; i++) {
      const d = FX_HIT.CV + i * 110;
      const x = b[0] + (Math.random() - .5) * 46, y = b[1] + (Math.random() - .5) * 46;
      boom(x, y, 70, d);
      shake(dst, 6, d, 180);
    }
  }
}

function floatNum(ref, text, cls, snap) {
  const r = rectOf(ref, snap);
  if (!r) return;
  const d = document.createElement('div');
  d.className = `floatnum ${cls}`;
  d.textContent = text;
  d.style.left = `${r.left + r.width / 2}px`;
  d.style.top = `${r.top + r.height / 2}px`;
  document.body.appendChild(d);
  d.animate([
    { transform: 'translate(-50%, -50%) scale(.4)', opacity: 0 },
    { transform: 'translate(-50%, -60%) scale(1.25)', opacity: 1, offset: .2 },
    { transform: 'translate(-50%, -140%) scale(1)', opacity: 0 },
  ], { duration: 1000, easing: 'ease-out' }).finished.then(() => d.remove(), () => d.remove());
}

let playedTimer = null;
function showPlayed(cardId, title) {
  const el = $('#played');
  el.innerHTML = `<div class="played-title">${esc(title)}</div>${cardId ? cardHTML(cardId, { cls: 'big' })
    : '<div class="card big cardback"><div class="cb-mark">?</div><div>대응 카드</div></div>'}`;
  el.classList.remove('hidden');
  el.getAnimations().forEach((a) => a.cancel());
  el.animate([
    { transform: 'translate(0, -50%) translateY(-260px) scale(.3)', opacity: 0 },
    { transform: 'translate(0, -50%) scale(1.06)', opacity: 1, offset: .55 },
    { transform: 'translate(0, -50%) scale(1)', opacity: 1 },
  ], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
  clearTimeout(playedTimer);
  playedTimer = setTimeout(() => {
    el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translate(0, -50%) scale(.85)' }], { duration: 300, fill: 'forwards' })
      .finished.then(() => { el.classList.add('hidden'); el.getAnimations().forEach((a) => a.cancel()); }, () => {}); // 취소됐다면 새 카드가 떠 있는 것이므로 그대로 둔다
  }, 1900);
}

function banner(text) {
  const d = document.createElement('div');
  d.className = 'turn-banner';
  d.textContent = text;
  document.body.appendChild(d);
  d.animate([
    { opacity: 0, transform: 'translate(-50%, -50%) scale(.6)' },
    { opacity: 1, transform: 'translate(-50%, -50%) scale(1.05)', offset: .2 },
    { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: .75 },
    { opacity: 0, transform: 'translate(-50%, -50%) scale(1.1)' },
  ], { duration: 1400, easing: 'ease-out' }).finished.then(() => d.remove(), () => d.remove());
}

// ───────── 화면 그리기 ─────────
function renderGame(prevGame) {
  const g = G();
  if (!g) return;
  const you = g.you;
  const m = me(), o = opp();
  const turn = myTurn();
  const mull = g.phase === 'mulligan';

  // 상태가 사라진 선택 해제
  if (sel && sel.kind === 'unit' && !g.actions[sel.uid]) sel = null;
  if (sel && sel.kind === 'play' && !g.hand.some((h) => h.id === sel.id)) sel = null;
  if (drag && drag.active && !sel) cancelDrag();
  const targets = targetSet();

  const snap = snapshot();
  const newEvs = (g.events || []).filter((e) => e.id > lastEv);
  if (g.events && g.events.length) lastEv = Math.max(lastEv, g.events[g.events.length - 1].id);
  const { plan, hitAt } = eventTimes(prevGame ? newEvs : []);

  const oppConnected = S.room.seats[1 - you] && S.room.seats[1 - you].connected;
  $('#opp-bar').className = 'pbar' + (g.current !== you && g.winner === null && !mull ? ' turn' : '');
  $('#opp-bar').innerHTML = `<span class="pname">${esc(o.name)}</span>${fuelHTML(o)}
    <div class="opp-hand" title="상대 손패 ${o.handCount}장">${Array.from({ length: o.handCount }, () => '<i></i>').join('')}<span>${o.handCount}</span></div>
    <span>📚 ${o.deckCount}</span>
    <div class="secrets">${o.secrets ? Array.from({ length: o.secrets }, () => '<span class="secret" title="숨겨진 대응 카드">? 대응</span>').join('') : ''}</div>
    ${oppConnected ? '' : '<span class="banner">상대 연결 끊김 — 60초 내 복귀하지 않으면 승리</span>'}
    <span class="spacer"></span>${g.current !== you && !mull ? '<span class="timer" id="timer"></span>' : ''}`;

  $('#me-bar').className = 'pbar me' + (turn ? ' turn' : '');
  $('#me-bar').innerHTML = `<span class="pname">${esc(m.name)}</span>${fuelHTML(m)}
    <span>📚 ${m.deckCount}</span>
    <div class="secrets">${m.secrets.map((id) => `<span class="secret" data-card="${id}">${esc(CARDS[id].name)}</span>`).join('')}</div>
    <span class="spacer"></span>${turn && !mull ? '<span class="timer" id="timer"></span>' : ''}
    <button class="btn-end ${turn && !anyActionLeft() ? 'go' : ''}" id="btn-end" ${turn ? '' : 'disabled'}>${turn ? '턴 종료' : '상대 턴'}</button>`;

  const placingShip = sel && sel.kind === 'play' && sel.step === 'pos';
  const movingUnit = sel && sel.kind === 'unit' && g.actions[sel.uid] && g.actions[sel.uid].canMove;
  const pending = sel && sel.kind === 'play' && sel.step === 'target' && sel.pos !== undefined
    ? { pos: sel.pos, cardId: g.hand.find((h) => h.id === sel.id).cardId } : null;

  syncChildren($('#lane-opp'), laneItems('적 후방', o.rear, { mine: false, targets, flag: 1 - you }));
  const fr = g.front;
  const frontOwner = fr.owner === null ? '비어 있음' : fr.owner === you ? '아군 점령' : '적 점령';
  $('#lane-front').className = 'lane front' + (fr.owner === you ? ' own-me' : fr.owner === null ? '' : ' own-opp') + (movingUnit ? ' droppable' : '');
  syncChildren($('#lane-front'), laneItems(`전선<br><span class="small">${frontOwner}</span>`, fr.units, { mine: fr.owner === you, targets, gaps: movingUnit }));
  $('#lane-me').className = 'lane' + (placingShip ? ' droppable' : '');
  syncChildren($('#lane-me'), laneItems(`아군 후방<br><span class="small">${m.rear.length}/${g.rules.REAR_MAX}</span>`, m.rear,
    { mine: true, targets, flag: you, gaps: placingShip, pending }));

  const hand = $('#hand');
  hand.style.setProperty('--ov', `${Math.min(0, (7 - g.hand.length) * 14)}px`);
  syncChildren(hand, g.hand.map((h) => ({
    key: h.id,
    html: cardHTML(h.cardId, {
      cost: h.cost,
      cls: [turn && h.playable ? 'playable' : 'unplayable', sel && sel.kind === 'play' && sel.id === h.id ? 'sel' : '', drag && drag.active && drag.id === h.id ? 'drag-src' : ''].join(' '),
      attrs: `data-hand="${h.id}" data-flip="h${h.id}"`,
    }),
  })));

  // 로그
  const logEl = $('#log');
  logEl.innerHTML = g.log.map((l) => `<div class="${l.text.startsWith('──') ? 'turn' : ''}">${esc(l.text)}</div>`).join('');
  logEl.scrollTop = logEl.scrollHeight;

  // 힌트
  let hint = '';
  if (pending) hint = '출격 효과의 대상을 클릭하세요. (우클릭/Esc 취소)';
  else if (drag && drag.active) hint = drag.kind === 'unit' ? '빨간 목표에 놓으면 공격, 전선에 놓으면 이동' : drag.mode === 'place' ? '아군 후방의 원하는 칸에 놓으세요' : drag.mode === 'aim' ? '대상에 놓으세요' : '전장으로 끌어 놓으면 사용';
  else if (sel && sel.kind === 'unit') {
    const a = g.actions[sel.uid];
    hint = [a.targets.length ? '빨간 목표를 클릭해 공격' : a.atkErr ? `공격 불가: ${a.atkErr}` : '', a.canMove ? '전선의 초록 칸을 클릭해 이동' : a.moveErr ? `이동 불가: ${a.moveErr}` : ''].filter(Boolean).join(' · ');
  }
  $('#hint').textContent = hint;
  $('#hint').classList.toggle('hidden', !hint);

  if (!(drag && drag.active) && !pending) clearArrow();
  if (!(drag && drag.active)) $('.board').classList.remove('play-zone', 'play-hot');
  applyFlip(snap, hitAt);
  playEvents(plan, snap);

  renderMulligan();
  renderResult();
  tickTimer();
  if (hoverEl && !hoverEl.isConnected) hideInfo();
}

// ───────── 멀리건 ─────────
let mullSel = new Set(); // 교체할 손패 id
function renderMulligan() {
  const g = G();
  const el = $('#mulligan');
  if (g.phase !== 'mulligan' || g.winner !== null) { el.classList.add('hidden'); mullSel = new Set(); return; }
  const done = g.mulliganDone[g.you];
  mullSel = new Set([...mullSel].filter((id) => g.hand.some((h) => h.id === id)));
  el.innerHTML = `<div class="box mull-box">
    <h2>멀리건 <span class="timer" id="timer"></span></h2>
    <p class="small">${done ? '상대가 멀리건을 마치기를 기다리는 중…' : `${g.current === g.you ? '선공' : '후공'}입니다. 바꾸고 싶은 카드를 눌러 표시한 뒤 확정하세요. 바꾼 카드는 덱에 섞이고 같은 수만큼 새로 뽑습니다.`}</p>
    <div class="mull-hand">${g.hand.map((h) => cardHTML(h.cardId, {
      cls: mullSel.has(h.id) ? 'mull-out' : '', attrs: `data-mull="${h.id}"`,
    })).join('')}</div>
    ${done ? '' : `<div class="row"><button class="primary" id="btn-mull">${mullSel.size ? `${mullSel.size}장 교체하고 시작` : '그대로 시작'}</button></div>`}
  </div>`;
  el.classList.remove('hidden');
}
$('#mulligan').addEventListener('click', (e) => {
  e.stopPropagation();
  const g = G();
  if (!g || g.mulliganDone[g.you]) return;
  const c = e.target.closest('[data-mull]');
  if (c) {
    const id = c.dataset.mull;
    if (mullSel.has(id)) mullSel.delete(id); else mullSel.add(id);
    return renderMulligan();
  }
  if (e.target.closest('#btn-mull')) { act({ type: 'mulligan', handIds: [...mullSel] }); mullSel = new Set(); }
});

function anyActionLeft() {
  const g = G();
  return g.hand.some((h) => h.playable && h.cardId !== 'supply') || Object.values(g.actions).some((a) => a.canMove || a.targets.length);
}

function renderResult() {
  const g = G();
  const el = $('#result');
  if (g.winner === null) { el.classList.add('hidden'); return; }
  const you = g.you;
  const title = g.winner === -1 ? '<h1>무승부</h1>' : g.winner === you ? '<h1 class="win">승리!</h1>' : '<h1 class="lose">패배</h1>';
  const iAsked = S.room.rematch.includes(you), oppAsked = S.room.rematch.includes(1 - you);
  const oppGone = !S.room.seats[1 - you] || !S.room.seats[1 - you].connected;
  el.innerHTML = `<div class="box">${title}
    <p class="small">${g.turnNumber}턴 · ${esc(g.log[g.log.length - 1]?.text || '')}</p>
    ${oppAsked && !iAsked ? '<p>상대가 재대결을 원합니다!</p>' : ''}
    <div class="row">
      <button class="primary" id="btn-rematch" ${iAsked || oppGone ? 'disabled' : ''}>${iAsked ? '상대 대기 중…' : '재대결'}</button>
      <button id="btn-tolobby">로비로</button>
      <button id="btn-hide">보드 보기</button>
    </div></div>`;
  if (!el.dataset.hidden && el.classList.contains('hidden')) {
    // 마지막 공격 연출이 보이도록 잠깐 기다렸다 띄운다
    clearTimeout(el.showTimer);
    el.showTimer = setTimeout(() => { if (G() && G().winner !== null && !el.dataset.hidden) el.classList.remove('hidden'); }, 1100);
  }
}

function tickTimer() {
  const t = $('#timer');
  if (!t || !S || !S.deadline) return;
  const left = Math.max(0, Math.ceil((S.deadline - (Date.now() + clockSkew)) / 1000));
  t.textContent = `⏱ ${left}`;
  t.classList.toggle('low', left <= 15);
}
setInterval(tickTimer, 500);

// ───────── 게임 입력: 클릭 ─────────
let suppressClick = false;
$('#screen-game').addEventListener('click', (e) => {
  const g = G();
  if (!g) return;
  if (suppressClick) { suppressClick = false; return; }
  const t = e.target;
  if (t.closest('#btn-end')) { act({ type: 'end' }); return; }
  if (t.closest('#btn-rematch')) { socket.emit('game:rematch', {}, (r) => r.error && toast(r.error)); return; }
  if (t.closest('#btn-tolobby')) { leaveGame(); return; }
  if (t.closest('#btn-hide')) { $('#result').dataset.hidden = '1'; $('#result').classList.add('hidden'); return; }
  if (t.closest('#btn-concede')) {
    if (g.winner === null) { if (confirmClick($('#btn-concede'), '한 번 더 누르면 항복')) act({ type: 'concede' }); }
    else { delete $('#result').dataset.hidden; $('#result').classList.remove('hidden'); renderResult(); }
    return;
  }
  if (!myTurn()) return;
  // 함선: 클릭으로도 선택 → 목표 클릭 (드래그를 못 쓰는 경우 대비)
  const gap = t.closest('.gap');
  if (gap && sel && sel.kind === 'unit') return act({ type: 'move', uid: sel.uid, pos: Number(gap.dataset.pos) });
  const refEl = t.closest('[data-ref]');
  if (refEl) return onRefClick(refEl.dataset.ref);
  if (t.closest('#lane-front') && sel && sel.kind === 'unit' && g.actions[sel.uid]?.canMove) {
    return act({ type: 'move', uid: sel.uid, pos: g.front.units.length });
  }
  if (sel) { sel = null; renderGame(); }
});
function cancelSel() { if (drag) cancelDrag(); if (sel) { sel = null; renderGame(); } clearArrow(); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cancelSel(); });
$('#screen-game').addEventListener('contextmenu', (e) => { if (sel || drag) { e.preventDefault(); cancelSel(); } });

function unitReady(uid) {
  const a = G().actions[uid];
  return !!(a && (a.canMove || a.targets.length));
}

function onRefClick(ref) {
  const g = G();
  const targets = targetSet();
  if (sel && targets.has(ref)) {
    if (sel.kind === 'unit') return act({ type: 'attack', uid: sel.uid, target: ref });
    if (sel.kind === 'play') return act({ type: 'play', handId: sel.id, target: ref, pos: sel.pos });
  }
  if (sel && sel.kind === 'play') return; // 출격 대상 고르는 중에는 다른 함선 선택 안 함
  if (unitReady(ref)) {
    sel = sel && sel.kind === 'unit' && sel.uid === ref ? null : { kind: 'unit', uid: ref };
    return renderGame();
  }
  if (sel) { sel = null; renderGame(); }
}

// ───────── 게임 입력: 드래그 (하스스톤처럼) ─────────
// 손패 카드: 함선은 아군 후방 칸에, 대상이 있는 카드는 대상에, 나머지는 전장으로 끌어 놓는다.
// 함선: 적에게 끌어 놓으면 공격, 전선에 끌어 놓으면 이동.
let drag = null;
const arrowSvg = $('#arrow');
function drawArrow(x1, y1, x2, y2, color) {
  const mx = (x1 + x2) / 2, my = Math.min(y1, y2) - Math.abs(x2 - x1) * 0.15 - 40;
  const ang = Math.atan2(y2 - my, x2 - mx);
  const hx = (a) => x2 - 22 * Math.cos(ang + a), hy = (a) => y2 - 22 * Math.sin(ang + a);
  arrowSvg.innerHTML = `<path d="M${x1},${y1} Q${mx},${my} ${x2},${y2}" stroke="${color}" stroke-width="7" fill="none" stroke-linecap="round" stroke-dasharray="14 9" class="arrow-line"/>
    <polygon points="${x2},${y2} ${hx(0.45)},${hy(0.45)} ${hx(-0.45)},${hy(-0.45)}" fill="${color}"/>`;
  arrowSvg.classList.remove('hidden');
}
function clearArrow() { arrowSvg.classList.add('hidden'); arrowSvg.innerHTML = ''; }
const center = (r) => [r.left + r.width / 2, r.top + r.height / 2];
const inside = (r, x, y, pad = 0) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;

function nearestGap(lane, x, y) {
  const gaps = [...lane.querySelectorAll('.gap')];
  if (!gaps.length || !inside(lane.getBoundingClientRect(), x, y, 30)) return null;
  let best = null, bd = Infinity;
  for (const gp of gaps) {
    const [cx] = center(gp.getBoundingClientRect());
    const d = Math.abs(cx - x);
    if (d < bd) { bd = d; best = gp; }
  }
  return best;
}
function refUnder(x, y) {
  const el = document.elementFromPoint(x, y);
  return el && el.closest('#screen-game [data-ref]');
}

$('#screen-game').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || drag || !G() || !myTurn()) return;
  if (e.target.closest('.overlay') || e.target.closest('button')) return;
  const handEl = e.target.closest('#hand [data-hand]');
  const refEl = e.target.closest('[data-ref]');
  if (sel && sel.kind === 'play' && sel.step === 'target' && sel.pos !== undefined) return; // 출격 대상 고르는 중
  if (handEl) drag = { kind: 'hand', id: handEl.dataset.hand, el: handEl, x0: e.clientX, y0: e.clientY };
  else if (refEl && unitReady(refEl.dataset.ref)) drag = { kind: 'unit', uid: refEl.dataset.ref, el: refEl, x0: e.clientX, y0: e.clientY };
});

document.addEventListener('pointermove', (e) => {
  if (!drag) {
    // 출격 후 대상 고르기: 화살표가 마우스를 따라간다
    if (sel && sel.kind === 'play' && sel.step === 'target' && sel.pos !== undefined && $('#pending')) {
      const [x, y] = center($('#pending').getBoundingClientRect());
      drawArrow(x, y, e.clientX, e.clientY, '#ff5d5d');
    }
    return;
  }
  if (!drag.active) {
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 7) return;
    if (!startDrag()) return;
  }
  updateDrag(e.clientX, e.clientY);
});

function startDrag() {
  const g = G();
  hideInfo();
  if (drag.kind === 'hand') {
    const h = g.hand.find((x) => x.id === drag.id);
    if (!h || !h.playable) {
      if (h) toast(h.err);
      drag.el.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'none' }], { duration: 240 });
      drag = null;
      return false;
    }
    const c = CARDS[h.cardId];
    drag.mode = c.kind === 'ship' ? 'place' : h.targets && h.targets.length ? 'aim' : 'free';
    drag.origin = drag.el.getBoundingClientRect();
    const ghost = nodeFrom(cardHTML(h.cardId, { cost: h.cost, cls: 'dragcard' }));
    ghost.style.width = `${drag.origin.width}px`;
    document.body.appendChild(ghost);
    drag.ghost = ghost;
    sel = { kind: 'play', id: h.id, step: drag.mode === 'place' ? 'pos' : 'target', drag: true };
  } else {
    sel = { kind: 'unit', uid: drag.uid, drag: true };
  }
  drag.active = true;
  renderGame();
  return true;
}

function updateDrag(x, y) {
  const handTop = $('#hand').getBoundingClientRect().top;
  document.querySelectorAll('.drop-hot').forEach((el) => el.classList.remove('drop-hot'));
  const targets = targetSet();
  if (drag.kind === 'unit') {
    const src = drag.el.isConnected ? drag.el : document.querySelector(`[data-ref="${drag.uid}"]`);
    const [sx, sy] = center(src.getBoundingClientRect());
    const r = refUnder(x, y);
    const gap = !r && nearestGap($('#lane-front'), x, y);
    if (r && targets.has(r.dataset.ref)) r.classList.add('drop-hot');
    else if (gap) gap.classList.add('drop-hot');
    drawArrow(sx, sy, x, y, gap ? '#4fd18b' : '#ff5d5d');
    return;
  }
  const gh = drag.ghost;
  if (drag.mode === 'aim') {
    // 대상이 있는 카드는 손 위로 올리면 화살표로 바뀐다
    gh.classList.add('aiming');
    gh.style.transform = `translate(${drag.origin.left}px, ${handTop - drag.origin.height * 0.55}px) scale(.8)`;
    const [sx, sy] = [drag.origin.left + drag.origin.width / 2, handTop - drag.origin.height * 0.1];
    const r = refUnder(x, y);
    if (r && targets.has(r.dataset.ref)) r.classList.add('drop-hot');
    drawArrow(sx, sy, x, y, '#ff5d5d');
    return;
  }
  gh.classList.remove('aiming');
  clearArrow();
  const over = y < handTop - 10;
  $('.board').classList.toggle('play-zone', drag.mode === 'free');
  $('.board').classList.toggle('play-hot', drag.mode === 'free' && over);
  gh.style.transform = `translate(${x - drag.origin.width / 2}px, ${y - drag.origin.height * 0.6}px) rotate(${Math.max(-8, Math.min(8, (x - drag.x0) / 40))}deg) scale(${over ? 0.85 : 1})`;
  if (drag.mode === 'place') { const gp = nearestGap($('#lane-me'), x, y); if (gp) gp.classList.add('drop-hot'); }
  if (drag.mode === 'free') gh.classList.toggle('will-play', over);
}

document.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag;
  if (!d.active) { drag = null; return; } // 그냥 클릭
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  finishDrag(e.clientX, e.clientY);
});
document.addEventListener('pointercancel', () => { if (drag) cancelDrag(); });

function finishDrag(x, y) {
  const g = G();
  const d = drag;
  const targets = targetSet();
  const handTop = $('#hand').getBoundingClientRect().top;
  clearArrow();
  $('.board').classList.remove('play-zone', 'play-hot');
  document.querySelectorAll('.drop-hot').forEach((el) => el.classList.remove('drop-hot'));
  if (d.kind === 'unit') {
    const r = refUnder(x, y);
    const gap = !r && nearestGap($('#lane-front'), x, y);
    drag = null;
    if (r && targets.has(r.dataset.ref)) return act({ type: 'attack', uid: d.uid, target: r.dataset.ref });
    if (gap) return act({ type: 'move', uid: d.uid, pos: Number(gap.dataset.pos) });
    sel = null;
    return renderGame();
  }
  const h = g.hand.find((x2) => x2.id === d.id);
  if (d.mode === 'place') {
    const gp = nearestGap($('#lane-me'), x, y);
    if (gp) {
      const pos = Number(gp.dataset.pos);
      removeGhost(d, true);
      drag = null;
      if (h.targets && h.targets.length) { sel = { kind: 'play', id: h.id, step: 'target', pos }; return renderGame(); }
      return act({ type: 'play', handId: h.id, pos });
    }
  } else if (d.mode === 'aim') {
    const r = refUnder(x, y);
    if (r && targets.has(r.dataset.ref)) { removeGhost(d, true); drag = null; return act({ type: 'play', handId: h.id, target: r.dataset.ref }); }
  } else if (y < handTop - 10) {
    removeGhost(d, true); drag = null;
    return act({ type: 'play', handId: h.id });
  }
  cancelDrag();
}

function removeGhost(d, played) {
  if (!d.ghost) return;
  const gh = d.ghost;
  d.ghost = null;
  if (played) { gh.animate([{ opacity: 1 }, { opacity: 0, filter: 'brightness(2)' }], { duration: 200 }).finished.then(() => gh.remove(), () => gh.remove()); return; }
  // 손으로 되돌아가는 움직임
  gh.classList.remove('aiming');
  gh.style.transition = 'transform .22s ease-out, opacity .22s';
  gh.style.transform = `translate(${d.origin.left}px, ${d.origin.top}px)`;
  setTimeout(() => gh.remove(), 230);
}
function cancelDrag() {
  const d = drag;
  drag = null;
  clearArrow();
  $('.board').classList.remove('play-zone', 'play-hot');
  document.querySelectorAll('.drop-hot').forEach((el) => el.classList.remove('drop-hot'));
  if (d) removeGhost(d, false);
  if (sel && sel.drag) { sel = null; renderGame(); }
}

// ───────── 카드 정보: 1초 동안 올려 두면 표시 ─────────
let hoverEl = null, hoverTimer = null;
function hideInfo() {
  clearTimeout(hoverTimer);
  hoverEl = null;
  $('#hoverinfo').classList.add('hidden');
}
document.addEventListener('pointerover', (e) => {
  if (drag && drag.active) return;
  const el = e.target.closest('#screen-game [data-card], #played [data-card]');
  if (el === hoverEl) return;
  hideInfo();
  if (!el || el.classList.contains('dragcard')) return;
  hoverEl = el;
  hoverTimer = setTimeout(() => showInfo(el), 1000);
});
document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') hideInfo(); });
// 터치: 1초 길게 누르면 표시, 손을 떼면 닫힘
document.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') hideInfo(); });

function showInfo(el) {
  const g = $('#screen-game').classList.contains('active') ? G() : null;
  if (!el.isConnected) return;
  const c = CARDS[el.dataset.card];
  if (!c) return;
  const unit = g && el.dataset.ref && findUnitView(el.dataset.ref);
  const h = g && el.dataset.hand && g.hand.find((x) => x.id === el.dataset.hand);
  const box = $('#hoverinfo');
  const owner = unit ? (unit.owner === g.you ? '아군 함선' : '적 함선') : h ? '손패' : '';
  const inDeck = editing && $('#screen-decks').classList.contains('active') ? `덱에 ${editing.cards[c.id] || 0} / ${RARITY_MAX[c.rarity]}장` : '';
  box.innerHTML = `<div class="hi-card">${cardHTML(c.id, { cls: 'big', cost: h ? h.cost : undefined })}</div>
    <div class="hi-info"><h3>${esc(c.name)} <span class="small">${owner || inDeck}</span></h3>${cardDetailHTML(c, unit, h)}
    ${h && myTurn() && !h.playable ? `<p class="cv-err">${esc(h.err || '')}</p>` : ''}</div>`;
  box.classList.remove('hidden');
  const r = el.getBoundingClientRect();
  const bw = box.offsetWidth, bh = box.offsetHeight;
  const midLeft = Math.max(8, Math.min(innerWidth - bw - 8, r.left + r.width / 2 - bw / 2));
  let left, top;
  if (el.closest('#hand, #mulligan') || (r.right + 14 + bw > innerWidth - 8 && r.left - bw - 14 < 8)) {
    // 손패는 카드 위쪽에 띄운다 (옆 카드를 가리지 않게)
    left = midLeft; top = r.top - bh - 14;
    if (top < 8) top = r.bottom + 14;
  } else {
    left = r.right + 14 + bw <= innerWidth - 8 ? r.right + 14 : r.left - bw - 14;
    top = r.top + r.height / 2 - bh / 2;
  }
  top = Math.max(8, Math.min(innerHeight - bh - 8, top));
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  box.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 150, easing: 'ease-out' });
}

function cardDetailHTML(c, unit, h) {
  const rows = [];
  const row = (k, v) => rows.push(`<tr><th>${k}</th><td>${v}</td></tr>`);
  const f = FACTIONS[c.faction];
  row('종류', c.kind === 'ship' ? `함선 · ${TYPES[c.type].name}` : c.kind === 'tactic' ? '명령' : c.kind === 'equip' ? '장비' : '대응');
  if (f) row('진영', `${f.name} (${f.tier === 'main' ? '메인' : '서브'})`);
  row('등급', `${c.rarity} <span class="muted">(덱에 ${RARITY_MAX[c.rarity]}장까지)</span>`);
  row('제네시스 점수', c.gp ? `<b>${c.gp}점</b>` : '0점');
  row(c.kind === 'ship' ? '출격 비용' : '비용', `연료 ${h && h.cost !== c.cost ? `<b>${h.cost}</b> <span class="muted">(원래 ${c.cost})</span>` : c.cost}`);
  if (c.kind === 'ship') {
    row('공격력 / 체력', unit ? `<b>${unit.atk}</b> / <b>${unit.hp}</b> <span class="muted">(카드 ${c.atk} / ${c.hp}, 최대 체력 ${unit.maxHp})</span>` : `${c.atk} / ${c.hp}`);
    row('운용 코스트', `연료 ${unit ? unit.op : c.op} <span class="muted">(이동·공격 각각)</span>`);
    const t = TYPES[c.type];
    row('사거리', `${t.range}${c.type === 'DD' ? ' · 같은 턴에 이동과 공격 모두 가능' : ''}${c.type === 'CV' ? ' · 반격을 받지도 주지도 않음(항모끼리는 서로 피해), 엄호 무시' : ''}`);
  }
  if (c.kind === 'equip') {
    row('장착 시', `공격력 +${c.atk} / 체력 +${c.hp}${c.kw.length ? ` · ${c.kw.join(', ')} 부여` : ''}`);
    row('장착 가능', `${equipLimit(c)} · 진영 무관, 내 함선 한 척에 1개`);
  }
  if (unit) {
    if (unit.equips.length) row('장비', unit.equips.map((id) => `⚙ ${esc(CARDS[id].name)} (+${CARDS[id].atk}/+${CARDS[id].hp})${CARDS[id].text ? ` <span class="muted">— ${esc(CARDS[id].text)}</span>` : ''}`).join('<br>'));
    const st = [];
    if (unit.stunned) st.push('💫 행동 불능 (자기 턴이 끝나면 풀림)');
    if (unit.summoned && !unit.kw.includes('기습')) st.push('이번 턴에 출격 (행동 불가)');
    if (unit.moved) st.push('이동함');
    if (unit.attacks) st.push(`공격함 (${unit.attacks}/${unit.maxAttacks})`);
    row('상태', st.join(', ') || '대기');
  }
  const kws = new Set([...(c.kw || []), ...((unit && unit.kw) || [])]);
  const kwRows = [...kws].map((k) => `<p><b>${ICON[k] || ''}${k}</b>: ${KEYWORDS[k]}</p>`).join('');
  return `<table class="cv-table">${rows.join('')}</table>
    ${c.text ? `<div class="cv-text">${esc(c.text)}</div>` : ''}${kwRows ? `<div class="cv-kw">${kwRows}</div>` : ''}`;
}

function leaveGame() {
  hideInfo();
  if (drag) cancelDrag();
  clearArrow();
  socket.emit('room:leave', {}, () => {});
  store.session = null;
  S = null; sel = null;
  delete $('#result').dataset.hidden;
  $('#result').classList.add('hidden');
  showScreen('lobby');
}

socket.on('state', () => { if (G() && G().winner === null) delete $('#result').dataset.hidden; });

// ───────── 규칙 페이지 ─────────
const CREDIT = '비영리 팬게임입니다. 「벽람항로(Azur Lane)」의 캐릭터·명칭·일러스트의 권리는 Manjuu · Yongshi · Yostar에 있습니다. 권리자의 요청이 있으면 즉시 내리겠습니다.';
document.querySelector('#screen-lobby .lobby').insertAdjacentHTML('afterend', `<p class="credit">${CREDIT}</p>`);
$('#rules-body').innerHTML = `
<h2>목표</h2><p>상대 기함의 내구도(25)를 0으로 만들면 승리합니다.</p>
<h2>보드</h2>
<p>보드는 <b>내 후방 – 전선 – 적 후방</b> 세 열입니다. 함선은 내 후방에 출격하고(기함 포함 최대 5칸, 함선 4척), 전선으로 이동할 수 있습니다(최대 5척).
전선은 한쪽만 점령할 수 있으며, 상대 함선이 모두 격침될 때까지 들어갈 수 없습니다. 전선에서 후방으로 후퇴할 수는 없습니다.</p>
<h2>시작과 멀리건</h2>
<p>선공은 4장, 후공은 5장을 받고 시작합니다. 게임 시작 전에 두 사람 모두 <b>멀리건</b>을 합니다: 바꾸고 싶은 카드를 골라 덱에 섞어 넣고 같은 수만큼 새로 뽑습니다(한 번만). 둘 다 마치면 1턴이 시작됩니다.</p>
<h2>연료</h2>
<p>매 턴 최대 연료가 1 늘고(턴으로는 10까지) 가득 찹니다. 카드를 낼 때도 연료를 쓰고, 함선이 <b>이동</b>하거나 <b>공격</b>할 때도 그 함선의 <b>운용 코스트</b>만큼 연료를 씁니다(이동과 공격 비용이 같음). 후공은 시작 손패 5장 + <b>추가보급</b>(이번 턴 연료 +1)을 받습니다.</p>
<h2>함종</h2>
<table><tr><th>함종</th><th>사거리</th><th>특징</th></tr>
<tr><td>⛵ 구축함</td><td>1</td><td>같은 턴에 이동과 공격 모두 가능</td></tr>
<tr><td>🚢 순양함</td><td>1</td><td>기준 함종</td></tr>
<tr><td>🛳️ 전함</td><td>2</td><td>후방에서 적 후방(기함 포함)까지 공격</td></tr>
<tr><td>✈️ 항공모함</td><td>2</td><td>공격할 때 반격을 받지 않지만, 공격받을 때 반격하지 못함. 단, 항모끼리 싸우면 서로 피해를 줌. 엄호 무시</td></tr></table>
<p>출격한 턴에는 행동할 수 없습니다(기습 제외). 구축함 외에는 같은 턴에 이동과 공격을 함께 할 수 없습니다.</p>
<h2>전투</h2>
<p>함선끼리 싸우면 서로 공격력만큼 피해를 줍니다. 기함은 반격하지 않습니다.</p>
<table><tr><th>위치</th><th>사거리 1</th><th>사거리 2</th></tr>
<tr><td>내 후방</td><td>전선의 적 함선</td><td>전선의 적 함선, 적 후방(기함 포함)</td></tr>
<tr><td>전선</td><td>적 후방(기함 포함)</td><td>적 후방(기함 포함)</td></tr></table>
<h2>출격 위치</h2>
<p>후방에는 기함이 한 칸을 차지합니다. 함선을 출격할 때 기함의 왼쪽이든 오른쪽이든 원하는 칸에 놓을 수 있고, 기함도 그만큼 밀립니다. 엄호는 기함을 포함한 양옆을 지킵니다.</p>
<h2>장비</h2>
<p>장비 카드는 내 함선 한 척에 장착합니다. 장비의 공격력·체력이 그 함선에 더해지고, 장비에 적힌 키워드(방공, 기습 등)와 효과도 그 함선이 갖게 됩니다.
장비마다 장착할 수 있는 함종이 정해져 있고(공용 장비는 모든 함종), 어느 진영 함선에든 장착할 수 있습니다. 함선 한 척에 장비는 1개만 장착할 수 있으며, 함선이 손으로 돌아가거나 격침되면 장비도 사라집니다.</p>
<h2>능력 발동 시점</h2>
<p><b>출격</b>: 낼 때 · <b>장착</b>: 장비를 장착할 때 · <b>부여</b>: 장비를 낀 함선이 갖게 되는 능력 · <b>격침 시</b>: 이 함선이 격침될 때 · <b>피격 시</b>: 피해를 받고 살아남았을 때 ·
<b>공격 시</b>: 공격할 때(피해 전) · <b>적 함선을 격침시키면</b>: 공격으로 격침했을 때 · <b>내가 명령을 쓸 때마다</b> · <b>다른 아군 함선이 출격할 때마다</b> · <b>내 턴 시작/종료 시</b>.<br>
<b>행동 불능</b>이 된 함선은 이동·공격할 수 없고, 주인의 턴이 끝나면 풀립니다. 일부 카드는 손패의 다른 카드 비용을 바꿉니다(손패의 비용 숫자가 초록/빨강으로 표시).</p>
<h2>키워드</h2>
${Object.entries(KEYWORDS).map(([k, v]) => `<p><b class="kwi">${ICON[k] || ''}${k}</b>: ${v}</p>`).join('')}
<p><b class="kwi">${ICON.보호}보호</b>: 옆에 엄호 함선이 있어 지금은 공격받지 않는 함선·기함에 붙는 표시입니다. <b class="kwi">${ICON.stun}행동 불능</b> <b class="kwi">${ICON.sleep}출격 대기</b> <b class="kwi">${ICON.gear}장비</b></p>
<h2>덱</h2>
<p>40장. UR 1장, SSR 2장, SR 3장, R 4장까지. 메인 진영 + 동맹 진영(최대 12장).
메인 진영으로는 <b>메인 진영</b>(이글 유니온, 로열 네이비, 사쿠라 엠파이어, 메탈 블러드)만 고를 수 있고, 동맹 진영은 메인·서브 아무거나 고를 수 있습니다. 기본 모드는 제네시스 점수 합 100점 이하, 무제한 모드는 점수 제한이 없습니다.</p>
<h2>조작</h2>
<p>손패 카드를 <b>끌어서</b> 씁니다. 함선은 아군 후방의 원하는 칸에, 대상이 있는 카드는 대상(빨간 테두리) 위에, 나머지는 전장 위로 끌어 놓으면 됩니다. 출격 효과에 대상이 있으면 놓은 뒤 화살표로 대상을 클릭합니다.<br>
초록 테두리 함선을 <b>끌어서</b> 적 함선·기함에 놓으면 공격, 전선에 놓으면 이동합니다(클릭으로 선택한 뒤 목표를 클릭해도 됩니다). 우클릭/Esc로 취소.<br>
카드나 함선 위에 마우스를 <b>1초</b> 올려 두면(휴대폰은 길게 누르면) 자세한 정보가 뜹니다.</p>
<h2>진영</h2>
${Object.values(FACTIONS).map((f) => `<p><b style="color:${f.color}">${f.name}</b> <span class="small">${f.tier === 'main' ? '메인' : '서브'}</span>: ${f.desc}</p>`).join('')}
<h2>저작권</h2><p class="small">${CREDIT}</p>
`;

showScreen('lobby');
