/* 15_buildings.js -- world static structures rendered from actual extracted mesh geometry where
 * available (MERCS_MESH_DATA from extract_meshes.py), falling back to colored boxes for entities
 * without mesh data. Each unique entity type with mesh data gets its own InstancedMesh; entities
 * without mesh data share a single box InstancedMesh (legacy behaviour). */
(function () {
  "use strict";
  var ED = window.ED;
  var structGroup = null, propGroup = null;
  var cachedMD = undefined;

  var COLORS = [0x9aa0a8, 0xb8b2a0, 0xa8785a, 0x8a815f, 0x91836b, 0x6f6a5e, 0x66755c];

  function base64ToArrayBuffer(b64) {
    var bin = atob(b64);
    var buf = new ArrayBuffer(bin.length);
    var view = new Uint8Array(buf);
    for (var i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
    return buf;
  }

  function decodeMeshData() {
    if (cachedMD !== undefined) return cachedMD;
    var raw = window.MERCS_MESH_DATA;
    if (!raw || !raw.v || !raw.f || !raw.idx) { cachedMD = null; return null; }
    cachedMD = {
      verts: new Float32Array(base64ToArrayBuffer(raw.v)),
      faces: new Uint16Array(base64ToArrayBuffer(raw.f)),
      idx: raw.idx
    };
    return cachedMD;
  }

  function buildMeshGeometry(md, key) {
    var entry = md.idx[key];
    if (!entry) return null;
    var vOff = entry[0], vCount = entry[1], fOff = entry[2], fCount = entry[3];
    if (!vCount || !fCount) return null;
    var positions = md.verts.subarray(vOff * 3, (vOff + vCount) * 3);
    var indices = md.faces.subarray(fOff * 3, (fOff + fCount) * 3);

    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(positions), 3));
    geo.setIndex(new THREE.Uint16BufferAttribute(new Uint16Array(indices), 1));
    geo.computeVertexNormals();
    return geo;
  }

  function buildBoxFallback(rows) {
    if (!rows.length) return null;
    var geo = new THREE.BoxGeometry(1, 1, 1);
    var mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    var m = new THREE.InstancedMesh(geo, mat, rows.length);
    var M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
    var up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    var off = new THREE.Vector3();
    for (var i = 0; i < rows.length; i++) {
      var b = rows[i];
      Q.setFromAxisAngle(up, -b[3] * Math.PI / 180);
      if (b.length > 8 && typeof b[8] === "number" && (b[8] || b[9] || b[10]))
        off.set(b[8], b[9], b[10]).applyQuaternion(Q);
      else off.set(0, b[5] / 2, 0);
      P.set(ED.sceneX(b[0]), b[1], b[2]).add(off);
      S.set(b[4], b[5], b[6]);
      M.compose(P, Q, S);
      m.setMatrixAt(i, M);
      m.setColorAt(i, col.setHex(COLORS[b[7]] || 0x9aa0a8));
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    return m;
  }

  function buildMeshInstances(md, meshName, placements) {
    var geo = buildMeshGeometry(md, meshName);
    if (!geo) return null;
    var mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    var m = new THREE.InstancedMesh(geo, mat, placements.length);
    var M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(1, 1, 1);
    var P = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    var entry = md.idx[meshName];
    var cx = entry[4], cy = entry[5], cz = entry[6];
    var off = new THREE.Vector3();
    for (var i = 0; i < placements.length; i++) {
      var b = placements[i];
      Q.setFromAxisAngle(up, -b[3] * Math.PI / 180);
      off.set(cx, cy, cz).applyQuaternion(Q);
      P.set(ED.sceneX(b[0]), b[1], b[2]).add(off);
      S.set(1, 1, 1);
      M.compose(P, Q, S);
      m.setMatrixAt(i, M);
      m.setColorAt(i, col.setHex(COLORS[b[7]] || 0x9aa0a8));
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    return m;
  }

  function buildAll(which) {
    var all = window.MERCS_BUILDINGS || [];
    var names = window.MERCS_MESH_NAMES || [];
    var md = decodeMeshData();
    var isProp = which === "props";
    var group = new THREE.Group();
    group.name = which;

    var byMesh = {};
    var boxRows = [];

    for (var i = 0; i < all.length; i++) {
      var b = all[i];
      var isP = b[7] === 6;
      if (isProp !== isP) continue;

      var meshIdx = (b.length >= 12 && typeof b[11] === "number") ? b[11] : -1;
      var meshName = meshIdx >= 0 ? names[meshIdx] : null;

      if (meshName && md && md.idx[meshName]) {
        if (!byMesh[meshName]) byMesh[meshName] = [];
        byMesh[meshName].push(b);
      } else {
        boxRows.push(b);
      }
    }

    var meshCount = 0;
    for (var key in byMesh) {
      var inst = buildMeshInstances(md, key, byMesh[key]);
      if (inst) {
        inst.name = key;
        group.add(inst);
        meshCount++;
      } else {
        boxRows = boxRows.concat(byMesh[key]);
      }
    }

    if (boxRows.length) {
      var boxes = buildBoxFallback(boxRows);
      if (boxes) {
        boxes.name = which + "_boxes";
        group.add(boxes);
      }
    }

    if (meshCount) {
      console.log("[buildings] " + which + ": " + meshCount + " mesh types, " + boxRows.length + " box fallbacks");
    }
    return group;
  }

  function ensure(which) {
    var ref = which === "props" ? "propGroup" : "structGroup";
    if (which === "props" && propGroup) return propGroup;
    if (which !== "props" && structGroup) return structGroup;
    var g = buildAll(which);
    if (which === "props") propGroup = g; else structGroup = g;
    return g;
  }

  function setVisible(which, on) {
    var g = ensure(which);
    if (!g) return;
    if (on) { if (!ED.scene.children.includes(g)) ED.scene.add(g); }
    else ED.scene.remove(g);
  }

  ED.setBuildingsVisible = function (on) { setVisible("structures", on); };
  ED.setPropsVisible = function (on) { setVisible("props", on); };
  ED.initBuildings = function () { setVisible("structures", true); setVisible("props", true); };
})();
