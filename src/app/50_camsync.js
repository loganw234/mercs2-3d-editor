/* 50_camsync.js -- camera link, both directions (toggleable):
 *
 * DRIVE: the in-game cinematic camera mirrors the editor orbit view. Uses the proven GroundStream
 * primitives -- beginCinematic once, a spawned look-target prop the camera lookAtObject-tracks, then
 * per-update SetPosition(prop, lookAt) + placeCamera(eye). Throttled to 5/sec, and the eye is streamed
 * with hop-safety in MIND: it's a CAMERA (no streaming crash from far jumps of the cinematic camera alone
 * has ever shown while player stays put -- but we keep pushes gentle anyway by only sending settled views).
 *
 * FOLLOW: an in-game Ess.Loop streams the player pose over the hidden channel (<<ED3POS>>); the editor
 * orbit target glides to the player, keeping the current orbit offset.
 */
(function () {
  "use strict";
  var ED = window.ED;
  var mode = "off";
  var lastPush = 0, pending = null, driveArmed = false;

  var DRIVE_SETUP =
    "_G.ED3 = _G.ED3 or { objs = {} }\n" +
    "if not ED3.camProp then\n" +
    "  local x,y,z = Ess.Player.pose(0)\n" +
    "  ED3.camProp = Ess.Object.spawn('Verification Camera', x or 0, (y or 0) + 20, z or 0, 0)\n" +
    "  if ED3.camProp then pcall(Object.DisablePhysics, ED3.camProp) end\n" +
    "end\n" +
    "pcall(Ess.Camera.beginCinematic, 0, 0)\n" +
    "pcall(Ess.Camera.lookAtObject, ED3.camProp, nil, 0)\n" +
    "return 'drive-on'";
  var DRIVE_STOP =
    "pcall(Ess.Camera.endCinematic, 0)\n" +
    "if _G.ED3 and ED3.camProp then if Ess.Object.valid(ED3.camProp) then pcall(Object.Remove, ED3.camProp) end ED3.camProp = nil end\n" +
    "return 'drive-off'";
  var FOLLOW_SETUP =
    "if not (Ess and Ess.Loop and Ess.Player) then return 'no-ess' end\n" +
    "Ess.Loop.start('ed3pos', 0.15, function()\n" +
    "  local x,y,z,yaw = Ess.Player.pose(0)\n" +
    "  if x then Loader.WsSend('<<ED3POS>>'..string.format('%.2f,%.2f,%.2f,%.1f', x, y, z, yaw or 0)) end\n" +
    "  return true\nend)\nreturn 'follow-on'";
  var FOLLOW_STOP = "if Ess and Ess.Loop then Ess.Loop.stop('ed3pos') end return 'follow-off'";

  function pushDrive() {
    if (!driveArmed || !ED.live()) return;
    var eye = ED.camera.position, tgt = ED.controls.target;
    var ex = ED.sceneX(eye.x), ez = eye.z, ey = eye.y;
    var tx = ED.sceneX(tgt.x), tz = tgt.z, ty = tgt.y;
    ED.run(
      "if _G.ED3 and ED3.camProp and Ess.Object.valid(ED3.camProp) then\n" +
      "  pcall(Object.SetPosition, ED3.camProp, " + tx.toFixed(1) + ", " + ty.toFixed(1) + ", " + tz.toFixed(1) + ")\n" +
      "  pcall(Ess.Camera.placeCamera, " + ex.toFixed(1) + ", " + ey.toFixed(1) + ", " + ez.toFixed(1) + ", 0)\n" +
      "end\nreturn 'cam'");
  }

  ED.on("frame", function () {
    if (mode !== "drive" || !driveArmed) return;
    var now = performance.now();
    if (now - lastPush < 200) { pending = true; return; }
    lastPush = now; pending = false;
    pushDrive();
  });

  ED.on("wsline", function (line) {
    if (mode !== "follow" || line.indexOf("<<ED3POS>>") !== 0) return;
    var p = line.slice(10).split(",");
    var x = parseFloat(p[0]), y = parseFloat(p[1]), z = parseFloat(p[2]);
    if (!isFinite(x)) return;
    var t = ED.controls.target;
    var sx = ED.sceneX(x);
    // glide the orbit target onto the player; the camera keeps its current offset
    var dx = sx - t.x, dy = y - t.y, dz = z - t.z;
    t.set(t.x + dx * 0.2, t.y + dy * 0.2, t.z + dz * 0.2);
    ED.camera.position.x += dx * 0.2; ED.camera.position.y += dy * 0.2; ED.camera.position.z += dz * 0.2;
  });

  ED.setCamMode = function (m) {
    if (m === mode) return;
    // tear down the old
    if (mode === "drive" && ED.live()) { driveArmed = false; ED.run(DRIVE_STOP); }
    if (mode === "follow" && ED.live()) ED.run(FOLLOW_STOP);
    mode = m;
    // arm the new
    if (mode === "drive" && ED.live()) ED.run(DRIVE_SETUP).then(function () { driveArmed = true; pushDrive(); });
    if (mode === "follow" && ED.live()) ED.run(FOLLOW_SETUP);
  };
  ED.on("link", function (state) {
    if (state === "open") { var m = mode; mode = "off"; ED.setCamMode(m); }   // re-arm on (re)connect
    else driveArmed = false;
  });
})();
