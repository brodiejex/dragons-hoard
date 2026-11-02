// Dragon's Hoard — screens for playing on one device or online.
// The rules live in rules.js, the computer players in bots.js and the
// connections in online.js; this file draws the game and reacts to clicks.
//
// Modes:
//   local  — everyone shares this device
//   host   — this browser runs the real game and sends each player their view
//   client — this browser shows the view the host sends and sends back moves
//   screen — a display-only tab for a 📺 Remote player in a local game
//
// 📺 Remote players can only watch (for example over a video call). Each room,
// their screen shows a secret code number for "delve deeper" and for "flee";
// they say the code and whoever runs the game clicks it, so nobody learns their
// choice before everyone's choices are revealed together.

(function () {
  'use strict';

  const app = document.getElementById('app');
  const overlay = document.getElementById('overlay');
  const rulesLayer = document.getElementById('rules-layer');
  const TURN_PAUSE = 3500;  // how long the revealed choices stay up when someone fled
  const QUICK_PAUSE = 1800; // …and when everyone delved deeper
  // Secret codes: 21–99, skipping 30, 40… so nothing sounds like a teen ("fourteen"/"forty").
  const CODE_NUMBERS = Array.from({ length: 79 }, (_, k) => k + 21).filter((n) => n % 10 !== 0);
  const CODE_TYPING_WAIT = 1200; // ms to wait for a second digit

  // Put image paths here when card art is ready, e.g. mimic: 'art/mimic.png'.
  // Keys: treasure, spiders, cube, cavein, fire, mimic, cloak, ball, bag, scroll, gloves.
  const CARD_ART = {};

  const CHOICES = {
    stay: { label: '🔦 Delve deeper', short: 'delves deeper' },
    flee: { label: '🏃 Flee to camp', short: 'flees' },
    peek: { label: '🔮 Use the Crystal Ball', short: 'peeks' },
  };
  const BOT_NAMES = ['Grimbold', 'Elowen', 'Thrak', 'Seraphine', 'Pip', 'Morwen', 'Bramble'];

  let mode = 'local';
  let game = null;    // local/host: the real game state; client/screen: this player's view of it
  let ui = {};        // what this screen is showing
  let autoTimer = null;
  let teaching = true;
  let hazardTypes = [3, 4, 5].includes(+storageGet('dragonshoard.hazardTypes')) ? +storageGet('dragonshoard.hazardTypes') : 5;
  let hazardCopies = [2, 3].includes(+storageGet('dragonshoard.hazardCopies')) ? +storageGet('dragonshoard.hazardCopies') : 3;
  let letterKeys = null; // number keys while entering a remote player's choice: { '47': fn, … }
  let typed = '';        // digits typed so far
  let typedTimer = null;

  // Online only
  let net = null;     // connection from online.js
  let me = null;      // this device's seat number (also the seat a screen tab shows)
  let roomCode = '';
  let lobby = [];     // host: seats with connections; client: public seat list from the host
  let lastJoin = null;

  // Same-computer tabs talk to each other over this channel.
  const screenChannel = 'BroadcastChannel' in window ? new BroadcastChannel('dragonshoard-screens') : null;

  // ---------- Small helpers ----------

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nameOf = (i) => esc(game.players[i].name);
  const isHost = () => mode === 'host';
  const stopTimers = () => { clearTimeout(autoTimer); };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const listNames = (ids) => {
    const names = ids.map(nameOf);
    return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  };
  const pathGold = () => game.path.reduce((s, r) => s + r.gold, 0);
  const itemsOnPath = () => game.path.filter((r) => r.card.type === 'item' && r.takenBy === undefined).map((r) => r.card);
  const itemName = (card) => `${DH.ITEMS[card.item].icon} ${DH.ITEMS[card.item].name}`;

  // Is seat i a 📺 Remote player whose choices are entered on this device?
  function isRelay(i) {
    if (mode === 'local') return !!(ui.relay && ui.relay[i]);
    if (mode === 'host') return !!(lobby[i] && lobby[i].relay);
    return false;
  }
  const relaySeats = () => (game ? game.players.map((p) => p.id).filter(isRelay) : []);
  // People physically using this device (local mode).
  const humans = () => game.players.filter((p) => !p.isBot && !isRelay(p.id)).map((p) => p.id);
  const multiHuman = () => humans().length > 1;
  // Is this device only showing a remote player's screen?
  const isDisplay = () => mode === 'screen' || (mode === 'client' && ui.relayed);
  // Seats still in the lair who haven't chosen yet.
  const waitingFor = () => game.players.map((p) => p.id).filter((i) => game.inside[i] && game.choices[i] === null);

  function storageGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* storage unavailable */ }
  }

  // Lets the host recognize this browser when it reconnects to a room.
  function deviceId() {
    let id = storageGet('dragonshoard.deviceId');
    if (!id) {
      id = Math.random().toString(36).slice(2, 12);
      storageSet('dragonshoard.deviceId', id);
    }
    return id;
  }

  // Typing a code: fire as soon as the digits can only mean one choice,
  // otherwise wait a moment for another digit.
  document.addEventListener('keydown', (e) => {
    if (!letterKeys || e.target.tagName === 'INPUT' || !/^[0-9]$/.test(e.key)) return;
    e.preventDefault();
    clearTimeout(typedTimer);
    typed += e.key;
    const keys = Object.keys(letterKeys);
    if (!keys.some((k) => k.startsWith(typed))) typed = keys.some((k) => k.startsWith(e.key)) ? e.key : '';
    if (!typed) return;
    const fire = () => {
      const fn = letterKeys && letterKeys[typed];
      typed = '';
      if (fn) fn();
    };
    if (keys.some((k) => k !== typed && k.startsWith(typed))) typedTimer = setTimeout(fire, CODE_TYPING_WAIT);
    else fire();
  });

  // ---------- Room cards ----------

  function artKey(card) {
    if (card.type === 'treasure') return 'treasure';
    if (card.type === 'hazard') return card.kind;
    return card.item;
  }

  // One room of the lair. room is a path entry ({ card, gold, takenBy, banished })
  // or just a card (for a Crystal Ball peek).
  function roomHtml(room, { extraClass = '' } = {}) {
    const card = room.card || room;
    const key = artKey(card);
    const art = CARD_ART[key] ? `<img class="art-img" src="${esc(CARD_ART[key])}" alt="">` : '';
    let cls = `card t-${card.type}`;
    let icon;
    let title;
    let note = '';
    let tag = '';
    if (card.type === 'treasure') {
      icon = '💰';
      title = `${card.gold} gold`;
      if (room.card && room.gold) tag = `<div class="gold-left" title="Gold still lying here">🪙 ${room.gold} left</div>`;
    } else if (card.type === 'hazard') {
      const h = DH.HAZARDS[card.kind];
      cls += ` h-${card.kind}`;
      icon = h.icon;
      title = h.name;
      note = room.banished ? 'Banished' : 'Disaster';
      if (room.banished) cls += ' banished';
    } else {
      const it = DH.ITEMS[card.item];
      icon = it.icon;
      title = it.name;
      note = `✨ Magic item`;
      tag = `<div class="value-tag" title="Worth ${card.value} gold at the end">${card.value}</div>`;
      if (room.takenBy !== undefined) {
        cls += ' taken';
        note = `Taken by ${nameOf(room.takenBy)}`;
      }
    }
    return `<div class="${cls} ${extraClass}" title="${esc(card.type === 'item' ? DH.ITEMS[card.item].power : '')}">
      ${art}
      <div class="icon">${icon}</div>
      <div class="title">${esc(title)}</div>
      ${note ? `<div class="note">${note}</div>` : ''}
      ${tag}
    </div>`;
  }

  // What just happened in the newest room, in a sentence or two.
  function roomStory(room) {
    const card = room.card;
    const inside = room.shares.map((s, i) => i).filter((i) => game.inside[i] || room.shares[i]);
    if (card.type === 'treasure') {
      const takers = inside.filter((i) => room.shares[i] > 0);
      let text = `💰 <b>${card.gold} gold!</b> `;
      if (!takers.length) text += `Not enough to share between ${plural(inside.length, 'adventurer')}`;
      else if (takers.length === 1) text += `${nameOf(takers[0])} takes ${room.shares[takers[0]]}`;
      else if (new Set(takers.map((i) => room.shares[i])).size === 1) text += `${takers.length} adventurers take ${room.shares[takers[0]]} each`;
      else text += takers.map((i) => `${nameOf(i)} ${room.shares[i]}`).join(', ');
      text += room.gold ? `, and ${room.gold} stays on the floor.` : '.';
      return [text, ...room.notes.map(esc)];
    }
    if (card.type === 'hazard') {
      const h = DH.HAZARDS[card.kind];
      if (room.banished) return [`${h.icon} <b>Another ${esc(h.name)}!</b>`, ...room.notes.map(esc)];
      return [`${h.icon} <b>${esc(h.name)}!</b> Nobody is hurt this time, but a second ${esc(h.name)} ends the delve.`];
    }
    return [`✨ <b>${itemName(card)}</b> (worth ${card.value} gold). Only someone who flees <b>alone</b> can take it.`];
  }

  function itemChips(player, big = false) {
    const items = game.players[player].items;
    if (!items.length) return '';
    return `<div class="item-chips ${big ? 'big' : ''}">${items.map((it) => {
      const info = DH.ITEMS[it.item];
      const tip = `${info.name} (${it.value} gold)${it.used ? ', power used' : `: ${info.power}`}`;
      return `<span class="item-chip ${it.used ? 'used' : ''}" title="${esc(tip)}">${info.icon}${big ? ` ${esc(info.name)}${it.used ? ' (used)' : ''}` : ''}</span>`;
    }).join('')}</div>`;
  }

  function showOverlay(html) {
    overlay.innerHTML = `<div class="panel">${html}</div>`;
    overlay.classList.remove('hidden');
  }
  // The choice box sits under the path, so the rooms stay in view.
  function showPanel(html) {
    const box = document.getElementById('turn-result');
    box.innerHTML = `<div class="result-box choice-panel">${html}</div>`;
    box.scrollIntoView({ block: 'nearest' });
  }
  function hideOverlay() {
    letterKeys = null;
    overlay.classList.add('hidden');
    overlay.innerHTML = '';
  }

  // Redraw the current screen for whichever mode we're in.
  function rerender() {
    if (mode === 'local') update();
    else if (isHost()) hostTick();
    else renderOnline();
  }

  // A player's move. Local and host apply it here; a client sends it to the host.
  function act(action) {
    ui.message = '';
    if (mode === 'client') return net.send({ t: 'action', action });
    try {
      if (action.type === 'continue') DH.continueAfterTurn(game);
      else if (action.type === 'nextDelve') DH.nextDelve(game);
      else DH.applyAction(game, action.player, action);
    } catch (e) {
      ui.message = e.message;
    }
    if (isHost()) return hostTick();
    // Sharing one device: hide this person's choice once they've made it.
    if (action.type === 'choose' && multiHuman()) ui.viewer = null;
    update();
  }

  // ---------- Secret choice codes for remote players ----------

  // Each room, every choice gets a random code number, so saying the code out
  // loud doesn't tell the person entering it what was chosen.
  function choiceCodes(player) {
    ui.choiceCodes = ui.choiceCodes || {};
    const saved = ui.choiceCodes[player];
    if (saved && saved.turn === game.turnNo) return saved.codes;
    const [stay, flee, peek] = DH.shuffle(CODE_NUMBERS);
    const codes = { stay, flee, peek };
    ui.choiceCodes[player] = { turn: game.turnNo, codes };
    return codes;
  }

  // The choices a player can make right now.
  function optionsFor(player) {
    return DH.canPeek(game, player) ? ['stay', 'flee', 'peek'] : ['stay', 'flee'];
  }

  // Extra things a remote player's display needs besides the game view.
  function displayExtras(i) {
    const choosing = game.phase === 'deciding' && game.inside[i] && game.choices[i] === null;
    return { codes: choosing ? choiceCodes(i) : null };
  }

  // ---------- Title screen ----------

  function endScreens() {
    if (screenChannel && mode === 'local' && game) screenChannel.postMessage({ t: 'screen-ended', seat: 'all' });
  }

  function renderTitle(note = '') {
    endScreens();
    leaveOnline();
    hideOverlay();
    app.innerHTML = `
      <div class="setup">
        <h1 class="logo">🐲 Dragon's Hoard</h1>
        <p class="tagline">Sneak into a sleeping dragon's lair, grab all the gold you dare, and get out before your luck runs out.</p>
        ${note ? `<p class="error">${esc(note)}</p>` : ''}
        <div class="menu">
          <button class="primary big" id="m-local">🎲 Play on this device</button>
          <button class="secondary big" id="m-host">🏰 Host an online game</button>
          <button class="secondary big" id="m-join">🚪 Join an online game</button>
        </div>
        <button class="link" data-rules>How to play</button>
        <a class="home-link" href="https://brodiegames.netlify.app/">🌙 Back to Game Night</a>
      </div>`;
    document.getElementById('m-local').addEventListener('click', () => renderSetup());
    document.getElementById('m-host').addEventListener('click', () => renderHostStart());
    document.getElementById('m-join').addEventListener('click', () => renderJoin());
    app.querySelector('[data-rules]').addEventListener('click', showRules);
  }

  // ---------- Choosing how dangerous the lair is ----------

  // How long delves last, from simulated delves where everyone keeps going.
  function dangerNote() {
    const total = hazardTypes * hazardCopies;
    const feel = hazardCopies === 2 ? 'Longer delves' : 'Usual delve length';
    return `${feel}: ${total} disaster rooms in the lair.`;
  }

  // The host of a game (local or online) can change these; everyone else just sees them.
  function hazardPickerHtml(editable) {
    if (!editable) {
      return `<p class="small">⚠️ Disaster types: <b>${hazardTypes}</b> · Copies of each: <b>${hazardCopies}</b>. ${dangerNote()}</p>`;
    }
    const options = (key, values, current) => values.map((n) =>
      `<button class="pick ${n === current ? 'on' : ''}" data-${key}="${n}" aria-pressed="${n === current}">${n}</button>`).join('');
    return `
      <div class="picker">
        <div class="picker-row">
          <span class="picker-label">⚠️ Disaster types</span>
          <div class="picker-options">${options('hazards', [3, 4, 5], hazardTypes)}</div>
        </div>
        <div class="picker-row">
          <span class="picker-label">🃏 Copies of each</span>
          <div class="picker-options">${options('copies', [2, 3], hazardCopies)}</div>
        </div>
        <div class="small">${dangerNote()}</div>
      </div>`;
  }
  function wireHazardPicker(redraw) {
    app.querySelectorAll('[data-hazards]').forEach((el) => el.addEventListener('click', () => {
      hazardTypes = +el.dataset.hazards;
      storageSet('dragonshoard.hazardTypes', String(hazardTypes));
      redraw();
    }));
    app.querySelectorAll('[data-copies]').forEach((el) => el.addEventListener('click', () => {
      hazardCopies = +el.dataset.copies;
      storageSet('dragonshoard.hazardCopies', String(hazardCopies));
      redraw();
    }));
  }

  // ---------- Local setup ----------

  function loadSeats() {
    try {
      const saved = JSON.parse(storageGet('dragonshoard.seats'));
      if (Array.isArray(saved) && saved.length >= 2) return saved;
    } catch (e) { /* ignore */ }
    return [{ name: 'Player 1', isBot: false }, { name: 'Grimbold', isBot: true }, { name: 'Elowen', isBot: true }];
  }

  let seats = loadSeats();

  const SEAT_KINDS = {
    human: '🙂 Person',
    bot: '🤖 Computer',
    remote: '📺 Remote',
  };
  const seatKind = (s) => (s.isBot ? 'bot' : s.isRemote ? 'remote' : 'human');

  function renderSetup(error = '') {
    endScreens();
    stopTimers();
    hideOverlay();
    mode = 'local';
    game = null;
    app.innerHTML = `
      <div class="setup">
        <h1 class="logo small">🐲 Dragon's Hoard</h1>
        <h2>Play on this device</h2>
        <div class="seats">
          ${seats.map((s, i) => `
            <div class="seat">
              <input data-name="${i}" value="${esc(s.name)}" maxlength="16" aria-label="Player ${i + 1} name">
              <button class="toggle ${seatKind(s)}" data-toggle="${i}" title="Click to change">${SEAT_KINDS[seatKind(s)]}</button>
              <button class="icon-btn" data-remove="${i}" ${seats.length <= 2 ? 'disabled' : ''} aria-label="Remove">✕</button>
            </div>`).join('')}
        </div>
        <div class="row">
          <button class="secondary" data-add="human" ${seats.length >= 8 ? 'disabled' : ''}>+ Person</button>
          <button class="secondary" data-add="bot" ${seats.length >= 8 ? 'disabled' : ''}>+ Computer</button>
        </div>
        <p class="small">Click a player's type to switch it. <b>📺 Remote</b> players watch their own tab over a video call
          (like Google Meet) and tell you a code number; you click it without learning their choice.</p>
        ${hazardPickerHtml(true)}
        <label class="check"><input type="checkbox" id="teaching" ${teaching ? 'checked' : ''}> Teaching mode (odds and hints)</label>
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button class="primary big" id="start">Enter the Lair</button>
        <button class="link" id="back">← Back</button>
      </div>`;

    app.querySelectorAll('[data-name]').forEach((el) => el.addEventListener('input', () => { seats[+el.dataset.name].name = el.value; }));
    app.querySelectorAll('[data-toggle]').forEach((el) => el.addEventListener('click', () => {
      const s = seats[+el.dataset.toggle];
      const next = { human: 'bot', bot: 'remote', remote: 'human' }[seatKind(s)];
      s.isBot = next === 'bot';
      s.isRemote = next === 'remote';
      renderSetup();
    }));
    app.querySelectorAll('[data-remove]').forEach((el) => el.addEventListener('click', () => { seats.splice(+el.dataset.remove, 1); renderSetup(); }));
    app.querySelectorAll('[data-add]').forEach((el) => el.addEventListener('click', () => {
      const bot = el.dataset.add === 'bot';
      seats.push({ name: bot ? freeBotName(seats) : `Player ${seats.length + 1}`, isBot: bot });
      renderSetup();
    }));
    wireHazardPicker(() => renderSetup());
    document.getElementById('teaching').addEventListener('change', (e) => { teaching = e.target.checked; });
    document.getElementById('start').addEventListener('click', startLocalGame);
    document.getElementById('back').addEventListener('click', () => renderTitle());
  }

  function freeBotName(list) {
    const used = new Set(list.map((s) => s.name));
    return BOT_NAMES.find((n) => !used.has(n)) || 'Bot';
  }

  function startLocalGame() {
    seats.forEach((s, i) => { s.name = s.name.trim() || (s.isBot ? 'Bot' : `Player ${i + 1}`); });
    if (!seats.some((s) => !s.isBot)) return renderSetup('At least one person needs to play.');
    if (seats.some((s) => s.isRemote) && !screenChannel) return renderSetup('This browser cannot open remote player screens. Try Chrome.');
    storageSet('dragonshoard.seats', JSON.stringify(seats));
    mode = 'local';
    game = DH.createGame({ players: seats, teaching, hazardTypes, hazardCopies });
    ui = { viewer: null, message: '', relay: seats.map((s) => !!s.isRemote) };
    ui.introPending = relaySeats().length > 0;
    if (humans().length === 1) ui.viewer = humans()[0];
    update();
  }

  // ---------- Local game loop: decide what to show next ----------

  function update() {
    stopTimers();
    hideOverlay();
    showLocal();
    sendScreens();
  }

  function showLocal() {
    if (ui.introPending) return renderScreenIntro();

    if (game.phase === 'deciding') {
      botsChoose();
      if (game.phase === 'deciding') {
        const next = waitingFor()[0];
        if (isRelay(next)) return renderRelayChoice(next);
        return needViewer(next, () => renderChoice(next));
      }
    }

    if (game.phase === 'turnEnd') {
      renderTurnEnd();
      // Keep the delve moving when nobody here is still in the lair, or when
      // everyone delved deeper (nothing much to read).
      const watching = game.players.some((p, i) => game.inside[i] && !p.isBot);
      if (!watching) autoTimer = setTimeout(() => act({ type: 'continue' }), TURN_PAUSE);
      else if (!game.lastTurn.fleers.length) autoTimer = setTimeout(() => act({ type: 'continue' }), QUICK_PAUSE);
      return;
    }
    if (game.phase === 'delveEnd') return renderDelveEnd();
    if (game.phase === 'gameOver') return renderGameOver();
  }

  // Computers choose straight away (peeking first if they have a Crystal Ball).
  function botsChoose() {
    game.players.forEach((p, i) => {
      if (!p.isBot || game.phase !== 'deciding' || !game.inside[i] || game.choices[i] !== null) return;
      let move = Bots.chooseMove(game, i);
      if (move.type === 'peek') {
        DH.peek(game, i);
        move = Bots.chooseMove(game, i);
      }
      DH.choose(game, i, move.choice);
    });
  }

  // Makes sure the right person is holding the device before showing their choice.
  function needViewer(player, show) {
    if (ui.viewer === player) return show();
    renderTable();
    showOverlay(`
      <div class="pass">
        <div class="pass-icon">🔒</div>
        <h2>Pass the device to</h2>
        <div class="pass-name">${nameOf(player)}</div>
        <p>Everyone else, look away!</p>
        <button class="primary big" id="ready">I'm ${nameOf(player)}: let me choose</button>
      </div>`);
    document.getElementById('ready').addEventListener('click', () => {
      ui.viewer = player;
      update();
    });
  }

  // ---------- Remote player screens in other tabs (local mode) ----------

  function screenUrl(seat) {
    return `${location.pathname}?screen=${seat}`;
  }
  function openScreen(seat) {
    window.open(screenUrl(seat), `dragonshoard-screen-${seat}`);
    setTimeout(sendScreens, 1500);
  }

  function sendScreens() {
    if (!screenChannel || mode !== 'local' || !game) return;
    relaySeats().forEach((i) => {
      screenChannel.postMessage({ t: 'screen', seat: i, view: DH.viewFor(game, i), ...displayExtras(i) });
    });
  }

  function renderScreenIntro() {
    renderTable();
    const remotes = relaySeats();
    showOverlay(`
      <h2>📺 Set up the remote player screen${remotes.length > 1 ? 's' : ''}</h2>
      <ol class="steps">
        <li>Click the button below. The screen opens in a <b>new tab</b>.</li>
        <li>Come back to <b>this</b> tab. This is where you play.</li>
        <li>In Google Meet, choose <b>Present → A tab</b> and pick the tab called
          <b>“Dragon's Hoard — ${remotes.map(nameOf).join('” / “')}'s screen”</b>.</li>
        <li><b>Don't look</b> at that tab or Meet's preview of it, because it shows their secret codes!</li>
      </ol>
      <div class="row">
        ${remotes.map((i) => `<button class="secondary big" data-open-screen="${i}">📺 Open ${nameOf(i)}'s screen</button>`).join('')}
      </div>
      <button class="primary big" id="intro-done">Everyone's ready, begin!</button>
      <p class="small">You can reopen a screen anytime from the top of the table.</p>`);
    overlay.querySelectorAll('[data-open-screen]').forEach((el) => el.addEventListener('click', () => openScreen(+el.dataset.openScreen)));
    document.getElementById('intro-done').addEventListener('click', () => {
      ui.introPending = false;
      update();
    });
  }

  // A screen tab shows one remote player's view and follows the main tab.
  function startScreen(seat) {
    mode = 'screen';
    me = seat;
    game = null;
    ui = { viewer: seat, message: '' };
    document.body.classList.add('display-mode');
    renderScreenWaiting("Waiting for the game… Keep the main Dragon's Hoard tab open.");
    if (!screenChannel) return renderScreenWaiting('This browser cannot show remote player screens. Try Chrome.');
    screenChannel.postMessage({ t: 'hello' });
  }

  function renderScreenWaiting(text) {
    hideOverlay();
    app.innerHTML = `<div class="setup"><h1 class="logo small">🐲 Dragon's Hoard</h1><p>${esc(text)}</p></div>`;
  }

  if (screenChannel) {
    screenChannel.onmessage = (e) => {
      const msg = e.data || {};
      if (mode === 'local' && msg.t === 'hello') return sendScreens();
      if (mode !== 'screen' || (msg.seat !== me && msg.seat !== 'all')) return;
      if (msg.t === 'screen') {
        game = msg.view;
        ui.codes = msg.codes;
        document.title = `Dragon's Hoard — ${game.players[me].name}'s screen`;
        renderOnline();
      } else if (msg.t === 'screen-ended') {
        game = null;
        renderScreenWaiting('The game has ended. Waiting for a new one…');
      }
    };
  }

  // ---------- Hosting online ----------

  function renderHostStart(error = '') {
    leaveOnline();
    app.innerHTML = `
      <div class="setup">
        <h1 class="logo small">🐲 Dragon's Hoard</h1>
        <h2>Host an online game</h2>
        <p class="small">You'll get a room code to share. Keep this page open while you play: your device runs the game.</p>
        <input id="name" class="wide" maxlength="16" placeholder="Your name" value="${esc(storageGet('dragonshoard.name') || '')}">
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button class="primary big" id="create">Create room</button>
        <button class="link" id="back">← Back</button>
      </div>`;
    document.getElementById('back').addEventListener('click', () => renderTitle());
    document.getElementById('create').addEventListener('click', () => {
      const name = document.getElementById('name').value.trim();
      if (!name) return renderHostStart('Enter your name first.');
      if (!Net.available()) return renderHostStart('Online play could not load. Check your internet connection and reload the page.');
      storageSet('dragonshoard.name', name);
      startHosting(name);
    });
  }

  function startHosting(name) {
    mode = 'host';
    me = 0;
    game = null;
    roomCode = '';
    lobby = [{ name, isHost: true }];
    ui = { viewer: 0, message: '' };
    app.innerHTML = '<div class="setup"><h2>Opening a room…</h2></div>';
    net = Net.host({
      onReady: (code) => {
        roomCode = code;
        window.onbeforeunload = () => 'Leaving will end the online game for everyone.';
        hostTick();
      },
      onData: hostReceive,
      onDisconnect: (conn) => {
        const seat = lobby.find((s) => s.conn === conn);
        if (seat) { seat.conn = null; hostTick(); }
      },
      onError: (message) => {
        if (!roomCode) renderHostStart(message);
        else console.warn(message); // players already connected keep playing
      },
    });
  }

  function refuse(conn, message) {
    conn.send({ t: 'refused', message });
    setTimeout(() => conn.close(), 500);
  }

  // Give a seat to a new connection, shutting the old one if it's still hanging on.
  function takeSeat(seat, conn, clientId) {
    const old = seat.conn;
    seat.conn = conn;
    if (clientId) seat.clientId = clientId;
    if (old && old !== conn) {
      try { old.close(); } catch (e) { /* already gone */ }
    }
  }

  function hostReceive(conn, msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'join') {
      const name = String(msg.name || '').trim().slice(0, 16) || 'Adventurer';
      const clientId = String(msg.clientId || '');
      const same = lobby.find((s) => s.name.toLowerCase() === name.toLowerCase());
      // A phone that drops out (screen lock, app switch, Wi-Fi blip) often
      // leaves its old connection looking open on the host for a long time,
      // so "still connected" can't be what blocks someone from coming back.
      const guestSeat = same && !same.isHost && !(same.isBot && !same.replaced);
      if (!game) {
        const sameDevice = guestSeat && clientId && same.clientId === clientId;
        const droppedOut = guestSeat && !(same.conn && same.conn.open);
        if (sameDevice || droppedOut) takeSeat(same, conn, clientId);
        else if (same) return refuse(conn, 'Someone in this room already has that name. Try another.');
        else if (lobby.length >= 8) return refuse(conn, 'This room is full (8 players).');
        else lobby.push({ name, conn, clientId });
      } else {
        // Mid-game, anyone who was playing can come back using the same name.
        if (!guestSeat) {
          return refuse(conn, 'This game has already started. Players who dropped out can rejoin with the same name.');
        }
        takeSeat(same, conn, clientId);
        if (same.replaced) {
          same.replaced = false;
          game.players[lobby.indexOf(same)].isBot = false;
        }
      }
      return hostTick();
    }

    if (msg.t === 'action' && game) {
      const seat = lobby.findIndex((s) => s.conn === conn);
      // Screen-only players' moves are entered by the host, not their device.
      if (seat < 0 || game.players[seat].isBot || lobby[seat].relay) return;
      try {
        DH.applyAction(game, seat, msg.action);
      } catch (e) {
        conn.send({ t: 'error', message: e.message });
      }
      hostTick();
    }
  }

  function publicLobby() {
    return lobby.map((s) => ({
      name: s.name,
      isHost: !!s.isHost,
      isBot: !!s.isBot,
      relay: !!s.relay,
      connected: !!s.isHost || !!s.isBot || !!s.replaced || !!(s.conn && s.conn.open),
    }));
  }

  function broadcast() {
    const pub = publicLobby();
    lobby.forEach((s, i) => {
      if (!s.conn || !s.conn.open) return;
      const msg = { t: 'sync', code: roomCode, you: i, lobby: pub, teaching, hazardTypes, hazardCopies, relayed: !!s.relay, view: game ? DH.viewFor(game, i) : null };
      if (s.relay && game) Object.assign(msg, displayExtras(i));
      s.conn.send(msg);
    });
  }

  // After anything changes on the host: let computers move, send everyone their view, redraw.
  function hostTick() {
    stopTimers();
    if (game) {
      if (game.phase === 'deciding') botsChoose();
      if (game.phase === 'turnEnd') {
        const pause = game.lastTurn.fleers.length ? TURN_PAUSE : QUICK_PAUSE;
        autoTimer = setTimeout(() => { DH.continueAfterTurn(game); hostTick(); }, pause);
      }
    }
    broadcast();
    renderOnline();
  }

  function startOnlineGame() {
    // Drop anyone who left the lobby before starting.
    lobby = lobby.filter((s) => s.isHost || s.isBot || (s.conn && s.conn.open));
    game = DH.createGame({ players: lobby.map((s) => ({ name: s.name, isBot: !!s.isBot })), teaching, hazardTypes, hazardCopies });
    ui = { viewer: 0, message: '' };
    hostTick();
  }

  // ---------- Joining online ----------

  function renderJoin(error = '', code) {
    leaveOnline();
    const params = new URLSearchParams(location.search);
    const prefill = code || params.get('join') || '';
    app.innerHTML = `
      <div class="setup">
        <h1 class="logo small">🐲 Dragon's Hoard</h1>
        <h2>Join an online game</h2>
        <input id="name" class="wide" maxlength="16" placeholder="Your name" value="${esc(storageGet('dragonshoard.name') || '')}">
        <input id="code" class="wide code-input" maxlength="4" placeholder="Room code" value="${esc(prefill.toUpperCase())}" autocapitalize="characters">
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button class="primary big" id="join">Join</button>
        <button class="link" id="back">← Back</button>
      </div>`;
    document.getElementById('back').addEventListener('click', () => renderTitle());
    document.getElementById('join').addEventListener('click', () => {
      const name = document.getElementById('name').value.trim();
      const roomInput = document.getElementById('code').value.trim().toUpperCase();
      if (!name) return renderJoin('Enter your name first.', roomInput);
      if (!/^[A-Z]{4}$/.test(roomInput)) return renderJoin('Room codes are 4 letters.', roomInput);
      if (!Net.available()) return renderJoin('Online play could not load. Check your internet connection and reload the page.', roomInput);
      storageSet('dragonshoard.name', name);
      connectToRoom(name, roomInput);
    });
  }

  function connectToRoom(name, code) {
    leaveOnline();
    mode = 'client';
    lastJoin = { name, code };
    roomCode = code;
    if (!ui || ui.room !== code) ui = { viewer: null, message: '', room: code };
    app.innerHTML = `<div class="setup"><h2>Joining room ${esc(code)}…</h2></div>`;
    const conn = Net.join(code, {
      onOpen: () => conn.send({ t: 'join', name, clientId: deviceId() }),
      onData: clientReceive,
      onClose: () => { if (net === conn) renderLost(); },
      onError: (message) => {
        if (net !== conn) return;
        if (!game) renderJoin(message, code);
        else renderLost(message);
      },
    });
    net = conn;
  }

  function clientReceive(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'sync') {
      roomCode = msg.code;
      me = msg.you;
      lobby = msg.lobby;
      teaching = msg.teaching;
      if (msg.hazardTypes) hazardTypes = msg.hazardTypes;
      if (msg.hazardCopies) hazardCopies = msg.hazardCopies;
      game = msg.view;
      ui.viewer = me;
      ui.relayed = !!msg.relayed;
      ui.codes = msg.codes;
      document.body.classList.toggle('display-mode', ui.relayed);
      return renderOnline();
    }
    if (msg.t === 'error') {
      ui.message = msg.message;
      return renderOnline();
    }
    if (msg.t === 'refused') return renderJoin(msg.message, roomCode);
    if (msg.t === 'kicked') return renderTitle('The host removed you from the room.');
    if (msg.t === 'ended') return renderTitle('The host ended the game.');
  }

  function renderLost(message = '') {
    stopTimers();
    showOverlay(`
      <h2>📡 Lost connection to the host</h2>
      <p>${esc(message || 'The connection dropped. You can try to rejoin; your seat is saved.')}</p>
      <div class="row">
        <button class="primary big" id="rejoin">Rejoin</button>
        <button class="secondary big" id="menu">Main menu</button>
      </div>`);
    document.getElementById('rejoin').addEventListener('click', () => connectToRoom(lastJoin.name, lastJoin.code));
    document.getElementById('menu').addEventListener('click', () => renderTitle());
  }

  // Close any online connection. The host tells everyone the game is over first.
  function leaveOnline() {
    stopTimers();
    window.onbeforeunload = null;
    document.body.classList.remove('display-mode');
    if (net) {
      const old = net;
      net = null;
      if (mode === 'host') {
        lobby.forEach((s) => { if (s.conn && s.conn.open) s.conn.send({ t: 'ended' }); });
        setTimeout(() => old.close(), 300);
      } else {
        old.close();
      }
    }
    mode = 'local';
    game = null;
    lobby = [];
    me = null;
  }

  // ---------- Online (and remote screen) views ----------

  function renderOnline() {
    hideOverlay();
    if (!game) return renderLobby();
    ui.viewer = me;
    switch (game.phase) {
      case 'deciding': {
        const mine = game.inside[me] && game.choices[me] === null;
        if (isDisplay()) return mine ? renderDisplayChoice() : renderTable();
        if (mine) return renderChoice(me);
        const remote = relaySeats().find((i) => game.inside[i] && game.choices[i] === null);
        return remote !== undefined ? renderRelayChoice(remote) : renderTable();
      }
      case 'turnEnd': return renderTurnEnd();
      case 'delveEnd': return renderDelveEnd();
      case 'gameOver': return renderGameOver();
    }
  }

  function renderLobby() {
    const host = isHost();
    const list = host ? publicLobby() : lobby;
    const link = `${location.origin}${location.pathname}?join=${roomCode}`;
    const icon = (s) => (s.isHost ? '👑' : s.isBot ? '🤖' : !s.connected ? '📴' : s.relay ? '📺' : '🟢');
    app.innerHTML = `
      <div class="setup">
        <h1 class="logo small">🐲 Dragon's Hoard</h1>
        <div class="room-code">Room code <b>${esc(roomCode)}</b></div>
        <p class="small">Others open the game, choose <b>Join an online game</b> and enter this code, or use this link:</p>
        <div class="seat">
          <input class="link-box" readonly value="${esc(link)}" aria-label="Invite link">
          <button class="secondary" id="copy">Copy</button>
        </div>
        <h3>Adventurers (${list.length}/8)</h3>
        <div class="seats">
          ${list.map((s, i) => `
            <div class="seat lobby-seat">
              <span>${icon(s)} ${esc(s.name)}${i === me ? ' <i>(you)</i>' : ''}${!host && s.relay ? ' <i>(screen only)</i>' : ''}</span>
              ${host && i > 0 ? `
                <span>
                  ${s.isBot ? '' : `<button class="tiny inline" data-relay="${i}" title="Switch how this player plays">${s.relay ? '📺 Screen only' : '🙂 Own device'}</button>`}
                  <button class="icon-btn" data-remove="${i}" aria-label="Remove">✕</button>
                </span>` : ''}
            </div>`).join('')}
        </div>
        ${host ? `
          <p class="small"><b>📺 Screen only</b>: that device just shows the player's screen with secret code numbers
            (for example, shared on a video call). They say a code and you click it here, without learning their choice.</p>
          <div class="row"><button class="secondary" id="add-bot" ${list.length >= 8 ? 'disabled' : ''}>+ Computer</button></div>
          ${hazardPickerHtml(true)}
          <label class="check"><input type="checkbox" id="teaching" ${teaching ? 'checked' : ''}> Teaching mode (odds and hints)</label>
          <button class="primary big" id="start" ${list.length < 2 ? 'disabled' : ''}>Enter the Lair</button>
          ${list.length < 2 ? '<p class="small">Waiting for at least one more adventurer…</p>' : ''}`
        : `${hazardPickerHtml(false)}<p>Waiting for the host to begin…</p>`}
        ${ui.message ? `<p class="error">${esc(ui.message)}</p>` : ''}
        <button class="link" id="leave">Leave room</button>
      </div>`;

    document.getElementById('copy').addEventListener('click', (e) => {
      const selectIt = () => app.querySelector('.link-box').select();
      if (!navigator.clipboard) return selectIt();
      navigator.clipboard.writeText(link).then(() => { e.target.textContent = 'Copied!'; }, selectIt);
    });
    document.getElementById('leave').addEventListener('click', () => renderTitle());
    if (!host) return;
    app.querySelectorAll('[data-remove]').forEach((el) => el.addEventListener('click', () => {
      const seat = lobby[+el.dataset.remove];
      if (seat.conn && seat.conn.open) {
        seat.conn.send({ t: 'kicked' });
        const c = seat.conn;
        setTimeout(() => c.close(), 300);
      }
      lobby.splice(+el.dataset.remove, 1);
      hostTick();
    }));
    app.querySelectorAll('[data-relay]').forEach((el) => el.addEventListener('click', () => {
      const seat = lobby[+el.dataset.relay];
      seat.relay = !seat.relay;
      hostTick();
    }));
    document.getElementById('add-bot').addEventListener('click', () => {
      lobby.push({ name: freeBotName(lobby), isBot: true });
      hostTick();
    });
    wireHazardPicker(hostTick);
    document.getElementById('teaching').addEventListener('change', (e) => { teaching = e.target.checked; broadcast(); });
    document.getElementById('start').addEventListener('click', startOnlineGame);
  }

  // ---------- Choosing: delve deeper or flee ----------

  // The odds, for teaching mode.
  function oddsHtml(player) {
    if (!game.teaching) return '';
    const o = DH.outlook(game);
    const pct = Math.round(o.danger * 100);
    const lurking = o.deadly.map((k) => `${DH.HAZARDS[k].icon} ${esc(DH.HAZARDS[k].name)}`).join(', ');
    const peeked = game.peeks[player];
    let danger = o.deadly.length
      ? `💡 <b>${pct}%</b> chance the next room ends the delve: ${plural(o.deadlyCards, 'card')} (${lurking}) among ${plural(o.rooms, 'unexplored room')}.`
      : '💡 No disaster has shown up yet, so the next room is <b>safe</b>.';
    if (peeked) {
      const ends = peeked.type === 'hazard' && o.deadly.includes(peeked.kind);
      danger = ends ? '💡 The Crystal Ball shows the next room <b>ends the delve</b>!' : '💡 The Crystal Ball shows the next room is <b>safe</b>.';
    }
    const advice = Bots.advice(game, player) === 'flee' ? '🏃 flee' : '🔦 delve deeper';
    const cloak = DH.hasItem(game, player, 'cloak') ? ' Your 🧥 Cloak of Escape protects your gold.' : '';
    return `<p class="hint">${danger}${cloak} Rooms average about <b>${o.expectedGold.toFixed(1)}</b> gold.
      A computer adventurer would <b>${advice}</b>.</p>`;
  }

  function choiceSummary(player) {
    const items = itemsOnPath();
    const left = pathGold();
    const others = game.inside.filter(Boolean).length - 1;
    return `
      <p>You're carrying <b>💰 ${game.carried[player]}</b> gold.
        ${left ? `<b>🪙 ${left}</b> gold lies on the path` : 'No gold lies on the path'}${items.length ? `, plus ${items.map(itemName).join(', ')}` : ''}.
        ${others ? `${plural(others, 'other adventurer')} still inside.` : "You're the last one inside."}</p>
      ${itemChips(player, true)}
      ${game.peeks[player] ? `<div class="peek">🔮 The Crystal Ball shows the next room:<div class="hand static">${roomHtml(game.peeks[player])}</div></div>` : ''}`;
  }

  function renderChoice(player) {
    renderTable();
    showPanel(`
      <h2>Room ${game.path.length}: ${nameOf(player)}, delve deeper or flee?</h2>
      ${choiceSummary(player)}
      <div class="row">
        <button class="primary big" data-choice="stay">${CHOICES.stay.label}</button>
        <button class="secondary big flee" data-choice="flee">${CHOICES.flee.label}</button>
      </div>
      ${DH.canPeek(game, player) ? `<button class="secondary" id="peek">${CHOICES.peek.label}: see the next room first</button>` : ''}
      ${oddsHtml(player)}
      <p class="small">Fleeing locks your gold safely in your chest, but you're out until the next delve.</p>`);
    app.querySelectorAll('[data-choice]').forEach((el) => el.addEventListener('click', () => {
      act({ type: 'choose', player, choice: el.dataset.choice });
    }));
    const peekBtn = document.getElementById('peek');
    if (peekBtn) peekBtn.addEventListener('click', () => act({ type: 'peek', player }));
  }

  // The person running the game enters a remote player's secret code.
  function renderRelayChoice(player) {
    renderTable();
    const codes = choiceCodes(player);
    const options = optionsFor(player).map((choice) => ({ choice, code: codes[choice] })).sort((a, b) => a.code - b.code);
    showPanel(`
      <h2>📺 Room ${game.path.length}: ${nameOf(player)}'s secret choice</h2>
      <p>Ask ${nameOf(player)} for their <b>code number</b>. You'll find out what they chose when everyone's choices are revealed.</p>
      <div class="bid-buttons">
        ${options.map((o) => `<button class="bid" data-code="${o.choice}">${o.code}</button>`).join('')}
      </div>
      <p class="small">You can also type the code on your keyboard.</p>`);
    const pick = (choice) => (choice === 'peek' ? act({ type: 'peek', player }) : act({ type: 'choose', player, choice }));
    app.querySelectorAll('[data-code]').forEach((el) => el.addEventListener('click', () => pick(el.dataset.code)));
    letterKeys = Object.fromEntries(options.map((o) => [String(o.code), () => pick(o.choice)]));
  }

  // What a remote player sees while choosing: the situation and the secret codes.
  function renderDisplayChoice() {
    renderTable();
    const codes = ui.codes;
    showPanel(`
      <h2>Room ${game.path.length}: delve deeper or flee?</h2>
      ${choiceSummary(me)}
      <p class="say">Say the <b>code number</b> for your choice, not the choice itself, so it stays secret!</p>
      <div class="code-list">
        ${codes ? optionsFor(me).map((c) => `<div class="code"><span>${CHOICES[c].label}</span><b>${codes[c]}</b></div>`).join('') : '<p>Getting codes…</p>'}
      </div>
      ${oddsHtml(me)}`);
  }

  // ---------- The table ----------

  function renderTable() {
    letterKeys = null;
    const display = isDisplay();
    const online = mode === 'host' || mode === 'client';
    const seatInfo = online ? (isHost() ? publicLobby() : lobby) : null;
    const t = game.phase === 'turnEnd' ? game.lastTurn : null;
    const result = game.delveResult;

    let status;
    if (game.phase === 'deciding') {
      const waiting = waitingFor();
      const mine = me !== null && mode !== 'local' && waiting.includes(me);
      if (mine && display) status = '<div class="your-turn">🎯 Your choice! Say the <b>code number</b>.</div>';
      else if (mine) status = 'Delve deeper or flee?';
      else if (waiting.length) status = `Waiting for ${listNames(waiting)} to choose…`;
      else status = 'Revealing choices…';
    } else if (t) {
      status = t.fleers.length ? `${listNames(t.fleers)} ${t.fleers.length === 1 ? 'flees' : 'flee'} to camp!` : 'Everyone delves deeper!';
    } else if (result) {
      status = result.reason === 'disaster' ? `${DH.HAZARDS[result.hazard.kind].icon} The delve is over!` : 'Everyone is back at camp.';
    }

    const chip = (p, i) => {
      const away = seatInfo && seatInfo[i] && !seatInfo[i].connected;
      // The host can hand any guest's seat to a computer at any time (a drop-out
      // doesn't always show), and give it back.
      const guest = isHost() && lobby[i] && !lobby[i].isHost && !lobby[i].isBot && !isRelay(i) && game.phase !== 'gameOver';
      let replaceBtn = '';
      if (guest && lobby[i].replaced) {
        replaceBtn = `<button class="tiny" data-unreplace="${i}" title="${nameOf(i)} plays again">↩ Back to ${nameOf(i)}</button>`;
      } else if (guest) {
        replaceBtn = `<button class="tiny" data-replace="${i}">🤖 Let a computer play</button>`;
      }
      let where;
      let cls = '';
      if (t && t.fleers.includes(i)) { where = `🏃 Fled with ${t.banked[i]}`; cls = 'fled'; }
      else if (t && t.choices[i] === 'stay') where = '🔦 Delves deeper';
      else if (result && result.caught.includes(i)) { where = `💀 Lost ${result.lost[i]}`; cls = 'caught'; }
      else if (game.inside[i] && game.phase === 'deciding') {
        where = game.choices[i] === null ? '🤔 Choosing…' : '✔ Chosen';
        cls = game.choices[i] === null ? 'active' : '';
      } else if (game.inside[i]) where = '🔦 In the lair';
      else where = '⛺ At camp';
      return `
        <div class="pchip ${cls} ${game.inside[i] ? 'inside' : 'out'} ${away ? 'away' : ''}">
          <div class="pname">${p.isBot ? '🤖 ' : ''}${isRelay(i) ? '📺 ' : ''}${nameOf(i)}${mode !== 'local' && i === me ? ' (you)' : ''}${away ? ' 📴' : ''}</div>
          <div class="pstats">
            <span title="Gold carried this delve (lost if a disaster ends it)">💰 ${game.carried[i]}</span>
            <span title="Gold safe in the chest">🪙 ${p.chest}</span>
          </div>
          <div class="pwhere">${where}</div>
          ${itemChips(i)}
          ${replaceBtn}
        </div>`;
    };

    // Each disaster: how many are still in the lair, and whether one has shown up this delve.
    const lurking = Object.fromEntries(DH.lurking(game).map((h) => [h.kind, h.left]));
    const hazardStrip = game.hazardKinds.map((kind) => {
      const h = DH.HAZARDS[kind];
      const total = game.hazardCopies - (game.removed[kind] || 0);
      const seen = kind in lurking;
      const tip = seen ? `A ${h.name} has appeared: another one ends the delve.` : `${h.name}: ${total} in the lair.`;
      return `<span class="hz ${seen ? 'seen' : ''}" title="${esc(tip)}">${h.icon} ${seen ? `⚠️ ${lurking[kind]} left` : `×${total}`}</span>`;
    }).join('');

    const screenButtons = mode === 'local'
      ? relaySeats().map((i) => `<button class="link" data-open-screen="${i}">📺 ${nameOf(i)}'s screen</button>`).join('')
      : '';

    // The newest room's story, while choosing.
    const newest = game.path[game.path.length - 1];
    const story = game.phase === 'deciding' && newest
      ? `<div class="result-box">${roomStory(newest).map((s) => `<div>${s}</div>`).join('')}</div>`
      : '';

    app.innerHTML = `
      <div class="table">
        <header class="topbar">
          <div><b>🐲 Dragon's Hoard</b> · Delve ${game.delve} of ${game.maxDelves} · ${plural(game.deckCount, 'room')} unexplored${roomCode && online ? ` · Room ${esc(roomCode)}` : ''}</div>
          <div class="top-actions">
            ${screenButtons}
            <button class="link" data-rules>Rules</button>
            ${mode === 'local' || isHost() ? `<button class="link" id="teach-toggle">${game.teaching ? 'Teaching: on' : 'Teaching: off'}</button>` : ''}
            ${mode !== 'screen' ? `<button class="link" id="quit">${online ? 'Leave' : 'Quit'}</button>` : ''}
          </div>
        </header>
        <div class="players">${game.players.map(chip).join('')}</div>
        <div class="status">${status}</div>
        <div class="hazards" title="Disasters">${hazardStrip}</div>
        <div class="path">
          ${game.path.length
            ? game.path.map((r, k) => `<div class="room ${k === game.path.length - 1 ? 'newest' : ''}">${roomHtml(r)}<div class="by">Room ${k + 1}</div></div>`).join('<div class="step">›</div>')
            : '<div class="empty-trick">The lair is dark…</div>'}
        </div>
        ${ui.message ? `<div class="message">${esc(ui.message)}</div>` : ''}
        ${story}
        <div id="turn-result"></div>
      </div>`;

    app.querySelector('[data-rules]').addEventListener('click', showRules);
    app.querySelectorAll('[data-open-screen]').forEach((el) => el.addEventListener('click', () => openScreen(+el.dataset.openScreen)));
    const toggle = document.getElementById('teach-toggle');
    if (toggle) toggle.addEventListener('click', () => {
      game.teaching = !game.teaching;
      teaching = game.teaching;
      rerender();
    });
    const quit = document.getElementById('quit');
    if (quit) quit.addEventListener('click', () => {
      const question = isHost() ? 'Leave? This ends the game for everyone.' : online ? 'Leave this game?' : 'Quit this game?';
      if (confirm(question)) renderTitle();
    });
    app.querySelectorAll('[data-replace]').forEach((el) => el.addEventListener('click', () => {
      const i = +el.dataset.replace;
      if (lobby[i].conn && lobby[i].conn.open && !confirm(`Let a computer play for ${game.players[i].name}? They can rejoin to take their seat back.`)) return;
      lobby[i].replaced = true;
      game.players[i].isBot = true;
      hostTick();
    }));
    app.querySelectorAll('[data-unreplace]').forEach((el) => el.addEventListener('click', () => {
      const i = +el.dataset.unreplace;
      lobby[i].replaced = false;
      game.players[i].isBot = false;
      hostTick();
    }));
    // Keep the newest room in view on narrow screens.
    const path = app.querySelector('.path');
    if (path) path.scrollLeft = path.scrollWidth;
  }

  // ---------- After everyone chooses, after a delve, and the end ----------

  function renderTurnEnd() {
    if (mode === 'local' && multiHuman()) ui.viewer = null;
    renderTable();
    const t = game.lastTurn;
    const lines = game.players.map((p, i) => i).filter((i) => t.choices[i] === 'stay' || t.choices[i] === 'flee').map((i) => {
      if (t.choices[i] === 'stay') return `<div class="choice-line stay">🔦 <b>${nameOf(i)}</b> delves deeper</div>`;
      const extra = t.gains[i] ? ` (${t.gains[i]} picked up from the path)` : '';
      return `<div class="choice-line flee">🏃 <b>${nameOf(i)}</b> flees and locks <b>${t.banked[i]}</b> gold in their chest${extra}</div>`;
    });
    const claimed = t.claimed.length
      ? `<div class="bonus">✨ Fleeing alone, ${nameOf(t.fleers[0])} takes ${t.claimed.map(itemName).join(' and ')}!</div>`
      : '';
    const anyLeft = game.inside.some(Boolean);
    const watching = mode === 'local' && t.fleers.length && game.players.some((p, i) => game.inside[i] && !p.isBot);
    document.getElementById('turn-result').innerHTML = `
      <div class="result-box">
        <div class="result-title">The choices are revealed!</div>
        ${lines.join('')}
        ${claimed}
        ${t.notes.map((n) => `<div class="bonus">${esc(n)}</div>`).join('')}
        ${watching
          ? `<button class="primary" id="next-room">${anyLeft ? 'Turn over the next room' : 'Continue'}</button>`
          : `<div class="small">${anyLeft ? 'The next room in a moment…' : 'Everyone is out. The delve ends in a moment…'}</div>`}
      </div>`;
    const next = document.getElementById('next-room');
    if (next) next.addEventListener('click', () => act({ type: 'continue' }));
  }

  function delveStory() {
    const r = game.delveResult;
    const lines = [];
    if (r.reason === 'disaster') {
      const h = DH.HAZARDS[r.hazard.kind];
      lines.push(`${h.icon} <b>A second ${esc(h.name)}!</b> ` + (r.caught.length
        ? `${listNames(r.caught)} ${r.caught.length === 1 ? 'runs' : 'run'} for it and ${r.caught.length === 1 ? 'drops' : 'drop'} everything they were carrying.`
        : ''));
      r.saved.forEach((s) => lines.push(`🧥 ${nameOf(s.player)}'s Cloak of Escape whisks them out with ${s.gold} gold.`));
      lines.push(`That ${esc(h.name)} stays in the lair's depths: one fewer for the rest of the game.`);
    } else if (r.reason === 'allFled') {
      lines.push('⛺ Everyone made it back to camp.');
    } else {
      lines.push('🗺️ No rooms left! Everyone still inside walks out with their gold.');
    }
    if (r.lostItems.length) lines.push(`Left behind in the lair for good: ${r.lostItems.map(itemName).join(', ')}.`);
    return lines.map((l) => `<p class="story">${l}</p>`).join('');
  }

  function scoreTable(rows) {
    return `
      <table class="scores">
        <thead><tr><th>Adventurer</th><th>Banked</th><th>Lost</th><th>Items</th><th>Total</th></tr></thead>
        <tbody>
          ${rows.map((r, i) => `
            <tr class="${r.lost ? 'missed' : 'made'}">
              <td>${nameOf(i)}</td>
              <td class="pts">${r.banked ? '+' + r.banked : '–'}</td>
              <td class="lost">${r.lost ? '−' + r.lost : '–'}</td>
              <td>${game.players[i].items.map((it) => DH.ITEMS[it.item].icon).join('') || '–'}</td>
              <td><b>${r.total}</b></td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  }

  function renderDelveEnd() {
    if (mode === 'local' && multiHuman()) ui.viewer = null;
    renderTable();
    const last = game.history[game.history.length - 1];
    const waiting = mode === 'client' || mode === 'screen';
    showOverlay(`
      <h2>📜 Delve ${game.delve} complete</h2>
      ${delveStory()}
      ${scoreTable(last.rows)}
      ${game.teaching ? '<p class="small">💡 Total = gold in your chest plus the gold value of your magic items. A new item joins the lair each delve.</p>' : ''}
      ${waiting
        ? '<p>Waiting for the next delve to begin…</p>'
        : `<button class="primary big" id="next-delve">Begin Delve ${game.delve + 1}</button>`}`);
    const next = document.getElementById('next-delve');
    if (next) next.addEventListener('click', () => act({ type: 'nextDelve' }));
  }

  function renderGameOver() {
    renderTable();
    const last = game.history[game.history.length - 1];
    // Most gold wins; a tie goes to whoever has more magic items.
    const ranked = game.players.slice().sort((a, b) => DH.score(b) - DH.score(a) || b.items.length - a.items.length);
    const best = ranked[0];
    const winners = ranked.filter((p) => DH.score(p) === DH.score(best) && p.items.length === best.items.length);
    let buttons = '';
    if (mode === 'local') {
      buttons = '<button class="primary big" id="again">Play again</button><button class="secondary big" id="new">New setup</button>';
    } else if (isHost()) {
      buttons = '<button class="primary big" id="again">Play again</button><button class="secondary big" id="lobby">Back to the room</button>';
    } else if (mode === 'client') {
      buttons = '<p>Waiting for the host…</p><button class="secondary big" id="new">Leave</button>';
    }
    showOverlay(`
      <h2>📜 Delve ${game.delve} complete</h2>
      ${delveStory()}
      ${scoreTable(last.rows)}
      <h2 class="crown">👑 ${winners.map((p) => esc(p.name)).join(' & ')} ${winners.length > 1 ? 'share' : 'claims'} the dragon's hoard!</h2>
      <ol class="final">${ranked.map((p) => `<li><span>${esc(p.name)} ${p.items.map((it) => DH.ITEMS[it.item].icon).join('')}</span><b>${DH.score(p)}</b></li>`).join('')}</ol>
      <div class="row">${buttons}</div>`);
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('again', mode === 'local' ? startLocalGame : startOnlineGame);
    on('new', () => (mode === 'local' ? renderSetup() : renderTitle()));
    on('lobby', () => { game = null; hostTick(); });
  }

  // ---------- Rules (its own layer, so the game keeps running underneath) ----------

  function showRules() {
    // During a game, list only the disasters in this lair.
    const kinds = game && game.hazardKinds ? game.hazardKinds : Object.keys(DH.HAZARDS);
    const hz = kinds.map((k) => `${DH.HAZARDS[k].icon} ${DH.HAZARDS[k].name}`).join(', ');
    rulesLayer.innerHTML = `
      <div class="panel">
        <h2>How to play Dragon's Hoard</h2>
        <div class="rules">
          <p><b>The goal:</b> after 5 delves into the dragon's lair, have the most gold.</p>
          <p><b>Each turn</b> a new room is turned over:</p>
          <ul>
            <li>💰 <b>Treasure</b>: the gold is split evenly between everyone still inside. Whatever doesn't divide evenly stays on the room.</li>
            <li>⚠️ <b>Disasters</b> (${hz}, ${game ? game.hazardCopies : 3} of each): the first of a kind is harmless.
              A <b>second of the same kind ends the delve</b>, and everyone still inside loses the gold they're carrying.
              That disaster card is then removed from the game.
              ${game ? '' : 'Before starting, choose 3, 4 or 5 kinds of disaster, and 2 or 3 of each. With 2 of each, delves last about a third longer.'}</li>
            <li>✨ <b>Magic items</b>: one joins the lair each delve.</li>
          </ul>
          <p><b>Then everyone still inside secretly chooses</b> to 🔦 delve deeper or 🏃 flee. Choices are revealed together.
            Those who flee split the gold left on the path (leftovers stay), then lock everything they carry in their chest. It's safe there for the rest of the game.
            Once you flee, you're out until the next delve.</p>
          <p><b>Flee alone</b> to also take every magic item on the path. Items left behind when the delve ends are lost for good.
            Items are worth 5 gold (10 gold for the ones that join in delves 4 and 5).</p>
          <p><b>Item powers</b> (each works once, and the item keeps its gold value):</p>
          <ul>
            ${Object.values(DH.ITEMS).map((it) => `<li>${it.icon} <b>${it.name}</b>: ${it.power}</li>`).join('')}
          </ul>
          <p><b>📺 Remote players</b> see a secret code number for each choice, which changes every room, and say the code out loud.</p>
        </div>
        <button class="primary" id="close-rules">Close</button>
      </div>`;
    rulesLayer.classList.remove('hidden');
    document.getElementById('close-rules').addEventListener('click', () => {
      rulesLayer.classList.add('hidden');
      rulesLayer.innerHTML = '';
    });
  }

  // Start: a remote screen tab, an invite link, or the title screen.
  const params = new URLSearchParams(location.search);
  if (params.has('screen')) startScreen(+params.get('screen'));
  else if (params.get('join')) renderJoin();
  else renderTitle();
})();
