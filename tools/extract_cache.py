#!/usr/bin/env python3
"""extract_cache.py -- Phase 1: Extract ALL model geometry from vz.wad to a persistent cache.

Decompresses each WAD block, runs mesh_extractor, and saves per-entity mesh data (vertices,
faces, metadata) as compact binary files in cache/. Skips entities that are already cached.

This runs ONCE (or resumes from where it left off). Then use pack_meshes.py to build
meshes.js with whatever filters are needed -- instantly, no re-extraction.

Cache format per entity: cache/{name}.bin
  Header: 4 bytes nVerts (uint32) + 4 bytes nFaces (uint32)
  Then: nVerts * 12 bytes (3x float32 xyz) + nFaces * 12 bytes (3x uint32 abc)
  Metadata: cache/{name}.json {cx, cy, cz, w, h, d, block_index, block_path}

Run:  python tools/extract_cache.py [--limit N]
"""
import csv, json, struct, subprocess, sys, tempfile, pathlib, argparse, re, shutil
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
FAN = pathlib.Path(r"C:\Users\logan\source\repos\notes-on-the-released-game")
FFCS = FAN / "output" / "extracted" / "ffcs_vz"
PLACEMENTS = FAN / "output" / "placements" / "layers_static.json"
ASET_CSV = FAN / "docs" / "data" / "aset_export.csv"
CACHE = ROOT / "cache"


def parse_obj(path):
    positions = []
    faces = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith("v ") and not line.startswith("vn") and not line.startswith("vt"):
            p = line.split()
            positions.append((float(p[1]), float(p[2]), float(p[3])))
        elif line.startswith("f "):
            parts = line.split()[1:]
            if len(parts) >= 3:
                corners = [int(tok.split("/")[0]) - 1 for tok in parts[:3]]
                faces.append(tuple(corners))
    return positions, faces


def is_pristine(s):
    ds = s.get("damage_state")
    if ds == "shared" or ds is None:
        return True
    if isinstance(ds, str) and ds.startswith("switch_") and ds.endswith("_0"):
        return True
    return False


def is_damaged(s):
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


def safe_filename(name):
    return name.replace("\\", "_").replace("/", "_").replace(":", "_").replace("*", "_")


def save_entity(name, positions, faces, cx, cy, cz, w, h, d, block_index, block_path):
    fname = safe_filename(name)
    bin_path = CACHE / (fname + ".bin")
    meta_path = CACHE / (fname + ".json")

    nv = len(positions)
    nf = len(faces)
    with open(bin_path, "wb") as f:
        f.write(struct.pack("<II", nv, nf))
        for x, y, z in positions:
            f.write(struct.pack("<fff", x, y, z))
        for a, b, c in faces:
            f.write(struct.pack("<III", a, b, c))

    meta_path.write_text(json.dumps({
        "name": name,
        "cx": cx, "cy": cy, "cz": cz,
        "w": w, "h": h, "d": d,
        "verts": nv, "faces": nf,
        "block_index": block_index,
        "block_path": block_path,
    }, separators=(",", ":")), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="only process the first N blocks")
    ap.add_argument("--force", action="store_true", help="re-extract even if cached")
    args = ap.parse_args()

    CACHE.mkdir(exist_ok=True)

    # Collect ALL model entries from ASET
    doc = json.loads(PLACEMENTS.read_text(encoding="utf-8"))
    pl = doc if isinstance(doc, list) else doc.get("placements", [])
    ents = {(p.get("entity_name") or "").lstrip("_").lower()
            for p in pl if (p.get("entity_name") or "").startswith("_")}

    block_paths = {}
    for i, line in enumerate((FFCS / "paths.txt").read_text().splitlines()):
        block_paths[i] = line.strip()

    by_block = defaultdict(list)
    all_names = set()
    for r in csv.DictReader(open(ASET_CSV, encoding="utf-8")):
        if r["type_name"] != "model" or not r["name"]:
            continue
        name = r["name"].lower()
        bi = int(r["block_index"])
        by_block[bi].append((int(r["asset_hash"], 16), name))
        all_names.add(name)

    # Skip already-cached entities (unless --force)
    if not args.force:
        cached = {p.stem for p in CACHE.glob("*.bin")}
        skip_names = {n for n in all_names if safe_filename(n) in cached}
        if skip_names:
            print("[cache] %d entities already cached, skipping" % len(skip_names))
    else:
        skip_names = set()

    blocks = sorted(by_block)
    if args.limit:
        blocks = blocks[:args.limit]
    print("[cache] %d total model entities across %d blocks"
          % (len(all_names), len(by_block)), flush=True)

    tmp = pathlib.Path(tempfile.mkdtemp(prefix="m2cache"))
    extracted = 0
    skipped_uint16 = 0
    failed_blocks = 0
    lod_filtered = 0

    for bi, blkidx in enumerate(blocks):
        want = {h: n for h, n in by_block[blkidx]}
        # Skip block entirely if all its models are already cached
        if not args.force and all(n in skip_names for _, n in by_block[blkidx]):
            continue

        blk = tmp / ("b%d.bin" % blkidx)
        objdir = tmp / ("b%d" % blkidx)
        try:
            r = subprocess.run([sys.executable, str(FAN / "tools" / "sges_decompress.py"),
                                "--data-bin", str(FFCS / "data.bin"), "--paths", str(FFCS / "paths.txt"),
                                "--index", str(blkidx), "--out", str(blk)],
                               capture_output=True, text=True, cwd=str(FAN), timeout=120)
            if r.returncode != 0 or not blk.is_file():
                failed_blocks += 1
                continue
            objdir.mkdir(exist_ok=True)
            r = subprocess.run([sys.executable, str(FAN / "tools" / "mesh_extractor.py"),
                                str(blk), "--out", str(objdir / "m.obj"), "--indices", "--per-submesh-obj"],
                               capture_output=True, text=True, cwd=str(FAN), timeout=300)
            idxf = objdir / "submeshes" / "index.json"
            if not idxf.is_file():
                failed_blocks += 1
                continue
            subs = json.loads(idxf.read_text())
        except Exception as e:
            failed_blocks += 1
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
            if name in skip_names:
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

            lo = [min(p[k] for p in positions) for k in range(3)]
            hi = [max(p[k] for p in positions) for k in range(3)]
            cx = (lo[0] + hi[0]) / 2
            cy = (lo[1] + hi[1]) / 2
            cz = (lo[2] + hi[2]) / 2
            centered = [(p[0] - cx, p[1] - cy, p[2] - cz) for p in positions]
            w = round(hi[0] - lo[0], 2)
            ht = round(hi[1] - lo[1], 2)
            d = round(hi[2] - lo[2], 2)

            save_entity(name, centered, faces,
                        round(cx, 2), round(cy, 2), round(cz, 2), w, ht, d,
                        blkidx, block_paths.get(blkidx, ""))
            extracted += 1

        # Cleanup block temp files
        blk.unlink(missing_ok=True)
        if objdir.is_dir():
            shutil.rmtree(objdir, ignore_errors=True)

        if (bi + 1) % 20 == 0 or bi == len(blocks) - 1:
            total_cached = len(list(CACHE.glob("*.bin")))
            print("  ... %d/%d blocks, %d new extractions (%d total cached, %d failed)"
                  % (bi + 1, len(blocks), extracted, total_cached, failed_blocks), flush=True)

    total_cached = len(list(CACHE.glob("*.bin")))
    print("[cache] Done: %d new extractions, %d total cached entities, %d failed blocks, %d LOD dupes filtered"
          % (extracted, total_cached, failed_blocks, lod_filtered))

    # Cleanup temp dir
    shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
