/* 70_ui.js -- panel wiring: palette, inspector, game-link controls, import/export pane. */
(function () {
  "use strict";
  var ED = window.ED;
  function $(id) { return document.getElementById(id); }

  var activeKind = "unit";

  ED.initUI = function () {
    // template datalist: the full confirmed-spawnable catalog (from the web-ide scrape) when present,
    // else the small built-in list
    var dl = $("templateList");
    (window.MERCS_TEMPLATES || ED.TEMPLATES).forEach(function (t) {
      var o = document.createElement("option"); o.value = t; dl.appendChild(o);
    });

    // palette
    var pal = $("palette");
    var KINDLABELS = { unit: "Unit", spawn: "Player spawn", objective: "Objective", support: "Support FX",
      trigger: "Trigger", order: "AI order", cinematic: "Camera point" };
    Object.keys(KINDLABELS).forEach(function (k) {
      var b = document.createElement("button");
      b.textContent = KINDLABELS[k];
      b.className = k === activeKind ? "active" : "";
      b.onclick = function () {
        activeKind = k;
        pal.querySelectorAll("button").forEach(function (x) { x.className = ""; });
        b.className = "active";
      };
      pal.appendChild(b);
    });

    // double-click placement (20_entities raises place-request with world ground coords)
    ED.on("place-request", function (gp) {
      var y = ED.groundAt(gp.x, gp.z);
      var base = { kind: activeKind, x: Math.round(gp.x * 100) / 100, y: Math.round(y * 100) / 100,
        z: Math.round(gp.z * 100) / 100, yaw: 0 };
      var def = ED.KINDS[activeKind] || {};
      for (var k in def) base[k] = def[k];
      if (activeKind === "unit") {
        base.faction = $("addFaction").value;
        base.spawn = $("addTemplate").value.trim() || "Chinese Soldier";
        base.unitKind = ED.isVehicleTemplate(base.spawn) ? "vehicle" : "infantry";
      }
      ED.select(ED.add(base).id);
    });

    // inspector
    ED.on("selected", renderInspector);
    ED.on("updated", function (e) { if (ED.selection === e.id) renderInspector(e); });
    ED.on("changed", stats);

    // game link
    $("connectBtn").onclick = function () { ED.connect(); };
    $("ghostsChk").onchange = function (e) { ED.setGhosts(e.target.checked); };
    var bld = $("bldChk");
    if (bld) bld.onchange = function (e) { ED.setBuildingsVisible(e.target.checked); };
    var prop = $("propChk");
    if (prop) prop.onchange = function (e) { ED.setPropsVisible(e.target.checked); };
    $("camMode").onchange = function (e) { ED.setCamMode(e.target.value); };
    $("clearGhostsBtn").onclick = function () { ED.clearGhosts(); };

    // mission io
    $("missionName").oninput = function (e) { ED.doc.name = e.target.value.trim() || "forge_mission"; };
    $("exportBtn").onclick = function () {
      $("ioText").value = ED.exportLua();
      $("ioApply").hidden = true; $("ioPane").hidden = false;
      $("ioText").focus(); $("ioText").select();
    };
    $("importBtn").onclick = function () {
      $("ioText").value = "";
      $("ioApply").hidden = false; $("ioPane").hidden = false;
      $("ioText").placeholder = "Paste a MISSIONFORGE_EXPORT = { ... } table here";
      $("ioText").focus();
    };
    $("ioApply").onclick = function () {
      var nimp = ED.importLua($("ioText").value);
      if (!nimp) { alert("Nothing recognisable in that paste — expected a MISSIONFORGE_EXPORT table."); return; }
      $("missionName").value = ED.doc.name;
      $("ioPane").hidden = true;
    };
    $("ioCopy").onclick = function () {
      $("ioText").select();
      try { navigator.clipboard.writeText($("ioText").value); } catch (e) { try { document.execCommand("copy"); } catch (e2) {} }
    };
    $("ioClose").onclick = function () { $("ioPane").hidden = true; };
    $("wipeBtn").onclick = function () {
      if (ED.doc.entities.length && !confirm("Remove all " + ED.doc.entities.length + " placed entities?")) return;
      ED.wipe();
    };
    stats();
  };

  function stats() {
    var by = {};
    ED.doc.entities.forEach(function (e) { by[e.kind] = (by[e.kind] || 0) + 1; });
    var parts = [];
    for (var k in by) parts.push(by[k] + " " + k + (by[k] > 1 ? "s" : ""));
    $("statsLine").textContent = parts.length ? parts.join(" · ") : "empty mission";
  }

  function num(label, val, cb, step) {
    return row(label, '<input type="number" step="' + (step || 0.5) + '" value="' + val + '">', cb);
  }
  function row(label, inner, cb) {
    var d = document.createElement("div"); d.className = "row";
    d.innerHTML = '<label class="lbl">' + label + "</label>" + inner;
    var inp = d.querySelector("input,select");
    if (inp && cb) inp.onchange = function () { cb(inp.type === "number" ? parseFloat(inp.value) : inp.value); };
    return d;
  }
  function sel(label, options, val, cb) {
    var html = "<select>" + options.map(function (o) {
      return "<option" + (o === val ? " selected" : "") + ">" + o + "</option>"; }).join("") + "</select>";
    return row(label, html, cb);
  }

  function renderInspector(ent) {
    var box = $("inspector");
    box.innerHTML = "";
    if (!ent) { box.innerHTML = '<p class="hint">Nothing selected.</p>'; return; }
    var h = document.createElement("h3");
    h.textContent = ent.kind.toUpperCase() + (ent.kind === "unit" ? " — " + ent.spawn : "");
    box.appendChild(h);
    function upd(field) { return function (v) { ent[field] = v; ED.update(ent); }; }

    box.appendChild(num("x", ent.x, upd("x")));
    box.appendChild(num("y", ent.y, upd("y")));
    box.appendChild(num("z", ent.z, upd("z")));
    if (ent.kind !== "trigger" && ent.kind !== "support" && ent.kind !== "order")
      box.appendChild(num("yaw", ent.yaw || 0, upd("yaw"), 5));

    if (ent.kind === "unit") {
      box.appendChild(sel("faction", Object.keys({CHINA:1,ALLIED:1,VZ:1,PMC:1,PIRATES:1,GUERRILLA:1,UP:1,CIV:1}), ent.faction, upd("faction")));
      var tr = row("template", '<input list="templateList" value="' + ent.spawn.replace(/"/g, "&quot;") + '">', function (v) {
        ent.spawn = v; ent.unitKind = ED.isVehicleTemplate(v) ? "vehicle" : "infantry"; ED.update(ent);
      });
      box.appendChild(tr);
      box.appendChild(row("group", '<input value="' + (ent.group || "A") + '">', upd("group")));
    } else if (ent.kind === "objective") {
      box.appendChild(sel("type", ED.OBJ_TYPES, ent.objType, upd("objType")));
      box.appendChild(num("radius", ent.radius || 6, upd("radius")));
    } else if (ent.kind === "support") {
      box.appendChild(sel("effect", ED.SUPPORT_FX, ent.effect, upd("effect")));
      box.appendChild(num("radius", ent.radius || 3, upd("radius")));
    } else if (ent.kind === "trigger") {
      box.appendChild(num("radius", ent.radius || 8, upd("radius")));
    } else if (ent.kind === "order") {
      box.appendChild(sel("behavior", ED.ORDER_BEHAVIORS, ent.behavior, upd("behavior")));
      box.appendChild(num("radius", ent.radius || 20, upd("radius")));
    } else if (ent.kind === "cinematic") {
      box.appendChild(sel("cam kind", ED.CAM_KINDS, ent.camKind, upd("camKind")));
    }

    var snap = document.createElement("button");
    snap.className = "btn secondary small"; snap.textContent = "⇩ Snap to ground";
    snap.onclick = function () { ent.y = Math.round(ED.groundAt(ent.x, ent.z) * 100) / 100; ED.update(ent); };
    box.appendChild(snap);
    var del = document.createElement("button");
    del.className = "btn secondary small"; del.textContent = "✕ Delete";
    del.onclick = function () { ED.remove(ent.id); };
    box.appendChild(del);
  }
})();
