/* ============================================================
   Метро 81-717 · v2.0.4 — модуль «Учебники» (web/books.js)
   ============================================================ */
(function () {
  "use strict";

  window.MetroModules = window.MetroModules || {};
  let activeReaderState = null;
  let readerWindowBound = false;

  const BOOK_PAGE_CACHE = new Map();
  function bookPageCacheKey(doc, page) { return String(doc || "") + ":" + String(page || ""); }
  function getCachedBookPage(doc, page) { return BOOK_PAGE_CACHE.get(bookPageCacheKey(doc, page)) || null; }
  function setCachedBookPage(doc, page, data) {
    if (!data || !data.ok) return;
    BOOK_PAGE_CACHE.set(bookPageCacheKey(doc, page), data);
    if (data.image) { try { const img = new Image(); img.src = data.image; } catch (e) {} }
    if (BOOK_PAGE_CACHE.size > 40) {
      const first = BOOK_PAGE_CACHE.keys().next().value;
      if (first) BOOK_PAGE_CACHE.delete(first);
    }
  }
  function prefetchBookPages(doc, currentPage, totalPages) {
    [currentPage - 1, currentPage + 1].forEach(function (p) {
      if (p < 1 || p > totalPages) return;
      if (getCachedBookPage(doc, p)) return;
      try {
        window.MetroApp.apiCall("book_page", doc, p).then(function (data) {
          if (data && data.ok) setCachedBookPage(doc, p, data);
        }).catch(function () {});
      } catch (e) {}
    });
  }

  function bindReaderWindowDrag() {
    if (readerWindowBound) return;
    readerWindowBound = true;
    const stopDrag = () => {
      if (!activeReaderState || !activeReaderState.dragging) return;
      activeReaderState.dragging = false;
      const page = window.MetroApp.el("readerPage");
      if (page) page.classList.remove("dragging");
    };
    window.addEventListener("mousemove", (e) => {
      const st = activeReaderState;
      if (!st || !st.dragging) return;
      const page = window.MetroApp.el("readerPage");
      if (!page) return;
      st.tab.bookPanX = st.panX + (e.clientX - st.startX);
      st.tab.bookPanY = st.panY + (e.clientY - st.startY);
      applyReaderZoom(st.tab);
    });
    window.addEventListener("mouseup", stopDrag);
    window.addEventListener("blur", stopDrag);
    window.addEventListener("mouseleave", stopDrag);
  }
  const READER_FONT_KEY = "metro_reader_font_size";
  const READER_MIN_TEXT = 15;
  const READER_FONT_MIN = 15;
  const READER_FONT_MAX = 28;
  const READER_FONT_DEFAULT = 17.5;

  function isMobileReader() {
    return window.innerWidth <= 900;
  }
  function getReaderFontSize() {
    try {
      const v = parseFloat(localStorage.getItem(READER_FONT_KEY));
      if (!isNaN(v)) return window.MetroApp.clamp(v, READER_FONT_MIN, READER_FONT_MAX);
    } catch (e) { }
    return READER_FONT_DEFAULT;
  }
  function setReaderFontSize(value) {
    const num = parseFloat(value);
    const size = window.MetroApp.clamp(isNaN(num) ? READER_FONT_DEFAULT : num, READER_FONT_MIN, READER_FONT_MAX);
    try { localStorage.setItem(READER_FONT_KEY, String(size)); } catch (e) { }
    const textBox = window.MetroApp.el("readerText");
    if (textBox) textBox.style.setProperty("--reader-font-size", size + "px");
    return size;
  }
  const DRAWING_ONLY_MARKER = "[DRAWING_ONLY]";
  function isDrawingOnlyText(text) {
    return String(text || "").indexOf(DRAWING_ONLY_MARKER) !== -1;
  }
  function hasReadableText(text) {
    const s = String(text || "").replace(DRAWING_ONLY_MARKER, " ").replace(/\s+/g, " ").trim();
    if (s.length < READER_MIN_TEXT) return false;
    const cyr = (s.match(/[А-Яа-яЁё]/g) || []).length;
    const letters = (s.match(/[A-Za-zА-Яа-яЁё]/g) || []).length;
    const words = s.split(" ").filter(function (w) { return w.length >= 2; }).length;
    return cyr >= 10 && cyr / Math.max(1, letters) >= 0.5 && words >= 3;
  }

  function applyReaderMode(tab) {
    const textBox = window.MetroApp.el("readerText");
    const stage = window.MetroApp.el("readerStage");
    const scanBtn = window.MetroApp.el("bookOpenScan");
    const modeText = window.MetroApp.el("bookModeText");
    const modeScan = window.MetroApp.el("bookModeScan");
    // Если у страницы маркер [DRAWING_ONLY] или пустой/мусорный текст,
    // вкладка «Текст» показывает скан страницы прямо в окне чтения.
    const readable = hasReadableText(tab._bookPageText);
    const showText = !!tab.bookText && readable;
    if (textBox) {
      textBox.classList.toggle("hidden", !showText);
      textBox.style.display = showText ? "block" : "none";
      textBox.style.setProperty("--reader-font-size", getReaderFontSize() + "px");
    }
    if (stage) {
      stage.classList.toggle("reader-text-mode", showText);
      stage.classList.toggle("reader-auto-scan", !!tab.bookText && !readable);
    }
    if (modeText) modeText.classList.toggle("active", !!tab.bookText);
    if (modeScan) modeScan.classList.toggle("active", !tab.bookText);
    if (scanBtn) scanBtn.classList.add("hidden");
    if (!showText) setTimeout(function () { applyReaderZoom(tab); }, 30);
  }

  function setBookSlideDir(tab, fromPage, toPage) {
    if (!tab || toPage === fromPage) return false;
    tab._bookSlideDir = toPage > fromPage ? "next" : "prev";
    return true;
  }

  function playBookPageEnter(tab, direction) {
    if (!tab || !direction) return;
    const textBox = window.MetroApp.el("readerText");
    const pageBox = window.MetroApp.el("readerPage");
    const textVisible = textBox && textBox.style.display !== "none" && !textBox.classList.contains("hidden");
    const target = textVisible ? textBox : pageBox;
    if (!target) return;
    const cls = direction === "next" ? "page-enter-next" : "page-enter-prev";
    [textBox, pageBox].forEach((node) => {
      if (!node) return;
      node.classList.remove("page-enter-next", "page-enter-prev");
      node.style.transition = "";
      node.style.transform = "";
    });
    // Перезапуск CSS-анимации новой страницы.
    void target.offsetWidth;
    target.classList.add(cls);
    if (tab._bookAnimTimer) clearTimeout(tab._bookAnimTimer);
    tab._bookAnimTimer = setTimeout(() => {
      target.classList.remove("page-enter-next", "page-enter-prev");
    }, 340);
  }

  function renderReader(tab) {
    const books = (window.MetroApp.boot && window.MetroApp.boot.books) || [];
    const book = window.MetroApp.bookById(tab.bookDoc) || books[0];
    const toc = (book && book.toc) || [];
    return '<div class="view-inner" style="height:100%">' +
      '<div class="book-reader">' +
      '<aside class="reader-side card">' +
      '<div class="reader-side-head">' +
      '<div class="side-head-row"><strong>Учебники</strong>' +
      '<span class="tiny muted">' + books.length + ' док.</span></div>' +
      '<span>Выберите документ — в один клик</span></div>' +
      '<div class="book-picker" id="bookPicker">' + books.map((b) => (
        '<button class="book-pick' + (book && b.id === book.id ? " active" : "") +
        '" data-book="' + window.MetroApp.esc(b.id) + '" title="' + window.MetroApp.esc(b.title) + '">' +
        '<span class="bp-icon">' + window.MetroApp.I.book + "</span>" +
        '<span class="bp-body"><strong>' + window.MetroApp.esc(b.short) + "</strong></span>" +
        '<span class="bp-pages">' + b.pages + "</span></button>"
      )).join("") + "</div>" +
      '<div class="reader-side-head toc-head">' +
      '<div class="side-head-row"><strong>Оглавление</strong>' +
      '<span class="tiny muted">' + (book ? book.pages : 0) + ' стр.</span></div>' +
      '<span id="tocBookTitle">' + window.MetroApp.esc(book ? book.short : "") + "</span></div>" +
      '<div class="toc-list" id="tocList">' + toc.map((item) => (
        '<button class="toc-item" data-page="' + item.page + '">' +
        "<b>" + String(item.page).padStart(3, "0") + "</b><span>" +
        window.MetroApp.esc(item.title) + "</span></button>"
      )).join("") + "</div></aside>" +
      '<section class="reader-main card">' +
      '<div class="reader-toolbar">' +
      '<button class="btn ghost small" id="pagePrev" title="Предыдущая страница">' + window.MetroApp.I.arrowLeft + "</button>" +
      '<input class="page-input" id="pageInput" type="number" min="1" max="' +
      (book ? book.pages : 1) + '" value="' + (tab.bookPage || 1) + '">' +
      '<span class="tiny muted">из ' + (book ? book.pages : 0) + "</span>" +
      '<button class="btn ghost small" id="pageNext" title="Следующая страница">' + window.MetroApp.I.arrowRight + "</button>" +
      '<span class="tiny muted" id="readerTitle">стр. ' + (tab.bookPage || 1) + "</span>" +
      '<div class="reader-progress-wrap" style="flex:1; min-width:120px; margin:0 12px;">' +
      '<div class="reader-progress" id="readerProgress">' +
      '<div class="reader-progress-fill" id="readerProgressFill"></div>' +
      '</div>' +
      '</div>' +
      '<div class="reader-spacer" style="flex:1"></div>' +
      '<div class="search-box" style="max-width:220px;flex:0 1 220px">' + window.MetroApp.I.search +
      '<input id="bookSearch" placeholder="Поиск по книге…" value="' + window.MetroApp.esc(tab.bookQuery || "") + '"></div>' +
      '<div class="reader-mode-switch" id="bookModeSwitch">' +
      '<button class="btn ghost small' + (tab.bookText ? " active" : "") + '" id="bookModeText" title="Читать текст">Текст</button>' +
      '<button class="btn ghost small' + (!tab.bookText ? " active" : "") + '" id="bookModeScan" title="Показать скан страницы">Скан</button>' +
      '</div>' +
      '<button class="btn ghost small" id="bookFontMinus" title="Уменьшить шрифт">А−</button>' +
      '<button class="btn ghost small" id="bookFontPlus" title="Увеличить шрифт">А+</button>' +
      '<span class="mob-page-num" id="mobPageNum">' + (tab.bookPage || 1) + ' / ' + (book ? book.pages : 0) + '</span>' +
      '<button class="btn ghost small mob-book-search-btn" id="bookSearchToggle" title="Поиск по книге" aria-label="Поиск по книге">' + window.MetroApp.I.search + '</button>' +
      '<button class="btn ghost small" id="bookZoomOut" title="Уменьшить">' + window.MetroApp.I.zoomOut + "</button>" +
      '<button class="btn ghost small" id="bookZoomIn" title="Увеличить">' + window.MetroApp.I.zoomIn + "</button>" +
      '<button class="btn ghost small" id="bookRotateBtn" title="Повернуть на 90°">↻</button>' +
      "</div>" +
      '<div class="reader-search-results" id="bookResults"></div>' +
      '<div class="reader-stage" id="readerStage"><div class="reader-page" id="readerPage" style="width:' +
      Math.round((tab.bookZoom || 1) * 100) + '%"><div class="loading-line"><span class="spinner small"></span>' +
      "Загрузка страницы…</div></div></div>" +
      '<pre class="reader-text' + (tab.bookText ? "" : " hidden") + '" id="readerText" style="--reader-font-size:' +
      getReaderFontSize() + 'px"></pre>' +
      '<button class="btn ghost small book-open-scan hidden" id="bookOpenScan">Открыть скан</button>' +
      '<div class="reader-mob-nav" id="readerMobNav">' +
      '<button class="btn ghost" id="mobPagePrev" type="button">← Назад</button>' +
      '<div class="mob-page-label" id="mobPageLabel">Стр. ' + (tab.bookPage || 1) + ' из ' + (book ? book.pages : 0) + '</div>' +
      '<button class="btn ghost" id="mobPageNext" type="button">Вперёд →</button>' +
      '</div>' +
      "</section></div></div>";
  }

  function initReader(tab) {
    const book = window.MetroApp.bookById(tab.bookDoc);
    if (!book) { window.MetroApp.ensureBookOpen(tab); window.MetroApp.render(); return; }
    window.MetroApp.$$("#bookPicker .book-pick").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.book === tab.bookDoc) return;
        tab.bookDoc = btn.dataset.book;
        tab.bookPage = 1;
        tab.bookZoom = 1;
        tab.bookRotate = 0;
        tab.bookText = isMobileReader() && tab.bookViewMode !== "scan";
        tab.bookQuery = "";
        tab.scrollTop = 0;
        window.MetroApp.saveState();
        window.MetroApp.render();
      });
    });
    const run = () => loadBookPage(tab);
    const prev = window.MetroApp.el("pagePrev");
    const next = window.MetroApp.el("pageNext");
    const pageInput = window.MetroApp.el("pageInput");
    if (prev) prev.addEventListener("click", () => {
      const cur = tab.bookPage || 1;
      const nextPage = Math.max(1, cur - 1);
      if (nextPage === cur) return;
      tab.bookPage = nextPage;
      setBookSlideDir(tab, cur, nextPage);
      window.MetroApp.saveState(); run();
    });
    if (next) next.addEventListener("click", () => {
      const cur = tab.bookPage || 1;
      const nextPage = Math.min(book.pages, cur + 1);
      if (nextPage === cur) return;
      tab.bookPage = nextPage;
      setBookSlideDir(tab, cur, nextPage);
      window.MetroApp.saveState(); run();
    });
    if (pageInput) pageInput.addEventListener("change", () => {
      const cur = tab.bookPage || 1;
      const nextPage = window.MetroApp.clamp(parseInt(pageInput.value, 10) || 1, 1, book.pages);
      tab.bookPage = nextPage;
      setBookSlideDir(tab, cur, nextPage);
      window.MetroApp.saveState(); run();
    });
    const mobPrev = window.MetroApp.el("mobPagePrev");
    const mobNext = window.MetroApp.el("mobPageNext");
    if (mobPrev && prev) mobPrev.addEventListener("click", () => prev.click());
    if (mobNext && next) mobNext.addEventListener("click", () => next.click());
    window.MetroApp.$$("#tocList .toc-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = tab.bookPage || 1;
        const nextPage = parseInt(btn.dataset.page, 10) || 1;
        tab.bookPage = nextPage;
        setBookSlideDir(tab, cur, nextPage);
        window.MetroApp.saveState(); run();
      });
    });
    const zoomOut = window.MetroApp.el("bookZoomOut");
    const zoomIn = window.MetroApp.el("bookZoomIn");
    if (zoomOut) zoomOut.addEventListener("click", () => {
      tab.bookZoom = window.MetroApp.clamp((tab.bookZoom || 1) - 0.1, 0.5, 2.5);
      applyReaderZoom(tab);
    });
    if (zoomIn) zoomIn.addEventListener("click", () => {
      tab.bookZoom = window.MetroApp.clamp((tab.bookZoom || 1) + 0.15, 0.5, 3.0);
      applyReaderZoom(tab);
    });
    const rotBtn = window.MetroApp.el("bookRotateBtn");
    if (rotBtn) rotBtn.addEventListener("click", () => {
      tab.bookRotate = ((tab.bookRotate || 0) + 90) % 360;
      tab.bookPanX = 0; tab.bookPanY = 0;
      applyReaderZoom(tab);
    });
    const stage = window.MetroApp.el("readerStage");
    const page = window.MetroApp.el("readerPage");
    if (stage) {
      stage.addEventListener("wheel", (e) => {
        const img = page && page.querySelector("img");
        if (!page || !img) return;
        e.preventDefault();
        const delta = -Math.sign(e.deltaY) * 0.15;
        tab.bookZoom = window.MetroApp.clamp((tab.bookZoom || 1) + delta, 0.5, 3.5);
        tab.bookPanX = 0; tab.bookPanY = 0;
        applyReaderZoom(tab);
      }, { passive: false });
    }
    // Состояние перетаскивания привязано к активной вкладке читалки.
    const dragState = { tab: tab, dragging: false, startX: 0, startY: 0, panX: 0, panY: 0 };
    activeReaderState = dragState;
    bindReaderWindowDrag();
    if (page) {
      page.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        const z = window.MetroApp.clamp(tab.bookZoom || 1, 0.5, 3.5);
        const rot = ((tab.bookRotate || 0) % 360 + 360) % 360;
        if (z <= 1.02 && rot === 0) return;
        dragState.dragging = true;
        dragState.startX = e.clientX; dragState.startY = e.clientY;
        dragState.panX = tab.bookPanX || 0; dragState.panY = tab.bookPanY || 0;
        page.classList.add("dragging");
        e.preventDefault();
      });
    }
    function setMode(mode) {
      tab.bookViewMode = mode;
      tab.bookText = mode === "text";
      applyReaderMode(tab);
      window.MetroApp.saveState();
    }
    const modeText = window.MetroApp.el("bookModeText");
    const modeScan = window.MetroApp.el("bookModeScan");
    const scanBtn = window.MetroApp.el("bookOpenScan");
    if (modeText) modeText.addEventListener("click", () => setMode("text"));
    if (modeScan) modeScan.addEventListener("click", () => setMode("scan"));
    if (scanBtn) scanBtn.addEventListener("click", () => setMode("scan"));
    const fontMinus = window.MetroApp.el("bookFontMinus");
    const fontPlus = window.MetroApp.el("bookFontPlus");
    if (fontMinus) fontMinus.addEventListener("click", () => setReaderFontSize(getReaderFontSize() - 1));
    if (fontPlus) fontPlus.addEventListener("click", () => setReaderFontSize(getReaderFontSize() + 1));
    setReaderFontSize(getReaderFontSize());
    applyReaderMode(tab);
    const searchToggle = window.MetroApp.el("bookSearchToggle");
    const readerBox = document.querySelector(".book-reader");
    if (searchToggle && readerBox) {
      searchToggle.addEventListener("click", () => {
        const open = !readerBox.classList.contains("mob-search-open");
        readerBox.classList.toggle("mob-search-open", open);
        if (open) {
          setTimeout(() => {
            const inp = window.MetroApp.el("bookSearch");
            if (inp) inp.focus();
          }, 30);
        }
      });
    }
    const search = window.MetroApp.el("bookSearch");
    if (search) {
      search.addEventListener("input", window.MetroApp.debounce(() => {
        tab.bookQuery = search.value;
        window.MetroApp.saveState();
        runBookSearch(tab, search.value);
      }, 320));
    }
    run();
  }

  function applyReaderZoom(tab) {
    const page = window.MetroApp.el("readerPage");
    const img = page && page.querySelector("img");
    if (!page || !img) return;
    const z = window.MetroApp.clamp(tab.bookZoom || 1, 0.5, 3.5);
    const rot = ((tab.bookRotate || 0) % 360 + 360) % 360;
    const nw = img.naturalWidth || 900;
    const nh = img.naturalHeight || 1270;
    const stage = window.MetroApp.el("readerStage");
    const zoomed = z > 1.02 || rot !== 0;
    const mobile = isMobileReader();
    page.classList.toggle("zoomed", zoomed);

    if (mobile) {
      // На телефоне скан занимает всю ширину экрана без полей и рамок.
      const baseW = stage ? Math.max(200, stage.clientWidth) : 360;
      const fitW = baseW / nw;
      const w = Math.round(nw * fitW * z);
      const h = Math.round(nh * fitW * z);
      page.style.width = "100%";
      img.style.width = zoomed ? w + "px" : "100%";
      img.style.height = zoomed ? h + "px" : "auto";
      img.style.maxWidth = zoomed ? "none" : "100%";
      img.style.maxHeight = "none";
      img.style.borderRadius = "0";
      img.style.boxShadow = "none";
      img.style.background = "transparent";
      const panX = zoomed ? (tab.bookPanX || 0) : 0;
      const panY = zoomed ? (tab.bookPanY || 0) : 0;
      const tr = (rot ? "rotate(" + rot + "deg) " : "") + "translate(" + panX + "px, " + panY + "px)";
      img.style.transform = zoomed ? tr : "none";
      img.style.transformOrigin = "center center";
      img.style.margin = (rot === 90 || rot === 270) ? (Math.round(Math.abs(w - h) / 2) + "px 0") : "0";
      if (!zoomed) { tab.bookPanX = 0; tab.bookPanY = 0; }
      window.MetroApp.saveState();
      return;
    }

    const baseH = stage ? Math.max(320, stage.clientHeight - 32) : 800;
    const fitScale = Math.min(1.0, baseH / nh);
    const w = Math.round(nw * fitScale * z);
    const h = Math.round(nh * fitScale * z);
    page.style.width = Math.round((tab.bookZoom || 1) * 100) + "%";
    img.style.width = w + "px";
    img.style.height = h + "px";
    img.style.maxWidth = "none";
    img.style.maxHeight = "none";
    img.style.borderRadius = "";
    img.style.boxShadow = "";
    img.style.background = "";
    const panX = tab.bookPanX || 0;
    const panY = tab.bookPanY || 0;
    const tr = (rot ? "rotate(" + rot + "deg) " : "") + "translate(" + panX + "px, " + panY + "px)";
    img.style.transform = tr;
    img.style.transformOrigin = "center center";
    img.style.margin = (rot === 90 || rot === 270) ? (Math.round(Math.abs(w - h) / 2) + "px 0") : "";
    if (!zoomed) { tab.bookPanX = 0; tab.bookPanY = 0; }
    window.MetroApp.saveState();
  }

  function updateReaderProgress(tab, currentPage, totalPages) {
    const fill = window.MetroApp.el("readerProgressFill");
    if (!fill || !totalPages) return;
    const pct = Math.round((currentPage / totalPages) * 100);
    fill.style.width = pct + "%";
  }

  function renderBookPageData(tab, book, data, slideDir) {
    const stage = window.MetroApp.el("readerStage");
    const pageBox = window.MetroApp.el("readerPage");
    const textBox = window.MetroApp.el("readerText");
    const title = window.MetroApp.el("readerTitle");
    const input = window.MetroApp.el("pageInput");
    if (!stage || !pageBox) return;
    tab.bookPage = data.page;
    tab.bookPanX = 0; tab.bookPanY = 0;
    if (input) input.value = data.page;
    if (title) title.textContent = "стр. " + data.page;
    const mobLabel = window.MetroApp.el("mobPageLabel");
    if (mobLabel) mobLabel.textContent = "Стр. " + data.page + " из " + (book ? book.pages : 0);
    const mobNum = window.MetroApp.el("mobPageNum");
    if (mobNum) mobNum.textContent = data.page + " / " + (book ? book.pages : 0);
    updateReaderProgress(tab, data.page, book.pages);
    pageBox.innerHTML = '<img src="' + window.MetroApp.esc(data.image) + '" alt="Страница ' +
      data.page + '" draggable="false">';
    const loadedImg = pageBox.querySelector("img");
    if (loadedImg) loadedImg.addEventListener("load", function () { applyReaderZoom(tab); });
    applyReaderZoom(tab);
    const pageText = data.text || "";
    tab._bookPageText = pageText;
    const readable = hasReadableText(pageText);
    const drawingOnly = isDrawingOnlyText(pageText);
    if (textBox) {
      // Плавная смена текста без резкого скачка.
      textBox.style.transition = "opacity 0.18s ease";
      textBox.style.opacity = "0";
      setTimeout(function () {
        if (drawingOnly) textBox.textContent = "Страница содержит чертёж — показан скан.";
        else if (readable) textBox.textContent = pageText;
        else textBox.textContent = "Текст страницы не распознан — показан скан.";
        textBox.scrollTop = 0;
        textBox.style.opacity = "1";
      }, 90);
    }
    if (tab.bookViewMode === "text") {
      tab.bookText = true;
    } else if (tab.bookViewMode === "scan") {
      tab.bookText = false;
    } else {
      tab.bookText = isMobileReader() && readable;
    }
    applyReaderMode(tab);
    playBookPageEnter(tab, slideDir);
    window.MetroApp.$$("#tocList .toc-item").forEach(function (btn) {
      btn.classList.toggle("active", parseInt(btn.dataset.page, 10) === data.page);
    });
    const view = window.MetroApp.el("view");
    if (view) view.scrollTop = 0;
  }

  async function loadBookPage(tab) {
    if (window.MetroModules && window.MetroModules.ranks && tab && tab.bookDoc) {
      window.MetroModules.ranks.track("books", tab.bookDoc + ":" + (tab.bookPage || 1));
    }
    const seq = ++window.MetroApp.state.bookSeq;
    const slideDir = (tab && tab._bookSlideDir) || null;
    if (tab) tab._bookSlideDir = null;
    const book = window.MetroApp.bookById(tab.bookDoc);
    const stage = window.MetroApp.el("readerStage");
    const pageBox = window.MetroApp.el("readerPage");
    const textBox = window.MetroApp.el("readerText");
    if (!stage || !pageBox) return;
    pageBox.classList.remove("page-enter-next", "page-enter-prev");
    pageBox.style.transition = "";
    pageBox.style.transform = "";
    if (textBox) {
      textBox.classList.remove("page-enter-next", "page-enter-prev");
      textBox.style.transition = "";
      textBox.style.transform = "";
      textBox.style.opacity = "1";
    }

    const targetPage = tab.bookPage;
    const cached = getCachedBookPage(tab.bookDoc, targetPage);
    if (cached) {
      if (seq !== window.MetroApp.state.bookSeq) return;
      renderBookPageData(tab, book, cached, slideDir);
      prefetchBookPages(tab.bookDoc, targetPage, book ? book.pages : 0);
      return;
    }

    pageBox.innerHTML = '<div class="loading-line"><span class="spinner small"></span>Загрузка страницы…</div>';
    try {
      const data = await window.MetroApp.apiCall("book_page", tab.bookDoc, tab.bookPage);
      if (seq !== window.MetroApp.state.bookSeq) return;
      if (!data || !data.ok) throw new Error((data && data.message) || "не удалось открыть страницу");
      setCachedBookPage(tab.bookDoc, data.page, data);
      renderBookPageData(tab, book, data, slideDir);
      prefetchBookPages(tab.bookDoc, data.page, book ? book.pages : 0);
    } catch (err) {
      if (seq !== window.MetroApp.state.bookSeq) return;
      pageBox.innerHTML = '<div class="empty" style="min-width:320px"><h3>Не удалось загрузить</h3><p>' +
        window.MetroApp.esc(err.message || err) + "</p></div>";
    }
  }

  async function runBookSearch(tab, query) {
    const host = window.MetroApp.el("bookResults");
    if (!host) return;
    if (!query || query.trim().length < 2) { host.innerHTML = ""; return; }
    host.innerHTML = '<div class="loading-line"><span class="spinner small"></span>Поиск…</div>';
    try {
      const data = await window.MetroApp.apiCall("book_search", tab.bookDoc, query);
      if (!host.isConnected) return;
      const items = (data && data.items) || [];
      if (!items.length) {
        host.innerHTML = '<div class="empty-inline">Совпадений не найдены</div>';
        return;
      }
      host.innerHTML = items.map((item) => (
        '<button class="toc-item" data-page="' + item.page + '"><b>' +
        String(item.page).padStart(3, "0") + "</b><span>" +
        window.MetroApp.esc(item.snippet || "") + "</span></button>"
      )).join("");
      window.MetroApp.$$("#bookResults .toc-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cur = tab.bookPage || 1;
          const nextPage = parseInt(btn.dataset.page, 10) || 1;
          tab.bookPage = nextPage;
          setBookSlideDir(tab, cur, nextPage);
          window.MetroApp.saveState();
          loadBookPage(tab);
        });
      });
    } catch (err) {
      host.innerHTML = '<div class="empty-inline">Ошибка поиска: ' + window.MetroApp.esc(err.message || err) + "</div>";
    }
  }

  window.MetroModules.books = {
    init: function (appRef) {},
    renderReader: renderReader,
    initReader: initReader,
    applyReaderZoom: applyReaderZoom,
    updateReaderProgress: updateReaderProgress,
    loadBookPage: loadBookPage,
    runBookSearch: runBookSearch
  };

})();
