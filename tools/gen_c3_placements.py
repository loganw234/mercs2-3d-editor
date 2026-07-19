#!/usr/bin/env python3
"""gen_c3_placements.py -- generate placement entries for c3 cell-baked models.

Reads the meshes.js idx to find which entities have extracted geometry, cross-references with
ASET CSV + paths.txt to identify c3 models and compute their world position from the cell grid.

Run after extract_meshes.py completes:  python tools/gen_c3_placements.py
"""
import csv, json, re, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
FAN = pathlib.Path(r"C:\Users\logan\source\repos\notes-on-the-released-game")
FFCS = FAN / "output" / "extracted" / "ffcs_vz"
ASET_CSV = FAN / "docs" / "data" / "aset_export.csv"
MESHES_JS = ROOT / "src" / "data" / "meshes.js"
OUT = ROOT / "src" / "data" / "c3_placements.json"

WORLD_MIN = -3900.0
CELL_SIZE = 77.5
CELL_ID_BASE = 30001
GRID_COLS = 100
C3_RE = re.compile(r'c3(\d{4})', re.IGNORECASE)


def cell_center_from_path(block_path):
    m = C3_RE.search(block_path)
    if not m:
        return None
    cell_id = CELL_ID_BASE - 1 + int(m.group(1))
    linear = cell_id - CELL_ID_BASE
    row = linear // GRID_COLS
    col = linear % GRID_COLS
    x = WORLD_MIN + (col + 0.5) * CELL_SIZE
    z = WORLD_MIN + (row + 0.5) * CELL_SIZE
    return (x, z)


def main():
    block_paths = {}
    for i, line in enumerate((FFCS / "paths.txt").read_text().splitlines()):
        block_paths[i] = line.strip()
    c3_block_set = {i for i, p in block_paths.items() if C3_RE.search(p)}

    # Find c3 model names and their cell positions
    c3_positions = {}
    for r in csv.DictReader(open(ASET_CSV, encoding="utf-8")):
        if r["type_name"] != "model" or not r["name"]:
            continue
        bi = int(r["block_index"])
        if bi not in c3_block_set:
            continue
        name = r["name"].lower()
        bp = block_paths.get(bi, "")
        cc = cell_center_from_path(bp)
        if cc:
            c3_positions[name] = cc

    print("[c3_placements] %d c3 model names with cell positions" % len(c3_positions))

    # Read meshes.js idx to find which entities have geometry
    txt = MESHES_JS.read_text(encoding="utf-8")
    m = re.search(r'\bidx\s*:\s*(\{[^}]+\})', txt)
    if not m:
        print("ERROR: could not parse idx from meshes.js")
        return 1
    idx = json.loads(m.group(1))
    print("[c3_placements] %d entities in meshes.js idx" % len(idx))

    # Generate placements for c3 models that have mesh data
    placements = []
    for name in sorted(idx):
        if name not in c3_positions:
            continue
        cell_x, cell_z = c3_positions[name]
        placements.append({
            "entity_name": "_" + name,
            "position": {"x": round(cell_x, 2), "y": 0.0, "z": round(cell_z, 2)},
            "rotation_y_deg": 0.0,
        })

    OUT.write_text(json.dumps(placements, separators=(",", ":"), indent=None), encoding="utf-8")
    print("[c3_placements] wrote %d placements -> %s" % (len(placements), OUT))


if __name__ == "__main__":
    raise SystemExit(main())
