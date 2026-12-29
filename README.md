# PadLink

Use your phone as a real game controller for your Windows 11 PC.

The PC runs a small Python server. Your phone opens the PadLink page in its
browser (no app to install), shows an on-screen **Xbox Series** or
**DualSense (PlayStation 5)** controller, and every touch is sent over your
Wi-Fi (or Bluetooth tethering) to the PC, where it becomes a real
**virtual Xbox 360 controller** that games detect through XInput.

```
 phone browser  ──Wi-Fi / Bluetooth PAN──▶  PC: PadLink server  ──▶  virtual Xbox 360 pad  ──▶  game
 (Xbox / PS replica)       WebSocket           (Python, port 8765)       (ViGEmBus / XInput)
```

---

## 1. One-time setup

Double-click **`setup.bat`** and accept the administrator prompt. It

1. creates the Python environment in `.venv` (if missing),
2. installs the Python packages from `requirements.txt`,
3. installs the **ViGEmBus** virtual-gamepad driver with `winget` (skipped if
   it is already installed),
4. adds a Windows Firewall rule so your phone can reach TCP port 8765 on
   private *and* public networks.

> `setup.bat` is the only step that needs administrator rights.
> If you prefer to do it by hand: install ViGEmBus from
> <https://github.com/nefarius/ViGEmBus/releases>, install Python 3.12, and allow
> TCP 8765 through Windows Firewall.

## 2. Start playing

Double-click **`start.bat`**. A console window opens and prints something like:

```
  PadLink 1.0.0  -  use your phone as a PC game controller
  Input backend : Virtual Xbox 360 controller (ViGEmBus)
  Port          : 8765 (TCP)

  On your phone (same Wi-Fi as this PC) open:

      http://192.168.1.12:8765      [Wi-Fi]

  Scan with your phone camera:
      <QR code>
```

Keep the window open while playing.

1. Connect your phone to the **same Wi-Fi network** as the PC.
2. Open the printed address in the phone's browser (Chrome, Edge, Safari, …),
   or just scan the QR code with the camera.
3. Turn the phone **landscape**. The controller fills the whole screen and the
   slim pill at the top turns green ("Connected").
4. Start your game. The PC now has an extra controller called
   **"Xbox 360 Controller for Windows"**.

Switch between the **Xbox** and **PlayStation** replicas with the buttons in
the top bar. The **?** button shows help, connection info and a haptics
(vibration) toggle, and the last button enters fullscreen.

**No phone handy?** Open the same page on the PC itself - `http://127.0.0.1:8765`
in any browser - and play with the mouse. The PC browser gets a wider layout
with no rotate screen: click buttons, press and drag sticks, press and slide
triggers. Close that tab while playing on the phone, otherwise whichever screen
you touched last keeps taking control from the other.

---

## 3. Shadow Clash — built-in fighting game

PadLink includes its own 3D fighting game, **Shadow Clash** — no console, no
extra software, nothing to download. It uses the same phone controller page.

**Start it:** run `start.bat`, then open **`http://127.0.0.1:8765/game`** on the
PC (Chrome or Edge). The first load takes a few seconds while the moonlit shrine
arena is built.

### Modes

| Mode | What it is | Key |
|---|---|---|
| **Single Player** | 30-second guided controls warm-up, then one continuous **final duel** against the combat android **RONIN-9**. Three difficulty levels: NOVICE, WARRIOR, MASTER. | `1` |
| **Multiplayer** | Local 1v1 on the same PC and screen: Player 2 fights as **ONI**. Two phones, or one phone + keyboard, or two keyboards. Best of 3 rounds. | `2` |
| **Training** | 30-second guided drill (MOVE, JUMP, PUNCH, KICK, HEAVY, GUARD, SHADOW BLAST, DASH), then **endless free training** with RONIN-9 as a recovering sparring partner. | `3` |
| **How to Play** | Move list, keyboard layouts, game modes and phone setup shown inside the game. | `4` |

**Health and rounds:** both fighters have **300 HP**, and a round lasts **2:00**
(shown as `m:ss` on the HUD).

