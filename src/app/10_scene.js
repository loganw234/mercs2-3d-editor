/* 10_scene.js -- Three.js scene: renderer, orbit camera, lights, and the REAL terrain built from the
 * GroundStream tensor (window.MERCS_HEIGHTMAP, same dense Int16 format the webmap uses) with the calibrated
 * map jpg draped over it. Scene x = -world x (matches the map view); ED.groundAt queries the tensor. */
(function () {
  "use strict";
  var ED = window.ED;
  var SENTINEL = -32768;

  var HM = null, hts = null;
  function b64bytes(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }

  function cellH(ix, iz) {
    if (ix < 0 || iz < 0 || ix >= HM.w || iz >= HM.h) return null;
    var q = hts[iz * HM.w + ix];
    return q === SENTINEL ? null : q / 10;
  }
  // bilinear ground height in WORLD coords (null-safe; sea level where unscanned)
  ED.groundAt = function (wx, wz) {
    if (!HM) return ED.SEA;
    var c = HM.cell, fx = wx / c - 0.5, fz = wz / c - 0.5;
    var x0 = Math.floor(fx) - HM.ox, z0 = Math.floor(fz) - HM.oz, tx = fx - Math.floor(fx), tz = fz - Math.floor(fz);
    var sw = 0, sv = 0;
    function acc(h, w2) { if (h != null) { sw += w2; sv += h * w2; } }
    acc(cellH(x0, z0), (1 - tx) * (1 - tz)); acc(cellH(x0 + 1, z0), tx * (1 - tz));
    acc(cellH(x0, z0 + 1), (1 - tx) * tz); acc(cellH(x0 + 1, z0 + 1), tx * tz);
    return sw > 0 ? sv / sw : ED.SEA;
  };

  ED.initScene = function () {
    var el = document.getElementById("viewport");
    var scene = ED.scene = new THREE.Scene();
    // gradient sky (screen-space vertical wash) + matching atmospheric fog so the horizon isn't a void
    var sky = document.createElement("canvas"); sky.width = 2; sky.height = 512;
    var sctx2 = sky.getContext("2d");
    var grad = sctx2.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, "#0d1830"); grad.addColorStop(0.45, "#2c4368");
    grad.addColorStop(0.62, "#8ea6c4"); grad.addColorStop(0.7, "#5c748f"); grad.addColorStop(1.0, "#131a26");
    sctx2.fillStyle = grad; sctx2.fillRect(0, 0, 2, 512);
    scene.background = new THREE.CanvasTexture(sky);
    scene.fog = new THREE.Fog(0x8ea6c4, 5000, 14000);

    var camera = ED.camera = new THREE.PerspectiveCamera(55, el.clientWidth / el.clientHeight, 1, 20000);
    camera.position.set(500, 900, 2000);

    var renderer = ED.renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);

    var controls = ED.controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.target.set(500, 0, 2600);           // near the refinery demo area
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.enableDamping = true; controls.dampingFactor = 0.12;
    controls.enableZoom = false;                 // replaced by zoom-to-cursor below

    // ---- zoom-to-cursor: wheel dollies the camera TOWARD the ground point under the pointer ----
    var zray = new THREE.Raycaster(), zmouse = new THREE.Vector2();
    function groundUnderCursor(ev) {
      if (!ED.terrain) return null;
      var r = el.getBoundingClientRect();
      zmouse.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
      zmouse.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
      zray.setFromCamera(zmouse, camera);
      var hit = zray.intersectObject(ED.terrain, false);
      return hit.length ? hit[0].point : null;
    }
    renderer.domElement.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var pivot = groundUnderCursor(ev) || controls.target;
      var s = Math.pow(0.90, -ev.deltaY / 100);            // wheel up = closer
      var minD = 6;
      var camD = camera.position.distanceTo(pivot);
      if (camD * s < minD && s < 1) s = minD / camD;
      camera.position.lerpVectors(pivot, camera.position, s);
      controls.target.lerpVectors(pivot, controls.target, s);
    }, { passive: false });

    // ---- WASD flight (Shift = fast, Space/C = up/down); speed scales with view distance ----
    var keys = {};
    window.addEventListener("keydown", function (e) { if (!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) keys[e.code] = true; });
    window.addEventListener("keyup", function (e) { delete keys[e.code]; });
    var lastT = performance.now();
    ED.on("frame", function () {
      var now = performance.now(), dt = Math.min((now - lastT) / 1000, 0.1); lastT = now;
      var any = keys.KeyW || keys.KeyA || keys.KeyS || keys.KeyD || keys.Space || keys.KeyC;
      if (!any) return;
      var speed = Math.max(40, camera.position.distanceTo(controls.target)) * (keys.ShiftLeft || keys.ShiftRight ? 3.2 : 0.9) * dt;
      var fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
      var right = new THREE.Vector3(fwd.z, 0, -fwd.x);
      var mv = new THREE.Vector3();
      if (keys.KeyW) mv.add(fwd); if (keys.KeyS) mv.sub(fwd);
      if (keys.KeyD) mv.sub(right); if (keys.KeyA) mv.add(right);
      if (keys.Space) mv.y += 1; if (keys.KeyC) mv.y -= 1;
      mv.multiplyScalar(speed);
      camera.position.add(mv); controls.target.add(mv);
    });

    scene.add(new THREE.AmbientLight(0x8899aa, 0.75));
    var sun = new THREE.DirectionalLight(0xfff2d9, 0.9);
    sun.position.set(-1500, 2200, -1500);        // NW-ish, matches the map hillshade
    scene.add(sun);

    buildTerrain();
    buildSea();

    window.addEventListener("resize", function () {
      camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    });

    var frames = 0, last = performance.now();
    (function loop() {
      requestAnimationFrame(loop);
      controls.update();
      ED.emit("frame");
      renderer.render(scene, camera);
      frames++;
      var now = performance.now();
      if (now - last > 1000) {
        var f = document.getElementById("fpsLine"); if (f) f.textContent = frames + " fps";
        frames = 0; last = now;
      }
    })();
  };

  function buildTerrain() {
    HM = window.MERCS_HEIGHTMAP || null;
    if (!HM) return;
    hts = new Int16Array(b64bytes(HM.heightsB64).buffer);
    var step = 2;                                 // 2 cells per vertex = ~250x250 grid, smooth to orbit
    var xs = [], zs = [];
    for (var i = 0; i < HM.w; i += step) xs.push(i);
    for (var j = 0; j < HM.h; j += step) zs.push(j);
    if (xs[xs.length - 1] !== HM.w - 1) xs.push(HM.w - 1);
    if (zs[zs.length - 1] !== HM.h - 1) zs.push(HM.h - 1);
    var nx = xs.length, nz = zs.length, c = HM.cell;

    var pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
    // texture is GRID-ALIGNED (we bake it ourselves below): u = ix across the tensor, v = iz bottom-up
    var k = 0, ku = 0;
    for (var r = 0; r < nz; r++) {
      for (var q2 = 0; q2 < nx; q2++) {
        var ix = xs[q2], iz = zs[r];
        var wx = (HM.ox + ix + 0.5) * c, wz = (HM.oz + iz + 0.5) * c;
        var hRaw = cellH(ix, iz);
        var h = hRaw == null ? ED.SEA - 2 : hRaw;   // unscanned dips just under the sea sheet
        pos[k++] = ED.sceneX(wx); pos[k++] = h; pos[k++] = wz;
        uv[ku++] = (ix + 0.5) / HM.w; uv[ku++] = (iz + 0.5) / HM.h;
      }
    }
    var idx = [];
    for (var r2 = 0; r2 < nz - 1; r2++) {
      for (var c2 = 0; c2 < nx - 1; c2++) {
        var a = r2 * nx + c2, b = a + 1, d = a + nx, e = a + nx + 1;
        idx.push(a, d, b, b, d, e);               // upward normals (scene == world coords, x unmirrored)
      }
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    // baked hypsometric + hillshade texture from the tensor (same look as the webmap overlay), with the
    // stylised game map jpg blended on top at low alpha for roads/contours. Unlit material -- the shading
    // is in the texture, so the view matches the map tools exactly.
    var tex = new THREE.CanvasTexture(buildGroundTexture());
    tex.anisotropy = 4;
    var mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
    var mesh = ED.terrain = new THREE.Mesh(geo, mat);
    mesh.name = "terrain";
    ED.scene.add(mesh);
  }

  // paint the ground texture: grid-aligned canvas, ts px per cell. Row 0 (canvas top) = MAX iz so that
  // uv v=(iz+0.5)/h (v origin bottom) lands on the right row; col = ix directly.
  var LAND = [[0, [72, 142, 82]], [0.3, [140, 182, 74]], [0.55, [214, 202, 84]], [0.78, [212, 124, 46]], [1, [172, 50, 50]]];
  var BATHY = [[0, [14, 38, 74]], [1, [66, 146, 196]]];
  function rampOf(stops, t) {
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    for (var i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) {
        var a = stops[i - 1], b = stops[i], f = (t - a[0]) / ((b[0] - a[0]) || 1);
        return [a[1][0] + (b[1][0] - a[1][0]) * f, a[1][1] + (b[1][1] - a[1][1]) * f, a[1][2] + (b[1][2] - a[1][2]) * f];
      }
    }
    return stops[stops.length - 1][1];
  }
  function buildGroundTexture() {
    var w = HM.w, h = HM.h, c = HM.cell;
    // colour anchors: p98 of land, min of seabed
    var land = [], deep = ED.SEA;
    for (var i = 0; i < hts.length; i++) {
      if (hts[i] === SENTINEL) continue;
      var hv = hts[i] / 10;
      if (hv > ED.SEA) land.push(hv); else if (hv < deep) deep = hv;
    }
    land.sort(function (a, b) { return a - b; });
    var hi = land.length ? land[Math.floor(land.length * 0.98)] : 400;

    function hAt(ix, iz) {
      ix = ix < 0 ? 0 : ix >= w ? w - 1 : ix; iz = iz < 0 ? 0 : iz >= h ? h - 1 : iz;
      var q = hts[iz * w + ix]; return q === SENTINEL ? ED.SEA : q / 10;
    }
    var small = document.createElement("canvas"); small.width = w; small.height = h;
    var sctx = small.getContext("2d"), img = sctx.createImageData(w, h), px = img.data;
    for (var iz = 0; iz < h; iz++) {
      var row = h - 1 - iz;                        // canvas top row = max iz (v origin is bottom)
      for (var ix = 0; ix < w; ix++) {
        var hv = hAt(ix, iz);
        var col = hv <= ED.SEA ? rampOf(BATHY, (hv - deep) / ((ED.SEA - deep) || 1))
                               : rampOf(LAND, (hv - ED.SEA) / ((hi - ED.SEA) || 1));
        // Horn hillshade, sun NW @45
        var dzdx = (hAt(ix + 1, iz) - hAt(ix - 1, iz)) / (2 * c);
        var dzdz = (hAt(ix, iz + 1) - hAt(ix, iz - 1)) / (2 * c);
        var slope = Math.atan(1.6 * Math.sqrt(dzdx * dzdx + dzdz * dzdz));
        var aspect = Math.atan2(dzdz, -dzdx);
        var s = Math.cos(0.785) * Math.cos(slope) + Math.sin(0.785) * Math.sin(slope) * Math.cos(5.497 - aspect);
        s = 0.45 + 0.7 * (s < 0 ? 0 : s);
        var p = (row * w + ix) * 4;
        px[p] = Math.min(255, col[0] * s); px[p + 1] = Math.min(255, col[1] * s); px[p + 2] = Math.min(255, col[2] * s);
        px[p + 3] = 255;
      }
    }
    sctx.putImageData(img, 0, 0);

    var ts = 2;                                    // final texture: 2 px per cell, smoothed upscale
    var cv = document.createElement("canvas"); cv.width = w * ts; cv.height = h * ts;
    var ctx = cv.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(small, 0, 0, cv.width, cv.height);

    // blend the stylised game map on top (roads/contours/labels), aligned via the missionforge calibration.
    // jpg px = ((4102 - wx)/8204)*IMG - IMG*50/8204 ; canvas col = (wx/c - ox - 0.5)*ts ; both linear ->
    // one setTransform maps jpg-space to canvas-space (x flips, y doesn't).
    if (window.MERCS_MAP_IMAGE) {
      var imgEl = new Image();
      imgEl.onload = function () {
        var IMG_W = imgEl.width, IMG_H = imgEl.height;
        var kx = IMG_W / 8204, kyy = IMG_H / 8204; // jpg px per world unit
        var offp = 50;                             // calibration offX/offZ in world units
        // col(px): wx = 4102 - (px/kx) - offp  ->  col = (wx/c - ox - 0.5)*ts
        var a = -ts / (c * kx);
        var e = ((4102 - offp) / c - HM.ox - 0.5) * ts;
        // rowTop(py): wz = 4102 - (py/kyy) - offp ; canvas row = (h - 1 - (wz/c - oz - 0.5))*ts
        //           = (h - 0.5 + oz - wz/c)*ts -> linear in py with POSITIVE slope
        var d = ts / (c * kyy);
        var f = (h - 0.5 + HM.oz - (4102 - offp) / c) * ts;
        ctx.save();
        ctx.globalAlpha = 0.38;
        ctx.setTransform(a, 0, 0, d, e, f);
        ctx.drawImage(imgEl, 0, 0);
        ctx.restore();
        if (ED.terrain) ED.terrain.material.map.needsUpdate = true;
      };
      imgEl.src = window.MERCS_MAP_IMAGE;
    }
    return cv;
  }

  function buildSea() {
    var geo = new THREE.PlaneGeometry(9000, 9000);
    var mat = new THREE.MeshLambertMaterial({ color: 0x14384f, transparent: true, opacity: 0.78 });
    var sea = new THREE.Mesh(geo, mat);
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = ED.SEA - 1.5;   // a hair under the real waterline: kills the far-distance z-fight
                                     // with near-sea terrain (depth precision), invisible up close
    sea.name = "sea";
    ED.scene.add(sea);
  }
})();
