# AFTERMATH — a comic-book browser FPS

A cel-shaded, ink-outlined first-person shooter that runs entirely in the browser.
No engine, no downloaded textures, no cloud: geometry, paper surfaces and sound are
all generated at boot. Includes a small relay server for LAN / internet multiplayer.

**Solo:** `npm install && npm run dev` → open the printed URL → **DEPLOY**.
**Multiplayer:** `npm run build && npm run server` → share the printed LAN address.

---

## The look

| Piece | How it works |
| --- | --- |
| **Ink outlines** | `ComicScenePass` renders the world with a depth texture, then finds silhouettes from depth + luma gradients in screen space. Near objects get fat lines, far ones thin, exactly like an inker's pen. |
| **Cel shading** | Every world/weapon/enemy surface is `MeshToonMaterial` with a 5-step gradient ramp, so lighting snaps into flat bands instead of smooth falloff. |
| **Printed surfaces** | The 12 procedural PBR surfaces are posterised (6 levels, ordered dither, saturation push) before upload, then re-lit by the toon ramp. |
| **Halftone + paper** | The grade pass adds rotated ben-day dots on midtones, paper fibre, ink-black vignette and a damage bleed. No filmic tone mapping anywhere. |
| **Sky** | Custom shader dome: hard-banded gradient, printed dot screen, inked sun disc with concentric rings, sprite clouds with heavy outlines, flat silhouette skyline. |
| **Comic FX** | Muzzle flashes and impacts use hand-drawn starbursts, smoke is outlined puff sprites, bullet holes are ink stars, tracers are solid streaks. |
| **Typography** | HUD, menus and kill feed are paper panels with 3px ink borders, hard offset shadows, Impact display type and onomatopoeia bursts (`BLAM!`, `ZZAP!`) on kills. |

## Maps

Three 96 × 96 m arenas, each with its own palette, props and vertical routes.
Rooftops, catwalks and overpass decks are fully walkable — every solid prop has a
real 3D collider with a vertical extent, and staircases/landings are built to be
climbed.

| Map | Character |
| --- | --- |
| **Reactor Yard** | Sun-bleached containment yard. Reactor hall with an interior machine and roof access, cooling towers, pipe racks, container stacks, guard towers. |
| **Dockside** | Cold blue night. Container canyons with 1–3 high stacks, two climbable warehouses, gantry crane, floodlight towers, wet asphalt. |
| **The Crossing** | Magenta dusk. An elevated overpass with ramps on both ends, pillars and railings, a diner and garage with roofs, wrecks in the dirt below. |

Pick a map on the menu (or `?map=dockside` in the URL). Switching rebuilds the
arena in place and re-tints the sky, fog and sun.

## Arsenal

| Weapon | Role | Mag | Feel |
| --- | --- | --- | --- |
| **MK-4 VECTOR** | Assault rifle | 30 | 74 core / 30 body, 0.092 s auto, red-dot optic |
| **BR-12 BREAKER** | Combat shotgun | 6 | 9 pellets × 16, pump animation, brutal kick |
| **SPARK-9** | Plasma SMG | 45 | 46 core / 22 body, 0.062 s, glowing coils and holo sight |

`1` `2` `3` select, `Q` / mouse wheel cycle. Swaps lower the weapon, swap the rig
and raise it with a spring; the shotgun pumps after every shot, the plasma core
pulses with heat. Each weapon has its own reserve pool, spread curve and audio
layer. Viewmodels are inked with inverted-hull outlines.

## Multiplayer

A tiny Node relay (`server/index.js`, dependency: `ws`) hosts the game for LAN or
internet play. It serves the production build **and** the WebSocket at `/ws`, keeps
per-map rooms, relays transforms at 20 Hz, and forwards chat, hits, tracers and
scores. Simulation stays client-side, so one process handles a whole LAN party.

```bash
npm install
npm run build
npm run server          # default :8787
PORT=9000 npm run server
```

The console prints every LAN address. Then:

1. Each player opens the host's URL (e.g. `http://192.168.1.20:8787`) and hits **DEPLOY**.
2. On the menu's **MULTIPLAYER** panel, set a callsign and the relay address
   (blank = same host). **CONNECT**.
3. You spawn into the shared arena with name tags, health pips, walk/aim
   animation, remote muzzle flashes and hit relay. `T` or `Enter` opens chat.

Internet play: forward TCP 8787 on the router (or run any TCP tunnel to it) and
give friends `http://<public-ip>:8787`. Behind HTTPS you would terminate TLS in
front of the relay; the client automatically uses `wss://` on an HTTPS page.

Development note: `npm run dev` proxies `/ws` to `127.0.0.1:8787`, so you can run
Vite and the relay side by side (`RELAY=ws://host:port` overrides the target).

## Gameplay

Hold the line against waves of Sentinel drones. Scouts are fast and fragile and
fire two-shot plasma bursts; Siege units are armoured, slower and telegraph a
charged shot. Eye shots deal 2.5×. Cover blocks line of sight. Clearing a wave
resupplies health and every weapon's reserve.

**Controls** — `WASD` move · `Mouse` aim · `LMB` fire · `RMB` ADS · `Shift` sprint ·
`Space` jump · `C` crouch · `R` reload · `1/2/3` weapons · `Q`/wheel cycle · `T` chat · `Esc` pause.

## Project layout

```
index.html               comic HUD, menus, multiplayer panel
src/main.js              boot sequence, loading, render loop
src/game.js              state machine, input, waves, shooting, networking hooks
src/styles.css           paper-and-ink UI
src/core/audio.js        procedural WebAudio (rifle / shotgun / plasma layers)
src/gfx/textures.js      posterised procedural surfaces + comic sprite atlas
src/gfx/atmosphere.js    shader sky, sun rig, clouds, silhouettes
src/gfx/post.js          depth-driven ink pass, bloom, halftone grade, SMAA
src/world/maps.js        map catalogue: palettes, names, blurbs
src/world/level.js       three 96 m arenas, merged draw calls, 3D colliders
src/entities/player.js   movement, stairs/roof collision, recoil, camera feel
src/entities/weapon.js   three inked viewmodels, swap/reload/pump animation
src/entities/avatar.js   networked operator model with interpolation + walk cycle
src/entities/enemies.js  drone models, AI, projectiles, hit spheres
src/fx/effects.js        comic starbursts, puffs, decals, tracers, explosions
src/net/client.js        WebSocket client: state streaming, latency, chat
src/ui/hud.js            HUD, kill feed, onomatopoeia, scoreboard, chat
server/index.js          LAN/internet relay + static host
tools/smoke-test.mjs     headless logic test (stubbed DOM/renderer/WebSocket)
```

## Development

```bash
npm install
npm run dev      # vite dev server (+ /ws proxy to a running relay)
npm run build    # production bundle in dist/
npm run test     # headless smoke test
npm run server   # relay + static host on :8787
npm start        # build, then serve
```

`npm run test` boots the real textures, all three arenas, the weapon roster,
avatar rig, enemies and game loop in Node with a stub DOM/renderer, then simulates
waves, shooting, weapon swapping, reloading, movement, death, restart and the
multiplayer message types.

## Deployment

`vite.config.js` uses a relative base, so the build runs from any sub-path, and a
GitHub Actions workflow publishes `dist/` to GitHub Pages on every push to `main`.
Enable **Settings → Pages → Source: GitHub Actions**. Multiplayer needs the Node
relay somewhere (a laptop on the LAN is fine) — Pages alone is static hosting.

## Requirements

WebGL 2 with hardware acceleration (current Chrome, Edge, Firefox or Safari).
Desktop mouse + keyboard recommended.
