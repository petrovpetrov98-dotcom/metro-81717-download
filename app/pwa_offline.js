/* НОМЕРНОЙ — Метро 81-717 · фоновая загрузка изображений для офлайн-работы (iOS PWA)
   Схемы, сканы учебников, неисправности и плакаты сохраняются в кэш после первого запуска. */
(function () {
  "use strict";

  if (!("serviceWorker" in navigator) || !("caches" in window)) return;

  // Должно совпадать с VERSION в sw.js.
  var SW_VERSION = "2.0.28-ios";
  var CACHE_NAME = "metro81717-img-" + SW_VERSION;
  var READY_KEY = "metro_ios_offline_ready_" + SW_VERSION;
  var CONCURRENCY = 4;

  function byId(id) {
    return document.getElementById(id);
  }

  function waitForBoot() {
    return new Promise(function (resolve) {
      var started = Date.now();
      (function check() {
        if (window.MetroUI && window.MetroUI.bootstrapped) return resolve(true);
        if (Date.now() - started > 20000) return resolve(false);
        setTimeout(check, 300);
      })();
    });
  }

  function waitForController() {
    return new Promise(function (resolve) {
      if (navigator.serviceWorker.controller) return resolve(true);
      var timer = setTimeout(function () { resolve(false); }, 15000);
      navigator.serviceWorker.addEventListener("controllerchange", function () {
        clearTimeout(timer);
        resolve(true);
      }, { once: true });
    });
  }

  async function start() {
    if (navigator.onLine === false) return;
    try {
      await navigator.serviceWorker.ready;
    } catch (e) {
      return;
    }
    var controlled = await waitForController();
    if (!controlled) return;
    await waitForBoot();

    var manifest = null;
    try {
      var resp = await fetch("image_manifest.json", { cache: "no-store" });
      if (!resp.ok) return;
      manifest = await resp.json();
    } catch (e) {
      return;
    }
    if (!Array.isArray(manifest) || !manifest.length) return;

    var cache;
    try {
      cache = await caches.open(CACHE_NAME);
    } catch (e) {
      return;
    }

    // Ищем то, чего ещё нет в кэше (например, после прерванной загрузки).
    var missing = [];
    for (var i = 0; i < manifest.length; i += 25) {
      var chunk = manifest.slice(i, i + 25);
      var found = await Promise.all(chunk.map(function (url) {
        return cache.match(url).then(function (hit) { return !!hit; }).catch(function () { return false; });
      }));
      for (var j = 0; j < chunk.length; j++) {
        if (!found[j]) missing.push(chunk[j]);
      }
    }

    var total = manifest.length;
    var done = total - missing.length;
    var failed = 0;
    var right = byId("statusRight");
    var baseText = right ? right.textContent : "";
    var lastPct = -1;

    function updateProgress() {
      if (!right) return;
      var pct = total ? Math.floor((done / total) * 100) : 100;
      if (pct === lastPct) return;
      lastPct = pct;
      right.textContent = "Офлайн-кэш: " + pct + "%";
    }

    if (missing.length) {
      updateProgress();
      var cursor = 0;
      var worker = async function () {
        while (true) {
          var idx = cursor++;
          if (idx >= missing.length) return;
          var url = missing[idx];
          try {
            var res = await fetch(url, { cache: "no-store", headers: { "X-Offline-Prefetch": "1" } });
            if (!res || !res.ok) throw new Error("HTTP " + (res && res.status));
            await cache.put(url, res.clone());
            done++;
            try { if (res.body && res.body.cancel) res.body.cancel().catch(function () {}); } catch (e) {}
          } catch (err) {
            failed++;
          }
          updateProgress();
        }
      };
      var pool = [];
      for (var w = 0; w < CONCURRENCY; w++) pool.push(worker());
      await Promise.all(pool);
    }

    if (right) right.textContent = baseText;

    if (failed === 0) {
      var firstTime = false;
      try {
        firstTime = localStorage.getItem(READY_KEY) !== "1";
        localStorage.setItem(READY_KEY, "1");
      } catch (e) {}
      if (firstTime) {
        try {
          if (window.MetroApp && window.MetroApp.toast) {
            window.MetroApp.toast("Все материалы сохранены — приложение работает без интернета");
          }
        } catch (e) {}
      }
    }
  }

  if (document.readyState === "complete") setTimeout(start, 0);
  else window.addEventListener("load", function () { setTimeout(start, 800); });
})();
