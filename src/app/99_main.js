/* 99_main.js -- boot order: scene (terrain), interaction, UI. */
(function () {
  "use strict";
  var ED = window.ED;
  ED.initScene();
  ED.initEntities();
  ED.initUI();
  if (ED.restoreAutosave()) {
    var nameEl = document.getElementById("missionName");
    if (nameEl) nameEl.value = ED.doc.name;
  }
})();
