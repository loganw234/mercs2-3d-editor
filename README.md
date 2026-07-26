# mercs2-3d-editor

A single-file **3D mission editor** for Mercenaries 2 that runs in sync with the live game. The browser
shows the real recovered terrain (the 16u GroundStream height tensor from mercs2-webmap) with the calibrated
world map draped over it; placed entities mirror into the running game as real spawned placeholder objects
over the lua-bridge, and the in-game cinematic camera can mirror your editor orbit view (or the editor can
follow your in-game player).

![The 3D mission editor: recovered GroundStream terrain with the world map draped over it, entity palette and c3 alignment panel on the right](docs/screenshots/editor.png)

## Build

    python build.py        ->  dist/index.html   (one file: Three.js + terrain + map + bridge + app)

Open `dist/index.html` straight off disk, or host it anywhere static.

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


## License

[MIT](LICENSE) -- matching the rest of the Mercenaries 2 tooling.

## Disclaimer

This is an unofficial, non-commercial community fan project. It is **not affiliated with, associated with,
authorized by, endorsed by, or in any way officially connected to Electronic Arts or Pandemic Studios**.
*Mercenaries 2: World in Flames* and all related marks are the property of their respective owners.

About the geometry checked into `src/data/`: it is **not usable game art**. `meshes.js` and `buildings.js`
hold heavily decimated, low-poly *approximations* -- rough hulls and bounding shapes, generated only so the
editor can show you roughly where things sit in the world. There are no textures, materials, rigging, UVs or
detail of any kind, and the data has no practical use outside this editor. `map-image.js` is likewise a
downscaled, recompressed copy of the world map used purely as a terrain backdrop.

The full-resolution extraction step (`tools/extract_cache.py`, output ignored via `/cache/`) reads from
**your own installed copy of the game** and is never redistributed here.

If a rights holder objects to anything in this repository, contact me and I will comply with a removal
request.
