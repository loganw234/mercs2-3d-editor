/* 00_state.js -- shared editor state: the mission document (MISSIONFORGE_EXPORT-shaped), selection, and a
 * tiny event bus the other modules subscribe to. World coords are GAME coords everywhere in the document
 * (x west-positive, y up, z north-positive); only the Three scene mirrors x (sceneX = -worldX) so the view
 * matches the webmap/missionforge orientation. */
(function () {
  "use strict";
  var ED = window.ED = {};

  ED.SEA = -35;                        // game water surface
  // Scene coords ARE world coords -- no axis flip. (A -x mirror was tried to "match the map view", but a
  // true top-down of the game world already shows west-on-left like the map image; mirroring created a
  // left-handed world where every rotation read reversed and in-game camera positions flipped sides.)
  ED.sceneX = function (wx) { return wx; };

  // ---- the mission document. Every entity: {id, kind, x,y,z, yaw, ...kind fields} ----
  // kinds: unit, spawn, objective, support, trigger, order, cinematic
  ED.doc = { name: "forge_mission", anchor: null, entities: [] };
  ED.selection = null;                 // entity id or null
  var seq = 0;
  ED.newId = function () { return "e" + (++seq) + "_" + Math.random().toString(36).slice(2, 6); };

  // per-kind defaults used by the palette; label/colour live in 20_entities' visual table
  ED.KINDS = {
    unit:      { faction: "CHINA", spawn: "Chinese Soldier", unitKind: "infantry", group: "A" },
    spawn:     {},
    objective: { objType: "interact", radius: 6, group: "A" },
    support:   { effect: "vfx", radius: 3, group: "A" },
    trigger:   { radius: 8, group: "A" },
    order:     { behavior: "defend", radius: 20, group: "A" },
    cinematic: { camKind: "shot" },
  };
  ED.OBJ_TYPES = ["interact", "survive", "extract", "destroy", "capture", "escort", "reach"];
  ED.SUPPORT_FX = ["vfx", "artillery", "flyby", "music", "vo", "say", "shake"];
  ED.ORDER_BEHAVIORS = ["defend", "move", "patrol", "assault"];
  ED.CAM_KINDS = ["shot", "look", "preview"];

  // vehicle template heuristic (drives placeholder mesh shape + export kind field)
  ED.isVehicleTemplate = function (t) { return /\(Full\)|\(Driver\)|\(Empty\)|\(CIV\)/i.test(t || ""); };

  // ---- event bus ----
  var subs = {};
  ED.on = function (ev, fn) { (subs[ev] = subs[ev] || []).push(fn); };
  ED.emit = function (ev, arg) { var l = subs[ev] || []; for (var i = 0; i < l.length; i++) l[i](arg); };

  // ---- undo + autosave ----
  var undoStack = [], noUndo = false;
  function snap() {
    if (noUndo) return;
    undoStack.push(JSON.stringify({ name: ED.doc.name, anchor: ED.doc.anchor, entities: ED.doc.entities }));
    if (undoStack.length > 60) undoStack.shift();
  }
  ED.loadDoc = function (doc) {
    noUndo = true;
    ED.wipe();
    ED.doc.name = doc.name || "forge_mission";
    ED.doc.anchor = doc.anchor || null;
    (doc.entities || []).forEach(function (e) { ED.add(e); });
    noUndo = false;
    ED.emit("doc-loaded");
  };
  ED.undo = function () {
    if (!undoStack.length) return;
    ED.loadDoc(JSON.parse(undoStack.pop()));
  };
  ED.beginBulk = function () { snap(); noUndo = true; };   // one undo step for a whole import/paste
  ED.endBulk = function () { noUndo = false; };
  var saveTimer = null;
  var LS_KEY = "mercs2-3d-editor:doc:v1";
  function autosave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { localStorage.setItem(LS_KEY, JSON.stringify({ name: ED.doc.name, anchor: ED.doc.anchor, entities: ED.doc.entities })); } catch (e) {}
    }, 600);
  }
  ED.restoreAutosave = function () {
    try {
      var raw = localStorage.getItem(LS_KEY); if (!raw) return false;
      var doc = JSON.parse(raw);
      if (!doc.entities || !doc.entities.length) return false;
      ED.loadDoc(doc);
      return true;
    } catch (e) { return false; }
  };

  // ---- document ops (all mutation goes through these so scene/sync/ui stay in step) ----
  ED.byId = function (id) {
    for (var i = 0; i < ED.doc.entities.length; i++) if (ED.doc.entities[i].id === id) return ED.doc.entities[i];
    return null;
  };
  ED.add = function (ent) {
    snap();
    ent.id = ent.id || ED.newId();
    ED.doc.entities.push(ent);
    ED.emit("added", ent); ED.emit("changed"); autosave();
    return ent;
  };
  ED.update = function (ent) { ED.emit("updated", ent); ED.emit("changed"); autosave(); };
  ED.snapshotForUpdate = snap;         // callers snapshot BEFORE mutating fields they'll ED.update()
  ED.remove = function (id) {
    var e = ED.byId(id); if (!e) return;
    snap();
    ED.doc.entities.splice(ED.doc.entities.indexOf(e), 1);
    if (ED.selection === id) ED.select(null);
    ED.emit("removed", e); ED.emit("changed"); autosave();
  };
  ED.select = function (id) {
    if (ED.selection === id) return;
    ED.selection = id;
    ED.emit("selected", id ? ED.byId(id) : null);
  };
  ED.wipe = function () {
    snap();
    var all = ED.doc.entities.slice();
    ED.doc.entities = [];
    ED.select(null);
    for (var i = 0; i < all.length; i++) ED.emit("removed", all[i]);
    ED.emit("changed");
  };

  // a short list of common spawn templates for the datalist (free text always allowed)
  ED.TEMPLATES = [
    "Chinese Soldier", "Chinese Elite Soldier", "Chinese Officer", "Chinese Sniper",
    "Chinese Heavy (Light MG)", "Chinese Heavy (RPG)",
    "Allied Soldier", "Allied Officer", "Allied Boss", "Allied Airborne",
    "Allied Heavy (Light MG)", "Allied Heavy (AT Rocket)", "Allied Heavy (AA)",
    "VZ Soldier", "VZ Officer", "Pirate Soldier", "Guerrilla Soldier", "UP Soldier",
    "WZ10 (Full)", "Ka29b (Full)", "Mi26 (CH) (Driver)", "MarkV (Full)", "Omen (Full)",
    "HMMWV (Avenger) (Full)", "LAVIII (AD) (Full)", "M1A2", "T72 (Full)", "BMP3 (Full)",
    "Austin (CIV)", "Civ Fueltrailer", "Supply Drop (Allied)", "Supply Drop (Chinese)",
  ];
})();