**Single Player rules**
- The 30-second warm-up comes first: follow the prompt on the card (it shows which
  button to press), finish all 8 actions to jump straight into the duel, or let the
  timer run out and the duel begins anyway.
- The duel ends **only when RONIN-9 is eliminated** — there is no round limit and
  losing a round is impossible.
- If the clock reaches 0:00 while RONIN-9 is still standing, **overtime** begins:
  one extra minute is added (`OVERTIME 1`, `OVERTIME 2`, …) and RONIN-9 keeps every
  point of damage it has already taken.
- If **KAZE** falls, **Second Wind** brings him back at full health while RONIN-9
  keeps its damage. This can happen any number of times.
- The results screen always shows **VICTORY** once RONIN-9 is down, with fight
  time, best combo and damage dealt.

**Training rules**
- The 30-second guided drill teaches 8 actions. Clear them all (or let the timer
  run out) and the dojo switches to **FREE TRAINING**: the clock shows `∞`, there
  is no time-up and no results screen.
- RONIN-9 becomes a passive sparring partner. It is never knocked out (its health
  stops at 8 %), and both fighters recover after 1.35 seconds without being hit.
- Leave whenever you like with `Esc` (or the pause button) → **QUIT TO MENU**.
  **RESTART DRILL** from the pause menu restarts free training.

**Multiplayer rules**
- Best of 3 rounds, 2:00 per round, 300 HP each. Win two rounds to take the match.
- If the clock hits 0:00, the healthier fighter wins the round (a perfect tie
  replays the round).

### Controls with the phone

Phone 1 opens the normal PadLink page (`http://<pc-ip>:8765`). Phone 2 (for
multiplayer) opens the same address with **`/pad2`** at the end
(`http://<pc-ip>:8765/pad2`).

Every mode shows a **controller QR code and its IP address** right in the game
menu — no typing needed. Scan the QR with the phone camera (or type the IP
address shown next to it into the phone browser), and the card's dot turns green
with the phone's name once it connects:

- **Single Player** and **Training**: a "PHONE CONTROLLER" card with the QR code
  and IP address for Player 1 sits just above the start button. The same card is
  also in the **pause menu** (`Esc`), so you can connect a phone mid-fight.
- **Multiplayer (1v1)**: two join cards, each with its own QR code and IP address
  — Player 1 (normal page) and Player 2 (`/pad2`).

The QR codes are drawn by PadLink itself (`/api/game/qr.svg`) using the same
`qrcode` package as the console QR code, so they work fully offline. If a phone
cannot reach the PC, make sure it is on the same Wi-Fi / hotspot as the PC and
try the other IP address printed by `start.bat`.

| Phone control | Action |
|---|---|
| Left stick ← → / ↑ / ↓ | Walk, jump, crouch |
| A | Punch — tap 3× for the Three-Fang combo |
| B | Kick (↓ + B = sweeping knockdown) |
| X | Shadow Breaker — heavy launcher that breaks guard |
| Y | Shadow Blast — projectile when you have 35+ energy (otherwise a short palm strike) |
| LT / LB (hold) | Guard |
| RT / RB | Shadow Dash — quick evasive step (forward/back with a direction held) |

The phone vibrates when you land a hit, block a blow, or get knocked out (on
phones whose browser supports vibration). Player 1's phone keeps controlling the
normal PadLink receiver for other games whenever the game tab is closed.

### Keyboard controls (no phone needed)

| Action | Player 1 | Player 2 |
|---|---|---|
| Move / jump / crouch | `A` `D` / `W` / `S` | `←` `→` / `↑` / `↓` |
| Punch / kick / heavy | `J` / `K` / `L` | `,` / `.` / `/` |
| Shadow Blast / dash / guard | `I` / `Space` / `Left Shift` | `;` / `'` / `Right Shift` |

Menu: `1`-`4` pick a mode, `Enter` starts, `G` cycles graphics quality, `Esc` pauses / goes back, `M` mutes.
On the results screen `Enter` is a rematch and `Esc` returns to the menu. As soon
as a phone sends input for a player, that player's keyboard is ignored until the
phone disconnects; the other player's keyboard keeps working.

