/* 30_bridge.js -- game link over the lua-bridge WebSocket (vendored ess-bridge.js, same as the webmap).
 * Exposes ED.bridge (EssBridge or null), ED.live(), ED.run(code) -> Promise, and dispatches hidden-channel
 * telemetry lines to subscribers via ED.on("wsline", fn). */
(function () {
  "use strict";
  var ED = window.ED;
  var URL = "ws://127.0.0.1:27050";

  ED.bridge = null;
  ED.live = function () { return !!(ED.bridge && ED.bridge.state === "open"); };
  ED.run = function (code) {
    if (!ED.live()) return Promise.resolve(null);
    return ED.bridge.run(code).catch(function () { return null; });
  };

  function setDot(state) {
    var dot = document.getElementById("liveDot"); if (dot) dot.className = "dot " + state;
    var btn = document.getElementById("connectBtn");
    if (btn) btn.textContent = state === "open" ? "Disconnect" : (state === "connecting" ? "Connecting…" : "Connect to game");
    ED.emit("link", state);
  }

  ED.connect = function () {
    if (ED.bridge && (ED.bridge.state === "open" || ED.bridge.state === "connecting")) { ED.disconnect(); return; }
    var b = new EssBridge(URL, { autoReconnect: true });
    ED.bridge = b;
    b.onLog = function () {};
    b.onData = function (line) { if (line) ED.emit("wsline", line); };
    b.onStatus = setDot;
    setDot("connecting");
    b.connect().catch(function () {});
  };
  ED.disconnect = function () {
    if (ED.bridge) { try { ED.bridge.close(); } catch (e) {} ED.bridge = null; }
    setDot("closed");
  };
})();
