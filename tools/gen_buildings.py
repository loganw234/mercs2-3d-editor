#!/usr/bin/env python3
"""gen_buildings.py -- bake the world's static STRUCTURES into src/data/buildings.js.

Source: layers_static placements extracted from vz.wad by the Mercenaries-Fan-Build tooling
(notes-on-the-released-game repo: mercs2_ffcs_extract -> extract_all_from_paths [block 29] ->
placement_extractor). 62k placements with position + yaw + entity name; we keep placements that
match structure categories OR have mesh geometry (from extract_meshes.py). Where real mesh data
exists, the entity name is included so the renderer uses actual geometry instead of a box.

Run:  python tools/gen_buildings.py [--src <layers_static.json>]
"""
import json, re, argparse, pathlib, math

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFAULT_SRC = pathlib.Path(r"C:\Users\logan\source\repos\notes-on-the-released-game\output\placements\layers_static.json")
OUT = ROOT / "src" / "data" / "buildings.js"

# category -> (w, h, d, colourIndex). Matched in ORDER (first hit wins), so specific before generic.
CATS = [
    ("church",    r"church",                              (14, 14, 22, 1)),
    ("tower",     r"tower|smokestack|lighthouse",         (8, 24, 8, 1)),
    ("tank",      r"tank|silo",                           (9, 10, 9, 2)),
    ("industry",  r"refin|warehouse|hangar|factory|barrack|bunker", (16, 10, 16, 2)),
    ("bridge",    r"bridge",                              (18, 3, 9, 3)),
    ("dock",      r"dock|pier",                           (12, 2.5, 12, 3)),
    ("shack",     r"shack|hut|favela|slum",               (5, 3.5, 5, 4)),
    ("house",     r"villa|house|casa|condo|apart|hotel",  (11, 7, 11, 0)),
    ("building",  r"bld|build|mall|shop|store|office|station|stadium|airport|bank|skyscraper|highrise|roof", (16, 11, 16, 0)),
    ("wall",      r"wall",                                (8, 4, 1.0, 5)),
    ("fence",     r"fence",                               (6, 2.2, 0.4, 5)),
]
DIM_RE = re.compile(r"(\d+)x(\d+)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=pathlib.Path, default=DEFAULT_SRC)
    args = ap.parse_args()

    doc = json.loads(args.src.read_text(encoding="utf-8"))
    pl = doc if isinstance(doc, list) else doc.get("placements", [])

    c3_path = ROOT / "src" / "data" / "c3_placements.json"
    if c3_path.is_file():
        c3_pl = json.loads(c3_path.read_text(encoding="utf-8"))
        print("[buildings] loaded %d c3 placements" % len(c3_pl))
        pl = pl + c3_pl

    measured_path = ROOT / "src" / "data" / "measured_bounds.json"
    measured = json.loads(measured_path.read_text()) if measured_path.is_file() else {}

    # Parse mesh geometry index from extract_meshes.py -- entity names AND their bounding dims
    meshes_path = ROOT / "src" / "data" / "meshes.js"
    mesh_info = {}   # entity_name -> (cx, cy, cz, w, h, d) from mesh data
    if meshes_path.is_file():
        txt = meshes_path.read_text(encoding="utf-8")
        m = re.search(r'\bidx\s*:\s*(\{[^}]+\})', txt)
        if m:
            try:
                idx_obj = json.loads(m.group(1))
                for name, vals in idx_obj.items():
                    if len(vals) >= 10:
                        mesh_info[name] = (vals[4], vals[5], vals[6], vals[7], vals[8], vals[9])
                    elif len(vals) >= 7:
                        mesh_info[name] = (vals[4], vals[5], vals[6], 5, 5, 5)
            except json.JSONDecodeError:
                pass
    if mesh_info:
        print("[buildings] %d entities have mesh geometry available" % len(mesh_info))

    pats = [(re.compile(rx), dims, i) for i, (_, rx, dims) in enumerate(CATS)]
    rows, counts, nmeas, nmesh = [], [0] * len(CATS), 0, 0
    name_set = set()
    for p in pl:
        name = (p.get("entity_name") or "")
        if not name.startswith("_"):
            continue
        low = name.lower()
        ent_key = low.lstrip("_")
        hit = None
        for rx, dims, ci in pats:
            if rx.search(low):
                hit = (dims, ci); break
        mb = measured.get(ent_key)
        has_mesh = ent_key in mesh_info

        # Sanity gate for measured bounds (skip for mesh-data entities -- the mesh IS the truth)
        if mb and hit and not has_mesh:
            dw, dd, dh = hit[0][0], hit[0][2], hit[0][1]
            fr = math.hypot(mb["w"], mb["d"]) / (math.hypot(dw, dd) or 1)
            if not (0.2 <= fr <= 3.2) or mb["h"] > 4 * dh:
                mb = None
        elif mb and not hit and not has_mesh and (max(mb["w"], mb["d"]) > 40 or mb["h"] > 40):
            mb = None

        if not hit and not mb and not has_mesh:
            continue

        pos = p.get("position") or {}
        x, y, z = pos.get("x"), pos.get("y"), pos.get("z")
        if x is None:
            continue
        yaw = p.get("rotation_y_deg") or 0.0
        mesh_name = ent_key if has_mesh else None

        if mb:
            col = hit[0][3] if hit else 6
            row = [round(x, 1), round(y, 1), round(z, 1), round(yaw),
                   mb["w"], mb["h"], mb["d"], col, mb["cx"], mb["cy"], mb["cz"]]
            if mesh_name:
                row.append(mesh_name)
                name_set.add(mesh_name)
                nmesh += 1
            rows.append(row)
            nmeas += 1
            if hit: counts[hit[1]] += 1
            continue

        if has_mesh and not hit:
            # Entity has mesh geometry but no category match -- use mesh bounding dims
            mi = mesh_info[ent_key]
            col = 6  # prop color
            row = [round(x, 1), round(y, 1), round(z, 1), round(yaw),
                   mi[3], mi[4], mi[5], col, mi[0], mi[1], mi[2], mesh_name]
            name_set.add(mesh_name)
            nmesh += 1
            rows.append(row)
            continue

        (w, h, d, col), ci = hit
        m = DIM_RE.search(low)
        if m:
            w, d = float(m.group(1)), float(m.group(2))
        row = [round(x, 1), round(y, 1), round(z, 1), round(yaw), w, h, d, col]
        if mesh_name:
            mi = mesh_info[ent_key]
            row.extend([mi[0], mi[1], mi[2], mesh_name])
            name_set.add(mesh_name)
            nmesh += 1
        rows.append(row)
        counts[ci] += 1
    print("[buildings] %d placements use MEASURED mesh bounds" % nmeas)
    print("[buildings] %d placements have mesh geometry (%d unique entities)" % (nmesh, len(name_set)))

    name_list = sorted(name_set)
    name_to_idx = {n: i for i, n in enumerate(name_list)}
    for row in rows:
        if len(row) >= 12 and isinstance(row[-1], str):
            row[-1] = name_to_idx[row[-1]]

    OUT.write_text(
        "// GENERATED by tools/gen_buildings.py from layers_static placements (extracted from vz.wad by the\n"
        "// Mercenaries-Fan-Build notes-on-the-released-game tooling). %d structures.\n"
        "// [x,y,z,yawDeg,w,h,d,colour,cx?,cy?,cz?,meshIdx?]; meshIdx indexes MERCS_MESH_NAMES.\n"
        "window.MERCS_MESH_NAMES = %s;\n"
        "window.MERCS_BUILDINGS = %s;\n" % (len(rows),
                                             json.dumps(name_list, separators=(",", ":")),
                                             json.dumps(rows, separators=(",", ":"))),
        encoding="ascii")
    kb = OUT.stat().st_size // 1024
    print("[buildings] %d structures -> %s (%d KB)" % (len(rows), OUT, kb))
    for i, (label, _, _) in enumerate(CATS):
        print("   %-9s %d" % (label, counts[i]))


if __name__ == "__main__":
    raise SystemExit(main())