### PC controllers (USB pads and 2.4 GHz dongle receivers)

Shadow Clash also plays with real PC controllers plugged into the PC — wired
Xbox-style XInput pads and 2.4 GHz wireless pads whose USB receiver shows up in
Windows as **Twin USB Joystick** (VID `0810:0001`, one receiver carrying two
controllers). Phones and keyboards keep working exactly as before.

1. Plug the receiver(s) in, turn the controllers on, and open
   `http://127.0.0.1:8765/game` in Chrome or Edge.
2. Press any button or move a stick on each controller once while the game page
   is open. The first pad you use becomes **Player 1**, the second **Player 2**;
   the menu footer then shows a green dot and `PC controller ready (...)`, and
   the in-game status line lists both pads.
3. Play — the layout is the same as the phone controller:

| PC pad control | Action |
|---|---|
| Left stick / D-pad | Walk, jump (↑), crouch (↓) |
| A / B / X / Y | Punch / kick / Shadow Breaker / Shadow Blast |
| LT or LB (hold) | Guard |
| RT or RB | Shadow Dash |
| Start | Pause / resume; starts the selected mode from the menu, rematch on results |
| Back / Select | Pause / resume; returns to the menu from results |

Pads reported with Chrome's standard gamepad mapping (most XInput / Xbox-style
pads) work directly, and the 2.4 GHz **Twin USB Joystick** receiver has its own
button/axis profile (A/B/X/Y, LT/RT/LB/RB, Back, Start, L3/R3, both sticks and the
D-pad hat). Unknown non-standard pads fall back to the standard numbering.
PadLink's own virtual Xbox 360 controller is recognised as a copy of the phone
input and never takes a player slot, so a connected phone can never echo into
the other fighter. A connected phone still takes priority over a PC pad for its
own player; disconnect the phone to hand that player back to the pad or
keyboard.

### Two-phone multiplayer setup

1. Open `http://<pc-ip>:8765/game` on the PC and choose **MULTIPLAYER** (`2`).
2. On phone 1 scan the **PLAYER 1** QR code (or open `http://<pc-ip>:8765`) — it
   shows up as **PLAYER 1** in the join card.
3. On phone 2 scan the **PLAYER 2** QR code (or open `http://<pc-ip>:8765/pad2`) —
   it shows up as **PLAYER 2**.
   A green dot next to each player means that phone has connected.
4. Press **START 1V1 MATCH** (`Enter`). `Esc` pauses the match.

For Single Player and Training you only need phone 1: scan the QR code on the
"PHONE CONTROLLER" card and press **START DUEL** / **START TRAINING**.

Both phones must be on the same Wi-Fi / hotspot / Bluetooth network as the PC
and use the IP address printed by `start.bat` (never type `127.0.0.1` on a phone).

### Graphics, physics and feel

Shadow Clash is rendered in real time with a modern cinematic pipeline. It runs
fully in the browser and every asset is generated procedurally at load (no
texture, HDRI or model downloads).

- **1. PBR materials:** physically based stone, lacquered wood, roof slate,
  armour, steel, rope, cloth and water — albedo, normal, roughness and metalness
  maps, clearcoat on lacquered roofs, armour and android plating, cloth sheen on
  uniforms, banners and scarves.
- **2. Ridged fractal terrain:** a hand-built noise landform — flat shrine
  plateau, steep ridged mountain ranges on both flanks, a deep bay and far shore
  with flat-topped rocky islets that carry the pagodas and the torii.
- **3. Procedural foliage:** instanced crossed-card maple canopies around the
  trees and dry grass tufts on the plateau, with palette variation and wind sway
  in the vertex shader.
- **4. Particle simulation:** GPU point-sprite simulations — brazier sparks,
  fireflies, falling and landing leaves (they settle on the ground and rest),
  plus embers and petals.
- **5. Procedural city:** a procedural night skyline around the far shore —
  extruded towers with a generated window-light atlas, neon signboards with
  glyphs and blinking rooftop beacons.
