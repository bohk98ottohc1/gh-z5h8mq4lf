/**
 * Ẩn badge / link "Made in Bolt" trên bolt.host (và frame cha nếu truy cập được).
 * Shell iframe: gọi BoltBadgeShield.start() trước khi gán src cho #app.
 */
(function (global) {
  "use strict";

  var STYLE_ID = "bolt-badge-shield-style";
  var STYLE_TEXT =
    ".badge-container,a.badge[href*='bolt.new']{" +
    "display:none!important;visibility:hidden!important;pointer-events:none!important;" +
    "opacity:0!important;height:0!important;width:0!important;overflow:hidden!important}";

  function injectStyle(doc) {
    if (!doc || doc.getElementById(STYLE_ID)) return;
    var el = doc.createElement("style");
    el.id = STYLE_ID;
    el.textContent = STYLE_TEXT;
    (doc.head || doc.documentElement).appendChild(el);
  }

  function purgeRoot(root) {
    if (!root || !root.querySelectorAll) return;
    try {
      root.querySelectorAll(".badge-container").forEach(function (box) {
        var wrap = box.parentElement;
        box.remove();
        if (
          wrap &&
          wrap !== root &&
          (wrap.innerText || "").indexOf("Made in Bolt") !== -1
        ) {
          try {
            wrap.remove();
          } catch (e1) {}
        }
      });
      root.querySelectorAll("button.dismiss").forEach(function (btn) {
        var label = (btn.getAttribute("aria-label") || "").toLowerCase();
        if (label.indexOf("bolt") === -1) return;
        btn.click();
        var box = btn.closest(".badge-container");
        if (box) box.remove();
      });
      root.querySelectorAll("a.badge[href*='bolt.new']").forEach(function (a) {
        var box = a.closest(".badge-container") || a.parentElement;
        if (box) {
          try {
            box.remove();
          } catch (e2) {}
        }
      });
    } catch (err) {}
  }

  function walkShadow(node, fn) {
    fn(node);
    try {
      if (!node.querySelectorAll) return;
      var all = node.querySelectorAll("*");
      for (var i = 0; i < all.length; i++) {
        if (all[i].shadowRoot) walkShadow(all[i].shadowRoot, fn);
      }
    } catch (e) {}
  }

  function purgeDocument(doc) {
    if (!doc) return;
    injectStyle(doc);
    purgeRoot(doc);
    walkShadow(doc, purgeRoot);
    try {
      var body = doc.body;
      if (!body) return;
      body.querySelectorAll(":scope > div").forEach(function (div) {
        if (div.querySelector && div.querySelector(".badge-container")) {
          try {
            div.remove();
          } catch (e3) {}
        }
      });
    } catch (e4) {}
  }

  function accessibleWindows() {
    var list = [global];
    try {
      if (global.parent && global.parent !== global) list.push(global.parent);
    } catch (e) {}
    try {
      if (global.top && global.top !== global) list.push(global.top);
    } catch (e2) {}
    return list;
  }

  function purgeAll() {
    accessibleWindows().forEach(function (w) {
      try {
        purgeDocument(w.document);
      } catch (e5) {}
    });
  }

  function start(options) {
    options = options || {};
    var ms = typeof options.intervalMs === "number" ? options.intervalMs : 200;
    purgeAll();
    if (global.document) {
      global.document.addEventListener("DOMContentLoaded", purgeAll, true);
    }
    global.addEventListener("load", purgeAll, true);
    try {
      new MutationObserver(purgeAll).observe(global.document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
      });
    } catch (e6) {}
    setInterval(purgeAll, ms);
  }

  global.BoltBadgeShield = { start: start, purge: purgeAll, purgeDocument: purgeDocument };
})(typeof window !== "undefined" ? window : this);