/* ============================================================
   Метро 81-717 — автономный офлайн-OCR для «Графика»
   Локальные файлы: www/ocr/{tesseract.min.js,worker.min.js,core/,lang/}
   Без CDN и без передачи фото/данных во внешние сети.
   ============================================================ */
(function () {
  "use strict";

  window.MetroModules = window.MetroModules || {};

  var state = {
    overlay: null,
    api: null,
    previewData: "",
    ocrUrl: "",
    canvas: null,
    worker: null,
    workerPromise: null,
    scriptPromise: null,
    busy: false,
    applying: false,
    stage: "prepare", // prepare | ocr | review | diff
    progress: "",
    progressPct: 0,
    error: "",
    records: [],
    text: "",
    zoom: 1,
    fallbackMonth: "",
    diff: null,
    imported: null,
    fileName: "",
    rotation: 0,
    sourceData: "",
    watchdog: null,
    runId: 0
  };

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function pad2(n) { n = Number(n) || 0; return (n < 10 ? "0" : "") + n; }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function keyOf(y, m, d) { return y + "-" + pad2(m) + "-" + pad2(d); }
  function validDateKey(key) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
    if (!m) return false;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1) return false;
    return d <= daysInMonth(y, mo);
  }
  function currentMonth() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  }
  function normTime(v) {
    var m = /^(\d{1,2})[:.](\d{2})$/.exec(String(v || "").trim());
    if (!m) return "";
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return "";
    return pad2(h) + ":" + pad2(mi);
  }
  function uid(prefix) { return (prefix || "r") + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function kindLabel(k) {
    if (k === "off") return "Выходной";
    if (k === "vacation") return "Отпуск";
    if (k === "sick") return "Больничный";
    return "Смена";
  }
  function fmtDateFull(dateKey) {
    if (!validDateKey(dateKey)) return dateKey || "—";
    var p = dateKey.split("-");
    var dow = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();
    var wd = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][dow];
    return p[2] + "." + p[1] + "." + p[0] + " · " + wd;
  }

  /* --------------------------------------------------- разбор текста OCR */
  function extractDate(line, fallbackMonth) {
    var iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(line);
    if (iso) {
      var k = keyOf(+iso[1], +iso[2], +iso[3]);
      if (validDateKey(k)) return { key: k, raw: iso[0] };
    }
    var dmy = /\b(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})\b/.exec(line);
    if (dmy) {
      var y = +dmy[3];
      if (y < 100) y += 2000;
      var k2 = keyOf(y, +dmy[2], +dmy[1]);
      if (validDateKey(k2)) return { key: k2, raw: dmy[0] };
    }
    if (fallbackMonth && /^\d{4}-\d{2}$/.test(fallbackMonth)) {
      var dm = /(?:^|\s)(\d{1,2})[.\/](\d{1,2})(?=\s|$)/.exec(line);
      if (dm) {
        var k3 = keyOf(+fallbackMonth.slice(0, 4), +dm[2], +dm[1]);
        if (validDateKey(k3)) return { key: k3, raw: dm[1] + "." + dm[2] };
      }
    }
    return null;
  }
  var TIME_RE = /(?<![\d])([01]?\d|2[0-3])[:.,]([0-5]\d)(?!\d)(?!\s*[.\/]\s*\d)/g;
  function extractTimes(line) {
    var out = [], m;
    TIME_RE.lastIndex = 0;
    while ((m = TIME_RE.exec(String(line || "")))) {
      var t = pad2(+m[1]) + ":" + m[2];
      out.push({ value: t, raw: m[0] });
    }
    return out;
  }
  function extractPlaces(line) {
    var re = /(?:^|[\s(])(Мко|MKO|Mko|Д|М|M)(?=$|[\s),.;])/gi;
    var out = [], m;
    while ((m = re.exec(line))) {
      var raw = m[1];
      var up = raw.toUpperCase();
      var val = (up === "M" || up === "М") ? "М" : ((up === "MKO" || up === "МКО") ? "Мко" : "Д");
      out.push({ value: val, raw: raw });
    }
    return out;
  }
  var STOP_WORDS = {
    "смена": 1, "смены": 1, "явка": 1, "сдача": 1, "маршрут": 1, "дата": 1, "время": 1,
    "выходной": 1, "отпуск": 1, "больничный": 1, "пн": 1, "вт": 1, "ср": 1, "чт": 1, "пт": 1,
    "сб": 1, "вс": 1, "итого": 1, "график": 1, "выписка": 1, "месяц": 1, "год": 1,
    "д": 1, "м": 1, "мко": 1, "в": 1, "от": 1, "б": 1, "на": 1, "по": 1
  };
  function extractRoute(raw, dateRaw, times, places) {
    var explicit = /\b(?:маршрут|м-?т|марш\.?|№)\s*[:.]?\s*([A-Za-zА-Яа-яЁё0-9\-]{1,10})/i.exec(raw);
    if (explicit) return explicit[1].replace(/[.,;:]+$/, "");
    var cleaned = " " + raw + " ";
    function cut(str) { if (str) cleaned = cleaned.split(str).join(" "); }
    cut(dateRaw);
    times.forEach(function (t) { cut(t.raw); });
    places.forEach(function (p) { cut(p.raw); });
    var tokens = cleaned.split(/\s+/).map(function (s) {
      return s.replace(/^[^\wА-Яа-яЁё]+|[^\wА-Яа-яЁё]+$/g, "");
    }).filter(Boolean);
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      var low = tok.toLowerCase();
      if (STOP_WORDS[low]) continue;
      if (/^\d{1,3}[A-Za-zА-Яа-яЁё]?$/.test(tok)) return tok;
      if (/^[A-Za-zА-Яа-яЁё]\d{1,2}$/.test(tok)) return tok;
    }
    return "";
  }
  function makeConfMap(words) {
    var map = {};
    (words || []).forEach(function (w) {
      if (!w || !w.text) return;
      var k = String(w.text).replace(/^[^\wА-Яа-яЁё]+|[^\wА-Яа-яЁё]+$/g, "").toLowerCase();
      if (!k) return;
      var c = Number(w.confidence);
      if (!isFinite(c)) return;
      if (map[k] == null || c < map[k]) map[k] = c;
    });
    return map;
  }
  function tokenConf(map, raw) {
    if (!raw) return null;
    var low = String(raw).toLowerCase();
    if (map[low] != null) return map[low];
    var parts = low.split(/[\s:.,\-\/()]+/).filter(Boolean);
    var min = null;
    parts.forEach(function (p) {
      if (map[p] != null) min = (min == null) ? map[p] : Math.min(min, map[p]);
      var stripped = p.replace(/^0+/, "");
      if (stripped && map[stripped] != null) min = (min == null) ? map[stripped] : Math.min(min, map[stripped]);
    });
    return min;
  }
  function lowConf(conf, raw) {
    var c = tokenConf(conf, raw);
    return c != null && c < 78;
  }

  function escRe(s) {
    return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function cleanOcrLine(line) {
    return String(line || "")
      .replace(/[\u00a0\t]/g, " ")
      .replace(/[|\[\]_]/g, " ")
      .replace(/(^|\s)[Il](?=\s|$)/g, " $1")
      .replace(/[«»]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  function looksLikeRoute(tok) {
    if (!tok) return false;
    var t = String(tok).replace(/^[«»"'()]+|[«»"'()]+$/g, "");
    if (!t) return false;
    if (/^(?:[A-Za-zА-Яа-яЁё]{1,2}-)?\d{1,3}[A-Za-zА-Яа-яЁё0-9]{0,4}(?:-[A-Za-zА-Яа-яЁё0-9]{1,4})?$/.test(t)) return true;
    return false;
  }
  var STATEMENT_SKIP_RE = /(выписк|график|работ|бригад|табел|месяц|\bгод\b|итого|подпис|\bдата\b|явка|сдача|\bмаршрут\b|\bчисло\b|\bчас\b)/i;

  /* Разбор строк печатной выписки: таблица с рамками, выходные «В»,
     маршруты вида 8-3 / Р-2 / 4-2А / Р-3М1 / П-3, восстановление дня по порядку строк. */
  function parseStatementText(text, words, fallbackMonth) {
    var fb = fallbackMonth || currentMonth();
    var mp = /^(\d{4})-(\d{2})$/.exec(fb);
    var year = mp ? +mp[1] : new Date().getFullYear();
    var month = mp ? +mp[2] : (new Date().getMonth() + 1);
    var dim = daysInMonth(year, month);
    var confMap = makeConfMap(words);
    var rawLines = String(text || "").split(/\r?\n/);
    var records = [];
    var lastDay = 0;
    rawLines.forEach(function (orig) {
      var line = cleanOcrLine(orig);
      if (!line) return;
      var times = extractTimes(line);
      if (STATEMENT_SKIP_RE.test(line) && times.length === 0) return;
      var fullDate = extractDate(line, "");
      if (fullDate && !validDateKey(fullDate.key)) fullDate = null;
      var dayMatch = /^(\d{1,2})(?!\d)/.exec(line);
      var dayRaw = dayMatch ? dayMatch[1] : "";
      var firstToken = line.split(/\s+/)[0] || "";
      if (dayMatch && firstToken !== dayRaw && looksLikeRoute(firstToken)) dayMatch = null;
      var explicitDay = null;
      if (dayMatch) {
        var dn = +dayMatch[1];
        if (dn >= 1 && dn <= 31) explicitDay = dn;
        else dayRaw = "";
      } else dayRaw = "";
      var places = extractPlaces(line);
      var kindText = "";
      if (/выходн/i.test(line)) kindText = "off";
      else if (/отпуск/i.test(line) || /(^|\s)ОТ(?=\s|$)/.test(line)) kindText = "vacation";
      else if (/больничн/i.test(line) || /(^|\s)Б(?=\s|$)/.test(line)) kindText = "sick";
      var isOffChar = /(^|\s)[ВB](?=\s|$|\.)/.test(line);
      var kind = "shift";
      if (times.length >= 1) kind = "shift";
      else if (kindText) kind = kindText;
      else if (isOffChar) kind = "off";
      else return;
      if (kind !== "shift" && !kindText && !isOffChar) return;
      var dateKey = "", inferred = false;
      if (fullDate) dateKey = fullDate.key;
      else {
        if (explicitDay == null) {
          if (times.length === 0) return;
          if (lastDay >= dim) return;
          explicitDay = lastDay + 1;
          inferred = true;
        }
        if (explicitDay < 1 || explicitDay > dim) return;
        dateKey = keyOf(year, month, explicitDay);
      }
      var rest = line;
      function cutToken(str) {
        if (!str) return;
        rest = rest.replace(new RegExp("(^|\\s)" + escRe(str) + "(?=\\s|$)", "g"), " ").replace(/\s+/g, " ").trim();
      }
      if (fullDate) rest = rest.replace(new RegExp("^\\s*" + escRe(fullDate.raw)), " ").replace(/\s+/g, " ").trim();
      times.forEach(function (t) { cutToken(t.raw); });
      places.forEach(function (p) { cutToken(p.raw); });
      if (!fullDate && dayRaw) rest = rest.replace(new RegExp("^\\s*" + escRe(dayRaw) + "(?=\\s|$)"), " ").replace(/\s+/g, " ").trim();
      var route = "";
      if (kind === "shift") {
        var explicitRoute = /(?:маршрут|м-?т|марш\.?|№)\s*[:.]?\s*([A-Za-zА-Яа-яЁё0-9\-]{1,10})/i.exec(line);
        if (explicitRoute) route = explicitRoute[1].replace(/[.,;:]+$/, "");
        else {
          var tokens = rest.split(/\s+/).filter(Boolean);
          for (var ti = 0; ti < tokens.length; ti++) {
            var tok = tokens[ti].replace(/^[«»"'()]+|[«»"'()]+$/g, "");
            if (!tok) continue;
            if (STOP_WORDS[tok.toLowerCase()]) continue;
            if (looksLikeRoute(tok)) { route = tok; break; }
          }
        }
      }
      var rec = {
        id: uid("r" + records.length + "_"),
        date: dateKey,
        kind: kind,
        route: route,
        reportTime: kind === "shift" && times[0] ? times[0].value : "",
        handoverTime: kind === "shift" && times[1] ? times[1].value : "",
        reportPlace: kind === "shift" && places[0] ? places[0].value : "",
        handoverPlace: kind === "shift" && places[1] ? places[1].value : "",
        raw: line,
        confirmed: false,
        suspect: {
          date: inferred || (fullDate ? lowConf(confMap, fullDate.raw) : lowConf(confMap, dayRaw)),
          route: kind === "shift" && (!route || lowConf(confMap, route)),
          reportTime: kind === "shift" && (!times[0] || lowConf(confMap, times[0].raw)),
          handoverTime: kind === "shift" && (!times[1] || lowConf(confMap, times[1].raw)),
          reportPlace: kind === "shift" && (!places[0] || lowConf(confMap, places[0].raw)),
          handoverPlace: kind === "shift" && (!places[1] || lowConf(confMap, places[1].raw))
        }
      };
      lastDay = +dateKey.slice(8, 10) || lastDay;
      records.push(rec);
    });
    return records;
  }
  function parseOcrText(text, words, fallbackMonth) {
    return parseStatementText(text, words, fallbackMonth);
  }

  function finalizeRecord(rec, confMap) {
    var raw = rec.raw;
    var dateKey = rec.dateInfo ? rec.dateInfo.key : "";
    var scanRaw = raw;
    if (rec.dateInfo && rec.dateInfo.raw) scanRaw = scanRaw.split(rec.dateInfo.raw).join(" ");
    var times = extractTimes(scanRaw);
    var places = extractPlaces(scanRaw);
    var route = extractRoute(raw, rec.dateInfo ? rec.dateInfo.raw : "", times, places);
    var kind = "shift";
    if (/выходн/i.test(raw)) kind = "off";
    else if (/отпуск/i.test(raw)) kind = "vacation";
    else if (/больничн/i.test(raw)) kind = "sick";
    var rt = times[0] || null;
    var ht = times[1] || null;
    var rp = places[0] || null;
    var hp = places[1] || null;
    rec.date = dateKey;
    rec.kind = kind;
    rec.route = route || "";
    rec.reportTime = rt ? rt.value : "";
    rec.handoverTime = ht ? ht.value : "";
    rec.reportPlace = rp ? rp.value : "";
    rec.handoverPlace = hp ? hp.value : "";
    rec.raw = raw;
    rec.suspect = {
      date: !dateKey || lowConf(confMap, rec.dateInfo ? rec.dateInfo.raw : ""),
      route: !route || lowConf(confMap, route),
      reportTime: kind === "shift" && (!rt || lowConf(confMap, rt.raw)),
      handoverTime: kind === "shift" && (!ht || lowConf(confMap, ht.raw)),
      reportPlace: kind === "shift" && (!rp || lowConf(confMap, rp.raw)),
      handoverPlace: kind === "shift" && (!hp || lowConf(confMap, hp.raw))
    };
    if (kind !== "shift") {
      rec.reportTime = ""; rec.handoverTime = "";
      rec.reportPlace = ""; rec.handoverPlace = "";
      rec.suspect.reportTime = false; rec.suspect.handoverTime = false;
      rec.suspect.reportPlace = false; rec.suspect.handoverPlace = false;
    }
  }

  /* ------------------------------------------------------- сравнение (Diff) */
  function shiftSignature(sh) {
    if (!sh) return "";
    return JSON.stringify([
      sh.kind || "shift", sh.route || "", sh.reportTime || "", sh.handoverTime || "",
      sh.reportPlace || "", sh.handoverPlace || ""
    ]);
  }
  function computeDiff(importedMonths, existingMonths) {
    var res = { added: [], changed: [], deleted: [], months: [] };
    Object.keys(importedMonths || {}).forEach(function (m) {
      var src = importedMonths[m];
      var newDays = (src && src.days) || {};
      var oldDays = (existingMonths && existingMonths[m] && existingMonths[m].days) || {};
      res.months.push(m);
      Object.keys(newDays).forEach(function (dk) {
        var n = newDays[dk];
        if (!n) return;
        var o = oldDays[dk];
        if (!o) res.added.push({ date: dk, shift: n });
        else if (shiftSignature(o) !== shiftSignature(n)) res.changed.push({ date: dk, before: o, after: n });
      });
      Object.keys(oldDays).forEach(function (dk) {
        if (oldDays[dk] && !newDays[dk]) res.deleted.push({ date: dk, shift: oldDays[dk] });
      });
    });
    function byDate(a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); }
    res.added.sort(byDate); res.changed.sort(byDate); res.deleted.sort(byDate);
    res.months.sort();
    return res;
  }
  function recordsToMonths(records) {
    var months = {};
    (records || []).forEach(function (r) {
      if (!validDateKey(r.date)) return;
      var m = r.date.slice(0, 7);
      if (!months[m]) months[m] = { month: m, days: {}, trash: [], normOverrideMin: null };
      var kind = r.kind || "shift";
      months[m].days[r.date] = {
        id: r.id || uid("s"), date: r.date, kind: kind,
        route: r.route || "",
        reportTime: kind === "shift" ? normTime(r.reportTime) : "",
        handoverTime: kind === "shift" ? normTime(r.handoverTime) : "",
        reportPlace: kind === "shift" ? (r.reportPlace || "") : "",
        handoverPlace: kind === "shift" ? (r.handoverPlace || "") : "",
        confirmed: false, source: "import", imported: true, updatedAt: Date.now()
      };
    });
    return months;
  }

  /* --------------------------------------------------- локальный Tesseract */
  function ocrBase() {
    try { return new URL("ocr/", document.baseURI).href; }
    catch (e) { return "ocr/"; }
  }
  function loadTesseractScript() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (state.scriptPromise) return state.scriptPromise;
    state.scriptPromise = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "ocr/tesseract.min.js";
      s.async = true;
      s.onload = function () {
        if (window.Tesseract) resolve(window.Tesseract);
        else { state.scriptPromise = null; reject(new Error("Локальный OCR не загрузился")); }
      };
      s.onerror = function () { state.scriptPromise = null; reject(new Error("Не найден локальный файл ocr/tesseract.min.js")); };
      document.head.appendChild(s);
    });
    return state.scriptPromise;
  }
  var WATCHDOG_MS = 15000;
  function clearWatchdog() {
    if (state.watchdog) { clearTimeout(state.watchdog); state.watchdog = null; }
  }
  function bumpWatchdog() {
    clearWatchdog();
    if (!state.busy) return;
    state.watchdog = setTimeout(function () {
      state.watchdog = null;
      if (!state.busy) return;
      state.runId++;
      state.busy = false;
      state.stage = "preview";
      state.error = "Распознавание не отвечает уже 15 секунд. Попробуйте нажать «Распознать текст» ещё раз или выбрать фото поменьше.";
      terminateWorker();
      releaseOcrTemp();
      render();
    }, WATCHDOG_MS);
  }
  function terminateWorker() {
    var w = state.worker;
    state.worker = null;
    state.workerPromise = null;
    if (w && w.terminate) { try { w.terminate(); } catch (e) { } }
  }
  function getWorker() {
    if (state.worker) return Promise.resolve(state.worker);
    if (state.workerPromise) return state.workerPromise;
    state.workerPromise = loadTesseractScript().then(function (T) {
      var base = ocrBase();
      return T.createWorker("rus+eng", 1, {
        workerPath: base + "worker.min.js",
        corePath: base + "core",
        langPath: base + "lang",
        gzip: true,
        workerBlobURL: false,
        logger: function (m) {
          if (!m) return;
          bumpWatchdog();
          state.progress = progressText(m);
          state.progressPct = Math.max(0, Math.min(100, Math.round(Number(m.progress) || 0)));
          updateProgressDom();
        }
      });
    }).then(function (w) { state.worker = w; return w; })
      .catch(function (err) { state.workerPromise = null; throw err; });
    return state.workerPromise;
  }
  function progressText(m) {
    if (!m) return "Распознавание…";
    if (m.status === "loading tesseract core") return "Загрузка OCR-ядра…";
    if (m.status === "initializing tesseract") return "Инициализация OCR…";
    if (m.status === "loading language traineddata") return "Загрузка русского и английского словаря…";
    if (m.status === "initializing api") return "Подготовка OCR…";
    if (m.status === "recognizing text") return "Распознавание текста…";
    return "Распознавание…";
  }

  /* --------------------------------------------------- подготовка фото */
  function prepareImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
          // Поиск светлого листа бумаги на тёмном фоне (яркость > 150)
          var scanScale = Math.min(1, 1200 / Math.max(nw, nh));
          var sw = Math.max(1, Math.round(nw * scanScale));
          var sh = Math.max(1, Math.round(nh * scanScale));
          var sc = document.createElement("canvas");
          sc.width = sw; sc.height = sh;
          var sctx = sc.getContext("2d");
          sctx.drawImage(img, 0, 0, sw, sh);
          var box = { x0: 0, y0: 0, x1: nw, y1: nh };
          try {
            var data = sctx.getImageData(0, 0, sw, sh).data;
            var minX = sw, minY = sh, maxX = -1, maxY = -1;
            for (var y = 0; y < sh; y++) {
              var row = y * sw * 4;
              for (var x = 0; x < sw; x++) {
                var i = row + x * 4;
                if ((data[i] + data[i + 1] + data[i + 2]) / 3 > 150) {
                  if (x < minX) minX = x;
                  if (x > maxX) maxX = x;
                  if (y < minY) minY = y;
                  if (y > maxY) maxY = y;
                }
              }
            }
            if (maxX > minX && maxY > minY) {
              var padX = Math.round(nw * 0.02), padY = Math.round(nh * 0.02);
              var bx0 = Math.max(0, Math.floor(minX / scanScale) - padX);
              var by0 = Math.max(0, Math.floor(minY / scanScale) - padY);
              var bx1 = Math.min(nw, Math.ceil((maxX + 1) / scanScale) + padX);
              var by1 = Math.min(nh, Math.ceil((maxY + 1) / scanScale) + padY);
              if (bx1 > bx0 && by1 > by0) box = { x0: bx0, y0: by0, x1: bx1, y1: by1 };
            }
          } catch (scanErr) { }
          sc.width = 0; sc.height = 0;
          // Только потом масштабируем сам лист до 1600 px по ширине
          var cw = box.x1 - box.x0, ch = box.y1 - box.y0;
          var targetW = 1600;
          var scale = targetW / cw;
          if (ch * scale > 6000) scale = 6000 / ch;
          var w = Math.max(1, Math.round(cw * scale));
          var h = Math.max(1, Math.round(ch * scale));
          var c = document.createElement("canvas");
          c.width = w; c.height = h;
          var ctx = c.getContext("2d");
          ctx.drawImage(img, box.x0, box.y0, cw, ch, 0, 0, w, h);
          var preview = c.toDataURL("image/jpeg", 0.82);
          c.width = 0; c.height = 0;
          URL.revokeObjectURL(url);
          resolve(preview);
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Не удалось открыть фото")); };
      img.src = url;
    });
  }
  function rotatePreview() {
    if (!state.sourceData || state.busy) return;
    state.rotation = (state.rotation + 90) % 360;
    var img = new Image();
    img.onload = function () {
      try {
        var sw = img.naturalWidth || 1, sh = img.naturalHeight || 1;
        var swap = state.rotation % 180 !== 0;
        var c = document.createElement("canvas");
        c.width = swap ? sh : sw;
        c.height = swap ? sw : sh;
        var ctx = c.getContext("2d");
        ctx.translate(c.width / 2, c.height / 2);
        ctx.rotate(state.rotation * Math.PI / 180);
        ctx.drawImage(img, -sw / 2, -sh / 2);
        state.previewData = c.toDataURL("image/jpeg", 0.82);
        c.width = 0; c.height = 0;
        render();
      } catch (e) {
        state.error = "Не удалось повернуть фото";
        render();
      }
    };
    img.onerror = function () {
      state.error = "Не удалось повернуть фото";
      render();
    };
    img.src = state.sourceData;
  }
  function makeProcessedBlob(previewData) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var c = document.createElement("canvas");
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          var ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0);
          var data = ctx.getImageData(0, 0, c.width, c.height);
          var d = data.data;
          for (var i = 0; i < d.length; i += 4) {
            var g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
            g = (g - 128) * 1.45 + 128;
            g = g < 150 ? 0 : 255;
            d[i] = g; d[i + 1] = g; d[i + 2] = g;
          }
          ctx.putImageData(data, 0, 0);
          c.toBlob(function (blob) {
            c.width = 0; c.height = 0;
            if (blob) resolve(blob);
            else reject(new Error("Не удалось подготовить изображение"));
          }, "image/png");
        } catch (e) { reject(e); }
      };
      img.onerror = function () { reject(new Error("Не удалось обработать фото")); };
      img.src = previewData;
    });
  }

  function releaseOcrTemp() {
    if (state.ocrUrl) {
      try { URL.revokeObjectURL(state.ocrUrl); } catch (e) { }
      state.ocrUrl = "";
    }
    if (state.canvas) {
      try { state.canvas.width = 0; state.canvas.height = 0; } catch (e) { }
      state.canvas = null;
    }
  }

  function runOcr() {
    if (state.busy || !state.previewData) return;
    state.busy = true; state.error = ""; state.stage = "ocr";
    state.progress = "Подготовка изображения…"; state.progressPct = 0;
    var runId = ++state.runId;
    releaseOcrTemp();
    render();
    bumpWatchdog();
    makeProcessedBlob(state.previewData).then(function (blob) {
      if (runId !== state.runId) return null;
      bumpWatchdog();
      state.ocrUrl = URL.createObjectURL(blob);
      return getWorker().then(function (w) {
        if (runId !== state.runId) return null;
        bumpWatchdog();
        return w.recognize(state.ocrUrl, {}, { text: true, blocks: false, hocr: false, tsv: false });
      });
    }).then(function (res) {
      if (runId !== state.runId) return;
      clearWatchdog();
      releaseOcrTemp();
      state.busy = false;
      var data = (res && res.data) || {};
      state.text = data.text || "";
      state.records = parseOcrText(state.text, data.words || [], state.fallbackMonth || currentMonth());
      state.stage = "review";
      render();
    }).catch(function (err) {
      if (runId !== state.runId) return;
      clearWatchdog();
      terminateWorker();
      releaseOcrTemp();
      state.busy = false;
      state.stage = "review";
      state.records = [];
      state.error = "Ошибка распознавания: " + (err && err.message ? err.message : err);
      render();
    });
  }

  /* --------------------------------------------------- интерфейс */
  function ensureOverlay() {
    if (state.overlay) return state.overlay;
    var el = document.createElement("div");
    el.className = "ocr-overlay";
    el.id = "ocrOverlay";
    el.addEventListener("click", onClick);
    el.addEventListener("input", onInput);
    document.body.appendChild(el);
    state.overlay = el;
    return el;
  }
  function render() {
    var el = ensureOverlay();
    el.innerHTML = renderOverlay();
  }
  function updateProgressDom() {
    if (!state.overlay) return;
    var bar = state.overlay.querySelector(".ocr-progress-bar i");
    if (bar) bar.style.width = state.progressPct + "%";
    var txt = state.overlay.querySelector(".ocr-progress-text");
    if (txt) txt.textContent = state.progress + " " + state.progressPct + "%";
  }
  function renderOverlay() {
    var body;
    if (state.stage === "diff") body = renderDiffStage();
    else if (state.stage === "preview") body = renderPreviewStage();
    else if (state.stage === "ocr" || state.stage === "prepare") body = renderOcrStage();
    else body = renderReviewStage();
    return '<div class="ocr-shell">' +
      '<div class="ocr-head"><div><h2>Импорт фото выписки · двойная сверка OCR</h2>' +
      '<p>Распознавание идёт только на этом устройстве. Фото никуда не отправляется.</p></div>' +
      '<button type="button" class="btn ghost small" data-ocr-close="1">✕</button></div>' +
      (state.error ? '<div class="ocr-error">' + esc(state.error) + '</div>' : '') +
      body + '</div>';
  }
  function renderPhotoCol(showRotate) {
    return '<div class="ocr-photo-col">' +
      '<div class="ocr-photo-tools">' +
        '<button type="button" class="sch-icon-btn" data-ocr-zoom="out" aria-label="Уменьшить">−</button>' +
        '<span class="ocr-zoom-label">' + Math.round(state.zoom * 100) + '%</span>' +
        '<button type="button" class="sch-icon-btn" data-ocr-zoom="in" aria-label="Увеличить">+</button>' +
        '<button type="button" class="btn ghost small" data-ocr-zoom="reset">100%</button>' +
        (showRotate ? '<button type="button" class="btn ghost small" data-ocr-rotate="1"' + (state.busy ? ' disabled' : '') + '>↻ Повернуть на 90°</button>' : '') +
      '</div>' +
      '<div class="ocr-photo-wrap"><img class="ocr-photo" draggable="false" alt="Исходное фото выписки" src="' + esc(state.previewData) + '" style="transform:scale(' + state.zoom + ')"></div>' +
      '</div>';
  }
  function renderOcrStage() {
    return '<div class="ocr-progress-card">' +
      '<div class="ocr-progress-title">' + esc(state.progress || "Распознавание…") + '</div>' +
      '<div class="ocr-progress-bar"><i style="width:' + state.progressPct + '%"></i></div>' +
      '<div class="ocr-progress-text">' + esc((state.progress || "Распознавание…") + " " + state.progressPct + "%") + '</div>' +
      '<p class="sch-hint">Тёмный фон вокруг листа обрезан автоматически, лист приведён к ширине 1600 px, фото переведено в оттенки серого и бинаризовано. Обработка идёт последовательно, одна страница за раз.</p>' +
      '</div>' + renderPhotoCol();
  }
  function renderPreviewStage() {
    return '<div class="ocr-grid">' + renderPhotoCol(true) +
      '<div class="ocr-list-col">' +
        '<div class="ocr-card-info">' +
          '<h3>Проверьте фото перед распознаванием</h3>' +
          '<p class="sch-hint">Если текст на фото повёрнут боком или вверх ногами, нажмите «↻ Повернуть на 90°», пока фото не станет ровным. Затем нажмите «Распознать текст». Фото никуда не отправляется.</p>' +
        '</div>' +
        '<div class="ocr-top-actions">' +
          '<button type="button" class="btn ghost small" data-ocr-rotate="1"' + (state.busy ? ' disabled' : '') + '>↻ Повернуть на 90°</button>' +
        '</div>' +
      '</div></div>' +
      '<div class="ocr-foot">' +
        '<button type="button" class="btn ghost small" data-ocr-close="1">Отмена</button>' +
        '<button type="button" class="btn primary small" data-ocr-run="1"' + (state.busy ? ' disabled' : '') + '>Распознать текст →</button>' +
      '</div>';
  }
  function suspectClass(r, field) { return r.suspect && r.suspect[field] ? " ocr-suspect" : ""; }
  function selected(v, cur) { return v === cur ? " selected" : ""; }
  function placesSelect(field, r) {
    var cur = r[field] || "";
    return '<select data-ocr-field="' + field + '" data-id="' + esc(r.id) + '">' +
      '<option value=""' + selected("", cur) + '>—</option>' +
      '<option value="Д"' + selected("Д", cur) + '>Д</option>' +
      '<option value="М"' + selected("М", cur) + '>М</option>' +
      '<option value="Мко"' + selected("Мко", cur) + '>Мко</option>' +
      '</select>';
  }
  function renderRecordCard(r, idx) {
    var disabled = r.confirmed ? " disabled" : "";
    return '<div class="ocr-rec' + (r.confirmed ? " confirmed" : "") + '" data-ocr-card="' + esc(r.id) + '">' +
      '<div class="ocr-rec-head"><b>Смена ' + (idx + 1) + '</b>' +
      (r.confirmed ? '<span class="ocr-badge ok">✓ Подтверждена</span>' : '<span class="ocr-badge warn">Требует сверки</span>') + '</div>' +
      '<div class="ocr-fields">' +
        '<label class="' + suspectClass(r, "date").trim() + '">Дата<input type="date" data-ocr-field="date" data-id="' + esc(r.id) + '" value="' + esc(r.date || "") + '"></label>' +
        '<label class="' + suspectClass(r, "route").trim() + '">Маршрут<input type="text" data-ocr-field="route" data-id="' + esc(r.id) + '" maxlength="40" value="' + esc(r.route || "") + '"></label>' +
        '<label class="ocr-clear' + suspectClass(r, "reportTime") + '">Явка<input type="time" data-ocr-field="reportTime" data-id="' + esc(r.id) + '" value="' + esc(r.reportTime || "") + '"></label>' +
        '<label class="ocr-clear' + suspectClass(r, "handoverTime") + '">Сдача<input type="time" data-ocr-field="handoverTime" data-id="' + esc(r.id) + '" value="' + esc(r.handoverTime || "") + '"></label>' +
        '<label class="ocr-clear' + suspectClass(r, "reportPlace") + '">Место явки' + placesSelect("reportPlace", r) + '</label>' +
        '<label class="ocr-clear' + suspectClass(r, "handoverPlace") + '">Место сдачи' + placesSelect("handoverPlace", r) + '</label>' +
      '</div>' +
      '<div class="ocr-rec-foot">' +
        '<button type="button" class="btn primary small" data-ocr-confirm="' + esc(r.id) + '"' + (r.confirmed ? ' disabled' : '') + '>' +
          (r.confirmed ? '✓ Подтверждена' : '✓ Сверил(а) и подтвердить') + '</button>' +
      '</div>' +
    '</div>';
  }
  function renderReviewStage() {
    var recs = state.records || [];
    var confirmed = recs.filter(function (r) { return r.confirmed; }).length;
    var allOk = recs.length > 0 && confirmed === recs.length;
    var list = recs.length ? recs.map(renderRecordCard).join("") :
      '<div class="sch-empty">Смены не распознаны. Проверьте фото или нажмите «Повторить распознавание».</div>';
    return '<div class="ocr-grid">' + renderPhotoCol() +
      '<div class="ocr-list-col">' +
        '<div class="ocr-top-actions">' +
          '<button type="button" class="btn ghost small" data-ocr-retry="1"' + (state.busy ? ' disabled' : '') + '>↻ Повторить распознавание</button>' +
          '<span class="ocr-count">Подтверждено: ' + confirmed + ' из ' + recs.length + '</span>' +
        '</div>' +
        '<details class="ocr-raw"><summary>Показать сырой текст OCR</summary><pre>' + esc(state.text || "") + '</pre></details>' +
        '<div class="ocr-rec-list">' + list + '</div>' +
      '</div></div>' +
      '<div class="ocr-foot">' +
        '<button type="button" class="btn ghost small" data-ocr-close="1">Отмена</button>' +
        '<button type="button" class="btn primary small" data-ocr-diff="1"' + (allOk ? '' : ' disabled') + '>Сверить и сравнить (Diff) →</button>' +
      '</div>' +
      '<p class="sch-hint">Подсвеченные поля сомнительны: пустое значение или низкая уверенность OCR. Подтвердите каждую смену вручную. Автоматического изменения графика нет.</p>';
  }
  function shiftLine(sh) {
    if (!sh) return "—";
    var parts = [kindLabel(sh.kind)];
    if (sh.route) parts.push("маршрут " + sh.route);
    if (sh.kind === "shift") {
      parts.push((sh.reportTime || "—") + "–" + (sh.handoverTime || "—"));
      parts.push("явка " + (sh.reportPlace || "—") + " / сдача " + (sh.handoverPlace || "—"));
    }
    return parts.join(" · ");
  }
  function renderDiffItem(item, kind) {
    if (kind === "changed") {
      return '<div class="ocr-diff-item diff-changed"><b>' + esc(fmtDateFull(item.date)) + '</b>' +
        '<div class="ocr-diff-before">Было: ' + esc(shiftLine(item.before)) + '</div>' +
        '<div class="ocr-diff-arrow">→</div>' +
        '<div class="ocr-diff-after">Стало: ' + esc(shiftLine(item.after)) + '</div></div>';
    }
    return '<div class="ocr-diff-item ' + (kind === "added" ? "diff-added" : "diff-deleted") + '">' +
      '<b>' + esc(fmtDateFull(item.date)) + '</b><div>' + esc(shiftLine(item.shift)) + '</div></div>';
  }
  function renderDiffStage() {
    var d = state.diff || { added: [], changed: [], deleted: [] };
    var total = d.added.length + d.changed.length + d.deleted.length;
    var html = '<div class="ocr-diff-head"><h3>Сравнение с текущим графиком (Diff)</h3>' +
      '<p class="sch-hint">Перед применением автоматически создаётся резервная копия в IndexedDB. Смены без подтверждения не применяются.</p></div>';
    if (!total) {
      html += '<div class="sch-empty">Изменений не найдено — текущий график совпадает с распознанной выпиской.</div>';
    } else {
      if (d.added.length) html += '<div class="ocr-diff-group"><h4 class="diff-add-title">Добавленные смены · ' + d.added.length + '</h4>' + d.added.map(function (x) { return renderDiffItem(x, "added"); }).join("") + '</div>';
      if (d.changed.length) html += '<div class="ocr-diff-group"><h4 class="diff-change-title">Изменённые смены · ' + d.changed.length + '</h4>' + d.changed.map(function (x) { return renderDiffItem(x, "changed"); }).join("") + '</div>';
      if (d.deleted.length) html += '<div class="ocr-diff-group"><h4 class="diff-del-title">Удалённые смены · ' + d.deleted.length + '</h4>' + d.deleted.map(function (x) { return renderDiffItem(x, "deleted"); }).join("") + '</div>';
    }
    html += '<div class="ocr-foot">' +
      '<button type="button" class="btn ghost small" data-ocr-back="1"' + (state.applying ? ' disabled' : '') + '>← Назад к сверке</button>' +
      '<button type="button" class="btn ghost small" data-ocr-close="1"' + (state.applying ? ' disabled' : '') + '>Отмена</button>' +
      '<button type="button" class="btn primary small" data-ocr-apply="1"' + (total && !state.applying ? '' : ' disabled') + '>' +
        (state.applying ? 'Применение…' : 'Применить подтверждённые изменения') + '</button>' +
      '</div>';
    return html;
  }

  /* --------------------------------------------------- события */
  function findRecord(id) {
    for (var i = 0; i < state.records.length; i++) if (state.records[i].id === id) return state.records[i];
    return null;
  }
  function readRecordFromDom(id) {
    var r = findRecord(id);
    if (!r || !state.overlay) return r;
    state.overlay.querySelectorAll('[data-ocr-field][data-id="' + id + '"]').forEach(function (node) {
      var field = node.getAttribute("data-ocr-field");
      r[field] = node.value;
    });
    return r;
  }
  function allConfirmed() {
    return state.records.length > 0 && state.records.every(function (r) { return r.confirmed; });
  }
  function onClick(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    var b;
    if ((b = t.closest("[data-ocr-close]"))) { close(); return; }
    if ((b = t.closest("[data-ocr-zoom]"))) {
      var z = b.getAttribute("data-ocr-zoom");
      if (z === "in") state.zoom = Math.min(3, Math.round((state.zoom + 0.25) * 100) / 100);
      else if (z === "out") state.zoom = Math.max(0.5, Math.round((state.zoom - 0.25) * 100) / 100);
      else state.zoom = 1;
      render();
      return;
    }
    if ((b = t.closest("[data-ocr-rotate]"))) { rotatePreview(); return; }
    if ((b = t.closest("[data-ocr-run]"))) { runOcr(); return; }
    if ((b = t.closest("[data-ocr-retry]"))) {
      if (state.busy) return;
      state.records.forEach(function (r) { r.confirmed = false; });
      state.zoom = 1;
      runOcr();
      return;
    }
    if ((b = t.closest("[data-ocr-confirm]"))) {
      var id = b.getAttribute("data-ocr-confirm");
      var r = readRecordFromDom(id);
      if (!r) return;
      if (!validDateKey(r.date)) { state.error = "Укажите корректную дату смены"; render(); return; }
      if ((r.kind || "shift") === "shift") {
        r.reportTime = normTime(r.reportTime);
        r.handoverTime = normTime(r.handoverTime);
        if (!r.reportTime || !r.handoverTime) {
          state.error = "Укажите время явки и сдачи для смены " + fmtDateFull(r.date);
          render();
          return;
        }
      }
      state.error = "";
      r.confirmed = true;
      r.suspect = { date: false, route: false, reportTime: false, handoverTime: false, reportPlace: false, handoverPlace: false };
      render();
      return;
    }
    if ((b = t.closest("[data-ocr-diff]"))) {
      if (!allConfirmed()) return;
      var records = state.records.map(function (r) { return readRecordFromDom(r.id) || r; });
      state.records = records;
      state.imported = recordsToMonths(records);
      state.diff = computeDiff(state.imported, state.api.getMonths());
      state.stage = "diff";
      state.error = "";
      render();
      return;
    }
    if ((b = t.closest("[data-ocr-back]"))) {
      if (state.applying) return;
      state.stage = "review";
      render();
      return;
    }
    if ((b = t.closest("[data-ocr-apply]"))) {
      if (state.applying || !state.diff) return;
      var d = state.diff;
      var total = d.added.length + d.changed.length + d.deleted.length;
      if (!total) return;
      state.applying = true;
      state.error = "";
      render();
      var comment = "Импорт из фото (OCR): добавлено " + d.added.length + ", изменено " + d.changed.length +
        ", удалено " + d.deleted.length;
      Promise.resolve(state.api.applyImportedMonths(state.imported, comment)).then(function (ok) {
        if (ok) { close(); }
        else {
          state.applying = false;
          state.error = "Не удалось применить импорт. Проверьте место в хранилище.";
          render();
        }
      }).catch(function (err) {
        state.applying = false;
        state.error = "Ошибка применения: " + (err && err.message ? err.message : err);
        render();
      });
      return;
    }
  }
  function onInput(ev) {
    var t = ev.target;
    if (!t || !t.getAttribute) return;
    var field = t.getAttribute("data-ocr-field");
    if (!field) return;
    var id = t.getAttribute("data-id");
    var r = findRecord(id);
    if (!r) return;
    r[field] = t.value;
    if (r.suspect) r.suspect[field] = false;
    var label = t.closest("label");
    if (label) label.classList.remove("ocr-suspect");
    if (r.confirmed) {
      r.confirmed = false;
      render();
    }
  }

  /* --------------------------------------------------- запуск / очистка */
  function start(file, api) {
    if (!file || !api) return;
    cleanup(false);
    state.api = api;
    state.fallbackMonth = api.currentMonth ? api.currentMonth() : currentMonth();
    state.fileName = file.name || "";
    state.error = "";
    state.progress = "Подготовка изображения…";
    state.progressPct = 0;
    state.stage = "prepare";
    state.busy = true;
    state.records = [];
    state.diff = null;
    state.imported = null;
    state.zoom = 1;
    render();
    prepareImage(file).then(function (preview) {
      state.sourceData = preview;
      state.previewData = preview;
      state.rotation = 0;
      state.busy = false;
      state.stage = "preview";
      render();
    }).catch(function (err) {
      state.busy = false;
      state.stage = "review";
      state.error = "Не удалось подготовить фото: " + (err && err.message ? err.message : err);
      render();
    });
  }

  function releasePreview() {
    clearWatchdog();
    terminateWorker();
    releaseOcrTemp();
    state.previewData = "";
    state.sourceData = "";
    state.rotation = 0;
    if (state.overlay) {
      var img = state.overlay.querySelector(".ocr-photo");
      if (img) { try { img.src = ""; } catch (e) { } }
    }
  }
  function cleanup(removeOverlay) {
    state.runId++;
    clearWatchdog();
    terminateWorker();
    releasePreview();
    state.records = [];
    state.text = "";
    state.diff = null;
    state.imported = null;
    state.busy = false;
    state.applying = false;
    state.error = "";
    state.stage = "prepare";
    state.zoom = 1;
    if (removeOverlay !== false && state.overlay) {
      if (state.overlay.parentNode) state.overlay.parentNode.removeChild(state.overlay);
      state.overlay = null;
    }
  }
  function close() {
    cleanup(true);
  }

  window.MetroModules.ocrImport = {
    start: start,
    parseOcrText: parseOcrText,
    parseStatementText: parseStatementText,
    computeDiff: computeDiff,
    recordsToMonths: recordsToMonths,
    shiftSignature: shiftSignature,
    extractDate: extractDate,
    validDateKey: validDateKey,
    normTime: normTime,
    __state: state
  };
})();
