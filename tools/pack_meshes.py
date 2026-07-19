#!/usr/bin/env python3
"""pack_meshes.py -- Phase 2: Build meshes.js + c3_placements.json from the extraction cache.

Reads cached entity mesh data from cache/ and packs into the compact base64 format that
Three.js renders. Also generates c3_placements.json for cell-baked models.

Runs in seconds (no WAD decompression). Re-run with different filters as needed.

Run:  python tools/pack_meshes.py [--max-verts N] [--filter REGEX] [--exclude REGEX]
"""
import base64, csv, json, struct, pathlib, argparse, re
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
FAN = pathlib.Path(r"C:\Users\logan\source\repos\notes-on-the-released-game")
FFCS = FAN / "output" / "extracted" / "ffcs_vz"
ASET_CSV = FAN / "docs" / "data" / "aset_export.csv"
CACHE = ROOT / "cache"
OUT = ROOT / "src" / "data" / "meshes.js"
C3_OUT = ROOT / "src" / "data" / "c3_placements.json"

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
    return (round(x, 2), round(z, 2))


def load_entity(name):
    bin_path = CACHE / (name + ".bin")
    meta_path = CACHE / (name + ".json")
    if not bin_path.is_file() or not meta_path.is_file():
        return None

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    nv = meta["verts"]
    nf = meta["faces"]

    data = bin_path.read_bytes()
    offset = 8  # skip header (nv, nf as uint32)
    positions = []
    for i in range(nv):
        x, y, z = struct.unpack_from("<fff", data, offset)
        positions.append((x, y, z))
        offset += 12
    faces = []
    for i in range(nf):
        a, b, c = struct.unpack_from("<III", data, offset)
        faces.append((a, b, c))
        offset += 12

    return {
        "name": meta.get("name", name),
        "positions": positions,
        "faces": faces,
        "cx": meta["cx"], "cy": meta["cy"], "cz": meta["cz"],
        "w": meta["w"], "h": meta["h"], "d": meta["d"],
        "block_index": meta.get("block_index", 0),
        "block_path": meta.get("block_path", ""),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-verts", type=int, default=65535,
                    help="skip entities over this vertex count (default: 65535 for Uint16)")
    ap.add_argument("--filter", type=str, default=None,
                    help="only include entities matching this regex")
    ap.add_argument("--exclude", type=str, default=None,
                    help="exclude entities matching this regex")
    ap.add_argument("--placed-only", action="store_true",
                    help="only include entities that have layers_static placements (smaller output)")
    ap.add_argument("--c3-buildings", action="store_true",
                    help="also include c3-only building entities (for alignment tool)")
    args = ap.parse_args()

    filter_re = re.compile(args.filter, re.IGNORECASE) if args.filter else None
    exclude_re = re.compile(args.exclude, re.IGNORECASE) if args.exclude else None

    # Find all cached entities
    cached = sorted(p.stem for p in CACHE.glob("*.bin"))
    print("[pack] %d entities in cache" % len(cached))

    # Apply filters
    selected = []
    for name in cached:
        if filter_re and not filter_re.search(name):
            continue
        if exclude_re and exclude_re.search(name):
            continue
        selected.append(name)
    print("[pack] %d entities after filtering" % len(selected))

    # Identify c3 models via their block_path metadata
    # Also need layers_static entity names to know which are "placed"
    from pathlib import Path
    placements_file = FAN / "output" / "placements" / "layers_static.json"
    doc = json.loads(placements_file.read_text(encoding="utf-8"))
    pl = doc if isinstance(doc, list) else doc.get("placements", [])
    ls_ents = {(p.get("entity_name") or "").lstrip("_").lower()
               for p in pl if (p.get("entity_name") or "").startswith("_")}

    # Building regex for c3-only inclusion
    C3_BLD_RE = re.compile(
        r'(maracaibo|cumana|caracas|merida|margarita|pmcoutpost|airport|commercial|'
        r'oilrefinery|outpost|aloutpost|chinaoutpost|groutpost|ocoutpost|vzoutpost|proutpost)_bld_',
        re.IGNORECASE)

    if args.placed_only:
        if args.c3_buildings:
            # Include placed entities AND c3-only buildings
            kept = []
            for s in selected:
                ent = load_entity(s)
                if not ent:
                    continue
                name = ent["name"]
                if name in ls_ents:
                    kept.append(s)
                elif C3_BLD_RE.search(name):
                    kept.append(s)
            selected = kept
            print("[pack] %d entities (placed + c3 buildings)" % len(selected))
        else:
            selected = [s for s in selected if load_entity(s) and load_entity(s)["name"] in ls_ents]
            print("[pack] %d entities with layers_static placements" % len(selected))

    # Pack meshes
    vbuf = bytearray()
    fbuf = bytearray()
    idx = {}
    total_verts = 0
    total_faces = 0
    skipped_large = 0

    for file_stem in selected:
        ent = load_entity(file_stem)
        if not ent:
            continue
        name = ent["name"]  # original entity name (may differ from filename)
        nv = len(ent["positions"])
        nf = len(ent["faces"])
        if nv > args.max_verts:
            skipped_large += 1
            continue
        if nv == 0 or nf == 0:
            continue

        # Check if faces fit in Uint16
        max_idx = max(max(f) for f in ent["faces"])
        if max_idx > 65535:
            skipped_large += 1
            continue

        v_offset = total_verts
        f_offset = total_faces
        for x, y, z in ent["positions"]:
            vbuf.extend(struct.pack("<fff", x, y, z))
        for a, b, c in ent["faces"]:
            fbuf.extend(struct.pack("<HHH", a, b, c))

        idx[name] = [v_offset, nv, f_offset, nf,
                     ent["cx"], ent["cy"], ent["cz"],
                     ent["w"], ent["h"], ent["d"]]
        total_verts += nv
        total_faces += nf

    print("[pack] packed %d entities: %d verts, %d faces (%d skipped over %d verts)"
          % (len(idx), total_verts, total_faces, skipped_large, args.max_verts))

    raw_v = total_verts * 3 * 4
    raw_f = total_faces * 3 * 2
    print("[pack] estimated size: verts %.1f MB, faces %.1f MB"
          % (raw_v / 1e6, raw_f / 1e6))

    v_b64 = base64.b64encode(bytes(vbuf)).decode("ascii")
    f_b64 = base64.b64encode(bytes(fbuf)).decode("ascii")

    js = (
        "// GENERATED by tools/pack_meshes.py from extraction cache.\n"
        "// %d entities, %d total verts, %d total faces.\n"
        "// v: base64 Float32Array [x,y,z,...], f: base64 Uint16Array [a,b,c,...]\n"
        "// idx entries: [vOffset, vCount, fOffset, fCount, cx, cy, cz, w, h, d]\n"
        "window.MERCS_MESH_DATA = {\n"
        ' v: "%s",\n'
        ' f: "%s",\n'
        " idx: %s\n"
        "};\n"
    ) % (len(idx), total_verts, total_faces, v_b64, f_b64,
         json.dumps(idx, separators=(",", ":"), sort_keys=True))

    OUT.write_text(js, encoding="ascii")
    kb = OUT.stat().st_size // 1024
    print("[pack] wrote %s (%d KB)" % (OUT, kb))

    # Generate c3 placements from resolved positions (no manual alignment needed)
    groups_path = ROOT / "src" / "data" / "c3_groups.js"
    if groups_path.is_file():
        gtext = groups_path.read_text(encoding="utf-8")
        start = gtext.index("[[")
        end = gtext.rindex("]]") + 2
        ent_list = json.loads(gtext[start:end])

        c3_placements = []
        for ent in ent_list:
            ename = ent[0]
            if ename not in idx:
                continue
            world_x, world_z = ent[1], ent[2]
            cy = ent[4]
            if world_x == 0 and world_z == 0:
                continue
            c3_placements.append({
                "entity_name": "_" + ename,
                "x": world_x,
                "y": cy,
                "z": world_z,
                "yaw": 0,
            })

        if c3_placements:
            C3_OUT.write_text(json.dumps(c3_placements, separators=(",", ":")), encoding="utf-8")
            print("[pack] wrote %d c3 placements -> %s" % (len(c3_placements), C3_OUT))
        else:
            if C3_OUT.is_file():
                C3_OUT.unlink()
    else:
        if C3_OUT.is_file():
            C3_OUT.unlink()


if __name__ == "__main__":
    raise SystemExit(main())
