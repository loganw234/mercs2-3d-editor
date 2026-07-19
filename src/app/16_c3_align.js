/* 16_c3_align.js -- C3 alignment tool: shows all c3-only buildings at cell positions,
 * lets the user multi-select and batch-move groups to correct world positions.
 * Alignments persist in localStorage and export as JSON for the rebuild pipeline. */
(function () {
  "use strict";
  var ED = window.ED;
  var LS_KEY = "mercs2-3d-editor:c3-align:v2";

  var c3Layer = null;
  var entityMeshes = {};    // name -> THREE.Mesh
  var alignments = {};      // name -> [dx, dy, dz]
  var selected = {};        // name -> true (multi-select set)
  var tctl = null;
  var dragAnchor = null;    // THREE.Group wrapping selected items for dragging
  var visible = false;

  function $(id) { return document.getElementById(id); }

  function loadAlignments() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (raw) alignments = JSON.parse(raw);
    } catch (e) {}
  }

  function saveAlignments() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(alignments)); } catch (e) {}
  }

  function getEntities() { return window.MERCS_C3_ENTITIES || []; }

  function decodeMeshData() {
    var raw = window.MERCS_MESH_DATA;
    if (!raw || !raw.v || !raw.f || !raw.idx) return null;
    if (!decodeMeshData._cache) {
      var bin = atob(raw.v), buf = new ArrayBuffer(bin.length), view = new Uint8Array(buf);
      for (var i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
      var bin2 = atob(raw.f), buf2 = new ArrayBuffer(bin2.length), view2 = new Uint8Array(buf2);
      for (var j = 0; j < bin2.length; j++) view2[j] = bin2.charCodeAt(j);
      decodeMeshData._cache = {
        verts: new Float32Array(buf),
        faces: new Uint16Array(buf2),
        idx: raw.idx
      };
    }
    return decodeMeshData._cache;
  }

  function worldPos(ent) {
    // ent = [name, world_x, world_z, cx, cy, cz]
    var name = ent[0], wx = ent[1], wz = ent[2], cx = ent[3], cy = ent[4], cz = ent[5];
    var off = alignments[name] || [0, 0, 0];
    return {
      x: ED.sceneX(wx + off[0]),
      y: cy + off[1],
      z: wz + off[2]
    };
  }

  function buildEntityMesh(ent) {
    var md = decodeMeshData();
    if (!md) return null;
    var name = ent[0], cx = ent[3], cy = ent[4], cz = ent[5];
    var entry = md.idx[name];
    if (!entry) return null;

    var vOff = entry[0], vCount = entry[1], fOff = entry[2], fCount = entry[3];
    if (!vCount || !fCount) return null;

    var positions = md.verts.subarray(vOff * 3, (vOff + vCount) * 3);
    var indices = md.faces.subarray(fOff * 3, (fOff + fCount) * 3);

    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(positions), 3));
    geo.setIndex(new THREE.Uint16BufferAttribute(new Uint16Array(indices), 1));
    geo.computeVertexNormals();

    var mat = new THREE.MeshLambertMaterial({ color: 0x44aaff, transparent: true, opacity: 0.6 });
    var mesh = new THREE.Mesh(geo, mat);

    var wp = worldPos(ent);
    mesh.position.set(wp.x, wp.y, wp.z);
    mesh.userData.c3Name = name;
    mesh.userData.c3Ent = ent;
    return mesh;
  }

  function showAll() {
    var ents = getEntities();
    if (!ents.length) return;

    if (!c3Layer) {
      c3Layer = new THREE.Group();
      c3Layer.name = "c3_alignment_layer";
    }
    while (c3Layer.children.length) c3Layer.remove(c3Layer.children[0]);
    entityMeshes = {};

    for (var i = 0; i < ents.length; i++) {
      var m = buildEntityMesh(ents[i]);
      if (m) {
        c3Layer.add(m);
        entityMeshes[ents[i][0]] = m;
      }
    }

    if (!ED.scene.children.includes(c3Layer)) ED.scene.add(c3Layer);
    visible = true;
    updateColors();
  }

  function hideAll() {
    if (c3Layer) ED.scene.remove(c3Layer);
    detachDragAnchor();
    visible = false;
  }

  function updateColors() {
    for (var name in entityMeshes) {
      var mesh = entityMeshes[name];
      var isSel = !!selected[name];
      mesh.material.color.setHex(isSel ? 0xff8800 : 0x44aaff);
      mesh.material.opacity = isSel ? 0.85 : 0.6;
    }
  }

  function detachDragAnchor() {
    if (tctl) { tctl.detach(); tctl.visible = false; }
    if (dragAnchor) {
      ED.scene.remove(dragAnchor);
      dragAnchor = null;
    }
  }

  function attachDragAnchor() {
    detachDragAnchor();
    var names = Object.keys(selected);
    if (!names.length) return;

    // Compute center of selection
    var cx = 0, cy = 0, cz = 0, n = 0;
    for (var i = 0; i < names.length; i++) {
      var m = entityMeshes[names[i]];
      if (m) { cx += m.position.x; cy += m.position.y; cz += m.position.z; n++; }
    }
    if (!n) return;
    cx /= n; cy /= n; cz /= n;

    dragAnchor = new THREE.Group();
    dragAnchor.position.set(cx, cy, cz);
    dragAnchor.userData.startPos = new THREE.Vector3(cx, cy, cz);
    dragAnchor.userData.selectedNames = names.slice();
    ED.scene.add(dragAnchor);

    if (!tctl) {
      tctl = new THREE.TransformControls(ED.camera, ED.renderer.domElement);
      tctl.setMode("translate");
      tctl.addEventListener("dragging-changed", function (ev) {
        ED.controls.enabled = !ev.value;
      });
      tctl.addEventListener("objectChange", onDrag);
      ED.scene.add(tctl);
    }
    tctl.attach(dragAnchor);
    tctl.visible = true;
  }

  function onDrag() {
    if (!dragAnchor) return;
    var start = dragAnchor.userData.startPos;
    var delta = new THREE.Vector3().subVectors(dragAnchor.position, start);
    var names = dragAnchor.userData.selectedNames;
    var ents = getEntities();
    var entMap = {};
    for (var i = 0; i < ents.length; i++) entMap[ents[i][0]] = ents[i];

    for (var j = 0; j < names.length; j++) {
      var name = names[j];
      var ent = entMap[name];
      if (!ent) continue;
      var mesh = entityMeshes[name];
      if (!mesh) continue;

      var prevOff = alignments[name] || [0, 0, 0];
      // The delta from drag start is applied on top of whatever offset existed before the drag started
      // We store the pre-drag offsets in userData on first move
      if (!dragAnchor.userData.baseOffsets) dragAnchor.userData.baseOffsets = {};
      if (!dragAnchor.userData.baseOffsets[name]) dragAnchor.userData.baseOffsets[name] = prevOff.slice();

      var base = dragAnchor.userData.baseOffsets[name];
      var newOff = [
        Math.round((base[0] + delta.x) * 10) / 10,
        Math.round((base[1] + delta.y) * 10) / 10,
        Math.round((base[2] + delta.z) * 10) / 10
      ];
      alignments[name] = newOff;

      var wp = worldPos(ent);
      mesh.position.set(wp.x, wp.y, wp.z);
    }
    saveAlignments();
    updateOffsetDisplay();
  }

  function updateOffsetDisplay() {
    var names = Object.keys(selected);
    if (!names.length) { $("c3Controls").hidden = true; return; }
    $("c3Controls").hidden = false;
    var off = alignments[names[0]] || [0, 0, 0];
    $("c3dx").value = off[0];
    $("c3dy").value = off[1];
    $("c3dz").value = off[2];
    $("c3SelCount").textContent = names.length + " selected";
  }

  function applyTypedOffset() {
    var dx = parseFloat($("c3dx").value) || 0;
    var dy = parseFloat($("c3dy").value) || 0;
    var dz = parseFloat($("c3dz").value) || 0;
    var names = Object.keys(selected);
    var ents = getEntities();
    var entMap = {};
    for (var i = 0; i < ents.length; i++) entMap[ents[i][0]] = ents[i];

    for (var j = 0; j < names.length; j++) {
      alignments[names[j]] = [dx, dy, dz];
      var ent = entMap[names[j]];
      var mesh = entityMeshes[names[j]];
      if (ent && mesh) {
        var wp = worldPos(ent);
        mesh.position.set(wp.x, wp.y, wp.z);
      }
    }
    saveAlignments();
    attachDragAnchor();
  }

  function resetSelected() {
    var names = Object.keys(selected);
    var ents = getEntities();
    var entMap = {};
    for (var i = 0; i < ents.length; i++) entMap[ents[i][0]] = ents[i];

    for (var j = 0; j < names.length; j++) {
      delete alignments[names[j]];
      var ent = entMap[names[j]];
      var mesh = entityMeshes[names[j]];
      if (ent && mesh) {
        var wp = worldPos(ent);
        mesh.position.set(wp.x, wp.y, wp.z);
      }
    }
    saveAlignments();
    attachDragAnchor();
    updateOffsetDisplay();
  }

  function populateList() {
    var list = $("c3GroupList");
    list.innerHTML = "";
    var ents = getEntities();
    for (var i = 0; i < ents.length; i++) {
      var opt = document.createElement("option");
      var name = ents[i][0];
      var hasAlign = alignments[name] ? " *" : "";
      opt.value = name;
      opt.textContent = name + hasAlign;
      list.appendChild(opt);
    }
  }

  function onListChange() {
    var list = $("c3GroupList");
    selected = {};
    for (var i = 0; i < list.options.length; i++) {
      if (list.options[i].selected) selected[list.options[i].value] = true;
    }
    updateColors();
    if (Object.keys(selected).length) attachDragAnchor();
    else detachDragAnchor();
    updateOffsetDisplay();
  }

  function selectByPrefix() {
    var prefix = prompt("Select all entities matching prefix (e.g. 'maracaibo_bld'):");
    if (!prefix) return;
    prefix = prefix.toLowerCase();
    var list = $("c3GroupList");
    selected = {};
    for (var i = 0; i < list.options.length; i++) {
      if (list.options[i].value.toLowerCase().indexOf(prefix) === 0) {
        list.options[i].selected = true;
        selected[list.options[i].value] = true;
      } else {
        list.options[i].selected = false;
      }
    }
    updateColors();
    if (Object.keys(selected).length) attachDragAnchor();
    else detachDragAnchor();
    updateOffsetDisplay();
  }

  function frameSelection() {
    var names = Object.keys(selected);
    if (!names.length) return;
    var box = new THREE.Box3();
    for (var i = 0; i < names.length; i++) {
      var m = entityMeshes[names[i]];
      if (m) box.expandByObject(m);
    }
    if (box.isEmpty()) return;
    var center = box.getCenter(new THREE.Vector3());
    ED.controls.target.copy(center);
    var size = box.getSize(new THREE.Vector3()).length();
    var dir = new THREE.Vector3().subVectors(ED.camera.position, center).normalize();
    ED.camera.position.copy(center).addScaledVector(dir, Math.max(size * 1.5, 200));
  }

  function exportAlignments() {
    var out = {};
    for (var name in alignments) {
      if (alignments[name][0] || alignments[name][1] || alignments[name][2]) {
        out[name] = alignments[name];
      }
    }
    var json = JSON.stringify(out, null, 2);
    var blob = new Blob([json], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "c3_alignments.json";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function importAlignments() {
    var input = document.createElement("input");
    input.type = "file";
    input.accept = ".json";
    input.onchange = function () {
      var file = input.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var imported = JSON.parse(reader.result);
          for (var k in imported) alignments[k] = imported[k];
          saveAlignments();
          populateList();
          if (visible) showAll();
        } catch (e) { alert("Invalid JSON: " + e.message); }
      };
      reader.readAsText(file);
    };
    input.click();
  }

  ED.initC3Align = function () {
    loadAlignments();
    populateList();

    $("c3ShowChk").onchange = function (e) {
      if (e.target.checked) showAll();
      else hideAll();
    };

    $("c3GroupList").onchange = onListChange;
    $("c3ApplyBtn").onclick = applyTypedOffset;
    $("c3ResetBtn").onclick = resetSelected;
    $("c3ExportBtn").onclick = exportAlignments;
    $("c3ImportBtn").onclick = importAlignments;
    $("c3SelectPrefix").onclick = selectByPrefix;
    $("c3FrameBtn").onclick = frameSelection;

    ["c3dx", "c3dy", "c3dz"].forEach(function (id) {
      $(id).addEventListener("keydown", function (e) {
        if (e.key === "Enter") applyTypedOffset();
      });
    });
  };
})();
