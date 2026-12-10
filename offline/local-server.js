// 오프라인(서버 없는) AI 연습판용. socket.io의 io()를 흉내 내서
// public/app.js를 그대로 쓰면서 게임과 AI를 브라우저 안에서 돌린다.
(function () {
  const { Game, RuleError } = window.AL_ENGINE;
  const { chooseAction } = window.AL_AI;
  const { validateDeck, buildStarterDeck, MAIN_FACTIONS } = window.AL_DECK;
  const { FACTIONS } = window.AL_CARDS;
  let lastBot = null;
  // 카드를 냈으면 화면에 카드가 보일 시간을 더 준다
  const botDelay = (last) => (last === 'play' ? 1900 : last === 'attack' ? 1300 : 1000);
  const ONLY_PRACTICE = '이 버전에서는 AI 연습만 할 수 있어요. 친구와 대전은 서버 버전에서 할 수 있습니다.';

  function makeBot() {
    const fs = Object.keys(FACTIONS);
    const main = MAIN_FACTIONS[Math.floor(Math.random() * MAIN_FACTIONS.length)];
    let ally;
    do ally = fs[Math.floor(Math.random() * fs.length)]; while (ally === main);
    return { name: `AI · ${FACTIONS[main].name}`, deckList: validateDeck(buildStarterDeck(main, ally), 'unlimited').list };
  }

  window.AL_OFFLINE = true;
  window.io = function io() {
    const handlers = {};
    const fire = (ev, data) => (handlers[ev] || []).forEach((fn) => fn(data));
    let room = null;
    let botTimer = null;

    function sync() {
      fire('state', {
        room: {
          code: 'LOCAL', mode: 'unlimited', modeName: '연습', isPublic: false,
          seats: room.seats.map((s) => ({ name: s.name, connected: true })), rematch: [...room.rematch],
        },
        game: room.game.view(0),
        deadline: null,
        serverNow: Date.now(),
      });
      runBot();
    }

    function start() {
      room.rematch = new Set();
      room.seats[1] = makeBot();
      room.game = new Game({ decks: room.seats.map((s) => s.deckList), names: room.seats.map((s) => s.name) });
      sync();
    }

    function runBot() {
      const g = room && room.game;
      if (g && g.phase === 'mulligan' && !g.mulliganDone[1]) {
        g.apply(1, chooseAction(g, 1));
        if (g.phase !== 'mulligan') return sync();
        return;
      }
      if (botTimer || !g || g.winner !== null || g.current !== 1) return;
      botTimer = setTimeout(() => {
        botTimer = null;
        if (!room || room.game !== g || g.winner !== null || g.current !== 1) return;
        try { const a = chooseAction(g, 1); lastBot = a.type; g.apply(1, a); } catch (err) { console.error(err); g.apply(1, { type: 'end' }); }
        sync();
      }, botDelay(lastBot));
    }

    function handle(ev, d = {}, cb) {
      switch (ev) {
        case 'room:practice': {
          const r = validateDeck(d.deck, 'unlimited');
          if (!r.ok) return cb({ error: r.errors[0] });
          clearTimeout(botTimer); botTimer = null;
          room = { seats: [{ name: String(d.name || '지휘관').slice(0, 16), deckList: r.list }], rematch: new Set() };
          cb({ ok: true, code: 'LOCAL', token: 'local', seat: 0 });
          return start();
        }
        case 'game:action': {
          if (!room || !room.game) return cb({ error: '진행 중인 게임이 없습니다.' });
          try { room.game.apply(0, d); } catch (err) {
            if (!(err instanceof RuleError)) console.error(err);
            return cb({ error: err instanceof RuleError ? err.message : '오류가 발생했습니다.' });
          }
          cb({ ok: true });
          return sync();
        }
        case 'game:rematch':
          if (!room || !room.game || room.game.winner === null) return cb({ error: '아직 게임이 끝나지 않았습니다.' });
          cb({ ok: true });
          return start();
        case 'room:leave':
          clearTimeout(botTimer); botTimer = null; room = null;
          return cb({ ok: true });
        case 'room:rejoin':
          return cb({ error: '새로고침하면 연습 게임은 처음부터 시작합니다.' });
        default:
          return cb({ error: ONLY_PRACTICE });
      }
    }

    setTimeout(() => fire('connect'), 0);
    return {
      on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); },
      emit(ev, data, cb = () => {}) { setTimeout(() => handle(ev, data, cb), 0); },
    };
  };
})();
