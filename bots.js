// Computer adventurers: a simple, readable push-your-luck strategy.
// Each one has its own nerve, so some flee early and some get greedy.

(function (root) {
  'use strict';
  const DH = root.DH || (typeof require !== 'undefined' ? require('./rules.js') : null);

  // How bold each seat's computer is: above 1 is greedier, below 1 more careful.
  const NERVE = [1, 1.35, 0.8, 1.15, 0.9, 1.25, 0.85, 1.05];

  // Gold this player expects to lose by staying, minus what they expect to gain.
  // Above zero means fleeing looks better. No randomness, so it also works as
  // the teaching-mode hint.
  function fleeScore(state, player) {
    const o = DH.outlook(state);
    const inside = state.inside.filter(Boolean).length;
    const carried = state.carried[player];
    const cloak = DH.hasItem(state, player, 'cloak');
    const nerve = NERVE[player % NERVE.length];

    // Staying: a share of the next room, plus a bit for the rooms after it.
    const gain = (o.expectedGold / inside) * 1.5 * nerve;
    // The gold that a disaster would take.
    const risk = cloak ? 0 : o.danger * carried;
    // Fleeing: probably sharing the path's gold with someone else, and any item
    // on the path if nobody else flees.
    const pathGold = state.path.reduce((s, r) => s + r.gold, 0);
    const items = state.path.filter((r) => r.card.type === 'item' && r.takenBy === undefined)
      .reduce((s, r) => s + r.card.value, 0);
    const grab = (pathGold + items * 0.5) / Math.max(1, inside - 1) * 0.5;

    return risk + grab - gain;
  }

  // 'stay' or 'flee'. A Crystal Ball's peek overrides the guesswork.
  function advice(state, player) {
    const peeked = state.peeks[player];
    if (peeked) {
      const deadly = peeked.type === 'hazard' && DH.outlook(state).deadly.includes(peeked.kind);
      return deadly && !DH.hasItem(state, player, 'cloak') && state.carried[player] > 0 ? 'flee' : 'stay';
    }
    return fleeScore(state, player) > 0 ? 'flee' : 'stay';
  }

  // { type: 'peek' } or { type: 'choose', choice }.
  function chooseMove(state, player) {
    if (DH.canPeek(state, player) && state.carried[player] > 0 && DH.outlook(state).danger > 0) {
      return { type: 'peek' };
    }
    if (state.peeks[player]) return { type: 'choose', choice: advice(state, player) };
    // A little luck so the computers don't all move as one.
    const wobble = (Math.random() - 0.5) * 2;
    return { type: 'choose', choice: fleeScore(state, player) + wobble > 0 ? 'flee' : 'stay' };
  }

  const Bots = { advice, chooseMove, fleeScore };
  if (typeof module !== 'undefined' && module.exports) module.exports = Bots;
  else root.Bots = Bots;
})(typeof window !== 'undefined' ? window : globalThis);
