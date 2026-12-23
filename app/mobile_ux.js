(function () {
  "use strict";

  /* ============================================================
     Metro 81-717 — мобильный интерфейс (одна рука)
     - компактные выпадающие выборы (учебник, режим, линия, станция)
     - плавающие кнопки масштаба (+ / − / Сброс)
     - свайп страниц, перетаскивание и щипковый зум пальцем
     - адаптация разметки после каждого рендера
     ============================================================ */

  var TOUCH = { support: "ontouchstart" in window || navigator.maxTouchPoints > 0 };

  function getApp() { return window.MetroApp || {}; }
  function activeTab() {
    var app = getApp();
    try { return app.activeTab ? app.activeTab() : null; } catch (e) { return null; }
  }
  function clampVal(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dist(touches) {
    if (touches.length < 2) return 0;
    var dx = touches[0].clientX - touches[1].clientX;
    var dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function centerOf(touches) {
    var x = 0, y = 0;
    for (var i = 0; i < touches.length; i++) { x += touches[i].clientX; y += touches[i].clientY; }
    return { x: x / touches.length, y: y / touches.length };
  }
  function closeOtherPanels(except) {
    var nodes = document.querySelectorAll(".mob-open");
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i] !== except) nodes[i].classList.remove("mob-open");
    }
  }
  function makePickerButton(cls, label, value) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mob-picker-btn " + cls;
    btn.innerHTML = '<span class="mpb-label">' + label + '</span><b>' + value +
      '</b><span class="mpb-arrow">▾</span>';
    return btn;
  }

  /* --------------------------------------------------------- 1. books: picker + zoom + swipe/pinch */
  function bookGoPage(delta) {
    var app = getApp();
    var tab = activeTab();
    if (!tab) return;
    var book = app.bookById ? app.bookById(tab.bookDoc) : null;
    var cur = tab.bookPage || 1;
    var max = (book && book.pages) ? book.pages : 9999;
    var next = clampVal(cur + delta, 1, max);
    if (next === cur) return;
    tab.bookPage = next;
    tab.bookPanX = 0; tab.bookPanY = 0;
    if (app.saveState) app.saveState();
    var books = window.MetroModules && window.MetroModules.books;
    if (books && books.loadBookPage) books.loadBookPage(tab);
  }

  function bindTextSwipe() {
    var textEl = document.getElementById("readerText");
    if (!textEl || textEl.dataset.bookSwipe === "1") return;
    textEl.dataset.bookSwipe = "1";
    var sx = 0, sy = 0, tracking = false;
    textEl.addEventListener("touchstart", function (ev) {
      if (ev.touches.length !== 1) { tracking = false; return; }
      tracking = true;
      sx = ev.touches[0].clientX;
      sy = ev.touches[0].clientY;
    }, { passive: true });
    textEl.addEventListener("touchend", function (ev) {
      if (!tracking) return;
      tracking = false;
      var t = ev.changedTouches && ev.changedTouches[0];
      if (!t) return;
      var dx = t.clientX - sx;
      var dy = t.clientY - sy;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        bookGoPage(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
  }

  function bindBookTouch() {
    var stage = document.getElementById("readerStage");
    var page = document.getElementById("readerPage");
    if (!stage || !page) return;
    if (stage.dataset.bookTouch === "1") return;
    stage.dataset.bookTouch = "1";

    var mode = null; // swipe | pan | pinch
    var startX = 0, startY = 0, curX = 0, curY = 0;
    var startPanX = 0, startPanY = 0;
    var startDist = 0, startZoom = 1, startCenter = null, startTx = 0, startTy = 0;
    var THRESHOLD = 60;
    var moved = false;
    var lastTapTime = 0, lastTapX = 0, lastTapY = 0;

    function bookMod() { return window.MetroModules && window.MetroModules.books; }
    function applyZoom(tab) {
      var books = bookMod();
      if (books && books.applyReaderZoom) books.applyReaderZoom(tab);
    }
    function goPage(delta) { bookGoPage(delta); }

    stage.addEventListener("touchstart", function (ev) {
      var tab = activeTab();
      if (!tab) return;
      var z = clampVal(tab.bookZoom || 1, 0.5, 3.5);
      var rot = ((tab.bookRotate || 0) % 360 + 360) % 360;
      if (ev.touches.length >= 2) {
        mode = "pinch";
        startDist = dist(ev.touches);
        startZoom = z;
        startCenter = centerOf(ev.touches);
        startPanX = tab.bookPanX || 0;
        startPanY = tab.bookPanY || 0;
        page.style.transition = "none";
        page.style.transform = "";
        ev.preventDefault();
        return;
      }
      var t = ev.touches[0];
      startX = t.clientX; startY = t.clientY; curX = startX; curY = startY;
      moved = false;
      startPanX = tab.bookPanX || 0;
      startPanY = tab.bookPanY || 0;
      if (z > 1.02 || rot !== 0) {
        mode = "pan";
        page.classList.remove("swipe-tracking");
      } else {
        mode = "swipe";
        page.classList.add("swipe-tracking");
        page.style.transition = "none";
        // не вызываем preventDefault: вертикальная прокрутка скана остаётся нативной
      }
    }, { passive: false });

    stage.addEventListener("touchmove", function (ev) {
      var tab = activeTab();
      if (!tab || !mode) return;
      if (ev.touches.length >= 2) {
        if (mode !== "pinch") {
          mode = "pinch";
          startDist = dist(ev.touches);
          startZoom = clampVal(tab.bookZoom || 1, 0.5, 3.5);
          startPanX = tab.bookPanX || 0;
          startPanY = tab.bookPanY || 0;
          page.style.transform = "";
          page.style.transition = "none";
        }
        var d = dist(ev.touches);
        if (startDist > 0) {
          var nextZoom = clampVal(startZoom * (d / startDist), 0.5, 3.5);
          tab.bookZoom = nextZoom;
          applyZoom(tab);
        }
        ev.preventDefault();
        return;
      }
      var t = ev.touches[0];
      if (mode === "pinch") {
        mode = "pan";
        startX = t.clientX; startY = t.clientY;
        startPanX = tab.bookPanX || 0;
        startPanY = tab.bookPanY || 0;
        return;
      }
      if (mode === "pan") {
        try { stage.style.touchAction = "none"; } catch (e) { }
        if (Math.abs(t.clientX - startX) + Math.abs(t.clientY - startY) > 8) moved = true;
        tab.bookPanX = startPanX + (t.clientX - startX);
        tab.bookPanY = startPanY + (t.clientY - startY);
        applyZoom(tab);
        ev.preventDefault();
        return;
      }
      if (mode === "swipe") {
        curX = t.clientX; curY = t.clientY;
        var dx = curX - startX;
        var dy = curY - startY;
        if (Math.abs(dx) + Math.abs(dy) > 8) moved = true;
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 12) {
          page.style.transform = "translate3d(" + dx + "px,0,0)";
          ev.preventDefault();
        } else if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 16) {
          mode = null;
          page.classList.remove("swipe-tracking");
          page.style.transform = "";
        }
      }
    }, { passive: false });

    function endTouch(ev) {
      var wasMode = mode;
      if (ev && ev.touches && ev.touches.length === 1) {
        // остался один палец после щипка — продолжаем перетаскивание
        var tab = activeTab();
        var t = ev.touches[0];
        mode = tab && (tab.bookZoom || 1) > 1.02 ? "pan" : null;
        startX = t.clientX; startY = t.clientY;
        if (tab) { startPanX = tab.bookPanX || 0; startPanY = tab.bookPanY || 0; }
        return;
      }
      mode = null;
      try { stage.style.touchAction = "pan-y"; } catch (e) { }
      page.classList.remove("swipe-tracking");
      page.style.transition = "transform 0.22s cubic-bezier(0.4, 0, 0.2, 1)";
      page.style.transform = "";
      if (wasMode === "swipe") {
        var dx = curX - startX;
        if (dx < -THRESHOLD) goPage(1);
        else if (dx > THRESHOLD) goPage(-1);
      }
      // двойной тап — сброс масштаба
      var now = Date.now();
      var tx = ev && ev.changedTouches && ev.changedTouches[0] ? ev.changedTouches[0].clientX : curX;
      var ty = ev && ev.changedTouches && ev.changedTouches[0] ? ev.changedTouches[0].clientY : curY;
      if (!moved && wasMode !== "pinch") {
        if (now - lastTapTime < 340 && Math.abs(tx - lastTapX) < 36 && Math.abs(ty - lastTapY) < 36) {
          var tab2 = activeTab();
          if (tab2) {
            tab2.bookZoom = 1;
            tab2.bookPanX = 0;
            tab2.bookPanY = 0;
            applyZoom(tab2);
            var a2 = getApp();
            if (a2.saveState) a2.saveState();
            page.style.transition = "transform 0.2s ease";
          }
          lastTapTime = 0;
        } else {
          lastTapTime = now; lastTapX = tx; lastTapY = ty;
        }
      } else {
        lastTapTime = 0;
      }
      startX = 0; startY = 0; curX = 0; curY = 0;
    }
    stage.addEventListener("touchend", endTouch, { passive: true });
    stage.addEventListener("touchcancel", function () {
      mode = null;
      page.classList.remove("swipe-tracking");
      page.style.transition = "";
      page.style.transform = "";
    });
  }

  function enhanceBooks(app) {
    var reader = document.querySelector(".book-reader");
    if (!reader) return;
    var side = reader.querySelector(".reader-side");
    var main = reader.querySelector(".reader-main");
    if (side && !reader.querySelector(".mob-book-picker")) {
      var tab = activeTab();
      var book = (app.bookById && tab) ? app.bookById(tab.bookDoc) : null;
      var btn = makePickerButton("mob-book-picker", "Учебник", app.esc(book ? book.short : "Выбрать"));
      var toolbar = reader.querySelector(".reader-toolbar");
      if (toolbar) toolbar.insertBefore(btn, toolbar.firstChild);
      else reader.insertBefore(btn, side);
      btn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var willOpen = !side.classList.contains("mob-open");
        closeOtherPanels(side);
        side.classList.toggle("mob-open", willOpen);
      });
      side.addEventListener("click", function (ev) {
        if (ev.target.closest(".book-pick, .toc-item")) {
          setTimeout(function () { side.classList.remove("mob-open"); }, 30);
        }
      });
    }
    if (main && !main.querySelector(".mob-zoom")) {
      var zoom = document.createElement("div");
      zoom.className = "mob-zoom mob-zoom-books";
      zoom.innerHTML =
        '<button type="button" data-mz="in" aria-label="Увеличить">+</button>' +
        '<button type="button" data-mz="reset" aria-label="Сброс масштаба">Сброс</button>' +
        '<button type="button" data-mz="out" aria-label="Уменьшить">−</button>';
      main.appendChild(zoom);
      zoom.addEventListener("click", function (ev) {
        var b = ev.target.closest("[data-mz]");
        if (!b) return;
        ev.stopPropagation();
        var action = b.dataset.mz;
        var tab = activeTab();
        if (action === "in") {
          var zin = document.getElementById("bookZoomIn");
          if (zin) zin.click();
        } else if (action === "out") {
          var zout = document.getElementById("bookZoomOut");
          if (zout) zout.click();
        } else if (tab) {
          tab.bookZoom = 1;
          tab.bookPanX = 0;
          tab.bookPanY = 0;
          if (window.MetroModules && window.MetroModules.books && window.MetroModules.books.applyReaderZoom) {
            window.MetroModules.books.applyReaderZoom(tab);
          }
          if (app.saveState) app.saveState();
        }
      });
    }
    bindBookTouch();
    bindTextSwipe();
  }

  /* --------------------------------------------------------- 2. schemes / stations: pan + pinch zoom */
  function parseTransform(img) {
    var t = (img && img.style && img.style.transform) || "";
    var m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(t);
    if (m) return { tx: parseFloat(m[1]), ty: parseFloat(m[2]), scale: parseFloat(m[3]) };
    var m2 = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*[-\d.]+px\)\s*scale\(([-\d.]+)\)/.exec(t);
    if (m2) return { tx: parseFloat(m2[1]), ty: parseFloat(m2[2]), scale: parseFloat(m2[3]) };
    return null;
  }

  function bindStageTouch(stage, labelId) {
    if (!stage) return;
    if (stage.dataset.metroTouch === "1") return;
    stage.dataset.metroTouch = "1";

    var mode = null;
    var lastDist = 0;
    var lastCenter = null;
    var scale = 1, tx = 0, ty = 0;
    var moved = false;
    var lastTapTime = 0, lastTapX = 0, lastTapY = 0;
    var gestureStartX = 0, gestureStartY = 0;

    function currentImg() { return stage.querySelector("img"); }
    function apply() {
      var img = currentImg();
      if (!img) return;
      img.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + scale + ")";
      var label = labelId ? document.getElementById(labelId) : null;
      if (label) label.textContent = Math.round(scale * 100) + "%";
    }
    function sync() {
      var img = currentImg();
      var p = parseTransform(img);
      if (p) { scale = p.scale; tx = p.tx; ty = p.ty; }
    }

    stage.addEventListener("touchstart", function (ev) {
      sync();
      if (ev.touches.length === 1) {
        mode = "pan";
        moved = false;
        var t = ev.touches[0];
        gestureStartX = t.clientX; gestureStartY = t.clientY;
        lastCenter = { x: t.clientX, y: t.clientY };
        lastDist = 0;
        stage.classList.add("scheme-dragging");
      } else if (ev.touches.length >= 2) {
        moved = true;
        lastTapTime = 0;
        mode = "pinch";
        lastDist = dist(ev.touches);
        lastCenter = centerOf(ev.touches);
        stage.classList.remove("scheme-dragging");
      }
      ev.preventDefault();
    }, { passive: false });

    stage.addEventListener("touchmove", function (ev) {
      if (ev.touches.length === 1 && mode === "pan") {
        var t = ev.touches[0];
        if (Math.abs(t.clientX - gestureStartX) + Math.abs(t.clientY - gestureStartY) > 8) moved = true;
        tx += t.clientX - lastCenter.x;
        ty += t.clientY - lastCenter.y;
        lastCenter = { x: t.clientX, y: t.clientY };
        apply();
      } else if (ev.touches.length >= 2) {
        mode = "pinch";
        var d = dist(ev.touches);
        if (lastDist > 0) {
          var factor = d / lastDist;
          var c = centerOf(ev.touches);
          var rect = stage.getBoundingClientRect();
          var px = c.x - rect.left;
          var py = c.y - rect.top;
          var next = clampVal(scale * factor, 0.08, 8);
          var ratio = next / scale;
          tx = px - (px - tx) * ratio;
          ty = py - (py - ty) * ratio;
          scale = next;
          apply();
        }
        lastDist = d;
        lastCenter = centerOf(ev.touches);
      }
      ev.preventDefault();
    }, { passive: false });

    function endTouch(ev) {
      if (ev && ev.touches && ev.touches.length === 1) {
        var t = ev.touches[0];
        mode = "pan";
        lastCenter = { x: t.clientX, y: t.clientY };
        lastDist = 0;
        return;
      }
      var wasPan = mode === "pan";
      mode = null; lastDist = 0; lastCenter = null;
      stage.classList.remove("scheme-dragging");
      // двойной тап — сброс масштаба (кнопка «по размеру»)
      if (wasPan && !moved && ev && ev.changedTouches && ev.changedTouches[0]) {
        var now = Date.now();
        var cx = ev.changedTouches[0].clientX, cy = ev.changedTouches[0].clientY;
        if (now - lastTapTime < 340 && Math.abs(cx - lastTapX) < 36 && Math.abs(cy - lastTapY) < 36) {
          var fitBtn = stage.id === "schemeStage"
            ? document.querySelector('#schemeViewer [data-vz="fit"]')
            : document.querySelector('[data-sz="fit"]');
          if (fitBtn) fitBtn.click();
          lastTapTime = 0;
        } else {
          lastTapTime = now; lastTapX = cx; lastTapY = cy;
        }
      } else if (!wasPan) {
        lastTapTime = 0;
      }
    }
    stage.addEventListener("touchend", endTouch, { passive: true });
    stage.addEventListener("touchcancel", endTouch, { passive: true });
  }

  function enhanceSchemes(app) {
    var layout = document.querySelector(".schemes-layout");
    if (!layout) return;
    var pane = layout.querySelector(".pane");
    var info = layout.querySelector(".info-pane");
    var viewer = layout.querySelector("#schemeViewer");

    if (pane && !layout.querySelector(".mob-scheme-modes")) {
      var titleEl = document.getElementById("infoTitle");
      var btn = makePickerButton("mob-scheme-modes", "Режим",
        app.esc(titleEl ? titleEl.textContent : "Выбрать"));
      layout.insertBefore(btn, layout.firstChild);
      btn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var willOpen = !pane.classList.contains("mob-open");
        closeOtherPanels(pane);
        pane.classList.toggle("mob-open", willOpen);
      });
      pane.addEventListener("click", function (ev) {
        if (ev.target.closest(".mode-btn")) {
          setTimeout(function () { pane.classList.remove("mob-open"); }, 30);
        }
      });
    }
    if (info && !layout.querySelector(".mob-scheme-info")) {
      var ibtn = makePickerButton("mob-scheme-info", "Справка", "Что происходит и путь тока");
      var modesBtn = layout.querySelector(".mob-scheme-modes");
      if (modesBtn && modesBtn.nextSibling) layout.insertBefore(ibtn, modesBtn.nextSibling);
      else layout.insertBefore(ibtn, layout.firstChild);
      ibtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var willOpen = !info.classList.contains("mob-open");
        closeOtherPanels(info);
        info.classList.toggle("mob-open", willOpen);
      });
    }
    if (viewer) bindStageTouch(viewer.querySelector("#schemeStage"), "zoomLabel");
  }

  function enhanceStations(app) {
    var view = document.getElementById("stationsView");
    if (!view) return;
    var tab = activeTab();
    var bar = view.querySelector(".station-bar");
    var lineSwitch = view.querySelector(".line-switch");
    var lineBtn = lineSwitch && lineSwitch.querySelector(".line-btn.active");
    if (bar && lineSwitch && !bar.querySelector(".mob-line-picker")) {
      var lBtn = makePickerButton("mob-line-picker", "Линия",
        app.esc(lineBtn ? lineBtn.textContent.replace(/^🚇\s*/, "") : (tab && tab.stationLine) || "Выбрать"));
      bar.insertBefore(lBtn, lineSwitch);
      lBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var willOpen = !lineSwitch.classList.contains("mob-open");
        closeOtherPanels(lineSwitch);
        lineSwitch.classList.toggle("mob-open", willOpen);
      });
      lineSwitch.addEventListener("click", function (ev) {
        if (ev.target.closest(".line-btn")) {
          setTimeout(function () { lineSwitch.classList.remove("mob-open"); }, 30);
        }
      });
    }
    var stationBottom = view.querySelector(".station-bottom");
    if (stationBottom && !stationBottom.querySelector(".mob-station-picker")) {
      var name = (tab && tab.stationName) ? tab.stationName : "Выбрать станцию";
      var sBtn = makePickerButton("mob-station-picker", "Станция", app.esc(name));
      stationBottom.insertBefore(sBtn, stationBottom.firstChild);
      sBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var willOpen = !stationBottom.classList.contains("mob-open");
        closeOtherPanels(stationBottom);
        stationBottom.classList.toggle("mob-open", willOpen);
      });
      stationBottom.addEventListener("click", function (ev) {
        if (ev.target.closest(".tra-btn")) {
          setTimeout(function () { stationBottom.classList.remove("mob-open"); }, 30);
        }
      });
    }
    var signals = document.getElementById("stationSignals");
    if (bar && signals && !bar.querySelector(".mob-signals-btn")) {
      var sigCount = (signals.querySelectorAll("tbody tr") || []).length;
      var sigBtn = makePickerButton("mob-signals-btn", "Светофоры", sigCount ? sigCount + " объектов" : "нет данных");
      bar.appendChild(sigBtn);
      sigBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var willOpen = !signals.classList.contains("mob-open");
        closeOtherPanels(signals);
        signals.classList.toggle("mob-open", willOpen);
      });
    }
    bindStageTouch(document.getElementById("stationStage"), "stationZoom");
  }

  function enhanceFeedback(app) {
    var layout = document.querySelector(".feedback-layout");
    if (!layout) return;
    var side = layout.querySelector(".side-note");
    if (side && !layout.querySelector(".mob-feedback-info")) {
      var btn = makePickerButton("mob-feedback-info", "Справка", "Как это работает и версия");
      layout.insertBefore(btn, side);
      btn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var willOpen = !side.classList.contains("mob-open");
        closeOtherPanels(side);
        side.classList.toggle("mob-open", willOpen);
      });
    }
  }

  var enhanceScheduled = false;
  function enhance() {
    var app = getApp();
    if (!app || !app.el) return;
    var mainEl = document.getElementById("main");
    if (mainEl) mainEl.classList.toggle("mob-books-open", !!document.querySelector(".book-reader"));
    try { enhanceBooks(app); } catch (e) {}
    try { enhanceSchemes(app); } catch (e) {}
    try { enhanceStations(app); } catch (e) {}
    try { enhanceFeedback(app); } catch (e) {}
  }
  function scheduleEnhance() {
    if (enhanceScheduled) return;
    enhanceScheduled = true;
    var run = function () {
      enhanceScheduled = false;
      enhance();
    };
    if (window.requestAnimationFrame) window.requestAnimationFrame(run);
    else setTimeout(run, 16);
  }

  function init() {
    var view = document.getElementById("view");
    if (view && window.MutationObserver && !view.dataset.uxObserver) {
      view.dataset.uxObserver = "1";
      new MutationObserver(scheduleEnhance).observe(view, { childList: true });
    }
    document.addEventListener("click", function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest(".mob-picker-btn")) return;
      var nodes = document.querySelectorAll(".mob-open");
      for (var i = 0; i < nodes.length; i++) {
        if (!nodes[i].contains(ev.target)) nodes[i].classList.remove("mob-open");
      }
    }, true);
    var app = getApp();
    if (typeof app.render === "function" && !app._mobileUxBound) {
      app._mobileUxBound = true;
      var origRender = app.render;
      app.render = function () {
        var r = origRender.apply(app, arguments);
        scheduleEnhance();
        return r;
      };
    }
    scheduleEnhance();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.MetroAppMobile = {
    bindBookTouch: bindBookTouch,
    bindStageTouch: bindStageTouch,
    enhance: enhance,
    touch: TOUCH,
  };
})();
