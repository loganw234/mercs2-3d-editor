/* 99_main.js -- boot order: scene (terrain), interaction, UI. */
(function () {
  "use strict";
  var ED = window.ED;
  ED.initScene();
  if (ED.initBuildings) ED.initBuildings();
  ED.initEntities();
  ED.initUI();
  if (ED.initC3Align) ED.initC3Align();
  if (ED.restoreAutosave()) {
    var nameEl = document.getElementById("missionName");
    if (nameEl) nameEl.value = ED.doc.name;
  }
})();
