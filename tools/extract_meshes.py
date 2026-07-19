#!/usr/bin/env python3
"""extract_meshes.py -- extract actual mesh geometry for the 3D editor.

Extends the measure_meshes.py pipeline: instead of just computing bounding boxes, reads the OBJ
vertex/face data from the submesh extraction and packs it into a compact base64 binary format
that Three.js can render directly as BufferGeometry + InstancedMesh.

Key improvements over v1:
  - LOD filtering: picks one LOD level per spatial group to avoid doubled geometry
  - Strict damage-state: never falls back to damaged variants
  - Includes w/h/d bounding dimensions in the idx for gen_buildings.py box fallback

With --all (default): also extracts c3 cell baked geometry (buildings, city props) and writes
c3_placements.json with synthetic placement entries (centroid = world position, yaw = 0).

Output: src/data/meshes.js containing window.MERCS_MESH_DATA:
  {
    v: "<base64 Float32Array of all positions [x,y,z,x,y,z,...]>",
    f: "<base64 Uint16Array of all face indices [a,b,c,a,b,c,...]>",
    idx: { "entity_name": [vOffset, vCount, fOffset, fCount, cx, cy, cz, w, h, d], ... }
  }

Run:  python tools/extract_meshes.py [--limit N] [--stats-only] [--no-c3]
"""
import base64, csv, json, struct, subprocess, sys, tempfile, pathlib, argparse, re
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
FAN = pathlib.Path(r"C:\Users\logan\source\repos\notes-on-the-released-game")
FFCS = FAN / "output" / "extracted" / "ffcs_vz"
PLACEMENTS = FAN / "output" / "placements" / "layers_static.json"
ASET_CSV = FAN / "docs" / "data" / "aset_export.csv"
OUT = ROOT / "src" / "data" / "meshes.js"
C3_OUT = ROOT / "src" / "data" / "c3_placements.json"


def parse_obj(path):
    """Minimal OBJ parser returning (positions, faces) only -- normals computed by Three.js."""
    positions = []
    faces = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith("v ") and not line.startswith("vn") and not line.startswith("vt"):
            p = line.split()
            positions.append((float(p[1]), float(p[2]), float(p[3])))
        elif line.startswith("f "):
            parts = line.split()[1:]
            if len(parts) >= 3:
                corners = []
                for tok in parts[:3]:
                    vi = int(tok.split("/")[0]) - 1
                    corners.append(vi)
                faces.append(tuple(corners))
    return positions, faces


def is_pristine(s):
    """Filter for intact/pristine submeshes only. Excludes damaged variants and loose debris."""
    ds = s.get("damage_state")
    if ds == "shared":
        return True
    if isinstance(ds, str) and ds.startswith("switch_") and ds.endswith("_0"):
        return True
    if ds is None:
        return True
    return False


def is_damaged(s):
    """Detect damaged variant submeshes (switch_N_1+)."""
    ds = s.get("damage_state")
    if isinstance(ds, str) and ds.startswith("switch_"):
        parts = ds.rsplit("_", 1)
        if len(parts) == 2:
            try:
                return int(parts[1]) > 0
            except ValueError:
                pass
    return False


