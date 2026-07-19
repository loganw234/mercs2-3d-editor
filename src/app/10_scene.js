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
    scene.background = new THREE.Color(0x0b0e14);
    scene.fog = new THREE.Fog(0x0b0e14, 2500, 9000);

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
    // map calibration (verbatim from the webmap): leftX=+4102, topZ=+4102, span 8204, off -50
    var LEFT = 4102, TOP = 4102, SPAN = 8204, OFF = -50;
    var k = 0, ku = 0;
    for (var r = 0; r < nz; r++) {
      for (var q2 = 0; q2 < nx; q2++) {
        var ix = xs[q2], iz = zs[r];
        var wx = (HM.ox + ix + 0.5) * c, wz = (HM.oz + iz + 0.5) * c;
        var hRaw = cellH(ix, iz);
        var h = hRaw == null ? ED.SEA - 2 : hRaw;   // unscanned dips just under the sea sheet
        pos[k++] = ED.sceneX(wx); pos[k++] = h; pos[k++] = wz;
        var u = ((wx - LEFT) / (-SPAN) * SPAN + OFF) / SPAN;      // world -> map-image pixel -> 0..1
        var v = 1 - (((TOP - wz) / SPAN * SPAN + OFF) / SPAN);    // three's v origin is bottom
        uv[ku++] = u; uv[ku++] = v;
      }
    }
    var idx = [];
    for (var r2 = 0; r2 < nz - 1; r2++) {
      for (var c2 = 0; c2 < nx - 1; c2++) {
        var a = r2 * nx + c2, b = a + 1, d = a + nx, e = a + nx + 1;
        idx.push(a, d, b, b, d, e);               // CCW for scene-mirrored x
      }
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    var mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    if (window.MERCS_MAP_IMAGE) {
      var tex = new THREE.TextureLoader().load(window.MERCS_MAP_IMAGE);
      tex.anisotropy = 4;
      mat.map = tex;
    }
    var mesh = ED.terrain = new THREE.Mesh(geo, mat);
    mesh.name = "terrain";
    ED.scene.add(mesh);
  }

  function buildSea() {
    var geo = new THREE.PlaneGeometry(9000, 9000);
    var mat = new THREE.MeshLambertMaterial({ color: 0x14384f, transparent: true, opacity: 0.78 });
    var sea = new THREE.Mesh(geo, mat);
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = ED.SEA;
    sea.name = "sea";
    ED.scene.add(sea);
  }
})();