- **6. Screen-space reflections:** depth-ray-marched reflections on the wet
  arena slate, with Fresnel weighting, softening with distance and sky fallback.
- **7. Ocean wave spectrum:** an 8-wave Gerstner spectrum with deep-water
  dispersion, analytic normals, Fresnel sky reflection, moon-glitter path,
  lightning response and a planar reflection pass.
- **8. Ray-marched vapor:** volumetric steam marched through a bounded volume
  (vent plumes, rune-ring steam, side mist), lit warm from the braziers and cool
  from the moon, with depth occlusion and wispy noise.
- **9. Volumetric clouds:** the sky marches a cloud slab toward the moon and
  back-lights it, with domain-warped fbm billows, shadowed bellies, silver-lit
  crowns, aurora ribbons and lightning flashes.
- **10. God rays:** a screen-space radial light march from each pixel toward the
  moon, depth-masked so the moon, halo, clouds and skyline scatter into shafts
  while fighters, trees and walls cut them off.
- **11. Anamorphic lens:** horizontal lens-flare streaks on the brightest
  highlights, applied after tone mapping.
- **12. Soft shadows:** VSM moon shadows with wide blur radius and blur samples,
  so the shadows cast by the fighters, braziers and trees have soft penumbrae.
- **13. HDRI lighting:** a procedural half-float equirectangular night sky with
  an HDR moon, storm bands, brazier pools and city glow, prefiltered through
  PMREM as image-based lighting for every PBR material.
- **14. Planar reflection:** the ocean mirrors sky, moon, arena lights and the
  city from a camera flipped about the water plane (full quality only).
- **15. Volumetric fog:** analytic exponential height fog with drifting density,
  warm low-level breeze glow around the arena and lightning brightening.
- **16. Colour grading:** a generated 3D LUT (16³, stored as a 256×16 strip)
  with filmic teal-shadow / warm-highlight balance, subtle chromatic aberration,
  exposure flash, vignette and film grain.
- **Arena:** a dark wet-slate courtyard with an ember-gold rune ring (slowly
  rotating and breathing), tall braziers with fine ember flames, dim stone
  lanterns, crimson petals and drifting embers, soft bloom on the brightest
  lights. The framing sits closer to the duel so the fighters fill more of the
  screen.
- **Fighters:** three detailed procedural models with seamless PBR texture sets
  (albedo + tangent-space normal + packed roughness/metalness) shared across
  them: woven twill cloth, hammered lacquered armour with brushed scratches and
  pits, pebbled leather/rubber, and android plating with inset panel seams,
  bolts and vents. Every material is tinted by the fighter palette, so KAZE
  (crimson shinobi: hood, katana and wakizashi, abdominal lames, tabards,
  respirator, scarves), ONI (azure oni-samurai: horned kabuto, fanged menpo,
  sode, kanabo, war-cords) and RONIN-9 (android: reactor core, thrusters,
  piston limbs, spiked pauldrons, plasma eyes, jaw grille) keep their colours
  while showing real surface grain. Geometry is merged per material inside each
  animated pivot, keeping fine detail cheap enough for weak GPUs.
- **Lighting:** soft studio-style night setup — a broad neutral-warm key, cool
  sky fill and wide-penumbra VSM moon shadows model the forms, while gentle
  crimson and cyan rim spots plus a Fresnel edge glow only kiss the silhouettes
  (red for KAZE, cyan for ONI/RONIN-9). A charged shadow aura appears when the
  Shadow Blast meter is full, scarves and headbands follow velocity, bodies lean
  while sprinting, dashing, jumping and reeling from hits, and landings kick up
  heavier dust.
- **Combat feel:** both fighters have 300 HP, and attack recovery, hitstun,
  blockstun, hitstop and knockdown timers are kept short so exchanges never lock
  one side out of the fight. Light hitstun ends before the attacker's next
  attack can land, so a player who buffers a punch while stunned always gets a
  counter-poke out of jab pressure; only the deliberate punch1 → punch2 →
  punch3 chain and kick → heavy cancel link. Hits shove the defender away harder
  than the attacker's lunge closes in, so poking pushes the fight apart, and
  strikes that land on the same frame trade damage evenly instead of favouring
  Player 1.
