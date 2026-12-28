/* ============================================================
   Метро 81-717 · v2.0.45 — модуль «Тесты на класс» (web/tests.js)
   Компактный современный интерфейс: карточки, настройка,
   прохождение с клавиатуры, разбор ошибок.
   ============================================================ */
(function () {
  "use strict";

  window.MetroModules = window.MetroModules || {};

  let testsImportBusy = false;
  const BEST_KEY = "metro_tests_best_v1";

  const ICON_TRASH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
  const ICON_PLUS = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  const ICON_BACK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';

  const EXAM_WARNING_HTML = '<div class="exam-warning" role="alert">' +
    '<div class="exam-warning-icon" aria-hidden="true">⚠️</div>' +
    '<div class="exam-warning-body">' +
      '<div class="exam-warning-title">ВНИМАНИЕ! БИЛЕТЫ И ТЕСТЫ МОГУТ БЫТЬ НЕАКТУАЛЬНЫ</div>' +
      '<p class="exam-warning-text">Все билеты и тестовые вопросы носят исключительно справочно-ознакомительный характер. В связи с регулярными изменениями в ПТЭ, ИСИ, ИДП, приказах и местных инструкциях формулировки вопросов и правильные ответы могут устаревать. Всегда сверяйтесь с действующей нормативной документацией!</p>' +
    '</div></div>';

  function esc(v) { return window.MetroApp.esc(v); }

  function pluralQuestions(n) {
    const a = n % 10, b = n % 100;
    if (a === 1 && b !== 11) return n + " вопрос";
    if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return n + " вопроса";
    return n + " вопросов";
  }

  /* ---------- лучший результат ---------- */
  function builtinTests() {
    return (typeof window !== "undefined" && window.__BUILTIN_CLASS_TESTS__) || {};
  }
  function builtinMeta(id, t) {
    const qs = (t && t.questions) || [];
    let cls = String((t && t.class) || "");
    if (!cls) { const m = String(id).match(/_(\d)(?:_|$)/); cls = m ? m[1] : "3"; }
    return {
      id: id,
      title: (t && t.title) || id,
      subtitle: (t && t.subtitle) || "",
      description: (t && t.description) || "",
      class: cls,
      classFilter: cls,
      questions: qs.length,
      question_count: qs.length,
      count: qs.length,
      encrypted: false
    };
  }

  function loadBestAll() {
    try {
      const raw = localStorage.getItem(BEST_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === "object" ? obj : {};
    } catch (e) { return {}; }
  }
  function getBest(testId) {
    const all = loadBestAll();
    return all[String(testId || "")] || null;
  }
  function saveBest(testId, pct, correct, total) {
    if (!testId) return;
    const all = loadBestAll();
    const id = String(testId);
    const prev = all[id];
    const entry = {
      pct: Math.round(pct),
      correct: correct,
      total: total,
      date: Date.now(),
      attempts: (prev && prev.attempts ? prev.attempts : 0) + 1,
    };
    // Храним лучший процент, но считаем все попытки.
    if (prev && prev.pct > entry.pct) {
      entry.pct = prev.pct;
      entry.correct = prev.correct;
      entry.total = prev.total;
      entry.date = prev.date;
    }
    all[id] = entry;
    try { localStorage.setItem(BEST_KEY, JSON.stringify(all)); } catch (e) {}
  }

  /* ---------- модальное окно пароля для добавления теста ---------- */
  function ensureTestsPwdModal() {
    let host = document.getElementById("testsPwdModalHost");
    if (!host) {
      host = document.createElement("div");
      host.id = "testsPwdModalHost";
      host.className = "t2-modal-host";
      host.style.display = "none";
      host.innerHTML =
        '<div class="t2-modal">' +
        '<div class="t2-modal-head"><strong>Пароль для добавления теста</strong>' +
        '<button type="button" id="testsPwdClose" class="t2-modal-x">×</button></div>' +
        '<div class="t2-pwd-row">' +
        '<input type="password" id="testsPwdInput" placeholder="Введите пароль">' +
        '<button type="button" id="testsPwdToggle" class="btn ghost small">Показать</button>' +
        '</div>' +
        '<div id="testsPwdError" class="t2-modal-error" style="display:none"></div>' +
        '<div class="t2-modal-actions">' +
        '<button type="button" id="testsPwdCancel" class="btn ghost small">Отмена</button>' +
        '<button type="button" id="testsPwdOk" class="btn primary small">ОК</button>' +
        '</div></div>';
      document.body.appendChild(host);
    }
    return host;
  }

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

      input.oninput = () => { error.style.display = "none"; };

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

  /* ---------- модальные окна раздела тестов (добавление/подтверждение) ---------- */
  function closeT2Modal(host) {
    if (!host) return;
    host.style.display = "none";
    host.innerHTML = "";
  }
  function openT2Modal(innerHtml) {
    let host = document.getElementById("t2ModalHost");
    if (!host) {
      host = document.createElement("div");
      host.id = "t2ModalHost";
      host.className = "t2-modal-host";
      document.body.appendChild(host);
    }
    host.innerHTML = '<div class="t2-modal">' + innerHtml + "</div>";
    host.style.display = "flex";
    host.onclick = (ev) => { if (ev.target === host) closeT2Modal(host); };
    return host;
  }
  function askConfirm(title, text, okLabel) {
    return new Promise((resolve) => {
      const host = openT2Modal(
        '<div class="t2-modal-head"><strong>' + esc(title) + '</strong>' +
        '<button type="button" class="t2-modal-x" data-t2="cancel">×</button></div>' +
        '<p class="t2-modal-text">' + esc(text) + '</p>' +
        '<div class="t2-modal-actions">' +
        '<button type="button" class="btn ghost small" data-t2="cancel">Отмена</button>' +
        '<button type="button" class="btn small t2-btn-danger" data-t2="ok">' + esc(okLabel || "Удалить") + '</button>' +
        '</div>'
      );
      host.querySelectorAll('[data-t2="cancel"]').forEach((b) => {
        b.onclick = () => { closeT2Modal(host); resolve(false); };
      });
      const ok = host.querySelector('[data-t2="ok"]');
      if (ok) ok.onclick = () => { closeT2Modal(host); resolve(true); };
    });
  }

  function buildTemplate() {
    return {
      title: "Новый тест (3 класс)",
      class: "3",
      description: "Тренировочный тест по устройству и управлению электропоездом 81-717",
      disclaimer: "Внимание: вопросы и ответы носят справочно-тренировочный характер.",
      categories: [
        {
          name: "Билет 1",
          questions: [
            {
              q: "Текст вопроса?",
              options: ["Вариант 1", "Вариант 2", "Вариант 3", "Вариант 4"],
              answer: 0,
              note: "Пояснение к правильному ответу (необязательно)"
            }
          ]
        }
      ]
    };
  }

  function downloadTemplate() {
    try {
      const json = JSON.stringify(buildTemplate(), null, 2);
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "shablon_testa_metro.json";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 500);
      window.MetroApp.toast("Шаблон теста скачан", "ok");
    } catch (e) {
      window.MetroApp.toast("Не удалось скачать шаблон: " + (e.message || e), "err");
    }
  }

  function openAddTestModal(tab) {
    const host = openT2Modal(
      '<div class="t2-modal-head"><strong>Добавить тест</strong>' +
      '<button type="button" class="t2-modal-x" data-t2="close">×</button></div>' +
      '<p class="t2-modal-text">Загрузите файл теста в формате <b>.json</b> или защищённый <b>.mtest</b>. ' +
      'Если готового файла нет — скачайте шаблон, заполните вопросы и сохраните как .json.</p>' +
      '<div class="t2-modal-actions t2-modal-actions-split">' +
      '<button type="button" class="btn ghost small" id="testsTemplateBtn">Скачать шаблон</button>' +
      '<div class="t2-modal-actions">' +
      '<button type="button" class="btn ghost small" data-t2="close">Отмена</button>' +
      '<button type="button" class="btn primary small" id="testsPickFileBtn">Выбрать файл…</button>' +
      '</div></div>' +
      '<input type="file" id="testsFileInput" accept=".json,.mtest,application/json" style="display:none">'
    );
    host.querySelectorAll('[data-t2="close"]').forEach((b) => {
      b.onclick = () => closeT2Modal(host);
    });
    const tpl = host.querySelector("#testsTemplateBtn");
    if (tpl) tpl.onclick = downloadTemplate;
    const input = host.querySelector("#testsFileInput");
    const pick = host.querySelector("#testsPickFileBtn");
    if (pick && input) pick.onclick = () => input.click();
    if (input) {
      input.onchange = async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        if (testsImportBusy) return;
        testsImportBusy = true;
        try {
          const b64 = await new Promise((resolve, reject) => {
            const fr = new FileReader();
            fr.onload = () => {
              const s = String(fr.result || "");
              const i = s.indexOf(",");
              resolve(i >= 0 ? s.slice(i + 1) : s);
            };
            fr.onerror = () => reject(new Error("не удалось прочитать файл"));
            fr.readAsDataURL(file);
          });
          const res = await window.MetroApp.apiCall("class_tests_import_file", { name: file.name, data: b64 });
          if (res && res.ok) {
            closeT2Modal(host);
            window.MetroApp.toast("Тест добавлен: " + (res.title || file.name), "ok");
            tab.classTestsLoaded = false;
            tab.ticketsView = "tests";
            window.MetroApp.render();
          } else {
            window.MetroApp.toast((res && res.message) || "Не удалось добавить тест", "err");
          }
        } catch (err) {
          window.MetroApp.toast("Не удалось добавить тест: " + (err.message || err), "err");
        } finally {
          testsImportBusy = false;
        }
      };
    }
  }

  /* ---------- загрузка списка пользовательских тестов ---------- */
  async function loadClassTests(tab) {
    try {
      const data = await window.MetroApp.apiCall("class_tests_list");
      if (data && data.ok) {
        const unlocked = Boolean(data && data.unlocked);
        const bt = unlocked ? builtinTests() : {};
        const builtinIds = Object.keys(bt);
        const list = (data.tests || []).filter(function (x) {
          return builtinIds.indexOf(String(x.id)) < 0;
        });
        if (unlocked) {
          builtinIds.forEach(function (id) { list.push(builtinMeta(id, bt[id])); });
        }
        tab.classTests = list;
        tab.classTestsLoaded = true;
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

  /* ---------- экран списка пользовательских тестов ---------- */
  function renderTestsView(tab) {
    window.__activeTicketsTab = tab;
    if (!tab.classTestsLoaded) {
      tab.classTestsLoaded = true;
      loadClassTests(tab);
    }
    const testClass = tab.testsClass || "3";
    const allTests = tab.classTests || [];
    const tests = allTests.filter(function (t) {
      const cls = String(t.classFilter || t.class || "3");
      return cls === testClass;
    });
    const classTabs = ["3", "2", "1"].map(function (c) {
      const count = allTests.filter(function (t) {
        return String(t.classFilter || t.class || "3") === c;
      }).length;
      return '<button class="test-class-tab' + (testClass === c ? " active" : "") +
        '" data-test-class="' + c + '">' + c + ' класс<i>' + count + '</i></button>';
    }).join("");
    const cards = tests.length ? tests.map(function (t) {
      const qCount = t.questions || t.count || t.question_count || 0;
      const best = getBest(t.id);
      const desc = t.description ? '<p class="t2-card-desc">' + esc(t.description) + '</p>' : '';
      const bestHtml = best
        ? '<div class="t2-best" title="Лучший результат"><span class="t2-best-val">' + best.pct + '%</span>' +
          '<span class="t2-best-cap">лучший</span>' +
          '<div class="t2-best-bar"><i style="width:' + Math.max(0, Math.min(100, best.pct)) + '%"></i></div></div>'
        : '<div class="t2-best t2-best-empty">Ещё не проходился</div>';
      return '<article class="t2-card" data-test-id="' + esc(t.id) + '">' +
        '<div class="t2-card-main">' +
          '<div class="t2-badges">' +
            '<span class="t2-badge t2-badge-class">' + esc(testClass) + ' класс</span>' +
            '<span class="t2-badge">' + pluralQuestions(qCount) + '</span>' +
            (t.encrypted ? '<span class="t2-badge t2-badge-lock">🔒 защищён</span>' : '') +
          '</div>' +
          '<h3 class="t2-card-title">' + esc(t.title) + '</h3>' +
          desc +
        '</div>' +
        '<div class="t2-card-side">' +
          bestHtml +
          '<div class="t2-card-actions">' +
            '<button class="t2-start test-start" data-id="' + esc(t.id) + '">Начать</button>' +
            '<button class="t2-del test-remove" data-id="' + esc(t.id) + '" title="Удалить тест" aria-label="Удалить тест">' + ICON_TRASH + '</button>' +
          '</div>' +
        '</div>' +
        '</article>';
    }).join("") : '<div class="t2-empty"><h3>Для ' + testClass + '-го класса тестов пока нет</h3>' +
      '<p>Переключите класс. Встроенные тесты отображаются сразу после ввода пин-кода.</p></div>';

    return '<div class="view-inner tickets-view t2-page">' +
      '<div class="t2-head">' +
        '<div class="t2-head-left">' +
          '<button class="t2-back" id="testsBackToTickets">' + ICON_BACK + '<span>К билетам</span></button>' +
          '<div class="t2-head-title"><h1>Тесты на класс</h1>' +
          '<p>Тренировка и экзамен по квалификации машиниста</p></div>' +
        '</div>' +
        '<div class="t2-head-right">' +
          '<div class="t2-seg test-class-tabs" role="tablist">' + classTabs + '</div>' +
          '<button class="t2-add" id="testsAddBtn">' + ICON_PLUS + '<span>Добавить тест</span></button>' +
        '</div>' +
      '</div>' +
      EXAM_WARNING_HTML +
      (tests.length ? '<div class="t2-list">' + cards + '</div>' : cards) +
      '</div>';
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
    const categories = test.categories || [];
    const selectedTicket = tab.testSelectedTicket || "__all__";
    const modeValue = tab.testMode || "train";
    const shuffleChecked = tab.testShuffle !== false;

    let selectedCat = selectedTicket;
    if (!selectedCat || selectedCat === "__all__") {
      selectedCat = "__all__";
    } else if (categories[String(selectedCat)] == null &&
               categories.findIndex(function (c) { return c && (c.name === selectedCat || c.id === selectedCat); }) < 0) {
      selectedCat = "__all__";
    }

    const totalQuestions = categories.reduce(function (sum, cat) {
      return sum + ((cat.questions || []).length);
    }, 0) || (test.questions || []).length;

    const catOptions = '<option value="__all__"' + (selectedCat === "__all__" ? " selected" : "") + '>Все вопросы (' + totalQuestions + ')</option>' +
      categories.map(function (cat, ci) {
        const qCount = (cat.questions || []).length;
        return '<option value="' + ci + '"' + (String(selectedCat) === String(ci) ? " selected" : "") + '>' +
          esc(cat.name || "Билет") + " (" + qCount + ")</option>";
      }).join("");

    return '<div class="view-inner tickets-view t2-page t2-setup-page">' +
      EXAM_WARNING_HTML +
      '<div class="t2-setup-top"><button class="t2-back" id="testBackToList">' + ICON_BACK + '<span>К списку тестов</span></button></div>' +
      '<div class="t2-setup-card">' +
        '<div class="t2-setup-head">' +
          '<h2>Настройка прохождения</h2>' +
          '<p>' + esc(test.title || "Тест") + '</p>' +
        '</div>' +
        '<div class="t2-field">' +
          '<label for="testSelectCategory">Билет или диапазон</label>' +
          '<select id="testSelectCategory">' + catOptions + '</select>' +
        '</div>' +
        '<div class="t2-field">' +
          '<label>Режим</label>' +
          '<div class="t2-modes">' +
            '<button type="button" class="t2-mode' + (modeValue === "train" ? " active" : "") + '" data-mode="train">' +
              '<span class="t2-mode-dot"></span>' +
              '<strong>Тренировка</strong>' +
              '<span>Сразу показывать правильный ответ и пояснение</span>' +
            '</button>' +
            '<button type="button" class="t2-mode' + (modeValue === "exam" ? " active" : "") + '" data-mode="exam">' +
              '<span class="t2-mode-dot"></span>' +
              '<strong>Экзамен (как в ГИБДД)</strong>' +
              '<span>Без подсказок, итоговый разбор в конце</span>' +
            '</button>' +
          '</div>' +
        '</div>' +
        '<label class="t2-toggle-row" for="testShuffle">' +
          '<span class="t2-toggle-label">Перемешивать вопросы и варианты ответов</span>' +
          '<input type="checkbox" id="testShuffle"' + (shuffleChecked ? " checked" : "") + '>' +
          '<span class="t2-toggle"></span>' +
        '</label>' +
        '<button class="t2-start-big" id="testStartBtn">Начать тест</button>' +
        '<p class="t2-fineprint">' + esc(testDisclaimer(test)) + '</p>' +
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
    const timeLeft = tab.testTimeLeft != null ? tab.testTimeLeft : 1200;
    const errors = tab.testErrors || 0;
    const maxErrors = tab.testMaxErrors || 2;
    const timerMins = Math.floor(timeLeft / 60);
    const timerSecs = timeLeft % 60;
    const pTiles = questions.map(function (_, pi) {
      const resCls = (tab.testResults && tab.testResults[pi] != null) ? (tab.testResults[pi] ? "ok" : "bad") : "neutral";
      const status = resCls + (pi === qIndex ? " current" : "");
      return '<button class="test-pill t2-pill-' + status + '" data-q="' + pi + '">' + (pi + 1) + '</button>';
    }).join("");
    const progress = questions.length ? Math.round((qIndex / questions.length) * 100) : 0;
    const isLast = qIndex >= questions.length - 1;
    return '<div class="view-inner tickets-view t2-page test-take-view">' +
      '<div class="t2-take-top">' +
        '<button class="t2-back" id="testBackToList">' + ICON_BACK + '<span>К списку тестов</span></button>' +
        '<div class="t2-take-info">' +
          '<span class="t2-take-qnum">Вопрос ' + (qIndex + 1) + ' из ' + questions.length + '</span>' +
          '<span class="t2-timer">⏱ <span id="testTimer">' + String(timerMins).padStart(2, "0") + ':' + String(timerSecs).padStart(2, "0") + '</span></span>' +
          '<span class="t2-errs">Ошибки: ' + errors + ' / ' + maxErrors + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="t2-progress"><i style="width:' + progress + '%"></i></div>' +
      '<div class="t2-pills">' + pTiles + '</div>' +
      '<div class="t2-question-card">' +
        '<div class="t2-q-head"><span class="t2-q-num">Вопрос ' + (qIndex + 1) + '</span>' +
        '<span class="t2-q-mode">' + (mode === "exam" ? "Экзамен" : "Тренировка") + '</span></div>' +
        '<h2 class="t2-q-title">' + esc(q.q || "Вопрос") + '</h2>' +
        '<div class="t2-options">' +
        options.map(function (opt, oi) {
          let cls = "";
          let badge = "";
          const showResult = answered && mode === "train";
          if (showResult) {
            if (oi === q.answer) {
              cls = " correct";
              badge = '<span class="t2-opt-badge">✓ Правильный ответ</span>';
            } else if (oi === selected) {
              cls = " wrong";
              badge = '<span class="t2-opt-badge">✗ Ваш ответ</span>';
            }
          } else if (answered && oi === selected) {
            cls = " chosen";
          }
          return '<button class="test-option t2-option' + cls + '" data-o="' + oi + '"' + (answered ? " disabled" : "") + '>' +
            '<span class="t2-opt-key">' + (oi + 1) + '</span>' +
            '<span class="t2-opt-text">' + esc(opt) + '</span>' + badge + '</button>';
        }).join("") +
        '</div>' +
        (answered && mode === "train" && q.note ? '<div class="t2-note"><strong>Пояснение:</strong> ' + esc(q.note) + '</div>' : '') +
        (answered && mode === "train"
          ? '<div class="t2-q-foot"><span class="t2-hint">Enter / → — далее</span>' +
            '<button class="btn primary t2-next-btn" id="testNextQ">' + (isLast ? "Завершить тест →" : "Следующий вопрос →") + '</button></div>'
          : '') +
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
      const correctText = (q.options && q.options[q.answer]) ? q.options[q.answer] : "";
      const userText = (userAns >= 0 && q.options && q.options[userAns]) ? q.options[userAns] : "— нет ответа —";
      return '<div class="t2-review-item' + (isCorrect ? " ok" : " bad") + '">' +
        '<div class="t2-review-q"><span class="t2-review-n">' + (qi + 1) + '</span>' + esc(q.q || "") + '</div>' +
        '<div class="t2-review-row"><span class="t2-review-label">Ваш ответ:</span><span>' + esc(userText) + '</span>' +
        '<span class="t2-mark ' + (isCorrect ? "ok" : "bad") + '">' + (isCorrect ? "✓" : "✗") + '</span></div>' +
        (!isCorrect ? '<div class="t2-review-row"><span class="t2-review-label">Правильно:</span><span>' + esc(correctText) + '</span><span class="t2-mark ok">✓</span></div>' : '') +
        (q.note ? '<div class="t2-review-note"><strong>Пояснение:</strong> ' + esc(q.note) + '</div>' : '') +
        '</div>';
    }).join("");
    return '<div class="view-inner tickets-view t2-page test-take-view">' +
      '<div class="t2-take-top">' +
        '<button class="t2-back" id="testBackToList">' + ICON_BACK + '<span>К списку тестов</span></button>' +
      '</div>' +
      '<div class="t2-result-card">' +
        '<div class="t2-result-status ' + (passed ? "passed" : "failed") + '">' + (passed ? "СДАНО" : "НЕ СДАНО") + '</div>' +
        '<div class="t2-result-score">' + correct + ' <span>из ' + total + '</span></div>' +
        '<div class="t2-result-bar"><i class="' + (passed ? "ok" : "bad") + '" style="width:' + pct + '%"></i></div>' +
        '<div class="t2-result-meta"><span>Правильно: <b>' + pct + '%</b></span><span>Ошибок: <b>' + errors + '</b></span>' +
        '<span>Время: <b>' + timeMins + ':' + String(timeSecs).padStart(2, "0") + '</b></span></div>' +
        '<div class="t2-result-actions">' +
          '<button class="btn primary" id="testReviewErrors">Работа над ошибками</button>' +
          '<button class="btn ghost" id="testRestartBtn">Пройти заново</button>' +
          '<button class="btn ghost" id="testBackToList2">К списку тестов</button>' +
        '</div>' +
      '</div>' +
      '<div class="t2-review">' +
        '<h3>Разбор вопросов</h3>' +
        review +
      '</div>' +
      '<p class="t2-fineprint t2-fineprint-center">' + esc(testDisclaimer(test)) + '</p>' +
      '</div>';
  }

  /* ---------- утилиты старта теста ---------- */
  function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function prepareQuestion(q, shuffleOptions) {
    const copy = Object.assign({}, q);
    const options = Array.isArray(q.options) ? q.options.slice() : [];
    let answer = typeof q.answer === "number" ? q.answer : 0;
    if (shuffleOptions && options.length > 1) {
      const order = options.map(function (_, i) { return i; });
      shuffleArray(order);
      copy.options = order.map(function (i) { return options[i]; });
      copy.answer = order.indexOf(answer);
    } else {
      copy.options = options;
      copy.answer = answer;
    }
    return copy;
  }
  function collectQuestions(test, selectedCat, shuffle) {
    const cats = Array.isArray(test.categories) ? test.categories : [];
    let qs = [];
    if (selectedCat === "__all__" || selectedCat == null) {
      cats.forEach(function (c) { (c.questions || []).forEach(function (q) { qs.push(q); }); });
      if (!qs.length) qs = (test.questions || []).slice();
    } else {
      const ci = parseInt(selectedCat, 10);
      qs = (!isNaN(ci) && cats[ci] && cats[ci].questions) ? cats[ci].questions.slice() : [];
    }
    let out = qs.map(function (q) { return prepareQuestion(q, !!shuffle); });
    if (shuffle) shuffleArray(out);
    return out;
  }
  function resetRunState(tab) {
    tab.testCurrentQ = 0;
    tab.testCorrect = 0;
    tab.testErrors = 0;
    tab.testTimeLeft = 1200;
    tab.testTimeSpent = 0;
    tab.testSelectedOption = -1;
    tab.testAnswered = false;
    tab.testAnswers = [];
    tab.testResults = {};
    tab.testReviewMode = false;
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
        tab.ticketOpen = null;
        tab.ticketSelfcheck = false;
        tab.ticketHiddenQ = {};
        tab.ticketFont = 1;
        tab.scrollTop = 0;
        window.MetroApp.saveState();
        window.MetroApp.render();
      });
    });

    const addBtn = window.MetroApp.el("testsAddBtn");
    if (addBtn) addBtn.addEventListener("click", () => openAddTestModal(tab));

    window.MetroApp.$$(".test-start").forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        btn.disabled = true;
        try {
          let data = builtinTests()[id] || null;
          if (!data) {
            let res = null;
            try { res = await window.MetroApp.apiCall("class_tests_get", id); } catch (e) { res = null; }
            data = (res && (res.test || res.data)) || res;
            if (data && res && res.ok === false) data = null;
          }
          if (!data) { window.MetroApp.toast("Не удалось открыть тест", "err"); return; }
          data.id = id;
          tab.testStartTestId = id;
          tab.testStartTestData = data;
          tab.testSelectedTicket = "__all__";
          if (!tab.testMode) tab.testMode = "train";
          tab.scrollTop = 0;
          window.MetroApp.saveState();
          window.MetroApp.render();
        } finally {
          btn.disabled = false;
        }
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
        tab.scrollTop = 0;
        window.MetroApp.saveState();
        window.MetroApp.render();
      };
    });

    window.MetroApp.$$(".t2-mode").forEach((mb) => {
      mb.onclick = () => {
        tab.testMode = mb.dataset.mode || "train";
        window.MetroApp.$$(".t2-mode").forEach((x) => x.classList.toggle("active", x === mb));
        window.MetroApp.saveState();
      };
    });
    const selCat = window.MetroApp.el("testSelectCategory");
    if (selCat) selCat.onchange = () => {
      tab.testSelectedTicket = selCat.value;
      window.MetroApp.saveState();
    };
    const shuffleEl = window.MetroApp.el("testShuffle");
    if (shuffleEl) shuffleEl.onchange = () => {
      tab.testShuffle = !!shuffleEl.checked;
      window.MetroApp.saveState();
    };

    window.MetroApp.$$(".test-remove").forEach((btn) => {
      btn.onclick = async () => {
        const testId = btn.dataset.id;
        const card = btn.closest(".t2-card");
        const titleNode = card ? card.querySelector(".t2-card-title") : null;
        const title = titleNode ? titleNode.textContent : "этот тест";
        const ok = await askConfirm("Удалить тест?", "Тест «" + title + "» будет удалён без возможности восстановления.", "Удалить");
        if (!ok) return;
        try {
          const result = await window.MetroApp.apiCall("class_tests_remove", testId);
          if (result && result.ok) {
            tab.testStartTestId = null;
            tab.testStartTestData = null;
            if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
            window.MetroApp.toast("Тест удалён", "ok");
            loadClassTests(tab);
          } else {
            window.MetroApp.toast((result && result.message) || "Ошибка удаления", "err");
          }
        } catch (err) {
          window.MetroApp.toast("Ошибка удаления: " + (err.message || err), "err");
        }
      };
    });

    /* ---------- экран настройки теста ---------- */
    if (tab.testStartTestId) {
      const test = tab.testStartTestData || (tab.classTests || []).find(function (t) { return t.id === tab.testStartTestId; });
      if (!test) return;
      const testStartBtn = window.MetroApp.el("testStartBtn");
      if (testStartBtn) {
        testStartBtn.addEventListener("click", () => {
          const sel = document.getElementById("testSelectCategory");
          if (!sel) { window.MetroApp.toast("Выберите билет", "err"); return; }
          const selectedCat = sel.value;
          tab.testSelectedTicket = selectedCat;
          const modeBtn = document.querySelector(".t2-mode.active");
          tab.testMode = modeBtn ? modeBtn.getAttribute("data-mode") : (tab.testMode || "train");
          const sh = document.getElementById("testShuffle");
          tab.testShuffle = sh ? sh.checked : true;
          const qs = collectQuestions(test, selectedCat, tab.testShuffle);
          if (!qs.length) { window.MetroApp.toast("В выбранном разделе нет вопросов", "err"); return; }
          resetRunState(tab);
          tab.testMaxErrors = tab.testMode === "exam" ? Math.max(2, 0) : 2;
          tab.testSession = (tab.testSession || 0) + 1;
          tab.testOpenTest = Object.assign({}, test, { questions: qs });
          tab.testOpenTestId = test.id;
          tab.testStartTestId = null;
          tab.testStartTestData = null;
          tab.scrollTop = 0;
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

      // Запись лучшего результата при показе итогов (не для «Работы над ошибками»).
      if (qIndex >= questions.length) {
        if (!test._isReview && tab.testBestRecordedSession !== tab.testSession) {
          tab.testBestRecordedSession = tab.testSession;
          const total = questions.length || 1;
          const pct = Math.round(((tab.testCorrect || 0) / total) * 100);
          saveBest(tab.testOpenTestId || test.id, pct, tab.testCorrect || 0, total);
        }
      }

      if (tab.testTimerId == null && qIndex < questions.length) {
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
              tab.testCurrentQ = questions.length;
              tab.testOpenTestId = test.id;
              window.MetroApp.render();
              return;
            }
            let nextIdx = -1;
            for (let i = qIndex + 1; i < questions.length; i++) {
              if (tab.testAnswers[i] == null) { nextIdx = i; break; }
            }
            if (nextIdx < 0) {
              for (let i = 0; i < qIndex; i++) {
                if (tab.testAnswers[i] == null) { nextIdx = i; break; }
              }
            }
            if (nextIdx >= 0) {
              tab.testCurrentQ = nextIdx;
              tab.testSelectedOption = tab.testAnswers[nextIdx] != null ? tab.testAnswers[nextIdx] : -1;
              tab.testAnswered = tab.testAnswers[nextIdx] != null;
              window.MetroApp.render();
              return;
            }
            if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
            tab.testCurrentQ = questions.length;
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
          resetRunState(tab);
          window.MetroApp.saveState();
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
          // Для повторения ошибок показываем правильный ответ сразу (режим тренировки).
          const reviewQs = wrongQs.map(function (q) { return prepareQuestion(q, false); });
          tab.testOpenTest = Object.assign({}, test, { questions: reviewQs, _isReview: true });
          resetRunState(tab);
          tab.testMode = "train";
          tab.testMaxErrors = reviewQs.length;
          tab.testTimeLeft = reviewQs.length * 60;
          tab.testSession = (tab.testSession || 0) + 1;
          tab.scrollTop = 0;
          window.MetroApp.saveState();
          window.MetroApp.render();
        });
      }

      const restartBtn = window.MetroApp.el("testRestartBtn");
      if (restartBtn) {
        restartBtn.addEventListener("click", () => {
          if (tab.testTimerId) { clearInterval(tab.testTimerId); tab.testTimerId = null; }
          const qs = collectQuestions(test, tab.testSelectedTicket || "__all__", tab.testShuffle);
          if (!qs.length) { window.MetroApp.toast("Нет вопросов для повтора", "err"); return; }
          tab.testOpenTest = Object.assign({}, test, { questions: qs });
          tab.testOpenTest._isReview = false;
          resetRunState(tab);
          tab.testTimeLeft = 1200;
          tab.testMaxErrors = tab.testMode === "exam" ? 2 : 2;
          tab.testSession = (tab.testSession || 0) + 1;
          tab.scrollTop = 0;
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
          resetRunState(tab);
          window.MetroApp.saveState();
          window.MetroApp.render();
        });
      }

      // Клавиатура: 1–4 выбор ответа, Enter / → далее, ← назад, Esc — выход.
      if (tab._testKeyHandler) {
        document.removeEventListener("keydown", tab._testKeyHandler);
        tab._testKeyHandler = null;
      }
      function testKeyHandler(e) {
        if (window.MetroApp.activeTab() !== tab || !tab.testOpenTest) return;
        const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : "";
        if (tag === "input" || tag === "textarea" || tag === "select") return;
        if (e.key >= "1" && e.key <= "4") {
          e.preventDefault();
          const optIdx = parseInt(e.key, 10) - 1;
          const btn = document.querySelector('.test-option[data-o="' + optIdx + '"]');
          if (btn && !btn.disabled) btn.click();
        } else if (e.key === "Enter" || e.key === "ArrowRight") {
          e.preventDefault();
          const nextBtn = document.getElementById("testNextQ");
          if (nextBtn && !nextBtn.disabled) { nextBtn.click(); return; }
          if (nextBtn === null && !tab.testAnswered) {
            // В экзамене ответ уже обработан автоматически.
          }
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          const idx = Math.max(0, (tab.testCurrentQ || 0) - 1);
          const pill = document.querySelector('.test-pill[data-q="' + idx + '"]');
          if (pill) pill.click();
        } else if (e.key === "Escape") {
          e.preventDefault();
          const b = document.getElementById("testBackToList");
          if (b) b.click();
        }
      }
      document.addEventListener("keydown", testKeyHandler);
      tab._testKeyHandler = testKeyHandler;
    }
  }

  /* Экспорт модуля */
  window.openTestPasswordModal = openTestPasswordModal;

  window.MetroModules.tests = {
    init: function (appRef) {},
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
