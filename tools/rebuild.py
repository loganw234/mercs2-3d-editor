#!/usr/bin/env python3
"""rebuild.py -- Full pipeline: pack cached meshes -> gen buildings -> build HTML.

Run anytime to rebuild the editor with whatever's in cache/ so far.
Safe to run while extract_cache.py is still populating the cache.

Run:  python tools/rebuild.py [--max-verts N] [--filter REGEX] [--exclude REGEX]
"""
import subprocess, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
TOOLS = ROOT / "tools"


def run(label, cmd):
    print(f"\n{'='*60}\n[rebuild] {label}\n{'='*60}", flush=True)
    r = subprocess.run(cmd, cwd=str(ROOT))
    if r.returncode != 0:
        print(f"[rebuild] FAILED: {label}")
        sys.exit(1)


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-verts", type=int, default=65535)
    ap.add_argument("--filter", type=str, default=None)
    ap.add_argument("--exclude", type=str, default=None)
    args = ap.parse_args()

    # Step 1: pack meshes from cache (includes c3 buildings for alignment tool)
    pack_cmd = [sys.executable, str(TOOLS / "pack_meshes.py"),
                "--max-verts", str(args.max_verts), "--placed-only", "--c3-buildings"]
    if args.filter:
        pack_cmd += ["--filter", args.filter]
    if args.exclude:
        pack_cmd += ["--exclude", args.exclude]
    run("Pack meshes from cache", pack_cmd)

    # Step 2: generate c3 groups data (for alignment tool)
    run("Generate c3 groups", [sys.executable, str(TOOLS / "gen_c3_groups.py")])

    # Step 3: generate buildings.js (layers_static + c3 placements)
    run("Generate buildings", [sys.executable, str(TOOLS / "gen_buildings.py")])

    # Step 4: build final HTML
    run("Build dist/index.html", [sys.executable, str(ROOT / "build.py")])

    print(f"\n{'='*60}")
    print("[rebuild] Done! Open dist/index.html")
    print(f"{'='*60}")


if __name__ == "__main__":
    raise SystemExit(main())
