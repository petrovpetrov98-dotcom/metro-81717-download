/* ============================================================
   Метро 81-717 · v2.0.4 — модуль «Билеты» (web/tickets.js)
   ============================================================ */
(function () {
  "use strict";

  window.MetroModules = window.MetroModules || {};

  var WARNING_BANNER_HTML = '<div class="exam-warning" role="alert">' +
    '<div class="exam-warning-icon" aria-hidden="true">⚠️</div>' +
    '<div class="exam-warning-body">' +
      '<div class="exam-warning-title">ВНИМАНИЕ! БИЛЕТЫ И ТЕСТЫ МОГУТ БЫТЬ НЕАКТУАЛЬНЫ</div>' +
      '<p class="exam-warning-text">Все билеты и тестовые вопросы носят исключительно справочно-ознакомительный характер. В связи с регулярными изменениями в ПТЭ, ИСИ, ИДП, приказах и местных инструкциях формулировки вопросов и правильные ответы могут устаревать. Всегда сверяйтесь с действующей нормативной документацией!</p>' +
    '</div></div>';

  /* ---------- рендер раздела билетов ---------- */
  function renderTickets(tab) {
    if (window.MetroModules && window.MetroModules.ranks && tab && tab.ticketOpen) {
      window.MetroModules.ranks.track("tickets", (tab.ticketsClass || "") + ":" + tab.ticketOpen);
    }
    if (!window.MetroApp.state.tickets && !window.MetroApp.state.ticketsLoading) {
      window.MetroApp.state.ticketsLoading = true;
      window.MetroApp.apiCall("tickets").then((data) => {
        window.MetroApp.state.tickets = data || { classes: [] };
        window.MetroApp.state.ticketsLoading = false;
        if (window.MetroApp.activeTab() === tab && tab.section === "tickets") window.MetroApp.render();
      }).catch((err) => {
        window.MetroApp.state.ticketsLoading = false;
        window.MetroApp.toast("Не удалось загрузить билеты: " + (err.message || err), "err");
      });
    }
    if (!window.MetroApp.state.tickets) {
      return '<div class="view-inner tickets-view"><div class="tickets-wrap">' +
        '<div class="tickets-head"><h1>Билеты</h1>' +
        "<p>Экзаменационные билеты и развёрнутые ответы</p></div>" +
        '<div class="card"><div class="loading-line"><span class="spinner small"></span>' +
        "Загрузка билетов…</div></div></div></div>";
    }
    const classes = window.MetroApp.state.tickets.classes || [];
    const current = classes.find((c) => c.id === tab.ticketsClass) || classes[0];
    if (current && !tab.ticketsClass) tab.ticketsClass = current.id;

    if (tab.testOpenTest) {
      return window.MetroModules.tests.renderTestTakeView(tab, tab.testOpenTest);
    }
    if (tab.testStartTestId) {
      const test = tab.testStartTestData || (tab.classTests || []).find(function (t) { return t.id === tab.testStartTestId; });
      if (test) {
        return window.MetroModules.tests.renderTestStartView(tab, test);
      }
    }
    if (tab.ticketsView === "tests") {
      return window.MetroModules.tests.renderTestsView(tab);
    }
    if (tab.ticketsView === "pte") {
      const viewTitle = "ПТЭ";
      return '<div class="view-inner tickets-view">' +
        '<div class="placeholder-view" style="max-width:760px;margin:0 auto;text-align:center;padding-top:60px">' +
        '<div class="placeholder-icon">🚧</div>' +
        '<h2 style="margin-top:16px;font-size:18px;font-weight:600;color:var(--text)">' + window.MetroApp.esc(viewTitle) + '</h2>' +
        '<p style="color:var(--muted);margin-top:8px">Раздел в разработке — материалы скоро появятся.</p>' +
        '</div>' +
        '</div>';
    }
    const openTicket = current && (current.tickets || []).find(
      (ticket) => String(ticket.n) === String(tab.ticketOpen));
    if (openTicket) return renderTicketView(tab, current, openTicket);
    return renderTicketsList(tab, current);
  }

  function ticketMatches(ticket, query) {
    if (!query) return true;
    if (query.replace(/^0+/, "").match(/^\d+$/) &&
      String(ticket.n) === query.replace(/^0+/, "")) return true;
    const text = (ticket.questions || []).map((qa) => {
      const answers = (qa.a || []).map((a) => a.x || (a.rows || []).join(" ")).join(" ");
      return (qa.q || "") + " " + answers;
    }).join(" ");
    return text.toLowerCase().includes(query);
  }

  function renderTicketsList(tab, current) {
    const classes = (window.MetroApp.state.tickets && window.MetroApp.state.tickets.classes) || [];
    const query = (tab.ticketsQuery || "").trim().toLowerCase();
    const tickets = (current && current.tickets || []).filter(
      (ticket) => ticketMatches(ticket, query));
    return '<div class="view-inner tickets-view"><div class="tickets-wrap">' +
      WARNING_BANNER_HTML +
      '<div class="tickets-head"><div><h1>Билеты</h1>' +
      "<p>Экзаменационные билеты по классам квалификации · вопросы и ответы</p></div>" +
      '<span class="stat-chip"><b>' +
      classes.reduce((n, c) => n + (c.tickets || []).length, 0) + "</b> билетов</span></div>" +
      '<div class="class-tabs class-tabs-lg">' + classes.map((cls) => (
        '<button class="class-tab' + (cls.id === (current && current.id) ? " active" : "") +
        '" data-class="' + window.MetroApp.esc(cls.id) + '">' + window.MetroApp.esc(cls.name || cls.short) + "</button>"
      )).join("") +
      '<button class="class-tab class-tab-dev' + (tab.ticketsView === "pte" ? " active" : "") +
      '" data-view="pte">ПТЭ</button>' +
      (window.MetroApp.getTestsUnlocked()
        ? '<button class="class-tab class-tab-dev' + (tab.ticketsView === "tests" ? " active" : "") +
          '" data-view="tests">Тесты на класс</button>'
        : '<button class="class-tab" id="testsUnlockBtn" title="">' +
          '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="12" r="4"/><path d="M11 12h10M17 12v4M21 12v3"/></svg>' +
          '</button>') +
      "</div>" +
      '<div class="ticket-search-row"><div class="search-box' + (query ? " has-value" : "") +
      '">' + window.MetroApp.I.search + '<input id="ticketsFilter" placeholder="Поиск по номеру билета или тексту вопроса" value="' +
      window.MetroApp.esc(tab.ticketsQuery || "") + '"><button class="clear-input" id="ticketsClear">' +
      window.MetroApp.I.close + "</button></div></div>" +
      (tickets.length ? '<div class="ticket-grid">' + tickets.map((ticket) => {
        const questions = ticket.questions || [];
        const preview = questions.length ? (questions[0].q || "") : "—";
        return '<button class="ticket-card" data-ticket="' + window.MetroApp.esc(ticket.n) + '">' +
          '<div class="tc-head"><span class="tc-class">' +
          window.MetroApp.esc((current && current.short) || "БИЛЕТ") + "</span>" +
          "<strong>Билет № " + window.MetroApp.esc(ticket.n) + "</strong></div>" +
          '<p class="tc-preview">' + window.MetroApp.esc(preview) + "</p>" +
          '<span class="tc-count">' + questions.length + " вопросов</span></button>";
      }).join("") + "</div>" :
        '<div class="empty"><h3>Ничего не найдено</h3><p>Попробуйте другой номер или запрос.</p></div>') +
      "</div></div>";
  }

  function renderTicketView(tab, cls, ticket) {
    const questions = ticket.questions || [];
    const selfcheck = !!tab.ticketSelfcheck;
    const anchorBtns = questions.map((qa, qi) => (
      '<button class="ticket-anchor" data-q="' + qi + '" title="Вопрос № ' + (qi + 1) + '">' +
      (qi + 1) + "</button>"
    )).join("");
    return '<div class="view-inner tickets-view ticket-open-view">' +
      '<div class="ticket-sticky"><div class="ticket-sticky-inner">' +
      '<button class="btn ghost small" id="ticketBack">← Назад</button>' +
      '<div class="ticket-open-title">' + window.MetroApp.esc(cls.name || cls.short) +
      " · Билет № " + window.MetroApp.esc(ticket.n) +
      ' <span>(' + questions.length + " вопр.)</span></div>" +
      '<div class="ticket-anchors">' + anchorBtns + '</div>' +
      '<div class="ticket-controls">' +
      '<button class="ticket-font-btn" id="ticketFontMinus" title="Уменьшить шрифт">A−</button>' +
      '<span class="ticket-scale-pct" id="ticketScalePct">100%</span>' +
      '<button class="ticket-font-btn" id="ticketFontPlus" title="Увеличить шрифт">A+</button>' +
      '<button class="ticket-eye-btn' + (selfcheck ? " active" : "") +
      '" id="ticketToggleAnswers">👁 ' + (selfcheck ? "Показать ответы" : "Скрыть ответы") +
      "</button></div></div></div>" +
      WARNING_BANNER_HTML +
      '<div class="ticket-questions" id="ticketQuestions" style="--ticket-scale:' +
      (tab.ticketFont || 1) + '">' + questions.map((qa, qi) => {
        const hidden = selfcheck && (tab.ticketHiddenQ || {})[qi] !== false;
        return '<article class="ticket-qcard' + (hidden ? " answer-hidden" : "") +
          '" data-q="' + qi + '">' +
          '<div class="tq-head"><span class="tq-num">' + (qi + 1) + "</span>" +
          '<h3 class="tq-title">' + window.MetroApp.esc(qa.q || "—") + "</h3>" +
          '<span class="tq-ind">' + (hidden ? "▸" : "▾") + "</span></div>" +
          '<div class="tq-reveal">Ответ скрыт — нажмите на карточку, чтобы показать</div>' +
          '<div class="tq-answer">' + renderAnswer(qa.a || []) + "</div></article>";
      }).join("") + "</div>" +
      '<div class="mob-ticket-nav" id="mobTicketNav">' +
      '<button class="btn ghost" id="mobTicketPrev" type="button">← Назад</button>' +
      '<span class="mob-ticket-pos" id="mobTicketPos">1 / ' + Math.max(1, questions.length) + '</span>' +
      '<button class="btn primary" id="mobTicketNext" type="button">Следующий вопрос →</button>' +
      '</div>' +
      "</div></div>";
  }

  function renderAnswer(parts) {
    return parts.map((part) => {
      if (!part) return "";
      if (part.t === "li") return "<p>• " + window.MetroApp.esc(part.x || "") + "</p>";
      if (part.t === "table") {
        const rows = part.rows || [];
        if (part.head && rows.length) {
          return '<table class="signal-table"><thead><tr>' +
            rows[0].map((cell) => "<th>" + window.MetroApp.esc(cell) + "</th>").join("") +
            "</tr></thead><tbody>" + rows.slice(1).map((row) =>
              "<tr>" + row.map((cell) => "<td>" + window.MetroApp.esc(cell) + "</td>").join("") +
              "</tr>").join("") + "</tbody></table>";
        }
        return rows.map((row) => "<p>" + row.map((cell) => window.MetroApp.esc(cell)).join(" — ") + "</p>").join("");
      }
      return "<p>" + window.MetroApp.esc(part.x || "") + "</p>";
    }).join("");
  }

  /* ---------- привязка обработчиков раздела «Билеты» ---------- */
  function bindTickets(tab) {
    const input = window.MetroApp.el("ticketsFilter");
    if (input) {
      input.addEventListener("input", window.MetroApp.debounce(() => {
        tab.ticketsQuery = input.value;
        window.MetroApp.saveState();
        const view = window.MetroApp.el("view");
        view.innerHTML = renderTickets(tab);
        bindTickets(tab);
        const again = window.MetroApp.el("ticketsFilter");
        if (again) {
          again.focus();
          again.setSelectionRange(again.value.length, again.value.length);
        }
      }, 170));
    }
    const clear = window.MetroApp.el("ticketsClear");
    if (clear) clear.addEventListener("click", () => {
      tab.ticketsQuery = "";
      window.MetroApp.saveState(); window.MetroApp.render();
    });

    window.MetroApp.$$(".class-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!btn.dataset.class) return;
        if (btn.dataset.class === tab.ticketsClass) return;
        tab.ticketsClass = btn.dataset.class;
        tab.ticketOpen = null;
        tab.ticketSelfcheck = false;
        tab.ticketHiddenQ = {};
        tab.ticketFont = 1;
        tab.ticketsView = "tickets";
        tab.scrollTop = 0;
        window.MetroApp.saveState(); window.MetroApp.render();
      });
    });

    window.MetroApp.$$(".class-tab-dev").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!btn.dataset.view) return;
        tab.ticketsView = btn.dataset.view;
        tab.ticketOpen = null;
        tab.ticketSelfcheck = false;
        tab.ticketHiddenQ = {};
        tab.ticketFont = 1;
        tab.scrollTop = 0;
        window.MetroApp.saveState(); window.MetroApp.render();
      });
    });

    // ======== обычные билеты: обработчики карточек и навигации ========
    window.MetroApp.$$(".ticket-card").forEach((card) => {
      card.addEventListener("click", () => {
        const ticketNum = card.dataset.ticket;
        if (!ticketNum) return;
        tab.ticketOpen = ticketNum;
        tab.ticketSelfcheck = false;
        tab.ticketHiddenQ = {};
        tab.ticketFont = 1;
        tab.scrollTop = 0;
        window.MetroApp.saveState(); window.MetroApp.render();
      });
    });

    const ticketBack = window.MetroApp.el("ticketBack");
    if (ticketBack) ticketBack.addEventListener("click", () => {
      tab.ticketOpen = null;
      tab.ticketSelfcheck = false;
      tab.ticketHiddenQ = {};
      tab.scrollTop = 0;
      window.MetroApp.saveState(); window.MetroApp.render();
    });

    window.MetroApp.$$(".ticket-anchor").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qi = parseInt(btn.dataset.q, 10);
        if (isNaN(qi)) return;
        const card = document.querySelector('.ticket-qcard[data-q="' + qi + '"]');
        if (card) {
          window.MetroApp.$$(".ticket-anchor").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          card.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      });
    });

    // плавающая нижняя панель листания вопросов билета (мобильная)
    const mobPrev = window.MetroApp.el("mobTicketPrev");
    const mobNext = window.MetroApp.el("mobTicketNext");
    const mobPos = window.MetroApp.el("mobTicketPos");
    const cards = window.MetroApp.$$(".ticket-qcard");
    let mobCur = 0;
    function showCard(index) {
      if (!cards.length) return;
      mobCur = Math.max(0, Math.min(cards.length - 1, index));
      cards[mobCur].scrollIntoView({ block: "center", behavior: "smooth" });
      window.MetroApp.$$(".ticket-anchor").forEach((b) =>
        b.classList.toggle("active", parseInt(b.dataset.q, 10) === mobCur));
      if (mobPos) mobPos.textContent = (mobCur + 1) + " / " + cards.length;
      if (mobPrev) mobPrev.disabled = mobCur <= 0;
      if (mobNext) mobNext.textContent = mobCur >= cards.length - 1 ? "К началу ↑" : "Следующий вопрос →";
    }
    if (mobPrev) mobPrev.addEventListener("click", () => showCard(mobCur - 1));
    if (mobNext) mobNext.addEventListener("click", () => showCard(mobCur >= cards.length - 1 ? 0 : mobCur + 1));

    const fontMinus = window.MetroApp.el("ticketFontMinus");
    const fontPlus = window.MetroApp.el("ticketFontPlus");
    const fontPct = window.MetroApp.el("ticketScalePct");

    function setTicketFont(delta) {
      tab.ticketFont = Math.min(1.6, Math.max(0.8, (tab.ticketFont || 1) + delta));
      const scale = tab.ticketFont;
      const host = window.MetroApp.el("ticketQuestions");
      if (host) {
        host.style.setProperty("--ticket-scale", scale);
      }
      document.documentElement.style.setProperty("--ticket-scale", scale);
      if (fontPct) fontPct.textContent = Math.round(scale * 100) + "%";
      window.MetroApp.saveState();
    }

    if (fontMinus) fontMinus.addEventListener("click", () => setTicketFont(-0.1));
    if (fontPlus) fontPlus.addEventListener("click", () => setTicketFont(0.1));

    const toggleAnswers = window.MetroApp.el("ticketToggleAnswers");
    if (toggleAnswers) toggleAnswers.addEventListener("click", () => {
      tab.ticketSelfcheck = !tab.ticketSelfcheck;
      tab.ticketHiddenQ = {};
      window.MetroApp.saveState(); window.MetroApp.render();
    });

    window.MetroApp.$$(".ticket-qcard").forEach((card) => {
      card.addEventListener("click", () => {
        const qi = parseInt(card.dataset.q, 10);
        if (isNaN(qi)) return;
        const hidden = card.classList.toggle("answer-hidden");
        tab.ticketHiddenQ = tab.ticketHiddenQ || {};
        tab.ticketHiddenQ[qi] = hidden;
        const ind = card.querySelector(".tq-ind");
        if (ind) ind.textContent = hidden ? "▸" : "▾";
        window.MetroApp.saveState();
      });
    });
    if (window.MetroModules.tests && window.MetroModules.tests.bindTests) {
      window.MetroModules.tests.bindTests(tab);
    }
  }

  window.MetroModules.tickets = {
    init: function (appRef) {},
    renderTickets: renderTickets,
    renderTicketsList: renderTicketsList,
    renderTicketView: renderTicketView,
    renderAnswer: renderAnswer,
    bindTickets: bindTickets
  };

})();