- **Physics:** heavy knockbacks bounce fighters off the arena walls with sparks
  and camera shake; heavy hits and guard breaks push the camera in for impact.
- **Low latency:** the game feed forwards phone input the instant a frame arrives
  (event-driven, up to 120 Hz) instead of waiting for a fixed poll, and the phone
  page pushes button presses immediately instead of waiting for the next frame.

### Graphics quality

Shadow Clash adapts automatically between three quality tiers and can move
between them while you play. The **GRAPHICS** button in the top menu bar (or
`G` on the menu) cycles **Auto → Full → Reduced → Light**; the choice is saved
in the browser. Pick **Full** to force the complete 16-effect pipeline on even
if the GPU detection would normally start in Light mode (only recommended on a
capable graphics card):

| Tier | When it is used | What you get |
| --- | --- | --- |
| **Full** | Discrete or strong integrated graphics | Everything above: renders up to 2× device pixel ratio, HDRI image-based lighting, planar ocean reflection, screen-space reflections, 2048 VSM moon shadows with wide blur (radius 6, 14 samples), 8-wave ocean, 12-slice volumetric clouds with aurora, ray-marched vapor, volumetric fog + god rays, anamorphic streaks, bloom and LUT colour grading. |
| **Reduced** | Mid-range laptops | Same post-processing look with cheaper settings: renders up to 1.25× pixel ratio, 8 cloud slices, 6 ocean waves, no SSR, no planar reflection, 2048 soft shadows (radius 5.5, 12 samples), fewer foliage/particles, fewer god-ray/vapor steps. |
| **Light** | Weak or built-in graphics (Intel HD/UHD and similar) | Direct rendering without the post chain at an adaptive sharpness (0.58× pixel ratio by default, tuning between 0.42× and 0.82× live): reduced terrain, city and foliage density, 3-wave ocean, a single-layer cloud deck, the four-cheapest particle fields, drifting mist sprites and soft lighting from a neutral-warm key, cool fill, moon and gentle directional rims. No IBL env map, clearcoat or sheen; fighter metals trade some metalness for a readable diffuse response. All fighter PBR texture sets stay on. |

On a weak GPU the game starts in Light mode and tunes its render resolution
toward a steady frame rate (climbing when there is headroom and backing off
under load); if the frame rate is still too low it steps down automatically,
and steps back up when there is headroom. Auto mode keeps this adaptive
governor active; choosing Full, Reduced or Light locks that tier until you
return to Auto. The night look is built into the
scene itself — dark PBR materials, sky, moon, scaled city skyline, silhouettes,
soft key/fill lighting, Fresnel rims and fog — so the Light tier keeps the
same mood with crisp character detail at a fraction of the cost.

`http://127.0.0.1:8765/api/game/info` returns the phone, second-phone and game
URLs for the current network. The game is fully self-contained (Three.js is
bundled in `server/web/game/vendor/`), so it works without an internet connection.

---

## 4. Using the controller

| Control | How it works |
|---|---|
| **Sticks** (L / R) | Drag from the stick centre. Full travel = full deflection. |
| **L3 / R3** | Quick tap the stick (press without dragging). |
| **Triggers** (LT/L2, RT/R2) | Press the top 30 % of the trigger for 100 %; slide the finger down to lower the analog value smoothly to 50 %. Release to return to 0. |
| **D-pad** | 8-way. Press the middle for neutral, slide to a diagonal for two directions at once. |
| **Face / shoulder / menu buttons** | A, B, X, Y, LB, RB, View/Create, Menu/Options, Share, Guide/PS, touchpad. |
| **Multi-touch** | Any number of controls can be held at once (e.g. move + aim + fire). |

