/* ============================================================
   Метро 81-717 · v2.0.23 — модуль «Неисправности»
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
    openGroup: null,
    edit: false,
    highlightEntry: null,
    status: ""
  };
  var saveTimer = null;

  var GROUP_DEFS = [
    { id: "tm", title: "1. Утечки воздуха из ТМ", color: "#ef4444", sections: ["leak-cab", "leak-not-cab"], icon: "<svg viewBox='0 0 24 24' width='22' height='22' fill='none' stroke='currentColor' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'><circle cx='12' cy='12' r='9'></circle><path d='M12 7v5l3 2'></path><path d='M4 12h2M18 12h2M12 4v2M12 18v2'></path></svg>" },
    { id: "nm", title: "2. Утечки из напорной магистрали (НМ)", color: "#f97316", sections: ["nm-mk", "nm-no-mk"], icon: "<svg viewBox='0 0 24 24' width='22' height='22' fill='none' stroke='currentColor' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'><rect x='3' y='8' width='12' height='8' rx='2'></rect><path d='M15 12h4l2 3v1h-6'></path><circle cx='7' cy='18' r='2'></circle><circle cx='19' cy='18' r='2'></circle><path d='M6 8V5h4v3'></path></svg>" },
    { id: "pneumo", title: "3. Пневматические тормоза и ВЗ", color: "#eab308", sections: ["pneumo-brake", "vz1", "vz2"], icon: "<svg viewBox='0 0 24 24' width='22' height='22' fill='none' stroke='currentColor' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'><circle cx='12' cy='12' r='8'></circle><path d='M8 12h8M12 8v8'></path><path d='M5 5l2 2M17 17l2 2'></path></svg>" },
    { id: "rp", title: "4. Срабатывание РП и защита", color: "#3b82f6", sections: ["rp"], icon: "<svg viewBox='0 0 24 24' width='22' height='22' fill='none' stroke='currentColor' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'><path d='M13 2L4 14h6l-1 8 9-12h-6l1-8z'></path></svg>" },
    { id: "kv", title: "5. Высокое напряжение и цепи управления (КВ)", color: "#06b6d4", sections: ["contact-rail", "kv"], icon: "<svg viewBox='0 0 24 24' width='22' height='22' fill='none' stroke='currentColor' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'><path d='M4 12h16'></path><circle cx='7' cy='12' r='2'></circle><circle cx='17' cy='12' r='2'></circle><path d='M12 4v4M12 16v4'></path></svg>" },
    { id: "doors", title: "6. Двери и сигнализация", color: "#a855f7", sections: ["door-signal", "door-control", "door-play"], icon: "<svg viewBox='0 0 24 24' width='22' height='22' fill='none' stroke='currentColor' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'><path d='M6 4v16M18 4v16'></path><path d='M6 12h12'></path><path d='M9 8h6M9 16h6'></path></svg>" },
    { id: "ars", title: "7. АРС, АЛС и движение поезда", color: "#10b981", sections: ["ars", "self-run", "resistance"], icon: "<svg viewBox='0 0 24 24' width='22' height='22' fill='none' stroke='currentColor' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'><rect x='3' y='11' width='18' height='7' rx='2'></rect><circle cx='7' cy='19' r='2'></circle><circle cx='17' cy='19' r='2'></circle><path d='M5 11V8h4v3M13 11V7h3l2 4'></path></svg>" }
  ];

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
  function markTerms(text) {
    var s = esc(text);
    s = s.replace(/Утечка не прекратилась/g, '<span class="hl-red">Утечка не прекратилась</span>');
    s = s.replace(/Утечка прекратилась/g, '<span class="hl-green">Утечка прекратилась</span>');
    s = s.replace(/Не горит «ЛВД»/g, '<span class="hl-red">Не горит «ЛВД»</span>');
    s = s.replace(/Горит «ЛВД»/g, '<span class="hl-green">Горит «ЛВД»</span>');
    s = s.replace(/Не горит ЛВ/g, '<span class="hl-red">Не горит ЛВ</span>');
    s = s.replace(/Горит ЛВ/g, '<span class="hl-green">Горит ЛВ</span>');
    return s;
  }

  function buildGroups(branch, q) {
    var list = getSections(branch);
    var byId = {};
    list.forEach(function (sec) { byId[sec.id] = sec; });
    var used = {};
    var groups = GROUP_DEFS.map(function (def) {
      return { id: def.id, title: def.title, color: def.color, icon: def.icon, sections: [] };
    });
    GROUP_DEFS.forEach(function (def, gi) {
      def.sections.forEach(function (id) {
        var sec = byId[id];
        if (!sec || used[id]) return;
        var entries = (sec.entries || []).filter(function (entry) { return matches(sec, entry, q || ""); });
        if (q && !entries.length && !(sec.title || "").toLowerCase().indexOf((q || "").toLowerCase()) >= 0) return;
        var filteredSec = clone(sec);
        filteredSec.entries = q ? entries : (sec.entries || []);
        groups[gi].sections.push(filteredSec);
        used[id] = true;
      });
    });
    list.forEach(function (sec) {
      if (used[sec.id]) return;
      var entries = (sec.entries || []).filter(function (entry) { return matches(sec, entry, q || ""); });
      if (q && !entries.length && !(sec.title || "").toLowerCase().indexOf((q || "").toLowerCase()) >= 0) return;
      var filteredSec = clone(sec);
      filteredSec.entries = q ? entries : (sec.entries || []);
      groups[groups.length - 1].sections.push(filteredSec);
      used[sec.id] = true;
    });
    if (q) {
      groups = groups.filter(function (g) { return g.sections.length; });
    }
    return groups;
  }

  function renderEntryLink(sec, entry, idx) {
    var sub = entry.subheading ? '<span class="faults-entry-sub">' + esc(entry.subheading) + '</span>' : "";
    return '<button type="button" class="faults-entry-link" data-fault-open="' + esc(sec.id) + '" data-fault-entry="' + idx + '">' +
      sub + '<span class="faults-entry-cond">' + esc(entry.condition || "Без условия") + '</span></button>';
  }

  function renderGroup(group) {
    var entriesCount = countEntries(group.sections);
    var body = group.sections.map(function (sec) {
      var entries = sec.entries || [];
      var items = entries.map(function (entry, idx) { return renderEntryLink(sec, entry, idx); }).join("");
      if (!items) items = '<div class="tiny muted">В разделе пока нет пунктов.</div>';
      return '<div class="faults-group-section">' +
        '<div class="faults-group-section-head"><span>' + esc(sec.title || "Без названия") + '</span><span class="tiny muted">' + pluralEntries(entries.length) + '</span></div>' +
        '<div class="faults-group-entries">' + items + '</div></div>';
    }).join("");
    if (!body) body = '<div class="empty small"><p>В блоке пока нет тем.</p></div>';
    return '<article class="faults-group" style="--group-color:' + group.color + '">' +
      '<header class="faults-group-head" data-fault-toggle-group="' + esc(group.id) + '">' +
        '<span class="faults-group-icon">' + group.icon + '</span>' +
        '<div class="faults-group-main"><h3>' + esc(group.title) + '</h3><span>' + group.sections.length + ' тем · ' + pluralEntries(entriesCount) + '</span></div>' +
        '<span class="faults-group-count">' + entriesCount + '</span>' +
        '<span class="faults-group-chevron" aria-hidden="true">›</span>' +
      '</header>' +
      '<div class="faults-group-body">' + body + '</div></article>';
  }

  function renderGroups(branch, q) {
    var groups = buildGroups(branch, q);
    if (!groups.length) return '<div class="empty"><h3>Ничего не найдено</h3><p>Попробуйте другой симптом: «двери», «давление», «ЛКВД», «РП», «АРС».</p></div>';
    return '<div class="faults-groups">' + groups.map(renderGroup).join("") + '</div>';
  }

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
      var actions = (entry.actions || []).map(function (a) { return "<li>" + markTerms(a) + "</li>"; }).join("");
      var mobileActions = (entry.actions || []).map(function (a) { return "<li>" + markTerms(a) + "</li>"; }).join("");
      var sub = entry.subheading ? '<div class="faults-subhead">' + esc(entry.subheading) + '</div>' : "";
      var flash = (ui.highlightEntry === idx && ui._highlightId === sec.id) ? " fault-flash" : "";
      var mobileCard = '<div class="faults-mobile-card' + flash + '">' +
          (entry.subheading ? '<div class="faults-mobile-sub">' + esc(entry.subheading) + '</div>' : "") +
          '<div class="faults-mobile-label">ПРИЗНАК</div>' +
          '<div class="faults-mobile-cond">' + markTerms(entry.condition || "") + '</div>' +
          '<div class="faults-mobile-label">ДЕЙСТВИЯ МАШИНИСТА</div>' +
          '<ul class="faults-mobile-actions">' + (mobileActions || "<li>—</li>") + '</ul>' +
        '</div>';
      sec.__mobileCards = sec.__mobileCards || [];
      sec.__mobileCards.push(mobileCard);
      return '<tr class="fault-row' + flash + '" data-entry-row="' + idx + '">' +
        '<td class="fault-cond">' + sub + '<div class="faults-condition">' + markTerms(entry.condition || "") + '</div></td>' +
        '<td class="fault-actions"><ul>' + (actions || "<li>—</li>") + '</ul></td></tr>';
    }).join("");
    var mobileCards = (sec.__mobileCards || []).join("");
    sec.__mobileCards = [];
    return '<div class="faults-table-wrap"><table class="faults-table">' +
      '<thead><tr><th>Условие / Признак</th><th>Действия машиниста</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<div class="faults-mobile-cards">' + mobileCards + '</div>';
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
      var html = renderGroups(branch, q);
      if (html.indexOf("Ничего не найдено") >= 0) return '<div class="empty"><h3>Ничего не найдено</h3><p>Попробуйте другой симптом: «двери», «давление», «ЛКВД», «РП», «АРС».</p></div>';
      return '<div class="faults-search-note tiny muted">Найдено по запросу «' + esc(q) + '»</div>' + html;
    }
    if (ui.openSection && !ui.edit) {
      var sec = null;
      for (var i = 0; i < list.length; i++) if (list[i].id === ui.openSection) sec = list[i];
      if (sec) {
        return '<div class="faults-back-row"><button type="button" class="btn ghost small" data-fault-back="1">← К группам</button>' +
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
    return renderGroups(branch, "");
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
      '<div class="faults-tools">' +
        '<button type="button" class="btn ghost small" id="faultsToolsBtn">⚙ Правки</button>' +
        '<div class="faults-tools-menu hidden" id="faultsToolsMenu">' +
          '<button type="button" class="btn ghost small" data-fault-add-section="' + ui.branch + '">+ Добавить раздел</button>' +
          '<button type="button" class="btn ghost small" id="faultsEditBtn">' + (ui.edit ? "Готово" : "Редактировать") + '</button>' +
          '<button type="button" class="btn ghost small" id="faultsResetBtn">Сбросить к исходному тексту</button>' +
        '</div>' +
      '</div></div>' +
      '<div class="seg faults-branches" id="faultsBranches">' +
        '<button type="button" data-fault-branch="v5" class="' + (ui.branch === "v5" ? "active" : "") + '">81-717.5 (.5)</button>' +
        '<button type="button" data-fault-branch="v6" class="' + (ui.branch === "v6" ? "active" : "") + '">81-717.6 (.6)</button>' +
      '</div>' +
      '<div class="faults-toolbar">' +
        '<div class="faults-search"><span aria-hidden="true">⌕</span><input id="faultSearch" type="search" placeholder="Поиск по темам, подзаголовкам и симптомам…" value="' + esc(ui.query) + '"></div>' +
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
      var node = document.querySelector('.faults-table tr[data-entry-row="' + ui.highlightEntry + '"]') ||
        document.querySelector('.faults-mobile-card.fault-flash');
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
    var toolsBtn = root.querySelector("#faultsToolsBtn");
    var toolsMenu = root.querySelector("#faultsToolsMenu");
    if (toolsBtn && toolsMenu) {
      toolsBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        toolsMenu.classList.toggle("hidden");
      });
    }
    var editBtn = root.querySelector("#faultsEditBtn");
    if (editBtn) editBtn.addEventListener("click", function () {
      ui.edit = !ui.edit;
      ui.query = "";
      if (!ui.edit) ui.openSection = null;
      if (toolsMenu) toolsMenu.classList.add("hidden");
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
      if (toolsMenu) toolsMenu.classList.add("hidden");
      rerender(root);
    });

    root.onclick = function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var toggleGroup = t.closest("[data-fault-toggle-group]");
      if (toggleGroup) {
        var group = toggleGroup.closest(".faults-group");
        if (group) group.classList.toggle("open");
        return;
      }
      var open = t.closest("[data-fault-open]");
      if (open) {
        ui.openSection = open.getAttribute("data-fault-open");
        var entryAttr = open.getAttribute("data-fault-entry");
        ui.highlightEntry = (entryAttr == null || entryAttr === "") ? null : parseInt(entryAttr, 10);
        ui._highlightId = ui.openSection;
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
        if (toolsMenu) toolsMenu.classList.add("hidden");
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
