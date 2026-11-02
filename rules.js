// Dragon's Hoard — game rules.
// This file knows nothing about screens or buttons. It only holds the game
// state and the rules for changing it, so the host's browser can run the real
// game and send each player only what they're allowed to see.
//
// A game is 5 delves into a sleeping dragon's lair. Each turn a room is
// turned over, then everyone still inside secretly chooses to delve deeper or
// flee to camp. The second disaster of the same kind ends the delve, and
// everyone still inside loses the gold they're carrying.

(function (root) {
  'use strict';

  const HAZARDS = {
    spiders: { name: 'Giant Spiders', icon: '🕷️' },
    cube:    { name: 'Gelatinous Cube', icon: '🟩' },
    cavein:  { name: 'Cave-in', icon: '🪨' },
    fire:    { name: 'Fire Trap', icon: '🔥' },
    mimic:   { name: 'Mimic', icon: '🧰' },
  };
  const HAZARD_COPIES = 3; // the usual number of each disaster; a game can choose 2

  // Gold on each of the 15 treasure rooms.
  const TREASURES = [1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16];

  // Magic items: one joins the lair each delve. Only someone who flees alone
  // can take one. Each is worth gold at the end and has a one-time power.
  const ITEMS = {
    cloak:  { name: 'Cloak of Escape', icon: '🧥', power: 'If a disaster ends the delve while you are inside, you escape with the gold you are carrying.' },
    ball:   { name: 'Crystal Ball', icon: '🔮', power: 'Before you choose, peek at the next room. Only you see it.' },
    bag:    { name: 'Bag of Holding', icon: '👜', power: 'When you flee together with others, you take the gold left on the path instead of sharing it.' },
    scroll: { name: 'Scroll of Banishment', icon: '📜', power: 'If a disaster would end the delve while you are inside, it is banished and everyone keeps going.' },
    gloves: { name: 'Gloves of Thievery', icon: '🧤', power: 'You take a double share of the next treasure room.' },
  };
  const ITEM_VALUES = [5, 5, 5, 10, 10]; // by the delve the item joins the lair
  const MAX_DELVES = 5;

  function shuffle(cards, random = Math.random) {
    const a = cards.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ---------- Helpers ----------

  function cardLabel(card) {
    if (card.type === 'treasure') return `${card.gold} gold`;
    if (card.type === 'hazard') return HAZARDS[card.kind].name;
    return ITEMS[card.item].name;
  }

  const insideIds = (state) => state.players.filter((p) => state.inside[p.id]).map((p) => p.id);
  const sum = (list) => list.reduce((a, b) => a + b, 0);

  // Does the player hold this item with its power still unused?
  function hasItem(state, player, item) {
    return state.players[player].items.some((it) => it.item === item && !it.used);
  }
  function useItem(state, player, item) {
    state.players[player].items.find((it) => it.item === item && !it.used).used = true;
  }

  // Final score: gold in the chest plus the gold value of every item.
  function score(player) {
    return player.chest + sum(player.items.map((it) => it.value));
  }

  // Disasters that have shown up once this delve (a second one ends it),
  // with how many copies are still among the unexplored rooms.
  function lurking(state) {
    const seen = {};
    state.path.forEach((r) => {
      if (r.card.type === 'hazard' && !r.banished) seen[r.card.kind] = (seen[r.card.kind] || 0) + 1;
    });
    return Object.keys(seen).map((kind) => ({
      kind,
      left: state.hazardCopies - (state.removed[kind] || 0) - seen[kind],
    }));
  }

  // What anyone at the table could work out about the next room. Uses only
  // public information, so it works on a player's view too.
  function outlook(state) {
    const rooms = state.deckCount;
    const deadly = lurking(state).filter((h) => h.left > 0);
    const remaining = TREASURES.slice();
    state.path.forEach((r) => {
      if (r.card.type !== 'treasure') return;
      const k = remaining.indexOf(r.card.gold);
      if (k >= 0) remaining.splice(k, 1);
    });
    return {
      rooms,
      deadly: deadly.map((h) => h.kind),
      deadlyCards: sum(deadly.map((h) => h.left)),
      danger: rooms ? sum(deadly.map((h) => h.left)) / rooms : 0,
      expectedGold: rooms ? sum(remaining) / rooms : 0,
    };
  }

  function canPeek(state, player) {
    return state.phase === 'deciding' && state.inside[player] && state.choices[player] === null &&
      !state.peeks[player] && state.deckCount > 0 && hasItem(state, player, 'ball');
  }

  // ---------- Game flow ----------

  // hazardTypes: how many kinds of disaster are in the lair (3, 4 or 5). Fewer
  // kinds means fewer disaster rooms, so delves last longer. With fewer than 5,
  // which kinds are left out is decided at random.
  // hazardCopies: how many of each disaster (2 or 3). With 2, a second one is
  // rarer, so delves last about a third longer.
  function createGame({ players, teaching = false, hazardTypes = 5, hazardCopies = HAZARD_COPIES, random = Math.random }) {
    const n = players.length;
    if (n < 2 || n > 8) throw new Error("Dragon's Hoard needs 2 to 8 players.");
    if (![3, 4, 5].includes(hazardTypes)) throw new Error('Choose 3, 4 or 5 kinds of disaster.');
    if (![2, 3].includes(hazardCopies)) throw new Error('Choose 2 or 3 copies of each disaster.');
    const picked = shuffle(Object.keys(HAZARDS), random).slice(0, hazardTypes);
    const state = {
      players: players.map((p, i) => ({ id: i, name: p.name, isBot: !!p.isBot, chest: 0, items: [] })),
      teaching,
      hazardKinds: Object.keys(HAZARDS).filter((k) => picked.includes(k)),
      hazardCopies,
      maxDelves: MAX_DELVES,
      delve: 0,
      turnNo: 0,
      removed: {},       // disaster kind -> copies taken out of the game
      itemOrder: shuffle(Object.keys(ITEMS), random),
      itemsWaiting: [],  // items in the lair that nobody has turned over yet
      history: [],
      random,
    };
    startDelve(state);
    return state;
  }

  // The rooms for one delve: all treasure, the disasters not yet removed, and
  // every magic item that has joined the lair but not been turned over.
  function buildDeck(state) {
    const deck = TREASURES.map((gold, k) => ({ id: `treasure-${k + 1}`, type: 'treasure', gold }));
    for (const kind of state.hazardKinds) {
      for (let k = 1; k <= state.hazardCopies - (state.removed[kind] || 0); k++) deck.push({ id: `${kind}-${k}`, type: 'hazard', kind });
    }
    return deck.concat(state.itemsWaiting);
  }

  function startDelve(state) {
    state.delve += 1;
    const item = state.itemOrder[state.delve - 1];
    if (item) state.itemsWaiting.push({ id: `item-${item}`, type: 'item', item, value: ITEM_VALUES[state.delve - 1] });
    state.deck = shuffle(buildDeck(state), state.random);
    state.deckCount = state.deck.length;
    state.path = [];
    state.inside = state.players.map(() => true);
    state.carried = state.players.map(() => 0);
    state.banked = state.players.map(() => 0); // gold put in chests this delve
    state.lastTurn = null;
    state.delveResult = null;
    drawRoom(state);
  }

  // Turn over the next room and deal with it.
  function drawRoom(state) {
    state.turnNo += 1;
    state.choices = state.players.map(() => null);
    state.peeks = state.players.map(() => null);
    if (!state.deck.length) return endDelve(state, 'empty');

    const card = state.deck.shift();
    state.deckCount = state.deck.length;
    const room = { card, gold: 0, shares: state.players.map(() => 0), notes: [] };
    state.path.push(room);
    const inside = insideIds(state);

    if (card.type === 'treasure') {
      // Split evenly; Gloves of Thievery count as a second share.
      const thieves = inside.filter((i) => hasItem(state, i, 'gloves'));
      const each = Math.floor(card.gold / (inside.length + thieves.length));
      inside.forEach((i) => { room.shares[i] = each; });
      if (each > 0) {
        thieves.forEach((i) => {
          room.shares[i] = 2 * each;
          useItem(state, i, 'gloves');
          room.notes.push(`${state.players[i].name}'s 🧤 Gloves of Thievery take a double share.`);
        });
      }
      inside.forEach((i) => { state.carried[i] += room.shares[i]; });
      room.gold = card.gold - sum(room.shares);
    } else if (card.type === 'item') {
      state.itemsWaiting = state.itemsWaiting.filter((it) => it.id !== card.id);
    } else if (card.type === 'hazard') {
      const repeat = state.path.some((r) => r !== room && r.card.type === 'hazard' && r.card.kind === card.kind);
      if (repeat) {
        state.removed[card.kind] = (state.removed[card.kind] || 0) + 1;
        const banisher = inside.find((i) => hasItem(state, i, 'scroll'));
        if (banisher === undefined) return endDelve(state, 'disaster', card);
        useItem(state, banisher, 'scroll');
        room.banished = true;
        room.notes.push(`${state.players[banisher].name}'s 📜 Scroll of Banishment drives it away!`);
      }
    }
    state.phase = 'deciding';
  }

  function bank(state, i) {
    state.players[i].chest += state.carried[i];
    state.banked[i] += state.carried[i];
    state.carried[i] = 0;
  }

  // reason: 'disaster' (a second one turned up), 'allFled' or 'empty' (no rooms left).
  function endDelve(state, reason, hazard = null) {
    const lost = state.players.map(() => 0);
    const caught = [];
    const saved = [];
    insideIds(state).forEach((i) => {
      if (reason !== 'disaster') bank(state, i);
      else if (hasItem(state, i, 'cloak')) {
        useItem(state, i, 'cloak');
        saved.push({ player: i, gold: state.carried[i] });
        bank(state, i);
      } else {
        lost[i] = state.carried[i];
        state.carried[i] = 0;
        caught.push(i);
      }
      state.inside[i] = false;
    });
    // Items turned over but not taken are lost in the lair for good.
    const lostItems = state.path.filter((r) => r.card.type === 'item' && r.takenBy === undefined).map((r) => r.card);
    state.delveResult = { reason, hazard, caught, saved, lost, lostItems };
    state.history.push({
      delve: state.delve,
      rows: state.players.map((p, i) => ({ banked: state.banked[i], lost: lost[i], total: score(p) })),
    });
    state.phase = state.delve >= state.maxDelves ? 'gameOver' : 'delveEnd';
  }

  function choose(state, player, choice) {
    if (state.phase !== 'deciding') throw new Error('Not time to choose.');
    if (!state.inside[player]) throw new Error('You are already back at camp.');
    if (state.choices[player] !== null) throw new Error('You already chose.');
    if (choice !== 'stay' && choice !== 'flee') throw new Error('Choose to delve deeper or flee.');
    state.choices[player] = choice;
    if (insideIds(state).every((i) => state.choices[i] !== null)) resolveChoices(state);
  }

  function peek(state, player) {
    if (!canPeek(state, player)) throw new Error('You cannot use a Crystal Ball right now.');
    useItem(state, player, 'ball');
    state.peeks[player] = state.deck[0];
  }

  // Everyone has chosen: those who flee share the gold left on the path and
  // lock everything they carry in their chests.
  function resolveChoices(state) {
    const inside = insideIds(state);
    const fleers = inside.filter((i) => state.choices[i] === 'flee');
    const gains = state.players.map(() => 0);
    const claimed = [];
    const notes = [];

    if (fleers.length === 1) {
      // Fleeing alone: all the gold on the path, and every item.
      const f = fleers[0];
      state.path.forEach((r) => {
        gains[f] += r.gold;
        r.gold = 0;
        if (r.card.type === 'item' && r.takenBy === undefined) {
          r.takenBy = f;
          state.players[f].items.push({ ...r.card, used: false });
          claimed.push(r.card);
        }
      });
    } else if (fleers.length > 1) {
      // Each room's leftover gold is split again; whatever doesn't divide stays.
      const bags = fleers.filter((i) => hasItem(state, i, 'bag'));
      const takers = bags.length ? bags : fleers;
      state.path.forEach((r) => {
        const each = Math.floor(r.gold / takers.length);
        takers.forEach((i) => { gains[i] += each; });
        r.gold -= each * takers.length;
      });
      if (bags.length && bags.some((i) => gains[i] > 0)) {
        bags.forEach((i) => {
          useItem(state, i, 'bag');
          notes.push(`${state.players[i].name}'s 👜 Bag of Holding scoops up the gold on the path.`);
        });
      }
    }

    const banked = state.players.map(() => 0);
    fleers.forEach((i) => {
      state.carried[i] += gains[i];
      banked[i] = state.carried[i];
      bank(state, i);
      state.inside[i] = false;
    });
    state.lastTurn = { choices: state.choices.slice(), fleers, gains, banked, claimed, notes };
    state.phase = 'turnEnd';
  }

  // Call after showing who fled.
  function continueAfterTurn(state) {
    if (state.phase !== 'turnEnd') throw new Error('Nothing to continue from.');
    if (!insideIds(state).length) return endDelve(state, 'allFled');
    drawRoom(state);
  }

  function nextDelve(state) {
    if (state.phase !== 'delveEnd') throw new Error('The delve is not over yet.');
    startDelve(state);
  }

  // ---------- Online play ----------

  // A copy of the game for one player: the unexplored rooms are hidden, other
  // players' choices stay secret ("chosen") until everyone has chosen, and only
  // the player who used a Crystal Ball sees what it showed.
  function viewFor(state, player) {
    const { random, deck, itemOrder, ...rest } = state;
    const view = JSON.parse(JSON.stringify(rest));
    view.peeks = view.peeks.map((c, i) => (i === player ? c : null));
    if (state.phase === 'deciding') view.choices = state.choices.map((c, i) => (i === player || c === null ? c : 'chosen'));
    return view;
  }

  // A move sent by a player: { type: 'choose', choice: 'stay' | 'flee' } or { type: 'peek' }.
  function applyAction(state, player, action) {
    if (!action) throw new Error('Missing action.');
    if (action.type === 'choose') return choose(state, player, action.choice);
    if (action.type === 'peek') return peek(state, player);
    throw new Error('Unknown action.');
  }

  const DH = {
    HAZARDS, HAZARD_COPIES, TREASURES, ITEMS, ITEM_VALUES, MAX_DELVES,
    shuffle, cardLabel, hasItem, score, lurking, outlook, canPeek,
    createGame, drawRoom, choose, peek, continueAfterTurn, nextDelve,
    viewFor, applyAction,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = DH;
  else root.DH = DH;
})(typeof window !== 'undefined' ? window : globalThis);
