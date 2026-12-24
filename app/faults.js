/* ============================================================
   Метро 81-717 · v2.0.22 — модуль «Неисправности»
   Базовые данные: data/faults.json (v5 / v6), правки — localStorage.
   ============================================================ */
(function () {
  "use strict";

  var LS_KEY = "metro81717.faults.overlay.v1";
  var BASE = null;
  var overlay = { v5: null, v6: null };
  var loadPromise = null;
  var ui = {
    branch: "v5",
    query: "",
    openSection: null,
    edit: false,
    highlightEntry: null,
    status: ""
  };
  var saveTimer = null;

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function uid(prefix) { return (prefix || "f") + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function normalize(data) {
    data = data || {};
    return {
      title: data.title || "Порядок действий при потере управления поездом и неисправности автотормозного оборудования на вагонах серии 81-717.5 / 81-714.5",
      source: data.source || "",
      intro: Array.isArray(data.intro) ? data.intro : [],
      v5: Array.isArray(data.v5) ? data.v5 : [],
      v6: Array.isArray(data.v6) ? data.v6 : []
    };
  }
  function loadOverlay() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      var obj = JSON.parse(raw);
      overlay.v5 = Array.isArray(obj.v5) ? obj.v5 : null;
      overlay.v6 = Array.isArray(obj.v6) ? obj.v6 : null;
    } catch (e) { overlay = { v5: null, v6: null }; }
  }
  function saveOverlay() {
    try {
      var obj = {};
      if (Array.isArray(overlay.v5)) obj.v5 = overlay.v5;
      if (Array.isArray(overlay.v6)) obj.v6 = overlay.v6;
      if (!obj.v5 && !obj.v6) localStorage.removeItem(LS_KEY);
      else localStorage.setItem(LS_KEY, JSON.stringify(obj));
      ui.status = "Сохранено на устройстве";
    } catch (e) { ui.status = "Не удалось сохранить локально"; }
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveOverlay();
      var st = document.getElementById("faultsStatus");
      if (st) st.textContent = ui.status;
    }, 160);
  }
  function loadBase() {
    if (BASE) return Promise.resolve(BASE);
    if (loadPromise) return loadPromise;
    loadOverlay();
    loadPromise = fetch("data/faults.json").then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).catch(function () {
      return fetch("/data/faults.json").then(function (r) { return r.json(); });
    }).then(function (data) {
      BASE = normalize(data);
      return BASE;
    }).catch(function () {
      BASE = normalize({});
      return BASE;
    });
    return loadPromise;
  }
  function getSections(branch) {
    var src = overlay[branch];
    if (Array.isArray(src)) return src;
    return (BASE && Array.isArray(BASE[branch])) ? BASE[branch] : [];
  }
  function ensureEditable(branch) {
    if (!Array.isArray(overlay[branch])) overlay[branch] = clone(getSections(branch));
    return overlay[branch];
  }
  function sectionIndex(branch, id) {
    var list = getSections(branch);
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return i;
    return -1;
  }
  function textOfActions(actions) {
    return Array.isArray(actions) ? actions.join("\n") : String(actions || "");
  }
  function parseActions(text) {
    return String(text || "").split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function matches(sec, entry, q) {
    if (!q) return true;
    var hay = [sec.title || "", entry.condition || "", entry.subheading || "", (entry.actions || []).join(" ")].join(" ").toLowerCase();
    return q.toLowerCase().split(/\s+/).filter(Boolean).every(function (tok) { return hay.indexOf(tok) >= 0; });
  }
  function countEntries(list) {
    return (list || []).reduce(function (n, s) { return n + ((s.entries || []).length); }, 0);
  }
  function pluralEntries(n) {
    var a = n % 10, b = n % 100;
    if (a === 1 && b !== 11) return n + " пункт";
    if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return n + " пункта";
    return n + " пунктов";
  }

  /* ------------------------------------------------------------ markup */
  function renderTable(sec, entries, branch, edit) {
    var secIdx = sectionIndex(branch, sec.id);
    var rows = entries.map(function (entry, ei) {
      var idx = entry.__idx;
      if (edit) {
        return '<tr class="fault-row editing" data-entry-row="' + idx + '">' +
          '<td class="fault-cond">' +
            '<input class="fault-input" data-fault-field="subheading" data-s="' + secIdx + '" data-e="' + idx + '" placeholder="Подзаголовок (если есть)" value="' + esc(entry.subheading || "") + '">' +
            '<textarea class="fault-input" rows="3" data-fault-field="condition" data-s="' + secIdx + '" data-e="' + idx + '" placeholder="Условие / признак неисправности">' + esc(entry.condition || "") + '</textarea>' +
          '</td>' +
          '<td class="fault-actions">' +
            '<textarea class="fault-input" rows="6" data-fault-field="actions" data-s="' + secIdx + '" data-e="' + idx + '" placeholder="Действия машиниста — по одному пункту на строку">' + esc(textOfActions(entry.actions)) + '</textarea>' +
            '<div class="fault-row-tools"><button type="button" class="btn ghost small danger" data-fault-del-entry="' + idx + '" data-s="' + secIdx + '">Удалить пункт</button></div>' +
          '</td></tr>';
      }
      var actions = (entry.actions || []).map(function (a) { return "<li>" + esc(a) + "</li>"; }).join("");
      return '<tr class="fault-row' + (ui.highlightEntry === idx && ui._highlightId === sec.id ? " fault-flash" : "") + '" data-entry-row="' + idx + '">' +
        '<td class="fault-cond">' +
          (entry.subheading ? '<div class="fault-subhead">' + esc(entry.subheading) + '</div>' : "") +
          '<div class="fault-condition">' + esc(entry.condition || "") + '</div>' +
        '</td>' +
        '<td class="fault-actions"><ul>' + (actions || "<li>—</li>") + '</ul></td></tr>';
    }).join("");
    return '<div class="faults-table-wrap"><table class="faults-table">' +
      '<thead><tr><th>Условие / Признак</th><th>Действия машиниста</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  function renderSectionBlock(sec, branch, edit, q) {
    var all = sec.entries || [];
    var entries = [];
    for (var i = 0; i < all.length; i++) {
      if (matches(sec, all[i], q)) {
        var copy = Object.assign({}, all[i], { __idx: i });
        entries.push(copy);
      }
    }
    if (q && !entries.length && !edit) return "";
    var secIdx = sectionIndex(branch, sec.id);
    var head = edit
      ? '<div class="faults-sec-head editing"><input class="fault-input fault-title-input" data-fault-field="title" data-s="' + secIdx + '" value="' + esc(sec.title || "") + '" placeholder="Название раздела"><button type="button" class="btn ghost small danger" data-fault-del-section="' + sec.id + '">Удалить раздел</button></div>'
      : '<div class="faults-sec-head"><h2>' + esc(sec.title || "Без названия") + '</h2><span class="tiny muted">' + pluralEntries(all.length) + '</span></div>';
    var add = edit ? '<div class="faults-sec-foot"><button type="button" class="btn ghost small" data-fault-add-entry="' + sec.id + '">+ Добавить пункт</button></div>' : '';
    var empty = (!entries.length && edit) ? '<div class="empty small"><p>В разделе пока нет пунктов. Нажмите «+ Добавить пункт».</p></div>' : "";
    return '<section class="card faults-section" data-section-id="' + esc(sec.id) + '">' + head + empty + (entries.length ? renderTable(sec, entries, branch, edit) : "") + add + '</section>';
  }

  function renderToc(branch) {
    var list = getSections(branch);
    if (!list.length) return "";
    return '<div class="faults-toc">' + list.map(function (sec, i) {
      return '<button type="button" class="faults-toc-card" data-fault-open="' + esc(sec.id) + '">' +
        '<span class="faults-toc-num">' + (i + 1) + '</span>' +
        '<span class="faults-toc-main"><b>' + esc(sec.title || "Без названия") + '</b>' +
        '<span>' + pluralEntries((sec.entries || []).length) + (sec.pages ? " · стр. " + esc(sec.pages) : "") + '</span></span>' +
        '<span class="faults-toc-go">→</span></button>';
    }).join("") + '</div>';
  }

  function renderBody() {
    var branch = ui.branch;
    var list = getSections(branch);
    var q = (ui.query || "").trim();
    if (branch === "v6" && !list.length && !ui.edit) {
      return '<div class="faults-soon card">' +
        '<span class="badge amber">81-717.6 / 81-714.6</span>' +
        '<h2>Материалы для 81-717.6 готовятся к выходу</h2>' +
        '<p>Пока можно добавить свои неисправности и пункты действий — они сохранятся на этом устройстве.</p>' +
        '<button type="button" class="btn primary" data-fault-add-first="v6">+ Добавить неисправность</button>' +
        '</div>';
    }
    if (!list.length) {
      return '<div class="empty"><h3>Раздел пуст</h3><p>Добавьте первый раздел или неисправность.</p>' +
        '<button type="button" class="btn primary" data-fault-add-section="' + branch + '">+ Добавить раздел</button></div>';
    }
    if (q && !ui.edit) {
      var html = list.map(function (sec) { return renderSectionBlock(sec, branch, false, q); }).filter(Boolean).join("");
      if (!html) return '<div class="empty"><h3>Ничего не найдено</h3><p>Попробуйте другой симптом: «двери», «ЛКВД», «давление», «РП», «АРС».</p></div>';
      return '<div class="faults-search-note tiny muted">Найдено по запросу «' + esc(q) + '»</div>' + html;
    }
    if (ui.openSection && !ui.edit) {
      var sec = null;
      for (var i = 0; i < list.length; i++) if (list[i].id === ui.openSection) sec = list[i];
      if (sec) {
        return '<div class="faults-back-row"><button type="button" class="btn ghost small" data-fault-back="1">← К оглавлению</button>' +
          '<span class="tiny muted">' + pluralEntries((sec.entries || []).length) + (sec.pages ? " · стр. " + esc(sec.pages) : "") + '</span></div>' +
          renderSectionBlock(sec, branch, false, "");
      }
    }
    if (ui.edit) {
      if (ui.openSection) {
        var only = null;
        for (var j = 0; j < list.length; j++) if (list[j].id === ui.openSection) only = list[j];
        if (only) {
          return '<div class="faults-back-row"><button type="button" class="btn ghost small" data-fault-back="1">← Ко всем разделам</button><span class="badge amber">Режим редактирования</span></div>' +
            renderSectionBlock(only, branch, true, "");
        }
      }
      return '<div class="faults-edit-note tiny muted">Меняйте текст прямо в полях. Изменения сохраняются на устройстве автоматически.</div>' +
        list.map(function (s) { return renderSectionBlock(s, branch, true, ""); }).join("") +
        '<div class="faults-add-row"><button type="button" class="btn primary" data-fault-add-section="' + branch + '">+ Добавить раздел</button></div>';
    }
    return renderToc(branch);
  }

  function renderRoot() {
    var title = (BASE && BASE.title) || "Порядок действий при потере управления поездом и неисправности автотормозного оборудования на вагонах серии 81-717.5 / 81-714.5";
    var introHtml = "";
    if (ui.branch === "v5" && BASE && BASE.intro && BASE.intro.length) {
      introHtml = '<details class="card faults-intro"><summary>Введение и определение неисправности</summary>' +
        BASE.intro.map(function (p) { return "<p>" + esc(p) + "</p>"; }).join("") + '</details>';
    }
    var list = getSections(ui.branch);
    var hasOverlay = Array.isArray(overlay[ui.branch]);
    return '<div class="faults-header">' +
      '<div class="page-head"><div><h1>Выход из неисправностей</h1><p>' + esc(title) + '</p></div>' +
      '<div class="faults-head-actions">' +
        '<button type="button" class="btn ' + (ui.edit ? "primary" : "ghost") + ' small" id="faultsEditBtn">' + (ui.edit ? "Готово" : "Редактировать") + '</button>' +
        '<button type="button" class="btn ghost small" id="faultsResetBtn">Сбросить к исходному тексту</button>' +
      '</div></div>' +
      '<div class="seg faults-branches" id="faultsBranches">' +
        '<button type="button" data-fault-branch="v5" class="' + (ui.branch === "v5" ? "active" : "") + '">81-717.5 (.5)</button>' +
        '<button type="button" data-fault-branch="v6" class="' + (ui.branch === "v6" ? "active" : "") + '">81-717.6 (.6)</button>' +
      '</div>' +
      '<div class="faults-toolbar">' +
        '<div class="faults-search"><span aria-hidden="true">⌕</span><input id="faultSearch" type="search" placeholder="Поиск по симптомам: двери, давление, ЛКВД, РП, АРС…" value="' + esc(ui.query) + '"></div>' +
        '<button type="button" class="btn ghost small" data-fault-add-section="' + ui.branch + '">+ Добавить раздел или пункт</button>' +
      '</div>' +
      '<div class="faults-status-row"><span class="tiny muted" id="faultsStatus">' + esc(ui.status) + '</span>' +
        '<span class="tiny muted">' + esc(hasOverlay ? "Есть локальные правки" : (ui.branch === "v6" && !list.length ? "Базовый текст пока пуст" : "Исходный текст памятки")) + '</span></div>' +
      '</div>' +
      introHtml +
      '<div id="faultsBody">' + renderBody() + '</div>';
  }

  function applyHighlight() {
    if (ui.highlightEntry == null) return;
    setTimeout(function () {
      var node = document.querySelector('.faults-table tr[data-entry-row="' + ui.highlightEntry + '"]');
      if (node) node.scrollIntoView({ block: "center", behavior: "smooth" });
      ui.highlightEntry = null;
    }, 80);
  }

  function updateBody(root) {
    var body = root.querySelector("#faultsBody");
    if (body) body.innerHTML = renderBody();
    applyHighlight();
  }
  function rerender(root) {
    if (!root) return;
    root.innerHTML = renderRoot();
    bindRoot(root);
    applyHighlight();
  }

  function bindRoot(root) {
    var branches = root.querySelector("#faultsBranches");
    if (branches) branches.addEventListener("click", function (ev) {
      var btn = ev.target.closest ? ev.target.closest("[data-fault-branch]") : null;
      if (!btn) return;
      ui.branch = btn.getAttribute("data-fault-branch");
      ui.query = "";
      ui.openSection = null;
      ui.highlightEntry = null;
      rerender(root);
    });
    var search = root.querySelector("#faultSearch");
    if (search) search.addEventListener("input", function () {
      ui.query = search.value;
      updateBody(root);
    });
    var editBtn = root.querySelector("#faultsEditBtn");
    if (editBtn) editBtn.addEventListener("click", function () {
      ui.edit = !ui.edit;
      ui.query = "";
      if (!ui.edit) ui.openSection = null;
      rerender(root);
    });
    var resetBtn = root.querySelector("#faultsResetBtn");
    if (resetBtn) resetBtn.addEventListener("click", function () {
      if (!window.confirm("Сбросить все изменения и вернуть исходный текст памятки? Ваши локальные правки будут удалены.")) return;
      try { localStorage.removeItem(LS_KEY); } catch (e) {}
      overlay = { v5: null, v6: null };
      ui.query = "";
      ui.openSection = null;
      ui.edit = false;
      ui.highlightEntry = null;
      ui.status = "Исходный текст восстановлен";
      rerender(root);
    });
    root.onclick = function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var open = t.closest("[data-fault-open]");
      if (open) {
        ui.openSection = open.getAttribute("data-fault-open");
        ui.query = "";
        rerender(root);
        var view = document.getElementById("view");
        if (view) view.scrollTop = 0;
        return;
      }
      var back = t.closest("[data-fault-back]");
      if (back) { ui.openSection = null; rerender(root); return; }
      var addSec = t.closest("[data-fault-add-section]");
      if (addSec) {
        var br = addSec.getAttribute("data-fault-add-section") || ui.branch;
        var arr = ensureEditable(br);
        var sec = { id: uid("s"), title: "Новый раздел", pages: "", entries: [{ condition: "", subheading: "", actions: [] }] };
        arr.push(sec);
        saveOverlay();
        ui.branch = br; ui.edit = true; ui.openSection = sec.id; ui.query = "";
        rerender(root);
        return;
      }
      var addFirst = t.closest("[data-fault-add-first]");
      if (addFirst) {
        var b6 = addFirst.getAttribute("data-fault-add-first");
        var arr6 = ensureEditable(b6);
        var sec6 = { id: uid("s"), title: "Моя неисправность", pages: "", entries: [{ condition: "Новая неисправность", subheading: "81-717.6 / 81-714.6", actions: [] }] };
        arr6.push(sec6);
        saveOverlay();
        ui.branch = b6; ui.edit = true; ui.openSection = sec6.id; ui.query = "";
        rerender(root);
        return;
      }
      var addEntry = t.closest("[data-fault-add-entry]");
      if (addEntry) {
        var arrE = ensureEditable(ui.branch);
        var sid = addEntry.getAttribute("data-fault-add-entry");
        for (var i = 0; i < arrE.length; i++) if (arrE[i].id === sid) {
          if (!Array.isArray(arrE[i].entries)) arrE[i].entries = [];
          arrE[i].entries.push({ condition: "", subheading: "", actions: [] });
          saveOverlay();
          rerender(root);
          break;
        }
        return;
      }
      var delEntry = t.closest("[data-fault-del-entry]");
      if (delEntry) {
        if (!window.confirm("Удалить этот пункт?")) return;
        var arrD = ensureEditable(ui.branch);
        var si = parseInt(delEntry.getAttribute("data-s"), 10);
        var ei = parseInt(delEntry.getAttribute("data-fault-del-entry"), 10);
        if (arrD[si] && Array.isArray(arrD[si].entries)) arrD[si].entries.splice(ei, 1);
        saveOverlay();
        rerender(root);
        return;
      }
      var delSec = t.closest("[data-fault-del-section]");
      if (delSec) {
        if (!window.confirm("Удалить раздел вместе со всеми пунктами?")) return;
        var arrS = ensureEditable(ui.branch);
        var idDel = delSec.getAttribute("data-fault-del-section");
        for (var k = 0; k < arrS.length; k++) if (arrS[k].id === idDel) { arrS.splice(k, 1); break; }
        if (ui.openSection === idDel) ui.openSection = null;
        saveOverlay();
        rerender(root);
        return;
      }
    };
    root.oninput = function (ev) {
      var field = ev.target && ev.target.closest ? ev.target.closest("[data-fault-field]") : null;
      if (!field) return;
      var arr = ensureEditable(ui.branch);
      var si = parseInt(field.getAttribute("data-s"), 10);
      if (!arr[si]) return;
      var kind = field.getAttribute("data-fault-field");
      if (kind === "title") {
        arr[si].title = field.value;
      } else {
        var ei = parseInt(field.getAttribute("data-e"), 10);
        var entry = arr[si].entries && arr[si].entries[ei];
        if (!entry) return;
        if (kind === "condition") entry.condition = field.value;
        else if (kind === "subheading") entry.subheading = field.value;
        else if (kind === "actions") entry.actions = parseActions(field.value);
      }
      scheduleSave();
    };
  }

  function renderShell() {
    return '<div class="view-inner malfunctions-view" id="faultsRoot"><div class="loading-line"><span class="spinner small"></span>Загрузка справочника…</div></div>';
  }

  function init(tab) {
    var root = document.getElementById("faultsRoot");
    if (!root) return;
    loadBase().then(function () {
      if (tab && tab.faultTarget) {
        var t = tab.faultTarget;
        ui.branch = t.branch === "v6" ? "v6" : "v5";
        ui.openSection = t.section || null;
        ui.query = "";
        ui.edit = false;
        ui.highlightEntry = (t.entry == null ? null : t.entry);
        ui._highlightId = t.section || null;
        tab.faultTarget = null;
      }
      rerender(root);
    });
  }

  window.MetroModules = window.MetroModules || {};
  window.MetroModules.faults = {
    render: function () { return renderShell(); },
    init: init,
    openTarget: function (tab, target) {
      tab.faultTarget = target || null;
    }
  };
})();