The controls are positioned exactly like the real controllers, so muscle memory
carries over. On a phone in landscape the controller is drawn edge to edge at
full screen height, with enlarged, evenly spaced buttons and sticks for thumbs;
the slim floating status bar sits in the gap above the bumpers. On a PC browser
the controller is laid out below the top bar, with room for the mouse.
Both replicas are drawn with realistic shell textures, grip dots,
glossy highlights, glowing buttons, stick shadows and a DualSense light bar
that brightens as you press touchpad, triggers and buttons. On the PlayStation skin the buttons map by position: ✕ → A,
○ → B, □ → X, △ → Y; Create → Back/View, Options → Start/Menu, PS → Guide,
touchpad → Back/View (plus touchpad button).

### Two phones

Only one phone controls the PC at a time. When a second phone opens the page,
the first one shows **"Standby"**. **Touch any control on the standby phone to
take control back** – no pairing or menus needed. When the controlling phone
disconnects or goes silent, all buttons are released automatically.

### Connection drop

If the Wi-Fi link dies, the server releases every held button after 0.8 s, and
the phone shows **"Offline"** and reconnects by itself as soon as the network
is back. If the PC address changes (new Wi-Fi), reopen the new URL printed by
`start.bat`.

---

## 5. Connecting over Bluetooth

PadLink sends the same small WebSocket stream over whatever network link the
phone and PC share, including a Bluetooth Personal Area Network (PAN).

**Android (Bluetooth tethering):**

1. Pair the phone with the PC: on Windows *Settings → Bluetooth & devices →
   Add device → Bluetooth*, pick the phone; confirm on the phone.
2. On the phone: *Settings → Network & internet → Hotspot & tethering →
   Bluetooth tethering* → **On**.
3. On Windows: *Settings → Bluetooth & devices → Devices → More Bluetooth
   settings → Join a Personal Area Network* (or right-click the phone in
   *Devices and Printers → Connect using → Access point*). The PC joins the
   phone's PAN.
4. Start `start.bat`. The banner lists every reachable address; the Bluetooth
   one is shown under **"Other addresses (Bluetooth tethering / hotspot /
   VPN)"** and looks like `http://192.168.44.x:8765`. Open it on the phone.
   (If the PC joined the PAN after the server started, run `ipconfig`, find the
   IPv4 address of *Bluetooth Network Connection* and open
   `http://<that-ip>:8765` on the phone.)

Bluetooth PAN has higher latency and lower bandwidth than Wi-Fi, but a
controller uses only a few hundred bytes per second, so it feels practically
the same in games. Use **Wi-Fi when both networks are available**; the
Bluetooth address is printed as an alternative.

> iPhone note: iOS does not offer Bluetooth PAN tethering to Windows. Use your
> iPhone's **Personal Hotspot over Wi-Fi** (connect the PC to the iPhone
> hotspot), which works with PadLink exactly the same way.

---

## 6. Keyboard + mouse fallback (no driver)

If ViGEmBus is not installed, PadLink automatically falls back to sending
keyboard keys and mouse input to Windows through `pydirectinput` (the backend
line in the banner then reads *"Keyboard + mouse fallback"* and the phone shows
it in the **?** help sheet). Start it explicitly with:

```bat
start.bat --backend keyboard
```

Default mapping (right stick moves the mouse like a typical FPS camera):

| Controller | Keyboard / mouse | Controller | Keyboard / mouse |
|---|---|---|---|
| Left stick | `W` `A` `S` `D` | D-pad | Arrow keys |
| A / ✕ | `Space` | B / ○ | `Ctrl` |
| X / □ | `R` | Y / △ | `E` |
| LB / L1 | `Q` | RB / R1 | `F` |
| Back / Create | `Tab` | Start / Options | `Esc` |
| Guide / PS | `M` | L3 / R3 (stick tap) | `Shift` / `V` |
| LT / L2 | Right mouse button | RT / R2 | Left mouse button |

All bindings can be changed in `config.json` (see below).

> Many online games with anti-cheat reject synthetic keyboard/mouse input, and
> a few reject virtual gamepads too. The virtual controller (ViGEmBus) is the
> recommended mode and works in the large majority of XInput games, especially
> single-player titles. Use the fallback for games that accept standard
> keyboard input without aggressive anti-cheat.