def cluster_and_select(recs):
    """Spatial clustering (union-find, 6u epsilon). Returns the heaviest cluster's records."""
    EPS = 6.0
    parent = list(range(len(recs)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for i in range(len(recs)):
        for j in range(i + 1, len(recs)):
            if find(i) == find(j):
                continue
            touch = True
            for k in range(3):
                if recs[i]["lo"][k] - EPS > recs[j]["hi"][k] or recs[j]["lo"][k] - EPS > recs[i]["hi"][k]:
                    touch = False
                    break
            if touch:
                parent[find(i)] = find(j)

    clusters = defaultdict(list)
    for i in range(len(recs)):
        clusters[find(i)].append(recs[i])
    return max(clusters.values(), key=lambda c: sum(r.get("verts", 0) for r in c))


def filter_lod(cluster):
    """Within a spatial cluster, pick one LOD level per lod_group to avoid doubled geometry.

    Within a lod_group, submeshes sharing the same mesh_group_id are co-rendered passes (both
    needed). Different mesh_group_ids are LOD alternatives -- pick the one with the most vertices
    (highest detail).
    """
    by_lg = defaultdict(list)
    for r in cluster:
        by_lg[r.get("lod_group")].append(r)

    selected = []
    for lg, group in by_lg.items():
        if lg is None:
            selected.extend(group)
            continue
        by_mgid = defaultdict(list)
        for r in group:
            by_mgid[r.get("mesh_group_id", 0)].append(r)
        if len(by_mgid) <= 1:
            selected.extend(group)
            continue
        best = max(by_mgid, key=lambda k: sum(r["verts"] for r in by_mgid[k]))
        selected.extend(by_mgid[best])
    return selected


def merge_submesh_objs(sub_dir, selected_indices, index_entries):
    """Read and merge OBJ files for selected submesh indices. Returns (positions, faces)."""
    all_pos = []
    all_faces = []
    for si in selected_indices:
        ent = index_entries[si]
        obj_file = sub_dir / str(ent.get("file", f"{si:04d}.obj"))
        if not obj_file.is_file():
            continue
        pos, faces = parse_obj(obj_file)
        if not pos or not faces:
            continue
        offset = len(all_pos)
        all_pos.extend(pos)
        all_faces.extend((a + offset, b + offset, c + offset) for a, b, c in faces)
    return all_pos, all_faces


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="only process the first N blocks")
    ap.add_argument("--stats-only", action="store_true", help="print stats without writing output")
    ap.add_argument("--no-c3", action="store_true", help="skip c3 cell blocks (named-block models only)")
    ap.add_argument("--c3-all", action="store_true", help="include ALL c3 models (default: buildings only)")
    args = ap.parse_args()

    doc = json.loads(PLACEMENTS.read_text(encoding="utf-8"))
    pl = doc if isinstance(doc, list) else doc.get("placements", [])
    ents = {(p.get("entity_name") or "").lstrip("_").lower()
            for p in pl if (p.get("entity_name") or "").startswith("_")}

    paths_file = FFCS / "paths.txt"
    block_paths = {}
    if paths_file.is_file():
        for i, line in enumerate(paths_file.read_text().splitlines()):
            block_paths[i] = line.strip()
    c3_block_set = {i for i, p in block_paths.items() if re.search(r'c3\d{4}', p.lower())}

    # c3 cell grid constants (from mercs2_c3_grid.py)
    WORLD_MIN = -3900.0
    CELL_SIZE = 77.5  # (3850 - (-3900)) / 100
    CELL_ID_BASE = 30001
    GRID_COLS = 100
    C3_RE = re.compile(r'c3(\d{4})', re.IGNORECASE)

    def cell_center(block_path):
        """Compute world (x, z) center for the first c3 cell ID in a block path."""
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

    C3_BLD_RE = re.compile(r'bld|build|house|shop|store|office|mall|hotel|apart|church|'
                           r'tower|factory|warehouse|hangar|barrack|bunker|stadium|bank|'
                           r'skyscraper|highrise|shack|favela|villa|condo|station',
                           re.IGNORECASE)

    by_block = defaultdict(list)
    c3_names = set()
    c3_cell_positions = {}  # model_name -> (cell_center_x, cell_center_z)
    matched = 0
    for r in csv.DictReader(open(ASET_CSV, encoding="utf-8")):
        if r["type_name"] != "model" or not r["name"]:
            continue
        name = r["name"].lower()
        bi = int(r["block_index"])
        is_c3 = bi in c3_block_set
        if is_c3 and args.no_c3:
            continue
        if is_c3 and name not in ents and not args.c3_all and not C3_BLD_RE.search(name):
            continue
        if name in ents or is_c3:
            by_block[bi].append((int(r["asset_hash"], 16), name))
            if is_c3:
                c3_names.add(name)
                bp = block_paths.get(bi, "")
                cc = cell_center(bp)
                if cc:
                    c3_cell_positions[name] = cc
            matched += 1
    blocks = sorted(by_block)
    if args.limit:
        blocks = blocks[:args.limit]
    print("[extract] %d entities matched via ASET across %d blocks (%d c3 cell blocks)%s"
          % (matched, len(by_block), len([b for b in by_block if b in c3_block_set]),
             " (limited to %d)" % args.limit if args.limit else ""),
          flush=True)

    tmp = pathlib.Path(tempfile.mkdtemp(prefix="m2meshes"))
    meshes = {}  # entity_name -> (positions, faces, cx, cy, cz, w, h, d)
    total_verts = 0
    total_faces = 0
    lod_filtered = 0

    for bi, blkidx in enumerate(blocks):
        want = {h: n for h, n in by_block[blkidx]}
        blk = tmp / ("b%d.bin" % blkidx)
        objdir = tmp / ("b%d" % blkidx)
        try:
            r = subprocess.run([sys.executable, str(FAN / "tools" / "sges_decompress.py"),
                                "--data-bin", str(FFCS / "data.bin"), "--paths", str(FFCS / "paths.txt"),
                                "--index", str(blkidx), "--out", str(blk)],
                               capture_output=True, text=True, cwd=str(FAN), timeout=300)
            if r.returncode != 0 or not blk.is_file():
                print("  !! decompress failed for block %d" % blkidx)
                continue
            objdir.mkdir(exist_ok=True)
            r = subprocess.run([sys.executable, str(FAN / "tools" / "mesh_extractor.py"),
                                str(blk), "--out", str(objdir / "m.obj"), "--indices", "--per-submesh-obj"],
                               capture_output=True, text=True, cwd=str(FAN), timeout=600)
            idxf = objdir / "submeshes" / "index.json"
            if not idxf.is_file():
                print("  !! no submesh index for block %d" % blkidx)
                continue
            subs = json.loads(idxf.read_text())
        except Exception as e:
            print("  !! block %d: %s" % (blkidx, e))
            continue

        by_hash = defaultdict(list)
        for si, s in enumerate(subs):
            try:
                h = int(str(s.get("model_hash", "0")), 16)
            except ValueError:
                continue
            if h not in want:
                continue
            bb = s.get("decoded_bbox") or s.get("prmg_bbox")
            if not bb or len(bb) < 6:
                continue
            wt = s.get("world_translation") or [0.0, 0.0, 0.0]
            lo = [bb[0] + wt[0], bb[1] + wt[1], bb[2] + wt[2]]
            hi = [bb[3] + wt[0], bb[4] + wt[1], bb[5] + wt[2]]
            rec = {"lo": lo, "hi": hi, "verts": int(s.get("vertices") or 0),
                   "si": si, "hash": h,
                   "lod_group": s.get("lod_group"),
                   "mesh_group_id": s.get("mesh_group_id", 0)}
            if is_damaged(s):
                continue
            if is_pristine(s):
                by_hash[h].append(rec)

        for h, recs in by_hash.items():
            name = want[h]
            if name in meshes:
                continue

            cluster = cluster_and_select(recs)
            before = len(cluster)
            cluster = filter_lod(cluster)
            if len(cluster) < before:
                lod_filtered += before - len(cluster)

            selected = [r["si"] for r in cluster]
            positions, faces = merge_submesh_objs(objdir / "submeshes", selected, subs)
            if not positions or not faces:
                continue
            if len(positions) > 65535:
                print("  !! %s: %d verts exceeds Uint16 limit, skipping" % (name, len(positions)))
                continue

            lo = [min(p[k] for p in positions) for k in range(3)]
            hi = [max(p[k] for p in positions) for k in range(3)]
            cx = (lo[0] + hi[0]) / 2
            cy = (lo[1] + hi[1]) / 2
            cz = (lo[2] + hi[2]) / 2
            centered = [(p[0] - cx, p[1] - cy, p[2] - cz) for p in positions]
            w = round(hi[0] - lo[0], 2)
            ht = round(hi[1] - lo[1], 2)
            d = round(hi[2] - lo[2], 2)

            meshes[name] = (centered, faces, round(cx, 2), round(cy, 2), round(cz, 2), w, ht, d)
            total_verts += len(centered)
            total_faces += len(faces)

        blk.unlink(missing_ok=True)
        if (bi + 1) % 20 == 0 or bi == len(blocks) - 1:
            print("  ... %d/%d blocks, %d meshes (%dk verts, %dk faces)"
                  % (bi + 1, len(blocks), len(meshes), total_verts // 1000, total_faces // 1000),
                  flush=True)

    print("[extract] %d meshes extracted: %d total verts, %d total faces (%d LOD dupes filtered)"
          % (len(meshes), total_verts, total_faces, lod_filtered))

    raw_v = total_verts * 3 * 4
    raw_f = total_faces * 3 * 2
    b64_v = len(base64.b64encode(b"\x00" * raw_v))
    b64_f = len(base64.b64encode(b"\x00" * raw_f))
    print("[extract] estimated size: verts %.1f MB, faces %.1f MB, base64 total %.1f MB"
          % (raw_v / 1e6, raw_f / 1e6, (b64_v + b64_f) / 1e6))

    if args.stats_only:
        print("\nPer-entity stats (top 20 by vertex count):")
        by_size = sorted(meshes.items(), key=lambda x: -len(x[1][0]))
        for name, (pos, faces, cx, cy, cz, w, h, d) in by_size[:20]:
            print("  %6d verts  %6d faces  %s" % (len(pos), len(faces), name))
        return

    vbuf = bytearray()
    fbuf = bytearray()
    idx = {}
    v_offset = 0
    f_offset = 0
    for name in sorted(meshes):
        positions, faces, cx, cy, cz, w, ht, d = meshes[name]
        nv = len(positions)
        nf = len(faces)
        for x, y, z in positions:
            vbuf.extend(struct.pack("<fff", x, y, z))
        for a, b, c in faces:
            fbuf.extend(struct.pack("<HHH", a, b, c))
        idx[name] = [v_offset, nv, f_offset, nf, cx, cy, cz, w, ht, d]
        v_offset += nv
        f_offset += nf

    v_b64 = base64.b64encode(bytes(vbuf)).decode("ascii")
    f_b64 = base64.b64encode(bytes(fbuf)).decode("ascii")

    js = (
        "// GENERATED by tools/extract_meshes.py -- actual mesh geometry extracted from vz.wad.\n"
        "// %d entities, %d total verts, %d total faces.\n"
        "// v: base64 Float32Array [x,y,z,...], f: base64 Uint16Array [a,b,c,...]\n"
        "// idx entries: [vOffset, vCount, fOffset, fCount, cx, cy, cz, w, h, d]\n"
        "window.MERCS_MESH_DATA = {\n"
        ' v: "%s",\n'
        ' f: "%s",\n'
        " idx: %s\n"
        "};\n"
    ) % (len(meshes), total_verts, total_faces, v_b64, f_b64,
         json.dumps(idx, separators=(",", ":"), sort_keys=True))

    OUT.write_text(js, encoding="ascii")
    kb = OUT.stat().st_size // 1024
    print("[extract] wrote %s (%d KB)" % (OUT, kb))

    c3_placements = []
    for name in sorted(meshes):
        if name not in c3_cell_positions:
            continue
        cell_x, cell_z = c3_cell_positions[name]
        c3_placements.append({
            "entity_name": "_" + name,
            "position": {"x": round(cell_x, 2), "y": 0.0, "z": round(cell_z, 2)},
            "rotation_y_deg": 0.0,
        })
    if c3_placements:
        C3_OUT.write_text(json.dumps(c3_placements, separators=(",", ":"), indent=None),
                          encoding="utf-8")
        print("[extract] wrote %d c3 placements -> %s" % (len(c3_placements), C3_OUT))


if __name__ == "__main__":
    raise SystemExit(main())
