/* 40_sync.js -- LIVE PLACEHOLDERS: mirror editor entities into the running game as real spawned objects.
 *
 * Game-side registry: _G.ED3.objs[id] = spawned guid (guids are userdata and can't round-trip the wire, so
 * every operation references objects by our string id inside one Lua chunk). Any transform/template change =
 * remove + respawn (yaw can't be reliably re-set post-spawn; respawn is cheap and always correct).
 * All ops are DEBOUNCED per entity (400ms) so dragging streams one respawn, not fifty.
 *
 * Only entity kinds with a physical stand-in sync: units (their placeholder/spawn template) and the player
 * spawn (a supply-drop crate as the marker). Radius/logic entities stay editor-only. */
(function () {
  "use strict";
  var ED = window.ED;
  var enabled = true;
  var timers = {};            // entity id -> debounce timer
  var known = {};             // entity id -> true once pushed to the game

  function template(ent) {
    if (ent.kind === "unit") return ent.placeholder || ent.spawn;
    if (ent.kind === "spawn") return "Supply Drop (Allied)";
    return null;
  }

  // logic entities mirror as Ess.Mark.zone RINGS (ground disc + floating icon + radar) -- the same marker
  // system MissionForge uses in-game -- colour-matched to the editor's 3D visuals. Returns null for kinds
  // that mirror as physical objects instead.
  var MARK = {
    objective: { rgb: [224, 184, 63] },
    support:   { rgb: [217, 193, 63], kind: "action" },
    trigger:   { rgb: [63, 208, 224], kind: "verify" },
    order:     { rgb: [160, 106, 224] },
    cinematic: { rgb: [232, 232, 232], kind: "action", radius: 2 },
  };
  var OBJ_KIND = { interact: "action", survive: "defend", extract: "destination", destroy: "destroy",
    capture: "verify", escort: "destination", reach: "destination" };
  function markSpec(ent) {
    var m = MARK[ent.kind]; if (!m) return null;
    var kind = m.kind || (ent.kind === "objective" ? (OBJ_KIND[ent.objType] || "action")
      : ent.kind === "order" ? (ent.behavior === "defend" ? "defend" : "destination") : "action");
    return { rgb: m.rgb, kind: kind, radius: m.radius || ent.radius || 5 };
  }

  function pushEnt(ent) {
    var pre = "_G.ED3 = _G.ED3 or { objs = {}, marks = {} }\nED3.marks = ED3.marks or {}\n" +
      "local id = " + JSON.stringify(ent.id) + "\n";
    var spec = markSpec(ent);
    if (spec) {
      known[ent.id] = true;
      ED.run(pre +
        "if ED3.marks[id] then pcall(Ess.Mark.clear, ED3.marks[id]); ED3.marks[id] = nil end\n" +
        "ED3.marks[id] = Ess.Mark.zone(" + ent.x.toFixed(2) + ", " + ent.y.toFixed(2) + ", " + ent.z.toFixed(2)
          + ", " + spec.radius.toFixed(1) + ", { kind = " + JSON.stringify(spec.kind)
          + ", rgb = { " + spec.rgb.join(", ") + " }, icon = true, world = true, radar = true, pda = false,"
          + " discAlpha = 0.15, size = 28, dist = 300 })\n" +
        "return ED3.marks[id] and 'ok' or 'mark-failed'");
      return;
    }
    var tpl = template(ent); if (!tpl) return;
    known[ent.id] = true;
    ED.run(pre +
      "local o = ED3.objs[id]\n" +
      "if o and Ess.Object.valid(o) then pcall(Object.Remove, o) end\n" +
      "ED3.objs[id] = Ess.Object.spawn(" + JSON.stringify(tpl) + ", "
        + ent.x.toFixed(2) + ", " + ent.y.toFixed(2) + ", " + ent.z.toFixed(2) + ", " + (ent.yaw || 0).toFixed(1) + ")\n" +
      "if ED3.objs[id] then pcall(Object.DisablePhysics, ED3.objs[id]) end\n" +
      "return ED3.objs[id] and 'ok' or 'spawn-failed'");
  }
  function dropEnt(id) {
    delete known[id];
    ED.run(
      "if not _G.ED3 then return 'ok' end\n" +
      "local id = " + JSON.stringify(id) + "\n" +
      "if ED3.marks and ED3.marks[id] then pcall(Ess.Mark.clear, ED3.marks[id]); ED3.marks[id] = nil end\n" +
      "if ED3.objs and ED3.objs[id] then\n" +
      "  local o = ED3.objs[id]\n" +
      "  if Ess.Object.valid(o) then pcall(Object.Remove, o) end\n" +
      "  ED3.objs[id] = nil\nend\nreturn 'ok'");
  }

  function schedule(ent) {
    if (!enabled || !ED.live()) return;
    clearTimeout(timers[ent.id]);
    timers[ent.id] = setTimeout(function () { pushEnt(ent); }, 400);
  }

  ED.on("added", schedule);
  ED.on("updated", schedule);
  ED.on("moving", schedule);            // drag stream -- debounce collapses it
  ED.on("removed", function (ent) {
    clearTimeout(timers[ent.id]);
    if (known[ent.id] && ED.live()) dropEnt(ent.id);
  });
  ED.on("link", function (state) {
    if (state === "open" && enabled) {          // (re)connect: push everything present
      for (var i = 0; i < ED.doc.entities.length; i++) schedule(ED.doc.entities[i]);
    }
  });

  ED.setGhosts = function (on) {
    enabled = !!on;
    if (enabled && ED.live()) { for (var i = 0; i < ED.doc.entities.length; i++) schedule(ED.doc.entities[i]); }
    else if (!enabled && ED.live()) ED.clearGhosts();
  };
  ED.clearGhosts = function () {
    known = {};
    ED.run(
      "if _G.ED3 then\n" +
      "  for id, o in pairs(ED3.objs or {}) do if Ess.Object.valid(o) then pcall(Object.Remove, o) end end\n" +
      "  for id, m in pairs(ED3.marks or {}) do pcall(Ess.Mark.clear, m) end\n" +
      "  ED3.objs = {}; ED3.marks = {}\nend\nreturn 'cleared'");
  };
})();
