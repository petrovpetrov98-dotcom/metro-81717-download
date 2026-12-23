/* ============================================================
   Метро 81-717 · v2.0.4 — модуль «Тесты на класс» (web/tests.js)
   ============================================================ */
(function () {
  "use strict";

  window.MetroModules = window.MetroModules || {};

  let testsImportBusy = false;

  /* ---------- модальное окно пароля для добавления теста ---------- */
  function ensureTestsPwdModal() {
    let host = document.getElementById("testsPwdModalHost");
    if (!host) {
      host = document.createElement("div");
      host.id = "testsPwdModalHost";
      host.style.cssText =
        "position:fixed;inset:0;z-index:9999;display:none;align-items:center;" +
        "justify-content:center;padding:16px;box-sizing:border-box;" +
        "background:rgba(6,10,20,0.68);backdrop-filter:blur(4px);";
      host.innerHTML =
        '<div style="width:100%;max-width:400px;background:#111827;color:#e6edf3;' +
        'border:1px solid rgba(148,163,184,0.28);border-radius:14px;padding:22px 24px;' +
        'box-sizing:border-box;box-shadow:0 20px 50px rgba(0,0,0,0.5);">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">' +
        '<strong style="font-size:16px;">Пароль для добавления теста</strong>' +
        '<button type="button" id="testsPwdClose" style="background:none;border:none;color:#94a3b8;font-size:20px;cursor:pointer;">×</button>' +
        '</div>' +
        '<div style="display:flex;gap:8px;margin-bottom:8px;">' +
        '<input type="password" id="testsPwdInput" placeholder="Введите пароль" ' +
        'style="flex:1;padding:10px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);' +
        'background:#0b1220;color:#f8fafc;font-size:15px;outline:none;">' +
        '<button type="button" id="testsPwdToggle" class="btn ghost small">Показать</button>' +
        '</div>' +
        '<div id="testsPwdError" style="display:none;color:#f87171;font-size:13px;margin-bottom:10px;"></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">' +
        '<button type="button" id="testsPwdCancel" class="btn ghost small">Отмена</button>' +
        '<button type="button" id="testsPwdOk" class="btn primary small">ОК</button>' +
        '</div></div>';
      document.body.appendChild(host);
    } else {
      host.style.position = "fixed";
      host.style.inset = "0";
      host.style.zIndex = "9999";
      host.style.alignItems = "center";
      host.style.justifyContent = "center";
      host.style.padding = "16px";
      host.style.boxSizing = "border-box";
      host.style.background = "rgba(6,10,20,0.68)";
    }
    return host;
  }

  /* ---------- загрузка списка пользовательских тестов ---------- */
  async function loadClassTests(tab) {
    try {
      const data = await window.MetroApp.apiCall("class_tests_list");
      if (data && data.ok) {
        tab.classTests = data.tests || [];
        tab.classTestsLoaded = true;
        const unlocked = Boolean(data && data.unlocked);
        if (unlocked !== window.MetroApp.getTestsUnlocked()) {
          window.MetroApp.setTestsUnlocked(unlocked);
          window.MetroApp.render();
        }
      } else {
        tab.classTests = [];
        tab.classTestsLoaded = true;
        window.MetroApp.toast(data && data.message ? data.message : "Не удалось загрузить тесты", "err");
      }
    } catch (err) {
      tab.classTests = [];
      tab.classTestsLoaded = true;
      window.MetroApp.toast("Не удалось загрузить тесты: " + (err.message || err), "err");
    }
    if (window.MetroApp.activeTab() === tab && tab.section === "tickets" && tab.ticketsView === "tests") {
      window.MetroApp.render();
    }
  }

  /* ---------- экран списка пользовательских тестов (подвкладки классов) ---------- */
  function renderTestsView(tab) {
    window.__activeTicketsTab = tab;
    if (!tab.classTestsLoaded) {
      tab.classTestsLoaded = true;
      loadClassTests(tab);
    }
    const testClass = tab.testsClass || "3";
    const tests = (tab.classTests || []).filter(function (t) {
      const cls = String(t.classFilter || t.class || "3");
      return cls === testClass;
    });
    const classTabs = ["3", "2", "1"].map(function (c) {
      return '<button class="test-class-tab' + (testClass === c ? " active" : "") +
        '" data-test-class="' + c + '">' + c + " класс</button>";
    }).join("");
    return '<div class="view-inner tickets-view"><div class="tests-wrap">' +
      '<div class="tests-head">' +
        '<div><h1>Тесты на класс</h1><p>Тренировочные и экзаменационные тесты квалификации</p></div>' +
        '<button class="btn ghost small" id="testsBackToTickets">← К обычным билетам</button>' +
      '</div>' +
      '<div class="tests-toolbar">' +
        '<div class="seg test-class-tabs">' + classTabs + '</div>' +
        '<div class="tests-toolbar-actions">' +
          '<button class="btn ghost small" id="testsTemplateBtn">Скачать шаблон</button>' +
          '<button class="btn ghost small" id="testsImportBtn">Импортировать файл теста</button>' +
          '<button class="btn primary small" id="testsAddBtn">+ Добавить тест</button>' +
        '</div>' +
      '</div>' +
      '<input type="file" id="testsFileInput" accept=".json,.mtest" style="display:none">' +
      (tests.length ? '<div class="tests-list">' + tests.map(function (t) {
        const qCount = t.questions || t.count || t.question_count || 0;
        const desc = t.description ? '<p class="test-card-desc">' + window.MetroApp.esc(t.description) + '</p>' : '';
        return '<div class="test-card-modern">' +
          '<div class="test-card-info">' +
            '<div class="test-card-badges">' +
              '<span class="tc-class">' + window.MetroApp.esc(testClass) + ' класс</span>' +
              '<span class="test-count-pill">' + qCount + ' вопросов</span>' +
              (t.encrypted ? '<span class="test-lock-pill" title="Зашифрованный пакет">🔒 Защищён</span>' : '') +
            '</div>' +
            '<h3 class="test-title">' + window.MetroApp.esc(t.title) + '</h3>' +
            desc +
          '</div>' +
          '<div class="test-card-actions">' +
            '<button class="btn primary small test-start" data-id="' + window.MetroApp.esc(t.id) + '">Настроить и начать</button>' +
            '<button class="btn ghost small danger test-remove" data-id="' + window.MetroApp.esc(t.id) + '" title="Удалить тест">Удалить</button>' +
          '</div>' +
        '</div>';
      }).join("") + '</div>' : '<div class="empty"><h3>Для ' + testClass + '-го класса тестов пока нет</h3>' +
      '<p>Переключите вкладку класса или нажмите «+ Добавить тест», чтобы загрузить .json или .mtest файл.</p></div>') +
      '</div></div>';
  }

  /* ---------- дисклеймер ---------- */
  function testDisclaimer(test) {
    var d = test && test.disclaimer;
    return d ? String(d) :
      "Внимание: вопросы и ответы в тестах носят справочно-тренировочный характер и могут быть неактуальны. " +
      "Сверяйте спорные пункты с действующими редакциями ПТЭ, ИСИ, ИДП и местных инструкций.";
  }

  /* ---------- экран выбора билета/режима перед стартом ---------- */
  function renderTestStartView(tab, test) {
    const testId = test.id || "";
    const categories = test.categories || [];
    const selectedTicket = tab.testSelectedTicket || "__all__";
    const mode = tab.testMode || "train";
    const shuffle = tab.testShuffle !== false;

    const catOptions = [];
    categories.forEach(function (cat, ci) {
      const qCount = (cat.questions || []).length;
      catOptions.push({ cat: ci, name: cat.name || "Билет", count: qCount });
    });

    let selectedCat = selectedTicket;
    if (!selectedCat || selectedCat === "__all__") {
      selectedCat = "__all__";
    } else if (categories.findIndex(function (c) { return c.name === selectedCat || c.id === selectedCat; }) < 0) {
      selectedCat = "__all__";
    }

    const modeValue = tab.testMode || "train";
    const shuffleChecked = tab.testShuffle !== false;

    const totalQuestions = categories.reduce(function (sum, cat) {
      return sum + ((cat.questions || []).length);
    }, 0);

    return '<div class="view-inner tickets-view test-start-view">' +
      '<div class="test-start-head">' +
      '<button class="btn ghost small" id="testBackToList">← К списку тестов</button>' +
      '<div class="test-start-title">' + window.MetroApp.esc(test.title || "Тест") + '</div>' +
      '</div>' +
      '<div class="test-card test-setup-card">' +
      '<h2>Настройка прохождения</h2>' +
      '<div class="setup-row"><strong>Билет:</strong></div>' +
      '<div class="setup-row">' +
      '<select id="testSelectCategory" style="width:100%;padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--text);font-size:13px">' +
      '<option value="__all__"' + (selectedCat === "__all__" ? " selected" : "") + '>Все вопросы (' + totalQuestions + ')</option>' +
      categories.map(function (cat, ci) {
        const qCount = (cat.questions || []).length;
        return '<option value="' + ci + '"' + (selectedCat == ci ? " selected" : "") + '>' + window.MetroApp.esc(cat.name || "Билет") + " (" + qCount + ")</option>";
      }).join("") +
      '</select>' +
      '</div>' +
      '<div class="setup-row"><strong>Режим:</strong></div>' +
      '<div class="mode-btns">' +
      '<button class="mode-btn' + (modeValue === "train" ? " active" : "") + '" data-mode="train">Тренировка (сразу показывать ответ)</button>' +
      '<button class="mode-btn' + (modeValue === "exam" ? " active" : "") + '" data-mode="exam">Экзамен (как в ГИБДД)</button>' +
      '</div>' +
      '<div class="setup-row"><label style="display:flex;align-items:center;gap:8px;cursor:pointer">' +
      '<input type="checkbox" id="testShuffle" ' + (shuffleChecked ? "checked" : "") + ' style="accent-color:var(--accent)">' +
      '<span>Перемешивать вопросы и варианты ответов</span></label></div>' +
      '<div class="test-disclaimer">' + window.MetroApp.esc(testDisclaimer(test)) + '</div>' +
      '<div class="setup-actions">' +
      '<button class="btn primary" id="testStartBtn">Начать тест</button>' +
      '</div>' +
      '</div>' +
      '</div>';
  }

  /* ---------- экран прохождения теста ---------- */
  function renderTestTakeView(tab, test) {
    const qIndex = tab.testCurrentQ || 0;
    const questions = test.questions || [];
    if (qIndex >= questions.length) {
      return renderTestResultView(tab, test);
    }
    const q = questions[qIndex];
    const options = q.options || [];
    const selected = tab.testSelectedOption != null ? tab.testSelectedOption : -1;
    const answered = tab.testAnswered != null ? tab.testAnswered : false;
    const mode = tab.testMode || "train";
    const isCorrect = selected >= 0 ? selected === q.answer : null;
    const timeLeft = tab.testTimeLeft != null ? tab.testTimeLeft : 1200;
    const errors = tab.testErrors || 0;
    const maxErrors = tab.testMaxErrors || 2;
    const timerMins = Math.floor(timeLeft / 60);
    const timerSecs = timeLeft % 60;
    const pTiles = questions.map(function (_, pi) {
      const resCls = (tab.testResults && tab.testResults[pi] != null) ? (tab.testResults[pi] ? "ok" : "bad") : "neutral";
      const status = resCls + (pi === qIndex ? " test-pill-current" : "");
      return '<button class="test-pill test-pill-' + status + '" data-q="' + pi + '">' + (pi + 1) + '</button>';
    }).join("");
    return '<div class="view-inner tickets-view test-take-view">' +
      '<div class="test-take-header">' +
      '<button class="btn ghost small" id="testBackToList">← К списку тестов</button>' +
      '<div class="test-progress">' + (qIndex + 1) + " из " + questions.length + '</div>' +
      '<div class="test-timer">⏱ <span id="testTimer">' + String(timerMins).padStart(2, "0") + ":" + String(timerSecs).padStart(2, "0") +
      '</span> <span class="test-errors">Ошибки: ' + errors + " / " + maxErrors + '</span></div>' +
      '</div>' +
      '<div class="test-pills">' + pTiles + '</div>' +
      '<div class="test-card test-question-card">' +
      '<div class="test-q-num">Вопрос ' + (qIndex + 1) + " из " + questions.length + '</div>' +
      '<h2 class="test-q-title">' + window.MetroApp.esc(q.q || "Вопрос") + '</h2>' +
      '<div class="test-options-list">' +
      options.map(function (opt, oi) {
        const letter = String.fromCharCode(1040 + oi);
        let cls = "";
        let badge = "";
        if (answered) {
          if (oi === q.answer) {
            cls = "correct";
            if (mode === "train") {
              badge = '<span class="test-option-badge">✓ Правильный ответ</span>';
            }
          } else if (oi === selected) {
            cls = "wrong";
            badge = '<span class="test-option-badge">✗ Ваш ответ</span>';
          }
        }
        return '<button class="test-option ' + cls + '" data-o="' + oi + '" ' + (answered ? "disabled" : "") + '>' +
          letter + ". " + window.MetroApp.esc(opt) + badge + '</button>';
      }).join("") +
      '</div>' +
      (answered && q.note ? '<div class="test-note"><strong>Пояснение:</strong> ' + window.MetroApp.esc(q.note) + '</div>' : '') +
      (answered ? '<button class="btn primary test-next-btn" id="testNextQ">Следующий вопрос →</button>' : '') +
      '</div>' +
      '</div>';
  }

  /* ---------- экран результата ---------- */
  function renderTestResultView(tab, test) {
    if (window.MetroModules && window.MetroModules.ranks && test && test.id) {
      window.MetroModules.ranks.track("tests", test.id + ":" + Date.now());
    }
    const correct = tab.testCorrect || 0;
    const total = (test.questions || []).length;
    const errors = tab.testErrors || 0;
    const pct = total ? Math.round((correct / total) * 100) : 0;
    const passed = pct >= 70 && errors <= (tab.testMaxErrors || 2);
    const timeSpent = tab.testTimeSpent || 0;
    const timeMins = Math.floor(timeSpent / 60);
    const timeSecs = timeSpent % 60;
    const questions = test.questions || [];
    const review = questions.map(function (q, qi) {
      const userAns = (tab.testAnswers && tab.testAnswers[qi]) != null ? tab.testAnswers[qi] : -1;
      const isCorrect = userAns === q.answer;
      const letter = String.fromCharCode(1040 + (q.answer || 0));
      const userLetter = userAns >= 0 ? String.fromCharCode(1040 + userAns) : "—";
      return '<div class="test-review-item">' +
        '<div class="test-review-q">' + (qi + 1) + ". " + window.MetroApp.esc(q.q || "") + '</div>' +
        '<div class="test-review-ans"><span class="test-ans-label">Ваш:</span> ' + window.MetroApp.esc(userLetter) +
        ' <span class="test-ans-mark ' + (isCorrect ? "ok" : "bad") + '">' + (isCorrect ? "✓" : "✗") + '</span></div>' +
        '<div class="test-review-ans"><span class="test-ans-label">Правильно:</span> ' + letter +
        ' <span class="test-ans-mark ok">✓</span></div>' +
        (q.note ? '<div class="test-review-note"><strong>Пояснение:</strong> ' + window.MetroApp.esc(q.note) + '</div>' : '') +
        '</div>';
    }).join("");
    return '<div class="view-inner tickets-view test-take-view">' +
      '<div class="test-take-header">' +
      '<button class="btn ghost small" id="testBackToList">← К списку тестов</button>' +
      '</div>' +
      '<div class="test-card test-result-card" style="text-align:center">' +
      '<h2 class="test-result-status ' + (passed ? "passed" : "failed") + '">' +
      (passed ? "СДАНО" : "НЕ СДАНО") + '</h2>' +
      '<div class="test-score" style="font-size:32px;font-weight:700;color:var(--accent);margin:16px 0">' +
      correct + " из " + total + " (" + pct + "%)</div>" +
      '<div style="font-size:16px;color:var(--muted);margin-bottom:8px">' +
      'Ошибок: ' + errors + " &nbsp;|&nbsp; Время: " + timeMins + ":" + String(timeSecs).padStart(2, "0") + '</div>' +
      '<div class="test-review-section">' +
      '<h3>Разбор вопросов</h3>' +
      review +
      '</div>' +
      '<div class="test-disclaimer">' + window.MetroApp.esc(testDisclaimer(test)) + '</div>' +
      '<div class="setup-actions" style="margin-top:20px">' +
      '<button class="btn primary" id="testReviewErrors">Работа над ошибками</button>' +
      '<button class="btn ghost" id="testRestartBtn">Пройти заново</button>' +
      '<button class="btn ghost" id="testBackToList2">К билетам</button>' +
      '</div>' +
      '</div>' +
      '</div>';
  }

  /* ---------- открытие модального окна пароля ---------- */
  function openTestPasswordModal() {
    return new Promise((resolve) => {
      const host = ensureTestsPwdModal();
      const input = document.getElementById("testsPwdInput");
      const error = document.getElementById("testsPwdError");
      const okBtn = document.getElementById("testsPwdOk");
      const cancelBtn = document.getElementById("testsPwdCancel");
      const closeBtn = document.getElementById("testsPwdClose");
      const toggleBtn = document.getElementById("testsPwdToggle");

      host.style.display = "flex";
      input.type = "password";
      input.value = "";
      error.style.display = "none";
      if (toggleBtn) toggleBtn.textContent = "Показать";
      setTimeout(() => input.focus(), 10);

      function cleanup() {
        host.style.display = "none";
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        closeBtn.onclick = null;
        input.onkeydown = null;
        input.oninput = null;
        if (toggleBtn) toggleBtn.onclick = null;
      }

      if (toggleBtn) {
        toggleBtn.onclick = () => {
          if (input.type === "password") {
            input.type = "text";
            toggleBtn.textContent = "Скрыть";
          } else {
            input.type = "password";
            toggleBtn.textContent = "Показать";
          }
        };
      }

      input.oninput = () => {
        error.style.display = "none";
      };

      async function submit() {
        const pwd = (input.value || "").trim();
        const verify = await window.MetroApp.apiCall("class_tests_verify_password", { password: pwd });
        if (!verify || !verify.ok) {
          error.textContent = (verify && verify.error) || "Неверный пароль";
          error.style.display = "block";
          input.focus();
          return;
        }
        cleanup();
        resolve(pwd);
      }

      okBtn.onclick = submit;
      cancelBtn.onclick = () => { cleanup(); resolve(null); };
      closeBtn.onclick = () => { cleanup(); resolve(null); };
      input.onkeydown = (ev) => {
        if (ev.key === "Enter") { ev.preventDefault(); submit(); }
        if (ev.key === "Escape") { ev.preventDefault(); cleanup(); resolve(null); }
      };
    });
  }

  /* ---------- привязка обработчиков раздела «Тесты на класс» ---------- */
  function bindTests(tab) {
    const unlockBtn = window.MetroApp.el("testsUnlockBtn");
    if (unlockBtn) {
      unlockBtn.addEventListener("click", async () => {
        try {
          const res = await openTestPasswordModal();
          const pwd = typeof res === "string" ? res : (res && res.pwd);
          if (!pwd) return;
          if (res && typeof res.cleanup === "function") res.cleanup();
          window.MetroApp.setTestsUnlocked(true);
          localStorage.setItem("metro_tests_unlocked", "1");
          localStorage.setItem("metro_android_unlocked", "1");
          tab.ticketsView = "tests";
          tab.classTestsLoaded = false;
          tab.ticketOpen = null;
          tab.ticketSelfcheck = false;
          tab.ticketHiddenQ = {};
          tab.ticketFont = 1;
          tab.scrollTop = 0;
          window.MetroApp.saveState();
          window.MetroApp.render();
        } catch (err) {
          // отмена (Esc / «Отмена» / «×») — ничего не меняем
        }
      });
    }

    const importBtn = window.MetroApp.el("testsImportBtn");
    if (importBtn) {
      importBtn.addEventListener("click", async () => {
        if (testsImportBusy) return;
        testsImportBusy = true;
        try {
          const imported = await window.MetroApp.apiCall("class_tests_import_local");
          if (imported && imported.ok) {
            if (imported.imported > 0) {
              window.MetroApp.toast("Импортировано тестов: " + imported.imported, "ok");
            }
            tab.classTestsLoaded = false;
            window.MetroApp.render();
          } else if (imported && imported.cancelled) {
            // пользователь закрыл выбор файла
          } else {
            window.MetroApp.toast((imported && imported.message) || "Не удалось импортировать тест", "err");
          }
        } catch (err) {
          window.MetroApp.toast("Импорт тестов: " + (err.message || err), "err");
        } finally {
          testsImportBusy = false;
        }
      });
    }

    const backBtn = window.MetroApp.el("testsBackToTickets");
    if (backBtn) {
      backBtn.addEventListener("click", () => {
        if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
        tab.ticketsView = "tickets";
        tab.testStartTestId = null;
        tab.testStartTestData = null;
        tab.testOpenTest = null;
        tab.testOpenTestId = null;
        tab.ticketOpen = null;
        tab.scrollTop = 0;
        window.MetroApp.saveState();
        window.MetroApp.render();
      });
    }

    window.MetroApp.$$(".test-class-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab.testsClass = btn.dataset.testClass;
        tab.classTestsLoaded = false;
        tab.ticketOpen = null;
        tab.ticketSelfcheck = false;
        tab.ticketHiddenQ = {};
        tab.ticketFont = 1;
        tab.scrollTop = 0;
        window.MetroApp.saveState();
        window.MetroApp.render();
      });
    });

    window.MetroApp.$$(".test-start").forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        const res = await window.MetroApp.apiCall("class_tests_get", id);
        const data = (res && (res.test || res.data)) || res;
        if (!data || (res && res.ok === false)) { window.MetroApp.toast("Не удалось открыть тест", "err"); return; }
        data.id = id;
        tab.testStartTestId = id;
        tab.testStartTestData = data;
        tab.testSelectedTicket = "__all__";
        if (!tab.testMode) tab.testMode = "train";
        window.MetroApp.saveState();
        window.MetroApp.render();
      };
    });

    const b1 = window.MetroApp.el("testBackToList"), b2 = window.MetroApp.el("testBackToList2");
    [b1, b2].forEach((b) => {
      if (b) b.onclick = () => {
        if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
        tab.testStartTestId = null;
        tab.testStartTestData = null;
        tab.testOpenTest = null;
        tab.testOpenTestId = null;
        window.MetroApp.saveState();
        window.MetroApp.render();
      };
    });

    window.MetroApp.$$(".mode-btn").forEach((mb) => {
      mb.onclick = () => {
        tab.testMode = mb.dataset.mode || "train";
        window.MetroApp.$$(".mode-btn").forEach((x) => x.classList.toggle("active", x === mb));
        window.MetroApp.saveState();
      };
    });

    window.MetroApp.$$(".test-remove").forEach((btn) => {
      btn.addEventListener("click", () => {
        const testId = btn.dataset.id;
        if (!confirm("Удалить этот тест?")) return;
        window.MetroApp.apiCall("class_tests_remove", testId).then((result) => {
          if (result.ok) {
            tab.testStartTestId = null;
            tab.testStartTestData = null;
            if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
            window.MetroApp.toast("Тест удалён", "ok");
            loadClassTests(tab);
          } else {
            window.MetroApp.toast(result.message || "Ошибка удаления", "err");
          }
        });
      });
    });

    /* ---------- экран настройки теста ---------- */
    if (tab.testStartTestId) {
      const test = tab.testStartTestData || (tab.classTests || []).find(function (t) { return t.id === tab.testStartTestId; });
      if (!test) return;
      const testStartBtn = window.MetroApp.el("testStartBtn");
      if (testStartBtn) {
        testStartBtn.addEventListener("click", () => {
          const sel = document.getElementById("testSelectCategory");
          if (!sel) {
            window.MetroApp.toast("Выберите билет", "err");
            return;
          }
          const selectedCat = sel.value;
          tab.testSelectedTicket = selectedCat;
          const modeBtn = document.querySelector('.mode-btn.active');
          tab.testMode = modeBtn ? modeBtn.getAttribute("data-mode") : "train";
          const shuffleEl = document.getElementById("testShuffle");
          tab.testShuffle = shuffleEl ? shuffleEl.checked : true;
          tab.testCurrentQ = 0;
          tab.testCorrect = 0;
          tab.testErrors = 0;
          tab.testMaxErrors = 2;
          tab.testTimeLeft = 1200;
          tab.testTimeSpent = 0;
          tab.testSelectedOption = -1;
          tab.testAnswered = false;
          tab.testAnswers = [];
          tab.testResults = {};
          tab.testReviewMode = false;
          const cats = Array.isArray(test.categories) ? test.categories : [];
          let qs = [];
          if (selectedCat === "__all__") {
            cats.forEach((c) => { (c.questions || []).forEach((q) => qs.push(q)); });
            if (!qs.length) qs = (test.questions || []).slice();
          } else {
            const ci = parseInt(selectedCat, 10);
            qs = (!isNaN(ci) && cats[ci] && cats[ci].questions) ? cats[ci].questions.slice() : [];
          }
          if (tab.testShuffle) qs.sort(() => Math.random() - 0.5);
          tab.testOpenTest = Object.assign({}, test, { questions: qs });
          tab.testOpenTestId = test.id;
          tab.testStartTestId = null;
          tab.testStartTestData = null;
          window.MetroApp.saveState();
          window.MetroApp.render();
        });
      }
    }

    /* ---------- экран прохождения теста ---------- */
    if (tab.testOpenTest) {
      const test = tab.testOpenTest;
      const questions = test.questions || [];
      const qIndex = tab.testCurrentQ || 0;

      if (tab.testTimerId == null) {
        tab.testTimerId = setInterval(() => {
          if (!tab.testOpenTest) {
            clearInterval(tab.testTimerId);
            tab.testTimerId = null;
            return;
          }
          if (tab.testTimeLeft > 0) {
            tab.testTimeLeft -= 1;
            tab.testTimeSpent += 1;
            const t = tab.testTimeLeft;
            const mins = Math.floor(t / 60);
            const secs = t % 60;
            const timerEl = document.getElementById("testTimer");
            if (timerEl) timerEl.textContent = String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
            if (t <= 0) {
              clearInterval(tab.testTimerId);
              tab.testTimerId = null;
              window.MetroApp.render();
            }
          }
        }, 1000);
      }

      window.MetroApp.$$(".test-option").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (tab.testAnswered) return;
          const optIdx = parseInt(btn.dataset.o, 10);
          const q = questions[qIndex];
          if (!q) return;
          const correctIdx = q.answer;
          const isCorrect = optIdx === correctIdx;
          const mode = tab.testMode || "train";

          tab.testAnswers[qIndex] = optIdx;
          tab.testResults[qIndex] = isCorrect;
          tab.testSelectedOption = optIdx;
          tab.testAnswered = true;

          if (isCorrect) tab.testCorrect = (tab.testCorrect || 0) + 1;
          else tab.testErrors = (tab.testErrors || 0) + 1;

          if (mode === "exam") {
            const maxErrors = tab.testMaxErrors || 2;
            if (tab.testErrors > maxErrors) {
              if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
              tab.testOpenTestId = test.id;
              window.MetroApp.render();
              return;
            }
            const total = questions.length;
            let nextIdx = -1;
            for (let i = qIndex + 1; i < total; i++) {
              if (tab.testAnswers[i] == null) { nextIdx = i; break; }
            }
            if (nextIdx < 0) {
              for (let i = 0; i < qIndex; i++) {
                if (tab.testAnswers[i] == null) { nextIdx = i; break; }
              }
            }
            if (nextIdx >= 0) {
              tab.testCurrentQ = nextIdx;
              window.MetroApp.render();
              return;
            }
            if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
            tab.testOpenTestId = test.id;
            window.MetroApp.render();
            return;
          }

          window.MetroApp.render();
        });
      });

      const backToList = window.MetroApp.el("testBackToList");
      if (backToList) {
        backToList.addEventListener("click", () => {
          if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
          tab.testOpenTest = null;
          tab.testOpenTestId = null;
          tab.testCurrentQ = 0;
          tab.testCorrect = 0;
          tab.testErrors = 0;
          tab.testAnswers = [];
          tab.testResults = {};
          tab.testReviewMode = false;
          window.MetroApp.render();
        });
      }

      window.MetroApp.$$(".test-pill").forEach((pill) => {
        pill.onclick = () => {
          const idx = parseInt(pill.dataset.q, 10);
          if (isNaN(idx) || idx < 0 || idx >= questions.length) return;
          tab.testCurrentQ = idx;
          const prev = tab.testAnswers && tab.testAnswers[idx];
          tab.testSelectedOption = prev != null ? prev : -1;
          tab.testAnswered = prev != null;
          window.MetroApp.render();
        };
      });

      const nextQ = window.MetroApp.el("testNextQ");
      if (nextQ) {
        nextQ.addEventListener("click", () => {
          tab.testCurrentQ = (tab.testCurrentQ || 0) + 1;
          tab.testSelectedOption = -1;
          tab.testAnswered = false;
          window.MetroApp.render();
        });
      }

      const reviewErrBtn = window.MetroApp.el("testReviewErrors");
      if (reviewErrBtn) {
        reviewErrBtn.addEventListener("click", () => {
          const wrongQs = questions.filter((q, qi) => (tab.testAnswers && tab.testAnswers[qi]) !== q.answer);
          if (!wrongQs.length) {
            window.MetroApp.toast("Ошибок нет — все ответы верные!", "ok");
            return;
          }
          if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
          tab.testOpenTest = Object.assign({}, test, { questions: wrongQs });
          tab.testCurrentQ = 0;
          tab.testCorrect = 0;
          tab.testErrors = 0;
          tab.testMaxErrors = wrongQs.length;
          tab.testTimeLeft = wrongQs.length * 60;
          tab.testTimeSpent = 0;
          tab.testSelectedOption = -1;
          tab.testAnswered = false;
          tab.testAnswers = [];
          tab.testResults = {};
          tab.testMode = "train";
          window.MetroApp.saveState();
          window.MetroApp.render();
        });
      }

      const restartBtn = window.MetroApp.el("testRestartBtn");
      if (restartBtn) {
        restartBtn.addEventListener("click", () => {
          if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
          const qs = questions.slice();
          if (tab.testShuffle) qs.sort(() => Math.random() - 0.5);
          tab.testOpenTest = Object.assign({}, test, { questions: qs });
          tab.testCurrentQ = 0;
          tab.testCorrect = 0;
          tab.testErrors = 0;
          tab.testTimeLeft = 1200;
          tab.testTimeSpent = 0;
          tab.testSelectedOption = -1;
          tab.testAnswered = false;
          tab.testAnswers = [];
          tab.testResults = {};
          window.MetroApp.saveState();
          window.MetroApp.render();
        });
      }

      const backToList2 = window.MetroApp.el("testBackToList2");
      if (backToList2) {
        backToList2.addEventListener("click", () => {
          if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
          tab.testOpenTest = null;
          tab.testOpenTestId = null;
          tab.testCurrentQ = 0;
          tab.testCorrect = 0;
          tab.testErrors = 0;
          tab.testAnswers = [];
          tab.testResults = {};
          tab.testReviewMode = false;
          window.MetroApp.render();
        });
      }

      function testKeyHandler(e) {
        if (!tab.testOpenTest) return;
        if (e.key >= "1" && e.key <= "4") {
          e.preventDefault();
          const optIdx = parseInt(e.key, 10) - 1;
          const btn = document.querySelector('.test-option[data-o="' + optIdx + '"]');
          if (btn && !btn.disabled) btn.click();
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          const nextBtn = document.getElementById("testNextQ");
          if (nextBtn && !nextBtn.disabled) nextBtn.click();
        } else if (e.key === "Escape") {
          e.preventDefault();
          backToList.click();
        }
      }
      document.addEventListener("keydown", testKeyHandler);
      tab._testKeyHandler = testKeyHandler;
    }
  }

  /* Экспорт модуля */
  window.MetroModules.tests = {
    init: function (appRef) {
      // Инициализация состояния разблокировки из bootstrap
      if (appRef && appRef.getTestsUnlocked !== undefined) {
        // testsUnlocked synchronised via window.MetroApp.getTestsUnlocked/setTestsUnlocked
      }
    },
    loadClassTests: loadClassTests,
    renderTestsView: renderTestsView,
    renderTestStartView: renderTestStartView,
    renderTestTakeView: renderTestTakeView,
    renderTestResultView: renderTestResultView,
    testDisclaimer: testDisclaimer,
    openTestPasswordModal: openTestPasswordModal,
    bindTests: bindTests
  };

})();
