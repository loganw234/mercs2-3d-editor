#!/usr/bin/env python3
"""build.py -- merge src/ into ONE standalone dist/index.html (same model as mercs2-webmap).

Inlines Three.js + OrbitControls, the vendored ess-bridge, the terrain tensor + map texture, our CSS, and
every app/*.js. The one file works off disk (file://), hosted, or served by the lua-bridge at
http://127.0.0.1:27050/.   Run:  python build.py
"""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src"


def guard(s):
    return s.replace("</script", "<\\/script").replace("</style", "<\\/style")


def read(*parts):
    return (SRC.joinpath(*parts)).read_text(encoding="utf-8")


def main():
    html = read("index.html")
    meshes_path = SRC / "data" / "meshes.js"
    meshes = meshes_path.read_text(encoding="utf-8") if meshes_path.is_file() else ""
    c3_groups_path = SRC / "data" / "c3_groups.js"
    c3_groups = c3_groups_path.read_text(encoding="utf-8") if c3_groups_path.is_file() else ""
    data = (read("data", "terrain.js") + "\n" + read("data", "map-image.js") + "\n"
            + read("data", "templates.js") + "\n" + read("data", "buildings.js")
            + ("\n" + meshes if meshes else "")
            + ("\n" + c3_groups if c3_groups else ""))
    app_files = sorted((SRC / "app").glob("*.js"))
    app = "\n".join("/* ==== %s ==== */\n%s" % (p.name, p.read_text(encoding="utf-8")) for p in app_files)

    html = (html
            .replace("/*__CSS__*/", guard(read("styles.css")))
            .replace("/*__THREE__*/", guard(read("lib", "three.min.js")))
            .replace("/*__ORBIT__*/", guard(read("lib", "OrbitControls.js")))
            .replace("/*__TCTRL__*/", guard(read("lib", "TransformControls.js")))
            .replace("/*__BRIDGE__*/", guard(read("lib", "ess-bridge.js")))
            .replace("/*__DATA__*/", guard(data))
            .replace("/*__APP__*/", guard(app)))

    out = ROOT / "dist" / "index.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(html, encoding="utf-8")
    print("[build] wrote %s (%d KB, %d app modules)" % (out, out.stat().st_size // 1024, len(app_files)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
