# AFTERMATH

A browser-based first-person shooter with a high-fidelity real-time renderer.
No game engine, no asset downloads, no build-time textures — everything you see
and hear is generated in the browser at boot.

**Play:** `npm install && npm run dev` → open the printed URL → click **DEPLOY**.

---

## Rendering

The look is built from a physically-based pipeline rather than postcard art:

| Feature | Implementation |
| --- | --- |
| **PBR materials** | 12 unique procedural surfaces (concrete, floor, wall, brushed metal, gunmetal, painted steel, rust, wood, sandbag, two container paints, sand), each with albedo, tangent-space normal and a packed ORM map (AO / roughness / metalness) |
| **Image based lighting** | The sky is rendered into a PMREM probe at boot, so metals reflect the real sky and every surface gets correct ambient bounce |
| **Atmosphere** | `Sky` atmospheric scattering with drifting volumetric-looking clouds, exponential haze, distant dunes/ruined skyline, radio mast beacon, airborne dust motes |
| **Shadows** | 3K soft PCF directional shadows from a low golden-hour sun + warm practical lamp pools |
| **Post processing** | HDR bloom, ACES filmic tone mapping, SMAA, and a custom grade pass (chromatic aberration, unsharp mask, film grain, lens vignette, damage/low-health bleed) |
| **First-person weapon** | Fully modelled MK-4 carbine rendered in a separate depth-cleared pass so it never clips through walls; spring recoil, ADS alignment, reload animation with dropping magazine, sway, bob, shell ejection |
| **Effects** | GPU spark system, tracers, muzzle flash + light, bullet-hole decals, dust/smoke sprites, debris with physics, explosion shockwave rings |
| **Audio** | Entirely synthesised WebAudio: gunshot layers (supersonic crack, body, sub thump, action), convolution reverb built from a generated impulse response, enemy plasma, ricochet/impact, footsteps, wind bed, rotor hum driven by drone proximity, heartbeat at low health |

## Gameplay

Hold **Sector 7** against waves of Sentinel drones.

- **Scout** — fast, fragile, fires two-shot plasma bursts.
- **Siege** — armoured, high damage, telegraphed charge-up.
- Core shots (the eye) deal **2.5×** damage. Cover blocks line of sight, so use it.
- Waves scale health, count and aggression; clearing a wave resupplies ammo and health.

**Controls** — `WASD` move · `Mouse` aim · `LMB` fire · `RMB` aim down sights · `Shift` sprint · `Space` jump · `C` crouch · `R` reload · `Esc` pause.

## Graphics presets

Pick on the main menu (persisted in `localStorage`):

- **Cinematic** — 3K shadows, bloom, SMAA, up to 2× device pixel ratio
- **Balanced** — 2K shadows, 1.5× DPR cap
- **Performance** — 1K shadows, lighter bloom, 1× DPR, no SMAA

An adaptive resolution scaler drops pixel ratio if the frame rate falls below
45 FPS, so the game stays playable on laptops and integrated GPUs.

## Project layout

```
index.html               markup for HUD, menus, screens
src/main.js              boot sequence, loading progress, main loop
src/game.js              game state, input, waves, shooting, scoring
src/styles.css           HUD and menu styling
src/core/audio.js        procedural WebAudio engine
src/gfx/textures.js      tileable PBR texture synthesis
src/gfx/atmosphere.js    sky, IBL, sun rig, distant scenery
src/gfx/post.js          effect composer, grade shader, viewmodel pass
src/world/level.js       arena geometry, merged draw calls, colliders
src/entities/player.js   movement, collision, recoil, camera feel
src/entities/weapon.js   viewmodel, animations, ammunition
src/entities/enemies.js  drone models, AI, projectiles, hit detection
src/fx/effects.js        sparks, smoke, decals, tracers, explosions
src/ui/hud.js            HUD bindings
tools/smoke-test.mjs     headless logic test (stubbed DOM/renderer)
```

## Development

```bash
npm install
npm run dev      # vite dev server
npm run build    # production bundle in dist/
npm run test     # headless gameplay smoke test
```

`npm run test` boots the real textures, level, weapon, enemy and game systems in
Node with a stub DOM and renderer, then simulates a wave, shooting, reloading,
movement, death and restart. It catches runtime regressions without needing a GPU.

## Deployment

`vite.config.js` uses a relative base, so the built game runs from any sub-path.
A GitHub Actions workflow (`.github/workflows/deploy.yml`) builds and publishes
`dist/` to GitHub Pages on every push to `main`.

To enable it: **Settings → Pages → Build and deployment → Source: GitHub Actions**,
then push to `main`. The game will be live at `https://<user>.github.io/<repo>/`.

## Requirements

WebGL 2 with hardware acceleration (current Chrome, Edge, Firefox or Safari).
Desktop mouse + keyboard recommended.
