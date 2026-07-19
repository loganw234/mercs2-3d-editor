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

  function pushEnt(ent) {
    var tpl = template(ent); if (!tpl) return;
    known[ent.id] = true;
    var code =
      "_G.ED3 = _G.ED3 or { objs = {} }\n" +
      "local id = " + JSON.stringify(ent.id) + "\n" +
      "local o = ED3.objs[id]\n" +
      "if o and Ess.Object.valid(o) then pcall(Object.Remove, o) end\n" +
      "ED3.objs[id] = Ess.Object.spawn(" + JSON.stringify(tpl) + ", "
        + ent.x.toFixed(2) + ", " + ent.y.toFixed(2) + ", " + ent.z.toFixed(2) + ", " + (ent.yaw || 0).toFixed(1) + ")\n" +
      "if ED3.objs[id] then pcall(Object.DisablePhysics, ED3.objs[id]) end\n" +
      "return ED3.objs[id] and 'ok' or 'spawn-failed'";
    ED.run(code);
  }
  function dropEnt(id) {
    delete known[id];
    ED.run(
      "if _G.ED3 and ED3.objs[" + JSON.stringify(id) + "] then\n" +
      "  local o = ED3.objs[" + JSON.stringify(id) + "]\n" +
      "  if Ess.Object.valid(o) then pcall(Object.Remove, o) end\n" +
      "  ED3.objs[" + JSON.stringify(id) + "] = nil\nend\nreturn 'ok'");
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
      "  for id, o in pairs(ED3.objs) do if Ess.Object.valid(o) then pcall(Object.Remove, o) end end\n" +
      "  ED3.objs = {}\nend\nreturn 'cleared'");
  };
})();