---

## 7. Settings – `config.json`

The server creates `config.json` next to `start.bat` on first run. Edit it,
then restart `start.bat`.

| Key | Default | Meaning |
|---|---|---|
| `port` | `8765` | TCP port for the page and WebSocket. If it is busy the server automatically tries the next free port and prints it. |
| `backend` | `"auto"` | `auto` = virtual gamepad if ViGEmBus works, else keyboard fallback. `gamepad` = virtual gamepad only. `keyboard` = always keyboard + mouse. |
| `deadzone` | `0.08` | Circular deadzone for both sticks (0–0.6). Stick range outside it is rescaled to full output. |
| `trigger_deadzone` | `0.02` | Trigger values below this count as 0 (0–0.5). |
| `input_timeout_seconds` | `0.8` | If no input arrives from the controlling phone for this long, all controls are released (0.2–10). |
| `mouse_sensitivity` | `1100` | Right-stick mouse speed in keyboard mode (pixels per second at full deflection). |
| `keyboard` | see file | Key names for every button / stick direction / mouse button in keyboard mode. Key names follow `pydirectinput` / `KEYBOARD_KEYS` (e.g. `space`, `ctrl`, `shift`, `esc`, `tab`, `up`, `left`, single letters). Mouse entries: `lt_mouse`, `rt_mouse` (`left`, `right`, `middle`). |

### Command line

```
start.bat --port 9000            use another port (config.json is not changed)
start.bat --backend keyboard     force the keyboard + mouse fallback
start.bat --no-qr                do not print the QR code
```

---

## 8. Troubleshooting

**The phone cannot open the page.**
- Phone and PC must be on the same network. Guest Wi-Fi networks and some
  routers' "AP isolation" block devices from talking to each other.
- If the PC is on a VPN, turn it off or allow local LAN traffic; VPN software
  often blocks incoming connections.
- `setup.bat` adds a firewall rule for TCP 8765 on private **and** public
  networks. Check it from an administrator prompt with
  `netsh advfirewall firewall show rule name="PadLink Controller"`.
- On first start Windows may ask whether to allow Python through the firewall –
  tick *Private networks* and *Public networks* and Allow.
- If the PC has several addresses (Wi-Fi, hotspot, Bluetooth, VPN), try the
  other URLs printed under *"Other addresses"*.

**The banner says "Keyboard + mouse fallback" or "None".**
- ViGEmBus is missing or not running. Run `setup.bat` as administrator, then
  reboot if the driver was just installed. `sc query ViGEmBus` should say
  `RUNNING`.
- Check the notes printed below the *Input backend* line; they explain what
  failed.

**The phone shows "Offline" / "Reconnecting".**
- The Wi-Fi link dropped or the PC's IP changed. The page retries by itself;
  if the IP changed, open the new URL from the banner.
- Make sure the phone did not lock/kill the browser tab. Keep the page on
  screen while playing; the fullscreen button in the top bar helps.

**The phone shows "Standby".**
- Another phone is currently controlling the PC. Touch any control on this
  phone to take over.

**The game does nothing.**
- Check that the game receives the virtual pad: press `Win+R`, type `joy.cpl`
  and look for *Xbox 360 Controller for Windows*. It should also appear in
  Steam / Windows game-controller settings.
- Games that only read DirectInput or raw keyboard input can be played with
  `start.bat --backend keyboard` (mapped in `config.json`).
- In keyboard mode, keep the game window focused; the mouse look only moves
  while the right stick is deflected.

**Guide / PS button.**
- Windows XInput does not expose the Guide button to games (that is a Windows
  limitation, not a PadLink bug). Pressing Guide/PS **on its own** may open
  Xbox Game Bar. While other buttons are held, Guide is not sent to Windows,
  because the ViGEmBus driver randomly drops a report that combines Guide with
  other buttons.

**Nothing appears on the PC when I touch the phone.**
- Open `http://<pc-ip>:8765/api/status` in a PC browser (or the phone) to see
  the current backend, connected phones and the latest input values.

---

