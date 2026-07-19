#!/usr/bin/env python3
"""measure_meshes.py -- extract REAL mesh AABBs for every placement entity that has a named mesh block.

EXPERIMENT (Logan's hypothesis): the decoded mesh units ARE metres -- a 3.3u "wall" is player-plus height,
and kit names like 16x16 are family labels, not sizes. This measures every named piece block that matches a
layers_static entity name (26 as of the first run, ~1.1k placements incl. village_fencewood01, apartments,
barracks, walls, barriers) and writes src/data/measured_bounds.json for gen_buildings.py to consume.

Pipeline per entity (all from the Mercenaries-Fan-Build tooling, run against the local vz.wad extraction):
  sges_decompress --index N  ->  block.bin  ->  mesh_extractor -> OBJ  ->  AABB + pivot offset.

Run:  python tools/measure_meshes.py          (needs the notes-on-the-released-game extraction set up)
"""
import json, re, subprocess, sys, tempfile, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
FAN = pathlib.Path(r"C:\Users\logan\source\repos\notes-on-the-released-game")
FFCS = FAN / "output" / "extracted" / "ffcs_vz"
PLACEMENTS = FAN / "output" / "placements" / "layers_static.json"
OUT = ROOT / "src" / "data" / "measured_bounds.json"


def main():
    lines = (FFCS / "paths.txt").read_text().splitlines()
    variants = {}                                # piece -> [(q, index), ...] best-first
    for i, ln in enumerate(lines):
        m = re.match(r"blocks.VZ.(.+)_P(\d+)_Q(\d+)\.block$", ln.strip())
        if not m:
            continue
        piece, q = m.group(1).split("-")[-1].lower(), int(m.group(3))
        variants.setdefault(piece, []).append((q, i))
    best = {p: sorted(v, reverse=True) for p, v in variants.items()}

    doc = json.loads(PLACEMENTS.read_text(encoding="utf-8"))
    pl = doc if isinstance(doc, list) else doc.get("placements", [])
    ents = sorted({(p.get("entity_name") or "").lstrip("_").lower()
                   for p in pl if (p.get("entity_name") or "").startswith("_")})
    matches = [(e, best[e]) for e in ents if e in best]
    print("[measure] %d measurable entities" % len(matches))

    tmp = pathlib.Path(tempfile.mkdtemp(prefix="m2measure"))
    out = {}
    for ent, vlist in matches:
        lo = hi = None; n = 0
        for q, idx in vlist:                     # try highest quality first, fall back down the LODs
            blk = tmp / ("%s_q%d.bin" % (ent, q))
            obj = tmp / ("%s_q%d.obj" % (ent, q))
            r = subprocess.run([sys.executable, str(FAN / "tools" / "sges_decompress.py"),
                                "--data-bin", str(FFCS / "data.bin"), "--paths", str(FFCS / "paths.txt"),
                                "--index", str(idx), "--out", str(blk)],
                               capture_output=True, text=True, cwd=FAN)
            if r.returncode != 0 or not blk.is_file():
                continue
            r = subprocess.run([sys.executable, str(FAN / "tools" / "mesh_extractor.py"),
                                str(blk), "--out", str(obj), "--indices"],
                               capture_output=True, text=True, cwd=FAN)
            if r.returncode != 0 or not obj.is_file():
                continue
            lo = [1e9] * 3; hi = [-1e9] * 3; n = 0
            for line in open(obj):
                if line.startswith("v "):
                    p = line.split()
                    for k in range(3):
                        v = float(p[k + 1])
                        if v < lo[k]: lo[k] = v
                        if v > hi[k]: hi[k] = v
                    n += 1
            if n:
                break
        if not n:
            print("  !! no geometry in any variant:", ent); continue
        w, h, d = (hi[0] - lo[0]), (hi[1] - lo[1]), (hi[2] - lo[2])
        # centre offset relative to the placement origin (pivot-aware rendering)
        cx, cy, cz = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2
        out[ent] = {"w": round(w, 2), "h": round(h, 2), "d": round(d, 2),
                    "cx": round(cx, 2), "cy": round(cy, 2), "cz": round(cz, 2), "verts": n}
        print("  %-32s %6.2f x %5.2f x %6.2f  (centre %+.1f,%+.1f,%+.1f, %d verts)"
              % (ent, w, h, d, cx, cy, cz, n))

    OUT.write_text(json.dumps(out, indent=1) + "\n", encoding="ascii")
    print("[measure] wrote %s (%d entries)" % (OUT, len(out)))


if __name__ == "__main__":
    raise SystemExit(main())
