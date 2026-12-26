/* НОМЕРНОЙ — промо-сайт: GitHub Releases, QR-код, интерфейс и фон Hero. */
(function () {
  "use strict";

  /* ============================================================
     GitHub Releases
     ============================================================ */

  var RELEASE_API = "https://api.github.com/repos/petrovpetrov98-dotcom/metro-81717-download/releases/latest";
  var FALLBACK = {
    apk: "https://github.com/petrovpetrov98-dotcom/metro-81717-download/releases/latest/download/Metro_81-717.apk",
    exe: "https://github.com/petrovpetrov98-dotcom/metro-81717-download/releases/download/v2.0.25/81-717.exe"
  };

  var state = {
    version: "v2.0.34",
    winVersion: "v2.0.25",
    apkUrl: FALLBACK.apk,
    exeUrl: FALLBACK.exe,
    apkSize: "168 МБ",
    exeSize: "149 МБ"
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var motionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var reducedMotion = !!motionQuery.matches;

  function updateLinks() {
    $$('[data-dl="apk"]').forEach(function (el) { el.setAttribute("href", state.apkUrl); });
    $$('[data-dl="exe"]').forEach(function (el) { el.setAttribute("href", state.exeUrl); });
    $("[data-ver]").forEach(function (el) { el.textContent = state.version; });
    $$("[data-ver-win]").forEach(function (el) { el.textContent = state.winVersion; });
    $$("[data-apk-size]").forEach(function (el) { el.textContent = state.apkSize; });
    $$("[data-exe-size]").forEach(function (el) { el.textContent = state.exeSize; });
  }

  function formatSize(bytes) {
    if (typeof bytes !== "number" || bytes <= 0) return null;
    var mb = bytes / 1048576;
    return (mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)) + " МБ";
  }

  function loadRelease() {
    updateLinks();
    if (!window.fetch) return;

    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 9000) : 0;

    fetch(RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (res) {
        if (timer) clearTimeout(timer);
        return res.ok ? res.json() : null;
      })
      .then(function (rel) {
        if (!rel) return;
        if (rel.tag_name) state.version = String(rel.tag_name);
        (rel.assets || []).forEach(function (asset) {
          var name = String(asset.name || "").toLowerCase();
          var size = formatSize(asset.size);
          var url = asset.browser_download_url;
          if (name.slice(-4) === ".apk") {
            if (url) state.apkUrl = url;
            if (size) state.apkSize = size;
          } else if (name.slice(-4) === ".exe") {
            if (url) state.exeUrl = url;
            if (size) state.exeSize = size;
          }
        });
        updateLinks();
        refreshQrIfOpen();
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        /* Оставляем базовые ссылки на releases/latest/download. */
      });
  }

  /* ============================================================
     Шапка, появление блоков, 3D-наклон карточек
     ============================================================ */

  function initHeader() {
    var header = $(".site-header");
    if (!header) return;
    var onScroll = function () {
      header.classList.toggle("is-scrolled", window.scrollY > 24);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  function initReveal() {
    var els = $$("[data-reveal]");
    if (!els.length) return;
    if (reducedMotion || !("IntersectionObserver" in window)) {
      els.forEach(function (el) { el.classList.add("is-visible"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    els.forEach(function (el) { io.observe(el); });
  }

  function initTilt() {
    var fine = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (!fine || reducedMotion) return;
    var MAX = 6;

    $$(".tilt").forEach(function (card) {
      var raf = 0;
      var tiltX = 0;
      var tiltY = 0;

      var apply = function () {
        raf = 0;
        card.style.transform =
          "perspective(900px) rotateX(" + tiltX.toFixed(2) + "deg) rotateY(" + tiltY.toFixed(2) + "deg) translateY(-3px)";
      };

      card.addEventListener("pointerenter", function () {
        card.classList.add("is-tilting");
      });

      card.addEventListener("pointermove", function (ev) {
        var r = card.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var px = (ev.clientX - r.left) / r.width;
        var py = (ev.clientY - r.top) / r.height;
        tiltY = (px - 0.5) * MAX * 2;
        tiltX = -(py - 0.5) * MAX * 2;
        card.style.setProperty("--mx", (px * 100).toFixed(1) + "%");
        card.style.setProperty("--my", (py * 100).toFixed(1) + "%");
        if (!raf) raf = requestAnimationFrame(apply);
      });

      card.addEventListener("pointerleave", function () {
        card.classList.remove("is-tilting");
        card.style.transform = "";
      });
    });
  }

  function initTicketDots() {
    var grid = $("[data-dot-grid]");
    if (!grid) return;
    var frag = document.createDocumentFragment();
    for (var i = 0; i < 54; i++) {
      var dot = document.createElement("span");
      dot.className = "dot";
      dot.style.setProperty("--i", String(i));
      frag.appendChild(dot);
    }
    grid.appendChild(frag);
  }

  /* ============================================================
     Превью «Как это выглядит внутри»
     ============================================================ */

  function initPreview() {
    var seg = $(".seg");
    var buttons = $$(".seg-btn");
    var panels = $$(".preview-panel");
    var caption = $("#previewCaption");
    if (!seg || !buttons.length || !panels.length) return;

    var captions = {
      phone: "Экран смартфона: читалка учебника, компактная полоска управления и 7 разделов внизу.",
      desktop: "Экран компьютера: вкладка «Электрические схемы» — схемы 81-717 / 81-714 с зумом и пошаговым описанием работы цепей и аппаратов."
    };

    function setView(view) {
      seg.classList.toggle("is-right", view === "desktop");
      buttons.forEach(function (btn) {
        var active = btn.getAttribute("data-view") === view;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
      panels.forEach(function (panel) {
        var active = panel.getAttribute("data-panel") === view;
        panel.classList.toggle("is-active", active);
        panel.setAttribute("aria-hidden", active ? "false" : "true");
      });
      if (caption && captions[view]) caption.textContent = captions[view];
      fit();
      if (window.requestAnimationFrame) requestAnimationFrame(fit);
    }

    buttons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        setView(btn.getAttribute("data-view"));
      });
    });

    /* Масштабирование макета компьютера строго по ширине .desktop-viewport. */
    var viewport = $(".desktop-viewport");
    var frame = $(".desktop-frame");
    var fit = function () {
      if (!viewport || !frame) return;
      var w = viewport.clientWidth;
      if (!w) return;
      var scale = w / 880;
      frame.style.transform = "scale(" + scale.toFixed(4) + ")";
      viewport.style.height = (540 * scale).toFixed(2) + "px";
    };
    window.addEventListener("resize", fit);
    if ("ResizeObserver" in window && viewport) {
      new ResizeObserver(fit).observe(viewport);
    }
    fit();
  }

  /* ============================================================
     QR-модальное окно (api.qrserver.com)
     ============================================================ */

  var modal = null;
  var qrImage = null;
  var qrNote = null;
  var qrTabs = [];
  var qrTarget = "apk";
  var qrToken = 0;
  var lastFocus = null;

  function siteUrl() {
    var href = window.location.href.split("#")[0];
    return /^https?:$/i.test(window.location.protocol) ? href : null;
  }

  function renderQr() {
    if (!qrImage || !qrNote) return;
    var token = ++qrToken;
    var site = siteUrl();

    qrTabs.forEach(function (tab) {
      var isSite = tab.getAttribute("data-qr-target") === "site";
      tab.classList.toggle("is-disabled", isSite && !site);
      tab.classList.toggle("is-active", tab.getAttribute("data-qr-target") === qrTarget);
      tab.setAttribute("aria-selected", tab.getAttribute("data-qr-target") === qrTarget ? "true" : "false");
    });

    if (qrTarget === "site" && !site) {
      qrNote.textContent = "Страница открыта локально, поэтому QR на сайт недоступен. Используйте вкладку «Скачать APK».";
      qrNote.classList.remove("is-error");
      return;
    }

    var url = qrTarget === "apk" ? state.apkUrl : site;
    qrImage.classList.remove("is-ready");
    qrNote.classList.remove("is-error");
    qrNote.textContent = "Готовим QR-код…";

    var img = new Image();
    img.onload = function () {
      if (token !== qrToken) return;
      qrImage.src = img.src;
      qrImage.classList.add("is-ready");
      if (qrTarget === "apk") {
        qrNote.textContent = "QR ведёт на прямую загрузку APK · " + state.version;
      } else {
        qrNote.textContent = "QR открывает эту страницу на смартфоне.";
      }
    };
    img.onerror = function () {
      if (token !== qrToken) return;
      qrImage.classList.remove("is-ready");
      qrNote.classList.add("is-error");
      qrNote.textContent = "Не удалось построить QR-код. Откройте ссылку вручную: " + url;
    };
    img.src =
      "https://api.qrserver.com/v1/create-qr-code/?size=440x440&margin=12&data=" +
      encodeURIComponent(url);
  }

  function refreshQrIfOpen() {
    if (modal && modal.classList.contains("is-open")) renderQr();
  }

  function openModal() {
    if (!modal) return;
    lastFocus = document.activeElement;
    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
    document.documentElement.style.overflow = "hidden";
    renderQr();
    var closeBtn = $(".modal-close", modal);
    if (closeBtn && closeBtn.focus) closeBtn.focus();
  }

  function closeModal() {
    if (!modal) return;
    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
    document.documentElement.style.overflow = "";
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function initModal() {
    modal = $("#qrModal");
    qrImage = $("#qrImage");
    qrNote = $("#qrNote");
    if (!modal) return;
    qrTabs = $$(".qr-tab", modal);

    $$("[data-qr]").forEach(function (btn) {
      btn.addEventListener("click", openModal);
    });
    $$("[data-close-modal]", modal).forEach(function (el) {
      el.addEventListener("click", closeModal);
    });
    qrTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        if (tab.classList.contains("is-disabled")) return;
        qrTarget = tab.getAttribute("data-qr-target");
        renderQr();
      });
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && modal.classList.contains("is-open")) closeModal();
    });
  }

  /* ============================================================
     Модальное окно установки на iPhone (iOS PWA)
     ============================================================ */

  var IOS_APP_FALLBACK = "https://petrovpetrov98-dotcom.github.io/metro-81717-download/app/";
  var iosModal = null;
  var iosQrImage = null;
  var iosQrNote = null;
  var iosLastFocus = null;
  var iosQrToken = 0;

  function iosAppUrl() {
    if (!/^https?:$/i.test(window.location.protocol)) return IOS_APP_FALLBACK;
    try {
      return new URL("app/", window.location.href.split("#")[0]).href;
    } catch (e) {
      return IOS_APP_FALLBACK;
    }
  }

  function renderIosQr() {
    if (!iosQrImage || !iosQrNote) return;
    var token = ++iosQrToken;
    var url = iosAppUrl();
    var openLink = $("#iosOpenLink");
    if (openLink) openLink.setAttribute("href", "./app/");
    iosQrImage.classList.remove("is-ready");
    iosQrNote.classList.remove("is-error");
    iosQrNote.textContent = "Готовим QR-код…";
    var img = new Image();
    img.onload = function () {
      if (token !== iosQrToken) return;
      iosQrImage.src = img.src;
      iosQrImage.classList.add("is-ready");
      iosQrNote.textContent = "Наведите камеру iPhone на QR-код — откроется веб-приложение.";
    };
    img.onerror = function () {
      if (token !== iosQrToken) return;
      iosQrImage.classList.remove("is-ready");
      iosQrNote.classList.add("is-error");
      iosQrNote.textContent = "Не удалось построить QR-код. Откройте ссылку вручную: " + url;
    };
    img.src =
      "https://api.qrserver.com/v1/create-qr-code/?size=360x360&margin=12&data=" +
      encodeURIComponent(url);
  }

  function openIosModal() {
    if (!iosModal) return;
    iosLastFocus = document.activeElement;
    iosModal.classList.add("is-open");
    iosModal.setAttribute("aria-hidden", "false");
    document.documentElement.style.overflow = "hidden";
    renderIosQr();
    var closeBtn = $(".modal-close", iosModal);
    if (closeBtn && closeBtn.focus) closeBtn.focus();
  }

  function closeIosModal() {
    if (!iosModal) return;
    iosModal.classList.remove("is-open");
    iosModal.setAttribute("aria-hidden", "true");
    document.documentElement.style.overflow = "";
    if (iosLastFocus && iosLastFocus.focus) iosLastFocus.focus();
  }

  function initIosModal() {
    iosModal = $("#iosModal");
    iosQrImage = $("#iosQrImage");
    iosQrNote = $("#iosQrNote");
    if (!iosModal) return;
    $$("[data-ios]").forEach(function (btn) {
      btn.addEventListener("click", openIosModal);
    });
    $$("[data-close-ios]", iosModal).forEach(function (el) {
      el.addEventListener("click", closeIosModal);
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && iosModal.classList.contains("is-open")) closeIosModal();
    });
  }

  /* ============================================================
     Hero: видео состава 81-717.5, параллакс и частицы
     ============================================================ */

  var THREE_FALLBACK = "https://unpkg.com/three@0.160.0/build/three.min.js";

  function ensureThree() {
    if (window.THREE) return Promise.resolve(window.THREE);
    return new Promise(function (resolve) {
      var s = document.createElement("script");
      s.src = THREE_FALLBACK;
      s.async = true;
      s.onload = function () { resolve(window.THREE || null); };
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
  }

  function initHero() {
    var hero = $("#hero");
    var bg = $(".hero-bg");
    var video = $("#heroVideo");
    var canvas = $("#heroCanvas");
    var wrap = $(".hero-canvas-wrap");
    if (!hero || !bg) return;

    function useFallback() {
      bg.classList.add("is-fallback");
      if (video) video.style.display = "none";
    }

    if (video) {
      /* iOS Safari / Android Chrome: автозапуск без звука и без полноэкранного режима. */
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.setAttribute("muted", "");

      var tryPlay = function () {
        if (bg.classList.contains("is-fallback") || !video.paused) return;
        var p = video.play();
        if (p && typeof p.catch === "function") p.catch(function () {});
      };

      video.addEventListener("error", useFallback);
      video.addEventListener("loadeddata", function () {
        bg.classList.remove("is-fallback");
        tryPlay();
      });
      video.addEventListener("canplay", tryPlay);

      if (video.error) useFallback();
      tryPlay();

      /* Если автозапуск заблокирован, запускаем после первого касания или возврата на вкладку. */
      document.addEventListener("pointerdown", tryPlay, { passive: true });
      document.addEventListener("touchstart", tryPlay, { passive: true });
      document.addEventListener("visibilitychange", function () {
        if (!document.hidden) tryPlay();
      });
    }

    if (!reducedMotion) {
      if (window.THREE) {
        startParticles(window.THREE, canvas, wrap, hero);
      } else {
        ensureThree().then(function (THREE) {
          if (THREE) startParticles(THREE, canvas, wrap, hero);
          else if (canvas) canvas.style.display = "none";
        });
      }
    }

    if (reducedMotion) return;

    /* Мягкий параллакс фото: мышь, наклон телефона, прокрутка. */
    var target = { x: 0, y: 0 };
    var cur = { x: 0, y: 0, s: 0, ts: 0 };

    function updateScroll() {
      var h = hero.offsetHeight || window.innerHeight || 1;
      cur.ts = Math.min(1, Math.max(0, (window.scrollY || 0) / h));
    }
    window.addEventListener("scroll", updateScroll, { passive: true });
    updateScroll();
    cur.s = cur.ts;

    hero.addEventListener("pointermove", function (ev) {
      var r = hero.getBoundingClientRect();
      if (!r.width || !r.height) return;
      target.x = Math.max(-1, Math.min(1, ((ev.clientX - r.left) / r.width) * 2 - 1));
      target.y = Math.max(-1, Math.min(1, ((ev.clientY - r.top) / r.height) * 2 - 1));
    }, { passive: true });
    hero.addEventListener("pointerleave", function () {
      target.x = 0;
      target.y = 0;
    });
    window.addEventListener("deviceorientation", function (ev) {
      if (typeof ev.gamma !== "number" || typeof ev.beta !== "number") return;
      target.x = Math.max(-1, Math.min(1, ev.gamma / 28));
      target.y = Math.max(-1, Math.min(1, (ev.beta - 42) / 28));
    }, { passive: true });

    var heroVisible = true;
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        heroVisible = entries[0].isIntersecting;
      }, { threshold: 0.01 }).observe(hero);
    }

    var last = performance.now();
    function tick(now) {
      requestAnimationFrame(tick);
      if (!heroVisible || document.hidden) {
        last = now;
        return;
      }
      var dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      var k = Math.min(1, dt * 4.5);
      cur.x += (target.x - cur.x) * k;
      cur.y += (target.y - cur.y) * k;
      cur.s += (cur.ts - cur.s) * Math.min(1, dt * 5);
      bg.style.setProperty("--px", cur.x.toFixed(4));
      bg.style.setProperty("--py", cur.y.toFixed(4));
      bg.style.setProperty("--sp", cur.s.toFixed(4));
    }
    requestAnimationFrame(tick);
  }

  /* Лёгкие парящие частицы над фоном (без 3D-модели вагона). */
  function startParticles(THREE, canvas, wrap, hero) {
    if (!canvas || !wrap) return;
    try {
      var isMobile = !!(window.matchMedia && window.matchMedia("(max-width: 760px)").matches);
      var renderer = new THREE.WebGLRenderer({
        canvas: canvas,
        antialias: false,
        alpha: true,
        powerPreference: "low-power"
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.6));
      renderer.setClearColor(0x000000, 0);

      var scene = new THREE.Scene();
      var camera = new THREE.PerspectiveCamera(55, 1, 0.1, 60);
      camera.position.z = 12;

      var count = isMobile ? 70 : 150;
      var pos = new Float32Array(count * 3);
      var col = new Float32Array(count * 3);
      var seed = new Float32Array(count);
      var palette = [new THREE.Color(0x7dd3fc), new THREE.Color(0x34d399), new THREE.Color(0xe8f1fb)];
      for (var i = 0; i < count; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 30;
        pos[i * 3 + 1] = (Math.random() - 0.5) * 17;
        pos[i * 3 + 2] = -6 + Math.random() * 14;
        var c = palette[i % palette.length];
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
        seed[i] = Math.random() * Math.PI * 2;
      }

      var geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      var mat = new THREE.PointsMaterial({
        size: isMobile ? 0.09 : 0.11,
        vertexColors: true,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true
      });
      var points = new THREE.Points(geo, mat);
      scene.add(points);

      function resize() {
        var w = wrap.clientWidth;
        var h = wrap.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
      window.addEventListener("resize", resize);
      if ("ResizeObserver" in window) new ResizeObserver(resize).observe(wrap);
      resize();

      var visible = true;
      if ("IntersectionObserver" in window) {
        new IntersectionObserver(function (entries) {
          visible = entries[0].isIntersecting;
        }, { threshold: 0.01 }).observe(hero);
      }

      var tx = 0, ty = 0, px = 0, py = 0, t = 0;
      var lastT = performance.now();
      hero.addEventListener("pointermove", function (ev) {
        tx = (ev.clientX / window.innerWidth - 0.5) * 2;
        ty = (ev.clientY / window.innerHeight - 0.5) * 2;
      }, { passive: true });

      function frame(now) {
        requestAnimationFrame(frame);
        if (!visible || document.hidden) {
          lastT = now;
          return;
        }
        var dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
        lastT = now;
        t += dt;
        px += (tx - px) * Math.min(1, dt * 2.2);
        py += (ty - py) * Math.min(1, dt * 2.2);

        var arr = geo.attributes.position.array;
        for (var j = 0; j < count; j++) {
          var ix = j * 3;
          arr[ix + 1] += dt * (0.1 + (j % 5) * 0.035);
          arr[ix] += Math.sin(t * 0.35 + seed[j]) * dt * 0.08;
          if (arr[ix + 1] > 8.5) {
            arr[ix + 1] = -8.5;
            arr[ix] = (Math.random() - 0.5) * 30;
          }
        }
        geo.attributes.position.needsUpdate = true;
        points.rotation.y = px * 0.09;
        points.rotation.x = py * 0.06;
        mat.opacity = 0.4 + 0.12 * Math.sin(t * 0.8);
        renderer.render(scene, camera);
      }
      requestAnimationFrame(frame);
    } catch (err) {
      if (canvas) canvas.style.display = "none";
    }
  }

  /* ============================================================
     Запуск
     ============================================================ */

  initHeader();
  initReveal();
  initTilt();
  initTicketDots();
  initPreview();
  initModal();
  initIosModal();
  loadRelease();
  initHero();
})();
