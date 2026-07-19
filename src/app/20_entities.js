/* 20_entities.js -- entity visuals + interaction. Each document entity gets a THREE.Group in the scene:
 * units = faction-coloured figures (box=vehicle, capsule-ish=infantry), spawn = green flag, objectives =
 * translucent domes sized to radius, support = yellow markers, triggers = cyan rings, orders = purple arrow
 * + ring, cinematic = camera frustum cone. Click = select, drag = move (ground-snapped), double-click =
 * place new, Q/E = rotate, Del = delete, Ctrl+D = duplicate. */
(function () {
  "use strict";
  var ED = window.ED;
  var objs = {};              // entity id -> THREE.Group

  var FACTION_COLORS = {
    CHINA: 0xd94040, ALLIED: 0x3f7fd9, VZ: 0x3fae5a, PMC: 0x8b8f85,
    PIRATES: 0xc77c2e, GUERRILLA: 0x7a5f3a, UP: 0x9c58c9, CIV: 0xcfc9a8,
  };
  var KIND_COLORS = { spawn: 0x41d18b, objective: 0xe0b83f, support: 0xd9c13f, trigger: 0x3fd0e0, order: 0xa06ae0, cinematic: 0xe8e8e8 };

  function ringGeo(radius) { return new THREE.TorusGeometry(Math.max(radius, 1), 0.35, 6, 40); }

  function build(ent) {
    var g = new THREE.Group();
    var color, mat, m;
    if (ent.kind === "unit") {
      color = FACTION_COLORS[ent.faction] || 0xcccccc;
      mat = new THREE.MeshLambertMaterial({ color: color });
      if (ent.unitKind === "vehicle") {
        m = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, 6.2), mat); m.position.y = 1.4;
        var nose = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.2, 4), mat);
        nose.rotation.x = Math.PI / 2; nose.position.set(0, 1.6, 4.0); g.add(nose);
      } else {
        m = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 2.4, 8), mat); m.position.y = 1.2;
        var head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), mat); head.position.y = 2.7; g.add(head);
        var dir = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.9, 6), mat);
        dir.rotation.x = Math.PI / 2; dir.position.set(0, 1.6, 1.0); g.add(dir);
      }
      g.add(m);
    } else if (ent.kind === "spawn") {
      mat = new THREE.MeshLambertMaterial({ color: KIND_COLORS.spawn });
      m = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 4.5, 6), mat); m.position.y = 2.2; g.add(m);
      var flag = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.1, 0.12), mat); flag.position.set(1.0, 3.9, 0); g.add(flag);
    } else if (ent.kind === "objective") {
      var oc = KIND_COLORS.objective;
      var dome = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshLambertMaterial({ color: oc, transparent: true, opacity: 0.22, depthWrite: false }));
      dome.scale.setScalar(Math.max(ent.radius || 6, 1)); g.add(dome);
      var ring = new THREE.Mesh(ringGeo(ent.radius || 6), new THREE.MeshBasicMaterial({ color: oc }));
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.3; g.add(ring);
      m = new THREE.Mesh(new THREE.OctahedronGeometry(1.6), new THREE.MeshLambertMaterial({ color: oc }));
      m.position.y = 3.2; g.add(m);
    } else if (ent.kind === "support") {
      var sc = KIND_COLORS.support;
      m = new THREE.Mesh(new THREE.TetrahedronGeometry(1.5), new THREE.MeshLambertMaterial({ color: sc }));
      m.position.y = 1.6; g.add(m);
      if ((ent.radius || 0) > 3.5) {
        var sr = new THREE.Mesh(ringGeo(ent.radius), new THREE.MeshBasicMaterial({ color: sc, transparent: true, opacity: 0.6 }));
        sr.rotation.x = Math.PI / 2; sr.position.y = 0.3; g.add(sr);
      }
    } else if (ent.kind === "trigger") {
      var tc = KIND_COLORS.trigger;
      var tr = new THREE.Mesh(ringGeo(ent.radius || 8), new THREE.MeshBasicMaterial({ color: tc }));
      tr.rotation.x = Math.PI / 2; tr.position.y = 0.3; g.add(tr);
      m = new THREE.Mesh(new THREE.SphereGeometry(0.9, 10, 8), new THREE.MeshLambertMaterial({ color: tc }));
      m.position.y = 1.2; g.add(m);
    } else if (ent.kind === "order") {
      var pc = KIND_COLORS.order;
      var pr = new THREE.Mesh(ringGeo(ent.radius || 20), new THREE.MeshBasicMaterial({ color: pc, transparent: true, opacity: 0.55 }));
      pr.rotation.x = Math.PI / 2; pr.position.y = 0.3; g.add(pr);
      m = new THREE.Mesh(new THREE.ConeGeometry(1.2, 3.2, 8), new THREE.MeshLambertMaterial({ color: pc }));
      m.position.y = 2.2; g.add(m);
    } else if (ent.kind === "cinematic") {
      var cc = KIND_COLORS.cinematic;
      var body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 2.4), new THREE.MeshLambertMaterial({ color: cc }));
      body.position.y = 1.0; g.add(body);
      var lens = new THREE.Mesh(new THREE.ConeGeometry(1.4, 3.2, 4, 1, true),
        new THREE.MeshBasicMaterial({ color: cc, wireframe: true }));
      lens.rotation.x = Math.PI / 2; lens.position.set(0, 1.0, 2.8); g.add(lens);
    }
    g.traverse(function (o) { o.userData.entId = ent.id; });
    return g;
  }

  function place(ent, g) {
    g.position.set(ED.sceneX(ent.x), ent.y, ent.z);
    // game yaw is degrees; forward = (-sin yaw, cos yaw) in world x/z. Scene == world, and three's
    // rotation.y = t points a +z-forward model at (sin t, cos t), so t = -yaw.
    g.rotation.y = -(ent.yaw || 0) * Math.PI / 180;
  }

  var selRing = null;
  function showSelection(ent) {
    if (selRing) { ED.scene.remove(selRing); selRing = null; }
    if (!ent) return;
    selRing = new THREE.Mesh(new THREE.TorusGeometry(3.0, 0.28, 6, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff }));
    selRing.rotation.x = Math.PI / 2;
    selRing.position.set(ED.sceneX(ent.x), ent.y + 0.25, ent.z);
    ED.scene.add(selRing);
  }

  ED.on("added", function (ent) { var g = build(ent); objs[ent.id] = g; place(ent, g); ED.scene.add(g); });
  ED.on("removed", function (ent) { var g = objs[ent.id]; if (g) { ED.scene.remove(g); delete objs[ent.id]; } });
  ED.on("updated", function (ent) {
    var g = objs[ent.id];
    if (g) { ED.scene.remove(g); }
    g = objs[ent.id] = build(ent); place(ent, g); ED.scene.add(g);
    if (ED.selection === ent.id) showSelection(ent);
  });
  ED.on("selected", showSelection);

  /* ---- picking + placement + drag ---- */

  ED.initEntities = function () {
    var el = ED.renderer.domElement;
    var ray = new THREE.Raycaster();
    var mouse = new THREE.Vector2();
    var dragging = null, moved = false, downXY = null;

    // ---- XYZ gizmo: TransformControls on the selected entity (translate; R toggles Y-rotate) ----
    var gizmo = new THREE.TransformControls(ED.camera, el);
    gizmo.setSize(0.85);
    ED.scene.add(gizmo);
    var gizmoBusy = false;
    gizmo.addEventListener("dragging-changed", function (e) {
      ED.controls.enabled = !e.value;
      if (e.value) { ED.snapshotForUpdate(); gizmoBusy = true; }
      else {
        gizmoBusy = false;
        var ent = ED.selection && ED.byId(ED.selection);
        if (ent) ED.update(ent);                 // commit -> rebuild + game sync
      }
    });
    gizmo.addEventListener("objectChange", function () {
      var ent = ED.selection && ED.byId(ED.selection);
      var g = ent && objs[ent.id];
      if (!ent || !g) return;
      if (gizmo.getMode() === "rotate") {
        ent.yaw = Math.round((((-g.rotation.y * 180 / Math.PI) % 360) + 360) % 360 * 10) / 10;
      } else {
        ent.x = Math.round(ED.sceneX(g.position.x) * 100) / 100;
        ent.y = Math.round(g.position.y * 100) / 100;
        ent.z = Math.round(g.position.z * 100) / 100;
      }
      showSelection(ent);
      ED.emit("moving", ent);                    // stream to the game while dragging (debounced)
    });
    function gizmoAttach() {
      var ent = ED.selection && ED.byId(ED.selection);
      var g = ent && objs[ent.id];
      if (g) gizmo.attach(g); else gizmo.detach();
    }
    ED.on("selected", gizmoAttach);
    ED.on("updated", function (ent) { if (ED.selection === ent.id) gizmoAttach(); });   // group was rebuilt
    ED.on("removed", function (ent) { if (gizmo.object && gizmo.object.userData.entId === ent.id) gizmo.detach(); });

    function cast(ev, targets) {
      var r = el.getBoundingClientRect();
      mouse.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
      mouse.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
      ray.setFromCamera(mouse, ED.camera);
      return ray.intersectObjects(targets, true);
    }
    function pickEntity(ev) {
      var list = [];
      for (var id in objs) list.push(objs[id]);
      var hit = cast(ev, list);
      return hit.length ? hit[0].object.userData.entId : null;
    }
    function pickGround(ev) {
      if (!ED.terrain) return null;
      var hit = cast(ev, [ED.terrain]);
      if (!hit.length) return null;
      var p = hit[0].point;
      return { x: ED.sceneX(p.x), z: p.z };       // back to world coords
    }

    el.addEventListener("pointerdown", function (ev) {
      if (ev.button !== 0) return;
      if (gizmo.axis || gizmoBusy) return;       // pointer is on a gizmo arrow -- let TransformControls have it
      downXY = [ev.clientX, ev.clientY]; moved = false;
      var id = pickEntity(ev);
      if (id) {
        ED.select(id);
        dragging = id;
        ED.controls.enabled = false;
        ED.snapshotForUpdate();                  // the drag that may follow is one undo step
      }
    });
    el.addEventListener("pointermove", function (ev) {
      if (downXY && (Math.abs(ev.clientX - downXY[0]) + Math.abs(ev.clientY - downXY[1]) > 3)) moved = true;
      if (!dragging || !moved) return;
      var gp = pickGround(ev); if (!gp) return;
      var ent = ED.byId(dragging); if (!ent) return;
      ent.x = Math.round(gp.x * 100) / 100; ent.z = Math.round(gp.z * 100) / 100;
      ent.y = Math.round((ED.groundAt(ent.x, ent.z) + (ent.hover || 0)) * 100) / 100;
      var g = objs[ent.id]; if (g) place(ent, g);
      showSelection(ent);
      ED.emit("moving", ent);                     // light event while dragging (no rebuild)
    });
    window.addEventListener("pointerup", function () {
      if (dragging && moved) { var ent = ED.byId(dragging); if (ent) ED.update(ent); }
      else if (dragging === null && downXY && !moved) ED.select(null);   // empty click = deselect
      dragging = null; downXY = null;
      ED.controls.enabled = true;
    });

    el.addEventListener("dblclick", function (ev) {
      var gp = pickGround(ev); if (!gp) return;
      ED.emit("place-request", gp);               // 70_ui decides what to place (active palette kind)
    });

    window.addEventListener("keydown", function (ev) {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      if ((ev.key === "z" || ev.key === "Z") && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); ED.undo(); return; }
      var ent = ED.selection && ED.byId(ED.selection);
      if (!ent) return;
      if (ev.key === "Delete" || ev.key === "Backspace") { ED.remove(ent.id); }
      else if (ev.key === "q" || ev.key === "Q") { ED.snapshotForUpdate(); ent.yaw = ((ent.yaw || 0) + (ev.shiftKey ? 45 : 10)) % 360; ED.update(ent); }
      else if (ev.key === "e" || ev.key === "E") { ED.snapshotForUpdate(); ent.yaw = ((ent.yaw || 0) - (ev.shiftKey ? 45 : 10)) % 360; ED.update(ent); }
      else if (ev.key === "r" || ev.key === "R") {        // toggle gizmo translate <-> yaw-rotate
        if (gizmo.getMode() === "rotate") { gizmo.setMode("translate"); gizmo.showX = gizmo.showY = gizmo.showZ = true; }
        else { gizmo.setMode("rotate"); gizmo.showX = false; gizmo.showZ = false; gizmo.showY = true; }
      }
      else if (ev.key === "f" || ev.key === "F") {        // frame the selection (keep view direction)
        var g = objs[ent.id]; if (!g) return;
        var off = ED.camera.position.clone().sub(ED.controls.target);
        var d = Math.max(30, (ent.radius || 6) * 4);
        off.setLength(d);
        ED.controls.target.copy(g.position);
        ED.camera.position.copy(g.position).add(off);
      }
      else if ((ev.key === "d" || ev.key === "D") && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        var copy = JSON.parse(JSON.stringify(ent)); delete copy.id;
        copy.x += 3; copy.z += 3;
        ED.select(ED.add(copy).id);
      }
    });

    // HUD readout -- THROTTLED: the terrain raycast is ~110k tris, so running it on every mousemove is the
    // main source of orbit hitching. 10 Hz is plenty for a coordinate readout, and it goes fully quiet
    // while a button is held (orbiting/dragging).
    var lastHud = 0;
    el.addEventListener("pointermove", function (ev) {
      var hud = document.getElementById("hud"); if (!hud) return;
      if (ev.buttons) return;
      var now = performance.now();
      if (now - lastHud < 100) return;
      lastHud = now;
      var gp = pickGround(ev);
      if (gp) {
        var h = ED.groundAt(gp.x, gp.z);
        hud.textContent = "x " + gp.x.toFixed(0) + "   z " + gp.z.toFixed(0) + "   ground " + h.toFixed(1)
          + (h <= ED.SEA ? "  (water)" : "");
      }
    });
  };
})();
