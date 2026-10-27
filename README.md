# 🐲 Dragon's Hoard

A D&D-themed push-your-luck game inspired by Incan Gold. Sneak into a sleeping
dragon's lair, grab all the gold you dare, and get out before your luck runs out.

## How to play it

Double-click `index.html` to open it in your web browser. Nothing to install.

- **2–8 players**: any mix of people and computer adventurers.
- **5 delves.** Each turn a room is turned over: 💰 treasure is split between
  everyone still inside, and ⚠️ the second disaster of the same kind ends the
  delve. Everyone still inside then loses the gold they're carrying.
- **Delve deeper or flee?** Everyone chooses in secret, then the choices are
  revealed together. Fleeing locks your gold safely in your chest.
- **Magic items**: one joins the lair each delve. Only someone who flees *alone*
  can take one. Each is worth gold and has a one-time power (escape a disaster,
  peek at the next room, banish a disaster, and more).
- **Same device**: when several people share one computer, a "Pass the device"
  screen keeps each person's choice secret.
- **Teaching mode**: shows the chance that the next room ends the delve and
  what a computer adventurer would do.
- **Online**: one person chooses *Host an online game* and shares the 4-letter
  room code (or invite link). Everyone else chooses *Join an online game*.

## 📺 Remote players (playing over a video call)

For someone who can only watch, for example over Google Meet. Each room their
screen shows a **secret code number** for *Delve deeper* and for *Flee* (and for
the Crystal Ball, if they have it). They say the code out loud and you click it,
so you only learn their choice when everyone's choices are revealed. The codes
change every room.

- **One computer:** in *Play on this device*, click a player's type until it says
  **📺 Remote**. When the game starts, open their screen in a new tab, then in Google
  Meet choose *Present → A tab* and share only that tab. Use the website (not the
  double-clicked file) in Chrome.
- **Two devices:** host an online game, have the second device join under the remote
  player's name, and in the room switch them to **📺 Screen only**. Share that device's
  screen in Meet; you enter their choices on your device.

You can also type the codes on your keyboard.

## How online play works

The host's browser runs the game and sends each player only what they're allowed
to see: nobody sees the unexplored rooms, other players' choices before the
reveal, or what someone's Crystal Ball showed. Devices connect directly to each
other using [PeerJS](https://peerjs.com/) (WebRTC); PeerJS's free public server
only helps them find each other. The host must keep the page open while playing.

- If a player's connection drops, they can rejoin with the same name and room code.
  Meanwhile the host can tap *Let a computer play* on their seat.
- Online play needs the game served from a web address (for example Netlify),
  not opened as a file, so other devices can reach it.
- A few strict networks (some school or office Wi-Fi) block direct connections.

## Files

| File | What it does |
|---|---|
| `rules.js` | The game rules: rooms, splitting gold, disasters, items, scoring. No screen code. |
| `bots.js` | How computer adventurers decide when to flee. |
| `game.js` | The screens and buttons, for both same-device and online games. |
| `online.js` | Connects devices for online play. |
| `style.css` | Colors, room card designs and layout. |
| `tests/tests.html` | Open in a browser to run the rules checks. |

## Adding card art later

Put images in an `art/` folder and list them in `CARD_ART` at the top of `game.js`,
for example `mimic: 'art/mimic.png'`. Rooms without an image keep their emoji design.
