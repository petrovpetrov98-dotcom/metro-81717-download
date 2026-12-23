/* ============================================================
   Метро 81-717 · v2.0.4 — модуль «Схемы» (web/schemes.js)
   ============================================================ */
(function () {
  "use strict";

  window.MetroModules = window.MetroModules || {};
  let schemeResizeHandler = null;

  function renderSchemes(tab) {
    if (window.MetroModules && window.MetroModules.ranks && tab && tab.schemeMode) {
      window.MetroModules.ranks.track("schemes", tab.schemeMode);
    }
    const sections = (window.MetroApp.boot && window.MetroApp.boot.sections) || [];
    const section = window.MetroApp.activeSection(tab);
    const mode = window.MetroApp.modeById(section.id, tab.schemeMode) || window.MetroApp.defaultMode(section.id);
    if (mode) { tab.schemeSection = section.id; tab.schemeMode = mode.id; }
    const tokens = window.MetroApp.apparatusTokens(mode);
    const summary = mode ? (mode.summary || "") : "";
    const steps = mode ? (mode.steps || []) : [];
    return '<div class="view-inner">' +
      '<div class="page-head"><div><h1>Схемы</h1>' +
      '<p>Силовая схема, цепи управления и вспомогательные цепи — плавный зум и перетаскивание</p></div>' +
      '<div class="seg" id="schemeSections">' + sections.map((s) => (
        '<button data-section="' + s.id + '" class="' + (s.id === section.id ? "active" : "") + '">' +
        window.MetroApp.esc(s.title) + "</button>"
      )).join("") + "</div></div>" +
      '<div class="schemes-layout">' +
      '<aside class="pane card"><div class="pane-head"><strong>Режимы</strong>' +
      '<span class="tiny">' + section.modes.length + "</span></div>" +
      '<div class="mode-list">' + section.modes.map((m) => (
        '<button class="mode-btn' + (mode && m.id === mode.id ? " active" : "") +
        '" data-mode="' + m.id + '"><strong>' + window.MetroApp.esc(m.title) + "</strong><span>" +
        window.MetroApp.esc(m.subtitle || "") + "</span></button>"
      )).join("") + "</div></aside>" +
      '<section class="viewer" id="schemeViewer">' +
      '<div class="viewer-stage" id="schemeStage">' +
      (mode ? '<img id="schemeImage" src="' + window.MetroApp.esc(mode.image_url) + '" alt="' +
        window.MetroApp.esc(mode.title) + '" draggable="false">' : "") +
      "</div>" +
      '<div class="viewer-tools">' +
      '<button data-vz="out" title="Уменьшить">' + window.MetroApp.I.zoomOut + "</button>" +
      '<span class="zoom-label" id="zoomLabel">100%</span>' +
      '<button data-vz="in" title="Увеличить">' + window.MetroApp.I.zoomIn + "</button>" +
      '<button data-vz="fit" title="По размеру окна">' + window.MetroApp.I.fit + "</button>" +
      '<button data-vz="actual" title="Масштаб 100%">' + window.MetroApp.I.actual + "</button>" +
      "</div>" +
      '<div class="viewer-hint">Колесо мыши — зум · перетаскивание — панорама · двойной клик — сброс</div>' +
      "</section>" +
      '<aside class="info-pane card" id="infoPane">' +
      '<div class="info-head"><h2 id="infoTitle">' + window.MetroApp.esc(mode ? mode.title : "") + "</h2>" +
      '<p id="infoSub">' + window.MetroApp.esc(mode ? (mode.subtitle || "") : "") + "</p></div>" +
      '<div class="info-tools">' +
      '<button class="btn ghost small" id="selfcheckBtn">' + window.MetroApp.I.bolt + " Самопроверка</button>" +
      '<button class="btn ghost small" id="copyStepsBtn">' + window.MetroApp.I.book + " Копировать путь</button>" +
      "</div>" +
      '<div class="chip-row" id="apparatusChips">' + tokens.map((token) => (
        '<button class="app-chip" data-tok="' + window.MetroApp.esc(token) + '">' + window.MetroApp.esc(token) + "</button>"
      )).join("") + "</div>" +
      '<div class="text-block"><h3>Что происходит</h3>' +
      '<div class="summary-text' + (summary.length > 620 ? " collapsed" : "") + '" id="summaryText">' +
      window.MetroApp.renderRich(summary, tab) + "</div>" +
      (summary.length > 620 ? '<button class="btn ghost small expand-btn" id="summaryExpand">Показать полностью</button>' : "") +
      "</div>" +
      '<div class="text-block"><h3>Путь тока</h3>' +
      (steps.length ? '<div class="steps" id="stepsList">' + steps.map((step, index) => (
        '<div class="step' + (tab.selfcheck ? " hidden-step" : "") + '"><span class="step-n">' +
        (index + 1) + "</span>" + window.MetroApp.renderRich(step, tab) + "</div>"
      )).join("") + "</div>" :
        '<div class="empty-inline">Для этого режима путь тока не описан.</div>') +
      (tab.selfcheck ? '<div class="selfcheck-note">Самопроверка включена: пункты скрыты. ' +
        "Нажмите на пункт, чтобы показать ответ, и сверьтесь со схемой.</div>" : "") +
      "</div></aside></div></div>";
  }

  function apparatusTokens(mode) {
    const text = [mode.summary || ""].concat(mode.steps || []).join("\n");
    const re = /[A-ZА-ЯЁ][A-ZА-ЯЁ0-9]*(?:[-–][A-ZА-ЯЁ0-9]+)*/g;
    const counts = new Map();
    let match;
    while ((match = re.exec(text))) {
      const token = match[0];
      if (token.length < 2 || token.length > 14) continue;
      if (/^[A-ZА-ЯЁ]$/.test(token)) continue;
      counts.set(token, (counts.get(token) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 22).map((entry) => entry[0]);
  }

  function initSchemesView(tab) {
    const section = window.MetroApp.activeSection(tab);
    const mode = window.MetroApp.modeById(section.id, tab.schemeMode) || window.MetroApp.defaultMode(section.id);
    window.MetroApp.$$("#schemeSections button").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab.schemeSection = btn.dataset.section;
        tab.schemeMode = null;
        tab.highlights = [];
        tab.selfcheck = false;
        tab.scrollTop = 0;
        window.MetroApp.saveState();
        window.MetroApp.render();
      });
    });
    window.MetroApp.$$(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab.schemeMode = btn.dataset.mode;
        tab.highlights = [];
        tab.selfcheck = false;
        window.MetroApp.saveState();
        window.MetroApp.render();
      });
    });
    const viewer = window.MetroApp.el("schemeViewer");
    const stage = window.MetroApp.el("schemeStage");
    const img = window.MetroApp.el("schemeImage");
    if (viewer && stage && img) {
      const controller = initViewer(viewer, stage, img, window.MetroApp.el("zoomLabel"));
      window.MetroApp.$$("[data-vz]", viewer).forEach((btn) => {
        btn.addEventListener("click", () => {
          const action = btn.dataset.vz;
          if (action === "in") controller.zoomBy(1.25);
          else if (action === "out") controller.zoomBy(0.8);
          else if (action === "actual") controller.actual();
          else controller.fit();
        });
      });
    }
    const selfBtn = window.MetroApp.el("selfcheckBtn");
    if (selfBtn) selfBtn.addEventListener("click", () => {
      tab.selfcheck = !tab.selfcheck;
      window.MetroApp.saveState();
      window.MetroApp.render();
    });
    const copyBtn = window.MetroApp.el("copyStepsBtn");
    if (copyBtn && mode) copyBtn.addEventListener("click", () => {
      const text = [mode.title].concat(mode.steps || []).join("\n\n");
      window.MetroApp.copyText(text);
    });
    const expand = window.MetroApp.el("summaryExpand");
    const summary = window.MetroApp.el("summaryText");
    if (expand && summary) expand.addEventListener("click", () => {
      const collapsed = summary.classList.toggle("collapsed");
      expand.textContent = collapsed ? "Показать полностью" : "Свернуть";
    });
    window.MetroApp.$$("#schemeViewer .step.hidden-step").forEach((step) => {
      step.addEventListener("click", () => step.classList.remove("hidden-step"));
    });
    window.MetroApp.$$("#apparatusChips .app-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        window.MetroApp.toggleHighlight(tab, chip.dataset.tok);
      });
    });
  }

  function toggleHighlight(tab, token) {
    const index = tab.highlights.indexOf(token);
    if (index >= 0) tab.highlights.splice(index, 1);
    else tab.highlights.push(token);
    window.MetroApp.saveState();
    window.MetroApp.$$("#apparatusChips .app-chip").forEach((chip) => {
      chip.classList.toggle("on", tab.highlights.indexOf(chip.dataset.tok) >= 0);
    });
    const summary = window.MetroApp.el("summaryText");
    if (summary) summary.innerHTML = window.MetroApp.renderRich(
      (window.MetroApp.modeById(tab.schemeSection, tab.schemeMode) || window.MetroApp.defaultMode(tab.schemeSection) || {}).summary || "", tab);
    window.MetroApp.$$("#stepsList .step").forEach((step, index) => {
      const mode = window.MetroApp.modeById(tab.schemeSection, tab.schemeMode) || window.MetroApp.defaultMode(tab.schemeSection);
      if (!mode) return;
      const stepText = (mode.steps || [])[index] || "";
      const keepHidden = step.classList.contains("hidden-step");
      step.innerHTML = '<span class="step-n">' + (index + 1) + "</span>" + window.MetroApp.renderRich(stepText, tab);
      if (keepHidden) step.classList.add("hidden-step");
    });
    // клики по скрытым пунктам после перерисовки
    window.MetroApp.$$("#schemeViewer .step.hidden-step").forEach((step) => {
      step.addEventListener("click", () => step.classList.remove("hidden-step"));
    });
    window.MetroApp.bindRichTokens(window.MetroApp.el("view"), tab);
  }

  function initViewer(viewer, stage, img, label) {
    let scale = 1;
    let tx = 0;
    let ty = 0;
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;

    function apply() {
      img.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + scale + ")";
      if (label) label.textContent = Math.round(scale * 100) + "%";
    }
    function bounds() {
      const rect = stage.getBoundingClientRect();
      return { w: rect.width, h: rect.height };
    }
    function fit() {
      const box = bounds();
      const nw = img.naturalWidth || 1200;
      const nh = img.naturalHeight || 800;
      const pad = 28;
      scale = Math.min((box.w - pad) / nw, (box.h - pad) / nh);
      scale = window.MetroApp.clamp(scale, 0.05, 1.6);
      tx = (box.w - nw * scale) / 2;
      ty = (box.h - nh * scale) / 2;
      apply();
    }
    function actual() {
      const box = bounds();
      scale = 1;
      tx = (box.w - (img.naturalWidth || 1200)) / 2;
      ty = (box.h - (img.naturalHeight || 800)) / 2;
      apply();
    }
    function zoomAt(factor, cx, cy) {
      const box = stage.getBoundingClientRect();
      const px = cx == null ? box.width / 2 : cx;
      const py = cy == null ? box.height / 2 : cy;
      const next = window.MetroApp.clamp(scale * factor, 0.08, 8);
      const ratio = next / scale;
      tx = px - (px - tx) * ratio;
      ty = py - (py - ty) * ratio;
      scale = next;
      apply();
    }
    function zoomBy(factor) { zoomAt(factor); }

    img.addEventListener("load", fit);
    if (img.complete && img.naturalWidth) fit();

    stage.addEventListener("wheel", (event) => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const factor = event.deltaY < 0 ? 1.14 : 1 / 1.14;
      zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });

    stage.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "touch") return;
      if (event.button !== 0) return;
      dragging = true;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
      originX = tx;
      originY = ty;
      stage.classList.add("dragging");
      try { stage.setPointerCapture(event.pointerId); } catch (err) { }
    });
    stage.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch") return;
      if (!dragging) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      tx = originX + dx;
      ty = originY + dy;
      apply();
    });
    function endDrag(event) {
      if (!dragging) return;
      dragging = false;
      stage.classList.remove("dragging");
      try { stage.releasePointerCapture(event.pointerId); } catch (err) { }
    }
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);
    stage.addEventListener("dblclick", (event) => {
      event.preventDefault();
      fit();
    });
    if (schemeResizeHandler) {
      window.removeEventListener("resize", schemeResizeHandler);
    }
    schemeResizeHandler = window.MetroApp.debounce(() => {
      if (document.body.contains(stage) && !moved) fit();
    }, 180);
    window.addEventListener("resize", schemeResizeHandler);
    return { fit: fit, actual: actual, zoomBy: zoomBy };
  }

  /* ---------- станции ---------- */
  function signalBadgeClass(purpose) {
    const value = String(purpose || "").toLowerCase();
    if (value.includes("вход") || value.includes("выход")) return "blue";
    if (value.includes("маневр")) return "amber";
    if (value.includes("опасн") || value.includes("огражд")) return "red";
    return "gray";
  }

  function currentStationLine(tab) {
    const lines = (window.MetroApp.boot && window.MetroApp.boot.stations) || [];
    return lines.find((line) => line.name === tab.stationLine) || lines[0] || null;
  }

  function currentStation(tab, line) {
    if (!line || !tab.stationImage) return null;
    return line.stations.find((station) => station.image === tab.stationImage) || null;
  }

  function renderStations(tab) {
    if (window.MetroModules && window.MetroModules.ranks && tab && tab.stationName) {
      window.MetroModules.ranks.track("stations", (tab.stationLine || "") + ":" + tab.stationName);
    }
    const lines = (window.MetroApp.boot && window.MetroApp.boot.stations) || [];
    const line = currentStationLine(tab);
    const station = currentStation(tab, line);
    const image = station ? station.image : (line ? line.image : "");
    const title = station ? station.name : (line ? line.name : "");
    return '<div class="view-inner stations-view" id="stationsView">' +
      '<div class="station-bar">' +
      '<div class="line-switch">' + lines.map((item) => (
        '<button class="line-btn' + (line && item.name === line.name ? " active" : "") +
        '" data-line="' + window.MetroApp.esc(item.name) + '">🚇 ЛИНИЯ ' + window.MetroApp.esc(item.name) + "</button>"
      )).join("") + "</div>" +
      '<div class="zoom-group">' +
      '<button class="tool-btn" data-sz="out" title="Уменьшить">−</button>' +
      '<button class="tool-btn" data-sz="in" title="Увеличить">+</button>' +
      '<button class="tool-btn wide" data-sz="fit" title="Сброс масштаба">Сброс</button>' +
      '<button class="tool-btn wide" data-sz="full" id="stationFullBtn" title="На весь экран">⛶ На весь экран</button>' +
      '<span class="zoom-ind">Масштаб: <b id="stationZoom">100%</b></span>' +
      "</div></div>" +
      '<div class="station-body">' +
      '<section class="viewer station-viewer" id="stationViewer">' +
      '<div class="viewer-stage" id="stationStage"><img id="stationImage" src="' +
      window.MetroApp.esc(image) + '" alt="' + window.MetroApp.esc(title) + '" draggable="false"></div>' +
      '<div class="viewer-hint">Колесо мыши — масштаб · перетаскивание — сдвиг</div>' +
      "</section>" +
      (station ? renderStationSignals(station, line) : "") +
      "</div>" +
      '<div class="station-bottom">' +
      '<div class="station-bottom-head"><strong>ТРА станций</strong>' +
      '<span class="tiny muted">' + window.MetroApp.esc(line ? line.name : "") + " · " +
      (line ? line.stations.length : 0) + " станций</span></div>" +
      '<div class="tra-row">' + (line ? line.stations.map((item) => (
        '<button class="tra-btn' + (station && item.image === station.image ? " active" : "") +
        '" data-image="' + window.MetroApp.esc(item.image) + '" data-name="' + window.MetroApp.esc(item.name) + '">🚉 ' +
        window.MetroApp.esc(item.name) + "</button>"
      )).join("") : "") + "</div></div></div>";
  }

  function renderStationSignals(station, line) {
    const signals = station.signals || [];
    return '<section class="station-signals card" id="stationSignals">' +
      '<div class="station-signals-head"><div><h3>Сведения о светофорах — ' +
      window.MetroApp.esc(station.name) + "</h3><p>" + window.MetroApp.esc(line ? line.name : "") +
      " · объектов: " + signals.length + "</p></div>" +
      '<div class="station-signals-tools">' +
      '<button class="btn ghost small" id="stationBack">← К общей схеме линии</button>' +
      '<button class="btn ghost small" id="signalsToggle" title="Свернуть таблицу">✖</button>' +
      "</div></div>" +
      '<div class="station-signals-body" id="signalsBody">' +
      (signals.length ? renderSignalTable(signals, "") :
        '<div class="empty-inline">У этой станции нет данных о светофорах</div>') +
      "</div></section>";
  }

  function renderSignalTable(signals, query) {
    const rows = signals.filter((row) => !query ||
      row.join(" ").toLowerCase().includes(query));
    if (!rows.length) {
      return '<div class="empty-inline">Светофоры не найдены</div>';
    }
    return '<table class="signal-table"><thead><tr><th>№</th><th>Путь</th>' +
      "<th>Управление</th><th>Назначение</th><th>Примечание</th></tr></thead><tbody>" +
      rows.map((row) => (
        "<tr><td class=\"sig-name\">" + window.MetroApp.esc(row[0]) + "</td><td>" + window.MetroApp.esc(row[1] || "") +
        "</td><td>" + window.MetroApp.esc(row[2] || "") + '</td><td class="signal-purpose"><span class="badge ' +
        signalBadgeClass(row[3]) + '">' + window.MetroApp.esc(row[3] || "") + "</span></td>" +
        '<td class="note">' + window.MetroApp.esc(row[4] || "") + "</td></tr>"
      )).join("") + "</tbody></table>";
  }

  function initStationsView(tab) {
    const viewer = window.MetroApp.el("stationViewer");
    const stage = window.MetroApp.el("stationStage");
    const img = window.MetroApp.el("stationImage");
    let controller = null;
    if (viewer && stage && img) {
      controller = initViewer(viewer, stage, img, window.MetroApp.el("stationZoom"));
      window.MetroApp.state.stationFit = function () {
        if (window.MetroApp.el("stationsView") && controller) controller.fit();
      };
    }
    window.MetroApp.$$(".line-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.line === tab.stationLine) return;
        tab.stationLine = btn.dataset.line;
        tab.stationImage = null;
        tab.stationName = null;
        tab.scrollTop = 0;
        window.MetroApp.saveState();
        window.MetroApp.render();
      });
    });
    window.MetroApp.$$(".tra-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab.stationImage = btn.dataset.image;
        tab.stationName = btn.dataset.name;
        window.MetroApp.saveState();
        window.MetroApp.render();
      });
    });
    const back = window.MetroApp.el("stationBack");
    if (back) back.addEventListener("click", () => {
      tab.stationImage = null;
      tab.stationName = null;
      window.MetroApp.saveState();
      window.MetroApp.render();
    });
    window.MetroApp.$$("[data-sz]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const action = btn.dataset.sz;
        if (action === "full") {
          toggleStationFullscreen();
          return;
        }
        if (!controller) return;
        if (action === "in") controller.zoomBy(1.25);
        else if (action === "out") controller.zoomBy(0.8);
        else controller.fit();
      });
    });
    const toggle = window.MetroApp.el("signalsToggle");
    if (toggle) toggle.addEventListener("click", () => {
      const card = window.MetroApp.el("stationSignals");
      if (!card) return;
      const collapsed = card.classList.toggle("collapsed");
      toggle.textContent = collapsed ? "▸" : "✖";
      toggle.title = collapsed ? "Развернуть таблицу" : "Свернуть таблицу";
    });
  }

  function toggleStationFullscreen(force) {
    const view = window.MetroApp.el("stationsView");
    if (!view) return;
    const next = typeof force === "boolean" ? force :
      !view.classList.contains("fullscreen");
    view.classList.toggle("fullscreen", next);
    const btn = window.MetroApp.el("stationFullBtn");
    if (btn) btn.textContent = next ? "✕ Свернуть" : "⛶ На весь экран";
    if (window.MetroApp.state.stationFit) setTimeout(window.MetroApp.state.stationFit, 80);
  }

  window.MetroModules.schemes = {
    init: function (appRef) {},
    renderSchemes: renderSchemes,
    initSchemesView: initSchemesView,
    renderStations: renderStations,
    initStationsView: initStationsView,
    toggleStationFullscreen: toggleStationFullscreen,
    apparatusTokens: apparatusTokens,
    toggleHighlight: toggleHighlight
  };

})();
