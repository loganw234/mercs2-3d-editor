/* 60_io.js -- import/export of the MISSIONFORGE_EXPORT Lua table (the exact shape MissionForge writes and
 * mkmission tooling consumes). Export regenerates it field-for-field; import parses the generated format
 * (tolerant regex Lua->JS, good for machine-written tables like refinery_assault.export.txt). */
(function () {
  "use strict";
  var ED = window.ED;

  function n(v) { return (Math.round(v * 100) / 100).toFixed(2); }
  function yawf(v) { return ((v || 0) % 360).toFixed(3); }

  ED.exportLua = function () {
    var E = ED.doc.entities;
    var units = [], spawns = [], objectives = [], support = [], triggers = [], orders = [], cine = [];
    for (var i = 0; i < E.length; i++) {
      var e = E[i];
      if (e.kind === "unit") units.push(
        '    { faction=' + q(e.faction) + ', kind=' + q(e.unitKind) + ', spawn=' + q(e.spawn)
        + ', placeholder=' + q(e.placeholder || e.spawn) + ', x=' + n(e.x) + ', y=' + n(e.y) + ', z=' + n(e.z)
        + ', yaw=' + yawf(e.yaw) + ', group=' + q(e.group || "A") + ' },');
      else if (e.kind === "spawn") spawns.push(
        '    { x=' + n(e.x) + ', y=' + n(e.y) + ', z=' + n(e.z) + ', yaw=' + yawf(e.yaw) + ' },');
      else if (e.kind === "objective") objectives.push(
        '    { type=' + q(e.objType) + ', x=' + n(e.x) + ', y=' + n(e.y) + ', z=' + n(e.z)
        + ', radius=' + (e.radius || 6).toFixed(1) + ', yaw=' + yawf(e.yaw) + ', group=' + q(e.group || "A") + ' },');
      else if (e.kind === "support") support.push(
        '    { effect=' + q(e.effect) + ', x=' + n(e.x) + ', y=' + n(e.y) + ', z=' + n(e.z)
        + ', radius=' + (e.radius || 3).toFixed(1) + ', group=' + q(e.group || "A") + ' },');
      else if (e.kind === "trigger") triggers.push(
        '    { x=' + n(e.x) + ', y=' + n(e.y) + ', z=' + n(e.z) + ', radius=' + (e.radius || 8).toFixed(1)
        + ', group=' + q(e.group || "A") + ' },');
      else if (e.kind === "order") orders.push(
        '    { behavior=' + q(e.behavior) + ', x=' + n(e.x) + ', y=' + n(e.y) + ', z=' + n(e.z)
        + ', radius=' + (e.radius || 20).toFixed(1) + ', group=' + q(e.group || "A") + ' },');
      else if (e.kind === "cinematic") cine.push(
        '    { kind=' + q(e.camKind) + ', x=' + n(e.x) + ', y=' + n(e.y) + ', z=' + n(e.z) + ', yaw=' + yawf(e.yaw) + ' },');
    }
    var anchor = ED.doc.anchor || centroid();
    return "MISSIONFORGE_EXPORT = {\n"
      + "  name = " + q(ED.doc.name || "forge_mission") + ",\n"
      + "  anchor = { x=" + n(anchor.x) + ", y=" + n(anchor.y) + ", z=" + n(anchor.z) + " },\n"
      + block("spawns", spawns) + block("units", units) + block("objectives", objectives)
      + block("support", support) + block("triggers", triggers) + block("orders", orders)
      + block("cinematic", cine)
      + "}\n";
  };
  function q(s) { return '"' + String(s == null ? "" : s).replace(/"/g, '\\"') + '"'; }
  function block(name, lines) { return "  " + name + " = {\n" + (lines.length ? lines.join("\n") + "\n" : "") + "  },\n"; }
  function centroid() {
    var E = ED.doc.entities;
    if (!E.length) return { x: 0, y: 0, z: 0 };
    var sx = 0, sy = 0, sz = 0;
    for (var i = 0; i < E.length; i++) { sx += E[i].x; sy += E[i].y; sz += E[i].z; }
    return { x: sx / E.length, y: sy / E.length, z: sz / E.length };
  }

  /* ---- import: parse the machine-written export format ---- */

  function parseRecords(body) {
    // split "{ ... }," records at top level of the section body and turn k=v pairs into objects
    var recs = [], m, re = /\{([^{}]*)\}/g;
    while ((m = re.exec(body))) {
      var o = {}, kv, kvre = /(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|-?[\d.]+)/g;
      while ((kv = kvre.exec(m[1]))) {
        var v = kv[2];
        o[kv[1]] = v.charAt(0) === '"' ? JSON.parse(v) : parseFloat(v);
      }
      recs.push(o);
    }
    return recs;
  }
  function section(text, name) {
    var m = text.match(new RegExp(name + "\\s*=\\s*\\{([\\s\\S]*?)\\n  \\}", ""));
    return m ? parseRecords(m[1]) : [];
  }

  ED.importLua = function (text) {
    if (text.indexOf("MISSIONFORGE_EXPORT") === -1 && text.indexOf("units") === -1) return 0;
    ED.beginBulk();                              // the whole import = ONE undo step
    ED.wipe();
    var nm = text.match(/name\s*=\s*"([^"]*)"/); if (nm) ED.doc.name = nm[1];
    var am = text.match(/anchor\s*=\s*\{([^}]*)\}/);
    if (am) { var a = parseRecords("{" + am[1] + "}")[0]; if (a && isFinite(a.x)) ED.doc.anchor = a; }
    var count = 0;
    section(text, "spawns").forEach(function (r) { if (isFinite(r.x)) { ED.add({ kind: "spawn", x: r.x, y: r.y, z: r.z, yaw: r.yaw || 0 }); count++; } });
    section(text, "units").forEach(function (r) {
      if (!isFinite(r.x)) return;
      ED.add({ kind: "unit", faction: r.faction || "PMC", unitKind: r.kind || "infantry", spawn: r.spawn || "?",
        placeholder: r.placeholder, x: r.x, y: r.y, z: r.z, yaw: r.yaw || 0, group: r.group || "A" }); count++;
    });
    section(text, "objectives").forEach(function (r) { if (isFinite(r.x)) { ED.add({ kind: "objective", objType: r.type || "interact", radius: r.radius || 6, x: r.x, y: r.y, z: r.z, yaw: r.yaw || 0, group: r.group || "A" }); count++; } });
    section(text, "support").forEach(function (r) { if (isFinite(r.x)) { ED.add({ kind: "support", effect: r.effect || "vfx", radius: r.radius || 3, x: r.x, y: r.y, z: r.z, yaw: 0, group: r.group || "A" }); count++; } });
    section(text, "triggers").forEach(function (r) { if (isFinite(r.x)) { ED.add({ kind: "trigger", radius: r.radius || 8, x: r.x, y: r.y, z: r.z, yaw: 0, group: r.group || "A" }); count++; } });
    section(text, "orders").forEach(function (r) { if (isFinite(r.x)) { ED.add({ kind: "order", behavior: r.behavior || "defend", radius: r.radius || 20, x: r.x, y: r.y, z: r.z, yaw: 0, group: r.group || "A" }); count++; } });
    section(text, "cinematic").forEach(function (r) { if (isFinite(r.x)) { ED.add({ kind: "cinematic", camKind: r.kind || "shot", x: r.x, y: r.y, z: r.z, yaw: r.yaw || 0 }); count++; } });
    ED.endBulk();
    return count;
  };
})();
