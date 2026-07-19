# mercs2-3d-editor

A single-file **3D mission editor** for Mercenaries 2 that runs in sync with the live game. The browser
shows the real recovered terrain (the 16u GroundStream height tensor from mercs2-webmap) with the calibrated
world map draped over it; placed entities mirror into the running game as real spawned placeholder objects
over the lua-bridge, and the in-game cinematic camera can mirror your editor orbit view (or the editor can
follow your in-game player).

## Build

    python build.py        ->  dist/index.html   (one file: Three.js + terrain + map + bridge + app)

Open `dist/index.html` off disk, host it, or let the lua-bridge serve it at `http://127.0.0.1:27050/`.

## Use

- **Double-click terrain** to place the active palette kind (unit / player spawn / objective / support /
  trigger / AI order / camera point). Click = select, drag = move (ground-snapped via the tensor),
  **Q/E** rotate, **Del** delete, **Ctrl+D** duplicate.
- **Connect to game** (needs the game + lua-bridge + Ess): placed units appear in-game as their placeholder
  templates (debounced live sync; respawn-on-change). "Camera: Drive" mirrors your orbit view onto the
  in-game cinematic camera; "Follow" glides the editor to your in-game player.
- **Export / Import** speaks the `MISSIONFORGE_EXPORT = { ... }` table format (same as MissionForge +
  the mkmission tooling, e.g. `refinery_assault.export.txt` in mercs2-lua-essentials).

## Data provenance

`src/data/terrain.js` and `src/data/map-image.js` are copied from mercs2-webmap (the height tensor built by
`tools/build_heightmap.py` and the calibrated 4096px map jpg). Refresh them from there when the scan improves.
