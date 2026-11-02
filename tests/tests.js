// Rules checks. Open tests/tests.html in a browser to run them
// (or run `node tests/tests.js`).

(function () {
  'use strict';
  const DH = typeof window !== 'undefined' ? window.DH : require('../rules.js');
  const Bots = typeof window !== 'undefined' ? window.Bots : require('../bots.js');
  const results = [];
  function test(name, fn) {
    try { fn(); results.push({ name, ok: true }); }
    catch (e) { results.push({ name, ok: false, error: e.message }); }
  }
  function eq(actual, expected, msg) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`${msg || 'Expected'} ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }
  function throws(fn) {
    try { fn(); } catch (e) { return; }
    throw new Error('Expected an error');
  }

  // Short ways to make rooms for tests.
  const gold = (g) => ({ id: `t${g}-${Math.random()}`, type: 'treasure', gold: g });
  const hz = (kind) => ({ id: `${kind}-${Math.random()}`, type: 'hazard', kind });
  const item = (key, value = 5) => ({ id: `item-${key}`, type: 'item', item: key, value });
  const give = (state, player, key) => state.players[player].items.push({ ...item(key), used: false });

  // A fresh delve with the rooms in exactly this order; the first is turned over.
  function stacked(n, rooms) {
    const state = DH.createGame({ players: Array.from({ length: n }, (_, i) => ({ name: `P${i}` })) });
    state.path = [];
    state.carried = state.players.map(() => 0);
    state.itemsWaiting = [];
    state.deck = rooms.slice();
    state.deckCount = rooms.length;
    DH.drawRoom(state);
    return state;
  }
  const chooseAll = (state, choices) => choices.forEach((c, i) => { if (c) DH.choose(state, i, c); });

  test('A delve starts with 30 rooms plus one magic item, and one is turned over', () => {
    const state = DH.createGame({ players: [{ name: 'A' }, { name: 'B' }] });
    eq(state.path.length, 1);
    eq(state.deckCount, 30);
    eq(state.delve, 1);
  });

  test('Choosing 3 disaster kinds leaves 9 disasters in the lair', () => {
    const state = DH.createGame({ players: [{ name: 'A' }, { name: 'B' }], hazardTypes: 3 });
    eq(state.hazardKinds.length, 3);
    const rooms = state.deck.concat(state.path.map((r) => r.card));
    eq(rooms.filter((c) => c.type === 'hazard').length, 9);
    eq(rooms.every((c) => c.type !== 'hazard' || state.hazardKinds.includes(c.kind)), true);
    eq(state.deckCount + state.path.length, 15 + 9 + 1);
  });

  test('4 disaster kinds: 12 disasters; only 3, 4 or 5 allowed', () => {
    const state = DH.createGame({ players: [{ name: 'A' }, { name: 'B' }], hazardTypes: 4 });
    eq(state.deck.concat(state.path.map((r) => r.card)).filter((c) => c.type === 'hazard').length, 12);
    throws(() => DH.createGame({ players: [{ name: 'A' }, { name: 'B' }], hazardTypes: 2 }));
  });

  test('2 copies of each disaster: 10 disasters with 5 kinds', () => {
    const state = DH.createGame({ players: [{ name: 'A' }, { name: 'B' }], hazardCopies: 2 });
    eq(state.deck.concat(state.path.map((r) => r.card)).filter((c) => c.type === 'hazard').length, 10);
    throws(() => DH.createGame({ players: [{ name: 'A' }, { name: 'B' }], hazardCopies: 1 }));
  });

  test('2 copies: after one ends a delve, that kind can no longer end one', () => {
    const state = stacked(2, [hz('fire'), hz('fire')]);
    state.hazardCopies = 2;
    chooseAll(state, ['stay', 'stay']);
    DH.continueAfterTurn(state);
    DH.nextDelve(state);
    const rooms = state.deck.concat(state.path.map((r) => r.card));
    eq(rooms.filter((c) => c.type === 'hazard' && c.kind === 'fire').length, 1);
  });

  test('Treasure is split evenly; the rest stays on the room', () => {
    const state = stacked(3, [gold(11)]);
    eq(state.carried, [3, 3, 3]);
    eq(state.path[0].gold, 2);
  });

  test('First disaster of a kind is harmless', () => {
    const state = stacked(2, [hz('fire'), gold(4)]);
    eq(state.phase, 'deciding');
  });

  test('Second disaster of a kind ends the delve and loses carried gold', () => {
    const state = stacked(2, [gold(8), hz('fire'), hz('fire')]);
    chooseAll(state, ['stay', 'stay']);
    DH.continueAfterTurn(state);
    chooseAll(state, ['stay', 'stay']);
    DH.continueAfterTurn(state);
    eq(state.phase, 'delveEnd');
    eq(state.delveResult.lost, [4, 4]);
    eq(state.players.map((p) => p.chest), [0, 0]);
    eq(state.removed.fire, 1);
  });

  test('A removed disaster leaves the next delve with one fewer copy', () => {
    const state = stacked(2, [hz('fire'), hz('fire')]);
    chooseAll(state, ['stay', 'stay']);
    DH.continueAfterTurn(state);
    DH.nextDelve(state);
    eq(state.deckCount + state.path.length, 15 + 14 + 1); // treasure, disasters, the new item
  });

  test('Fleeing banks carried gold and shares leftover gold', () => {
    const state = stacked(3, [gold(11), gold(5)]); // 3 each, 2 left
    chooseAll(state, ['flee', 'flee', 'stay']);
    eq(state.lastTurn.gains, [1, 1, 0]);
    eq(state.players.map((p) => p.chest), [4, 4, 0]);
    eq(state.path[0].gold, 0);
    eq(state.inside, [false, false, true]);
  });

  test('Fleeing alone takes all leftover gold and the magic items', () => {
    const state = stacked(2, [gold(5), item('ball')]);
    chooseAll(state, ['stay', 'stay']);
    DH.continueAfterTurn(state);
    chooseAll(state, ['flee', 'stay']);
    eq(state.players[0].chest, 3);
    eq(state.players[0].items.map((it) => it.item), ['ball']);
    eq(DH.score(state.players[0]), 8);
  });

  test('Fleeing together: nobody gets the item', () => {
    const state = stacked(3, [item('ball'), gold(1)]);
    chooseAll(state, ['flee', 'flee', 'stay']);
    eq(state.players[0].items.length + state.players[1].items.length, 0);
  });

  test('Item left behind is lost when the delve ends', () => {
    const state = stacked(2, [item('cloak'), gold(1)]);
    chooseAll(state, ['flee', 'flee']);
    eq(state.lastTurn.claimed.length, 0);
    DH.continueAfterTurn(state);
    eq(state.delveResult.reason, 'allFled');
    eq(state.delveResult.lostItems.map((c) => c.item), ['cloak']);
  });

  test('Choices are secret until everyone has chosen', () => {
    const state = stacked(2, [gold(2), gold(2)]);
    DH.choose(state, 0, 'flee');
    eq(DH.viewFor(state, 1).choices, ['chosen', null]);
    eq(DH.viewFor(state, 0).choices, ['flee', null]);
    eq('deck' in DH.viewFor(state, 0), false);
  });

  test('Cannot choose twice or after fleeing', () => {
    const state = stacked(2, [gold(2), gold(2)]);
    DH.choose(state, 0, 'stay');
    throws(() => DH.choose(state, 0, 'flee'));
    DH.choose(state, 1, 'flee');
    DH.continueAfterTurn(state);
    throws(() => DH.choose(state, 1, 'stay'));
  });

  test('Cloak of Escape saves carried gold from a disaster', () => {
    const state = stacked(2, [gold(8), hz('mimic'), hz('mimic')]);
    give(state, 0, 'cloak');
    chooseAll(state, ['stay', 'stay']);
    DH.continueAfterTurn(state);
    chooseAll(state, ['stay', 'stay']);
    DH.continueAfterTurn(state);
    eq(state.players[0].chest, 4);
    eq(state.players[1].chest, 0);
    eq(state.players[0].items[0].used, true);
  });

  test('Scroll of Banishment stops a disaster and the delve goes on', () => {
    const state = stacked(2, [hz('cube'), hz('cube'), gold(4)]);
    give(state, 1, 'scroll');
    chooseAll(state, ['stay', 'stay']);
    DH.continueAfterTurn(state);
    eq(state.phase, 'deciding');
    eq(state.path[1].banished, true);
    eq(state.removed.cube, 1);
    eq(DH.hasItem(state, 1, 'scroll'), false);
  });

  test('Gloves of Thievery take a double share once', () => {
    const state = stacked(2, [gold(9), gold(9)]);
    give(state, 0, 'gloves'); // given after the first room, so it applies to the second
    chooseAll(state, ['stay', 'stay']);
    DH.continueAfterTurn(state);
    eq(state.path[1].shares, [6, 3]);
    eq(state.carried, [4 + 6, 4 + 3]);
  });

  test('Bag of Holding takes the path gold when fleeing with others', () => {
    const state = stacked(3, [gold(11), gold(1)]); // 2 left on the path
    give(state, 2, 'bag');
    chooseAll(state, ['flee', 'stay', 'flee']);
    eq(state.lastTurn.gains, [0, 0, 2]);
    eq(DH.hasItem(state, 2, 'bag'), false);
  });

  test('Crystal Ball shows only its owner the next room', () => {
    const state = stacked(2, [gold(2), hz('fire'), gold(3)]);
    give(state, 0, 'ball');
    DH.peek(state, 0);
    eq(state.peeks[0].kind, 'fire');
    eq(DH.viewFor(state, 1).peeks, [null, null]);
    throws(() => DH.peek(state, 0));
  });

  test('Outlook counts disasters that would end the delve', () => {
    const state = stacked(2, [hz('fire'), gold(1), gold(1), hz('fire'), hz('fire')]);
    const o = DH.outlook(state);
    eq(o.deadly, ['fire']);
    eq(o.danger, 2 / 4);
  });

  [[3, 2], [4, 3], [5, 2], [5, 3]].forEach(([hazardTypes, hazardCopies]) => test(`Game ends after 5 delves (${hazardTypes} kinds × ${hazardCopies})`, () => {
    const state = DH.createGame({ players: [{ name: 'A', isBot: true }, { name: 'B', isBot: true }, { name: 'C', isBot: true }], hazardTypes, hazardCopies });
    let steps = 0;
    while (state.phase !== 'gameOver' && steps++ < 2000) {
      if (state.phase === 'deciding') {
        state.players.forEach((p, i) => {
          if (!state.inside[i] || state.choices[i] !== null || state.phase !== 'deciding') return;
          let move = Bots.chooseMove(state, i);
          if (move.type === 'peek') { DH.peek(state, i); move = Bots.chooseMove(state, i); }
          DH.choose(state, i, move.choice);
        });
      } else if (state.phase === 'turnEnd') DH.continueAfterTurn(state);
      else if (state.phase === 'delveEnd') DH.nextDelve(state);
    }
    eq(state.phase, 'gameOver');
    eq(state.history.length, 5);
  }));

  test('Bots flee when carrying a lot and danger is high', () => {
    const state = stacked(2, [hz('fire'), hz('cube'), hz('spiders'), gold(1), hz('fire'), hz('cube'), hz('spiders')]);
    state.carried = [30, 30];
    state.phase = 'deciding';
    state.path.push({ card: hz('cube'), gold: 0, shares: [0, 0], notes: [] }, { card: hz('spiders'), gold: 0, shares: [0, 0], notes: [] });
    state.deck = state.deck.slice(2);
    state.deckCount = state.deck.length;
    eq(Bots.advice(state, 0), 'flee');
  });

  test('Bots keep going when nothing is dangerous yet', () => {
    const state = stacked(2, [gold(4), gold(5), hz('fire')]);
    eq(Bots.advice(state, 0), 'stay');
  });

  // Show the results.
  const passed = results.filter((r) => r.ok).length;
  if (typeof document !== 'undefined') {
    document.getElementById('results').innerHTML =
      `<h2 class="${passed === results.length ? 'ok' : 'bad'}">${passed} / ${results.length} passed</h2>` +
      results.map((r) => `<div class="${r.ok ? 'ok' : 'bad'}">${r.ok ? '✔' : '✘'} ${r.name}${r.ok ? '' : ` — ${r.error}`}</div>`).join('');
  } else {
    results.forEach((r) => console.log(`${r.ok ? '✔' : '✘'} ${r.name}${r.ok ? '' : ` — ${r.error}`}`));
    console.log(`${passed} / ${results.length} passed`);
    if (passed !== results.length) process.exitCode = 1;
  }
})();
