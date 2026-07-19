#!/usr/bin/env python3
"""measure_meshes.py -- extract REAL mesh AABBs (metres -- confirmed) for every placement entity we can.

Attribution chain (all data from the Mercenaries-Fan-Build tooling + their docs/data ASET name tables):
  placement entity name  ->  aset_export.csv model row (pandemic hash + owning block)
  ->  sges_decompress that block  ->  mesh_extractor --per-submesh-obj  ->  submeshes/index.json
  ->  group submeshes by model_hash  ->  union of decoded_bbox (+world_translation)  ->  per-model AABB.

Covers ~590 of 982 static entities (~37k of 53k placements) across ~281 blocks. Results merge into
src/data/measured_bounds.json, which gen_buildings.py prefers over category estimates.

Run:  python tools/measure_meshes.py [--limit N]     (full run extracts ~281 blocks, ~10-30 min)
"""
import csv, json, subprocess, sys, tempfile, pathlib, argparse
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
FAN = pathlib.Path(r"C:\Users\logan\source\repos\notes-on-the-released-game")
FFCS = FAN / "output" / "extracted" / "ffcs_vz"
PLACEMENTS = FAN / "output" / "placements" / "layers_static.json"
ASET_CSV = FAN / "docs" / "data" / "aset_export.csv"
OUT = ROOT / "src" / "data" / "measured_bounds.json"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="only process the first N blocks (smoke test)")
    args = ap.parse_args()

    # entity names we actually place
    doc = json.loads(PLACEMENTS.read_text(encoding="utf-8"))
    pl = doc if isinstance(doc, list) else doc.get("placements", [])
    ents = {(p.get("entity_name") or "").lstrip("_").lower()
            for p in pl if (p.get("entity_name") or "").startswith("_")}

    # ASET model rows: name -> (hash, block_index)
    by_block = defaultdict(list)     # block_index -> [(hash_int, entity_name), ...]
    matched = 0
    for r in csv.DictReader(open(ASET_CSV, encoding="utf-8")):
        if r["type_name"] != "model" or not r["name"]:
            continue
        name = r["name"].lower()
        if name in ents:
            by_block[int(r["block_index"])].append((int(r["asset_hash"], 16), name))
            matched += 1
    blocks = sorted(by_block)
    if args.limit:
        blocks = blocks[:args.limit]
    print("[measure] %d entities matched via ASET across %d blocks%s"
          % (matched, len(by_block), " (limited to %d)" % args.limit if args.limit else ""))

    out = json.loads(OUT.read_text()) if OUT.is_file() else {}
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="m2measure"))
    done_models = 0
    for bi, blkidx in enumerate(blocks):
        want = {h: n for h, n in by_block[blkidx]}
        blk = tmp / ("b%d.bin" % blkidx)
        objdir = tmp / ("b%d" % blkidx)
        try:
            r = subprocess.run([sys.executable, str(FAN / "tools" / "sges_decompress.py"),
                                "--data-bin", str(FFCS / "data.bin"), "--paths", str(FFCS / "paths.txt"),
                                "--index", str(blkidx), "--out", str(blk)],
                               capture_output=True, text=True, cwd=FAN, timeout=300)
            if r.returncode != 0 or not blk.is_file():
                print("  !! decompress failed for block %d" % blkidx); continue
            objdir.mkdir(exist_ok=True)
            r = subprocess.run([sys.executable, str(FAN / "tools" / "mesh_extractor.py"),
                                str(blk), "--out", str(objdir / "m.obj"), "--indices", "--per-submesh-obj"],
                               capture_output=True, text=True, cwd=FAN, timeout=600)
            idxf = objdir / "submeshes" / "index.json"
            if not idxf.is_file():
                print("  !! no submesh index for block %d" % blkidx); continue
            subs = json.loads(idxf.read_text())
        except Exception as e:
            print("  !! block %d: %s" % (blkidx, e)); continue

        # Blocks contain LOD dupes + DAMAGE-STATE variants of each model, some offset to the side -- a blind
        # union inflates the bbox with wrecked copies. damage_state semantics (verified on concretebarrier01):
        #   "shared"      base pieces of the pristine model     -> INCLUDE
        #   "switch_N_0"  pristine state of a damage switch     -> INCLUDE
        #   "switch_N_1+" damaged/destroyed variant pieces      -> exclude
        #   None          loose debris chunks                   -> exclude (fallback only)
        # LOD duplicates share the same bbox, so a union across included pieces is exact.
        def pristine(s):
            ds = s.get("damage_state")
            if ds == "shared":
                return True
            if isinstance(ds, str) and ds.startswith("switch_") and ds.endswith("_0"):
                return True
            return False
        prim = {}                               # hash -> [(lo3, hi3, verts), ...]  (pristine pieces)
        fall = {}                               # hash -> [(lo3, hi3, verts), ...]  (anything, fallback)
        for s in subs:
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
            rec = (lo, hi, int(s.get("vertices") or 0))
            if pristine(s):
                prim.setdefault(h, []).append(rec)
            fall.setdefault(h, []).append(rec)

        # a block can hold MULTIPLE PLACED INSTANCES of a model within its assembled scene -- unioning
        # across instances spans the gaps between them. Cluster pieces spatially (union-find, boxes
        # touching within 2u are one instance) and take the heaviest cluster as THE model.
        def cluster_box(recs):
            EPS = 6.0
            parent = list(range(len(recs)))
            def find(a):
                while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
                return a
            def touch(a, b):
                for k in range(3):
                    if recs[a][0][k] - EPS > recs[b][1][k] or recs[b][0][k] - EPS > recs[a][1][k]:
                        return False
                return True
            for i in range(len(recs)):
                for j in range(i + 1, len(recs)):
                    if find(i) != find(j) and touch(i, j):
                        parent[find(i)] = find(j)
            clusters = {}
            for i in range(len(recs)):
                clusters.setdefault(find(i), []).append(recs[i])
            best = max(clusters.values(), key=lambda c: sum(r[2] for r in c))
            lo = [min(r[0][k] for r in best) for k in range(3)]
            hi = [max(r[1][k] for r in best) for k in range(3)]
            return lo, hi
        boxes = {}
        for h in set(prim) | set(fall):
            boxes[h] = cluster_box(prim.get(h) or fall[h])
        for h, (lo, hi) in boxes.items():
            name = want[h]
            w, ht, d = hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]
            if w <= 0.01 or d <= 0.01:
                continue
            out[name] = {"w": round(w, 2), "h": round(ht, 2), "d": round(d, 2),
                         "cx": round((lo[0] + hi[0]) / 2, 2), "cy": round((lo[1] + hi[1]) / 2, 2),
                         "cz": round((lo[2] + hi[2]) / 2, 2), "src": "aset"}
            done_models += 1
        blk.unlink(missing_ok=True)
        if (bi + 1) % 20 == 0:
            print("  ... %d/%d blocks, %d models measured" % (bi + 1, len(blocks), done_models))

    OUT.write_text(json.dumps(out, indent=1, sort_keys=True) + "\n", encoding="ascii")
    print("[measure] wrote %s (%d total entries, +%d from ASET pass)" % (OUT, len(out), done_models))


if __name__ == "__main__":
    raise SystemExit(main())
