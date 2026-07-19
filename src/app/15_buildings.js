/* 15_buildings.js -- the world's static structures as ONE InstancedMesh of boxes (window.MERCS_BUILDINGS,
 * baked by tools/gen_buildings.py from the vz.wad layers_static placements). ~13k instances render in a
 * single draw call. Boxes are category-estimated footprints, not real mesh bounds -- landmarks for placing
 * missions, not architecture. Not pickable; terrain stays the click target. */
(function () {
  "use strict";
  var ED = window.ED;
  var meshes = { structures: null, props: null };

  // building,civic,industry,deck,shack,wall, prop(measured non-structure: trees/rocks/street furniture)
  var COLORS = [0x9aa0a8, 0xb8b2a0, 0xa8785a, 0x8a815f, 0x91836b, 0x6f6a5e, 0x66755c];

  function build(rows) {
    if (!rows.length) return null;
    var geo = new THREE.BoxGeometry(1, 1, 1);
    var mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    var m = new THREE.InstancedMesh(geo, mat, rows.length);
    var M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
    var up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    var off = new THREE.Vector3();
    for (var i = 0; i < rows.length; i++) {
      var b = rows[i];   // [x,y,z,yawDeg,w,h,d,colour] (+ optional [cx,cy,cz] measured pivot offset)
      Q.setFromAxisAngle(up, -b[3] * Math.PI / 180);
      if (b.length > 8) off.set(b[8], b[9], b[10]).applyQuaternion(Q);   // real mesh centre vs pivot
      else off.set(0, b[5] / 2, 0);                                      // estimate: base-centred box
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
  function ensure(which) {
    if (meshes[which]) return meshes[which];
    var all = window.MERCS_BUILDINGS || [];
    var rows = all.filter(function (b) { return which === "props" ? b[7] === 6 : b[7] !== 6; });
    meshes[which] = build(rows);
    if (meshes[which]) meshes[which].name = which;
    return meshes[which];
  }
  function setVisible(which, on) {
    var m = ensure(which);
    if (!m) return;
    if (on) { if (!ED.scene.children.includes(m)) ED.scene.add(m); }
    else ED.scene.remove(m);
  }

  ED.setBuildingsVisible = function (on) { setVisible("structures", on); };
  ED.setPropsVisible = function (on) { setVisible("props", on); };
  ED.initBuildings = function () { setVisible("structures", true); setVisible("props", true); };
})();