## 9. Project layout

```
PadLink/
├─ start.bat                 launcher (creates .venv on first run)
├─ setup.bat                 one-time admin setup (driver + firewall)
├─ requirements.txt          aiohttp, vgamepad, pydirectinput, psutil, qrcode
├─ config.json               auto-created settings
├─ server
│  ├─ server.py              aiohttp web server, WebSocket hub, input pump, game feed
│  ├─ backends.py            virtual gamepad / keyboard-mouse / null backends
│  └─ web
│     ├─ index.html          Xbox Series + DualSense SVG replicas, help sheet
│     │                      (the same page is served at /pad2 for Player 2)
│     ├─ assets
│     │  ├─ controller.css   realistic skins, active/glow states, desktop + touch layout
│     │  ├─ app.js           touch + mouse handling, state streaming, reconnect
│     │  ├─ manifest.json    "add to home screen" manifest (fullscreen, landscape)
│     │  └─ icon.svg         home-screen app icon
│     └─ game               Shadow Clash (served at /game, no build step)
│        ├─ index.html       menus, HUD, tutorial card, results, how-to
│        ├─ style.css        game UI styling
│        ├─ vendor/          Three.js r160 (bundled locally, works offline)
│        └─ js
│           ├─ game.js       state machine, rounds, tutorial, endless training, second wind, overtime, HUD, camera
│           ├─ fighter.js    fighter rig, moves, hitboxes, guard, projectiles, wall bounce, revive
│           ├─ ai.js         RONIN-9 robot AI (NOVICE / WARRIOR / MASTER) + passive sparring mode
│           ├─ input.js      phone feed, keyboard and PC gamepad input for both players
│           ├─ arena.js      shrine arena, sky / cloud shader, lighting, render frame pipeline, adaptive quality
│           ├─ world.js      fractal terrain, procedural city, ocean spectrum + planar reflection, foliage, particle sims
│           ├─ postfx.js     SSR, volumetric fog + god rays, ray-marched vapor, anamorphic lens, LUT grade passes
│           ├─ models.js     procedural fighter models (KAZE, RONIN-9, ONI) with merged detail and PBR materials
│           ├─ textures.js   procedural PBR textures (incl. fighter fabric/armor/plating/leather sets), night HDRI, city atlas, foliage, colour-grading LUT
│           ├─ fx.js         hit sparks, trails, shockwaves
│           └─ audio.js      procedural WebAudio music and sound effects
└─ .venv                     Python environment (created by start.bat/setup.bat)
```

Protocol summary: the page connects to `/ws` (Player 1) or `/ws/pad2` (Player 2,
page `/pad2`) and sends `{"t":"hello","name","skin"}` plus state frames
`{"t":"s","ls":[x,y],"rs":[x,y],"lt":0..1,"rt":0..1,"b":bitmask,"d":dpadmask}`
(with `"claim":1` on the first frame and after a local touch to take control
from another phone). The PC replies `welcome`, `pong`, or `replaced`.
The game page connects to `/ws/game`, which forwards both phone inputs the moment
a phone frame arrives (up to 120 Hz, with a 0.25 s heartbeat when nothing changes)
as `{"t":"in","p1":{...},"p2":{...},"seq":n}` and accepts
`{"t":"rumble","p":1|2,"ms":n}` to vibrate that player's phone.

## 10. Security note

PadLink has no password or pairing: anyone on the same network who opens the
page can control the PC's virtual controller until another phone takes over or
the server is stopped. Use it on networks you trust (your home Wi-Fi, your
phone's hotspot or Bluetooth PAN), and stop `start.bat` (Ctrl+C or close the
window) when you are done.

## 11. Credits and license

- PadLink and Shadow Clash are released under the **MIT License** (see
  [`LICENSE`](LICENSE)).
- Shadow Clash bundles **Three.js r160** locally under
  `server/web/game/vendor/three` (MIT License, © three.js authors) so the game
  works with no internet connection.
- Virtual Xbox 360 controller output uses the open-source **ViGEmBus** driver
  and the `vgamepad` Python package.
