/* 15_buildings.js -- the world's static structures as ONE InstancedMesh of boxes (window.MERCS_BUILDINGS,
 * baked by tools/gen_buildings.py from the vz.wad layers_static placements). ~13k instances render in a
 * single draw call. Boxes are category-estimated footprints, not real mesh bounds -- landmarks for placing
 * missions, not architecture. Not pickable; terrain stays the click target. */
(function () {
  "use strict";
  var ED = window.ED;
  var mesh = null;

  var COLORS = [0x9aa0a8, 0xb8b2a0, 0xa8785a, 0x8a815f, 0x91836b, 0x6f6a5e];  // building,civic,industry,deck,shack,wall

  function build() {
    var B = window.MERCS_BUILDINGS || [];
    if (!B.length) return null;
    var geo = new THREE.BoxGeometry(1, 1, 1);
    var mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    var m = new THREE.InstancedMesh(geo, mat, B.length);
    var M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
    var up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    var off = new THREE.Vector3();
    for (var i = 0; i < B.length; i++) {
      var b = B[i];   // [x,y,z,yawDeg,w,h,d,colour] (+ optional [cx,cy,cz] measured pivot offset)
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
    m.name = "buildings";
    return m;
  }

  ED.setBuildingsVisible = function (on) {
    if (on) {
      if (!mesh) mesh = build();
      if (mesh && !ED.scene.children.includes(mesh)) ED.scene.add(mesh);
    } else if (mesh) ED.scene.remove(mesh);
  };
  ED.initBuildings = function () { ED.setBuildingsVisible(true); };
})();
