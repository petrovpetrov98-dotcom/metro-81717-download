/* НОМЕРНОЙ — Метро 81-717 · Service Worker для офлайн-работы (iOS Safari / GitHub Pages) */
(function () {
  "use strict";

  var VERSION = "2.0.33-ios";
  var CORE_CACHE = "metro81717-core-" + VERSION;
  var DATA_CACHE = "metro81717-data-" + VERSION;
  var IMAGE_CACHE = "metro81717-img-" + VERSION;

  // Лимит числа картинок в кэше (в приложении 802 изображения).
  var IMAGE_MAX_ENTRIES = 1000;

  // Оболочка интерфейса: без неё приложение не запустится офлайн.
  var CORE_ASSETS = [
    "./",
    "./index.html",
    "./manifest.json",
    "./image_manifest.json",
    "./pwa_offline.js",
    "./faults.css",
    "./style.css",
    "./mobile_native.css",
    "./offline_bundle.js",
    "./android_bridge.js",
    "./ranks.js",
    "./dev_panel.js",
    "./mobile_qr.js",
    "./tests.js",
    "./tickets.js",
    "./schemes.js",
    "./books.js",
    "./mobile_ux.js",
    "./faults.js",
    "./app.js",
    "./schedule.css",
    "./schedule.js",
    "./ocr_import.js",
    "./ocr/tesseract.min.js",
    "./ocr/worker.min.js",
    "./ocr/core/tesseract-core-lstm.js",
    "./ocr/core/tesseract-core-lstm.wasm",
    "./ocr/core/tesseract-core-lstm.wasm.js",
    "./ocr/core/tesseract-core-simd-lstm.js",
    "./ocr/core/tesseract-core-simd-lstm.wasm",
    "./ocr/core/tesseract-core-simd-lstm.wasm.js",
    "./ocr/lang/rus.traineddata.gz",
    "./ocr/lang/eng.traineddata.gz",
    "./icons/icon-192.png",
    "./icons/icon-512.png",
    "./icons/apple-touch-icon.png"
  ];

  // Данные: билеты, схемы, неисправности (индекс и изображения), тексты книг.
  var DATA_ASSETS = [
    "./data/faults.json",
    "./data/tickets.json",
    "./data/library.json",
    "./data/toc.json",
    "./data/quiz.json",
    "./data/settings.json",
    "./data/interactive_schemes.json",
    "./data/pages/isi.json",
    "./data/pages/idp.json",
    "./data/pages/electric.json",
    "./data/pages/mechanics.json",
    "./data/pages/pneumatic.json",
    "./prep_81717_6/ocr_pages.json",
    "./prep_81717_6/schemes_index.json"
  ];

  function safePut(cacheName, request, response) {
    return caches.open(cacheName).then(function (cache) {
      return cache.put(request, response).catch(function () {
        return null;
      });
    });
  }

  function precacheList(cacheName, list, tolerant) {
    return caches.open(cacheName).then(function (cache) {
      return Promise.all(
        list.map(function (url) {
          return fetch(url, { cache: "reload" })
            .then(function (res) {
              if (!res || !res.ok) throw new Error("bad response " + url);
              return cache.put(url, res);
            })
            .catch(function (err) {
              if (!tolerant) throw err;
              return null;
            });
        })
      );
    });
  }

  self.addEventListener("install", function (event) {
    event.waitUntil(
      precacheList(CORE_CACHE, CORE_ASSETS, false)
        .catch(function () {
          return null;
        })
        .then(function () {
          return precacheList(DATA_CACHE, DATA_ASSETS, true);
        })
        .then(function () {
          return self.skipWaiting();
        })
    );
  });

  self.addEventListener("activate", function (event) {
    event.waitUntil(
      caches
        .keys()
        .then(function (keys) {
          return Promise.all(
            keys.map(function (key) {
              if (key.indexOf("metro81717-") === 0 && key !== CORE_CACHE && key !== DATA_CACHE && key !== IMAGE_CACHE) {
                return caches.delete(key);
              }
              return null;
            })
          );
        })
        .then(function () {
          return self.clients.claim();
        })
    );
  });

  function isImageRequest(url) {
    return /\.(webp|png|jpe?g|gif|svg|ico)$/i.test(url.pathname);
  }

  // Кладём картинку в кэш только если не превышен лимит и не кончилась квота.
  function cacheImage(request, response) {
    return caches.open(IMAGE_CACHE).then(function (cache) {
      return cache.keys().then(function (keys) {
        if (keys.length >= IMAGE_MAX_ENTRIES) return null;
        return cache.put(request, response).catch(function () {
          return null;
        });
      });
    }).catch(function () {
      return null;
    });
  }

  self.addEventListener("fetch", function (event) {
    var request = event.request;
    if (request.method !== "GET") return;

    var url;
    try {
      url = new URL(request.url);
    } catch (e) {
      return;
    }
    if (url.origin !== self.location.origin) return;

    // Навигация: сеть, при отсутствии сети — кэшированный index.html.
    if (request.mode === "navigate") {
      event.respondWith(
        fetch(request)
          .then(function (res) {
            safePut(CORE_CACHE, "./index.html", res.clone());
            return res;
          })
          .catch(function () {
            return caches.match("./index.html").then(function (hit) {
              return hit || caches.match("./");
            });
          })
      );
      return;
    }

    var isImage = isImageRequest(url);
    // Фоновая загрузка (pwa_offline.js) сама кладёт картинку в кэш.
    var isPrefetch = false;
    try {
      isPrefetch = request.headers.get("X-Offline-Prefetch") === "1";
    } catch (e) {}

    // Картинки: сначала кэш, потом сеть с мягким кэшированием.
    if (isImage) {
      event.respondWith(
        caches.match(request).then(function (hit) {
          if (hit) return hit;
          return fetch(request).then(function (res) {
            if (res && res.ok && !isPrefetch) cacheImage(request, res.clone());
            return res;
          });
        })
      );
      return;
    }

    // Остальные файлы (js/css/json): сеть с обновлением кэша, офлайн — кэш.
    event.respondWith(
      fetch(request)
        .then(function (res) {
          if (res && res.ok) {
            var target = /\.json$/i.test(url.pathname) ? DATA_CACHE : CORE_CACHE;
            safePut(target, request, res.clone());
          }
          return res;
        })
        .catch(function () {
          return caches.match(request).then(function (hit) {
            if (hit) return hit;
            return caches.match("./index.html");
          });
        })
    );
  });
})();
