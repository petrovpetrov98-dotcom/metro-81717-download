/* ============================================================
   Метро 81-717 · v2.0.4 — ядро приложения (web/app.js)
   ============================================================ */
(function () {
  "use strict";

  // Перехват JS-ошибок с первой миллисекунды загрузки
  window.__jsErrors = [];
  window.addEventListener("error", function (e) {
    window.__jsErrors.push(e.message || (e.filename + ":" + e.lineno));
  });
  window.addEventListener("unhandledrejection", function (e) {
    window.__jsErrors.push("Rejection: " + (e.reason && e.reason.message ? e.reason.message : String(e.reason)));
  });

  /* --------------------------------------------------------- иконки */
  const I = {
    books: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20"/><path d="M8 7h8"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>',
    schemes: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2-5 3 10 2-5h7"/><circle cx="20" cy="12" r="1.6"/><circle cx="3" cy="12" r="1.6"/></svg>',
    schedule: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18M8 14h2M14 14h2M8 17h2M14 17h2"/></svg>',
    malfunctions: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v3M12 18v3M4.2 7.2l2.1 2.1M17.7 14.7l2.1 2.1M3 12h3M18 12h3M4.2 16.8l2.1-2.1M17.7 9.3l2.1-2.1"/><circle cx="12" cy="12" r="4"/></svg>',
    tickets: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v8a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2z"/><path d="M12 6v12" stroke-dasharray="2 3"/></svg>',
    feedback: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-8 8H4l2-3.2A8 8 0 1 1 21 12z"/><path d="M8 11h8M8 14h5"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>',
    arrowLeft: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m14 6-6 6 6 6"/></svg>',
    arrowRight: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m10 6 6 6-6 6"/></svg>',
    zoomIn: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M11 8v6M8 11h6M20 20l-3.6-3.6"/></svg>',
    zoomOut: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M8 11h6M20 20l-3.6-3.6"/></svg>',
    fit: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/></svg>',
    actual: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="9" y="9" width="6" height="6" rx="1"/></svg>',
    sun: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
    book: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20"/></svg>',
    table: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/></svg>',
    bolt: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L20 7"/></svg>',
  };

  const NAV = [
    ["books", "Учебники", I.books],
    ["schemes", "Схемы", I.schemes],
    ["schedule", "График", I.schedule],
    ["malfunctions", "Неисправности", I.malfunctions],
    ["search", "Поиск", I.search],
    ["tickets", "Билеты", I.tickets],
    ["feedback", "Предложения", I.feedback],
  ];
  const SECTION_TITLES = {
    books: "Учебники", schemes: "Схемы", schedule: "График", malfunctions: "Неисправности",
    search: "Поиск", tickets: "Билеты", feedback: "Предложения",
  };
  const LS_KEY = "metro81717.v2.tabs";
  const LS_THEME = "metro81717.v2.theme";

  // Состояние разблокировки «Тесты на класс» (источник истины — unlock.flag на диске)
  let testsUnlocked = false;

  const state = {
    boot: null,
    tabs: [],
    active: null,
    tickets: null,
    ticketsLoading: false,
    update: null,
    updateProgress: null,
    bootstrapped: false,
    lastSearchSeq: 0,
    bookSeq: 0,
    saveTimer: null,
  };
  let readerDragBound = false;
  let schemeResizeHandler = null;
  let _ticketsDelegateBound = false;

  /* --------------------------------------------------------- helpers */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const el = (id) => document.getElementById(id);

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function escRe(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function uid() {
    return "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function debounce(fn, ms) {
    let timer = null;
    return function () {
      const args = arguments;
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(null, args), ms);
    };
  }
  function activeTab() {
    return state.tabs.find((t) => t.id === state.active) || null;
  }
  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

  function toast(message, kind) {
    const host = el("toastHost");
    if (!host) return;
    const node = document.createElement("div");
    node.className = "toast " + (kind || "");
    node.textContent = message;
    host.appendChild(node);
    setTimeout(() => {
      node.classList.add("leaving");
      setTimeout(() => node.remove(), 240);
    }, kind === "err" ? 6000 : 3800);
  }

  function setStatus(left, right) {
    const l = el("statusLeft");
    const r = el("statusRight");
    if (l && left != null) l.textContent = left;
    if (r && right != null) r.textContent = right;
  }

  function apiCall(name) {
    const args = Array.prototype.slice.call(arguments, 1);
    const api = window.pywebview && window.pywebview.api;
    if (api && typeof api[name] === "function") {
      try {
        return Promise.resolve(api[name].apply(api, args));
      } catch (err) {}
    }
    return fetch("/api/" + encodeURIComponent(name), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ args: args })
    }).then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status + " (" + name + ")");
      return r.json();
    });
  }

  /* ----------------------------------------------------------- табы */
  function makeTab(section, extra) {
    const tab = {
      id: uid(),
      section: section || "search",
      schemeSection: null,
      schemeMode: null,
      highlights: [],
      selfcheck: false,
      bookDoc: null,
      bookPage: 1,
      bookZoom: 1,
      bookRotate: 0,
      bookText: false,
      bookQuery: "",
      searchQuery: "",
      searchScope: "all",
      ticketsClass: null,
      ticketOpen: null,
      ticketsQuery: "",
      ticketSelfcheck: false,
      ticketHiddenQ: {},
      ticketFont: 1,
      ticketsView: "tickets",
      testsClass: "3",
      testStartTestId: null,
      testOpenTest: null,
      testOpenTestId: null,
      testCurrentQ: 0,
      testCorrect: 0,
      testErrors: 0,
      testMaxErrors: 2,
      testTimeLeft: 1200,
      testTimeSpent: 0,
      testMode: "train",
      testShuffle: true,
      testSelectedTicket: "all",
      testSelectedOption: -1,
      testAnswered: false,
      testAnswers: [],
      testResults: {},
      testReviewMode: false,
      feedback: { category: "", object: "", description: "", contact: "" },
      scrollTop: 0,
    };
    if (extra) Object.assign(tab, extra);
    return tab;
  }

  function newTab(section, extra) {
    const tab = makeTab(section, extra);
    state.tabs.push(tab);
    state.active = tab.id;
    saveState();
    render();
    return tab;
  }

  function closeTab(id) {
    const index = state.tabs.findIndex((t) => t.id === id);
    if (index < 0) return;
    const wasActive = state.active === id;
    state.tabs.splice(index, 1);
    if (!state.tabs.length) {
      const tab = makeTab("books");
      state.tabs.push(tab);
      state.active = tab.id;
    } else if (wasActive) {
      const next = state.tabs[Math.min(index, state.tabs.length - 1)];
      state.active = next.id;
    }
    saveState();
    render();
  }

  function switchTab(id) {
    if (!state.tabs.some((t) => t.id === id)) return;
    rememberScroll();
    state.active = id;
    saveState();
    render();
  }

  function tabTitle(tab) {
    if (!tab) return "Метро 81-717";
    if (tab.section === "books") {
      if (tab.bookDoc) {
        const book = bookById(tab.bookDoc);
        return book ? book.short : "Учебник";
      }
      return "Учебники";
    }
    if (tab.section === "schemes") {
      const mode = modeById(tab.schemeSection, tab.schemeMode) ||
        defaultMode(tab.schemeSection);
      return mode ? "Схемы · " + mode.title : "Схемы";
    }
    if (tab.section === "schedule") return "График";
    if (tab.section === "malfunctions") return "Неисправности";
    if (tab.section === "tickets") return "Билеты";
    if (tab.section === "feedback") return "Предложения";
    return "Поиск";
  }

  function tabIcon(tab) {
    if (!tab) return I.search;
    return (NAV.find((n) => n[0] === tab.section) || [null, null, I.search])[2];
  }

  function renderTabs() {
    window.__renderApp = renderTabs;
    const host = el("tabs");
    if (!host) return;
    host.innerHTML = state.tabs.map((tab) => (
      '<button class="tab' + (tab.id === state.active ? " active" : "") +
      '" data-tab="' + tab.id + '" role="tab" title="' + esc(tabTitle(tab)) + '">' +
      '<span class="tab-icon">' + tabIcon(tab) + "</span>" +
      '<span class="tab-title">' + esc(tabTitle(tab)) + "</span>" +
      '<span class="tab-close" data-close="' + tab.id + '" title="Закрыть вкладку">' +
      I.close + "</span></button>"
    )).join("");
  }

  function saveState() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      try {
        const payload = {
          active: state.active,
          tabs: state.tabs.map((t) => {
            const copy = Object.assign({}, t);
            copy.scrollTop = copy.scrollTop || 0;
            return copy;
          }),
        };
        localStorage.setItem(LS_KEY, JSON.stringify(payload));
      } catch (err) { /* ignore quota */ }
    }, 220);
  }

  function restoreState() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.tabs) || !data.tabs.length) return false;
      const validSections = NAV.map((item) => item[0]);
      state.tabs = data.tabs.map((t) => {
        const safeSection = validSections.indexOf(t.section) >= 0 ? t.section : "search";
        const tab = Object.assign(makeTab(safeSection), t);
        tab.section = safeSection;
        if (safeSection === "search") {
          tab.searchResults = [];
          if (["all", "scheme", "ticket", "book", "fault"].indexOf(tab.searchScope) < 0) tab.searchScope = "all";
        }
        return tab;
      });
      state.active = state.tabs.some((t) => t.id === data.active)
        ? data.active : state.tabs[0].id;
      return true;
    } catch (err) {
      return false;
    }
  }

  /* ----------------------------------------------------------- поиск */
  function sectionById(id) {
    if (!state.boot) return null;
    return state.boot.sections.find((s) => s.id === id) || null;
  }
  function activeSection(tab) {
    const section = sectionById(tab.schemeSection) || (state.boot && state.boot.sections[0]);
    return section;
  }
  function modeById(sectionId, modeId) {
    const section = sectionById(sectionId);
    if (!section) return null;
    return section.modes.find((m) => m.id === modeId) || null;
  }
  function defaultMode(sectionId) {
    const section = sectionById(sectionId) || (state.boot && state.boot.sections[0]);
    if (!section) return null;
    return section.modes.find((m) => m.id === section.default_mode) || section.modes[0];
  }
  function bookById(id) {
    if (!state.boot) return null;
    const books = (state.boot && Array.isArray(state.boot.books)) ? state.boot.books : [];
    return books.find((b) => b.id === id) || null;
  }
  function ensureBookOpen(tab) {
    if (!tab || tab.section !== "books") return;
    const books = (state.boot && Array.isArray(state.boot.books)) ? state.boot.books : [];
    if (!books.length) return;
    if (!tab.bookDoc || !bookById(tab.bookDoc)) {
      tab.bookDoc = books[0].id;
      tab.bookPage = 1;
      tab.bookZoom = 1;
      tab.bookRotate = 0;
      tab.bookText = false;
      tab.bookQuery = "";
    }
  }
  /* --------------------------------------------------------- навигация */
  function openSection(section) {
    const tab = activeTab();
    if (!tab) return;
    rememberScroll();
    tab.section = section;
    if (section === "books") {
      const books = (state.boot && Array.isArray(state.boot.books)) ? state.boot.books : [];
      tab.bookDoc = books.length ? books[0].id : null;
      tab.bookPage = 1;
      tab.bookZoom = 1;
      tab.bookRotate = 0;
      tab.bookText = false;
      tab.bookQuery = "";
    }
    if (section === "tickets") {
      tab.ticketOpen = null;
      tab.ticketSelfcheck = false;
      tab.ticketHiddenQ = {};
      tab.ticketFont = 1;
      tab.ticketsView = "tickets";
      if (!testsUnlocked && tab.ticketsView === "tests") {
        tab.ticketsView = "tickets";
      }
      tab.testStartTestId = null;
      tab.testOpenTest = null;
      tab.testOpenTestId = null;
      tab.testCurrentQ = 0;
      tab.testCorrect = 0;
      tab.testErrors = 0;
      tab.testSelectedOption = -1;
      tab.testAnswered = false;
      tab.testAnswers = [];
      tab.testResults = {};
    }
    tab.scrollTop = 0;
    saveState();
    render();
  }

  function rememberScroll() {
    const tab = activeTab();
    const view = el("view");
    if (tab && view && !view.classList.contains("fixed")) {
      tab.scrollTop = view.scrollTop;
    }
  }

  /* ------------------------------------------------------------- render */
  function render() {
    window.__renderApp = render;
    if (!state.boot) return;
    const tab = activeTab();
    if (!tab) return;
    ensureBookOpen(tab);
    renderTabs();
    $$(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.section === tab.section);
    });
    const view = el("view");
    view.classList.toggle("fixed", tab.section === "schemes" ||
      tab.section === "books");
    view.innerHTML = renderSection(tab);
    setStatus(SECTION_TITLES[tab.section] || "",
      "Метро 81-717 · v" + (state.boot.app.version || "2.0.22"));

    if (tab.section === "schemes" && window.MetroModules.schemes) window.MetroModules.schemes.initSchemesView(tab);
    else if (tab.section === "books" && window.MetroModules.books) window.MetroModules.books.initReader(tab);
    else if (tab.section === "tickets" && window.MetroModules.tickets) window.MetroModules.tickets.bindTickets(tab);
    else if (tab.section === "search") bindSearch(tab);
    else if (tab.section === "feedback") bindFeedback(tab);
    else if (tab.section === "malfunctions" && window.MetroModules.faults) window.MetroModules.faults.init(tab);
    else if (tab.section === "schedule" && window.MetroModules.schedule) window.MetroModules.schedule.init(tab);

    if (!view.classList.contains("fixed")) {
      view.scrollTop = tab.scrollTop || 0;
    } else {
      view.scrollTop = 0;
    }
    bindRichTokens(view, tab);
  }

  function renderSection(tab) {
    if (window.MetroModules.ranks) {
      if (tab.section === "schemes" && tab.schemeMode) window.MetroModules.ranks.track("schemes", tab.schemeMode);
      if (tab.section === "tickets" && tab.ticketId) window.MetroModules.ranks.track("tickets", tab.ticketId);
      if (tab.section === "books" && tab.bookId) window.MetroModules.ranks.track("books", tab.bookId + ":" + (tab.bookPage || 1));
    }
    switch (tab.section) {
      case "books": return window.MetroModules.books && window.MetroModules.books.renderReader ? window.MetroModules.books.renderReader(tab) : "";
      case "schemes": return window.MetroModules.schemes && window.MetroModules.schemes.renderSchemes ? window.MetroModules.schemes.renderSchemes(tab) : "";
      case "schedule": return (window.MetroModules.schedule && window.MetroModules.schedule.render) ? window.MetroModules.schedule.render(tab) : "";
      case "malfunctions": return (window.MetroModules.faults && window.MetroModules.faults.render) ? window.MetroModules.faults.render(tab) : renderMalfunctions();
      case "tickets": return window.MetroModules.tickets && window.MetroModules.tickets.renderTickets ? window.MetroModules.tickets.renderTickets(tab) : "";
      case "feedback": return renderFeedback(tab);
      default: return renderSearch(tab);
    }
  }

  function renderMalfunctions() {
    return '<div class="view-inner malfunctions-view">' +
      '<div class="placeholder-view">' +
      '<span class="badge amber">Раздел в разработке</span>' +
      '<h2>Выход из неисправностей 81-717 / 81-714</h2>' +
      '<p>Материалы готовятся и появятся в ближайшем обновлении.</p>' +
      '</div></div>';
  }

  /* ============================================================ search */
  function renderSearch(tab) {
    const query = (tab.searchQuery || "").trim();
    return '<div class="view-inner search-page">' +
      '<div class="search-center">' +
      '<div class="search-hero"><h1>Поиск по справочнику</h1>' +
      "<p>Схемы, билеты, учебники и неисправности — всё в одном месте</p>" +
      '<div class="search-big">' + I.search +
      '<input id="globalSearch" placeholder="Например: Тормоз-1, ЛК4, КСБ1…" value="' +
      esc(tab.searchQuery || "") + '"><kbd>Ctrl</kbd></div>' +
      '<div class="search-meta" id="searchMeta"></div></div>' +
      '<div class="search-filters seg" id="searchScope">' +
      [["all", "Все"], ["scheme", "Схемы"],
       ["ticket", "Билеты"], ["book", "Учебники"], ["fault", "Неисправности"]].map((scope) => (
        '<button data-scope="' + scope[0] + '" class="' +
        (tab.searchScope === scope[0] ? "active" : "") + '">' + scope[1] + "</button>"
      )).join("") + "</div>" +
      '<div class="search-results" id="searchResults"></div></div></div>';
  }

  function bindSearch(tab) {
    const input = el("globalSearch");
    const host = el("searchResults");
    if (input) {
      input.addEventListener("input", debounce(() => {
        tab.searchQuery = input.value;
        saveState();
        runSearch(tab);
      }, 180));
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          tab.searchQuery = input.value;
          saveState();
          runSearch(tab);
        }
      });
    }
    if (host) {
      host.addEventListener("click", (event) => {
        const hint = event.target.closest ? event.target.closest("[data-hint]") : null;
        if (hint) {
          tab.searchQuery = hint.dataset.hint || "";
          saveState();
          render();
          return;
        }
        const result = event.target.closest ? event.target.closest(".result") : null;
        if (!result) return;
        let target;
        try { target = JSON.parse(result.dataset.target); } catch (err) { return; }
        navigateTarget(tab, result.dataset.kind, target);
      });
    }
    $$("#searchScope button").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab.searchScope = btn.dataset.scope;
        saveState();
        $$("#searchScope button").forEach((b) =>
          b.classList.toggle("active", b.dataset.scope === tab.searchScope));
        renderSearchResults(tab);
      });
    });
    runSearch(tab);
    if (!tab.searchQuery) input && input.focus();
  }

  async function runSearch(tab) {
    const host = el("searchResults");
    const meta = el("searchMeta");
    if (!host) return;
    const query = (tab.searchQuery || "").trim();
    if (query.length < 2) {
      tab.searchResults = [];
      if (meta) meta.innerHTML = '<span class="tiny muted">Введите минимум 2 символа</span>';
      host.innerHTML = searchHints();
      return;
    }
    const seq = ++state.lastSearchSeq;
    if (meta) meta.innerHTML = '<span class="spinner small"></span><span class="tiny muted">Ищу…</span>';
    host.innerHTML = '<div class="card"><div class="loading-line"><span class="spinner small"></span>Поиск по базе знаний…</div></div>';
    try {
      const data = await apiCall("search", query);
      if (seq !== state.lastSearchSeq) return;
      if (data && data.ok === false) throw new Error(data.message || "ошибка поиска");
      tab.searchResults = data && Array.isArray(data.items) ? data.items : (Array.isArray(data) ? data : []);
      renderSearchResults(tab);
    } catch (err) {
      if (seq !== state.lastSearchSeq) return;
      tab.searchResults = [];
      host.innerHTML = '<div class="empty"><h3>Ошибка поиска</h3><p>' +
        esc(err.message || err) + "</p></div>";
      if (meta) meta.innerHTML = "";
    }
  }

  function renderSearchResults(tab) {
    const host = el("searchResults");
    const meta = el("searchMeta");
    if (!host) return;
    const items = (tab.searchResults || []).filter((item) =>
      tab.searchScope === "all" || item.kind === tab.searchScope);
    if (meta) {
      meta.innerHTML = '<span class="stat-chip"><b>' + items.length + "</b> результатов</span>" +
        '<span class="tiny muted">по запросу «' + esc(tab.searchQuery) + "»</span>";
    }
    if (!items.length) {
      host.innerHTML = '<div class="empty"><h3>Ничего не найдено</h3>' +
        "<p>Попробуйте обозначение (ЛК4, КСБ1, РК18) или слово из учебника.</p></div>";
      return;
    }
    const groups = [
      ["scheme", "Схемы", I.schemes],
      ["ticket", "Билеты", I.tickets],
      ["book", "Учебники", I.books],
      ["fault", "Неисправности", I.malfunctions],
    ];
    host.innerHTML = groups.map((group) => {
      const groupItems = items.filter((item) => item.kind === group[0]);
      if (!groupItems.length) return "";
      return '<div class="result-group"><h3>' + group[2] + " " + group[1] +
        ' <span class="count">' + groupItems.length + "</span></h3>" +
        groupItems.map((item) => (
          '<button type="button" class="result" data-kind="' + esc(item.kind) + '" data-target="' +
          esc(JSON.stringify(item.target)) + '"><span class="r-icon">' + group[2] + "</span>" +
          '<span class="r-main"><span class="r-title">' + highlightText(item.title, tab.searchQuery) +
          '</span><span class="r-sub">' + highlightText(item.sub || "", tab.searchQuery) +
          '</span><span class="r-snippet">' + highlightText(item.snippet || "", tab.searchQuery) +
          "</span></span></button>"
        )).join("") + "</div>";
    }).join("");
  }

  function highlightText(text, query) {
    let html = esc(text || "");
    const tokens = (query || "").split(/\s+/).filter((t) => t.length >= 2);
    tokens.forEach((token) => {
      try {
        html = html.replace(new RegExp("(" + escRe(esc(token)) + ")", "ig"), "<mark>$1</mark>");
      } catch (err) { /* ignore */ }
    });
    return html;
  }

  function searchHints() {
    const hints = [
      ["Тормоз-1", "Режимы торможения и пути тока"],
      ["КСБ1", "Тиристорные ключи и аппараты"],
      ["ЛК4", "Линейный контактор в цепях"],
      ["РК18", "Позиции реостатного контроллера"],
      ["пневматик", "Пневматическое оборудование"],
    ];
    return '<div class="search-hints">' + hints.map((item) => (
      '<div class="hint-card"><strong>' + esc(item[0]) + "</strong><span>" +
      esc(item[1]) + '</span><button class="btn ghost small" data-hint="' +
      esc(item[0]) + '">Найти</button></div>'
    )).join("") + "</div>";
  }

  function navigateTarget(tab, kind, target) {
    rememberScroll();
    if (kind === "scheme") {
      tab.section = "schemes";
      tab.schemeSection = target.section;
      tab.schemeMode = target.mode;
      tab.selfcheck = false;
      tab.highlights = [];
    } else if (kind === "book") {
      tab.section = "books";
      tab.bookDoc = target.doc;
      tab.bookPage = target.page || 1;
      tab.bookZoom = 1;
      tab.bookRotate = 0;
      tab.bookText = false;
      tab.bookQuery = "";
      tab.bookPanX = 0;
      tab.bookPanY = 0;
    } else if (kind === "fault") {
      tab.section = "malfunctions";
      if (window.MetroModules.faults && window.MetroModules.faults.openTarget) window.MetroModules.faults.openTarget(tab, target);
    } else if (kind === "ticket") {
      tab.section = "tickets";
      tab.ticketsClass = target.class_id;
      tab.ticketOpen = target.ticket;
      tab.ticketSelfcheck = false;
      tab.ticketHiddenQ = {};
      tab.ticketFont = 1;
      tab.ticketsView = "tickets";
      if (!state.tickets) {
        apiCall("tickets").then((data) => {
          state.tickets = data || { classes: [] };
          render();
          scrollToQuestion(tab, target);
        }).catch(() => { toast("Не удалось загрузить билеты", "err"); });
        toast("Открываю билет " + target.ticket + "…");
        saveState();
        return;
      }
    } else {
      return;
    }
    tab.scrollTop = 0;
    saveState();
    render();
    if (kind === "ticket") setTimeout(() => scrollToQuestion(tab, target), 120);
  }

  function scrollToQuestion(tab, target) {
    const qa = document.querySelector('.ticket-qcard[data-q="' + target.question + '"]');
    if (qa) {
      qa.scrollIntoView({ block: "center", behavior: "smooth" });
      qa.style.transition = "background .5s ease";
      qa.style.background = "rgba(79,209,197,.08)";
      setTimeout(() => { qa.style.background = ""; }, 1800);
    }
  }

  /* ========================================================= feedback */
  function renderFeedback(tab) {
    const draft = tab.feedback || {};
    const categories = state.boot.feedback_categories || [];
    if (categories.length && categories.indexOf(draft.category) < 0) draft.category = categories[0];
    const max = (state.boot.limits && state.boot.limits.max_description) || 500;
    return '<div class="view-inner">' +
      '<div class="page-head"><div><h1>Предложения</h1>' +
      "<p>Нашли ошибку или есть идея? Напишите разработчику — обращение уйдёт напрямую.</p></div></div>" +
      '<div class="feedback-layout">' +
      '<div class="card form-card">' +
      '<div class="form-row"><label for="fbCategory">Категория</label><select id="fbCategory">' +
      categories.map((cat) => '<option' + (cat === draft.category ? " selected" : "") + ">" +
        esc(cat) + "</option>").join("") + "</select></div>" +
      '<div class="form-row"><label for="fbObject">Раздел или объект (необязательно)</label>' +
      '<input id="fbObject" maxlength="120" placeholder="Например: схема «Тормоз-1», билет 8" value="' +
      esc(draft.object || "") + '"></div>' +
      '<div class="form-row"><label for="fbDescription">Подробное описание</label>' +
      '<textarea id="fbDescription" maxlength="' + max + '" placeholder="Опишите, что не так или что хотелось бы улучшить…">' +
      esc(draft.description || "") + "</textarea></div>" +
      '<div class="form-foot"><span class="counter" id="fbCounter">' +
      (draft.description || "").length + " / " + max + "</span>" +
      '<button class="btn primary" id="fbSend">' + I.feedback + " Отправить обращение</button></div>" +
      '<div class="form-row" style="margin-top:13px"><label for="fbContact">Контакт для ответа (необязательно)</label>' +
      '<input id="fbContact" maxlength="120" placeholder="ВК, e-mail или телефон" value="' +
      esc(draft.contact || "") + '"></div>' +
      '<div class="form-status" id="fbStatus"></div></div>' +
      '<aside class="card side-note"><h3>Как это работает</h3>' +
      "<p>Обращение отправляется в личные сообщения сообщества ВКонтакте. " +
      "Ответ придёт туда, откуда вы обычно пишете разработчику.</p>" +
      "<ul><li>Опишите, где именно возникла проблема.</li>" +
      "<li>Для схемы укажите режим и аппарат.</li>" +
      "<li>Для билета укажите номер и вопрос.</li></ul>" +
      '<div style="margin-top:14px"><div class="kv"><span>Версия</span><b>v' +
      esc(state.boot.app.version) + '</b></div><div class="kv"><span>Сборка</span><b>' +
      esc(state.boot.app.build || "Android APK") + "</b></div>" +
      '<div class="kv"><span>Репозиторий</span><b>' + esc(state.boot.app.repo) +
      "</b></div></div></aside></div></div>";
  }

  function bindFeedback(tab) {
    const draft = tab.feedback;
    const category = el("fbCategory");
    const object = el("fbObject");
    const description = el("fbDescription");
    const contact = el("fbContact");
    const counter = el("fbCounter");
    const max = (state.boot.limits && state.boot.limits.max_description) || 500;
    function sync() {
      draft.category = category ? category.value : draft.category;
      draft.object = object ? object.value : "";
      draft.description = description ? description.value : "";
      draft.contact = contact ? contact.value : "";
      if (counter && description) counter.textContent = description.value.length + " / " + max;
      saveState();
    }
    [category, object, contact].forEach((node) => {
      if (node) node.addEventListener("input", sync);
      if (node) node.addEventListener("change", sync);
    });
    if (description) description.addEventListener("input", sync);

    const send = el("fbSend");
    const status = el("fbStatus");
    if (send) send.addEventListener("click", async () => {
      sync();
      const min = (state.boot.limits && state.boot.limits.min_description) || 5;
      if (!draft.description || draft.description.trim().length < min) {
        showFormStatus(status, "err", "Опишите проблему подробнее (минимум " + min + " символов).");
        return;
      }
      send.disabled = true;
      send.innerHTML = '<span class="spinner small"></span> Отправка…';
      try {
        const result = await apiCall("send_feedback", draft);
        showFormStatus(status, result.ok ? "ok" : "err", result.message || "");
        if (result.ok) {
          draft.description = "";
          if (description) description.value = "";
          if (counter) counter.textContent = "0 / " + max;
          saveState();
        }
      } catch (err) {
        showFormStatus(status, "err", "Ошибка отправки: " + (err.message || err));
      } finally {
        send.disabled = false;
        send.innerHTML = I.feedback + " Отправить обращение";
      }
    });
  }

  function showFormStatus(node, kind, text) {
    if (!node) return;
    node.className = "form-status show " + kind;
    node.textContent = text;
  }

  /* ========================================================== rich text */
  const TOKEN_RE = /[A-ZА-ЯЁ][A-ZА-ЯЁ0-9]*(?:[-–][A-ZА-ЯЁ0-9]+)*/g;

  function renderRich(text, tab) {
    let html = esc(text || "");
    html = html.replace(/→/g, '<span class="arrow">→</span>');
    html = html.replace(TOKEN_RE, function (token) {
      if (token.length < 2) return token;
      const active = (tab.highlights || []).indexOf(token) >= 0;
      return '<span class="tok' + (active ? " tok-hl" : "") +
        '" data-tok="' + esc(token) + '">' + token + "</span>";
    });
    return html;
  }

  function bindRichTokens(root, tab) {
    if (!root) return;
    $$(".tok", root).forEach((node) => {
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleHighlight(tab, node.dataset.tok);
      });
    });
  }

  function copyText(text) {
    const done = () => toast("Путь тока скопирован в буфер обмена", "ok");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }
  function fallbackCopy(text, done) {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try { document.execCommand("copy"); done(); }
    catch (err) { toast("Не удалось скопировать", "err"); }
    area.remove();
  }

  /* ============================================================ update */
  function updateUI(info) {
    const dot = el("updateDot");
    const label = el("updateLabel");
    if (!dot || !label) return;
    dot.className = "update-dot";
    if (!info) { label.textContent = "Обновления"; return; }
    if (info && info.web) {
      label.textContent = "iOS PWA · v" + (info.current || state.boot.app.version);
      return;
    }
    if (info.ok && info.available) {
      dot.classList.add("available");
      label.textContent = "Обновить до v" + info.latest;
    } else if (info.ok) {
      label.textContent = "Актуально · v" + (info.current || state.boot.app.version);
    } else {
      dot.classList.add("error");
      label.textContent = "Обновления";
    }
  }

  function isWebMode() { return !(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ApkUpdater); }
  async function updateWebCache() {
    toast("Проверяю обновление кэша Service Worker…");
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) await reg.update();
      }
    } catch (e) { }
    setTimeout(function () { location.reload(); }, 700);
  }
  async function checkUpdates(silent) {
    const btn = el("updateBtn");
    if (btn) btn.classList.add("busy");
    try {
      const info = await apiCall("check_update");
      state.update = info;
      updateUI(info);
      if (!silent) {
        if ((info.ok && info.available) || (info && info.web)) showUpdateModal(info);
        else toast(info.message || "Обновления недоступны",
          info.ok ? "ok" : "err");
      }
    } catch (err) {
      updateUI({ ok: false });
      if (!silent) toast("Ошибка проверки обновлений: " + (err.message || err), "err");
    } finally {
      if (btn) btn.classList.remove("busy");
    }
  }

  function applyUpdateProgressUI(payload) {
    const bar = el("updProgress");
    const label = el("updLabel");
    const install = el("updInstall");
    if (!payload || !bar || !label) return;
    const fill = bar.querySelector("i");
    const parts = label.querySelectorAll("span");
    if (payload.state === "downloading" || payload.state === "installing") {
      const pct = payload.state === "installing" ? 100 : Math.max(0, Math.min(100, Math.round(payload.progress || 0)));
      bar.style.display = "block";
      label.style.display = "flex";
      if (fill) fill.style.width = pct + "%";
      if (parts[0]) parts[0].textContent = payload.state === "installing" ? "Запуск установщика…" : (payload.message || "Скачивание обновления…");
      if (parts[1]) parts[1].textContent = pct + "%";
      if (install) {
        install.disabled = true;
        install.innerHTML = payload.state === "installing"
          ? '<span class="spinner small"></span> Установка…'
          : ("Скачивание… " + pct + "%");
      }
    } else if (payload.state === "error") {
      bar.style.display = "block";
      label.style.display = "flex";
      if (parts[0]) parts[0].textContent = payload.message || "Ошибка обновления";
      if (parts[1]) parts[1].textContent = "";
      if (install) {
        install.disabled = false;
        install.textContent = "Скачать и установить";
      }
    }
  }

  async function syncUpdateStatus() {
    try {
      const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ApkUpdater;
      if (!plugin || typeof plugin.getDownloadStatus !== "function") return;
      const st = await plugin.getDownloadStatus();
      if (!st || !el("updProgress")) return;
      if (st.downloading || st.state === "downloading" || st.state === "installing") {
        onUpdateEvent({
          state: st.state === "installing" ? "installing" : "downloading",
          progress: st.percent,
          message: st.state === "installing" ? "Запуск установщика…" : "Скачивание обновления…"
        });
      }
    } catch (err) { }
  }

  function showUpdateModal(info) {
    const host = el("modalHost");
    if (!host) return;
    host.classList.remove("hidden");
    if (isWebMode() || (info && info.web)) {
      const ver = (info && info.current) || (state.boot && state.boot.app.version) || "";
      host.innerHTML = '<div class="modal"><h2>Версия iOS PWA v' + esc(ver) + "</h2>" +
        "<p>Установлена веб-версия приложения. Обновление кэша Service Worker загрузит свежие файлы без скачивания .apk.</p>" +
        '<div class="modal-actions"><button class="btn ghost" id="updLater">Позже</button>' +
        '<button class="btn primary" id="updInstall">Обновить кэш</button></div></div>';
      el("updLater").addEventListener("click", closeModal);
      el("updInstall").addEventListener("click", () => {
        closeModal();
        updateWebCache();
      });
      return;
    }
    host.innerHTML = '<div class="modal"><h2>Доступна версия v' + esc(info.latest) + "</h2>" +
      "<p>Установлена v" + esc(info.current) + " · " + esc(info.name || "") + "</p>" +
      (info.notes ? "<h3>Что нового</h3><pre>" + esc(info.notes.slice(0, 1600)) + "</pre>" : "") +
      '<div class="progress" id="updProgress" style="display:none"><i></i></div>' +
      '<div class="progress-label" id="updLabel" style="display:none"><span>Скачивание…</span><span>0%</span></div>' +
      '<div class="modal-actions"><button class="btn ghost" id="updLater">Позже</button>' +
      '<button class="btn primary" id="updInstall">Скачать и установить</button></div></div>';
    el("updLater").addEventListener("click", closeModal);
    const install = el("updInstall");
    // Показываем уже идущую загрузку сразу при открытии окна.
    const saved = state.updateProgress;
    if (saved && (saved.state === "downloading" || saved.state === "installing")) {
      applyUpdateProgressUI(saved);
    }
    syncUpdateStatus();
    install.addEventListener("click", async () => {
      install.disabled = true;
      install.innerHTML = '<span class="spinner small"></span> Установка…';
      const bar = el("updProgress");
      const label = el("updLabel");
      if (bar) bar.style.display = "block";
      if (label) label.style.display = "flex";
      try {
        const result = await apiCall("install_update", info.asset_url);
        if (!result.ok) {
          toast(result.message || "Не удалось установить обновление", "err");
          install.disabled = false;
          install.textContent = "Скачать и установить";
        } else {
          state.updateProgress = null;
        }
      } catch (err) {
        toast("Ошибка установки: " + (err.message || err), "err");
        install.disabled = false;
        install.textContent = "Скачать и установить";
      }
    });
  }

  function closeModal() {
    const host = el("modalHost");
    if (!host) return;
    host.classList.add("hidden");
    host.innerHTML = "";
  }

  function onUpdateEvent(payload) {
    if (!payload) return;
    if (payload.state === "error") {
      state.updateProgress = { state: "error", progress: 0, message: payload.message || "Ошибка обновления" };
      applyUpdateProgressUI(state.updateProgress);
      toast(payload.message || "Ошибка обновления", "err");
      return;
    }
    if (payload.state === "restart") {
      toast("Перезапуск приложения…", "ok");
      return;
    }
    if (payload.state === "downloading" || payload.state === "installing") {
      const prev = state.updateProgress;
      let progress = payload.progress != null ? Math.round(payload.progress) : (prev && prev.progress != null ? prev.progress : 0);
      progress = Math.max(0, Math.min(100, progress));
      if (payload.state === "installing") progress = 100;
      // Процент не откатывается назад во время одной загрузки.
      if (prev && (prev.state === "downloading" || prev.state === "installing") && progress < (prev.progress || 0)) {
        progress = prev.progress || 0;
      }
      state.updateProgress = {
        state: payload.state,
        progress: progress,
        message: payload.message || (payload.state === "installing" ? "Запуск установщика…" : "Скачивание обновления…")
      };
      applyUpdateProgressUI(state.updateProgress);
    }
  }

  /* ============================================================ theme */
  function applyTheme(theme) {
    document.body.classList.toggle("light", theme === "light");
    const btn = el("themeBtn");
    if (btn) btn.innerHTML = theme === "light" ? I.moon : I.sun;
    try { localStorage.setItem(LS_THEME, theme); } catch (err) { }
  }

  /* ============================================================= init */
  function bindChrome() {
    $$(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => openSection(btn.dataset.section));
    });
    const navHost = el("mainnav");
    if (navHost) {
      navHost.innerHTML = NAV.map((item) => (
        '<button data-section="' + item[0] + '" class="nav-btn" id="nav-' + item[0] + '">' +
        item[2] + "<span>" + item[1] + "</span></button>"
      )).join("");
      $$(".nav-btn").forEach((btn) => {
        btn.addEventListener("click", () => openSection(btn.dataset.section));
      });
    }
    el("newTab").addEventListener("click", () => newTab("books"));
    el("tabs").addEventListener("click", (event) => {
      const closer = event.target.closest("[data-close]");
      if (closer) {
        event.stopPropagation();
        closeTab(closer.dataset.close);
        return;
      }
      const tab = event.target.closest("[data-tab]");
      if (tab) switchTab(tab.dataset.tab);
    });
    el("tabs").addEventListener("auxclick", (event) => {
      if (event.button !== 1) return;
      const tab = event.target.closest("[data-tab]");
      if (tab) { event.preventDefault(); closeTab(tab.dataset.tab); }
    });
    el("updateBtn").addEventListener("click", () => {
      if (isWebMode()) { showUpdateModal({ web: true, current: (state.boot && state.boot.app.version) || "" }); return; }
      if (state.update && state.update.ok && state.update.available) showUpdateModal(state.update);
      else checkUpdates(false);
    });
    el("themeBtn").addEventListener("click", () => {
      applyTheme(document.body.classList.contains("light") ? "dark" : "light");
    });
    el("view").addEventListener("scroll", debounce(() => {
      const tab = activeTab();
      if (tab) { tab.scrollTop = el("view").scrollTop; saveState(); }
    }, 250));
    el("modalHost").addEventListener("click", (event) => {
      if (event.target === el("modalHost")) closeModal();
    });
    document.addEventListener("keydown", (event) => {
      const ctrl = event.ctrlKey || event.metaKey;
      if (ctrl && event.key.toLowerCase() === "t") {
        event.preventDefault(); newTab("books");
      } else if (ctrl && event.key.toLowerCase() === "w") {
        event.preventDefault(); closeTab(state.active);
      } else if (ctrl && (event.key.toLowerCase() === "f" || event.key.toLowerCase() === "k")) {
        event.preventDefault();
        const tab = activeTab();
        if (tab.section !== "search") openSection("search");
        setTimeout(() => {
          const input = el("globalSearch");
          if (input) { input.focus(); input.select(); }
        }, 30);
      } else if (ctrl && event.key >= "1" && event.key <= "5") {
        event.preventDefault();
        const navIndex = parseInt(event.key, 10) - 1;
        if (NAV[navIndex]) openSection(NAV[navIndex][0]);
      } else if (event.key === "Escape") {
        closeModal();
      }
    });
  }

  function setSplashProgress(pct, label) {
    try {
      const bar = el("splashBarFill");
      if (bar) bar.style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + "%";
      const stage = el("splashStage");
      if (stage && label) stage.textContent = label;
    } catch (e) {}
  }

  function syncThemeIcon() {
    const tb = document.getElementById("themeBtn");
    if (!tb || typeof I === "undefined") return;
    const cur = document.documentElement.getAttribute("data-theme") || "dark";
    tb.innerHTML = cur === "light" ? I.moon : I.sun;
  }

  function startApp() {
    if (state.bootstrapped) return;
    state.bootstrapped = true;
    setSplashProgress(20, "Запуск оболочки…");
    apiCall("bootstrap").then((boot) => {
      state.boot = boot;
      let savedUnlock = false;
      try {
        savedUnlock = localStorage.getItem("metro_tests_unlocked") === "1" ||
          localStorage.getItem("metro_android_unlocked") === "1";
      } catch (err) { }
      testsUnlocked = Boolean(boot && boot.tests_unlocked) || savedUnlock;
      persistTestsUnlock(testsUnlocked);
      if (!restoreState()) {
        const tab = makeTab("books");
        state.tabs = [tab];
        state.active = tab.id;
      }
      state.tabs.forEach(ensureBookOpen);
      document.title = "Метро 81-717 · v" + boot.app.version;
      const pill = el("versionPill");
      if (pill) pill.textContent = "v" + boot.app.version;
      if (window.MetroModules.ranks) window.MetroModules.ranks.init();
      bindChrome();
      updateUI(null);
      syncThemeIcon();
setSplashProgress(55, "Загрузка справочника и схем…");
      render();
setSplashProgress(85, "Подготовка интерфейса…");
      const splash = el("splash");
      if (splash) {
        splash.classList.add("done");
        setTimeout(() => { splash.style.display = "none"; splash.remove(); }, 150);
      }
      window.MetroUI = window.MetroUI || {};
      window.MetroUI.onUpdateEvent = onUpdateEvent;
      window.MetroUI.bootstrapped = true;
      setStatus("Готово", "Схем: " + boot.stats.schemes + " · билетов: " +
        boot.stats.tickets + " · учебников: " + (boot.stats.books || (boot.books || []).length));
      setSplashProgress(100, "Готово");
      setTimeout(() => checkUpdates(true), (state.boot.app && 2500) || 2500);
    }).catch((err) => {
      window.__jsErrors.push(String(err));
      try { apiCall("report_js_error", String(err), (err && err.stack) || ""); } catch (e) {}
      const splash = el("splash");
      if (splash) {
        splash.classList.add("done");
        const stage = el("splashStage");
        if (stage) stage.textContent = "Ошибка: " + esc(err.message || err);
        setTimeout(() => splash.remove(), 2500);
        setTimeout(() => toast("Ошибка запуска: " + (err.message || err), "err"), 2500);
      }
    });
  }
  function persistTestsUnlock(v) {
    try {
      if (v) {
        localStorage.setItem("metro_tests_unlocked", "1");
        localStorage.setItem("metro_android_unlocked", "1");
      } else {
        localStorage.removeItem("metro_tests_unlocked");
        localStorage.removeItem("metro_android_unlocked");
      }
    } catch (err) { }
  }
  Object.assign(window.MetroApp, {
    getTestsUnlocked: function() { return Boolean(testsUnlocked); },
    setTestsUnlocked: function(v) { testsUnlocked = Boolean(v); persistTestsUnlock(testsUnlocked); },
    apparatusTokens: function(mode) {
      if (!mode) return [];
      if (Array.isArray(mode.apparatus)) return mode.apparatus;
      const txt = [mode.summary || "", (mode.steps || []).join(" ")].join(" ");
      const m = txt.match(/\b(?:ЛК|КШ|КМР|РВП|РВТ|РВЗ|РУ|РП|РПБ|РР|РБ|БВ|АВ|ВЗ|ЭПК|КВЦ|ПРТ|ТРТ|ПТ|ЭТ)\d*\b/g);
      return m ? Array.from(new Set(m)) : [];
    },
    toggleHighlight: typeof toggleHighlight === "function" ? toggleHighlight : function() {},
    $$: $$,
    I: I,
    activeSection: activeSection,
    activeTab: activeTab,
    apiCall: apiCall,
    bindRichTokens: bindRichTokens,
    bookById: bookById,
    clamp: clamp,
    copyText: copyText,
    debounce: debounce,
    defaultMode: defaultMode,
    el: el,
    ensureBookOpen: ensureBookOpen,
    esc: esc,
    modeById: modeById,
    render: render,
    renderRich: renderRich,
    saveState: saveState,
    state: state,
    toast: toast,
  });

  Object.defineProperty(window.MetroApp, "boot", {
    get: function() { return state.boot; },
    configurable: true
  });

function tryBoot() {
    bootTries++;
    setSplashProgress(20, "Запуск оболочки…");
    if (window.pywebview && window.pywebview.api) {
      startApp();
      return;
    }
    if (bootTries < bootMaxTries) {
      setTimeout(tryBoot, 100);
    } else {
      const splash = el("splash");
      if (splash) {
        window.__jsErrors.push("pywebview API не готова после " + bootMaxTries + " попыток");
        splash.classList.add("done");
        splash.innerHTML = '<div class="splash-card"><h1>Не удалось запустить</h1>' +
          "<p>pywebview API не готова после " + bootMaxTries + " попыток</p></div>";
        setTimeout(() => splash.remove(), 420);
      }
    }
  }
  if (window.pywebview && window.pywebview.api) {
    setTimeout(startApp, 0);
  } else {
    tryBoot();
  }
  window.addEventListener("pywebviewready", startApp);
})();