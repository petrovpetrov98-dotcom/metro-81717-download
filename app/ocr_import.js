/* ============================================================
   Метро 81-717 — офлайн-OCR и импорт выписки для «Графика» (v2.0.32)
   Android APK: нативный Google ML Kit Text Recognition (локально, офлайн).
   Браузер / iPhone: локальный Tesseract.js из www/ocr/ (без CDN).
   Плюс ручной импорт текста из буфера обмена.
   Строгий разбор: только реально распознанные символы корректного формата,
   без догадок, автозамен и восстановления цифр из соседних строк.
   ============================================================ */
(function () {
  "use strict";

  window.MetroModules = window.MetroModules || {};

  var FIELD_LABELS = {
    date: "Дата",
    route: "Маршрут",
    reportTime: "Явка",
    handoverTime: "Сдача",
    reportPlace: "Место явки",
    handoverPlace: "Место сдачи"
  };
  var ALL_FIELDS = ["date", "route", "reportTime", "handoverTime", "reportPlace", "handoverPlace"];
  var PLACE_VALUES = ["Д", "М", "Мко"];
  var KIND_LABELS = { shift: "Смена", off: "Выходной", vacation: "Отпуск", sick: "Больничный" };

  var state = {
    overlay: null,
    api: null,
    mode: "photo", // photo | paste
    engine: "", // mlkit | tesseract | paste
    previewData: "",
    originalData: "",
    sourceData: "",
    boundsInfo: null,
    showOriginal: false,
    ocrUrl: "",
    canvas: null,
    worker: null,
    workerPromise: null,
    scriptPromise: null,
    busy: false,
    applying: false,
    stage: "prepare", // prepare | preview | paste | ocr | review | diff
    progress: "",
    progressPct: 0,
    error: "",
    pasteError: "",
    pasteDraft: "",
    clipboardBusy: false,
    records: [],
    text: "",
    rawEngineText: "",
    zoom: 1,
    fallbackMonth: "",
    diff: null,
    imported: null,
    fileName: "",
    rotation: 0,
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
  function isTrue(v) { return v === true; }
  // Одиночная «В» (кириллица) или «B» (латиница) — статус «Выходной», а не маршрут.
  function isOffLetter(v) {
    var t = String(v == null ? "" : v).trim();
    return t === "В" || t === "в" || t === "B" || t === "b";
  }
  function recordKind(r) {
    if (!r) return "shift";
    var k = r.kind || "shift";
    if (k === "shift" && isOffLetter(r.route)) return "off";
    return k;
  }
  // Для «Выходной», «Отпуск» и «Больничный» поля смены не нужны и очищаются.
  function applyKindRules(r) {
    if (!r) return;
    var k = r.kind || "shift";
    if (k === "shift" && isOffLetter(r.route)) k = "off";
    r.kind = k;
    if (k !== "shift") {
      r.route = ""; r.reportTime = ""; r.handoverTime = "";
      r.reportPlace = ""; r.handoverPlace = "";
      if (!r.suspect) r.suspect = {};
      r.suspect.route = false; r.suspect.reportTime = false; r.suspect.handoverTime = false;
      r.suspect.reportPlace = false; r.suspect.handoverPlace = false;
    }
  }
  function anyError(errors) {
    if (!errors) return false;
    for (var i = 0; i < ALL_FIELDS.length; i++) if (isTrue(errors[ALL_FIELDS[i]])) return true;
    return false;
  }

  /* ------------------------------------------- строгий разбор текста OCR */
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
  // Время принимается только в реальном виде ЧЧ:ММ или ЧЧ.ММ (двоеточие/точка).
  // Запятая, слитные цифры (2000д, 01304, 550) и прочие искажения НЕ исправляются.
  var TIME_RE = /(?<![\d])([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d)(?!\s*[.\/]\s*\d)/g;
  function maskDates(line) {
    // Даты маскируются пробелами той же длины, чтобы «10.02.27» не дало ложное «02:27».
    return String(line || "")
      .replace(/\b\d{1,2}[.\/]\d{1,2}[.\/]\d{2,4}\b/g, function (m) { return new Array(m.length + 1).join(" "); })
      .replace(/\b\d{4}-\d{2}-\d{2}\b/g, function (m) { return new Array(m.length + 1).join(" "); });
  }
  function extractTimes(line) {
    var out = [], m;
    var masked = maskDates(line);
    TIME_RE.lastIndex = 0;
    while ((m = TIME_RE.exec(masked))) {
      var t = pad2(+m[1]) + ":" + m[2];
      out.push({ value: t, raw: m[0], pos: m.index });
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
      out.push({ value: val, raw: raw, pos: m.index + (m[0].length - raw.length) });
    }
    return out;
  }
  var STOP_WORDS = {
    "смена": 1, "смены": 1, "явка": 1, "сдача": 1, "маршрут": 1, "дата": 1, "время": 1,
    "выходной": 1, "отпуск": 1, "больничный": 1, "пн": 1, "вт": 1, "ср": 1, "чт": 1, "пт": 1,
    "сб": 1, "вс": 1, "итого": 1, "график": 1, "выписка": 1, "месяц": 1, "год": 1,
    "д": 1, "м": 1, "мко": 1, "в": 1, "от": 1, "б": 1, "на": 1, "по": 1
  };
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
  // Заменяет вхождения токенов пробелами той же длины, сохраняя позиции символов.
  function maskTokenOccurrences(str, token) {
    if (!token) return str;
    var re = new RegExp("(^|\\s)" + escRe(token) + "(?=\\s|$)", "g");
    return String(str || "").replace(re, function (m, sp) {
      return sp + new Array(token.length + 1).join(" ");
    });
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
  // Строгая проверка маршрута: 1–2 цифры (маршруты «1», «2», …), либо
  // буквенно-цифровой формат вида 8-3, Р-2, 4-2А, Р-3М1, П-3.
  // Числа из 3+ цифр (550, 01304) и «2000д» маршрутом НЕ считаются.
  function looksLikeRoute(tok) {
    if (!tok) return false;
    var t = String(tok).replace(/^[«»"'()]+|[«»"'()]+$/g, "");
    if (!t || t.length > 12) return false;
    if (/^\d{1,2}$/.test(t)) return true;
    if (/^\d{3,}/.test(t)) return false;
    if (/^[A-Za-zА-Яа-яЁё]{1,2}-\d{1,2}[A-Za-zА-Яа-яЁё0-9]{0,4}(?:-[A-Za-zА-Яа-яЁё0-9]{1,4})?$/.test(t)) return true;
    if (/^\d{1,2}-[A-Za-zА-Яа-яЁё0-9]{1,4}(?:-[A-Za-zА-Яа-яЁё0-9]{1,4})?$/.test(t)) return true;
    return false;
  }
  // Токены, похожие на слитные/искажённые цифры или время с неверным разделителем.
  function isMalformedToken(tok) {
    if (!tok) return false;
    var t = String(tok).replace(/^[«»"'()]+|[«»"'()]+$/g, "");
    if (!t) return false;
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return false; // это дата, а не искажённое время
    if (/^\d{1,2}[.\/]\d{1,2}[.\/]\d{2,4}$/.test(t)) return false; // 10.02.2027 — дата
    var tm = /^(\d{1,2})[.:](\d{2})$/.exec(t);
    if (tm) return !(+tm[1] <= 23 && +tm[2] <= 59); // 07:00 / 15.32 — время; 97:90 / 25:00 — искажённое время
    if (/^\d{3,}[A-Za-zА-Яа-яЁё]?$/.test(t)) return true; // 550, 01304, 2000д
    if (/^\d+[A-Za-zА-Яа-яЁё]+\d*$/.test(t)) return true; // 20оо, 15ЗО
    if (/^\d+[.,:;]+\d+(?:[.,:;]+\d+)*$/.test(t)) return true; // 15,32 (запятая), 15:3:0
    return false;
  }
  var STATEMENT_SKIP_RE = /(выписк|график|работ|бригад|табел|месяц|\bгод\b|итого|подпис|\bдата\b|явка|сдача|\bмаршрут\b|\bчисло\b|\bчас\b)/i;

  // Начало строки с дня месяца (1–31), но НЕ время «07:00»/«07.00» и не дата.
  var DAY_START_RE = /^(\d{1,2})(?![\d:.])/;
  function isLoneDateOrDay(text) {
    var t = String(text || "").trim();
    if (/^\d{1,2}[.\/]\d{1,2}[.\/]\d{2,4}$/.test(t) || /^\d{4}-\d{2}-\d{2}$/.test(t)) return !!extractDate(t, "");
    var m = /^(\d{1,2})$/.exec(t);
    return !!(m && +m[1] >= 1 && +m[1] <= 31);
  }
  // Разбивает текст на логические строки. Переносы внутри ячеек склеиваются
  // только с незаполненной предыдущей строкой-фрагментом; соседние строки
  // (с датой/днём/маршрутом/двумя временами) никогда не склеиваются вслепую.
  function preprocessLines(rawLines) {
    var cleaned = [];
    (rawLines || []).forEach(function (orig) {
      var cl = cleanOcrLine(orig);
      if (cl) cleaned.push(cl);
    });
    var logical = [];
    var pendingDate = "";
    function rowInfo(text) {
      var times = extractTimes(text);
      var places = extractPlaces(text);
      var fullDate = extractDate(text, "");
      var dayM = DAY_START_RE.exec(text);
      var firstTok = text.split(/\s+/)[0] || "";
      var dayStart = !!dayM && !(firstTok !== dayM[1] && looksLikeRoute(firstTok));
      var header = STATEMENT_SKIP_RE.test(text) && times.length === 0;
      var kindRow = /выходн|отпуск|больничн/i.test(text) || /(^|\s)[ВB](?=\s|$|\.)/.test(text) || /(^|\s)(ОТ|Б)(?=\s|$)/.test(text);
      var routeLike = [];
      text.split(/\s+/).forEach(function (tok) {
        var t = tok.replace(/^[«»"'()]+|[«»"'()]+$/g, "");
        if (!t || STOP_WORDS[t.toLowerCase()] || isMalformedToken(t)) return;
        if (looksLikeRoute(t)) routeLike.push(t);
      });
      // после даты/времени/мест токены вида «1» могут быть маршрутом; для эвристики берём все
      var dateRawNo = fullDate ? fullDate.raw : "";
      var rough = { times: times.length, places: places.length, hasRoute: routeLike.length > 0, fullDate: !!fullDate, dayStart: dayStart, header: header, kindRow: kindRow, routeOnly: routeLike.length > 0 && times.length === 0 && places.length === 0, dateRawNo: dateRawNo };
      if (routeLike.length === 1 && dayStart && dayM && routeLike[0] === dayM[1]) rough.hasRoute = false;
      return rough;
    }
    for (var i = 0; i < cleaned.length; i++) {
      var cl = cleaned[i];
      // Строка только с датой (или только с числом месяца) — возможное начало
      // перенесённой строки таблицы. Сама по себе она не является сменой.
      if (pendingDate) {
        var infoP = rowInfo(cl);
        var fragNext = !infoP.header && !infoP.fullDate && !infoP.dayStart && !infoP.kindRow && !isLoneDateOrDay(cl);
        if (fragNext) {
          cl = pendingDate + " " + cl;
          pendingDate = "";
        } else {
          logical.push({ text: pendingDate, parts: [pendingDate] });
          pendingDate = "";
        }
      }
      if (isLoneDateOrDay(cl)) { pendingDate = cl; continue; }
      var info = rowInfo(cl);
      if (info.header) { logical.push({ text: cl, parts: [cl] }); continue; }
      var prev = logical.length ? logical[logical.length - 1] : null;
      if (prev && !prev.info) prev.info = rowInfo(prev.text);
      var joined = false;
      if (prev && prev.info && !prev.info.header && !info.fullDate && !info.dayStart && !info.kindRow) {
        var p = prev.info;
        var prevIncomplete = p.times < 2 || p.places < 2 || !p.hasRoute || p.kindRow;
        if (prevIncomplete) {
          var frag = false;
          if (!info.hasRoute && (info.times > 0 || info.places > 0)) frag = true;
          else if (info.routeOnly && !p.hasRoute && (p.times > 0 || p.fullDate || p.dayStart)) frag = true;
          else if (info.times === 0 && info.places > 0) frag = true;
          if (frag) {
            prev.text += " " + cl;
            prev.parts.push(cl);
            prev.info = rowInfo(prev.text);
            joined = true;
          }
        }
      }
      if (!joined) logical.push({ text: cl, parts: [cl], info: info });
    }
    if (pendingDate) logical.push({ text: pendingDate, parts: [pendingDate] });
    return logical;
  }

  function parseStatementText(text, words, fallbackMonth) {
    var fb = fallbackMonth || currentMonth();
    var mp = /^(\d{4})-(\d{2})$/.exec(fb);
    var year = mp ? +mp[1] : new Date().getFullYear();
    var month = mp ? +mp[2] : (new Date().getMonth() + 1);
    var dim = daysInMonth(year, month);
    var confMap = makeConfMap(words);
    var logical = preprocessLines(String(text || "").split(/\r?\n/));
    var records = [];
    var lastDay = 0;
    logical.forEach(function (entry) {
      var line = entry.text;
      var times = extractTimes(line);
      if (STATEMENT_SKIP_RE.test(line) && times.length === 0) return;
      var kindText = "";
      if (/выходн/i.test(line)) kindText = "off";
      else if (/отпуск/i.test(line) || /(^|\s)ОТ(?=\s|$)/.test(line)) kindText = "vacation";
      else if (/больничн/i.test(line) || /(^|\s)Б(?=\s|$)/.test(line)) kindText = "sick";
      var offRouteMatch = /(?:маршрут|м-?т|марш\.?|№)\s*[:.]?\s*([ВB])(?=\s|$|[.,;])/.exec(line);
      var isOffChar = /(^|\s)[ВB](?=\s|$|\.)/.test(line) || !!offRouteMatch;

      var fullDate = extractDate(line, "");
      if (fullDate && !validDateKey(fullDate.key)) fullDate = null;
      var invalidDateToken = false;
      if (!fullDate) {
        var dateLike = /\b\d{1,2}[.\/]\d{1,2}[.\/]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/.exec(line);
        if (dateLike) invalidDateToken = true;
      }
      var dayMatch = DAY_START_RE.exec(line);
      var dayRaw = dayMatch ? dayMatch[1] : "";
      var firstToken = line.split(/\s+/)[0] || "";
      if (dayMatch && firstToken !== dayRaw && looksLikeRoute(firstToken)) dayMatch = null;
      var placesProbe = extractPlaces(line);
      var hasDataAnchor = !!fullDate || invalidDateToken || !!dayMatch;
      var hasAnyToken = false, hasMalformedProbe = false, hasRouteProbe = false;
      line.split(/\s+/).forEach(function (tk) {
        var t = tk.replace(/^[«»"'()]+|[«»"'()]+$/g, "");
        if (!t || STOP_WORDS[t.toLowerCase()]) return;
        if (isMalformedToken(t)) { hasMalformedProbe = true; hasAnyToken = true; return; }
        if (looksLikeRoute(t)) { hasRouteProbe = true; hasAnyToken = true; }
      });

      var kind = "shift";
      if (times.length >= 1) kind = "shift";
      else if (kindText) kind = kindText;
      else if (isOffChar && !hasMalformedProbe && (times.length === 0 || !!offRouteMatch)) kind = "off";
      // Строка с датой/днём и остальными полями, но без распознанного времени —
      // это черновик смены с ошибкой распознавания, его нельзя молча выбрасывать.
      else if (hasDataAnchor && (hasRouteProbe || hasMalformedProbe || placesProbe.length > 0)) kind = "shift";
      else return;
      var explicitDay = null;
      var dayInvalid = false;
      if (dayMatch && !fullDate) {
        var dn = +dayMatch[1];
        if (dn >= 1 && dn <= 31) explicitDay = dn;
        else { dayRaw = ""; dayInvalid = true; }
      } else if (!dayMatch) dayRaw = "";
      var places = extractPlaces(line);

      var dateKey = "", inferred = false, dateError = false;
      if (fullDate) dateKey = fullDate.key;
      else if (invalidDateToken || dayInvalid) { dateKey = ""; dateError = true; }
      else if (explicitDay != null) {
        if (explicitDay < 1 || explicitDay > dim) { dateKey = ""; dateError = true; }
        else dateKey = keyOf(year, month, explicitDay);
      } else {
        if (times.length === 0) return;
        if (lastDay >= dim) { dateKey = ""; dateError = true; }
        else {
          explicitDay = lastDay + 1;
          dateKey = keyOf(year, month, explicitDay);
          inferred = true;
          dateError = true; // день по порядку строк — только для сверки, не автоисправление
        }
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

      var route = "", routeAmbiguous = false;
      if (kind === "shift") {
        var explicitRoute = /(?:маршрут|м-?т|марш\.?|№)\s*[:.]?\s*([A-Za-zА-Яа-яЁё0-9\-]{1,10})/i.exec(line);
        if (explicitRoute) {
          var exTok = explicitRoute[1].replace(/[.,;:]+$/, "");
          if (isOffLetter(exTok)) { /* одиночная В/B — статус выходного, не маршрут */ }
          else if (looksLikeRoute(exTok)) route = exTok;
          else routeAmbiguous = true;
        } else {
          // Маршрут ищем только до первого времени: токены после времён относятся
          // к колонкам мест и не должны становиться «вторым маршрутом».
          var routeLine = line;
          if (fullDate) routeLine = maskTokenOccurrences(routeLine, fullDate.raw);
          else if (dayRaw) routeLine = maskTokenOccurrences(routeLine, dayRaw);
          times.forEach(function (t) { routeLine = maskTokenOccurrences(routeLine, t.raw); });
          places.forEach(function (p) { routeLine = maskTokenOccurrences(routeLine, p.raw); });
          var routeLimit = times.length ? times[0].pos : Infinity;
          var rtRe = /\S+/g, rm;
          while ((rm = rtRe.exec(routeLine))) {
            if (rm.index >= routeLimit) continue;
            var tok = rm[0].replace(/^[«»"'()]+|[«»"'()]+$/g, "");
            if (!tok) continue;
            if (STOP_WORDS[tok.toLowerCase()]) continue;
            if (isMalformedToken(tok)) continue;
            if (looksLikeRoute(tok)) {
              if (!route) route = tok;
              else if (tok !== route) routeAmbiguous = true;
            }
          }
        }
      }

      var malformedTokens = [], extraRouteTokens = [];
      if (kind === "shift") {
        var consumed = {};
        var consume = function (v) {
          if (!v) return;
          var k = String(v).replace(/^[«»"'()]+|[«»"'()]+$/g, "").toLowerCase();
          if (k) consumed[k] = (consumed[k] || 0) + 1;
        };
        if (fullDate) consume(fullDate.raw);
        if (!fullDate && dayRaw) consume(dayRaw);
        times.forEach(function (t) { consume(t.raw); });
        places.forEach(function (p) { consume(p.raw); });
        if (route) consume(route);
        var tokRe = /\S+/g, mm;
        while ((mm = tokRe.exec(line))) {
          var rawTok = mm[0];
          var cleanTok = rawTok.replace(/^[«»"'()]+|[«»"'()]+$/g, "");
          if (!cleanTok) continue;
          var lk = cleanTok.toLowerCase();
          if (consumed[lk] > 0) { consumed[lk]--; continue; }
          if (STOP_WORDS[lk]) continue;
          if (/^[ВB]$/.test(cleanTok)) continue;
          if (isMalformedToken(cleanTok)) { malformedTokens.push({ text: cleanTok, pos: mm.index }); continue; }
          if (looksLikeRoute(cleanTok)) extraRouteTokens.push({ text: cleanTok, pos: mm.index });
        }
      }

      // Позиционное распределение времён по слотам «Явка» → «Сдача».
      // Искажённый токен (15,32 / 2000д / 01304 / 550) занимает свою позицию
      // и оставляет поле пустым с ошибкой, а не сдвигает следующее время и
      // не превращается в догадку. Всё, что не распознано, остаётся пустым.
      if (kind === "shift" && isOffLetter(route)) kind = "off";
      var errors = { date: false, route: false, reportTime: false, handoverTime: false, reportPlace: false, handoverPlace: false };
      if (dateError || !dateKey) errors.date = true;
      var slotVal = ["", ""], slotRaw = ["", ""], slotErr = [false, false];
      var badAsTime = [];
      if (kind === "shift") {
        errors.route = !route || routeAmbiguous || extraRouteTokens.length > 0;
        errors.reportPlace = !places[0] || places.length > 2;
        errors.handoverPlace = !places[1] || places.length > 2;

        var toks = [], tr;
        var tokScan = /\S+/g;
        while ((tr = tokScan.exec(line))) {
          toks.push({ raw: tr[0], clean: tr[0].replace(/^[«»"'()]+|[«»"'()]+$/g, ""), pos: tr.index });
        }
        var dateEnd = 0;
        if (fullDate) {
          for (var di = 0; di < toks.length; di++) if (toks[di].clean === fullDate.raw) { dateEnd = toks[di].pos + toks[di].raw.length; break; }
        } else if (dayRaw && toks.length && toks[0].clean === dayRaw) {
          dateEnd = toks[0].pos + toks[0].raw.length;
        }
        var routeEnd = 0;
        if (route) {
          for (var ri = 0; ri < toks.length; ri++) {
            if (toks[ri].pos >= dateEnd && toks[ri].clean.toLowerCase() === route.toLowerCase()) { routeEnd = toks[ri].pos + toks[ri].raw.length; break; }
          }
        }
        var placesPos = places.length ? places[0].pos : Infinity;
        var seq = [];
        times.forEach(function (t) { seq.push({ pos: t.pos, value: t.value, raw: t.raw, bad: false }); });
        if (times.length <= 2) {
          malformedTokens.forEach(function (mt) {
            if (!(mt.pos > Math.max(dateEnd, routeEnd))) return;
            if (mt.pos >= placesPos) return;
            // Если маршрут не распознан, искажённый токен ПЕРЕД первым временем —
            // это колонка маршрута (например, 550), а не время.
            if (!route && times.length && mt.pos < times[0].pos) return;
            seq.push({ pos: mt.pos, value: "", raw: mt.text, bad: true, malformed: true });
            badAsTime.push(mt);
          });
        }
        seq.sort(function (a, b) { return a.pos - b.pos; });
        var overflow = seq.length > 2;
        for (var si = 0; si < 2 && si < seq.length; si++) {
          if (seq[si].bad) { slotErr[si] = true; }
          else { slotVal[si] = seq[si].value; slotRaw[si] = seq[si].raw; }
        }
        if (!slotVal[0]) slotErr[0] = true;
        if (!slotVal[1]) slotErr[1] = true;
        if (overflow) { slotErr[0] = true; slotErr[1] = true; }
        errors.reportTime = slotErr[0];
        errors.handoverTime = slotErr[1];

        var placesRegion = false, extraRegion = false;
        malformedTokens.forEach(function (mt) {
          if (badAsTime.indexOf(mt) >= 0) return;
          if (places.length < 2) placesRegion = true;
          else extraRegion = true;
        });
        if (placesRegion) { errors.reportPlace = true; errors.handoverPlace = true; }
        if (extraRegion) errors.route = true;
      }

      var suspect = {
        date: inferred || !dateKey || (fullDate ? lowConf(confMap, fullDate.raw) : (dayRaw ? lowConf(confMap, dayRaw) : true)),
        route: kind === "shift" && (!route || lowConf(confMap, route)),
        reportTime: kind === "shift" && (!slotVal[0] || lowConf(confMap, slotRaw[0])),
        handoverTime: kind === "shift" && (!slotVal[1] || lowConf(confMap, slotRaw[1])),
        reportPlace: kind === "shift" && (!places[0] || lowConf(confMap, places[0].raw)),
        handoverPlace: kind === "shift" && (!places[1] || lowConf(confMap, places[1].raw))
      };
      var rec = {
        id: uid("r" + records.length + "_"),
        date: dateKey,
        kind: kind,
        route: kind === "shift" ? route : "",
        reportTime: kind === "shift" ? slotVal[0] : "",
        handoverTime: kind === "shift" ? slotVal[1] : "",
        reportPlace: kind === "shift" && places[0] ? places[0].value : "",
        handoverPlace: kind === "shift" && places[1] ? places[1].value : "",
        raw: line,
        rawParts: entry.parts || [line],
        confirmed: false,
        suspect: suspect,
        errors: errors
      };
      if (dateKey) {
        var dd = +dateKey.slice(8, 10);
        if (dd) lastDay = dd;
      }
      records.push(rec);
    });
    return records;
  }
  function parseOcrText(text, words, fallbackMonth) {
    return parseStatementText(text, words, fallbackMonth);
  }

  /* ------------------------------------------- проверка записей перед сохранением */
  function validateRecord(r) {
    var errs = { date: false, route: false, reportTime: false, handoverTime: false, reportPlace: false, handoverPlace: false };
    if (r) {
      applyKindRules(r);
      var kind = r.kind || "shift";
      if (!validDateKey(r.date)) errs.date = true;
      if (kind === "shift") {
        if (!r.route || !looksLikeRoute(String(r.route).trim())) errs.route = true;
        if (!normTime(r.reportTime)) errs.reportTime = true;
        if (!normTime(r.handoverTime)) errs.handoverTime = true;
        if (PLACE_VALUES.indexOf(r.reportPlace || "") < 0) errs.reportPlace = true;
        if (PLACE_VALUES.indexOf(r.handoverPlace || "") < 0) errs.handoverPlace = true;
      }
      r.errors = errs;
    }
    return errs;
  }
  function recordHasErrors(r) {
    if (!r) return true;
    if (!r.errors) return anyError(validateRecord(r));
    return anyError(r.errors);
  }
  function revalidateField(r, field) {
    if (!r) return false;
    if (!r.errors) r.errors = {};
    if (field === "route") {
      r.route = String(r.route || "").trim();
      if (isOffLetter(r.route)) {
        // Ввели «В»/«B» в маршрут — это выходной: требования к явке и сдаче снимаются
        r.kind = "off";
        applyKindRules(r);
        for (var i = 0; i < ALL_FIELDS.length; i++) r.errors[ALL_FIELDS[i]] = false;
        if (!validDateKey(r.date)) r.errors.date = true;
        if (r.suspect) for (var j = 0; j < ALL_FIELDS.length; j++) if (ALL_FIELDS[j] !== "date") r.suspect[ALL_FIELDS[j]] = false;
        return !r.errors.date;
      }
    }
    applyKindRules(r);
    var kind = r.kind || "shift";
    var ok = true;
    if (field === "date") ok = validDateKey(r.date);
    else if (field === "route") {
      ok = kind !== "shift" || looksLikeRoute(r.route);
    } else if (field === "reportTime" || field === "handoverTime") {
      ok = kind !== "shift" || !!normTime(r[field]);
    } else if (field === "reportPlace" || field === "handoverPlace") {
      ok = kind !== "shift" || PLACE_VALUES.indexOf(r[field] || "") >= 0;
    }
    r.errors[field] = !ok;
    if (ok && r.suspect) r.suspect[field] = false;
    return ok;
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
  // В график попадают только полностью корректные записи. Строки с ошибкой
  // распознавания не сохраняются, splitGroupId не назначается (без автослияния).
  function recordsToMonths(records) {
    var months = {};
    (records || []).forEach(function (r) {
      if (!r) return;
      var errs = r.errors ? r.errors : validateRecord(r);
      if (anyError(errs)) return;
      if (!validDateKey(r.date)) return;
      var m = r.date.slice(0, 7);
      if (!months[m]) months[m] = { month: m, days: {}, trash: [], normOverrideMin: null };
      var kind = r.kind || "shift";
      var rt = kind === "shift" ? normTime(r.reportTime) : "";
      var ht = kind === "shift" ? normTime(r.handoverTime) : "";
      if (kind === "shift") {
        if (!rt || !ht) return;
        if (!looksLikeRoute(String(r.route || "").trim())) return;
        if (PLACE_VALUES.indexOf(r.reportPlace || "") < 0 || PLACE_VALUES.indexOf(r.handoverPlace || "") < 0) return;
      }
      months[m].days[r.date] = {
        id: r.id || uid("s"), date: r.date, kind: kind,
        route: kind === "shift" ? (r.route || "") : "",
        reportTime: rt,
        handoverTime: ht,
        reportPlace: kind === "shift" ? (r.reportPlace || "") : "",
        handoverPlace: kind === "shift" ? (r.handoverPlace || "") : "",
        confirmed: false, source: "import", imported: true, updatedAt: Date.now()
      };
    });
    return months;
  }

  /* --------------------------------------------------- подготовка фото */
  function percentileFromHist(hist, total, p) {
    if (!total) return 0;
    var target = total * p, acc = 0;
    for (var i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i; }
    return 255;
  }
  function bestBand(counts, len, minCount, maxGap) {
    var best = null, bestScore = 0;
    var i = 0;
    while (i < len) {
      while (i < len && counts[i] < minCount) i++;
      if (i >= len) break;
      var a = i, last = i, score = 0;
      while (i < len) {
        if (counts[i] >= minCount) { last = i; score += counts[i]; i++; }
        else {
          var j = i;
          while (j < len && counts[j] < minCount && j - i <= maxGap) j++;
          if (j < len && counts[j] >= minCount) i = j;
          else break;
        }
      }
      if (score > bestScore) { bestScore = score; best = { a: a, b: last + 1 }; }
      if (i === last) i++;
    }
    return best;
  }
  // Чистая функция поиска листа бумаги на фото (без DOM, проверяется в Node).
  // gray — яркость 0..255, sat — насыщенность 0..1 (может быть null).
  // Учитывает серые листы и тени через адаптивный порог; при неуверенности
  // возвращает reliable:false — тогда фото не обрезается вслепую.
  function findSheetBounds(gray, sat, w, h) {
    var full = { x0: 0, y0: 0, x1: w, y1: h, reliable: false, reason: "bad-input" };
    if (!gray || w < 40 || h < 40 || gray.length < w * h) return full;
    var bw = Math.max(2, Math.round(Math.min(w, h) * 0.035));
    var borderHist = new Uint32Array(256), centerHist = new Uint32Array(256);
    var borderN = 0, centerN = 0;
    var cx0 = Math.floor(w * 0.25), cx1 = Math.ceil(w * 0.75), cy0 = Math.floor(h * 0.25), cy1 = Math.ceil(h * 0.75);
    var x, y;
    for (y = 0; y < h; y++) {
      var edgeRow = (y < bw || y >= h - bw);
      for (x = 0; x < w; x++) {
        var v = gray[y * w + x] | 0;
        if (v < 0) v = 0; else if (v > 255) v = 255;
        if (edgeRow || x < bw || x >= w - bw) { borderHist[v]++; borderN++; }
        if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) { centerHist[v]++; centerN++; }
      }
    }
    var b50 = percentileFromHist(borderHist, borderN, 0.5);
    var b75 = percentileFromHist(borderHist, borderN, 0.75);
    var c50 = percentileFromHist(centerHist, centerN, 0.5);
    var c75 = percentileFromHist(centerHist, centerN, 0.75);
    var contrast = c50 - b50;
    full.reason = "no-contrast";
    full.borderP50 = b50; full.borderP75 = b75; full.centerP50 = c50; full.centerP75 = c75;
    if (contrast < 18) return full;
    var base = Math.min(b75, Math.max(b50, c50 - 10));
    if (c50 - base < 10) base = b50;
    var thr = base + 0.34 * (c50 - base);
    thr = Math.max(45, Math.min(215, Math.round(thr)));
    full.threshold = thr;
    var total = w * h;
    var rowCounts = new Uint32Array(h), colCounts = new Uint32Array(w);
    var paperTotal = 0;
    for (y = 0; y < h; y++) {
      var row = y * w;
      for (x = 0; x < w; x++) {
        var idx = row + x;
        if (gray[idx] < thr) continue;
        if (sat && sat[idx] > 0.58) continue;
        rowCounts[y]++; colCounts[x]++; paperTotal++;
      }
    }
    if (paperTotal / total < 0.08) { full.reason = "too-few-paper"; return full; }
    var peakRow = 0, peakCol = 0;
    for (y = 0; y < h; y++) if (rowCounts[y] > peakRow) peakRow = rowCounts[y];
    for (x = 0; x < w; x++) if (colCounts[x] > peakCol) peakCol = colCounts[x];
    if (peakRow < w * 0.25 || peakCol < h * 0.20) { full.reason = "weak-profile"; return full; }
    // 1) полоса строк, где достаточно светлых пикселей
    var minRow = Math.max(4, Math.round(w * 0.10), Math.round(peakRow * 0.16));
    var rb = bestBand(rowCounts, h, minRow, Math.max(2, Math.round(h * 0.012)));
    if (!rb || rb.b - rb.a < h * 0.14) { full.reason = "rows"; return full; }
    var yA = rb.a, yB = rb.b;
    // 2) столбцы внутри найденной полосы строк
    var colCounts2 = new Uint32Array(w);
    for (y = yA; y < yB; y++) {
      var row2 = y * w;
      for (x = 0; x < w; x++) {
        var id2 = row2 + x;
        if (gray[id2] >= thr && (!sat || sat[id2] <= 0.58)) colCounts2[x]++;
      }
    }
    var bandH = yB - yA;
    var cb = bestBand(colCounts2, w, Math.max(4, Math.round(bandH * 0.12)), Math.max(2, Math.round(w * 0.015)));
    if (!cb || cb.b - cb.a < w * 0.18) { full.reason = "cols"; return full; }
    var xA = cb.a, xB = cb.b;
    // 3) уточняем полосу строк внутри найденных столбцов
    var rowCounts3 = new Uint32Array(h);
    for (y = 0; y < h; y++) {
      var row3 = y * w, cnt3 = 0;
      for (x = xA; x < xB; x++) {
        var id3 = row3 + x;
        if (gray[id3] >= thr && (!sat || sat[id3] <= 0.58)) cnt3++;
      }
      rowCounts3[y] = cnt3;
    }
    var rb2 = bestBand(rowCounts3, h, Math.max(4, Math.round((xB - xA) * 0.12)), Math.max(2, Math.round(h * 0.012)));
    if (rb2) { yA = rb2.a; yB = rb2.b; }
    var bwid = xB - xA, bhei = yB - yA;
    if (bwid < w * 0.20 || bhei < h * 0.14 || bwid * bhei < total * 0.10) { full.reason = "tiny-box"; return full; }
    var inside = 0, insidePaper = 0;
    for (y = yA; y < yB; y++) {
      var row4 = y * w;
      for (x = xA; x < xB; x++) {
        var id4 = row4 + x; inside++;
        if (gray[id4] >= thr && (!sat || sat[id4] <= 0.58)) insidePaper++;
      }
    }
    var fillBox = insidePaper / Math.max(1, inside);
    if (fillBox < 0.42) { full.reason = "low-fill"; return full; }
    var midX = (xA + xB) >> 1, midY = (yA + yB) >> 1;
    var centerLuma = 0, cn = 0;
    var ry = Math.max(2, Math.round(bhei * 0.2)), rx = Math.max(2, Math.round(bwid * 0.2));
    for (y = Math.max(0, midY - ry); y < Math.min(h, midY + ry); y++) {
      for (x = Math.max(0, midX - rx); x < Math.min(w, midX + rx); x++) { centerLuma += gray[y * w + x]; cn++; }
    }
    if (!cn || centerLuma / cn < thr + 3) { full.reason = "dark-center"; return full; }
    var nearFull = xA <= w * 0.025 && yA <= h * 0.025 && xB >= w * 0.975 && yB >= h * 0.975;
    if (nearFull) {
      full.reason = "no-crop-needed"; full.fill = fillBox; full.box = { x0: xA, y0: yA, x1: xB, y1: yB };
      return full;
    }
    return { x0: xA, y0: yA, x1: xB, y1: yB, reliable: true, reason: "ok", threshold: thr, fill: fillBox, contrast: contrast };
  }

  function loadImageDataUrl(dataUrl) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("Не удалось открыть изображение")); };
      img.src = dataUrl;
    });
  }
  function prepareImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
          // 1) уменьшенная копия для анализа границ листа
          var scanScale = Math.min(1, 900 / Math.max(nw, nh));
          var sw = Math.max(1, Math.round(nw * scanScale));
          var sh = Math.max(1, Math.round(nh * scanScale));
          var sc = document.createElement("canvas");
          sc.width = sw; sc.height = sh;
          var sctx = sc.getContext("2d");
          sctx.drawImage(img, 0, 0, sw, sh);
          var info = { x0: 0, y0: 0, x1: sw, y1: sh, reliable: false, reason: "no-scan" };
          try {
            var data = sctx.getImageData(0, 0, sw, sh).data;
            var gray = new Uint8Array(sw * sh), sat = new Float32Array(sw * sh);
            for (var p = 0, q = 0; p < data.length; p += 4, q++) {
              var r = data[p], g = data[p + 1], b = data[p + 2];
              gray[q] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
              var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
              sat[q] = mx > 0 ? (mx - mn) / mx : 0;
            }
            info = findSheetBounds(gray, sat, sw, sh);
          } catch (scanErr) { /* анализ недоступен — используем всё фото */ }
          sc.width = 0; sc.height = 0;
          var box = { x0: 0, y0: 0, x1: nw, y1: nh };
          if (info.reliable) {
            var padScan = Math.max(6, Math.round(Math.min(sw, sh) * 0.018));
            var bx0 = Math.max(0, info.x0 - padScan), by0 = Math.max(0, info.y0 - padScan);
            var bx1 = Math.min(sw, info.x1 + padScan), by1 = Math.min(sh, info.y1 + padScan);
            box = {
              x0: Math.max(0, Math.floor(bx0 / scanScale)), y0: Math.max(0, Math.floor(by0 / scanScale)),
              x1: Math.min(nw, Math.ceil(bx1 / scanScale)), y1: Math.min(nh, Math.ceil(by1 / scanScale))
            };
            if (box.x1 - box.x0 < nw * 0.15 || box.y1 - box.y0 < nh * 0.10) box = { x0: 0, y0: 0, x1: nw, y1: nh };
          }
          // 2) подготовленный лист: мелкий текст увеличиваем до ширины ~1800 px
          var cw = box.x1 - box.x0, ch = box.y1 - box.y0;
          var targetW = 1800;
          var scale = targetW / Math.max(1, cw);
          if (ch * scale > 6500) scale = 6500 / ch;
          var w = Math.max(1, Math.round(cw * scale));
          var h = Math.max(1, Math.round(ch * scale));
          var c = document.createElement("canvas");
          c.width = w; c.height = h;
          var ctx = c.getContext("2d");
          ctx.imageSmoothingEnabled = true;
          if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, box.x0, box.y0, cw, ch, 0, 0, w, h);
          var preview = c.toDataURL("image/jpeg", 0.87);
          c.width = 0; c.height = 0;
          // 3) исходное фото целиком — сохраняем для сверки и показа пользователю
          var os = Math.min(1, 2000 / Math.max(nw, nh));
          var ow = Math.max(1, Math.round(nw * os)), oh = Math.max(1, Math.round(nh * os));
          var oc = document.createElement("canvas");
          oc.width = ow; oc.height = oh;
          var octx = oc.getContext("2d");
          octx.drawImage(img, 0, 0, ow, oh);
          var original = oc.toDataURL("image/jpeg", 0.82);
          oc.width = 0; oc.height = 0;
          URL.revokeObjectURL(url);
          resolve({
            preview: preview, original: original,
            bounds: { reliable: !!info.reliable, reason: info.reason || "", threshold: info.threshold || 0, box: box }
          });
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Не удалось открыть фото")); };
      img.src = url;
    });
  }
  function rotatePreview() {
    if (state.busy) return;
    var src = state.sourceData || state.previewData;
    if (!src) return;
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
        var rotated = c.toDataURL("image/jpeg", 0.87);
        state.previewData = rotated;
        state.sourceData = rotated;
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
    img.src = src;
  }
  // Мягкая подготовка для OCR: оттенки серого + локальное выравнивание фона
  // (интегральное изображение) + мягкая растяжка контраста. Без жёсткой
  // бинаризации: тонкие «:», «,», точки и серые края символов сохраняются.
  function makeProcessedBlob(previewData) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var w0 = img.naturalWidth || 1, h0 = img.naturalHeight || 1;
          var scale = 1;
          if (w0 < 1600 && w0 > 0) scale = Math.min(2, 1800 / w0); // мелкий текст увеличиваем
          var w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
          var c = document.createElement("canvas");
          c.width = w; c.height = h;
          var ctx = c.getContext("2d");
          ctx.imageSmoothingEnabled = true;
          if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, 0, 0, w, h);
          var imageData = ctx.getImageData(0, 0, w, h);
          var d = imageData.data;
          var gray = new Float32Array(w * h);
          for (var i = 0, p = 0; i < d.length; i += 4, p++) {
            gray[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          }
          var iw = w + 1, integral = new Float64Array(iw * (h + 1));
          for (var y = 0; y < h; y++) {
            var rowSum = 0, base = (y + 1) * iw, prev = y * iw;
            for (var x = 0; x < w; x++) {
              rowSum += gray[y * w + x];
              integral[base + x + 1] = integral[prev + x + 1] + rowSum;
            }
          }
          var r = Math.max(12, Math.round(Math.min(w, h) / 26));
          var vals = new Uint8Array(w * h);
          var hist = new Uint32Array(256);
          for (var yy = 0; yy < h; yy++) {
            var y0 = Math.max(0, yy - r), y1 = Math.min(h - 1, yy + r);
            var rowOff = yy * w;
            for (var xx = 0; xx < w; xx++) {
              var x0 = Math.max(0, xx - r), x1 = Math.min(w - 1, xx + r);
              var sum = integral[(y1 + 1) * iw + (x1 + 1)] - integral[y0 * iw + (x1 + 1)] - integral[(y1 + 1) * iw + x0] + integral[y0 * iw + x0];
              var area = (y1 - y0 + 1) * (x1 - x0 + 1);
              var mean = sum / area;
              var diff = gray[rowOff + xx] - mean;
              var v = 234 + diff * 1.85;
              if (v < 8) v = 8; else if (v > 248) v = 248;
              v = Math.round(v);
              vals[rowOff + xx] = v;
              hist[v]++;
            }
          }
          var total = w * h, lo = 0, hi = 255, acc = 0;
          for (var q1 = 0; q1 < 256; q1++) { acc += hist[q1]; if (acc >= total * 0.01) { lo = q1; break; } }
          acc = 0;
          for (var q2 = 255; q2 >= 0; q2--) { acc += hist[q2]; if (acc >= total * 0.01) { hi = q2; break; } }
          if (hi - lo < 24) { lo = 0; hi = 255; }
          var range = Math.max(1, hi - lo);
          var out = ctx.createImageData(w, h);
          var od = out.data;
          for (var k = 0, j = 0; k < vals.length; k++, j += 4) {
            var t = (vals[k] - lo) / range;
            if (t < 0) t = 0; else if (t > 1) t = 1;
            var smooth = t * t * (3 - 2 * t);
            var sv = Math.round(18 + 232 * (smooth * 0.55 + t * 0.45));
            od[j] = sv; od[j + 1] = sv; od[j + 2] = sv; od[j + 3] = 255;
          }
          ctx.putImageData(out, 0, 0);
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
  /* ------------------------------------------- построчная нарезка таблицы */
  // Очистка сплошных вертикальных линий сетки: столбцы, где тёмные точки
  // занимают больше 85% высоты полосы, заменяются белым.
  function cleanVerticalGridLines(gray, w, h, opts) {
    if (!gray || !w || !h) return { gray: gray, cols: [] };
    var thr = (opts && opts.threshold) || 128;
    var frac = (opts && opts.minFrac) || 0.85;
    var out = new Uint8Array(gray.length);
    out.set(gray);
    // Область таблицы по горизонтальным линиям сетки: вертикальные линии
    // обычно не доходят до краёв листа (сверху и снизу белые поля).
    var top = -1, bottom = -1;
    for (var yr = 0; yr < h; yr++) {
      var darkRow = 0;
      for (var xr = 0; xr < w; xr++) if (gray[yr * w + xr] < thr) darkRow++;
      if (darkRow / w > 0.5) { if (top < 0) top = yr; bottom = yr; }
    }
    var y0 = 0, y1 = h;
    if (top >= 0 && bottom - top >= h * 0.15) { y0 = top; y1 = bottom + 1; }
    var span = Math.max(1, y1 - y0);
    var cols = [];
    for (var x = 0; x < w; x++) {
      var dark = 0;
      for (var y = y0; y < y1; y++) if (gray[y * w + x] < thr) dark++;
      if (dark / span > frac) cols.push(x);
    }
    // Расширяем на 2 px в стороны: сглаженные края линии тоже стираем
    var mark = {};
    cols.forEach(function (cx) {
      for (var d = -2; d <= 2; d++) { var xx = cx + d; if (xx >= 0 && xx < w) mark[xx] = true; }
    });
    Object.keys(mark).forEach(function (xs) {
      var x = +xs;
      for (var y = 0; y < h; y++) out[y * w + x] = 255;
    });
    return { gray: out, cols: cols };
  }
  // Горизонтальные строки таблицы: сплошные тёмные линии сетки и белые
  // межстрочные зазоры делят лист на полосы с текстом.
  function findTableRows(gray, w, h, opts) {
    if (!gray || !w || !h) return [];
    var darkThr = (opts && opts.darkThreshold) || 150;
    var lineFrac = (opts && opts.lineFrac) || 0.6;
    var gapFrac = (opts && opts.gapFrac) || 0.008;
    var minH = Math.max(5, Math.round(h * 0.008));
    var bands = [], inBand = false, start = 0, lastContent = 0;
    for (var y = 0; y < h; y++) {
      var dark = 0;
      for (var x = 0; x < w; x++) if (gray[y * w + x] < darkThr) dark++;
      var f = dark / w;
      if (f > lineFrac) {
        if (inBand) { bands.push({ y0: start, y1: lastContent + 1 }); inBand = false; }
        continue;
      }
      if (f >= gapFrac) {
        if (!inBand) { inBand = true; start = y; }
        lastContent = y;
      } else if (inBand && (y - lastContent) > 2) {
        bands.push({ y0: start, y1: lastContent + 1 }); inBand = false;
      }
    }
    if (inBand) bands.push({ y0: start, y1: lastContent + 1 });
    bands = bands.filter(function (b) { return b.y1 - b.y0 >= minH; });
    if (bands.length < 2) return [];
    return bands;
  }
  // Каждая строка — отдельная полоса: отступы сверху/снизу, масштаб до высоты
  // текста ~48–60 px (по умолчанию 54 px), вертикальные линии уже белые.
  function buildRowStrips(gray, w, h, opts) {
    if (!gray || !w || !h) return [];
    var cleaned = cleanVerticalGridLines(gray, w, h).gray;
    var rows = findTableRows(cleaned, w, h);
    if (!rows.length) return [];
    var targetText = (opts && opts.targetTextHeight) || 54;
    var out = [];
    rows.forEach(function (b) {
      var bh = Math.max(1, b.y1 - b.y0);
      // Высота самих символов внутри полосы (без белых полей строки):
      // именно её увеличиваем до ~54 px.
      var inkTop = -1, inkBot = -1, inkX0 = w, inkX1 = -1;
      for (var yy = b.y0; yy < b.y1; yy++) {
        var dk = 0;
        for (var xx = 0; xx < w; xx++) {
          if (cleaned[yy * w + xx] < 150) {
            dk++;
            if (xx < inkX0) inkX0 = xx;
            if (xx > inkX1) inkX1 = xx;
          }
        }
        if (dk > Math.max(2, w * 0.002)) { if (inkTop < 0) inkTop = yy; inkBot = yy; }
      }
      if (inkTop < 0 || inkX1 < 0) return; // пустая строка таблицы
      var textH = Math.max(1, inkBot - inkTop + 1);
      var pad = Math.max(4, Math.round(bh * 0.18));
      var sy0 = Math.max(0, b.y0 - pad), sy1 = Math.min(h, b.y1 + pad);
      // По горизонтали оставляем только область с текстом: длинные пустые
      // столбцы справа только мешают распознаванию одной строки.
      var padX = Math.max(10, Math.round(textH * 0.5));
      var sx0 = Math.max(0, inkX0 - padX), sx1 = Math.min(w, inkX1 + 1 + padX);
      var cw = Math.max(1, sx1 - sx0);
      var scale = Math.max(0.5, Math.min(4, targetText / textH));
      if (cw * scale > 3200) scale = 3200 / cw;
      var sw = Math.max(1, Math.round(cw * scale));
      var sh = Math.max(1, Math.round((sy1 - sy0) * scale));
      var buf = new Uint8Array(sw * sh);
      // Билинейное масштабирование: буквы остаются гладкими
      for (var y = 0; y < sh; y++) {
        var fy = sy0 + (y + 0.5) / scale - 0.5;
        var y0i = Math.floor(fy), ty = fy - y0i;
        var y1i = Math.min(sy1 - 1, Math.max(sy0, y0i + 1));
        if (y0i < sy0) y0i = sy0; if (y0i > sy1 - 1) y0i = sy1 - 1;
        for (var x = 0; x < sw; x++) {
          var fx = sx0 + (x + 0.5) / scale - 0.5;
          var x0i = Math.floor(fx), tx = fx - x0i;
          var x1i = Math.min(sx1 - 1, Math.max(sx0, x0i + 1));
          if (x0i < sx0) x0i = sx0; if (x0i > sx1 - 1) x0i = sx1 - 1;
          var p00 = cleaned[y0i * w + x0i], p10 = cleaned[y0i * w + x1i];
          var p01 = cleaned[y1i * w + x0i], p11 = cleaned[y1i * w + x1i];
          var top = p00 + (p10 - p00) * tx, bot = p01 + (p11 - p01) * tx;
          buf[y * sw + x] = Math.round(top + (bot - top) * ty);
        }
      }
      out.push({ y0: b.y0, y1: b.y1, srcY0: sy0, srcY1: sy1, srcX0: sx0, srcX1: sx1, width: sw, height: sh, scale: scale, gray: buf });
    });
    return out;
  }
  // В браузере/на iPhone: готовим мини-Canvas по одной строке таблицы.
  /* ------------------------------------------- сетка ячеек таблицы (строки × столбцы) */
  // Вертикальные линии-разделители столбцов по всей высоте таблицы.
  // Возвращает [{x0, x1, center}] слева направо; при ненадёжном результате — [].
  function findVerticalSeparators(gray, w, h, opts) {
    if (!gray || !w || !h) return [];
    var thr = (opts && opts.threshold) || 128;
    var frac = (opts && opts.minFrac) || 0.5;
    var top = -1, bottom = -1;
    for (var y = 0; y < h; y++) {
      var darkRow = 0;
      for (var xr = 0; xr < w; xr++) if (gray[y * w + xr] < thr) darkRow++;
      if (darkRow / w > 0.5) { if (top < 0) top = y; bottom = y; }
    }
    var y0 = 0, y1 = h;
    if (top >= 0 && bottom - top >= h * 0.1) { y0 = top; y1 = bottom + 1; }
    var span = Math.max(1, y1 - y0);
    var groups = [], cur = null;
    for (var cx = 0; cx < w; cx++) {
      var dark = 0;
      for (var yy = y0; yy < y1; yy++) if (gray[yy * w + cx] < thr) dark++;
      if (dark / span >= frac) {
        if (!cur) cur = { x0: cx, x1: cx };
        else cur.x1 = cx;
      } else if (cur) { groups.push(cur); cur = null; }
    }
    if (cur) groups.push(cur);
    var maxW = Math.max(8, Math.round(w * 0.015));
    var seps = [];
    groups.forEach(function (g) {
      if (g.x1 - g.x0 + 1 <= maxW) seps.push({ x0: g.x0, x1: g.x1, center: Math.round((g.x0 + g.x1) / 2) });
    });
    if (seps.length < 2) return [];
    if (seps[seps.length - 1].center - seps[0].center < w * 0.3) return [];
    return seps;
  }
  // Полосы текста в заданном диапазоне высоты (верхняя часть таблицы или
  // таблица без частых горизонтальных линий). Вертикальные линии-разделители
  // не считаются текстом.
  function splitCellBands(gray, w, h, xL, xR, yStart, yEnd, opts) {
    var thr = (opts && opts.darkThreshold) || 150;
    var bands = [], inBand = false, start = 0, last = 0;
    var minH = Math.max(5, Math.round(h * 0.006));
    var bandW = Math.max(1, xR - xL + 1);
    var skip = {};
    ((opts && opts.seps) || []).forEach(function (sp) {
      for (var sx = sp.x0 - 2; sx <= sp.x1 + 2; sx++) skip[sx] = true;
    });
    for (var y = yStart; y < yEnd; y++) {
      var dark = 0;
      for (var x = xL; x <= xR; x++) {
        if (skip[x]) continue;
        if (gray[y * w + x] < thr) dark++;
      }
      var f = dark / bandW;
      if (f > 0.5) { if (inBand) { bands.push({ y0: start, y1: last + 1 }); inBand = false; } continue; }
      if (f >= 0.004) { if (!inBand) { inBand = true; start = y; } last = y; }
      else if (inBand && y - last > 2) { bands.push({ y0: start, y1: last + 1 }); inBand = false; }
    }
    if (inBand) bands.push({ y0: start, y1: last + 1 });
    return bands.filter(function (b) { return b.y1 - b.y0 >= minH; });
  }
  // Нарезка таблицы по сетке ячеек: строки × столбцы. Горизонтальные линии
  // ищутся по всей высоте листа (от Y=0), верхние строки не теряются.
  function buildTableCells(gray, w, h, opts) {
    var res = { ok: false, rows: [], separators: [], columns: [], reason: "" };
    if (!gray || !w || !h) { res.reason = "bad-input"; return res; }
    var thr = (opts && opts.threshold) || 150;
    var seps = findVerticalSeparators(gray, w, h, opts);
    if (seps.length < 2) { res.reason = "no-columns"; return res; }
    res.separators = seps;
    var cols = [];
    for (var i = 0; i < seps.length - 1; i++) {
      var cx0 = seps[i].x1 + 1, cx1 = seps[i + 1].x0;
      if (cx1 - cx0 >= 6) cols.push({ x0: cx0, x1: cx1 });
    }
    if (seps[seps.length - 1].x1 < w - Math.max(8, Math.round(w * 0.02))) cols.push({ x0: seps[seps.length - 1].x1 + 1, x1: w - 1 });
    if (cols.length < 2) { res.reason = "no-columns"; return res; }
    res.columns = cols;
    var xL = seps[0].x0, xR = seps[seps.length - 1].x1;
    var tableW = Math.max(1, xR - xL + 1);
    var hlines = [];
    for (var y = 0; y < h; y++) {
      var dark = 0;
      for (var x = xL; x <= xR; x++) if (gray[y * w + x] < thr) dark++;
      if (dark / tableW > 0.5) hlines.push(y);
    }
    var hg = [], cur = null;
    for (var k = 0; k < hlines.length; k++) {
      if (!cur || hlines[k] > cur.y1 + 1) { if (cur) hg.push(cur); cur = { y0: hlines[k], y1: hlines[k] }; }
      else cur.y1 = hlines[k];
    }
    if (cur) hg.push(cur);
    var bands = [];
    var tableTop = hg.length ? hg[0].y0 : 0;
    if (tableTop > 6) {
      splitCellBands(gray, w, h, xL, xR, 0, tableTop, { darkThreshold: thr, seps: seps }).forEach(function (b) {
        bands.push({ y0: b.y0, y1: b.y1, top: true });
      });
    }
    if (hg.length >= 2) {
      for (var g = 0; g < hg.length - 1; g++) {
        var by0 = hg[g].y1 + 1, by1 = hg[g + 1].y0;
        if (by1 - by0 >= 6) bands.push({ y0: by0, y1: by1 });
      }
    } else {
      // Горизонтальных линий почти нет — ищем строки по тексту, не теряя
      // верхнюю часть листа (сканируем ниже верхней линии до конца).
      var fromY = hg.length ? hg[0].y1 + 1 : 0;
      splitCellBands(gray, w, h, xL, xR, fromY, h, { darkThreshold: thr, seps: seps }).forEach(function (b) {
        bands.push({ y0: b.y0, y1: b.y1 });
      });
    }
    if (!bands.length) { res.reason = "no-rows"; return res; }
    // 3 px внутрь от линий рамки: сама рамка в кадр ячейки не попадает
    var inset = 3;
    var rows = [];
    bands.forEach(function (b) {
      var ry0 = b.y0 + inset, ry1 = b.y1 - inset;
      if (ry1 - ry0 < 4) return;
      var cells = [];
      cols.forEach(function (c) {
        var rx0 = c.x0 + inset, rx1 = c.x1 - inset;
        if (rx1 - rx0 < 4) { cells.push(null); return; }
        var dark = 0;
        for (var yy = ry0; yy < ry1; yy++) {
          for (var xx = rx0; xx < rx1; xx++) if (gray[yy * w + xx] < 150) dark++;
        }
        var area = (ry1 - ry0) * (rx1 - rx0);
        cells.push({ x0: rx0, y0: ry0, x1: rx1, y1: ry1, empty: dark < Math.max(3, Math.round(area * 0.0015)) });
      });
      rows.push({ cells: cells });
    });
    if (!rows.length) { res.reason = "no-rows"; return res; }
    res.ok = true;
    res.rows = rows;
    return res;
  }
  // Одна ячейка → мини-полоса для OCR: обрезка по тексту, увеличение до ~54 px.
  function renderCellStrip(gray, w, h, cell, opts) {
    if (!gray || !cell) return null;
    var targetText = (opts && opts.targetTextHeight) || 54;
    var inkX0 = cell.x1, inkX1 = -1, inkY0 = cell.y1, inkY1 = -1;
    for (var y = cell.y0; y < cell.y1; y++) {
      for (var x = cell.x0; x < cell.x1; x++) {
        if (gray[y * w + x] < 150) {
          if (x < inkX0) inkX0 = x;
          if (x > inkX1) inkX1 = x;
          if (y < inkY0) inkY0 = y;
          if (y > inkY1) inkY1 = y;
        }
      }
    }
    if (inkX1 < 0) return null;
    var textH = Math.max(1, inkY1 - inkY0 + 1);
    var padY = Math.max(4, Math.round(textH * 0.25));
    var padX = Math.max(8, Math.round(textH * 0.35));
    var sx0 = Math.max(cell.x0, inkX0 - padX), sx1 = Math.min(cell.x1, inkX1 + 1 + padX);
    var sy0 = Math.max(cell.y0, inkY0 - padY), sy1 = Math.min(cell.y1, inkY1 + 1 + padY);
    var cw = Math.max(1, sx1 - sx0);
    var scale = Math.max(0.5, Math.min(4, targetText / textH));
    if (cw * scale > 1600) scale = 1600 / cw;
    var sw = Math.max(1, Math.round(cw * scale)), sh = Math.max(1, Math.round((sy1 - sy0) * scale));
    var buf = new Uint8Array(sw * sh);
    for (var yy = 0; yy < sh; yy++) {
      var fy = sy0 + (yy + 0.5) / scale - 0.5;
      var y0i = Math.floor(fy), ty = fy - y0i;
      var y1i = Math.min(sy1 - 1, Math.max(sy0, y0i + 1));
      if (y0i < sy0) y0i = sy0;
      if (y0i > sy1 - 1) y0i = sy1 - 1;
      for (var xx = 0; xx < sw; xx++) {
        var fx = sx0 + (xx + 0.5) / scale - 0.5;
        var x0i = Math.floor(fx), tx = fx - x0i;
        var x1i = Math.min(sx1 - 1, Math.max(sx0, x0i + 1));
        if (x0i < sx0) x0i = sx0;
        if (x0i > sx1 - 1) x0i = sx1 - 1;
        var p00 = gray[y0i * w + x0i], p10 = gray[y0i * w + x1i];
        var p01 = gray[y1i * w + x0i], p11 = gray[y1i * w + x1i];
        var top2 = p00 + (p10 - p00) * tx, bot2 = p01 + (p11 - p01) * tx;
        buf[yy * sw + xx] = Math.round(top2 + (bot2 - top2) * ty);
      }
    }
    return { width: sw, height: sh, scale: scale, gray: buf };
  }
  // Строки шапки и итогов не становятся сменами
  function isHeaderRowText(line) {
    var t = String(line || "").trim();
    if (!t) return true;
    if (/выписк/i.test(t)) return true;
    if (/^(день|дата|число|маршрут|начало|оконч|всего|итого)\b/i.test(t)) return true;
    if (/(^|\|)\s*(маршрут|начало|оконч|всего|итого)\s*(\||$)/i.test(t)) return true;
    return false;
  }
  function loadGrayFromPreview(previewData) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var w0 = img.naturalWidth || 1, h0 = img.naturalHeight || 1;
          var scale = 1;
          if (w0 < 1600) scale = Math.min(2, 1800 / w0);
          var w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
          var c = document.createElement("canvas");
          c.width = w; c.height = h;
          var ctx = c.getContext("2d");
          ctx.imageSmoothingEnabled = true;
          if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, 0, 0, w, h);
          var d = ctx.getImageData(0, 0, w, h).data;
          c.width = 0; c.height = 0;
          var gray = new Uint8Array(w * h);
          for (var i = 0, p = 0; i < d.length; i += 4, p++) {
            gray[p] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
          }
          resolve({ gray: gray, w: w, h: h });
        } catch (e) { reject(e); }
      };
      img.onerror = function () { reject(new Error("Не удалось обработать фото")); };
      img.src = previewData;
    });
  }
  function stripToCanvas(st) {
    var sc = document.createElement("canvas");
    sc.width = st.width; sc.height = st.height;
    var sctx = sc.getContext("2d");
    var imgData = sctx.createImageData(st.width, st.height);
    var od = imgData.data;
    for (var k = 0, j = 0; k < st.gray.length; k++, j += 4) {
      var v = st.gray[k];
      od[j] = v; od[j + 1] = v; od[j + 2] = v; od[j + 3] = 255;
    }
    sctx.putImageData(imgData, 0, 0);
    return sc;
  }
  // Готовит задание для Tesseract: сначала сетка ячеек, при ненадёжных
  // разделителях — безопасный fallback на построчное чтение со стиранием линий.
  function buildTableJobFromData(previewData) {
    return loadGrayFromPreview(previewData).then(function (src) {
      var grid = buildTableCells(src.gray, src.w, src.h);
      if (grid.ok) return { mode: "cells", grid: grid, gray: src.gray, w: src.w, h: src.h };
      var strips = buildRowStrips(src.gray, src.w, src.h);
      var out = [];
      strips.forEach(function (st) {
        out.push({ canvas: stripToCanvas(st), y0: st.y0, y1: st.y1, scale: st.scale, width: st.width, height: st.height });
      });
      return { mode: "strips", strips: out };
    });
  }
  function ocrStripCanvas(w, st) {
    return new Promise(function (resolve) {
      st.canvas.toBlob(function (b) {
        try { st.canvas.width = 0; st.canvas.height = 0; } catch (e) { }
        if (!b) { resolve({ data: { text: "", words: [] } }); return; }
        var url = URL.createObjectURL(b);
        w.recognize(url, {}, { text: true, blocks: false, hocr: false, tsv: false }).then(function (res) {
          try { URL.revokeObjectURL(url); } catch (e) { }
          resolve(res);
        }, function () {
          try { URL.revokeObjectURL(url); } catch (e) { }
          resolve({ data: { text: "", words: [] } });
        });
      }, "image/png");
    });
  }
  function recognizeCellGrid(w, job, runId) {
    var grid = job.grid, gray = job.gray, gw = job.w, gh = job.h;
    var rows = grid.rows || [];
    var totalRows = rows.length;
    var lines = [], words = [];
    var rIdx = 0;
    function nextRow() {
      if (rIdx >= totalRows) return Promise.resolve({ engine: "tesseract", res: { text: lines.join("\n"), words: words } });
      if (runId !== state.runId) return Promise.resolve(null);
      var row = rows[rIdx];
      var cells = row.cells || [];
      var cIdx = 0, texts = [], rowNo = rIdx + 1;
      function nextCell() {
        if (runId !== state.runId) return Promise.resolve(null);
        if (cIdx >= cells.length) {
          var line = texts.filter(function (t) { return t; }).join(" | ");
          if (line && !isHeaderRowText(line)) lines.push(line);
          rIdx++;
          bumpWatchdog();
          return nextRow();
        }
        var cell = cells[cIdx];
        cIdx++;
        if (!cell || cell.empty) return nextCell();
        state.progress = "Строка " + rowNo + " из " + totalRows + ", ячейка " + cIdx + " из " + cells.length + "…";
        state.progressPct = Math.round(20 + 75 * ((rIdx + (cIdx / Math.max(1, cells.length))) / Math.max(1, totalRows)));
        updateProgressDom();
        bumpWatchdog();
        var st = renderCellStrip(gray, gw, gh, cell);
        if (!st) return nextCell();
        var canvas = stripToCanvas(st);
        return ocrStripCanvas(w, { canvas: canvas }).then(function (res) {
          try { canvas.width = 0; canvas.height = 0; } catch (e) { }
          if (runId !== state.runId) return null;
          var t = (res && res.data && res.data.text) ? String(res.data.text).replace(/\s+/g, " ").trim() : "";
          if (t) texts.push(t);
          if (res && res.data && res.data.words) {
            (res.data.words || []).forEach(function (wd) {
              if (wd && wd.text) words.push({ text: wd.text, confidence: wd.confidence });
            });
          }
          bumpWatchdog();
          return nextCell();
        });
      }
      return nextCell();
    }
    return nextRow();
  }
  function buildRowStripsFromData(previewData) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var w0 = img.naturalWidth || 1, h0 = img.naturalHeight || 1;
          var scale = 1;
          if (w0 < 1600) scale = Math.min(2, 1800 / w0);
          var w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
          var c = document.createElement("canvas");
          c.width = w; c.height = h;
          var ctx = c.getContext("2d");
          ctx.imageSmoothingEnabled = true;
          if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, 0, 0, w, h);
          var d = ctx.getImageData(0, 0, w, h).data;
          c.width = 0; c.height = 0;
          var gray = new Uint8Array(w * h);
          for (var i = 0, p = 0; i < d.length; i += 4, p++) {
            gray[p] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
          }
          var strips = buildRowStrips(gray, w, h);
          var out = [];
          strips.forEach(function (st) {
            var sc = document.createElement("canvas");
            sc.width = st.width; sc.height = st.height;
            var sctx = sc.getContext("2d");
            var imgData = sctx.createImageData(st.width, st.height);
            var od = imgData.data;
            for (var k = 0, j = 0; k < st.gray.length; k++, j += 4) {
              var v = st.gray[k];
              od[j] = v; od[j + 1] = v; od[j + 2] = v; od[j + 3] = 255;
            }
            sctx.putImageData(imgData, 0, 0);
            out.push({ canvas: sc, y0: st.y0, y1: st.y1, scale: st.scale, width: st.width, height: st.height });
          });
          resolve(out);
        } catch (e) { reject(e); }
      };
      img.onerror = function () { reject(new Error("Не удалось обработать фото")); };
      img.src = previewData;
    });
  }
  function releaseStrips(strips) {
    (strips || []).forEach(function (st) {
      if (st && st.canvas) { try { st.canvas.width = 0; st.canvas.height = 0; } catch (e) { } }
    });
  }
  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      try {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result || "")); };
        fr.onerror = function () { reject(new Error("Не удалось прочитать изображение")); };
        fr.readAsDataURL(blob);
      } catch (e) { reject(e); }
    });
  }
  function getNativeOcr() {
    try {
      var C = window.Capacitor;
      if (C && C.Plugins && C.Plugins.NativeOcr && typeof C.Plugins.NativeOcr.recognize === "function") return C.Plugins.NativeOcr;
    } catch (e) { }
    return null;
  }
  function nativeTextFromResult(res) {
    if (res && typeof res.text === "string" && res.text.trim()) return res.text;
    var lines = [];
    ((res && res.blocks) || []).forEach(function (b) {
      ((b && b.lines) || []).forEach(function (l) { if (l && l.text) lines.push(l.text); });
    });
    if (!lines.length && res && Array.isArray(res.lines)) {
      res.lines.forEach(function (l) { if (l && l.text) lines.push(l.text); });
    }
    return lines.join("\n");
  }
  function nativeWordsFromResult(res) {
    var words = [];
    ((res && res.blocks) || []).forEach(function (b) {
      ((b && b.lines) || []).forEach(function (l) {
        if (!l) return;
        var arr = Array.isArray(l.words) ? l.words : (Array.isArray(l.elements) ? l.elements : []);
        if (arr.length) {
          arr.forEach(function (w) {
            if (!w || !w.text) return;
            var item = { text: w.text, box: w.box || null };
            if (typeof w.confidence === "number" && isFinite(w.confidence)) item.confidence = w.confidence;
            words.push(item);
          });
        } else if (l.text) {
          String(l.text).split(/\s+/).forEach(function (t) { if (t) words.push({ text: t, box: l.box || null }); });
        }
      });
    });
    return words;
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
  var WATCHDOG_MS = 25000;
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
      state.error = "Распознавание не отвечает уже 25 секунд. Попробуйте нажать «Распознать текст» ещё раз или выбрать фото поменьше.";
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

  function runOcr(forceEngine) {
    if (state.busy || !state.previewData || state.mode === "paste") return;
    state.busy = true; state.error = ""; state.stage = "ocr";
    state.progress = "Подготовка изображения…"; state.progressPct = 5;
    var runId = ++state.runId;
    var native = (forceEngine === "tesseract") ? null : getNativeOcr();
    state.engine = native ? "mlkit" : "tesseract";
    releaseOcrTemp();
    terminateWorker(); // ML Kit и Tesseract никогда не запускаются одновременно
    render();
    bumpWatchdog();
    makeProcessedBlob(state.previewData).then(function (blob) {
      if (runId !== state.runId) return null;
      bumpWatchdog();
      if (native) {
        state.progress = "Распознавание текста (ML Kit, офлайн)…"; state.progressPct = 35; updateProgressDom();
        return blobToDataURL(blob).then(function (dataUrl) {
          if (runId !== state.runId) return null;
          bumpWatchdog();
          return native.recognize({ image: dataUrl }).then(function (res) {
            return { engine: "mlkit", res: res || {} };
          });
        });
      }
      state.ocrUrl = URL.createObjectURL(blob);
      state.progress = "Распознавание таблицы по ячейкам (локальный Tesseract)…"; state.progressPct = 18; updateProgressDom();
      return buildTableJobFromData(state.previewData).then(function (job) {
        if (runId !== state.runId) { if (job && job.mode === "strips") releaseStrips(job.strips); return null; }
        bumpWatchdog();
        return getWorker().then(function (w) {
          if (runId !== state.runId) { if (job && job.mode === "strips") releaseStrips(job.strips); return null; }
          bumpWatchdog();
          var hasStrips = job && job.mode === "strips" && job.strips.length > 0;
          if (!job || (job.mode === "strips" && !hasStrips)) {
            // Таблица не найдена — читаем лист целиком, как раньше
            var setPage = w.setParameters ? w.setParameters({ tessedit_pageseg_mode: "6" }) : null;
            return Promise.resolve(setPage).then(function () {
              return w.recognize(state.ocrUrl, {}, { text: true, blocks: false, hocr: false, tsv: false });
            }).then(function (res) {
              return { engine: "tesseract", res: (res && res.data) || {} };
            });
          }
          // PSM 7: одиночная строка/ячейка текста; читаем строго по одной
          var setP = w.setParameters ? w.setParameters({ tessedit_pageseg_mode: "7", preserve_interword_spaces: "1" }) : null;
          return Promise.resolve(setP).then(function () {
            if (job.mode === "cells") return recognizeCellGrid(w, job, runId);
            var strips = job.strips;
            var lines = [], words = [], idx = 0;
            function nextStrip() {
              if (idx >= strips.length) {
                releaseStrips(strips);
                return Promise.resolve({ engine: "tesseract", res: { text: lines.join("\n"), words: words } });
              }
              if (runId !== state.runId) { releaseStrips(strips); return Promise.resolve(null); }
              var st = strips[idx];
              var runIdx = idx;
              idx++;
              state.progress = "Распознавание строки " + idx + " из " + strips.length + "…";
              state.progressPct = Math.round(20 + 75 * (runIdx / strips.length));
              updateProgressDom();
              bumpWatchdog();
              return ocrStripCanvas(w, st).then(function (res) {
                strips[runIdx] = null;
                var t = (res && res.data && res.data.text) ? String(res.data.text).replace(/\s+/g, " ").trim() : "";
                if (t && !isHeaderRowText(t)) lines.push(t);
                if (res && res.data && res.data.words) {
                  (res.data.words || []).forEach(function (wd) {
                    if (wd && wd.text) words.push({ text: wd.text, confidence: wd.confidence });
                  });
                }
                bumpWatchdog();
                return nextStrip();
              });
            }
            return nextStrip();
          });
        });
      });
    }).then(function (out) {
      if (runId !== state.runId || !out) return;
      clearWatchdog();
      releaseOcrTemp();
      state.busy = false;
      var res = out.res || {};
      var text = out.engine === "mlkit" ? nativeTextFromResult(res) : (res.text || "");
      var words = out.engine === "mlkit" ? nativeWordsFromResult(res) : (res.words || []);
      state.engine = out.engine;
      state.text = String(text || "");
      state.rawEngineText = state.text;
      state.records = parseOcrText(state.text, words, state.fallbackMonth || currentMonth());
      state.stage = "review";
      if (!state.text.trim()) state.error = "Текст не распознан. Попробуйте другое фото, поверните его или вставьте текст выписки вручную.";
      else if (!state.records.length) state.error = "Текст распознан, но строк выписки не найдено. Проверьте сырой текст и качество фото.";
      render();
    }).catch(function (err) {
      if (runId !== state.runId) return;
      clearWatchdog();
      terminateWorker();
      releaseOcrTemp();
      state.busy = false;
      state.stage = "review";
      state.records = [];
      var prefix = (state.engine === "mlkit") ? "Ошибка ML Kit: " : "Ошибка распознавания: ";
      state.error = prefix + (err && err.message ? err.message : err);
      render();
    });
  }

  /* --------------------------------------------------- импорт текста из буфера */
  function readClipboardText() {
    return new Promise(function (resolve, reject) {
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.readText === "function") {
          var p = navigator.clipboard.readText();
          if (p && typeof p.then === "function") {
            p.then(function (t) { resolve(String(t == null ? "" : t)); }, function (e) { reject(e || new Error("Буфер обмена недоступен")); });
            return;
          }
        }
        reject(new Error("Буфер обмена недоступен"));
      } catch (e) { reject(e); }
    });
  }
  function applyPasteText(text) {
    var raw = String(text == null ? "" : text);
    if (!raw.trim()) {
      state.pasteError = "Текст пустой. Вставьте строки выписки из буфера или введите вручную.";
      state.stage = "paste";
      render();
      return false;
    }
    state.mode = "paste";
    state.engine = "paste";
    state.text = raw;
    state.rawEngineText = raw;
    state.records = parseStatementText(raw, [], state.fallbackMonth || currentMonth());
    state.error = "";
    state.pasteError = "";
    state.diff = null;
    state.imported = null;
    state.stage = "review";
    if (!state.records.length) {
      state.error = "В тексте не найдено строк смен или выходных. Проверьте, что в строках есть дата или день, время и остальные поля.";
    }
    render();
    return true;
  }
  function startPaste(api) {
    if (!api) return;
    cleanup(false);
    var runId = ++state.runId;
    state.api = api;
    state.mode = "paste";
    state.engine = "paste";
    state.fallbackMonth = api.currentMonth ? api.currentMonth() : currentMonth();
    state.error = ""; state.pasteError = ""; state.pasteDraft = "";
    state.busy = false; state.applying = false;
    state.stage = "paste";
    render();
    readClipboardText().then(function (txt) {
      if (runId !== state.runId || state.mode !== "paste") return;
      if (txt && txt.trim()) applyPasteText(txt);
      else {
        state.pasteError = "Буфер обмена пуст. Вставьте текст выписки в поле ниже.";
        state.stage = "paste";
        render();
      }
    }).catch(function () {
      if (runId !== state.runId || state.mode !== "paste") return;
      // Safari/WebView может не дать доступ к буферу — открываем поле ручной вставки
      state.pasteError = "";
      state.stage = "paste";
      render();
    });
  }

  /* --------------------------------------------------- запуск / очистка */
  function start(file, api) {
    if (!file || !api) return;
    cleanup(false);
    var runId = ++state.runId;
    state.api = api;
    state.mode = "photo";
    state.engine = "";
    state.fallbackMonth = api.currentMonth ? api.currentMonth() : currentMonth();
    state.fileName = file.name || "";
    state.error = ""; state.pasteError = ""; state.pasteDraft = "";
    state.progress = "Подготовка изображения…"; state.progressPct = 0;
    state.stage = "prepare"; state.busy = true;
    state.records = []; state.text = ""; state.rawEngineText = ""; state.diff = null; state.imported = null;
    state.zoom = 1; state.showOriginal = false; state.rotation = 0;
    render();
    prepareImage(file).then(function (prep) {
      if (runId !== state.runId) return;
      state.sourceData = prep.preview;
      state.previewData = prep.preview;
      state.originalData = prep.original || prep.preview;
      state.boundsInfo = prep.bounds || null;
      state.rotation = 0;
      state.busy = false;
      state.stage = "preview";
      render();
    }).catch(function (err) {
      if (runId !== state.runId) return;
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
    state.originalData = "";
    state.boundsInfo = null;
    state.showOriginal = false;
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
    state.rawEngineText = "";
    state.diff = null;
    state.imported = null;
    state.busy = false;
    state.applying = false;
    state.error = "";
    state.pasteError = "";
    state.pasteDraft = "";
    state.clipboardBusy = false;
    state.stage = "prepare";
    state.mode = "photo";
    state.engine = "";
    state.zoom = 1;
    state.fileName = "";
    if (removeOverlay !== false && state.overlay) {
      if (state.overlay.parentNode) state.overlay.parentNode.removeChild(state.overlay);
      state.overlay = null;
    }
  }
  function close() {
    cleanup(true);
  }

  /* --------------------------------------------------- интерфейс */
  function ensureOverlay() {
    if (state.overlay) return state.overlay;
    var el = document.createElement("div");
    el.className = "ocr-overlay";
    el.id = "ocrOverlay";
    el.addEventListener("click", onClick);
    el.addEventListener("input", onInput);
    el.addEventListener("change", onInput);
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
  function engineLabel() {
    if (state.engine === "paste") return "Источник: текст из буфера";
    if (state.engine === "mlkit" || (!state.engine && getNativeOcr())) return "Движок: встроенный ML Kit (офлайн)";
    return "Движок: локальный Tesseract.js (офлайн)";
  }
  function renderOverlay() {
    var body;
    if (state.stage === "diff") body = renderDiffStage();
    else if (state.stage === "preview") body = renderPreviewStage();
    else if (state.stage === "paste") body = renderPasteStage();
    else if (state.stage === "ocr" || state.stage === "prepare") body = renderOcrStage();
    else body = renderReviewStage();
    var title = state.mode === "paste" ? "Импорт текста выписки · двойная сверка" : "Импорт фото выписки · двойная сверка OCR";
    var sub = state.mode === "paste"
      ? "Текст обрабатывается только на этом устройстве и никуда не отправляется."
      : "Распознавание идёт только на этом устройстве. Фото никуда не отправляется.";
    return '<div class="ocr-shell">' +
      '<div class="ocr-head"><div><h2>' + title + '</h2><p>' + sub + '</p></div>' +
      '<button type="button" class="btn ghost small" data-ocr-close="1">✕</button></div>' +
      (state.error ? '<div class="ocr-error">' + esc(state.error) + '</div>' : '') +
      body + '</div>';
  }
  function renderPhotoCol(showRotate) {
    var hasOrig = !!(state.originalData && state.originalData !== state.previewData);
    var src = (state.showOriginal && hasOrig) ? state.originalData : state.previewData;
    var rotateBtn = showRotate ? '<button type="button" class="btn ghost small" data-ocr-rotate="1"' + (state.busy ? ' disabled' : '') + '>↻ Повернуть на 90°</button>' : '';
    var origBtn = hasOrig ? '<button type="button" class="btn ghost small" data-ocr-orig="1"' + (state.busy ? ' disabled' : '') + '>' + (state.showOriginal ? 'Показать лист' : 'Показать оригинал фото') + '</button>' : '';
    var note = '';
    if (state.boundsInfo && state.rotation === 0) {
      note = state.boundsInfo.reliable ? 'Лист найден на фото — тёмный фон обрезан. ' : 'Границы листа определены неуверенно — фото используется целиком. ';
    }
    note += state.showOriginal ? 'Показано исходное фото целиком.' : 'Показан подготовленный лист для распознавания.';
    return '<div class="ocr-photo-col">' +
      '<div class="ocr-photo-tools">' +
        '<button type="button" class="sch-icon-btn" data-ocr-zoom="out" aria-label="Уменьшить">−</button>' +
        '<span class="ocr-zoom-label">' + Math.round(state.zoom * 100) + '%</span>' +
        '<button type="button" class="sch-icon-btn" data-ocr-zoom="in" aria-label="Увеличить">+</button>' +
        '<button type="button" class="btn ghost small" data-ocr-zoom="reset">100%</button>' +
        rotateBtn + origBtn +
      '</div>' +
      '<div class="ocr-photo-wrap"><img class="ocr-photo" draggable="false" alt="Фото выписки" src="' + esc(src) + '" style="transform:scale(' + state.zoom + ')"></div>' +
      '<p class="sch-hint ocr-photo-note">' + esc(note) + '</p>' +
      '</div>';
  }
  function renderSourceTextCol() {
    return '<div class="ocr-photo-col">' +
      '<div class="ocr-card-info"><h3>Исходный текст выписки</h3>' +
      '<p class="sch-hint">Текст вставлен из буфера обмена или вручную и сохранён для сверки. Фото нет — итоговые значения показаны справа.</p></div>' +
      '<pre class="ocr-source-text">' + esc(state.text || "") + '</pre>' +
      '</div>';
  }
  function renderOcrStage() {
    var useNative = state.engine ? state.engine === "mlkit" : !!getNativeOcr();
    var eng = useNative ? "встроенный Google ML Kit (локально, офлайн)" : "локальный Tesseract.js из www/ocr (локально, офлайн)";
    return '<div class="ocr-grid">' +
      '<div class="ocr-progress-card">' +
        '<div class="ocr-progress-title">' + esc(state.progress || "Распознавание…") + '</div>' +
        '<div class="ocr-progress-bar"><i style="width:' + state.progressPct + '%"></i></div>' +
        '<div class="ocr-progress-text">' + esc((state.progress || "Распознавание…") + " " + state.progressPct + "%") + '</div>' +
        '<p class="sch-hint">Движок: ' + esc(eng) + '. Тёмный фон вокруг листа обрезается только при уверенных границах, иначе фото используется целиком. Мелкий текст увеличивается, изображение переводится в оттенки серого с мягким локальным контрастом — без жёсткой бинаризации, чтобы сохранить «:», «,» и тонкие символы. Одна страница за раз.</p>' +
      '</div>' + renderPhotoCol() + '</div>';
  }
  function renderPreviewStage() {
    var native = getNativeOcr();
    var eng = native ? "встроенный Google ML Kit (локально, офлайн)" : "локальный Tesseract.js (локально, офлайн)";
    return '<div class="ocr-grid">' + renderPhotoCol(true) +
      '<div class="ocr-list-col">' +
        '<div class="ocr-card-info">' +
          '<h3>Проверьте фото перед распознаванием</h3>' +
          '<p class="sch-hint">Если текст на фото повёрнут боком или вверх ногами, нажмите «↻ Повернуть на 90°», пока фото не станет ровным. Затем нажмите «Распознать текст». ' + esc(eng) + '. Фото никуда не отправляется.</p>' +
          (state.boundsInfo && state.boundsInfo.reliable ? '' : '<p class="sch-hint">Границы листа определены неуверенно, поэтому фото не обрезано вслепую — используется весь кадр.</p>') +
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
  function renderPasteStage() {
    var sample = "10.02.2027\t8-3\t07:00\t15:30\tД\tМ\n11.02.2027\tР-2\t08:00\t16:00\tМ\tМко\n| 12 | 4-2А | 07.00 | 15.00 | Д | М |\n| 13 | В |";
    return '<div class="ocr-grid">' +
      '<div class="ocr-photo-col">' +
        '<div class="ocr-card-info"><h3>Вставить текст выписки</h3>' +
        '<p class="sch-hint">Вставьте строки выписки из буфера обмена или введите вручную. Подходят отдельные строки, колонки через Tab, несколько пробелов или «|», переносы внутри ячеек. Соседние строки не склеиваются вслепую, а нераспознанные символы не угадываются: проблемные поля попадут в список на проверку.</p></div>' +
        '<pre class="ocr-paste-example">' + esc(sample) + '</pre>' +
      '</div>' +
      '<div class="ocr-list-col">' +
        '<textarea class="ocr-paste-area" data-ocr-paste-input="1" spellcheck="false" placeholder="Вставьте сюда текст выписки…">' + esc(state.pasteDraft || "") + '</textarea>' +
        (state.pasteError ? '<div class="ocr-error">' + esc(state.pasteError) + '</div>' : '') +
        '<div class="ocr-top-actions">' +
          '<button type="button" class="btn ghost small" data-ocr-paste-clip="1"' + (state.clipboardBusy ? ' disabled' : '') + '>📋 Вставить из буфера</button>' +
          '<button type="button" class="btn primary small" data-ocr-paste-parse="1">Разобрать текст →</button>' +
        '</div>' +
        '<p class="sch-hint">Если Safari или приложение не дали доступ к буферу обмена, просто вставьте текст в поле выше (долгое нажатие → «Вставить») и нажмите «Разобрать текст».</p>' +
      '</div></div>' +
      '<div class="ocr-foot">' +
        '<button type="button" class="btn ghost small" data-ocr-close="1">Отмена</button>' +
      '</div>';
  }
  function fieldClass(r, field) {
    if ((r.kind || "shift") !== "shift" && field !== "date") return "";
    if (r.errors && r.errors[field]) return " ocr-invalid";
    if (r.suspect && r.suspect[field]) return " ocr-suspect";
    return "";
  }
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
    var hasErr = recordHasErrors(r);
    var badge = (r.confirmed && !hasErr) ? '<span class="ocr-badge ok">✓ Подтверждена</span>' :
      (hasErr ? '<span class="ocr-badge err">Ошибка распознавания</span>' : '<span class="ocr-badge warn">Требует сверки</span>');
    var disabledAttr = (r.confirmed || hasErr) ? ' disabled' : '';
    var btnTitle = hasErr ? ' title="Исправьте поля, отмеченные красным"' : '';
    var btnText = r.confirmed ? '✓ Подтверждена' : '✓ Сверил(а) и подтвердить';
    var kk = r.kind || "shift";
    var kindClass = kk === "shift" ? "" : " ocr-kind-nonshift";
    var seg = '<div class="ocr-kind-seg" role="group" aria-label="Тип дня">' +
      '<button type="button" class="' + (kk === "shift" ? "active" : "") + '" data-ocr-kind="shift" data-id="' + esc(r.id) + '">Смена</button>' +
      '<button type="button" class="' + (kk === "off" ? "active" : "") + '" data-ocr-kind="off" data-id="' + esc(r.id) + '">Выходной В</button>' +
      '<button type="button" class="' + (kk === "vacation" ? "active" : "") + '" data-ocr-kind="vacation" data-id="' + esc(r.id) + '">Отпуск ОТ</button>' +
      '</div>';
    return '<div class="ocr-rec' + ((r.confirmed && !hasErr) ? " confirmed" : "") + (hasErr ? " has-error" : "") + kindClass + '" data-ocr-card="' + esc(r.id) + '">' +
      '<div class="ocr-rec-head"><b>Строка ' + (idx + 1) + ' · ' + esc(kindLabel(kk)) + '</b>' + badge + '</div>' +
      seg +
      '<div class="ocr-rec-raw"><span>Сырой текст строки:</span> <code>' + esc(r.raw || "—") + '</code></div>' +
      '<div class="ocr-fields">' +
        '<label data-ocr-label="date" class="' + fieldClass(r, "date").trim() + '">Дата<input type="date" data-ocr-field="date" data-id="' + esc(r.id) + '" value="' + esc(r.date || "") + '"></label>' +
        '<label data-ocr-label="route" class="ocr-shift-field ' + fieldClass(r, "route").trim() + '">Маршрут<input type="text" data-ocr-field="route" data-id="' + esc(r.id) + '" maxlength="40" value="' + esc(r.route || "") + '"></label>' +
        '<label data-ocr-label="reportTime" class="ocr-shift-field ocr-clear' + fieldClass(r, "reportTime") + '">Явка<input type="time" data-ocr-field="reportTime" data-id="' + esc(r.id) + '" value="' + esc(r.reportTime || "") + '"></label>' +
        '<label data-ocr-label="handoverTime" class="ocr-shift-field ocr-clear' + fieldClass(r, "handoverTime") + '">Сдача<input type="time" data-ocr-field="handoverTime" data-id="' + esc(r.id) + '" value="' + esc(r.handoverTime || "") + '"></label>' +
        '<label data-ocr-label="reportPlace" class="ocr-shift-field ocr-clear' + fieldClass(r, "reportPlace") + '">Место явки' + placesSelect("reportPlace", r) + '</label>' +
        '<label data-ocr-label="handoverPlace" class="ocr-shift-field ocr-clear' + fieldClass(r, "handoverPlace") + '">Место сдачи' + placesSelect("handoverPlace", r) + '</label>' +
      '</div>' +
      '<div class="ocr-rec-foot">' +
        (hasErr ? '<span class="ocr-rec-block">Сначала исправьте выделенные красным поля</span>' : '') +
        '<button type="button" class="btn primary small" data-ocr-confirm="' + esc(r.id) + '"' + disabledAttr + btnTitle + '>' + btnText + '</button>' +
      '</div>' +
    '</div>';
  }
  function renderReviewStage() {
    var recs = state.records || [];
    var confirmed = recs.filter(function (r) { return r.confirmed && !recordHasErrors(r); }).length;
    var errCount = recs.filter(function (r) { return recordHasErrors(r); }).length;
    var allOk = recs.length > 0 && confirmed === recs.length && errCount === 0;
    var list = recs.length ? recs.map(renderRecordCard).join("") :
      '<div class="sch-empty">Смены не распознаны. Проверьте исходные данные или нажмите «Повторить распознавание».</div>';
    var left = state.mode === "paste" ? renderSourceTextCol() : renderPhotoCol(true);
    var sourceBtn = state.mode === "paste"
      ? '<button type="button" class="btn ghost small" data-ocr-edit-paste="1"' + (state.busy ? ' disabled' : '') + '>✎ Изменить текст</button>'
      : '<button type="button" class="btn ghost small" data-ocr-retry="1"' + (state.busy ? ' disabled' : '') + '>↻ Повторить распознавание</button>';
    // На Android встроенный ML Kit — движок по умолчанию. Если он вернул пустой
    // результат или текст без кириллицы, предлагаем ОТДЕЛЬНО (после завершения
    // ML Kit, не одновременно) повторить локальным Tesseract с русским словарём.
    var nativeAvail = !!getNativeOcr();
    var noCyr = !/[А-Яа-яЁё]/.test(state.text || "");
    var canTessRetry = state.mode === "photo" && !!state.previewData && nativeAvail && state.engine === "mlkit" && (!recs.length || noCyr);
    if (canTessRetry) {
      sourceBtn += '<button type="button" class="btn ghost small" data-ocr-tess="1"' + (state.busy ? ' disabled' : '') + '>↻ Повторить с русским словарём</button>';
    }
    var rawText = state.text || "";
    return '<div class="ocr-grid">' + left +
      '<div class="ocr-list-col">' +
        '<div class="ocr-top-actions">' + sourceBtn +
          '<span class="ocr-count">Подтверждено: ' + confirmed + ' из ' + recs.length + (errCount ? ' · ошибок: ' + errCount : '') + '</span>' +
        '</div>' +
        (canTessRetry ? '<p class="sch-hint">Встроенный ML Kit не распознал русский текст на этом фото. Нажмите «Повторить с русским словарём» — локальный Tesseract запустится отдельно, только после завершения ML Kit (не одновременно).</p>' : '') +
        (errCount ? '<div class="ocr-error">Ошибок распознавания: ' + errCount + '. Исправьте выделенные красным поля вручную — такие строки нельзя подтвердить или сохранить, пока ошибка не устранена.</div>' : '') +
        '<div class="ocr-raw-block"><div class="ocr-raw-title">Сырой текст ' + (state.mode === "paste" ? "выписки (вставлен)" : "OCR (источник)") + '</div><pre>' + (rawText ? esc(rawText) : "—") + '</pre></div>' +
        '<div class="ocr-rec-list">' + list + '</div>' +
      '</div></div>' +
      '<div class="ocr-foot">' +
        '<button type="button" class="btn ghost small" data-ocr-close="1">Отмена</button>' +
        '<button type="button" class="btn primary small" data-ocr-diff="1"' + (allOk ? '' : ' disabled') + '>Сверить и сравнить (Diff) →</button>' +
      '</div>' +
      '<p class="sch-hint">Красная рамка — «Ошибка распознавания»: поле не распознано или искажено, строку нельзя подтвердить и сохранить до ручного исправления. Жёлтая рамка — поле требует особого внимания (низкая уверенность OCR). Значения не угадываются и не восстанавливаются из соседних строк; подтверждение каждой строки и применение — только вручную.</p>';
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
      '<p class="sch-hint">Перед применением автоматически создаётся резервная копия в IndexedDB. Смены без подтверждения не применяются. Исходное фото и сырой текст сохранены на экране сверки (кнопка «← Назад к сверке»).</p></div>';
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
    state.overlay.querySelectorAll("[data-ocr-field]").forEach(function (node) {
      if (node.getAttribute("data-id") !== id) return;
      r[node.getAttribute("data-ocr-field")] = node.value;
    });
    return r;
  }
  function allConfirmed() {
    return state.records.length > 0 && state.records.every(function (r) { return r.confirmed && !recordHasErrors(r); });
  }
  function cardNode(r) {
    if (!state.overlay) return null;
    var cards = state.overlay.querySelectorAll("[data-ocr-card]");
    for (var i = 0; i < cards.length; i++) if (cards[i].getAttribute("data-ocr-card") === r.id) return cards[i];
    return null;
  }
  function refreshRecordCard(r) {
    var card = cardNode(r);
    if (!card) return;
    var hasErr = recordHasErrors(r);
    card.className = "ocr-rec" + ((r.confirmed && !hasErr) ? " confirmed" : "") + (hasErr ? " has-error" : "");
    var badge = card.querySelector(".ocr-badge");
    if (badge) {
      badge.className = "ocr-badge " + (hasErr ? "err" : (r.confirmed ? "ok" : "warn"));
      badge.textContent = hasErr ? "Ошибка распознавания" : (r.confirmed ? "✓ Подтверждена" : "Требует сверки");
    }
    var btn = card.querySelector("[data-ocr-confirm]");
    if (btn) {
      btn.disabled = !!(r.confirmed || hasErr);
      btn.textContent = r.confirmed ? "✓ Подтверждена" : "✓ Сверил(а) и подтвердить";
      if (hasErr) btn.setAttribute("title", "Исправьте поля, отмеченные красным");
      else btn.removeAttribute("title");
    }
    var foot = card.querySelector(".ocr-rec-foot");
    if (foot) {
      var hint = foot.querySelector(".ocr-rec-block");
      if (hasErr && !hint) {
        hint = document.createElement("span");
        hint.className = "ocr-rec-block";
        hint.textContent = "Сначала исправьте выделенные красным поля";
        foot.insertBefore(hint, foot.firstChild);
      } else if (!hasErr && hint && hint.parentNode) {
        hint.parentNode.removeChild(hint);
      }
    }
  }
  function refreshReviewChrome() {
    if (!state.overlay) return;
    var recs = state.records || [];
    var confirmed = recs.filter(function (r) { return r.confirmed && !recordHasErrors(r); }).length;
    var errCount = recs.filter(function (r) { return recordHasErrors(r); }).length;
    var cnt = state.overlay.querySelector(".ocr-count");
    if (cnt) cnt.textContent = "Подтверждено: " + confirmed + " из " + recs.length + (errCount ? " · ошибок: " + errCount : "");
    var diffBtn = state.overlay.querySelector("[data-ocr-diff]");
    if (diffBtn) diffBtn.disabled = !(recs.length > 0 && confirmed === recs.length && errCount === 0);
    var sum = state.overlay.querySelector("[data-ocr-error-summary]");
    if (errCount) {
      if (!sum) {
        sum = document.createElement("div");
        sum.className = "ocr-error";
        sum.setAttribute("data-ocr-error-summary", "1");
        var anchor = state.overlay.querySelector(".ocr-raw-block") || state.overlay.querySelector(".ocr-list-col");
        if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(sum, anchor);
      }
      sum.textContent = "Ошибок распознавания: " + errCount + ". Исправьте выделенные красным поля вручную — такие строки нельзя подтвердить или сохранить, пока ошибка не устранена.";
    } else if (sum && sum.parentNode) {
      sum.parentNode.removeChild(sum);
    }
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
    if ((b = t.closest("[data-ocr-orig]"))) { state.showOriginal = !state.showOriginal; render(); return; }
    if ((b = t.closest("[data-ocr-run]"))) { runOcr(); return; }
    if ((b = t.closest("[data-ocr-retry]"))) {
      if (state.busy || state.mode === "paste") return;
      state.records.forEach(function (r) { r.confirmed = false; });
      state.zoom = 1;
      state.error = "";
      runOcr();
      return;
    }
    if ((b = t.closest("[data-ocr-tess]"))) {
      if (state.busy || state.mode !== "photo") return;
      state.records.forEach(function (r) { r.confirmed = false; });
      state.records = [];
      state.text = "";
      state.rawEngineText = "";
      state.error = "";
      state.stage = "ocr";
      state.progress = "Запуск локального Tesseract (русский)…";
      state.progressPct = 2;
      runOcr("tesseract");
      return;
    }
    if ((b = t.closest("[data-ocr-edit-paste]"))) {
      state.pasteDraft = state.text || "";
      state.pasteError = "";
      state.error = "";
      state.stage = "paste";
      render();
      return;
    }
    if ((b = t.closest("[data-ocr-paste-input]"))) return;
    if ((b = t.closest("[data-ocr-paste-parse]"))) {
      var ta = state.overlay ? state.overlay.querySelector("[data-ocr-paste-input]") : null;
      if (ta) state.pasteDraft = ta.value;
      applyPasteText(state.pasteDraft);
      return;
    }
    if ((b = t.closest("[data-ocr-paste-clip]"))) {
      if (state.clipboardBusy) return;
      state.clipboardBusy = true;
      state.pasteError = "";
      render();
      readClipboardText().then(function (txt) {
        state.clipboardBusy = false;
        if (!state.overlay || state.stage !== "paste") return;
        if (txt && txt.trim()) { state.pasteDraft = txt; applyPasteText(txt); }
        else { state.pasteError = "Буфер обмена пуст или недоступен. Вставьте текст вручную в поле ниже."; render(); }
      }).catch(function () {
        state.clipboardBusy = false;
        if (!state.overlay || state.stage !== "paste") return;
        state.pasteError = "Не удалось прочитать буфер обмена. Вставьте текст вручную в поле ниже (долгое нажатие → «Вставить»).";
        render();
      });
      return;
    }
    if ((b = t.closest("[data-ocr-kind]"))) {
      var kid = b.getAttribute("data-id");
      var newKind = b.getAttribute("data-ocr-kind");
      var rk = readRecordFromDom(kid);
      if (!rk) return;
      rk.kind = newKind === "off" ? "off" : (newKind === "vacation" ? "vacation" : "shift");
      if (rk.kind !== "shift") applyKindRules(rk);
      rk.confirmed = false;
      validateRecord(rk);
      state.error = "";
      render();
      return;
    }
    if ((b = t.closest("[data-ocr-confirm]"))) {
      var id = b.getAttribute("data-ocr-confirm");
      var r = readRecordFromDom(id);
      if (!r) return;
      if (recordKind(r) === "shift") {
        r.route = String(r.route || "").trim();
        r.reportTime = normTime(r.reportTime);
        r.handoverTime = normTime(r.handoverTime);
      }
      var errs = validateRecord(r);
      if (anyError(errs)) {
        var badLabels = [];
        ALL_FIELDS.forEach(function (f) { if (errs[f]) badLabels.push(FIELD_LABELS[f]); });
        state.error = "Строка " + fmtDateFull(r.date) + ": исправьте поля с ошибкой распознавания (" + badLabels.join(", ") + "). Пока ошибка не устранена, строку нельзя подтвердить и сохранить.";
        render();
        return;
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
      var bad = [];
      state.records = records.map(function (r) {
        if (recordKind(r) === "shift") {
          r.route = String(r.route || "").trim();
          r.reportTime = normTime(r.reportTime);
          r.handoverTime = normTime(r.handoverTime);
        }
        if (!r.confirmed || anyError(validateRecord(r))) bad.push(r);
        return r;
      });
      if (bad.length) {
        state.error = "Есть строки с ошибками распознавания или без подтверждения. Исправьте их и подтвердите перед сравнением.";
        render();
        return;
      }
      state.imported = recordsToMonths(state.records);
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
      if (!allConfirmed()) {
        state.error = "Не все строки подтверждены или есть ошибки распознавания. Применение заблокировано.";
        render();
        return;
      }
      var d = state.diff;
      var total = d.added.length + d.changed.length + d.deleted.length;
      if (!total) return;
      state.applying = true;
      state.error = "";
      render();
      var srcLabel = state.mode === "paste" ? "текста (OCR)" : "фото (OCR)";
      var comment = "Импорт из " + srcLabel + ": добавлено " + d.added.length + ", изменено " + d.changed.length +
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
    if (t.getAttribute("data-ocr-paste-input") != null) {
      state.pasteDraft = t.value;
      return;
    }
    var field = t.getAttribute("data-ocr-field");
    if (!field) return;
    var id = t.getAttribute("data-id");
    var r = findRecord(id);
    if (!r) return;
    var wasKind = r.kind || "shift";
    r[field] = t.value;
    revalidateField(r, field);
    if ((r.kind || "shift") !== wasKind) {
      // Маршрут «В»/«B» превратил строку в выходной — перерисовываем карточку
      r.confirmed = false;
      render();
      return;
    }
    var label = t.closest ? t.closest("label") : null;
    if (label) {
      var base = (field === "date" || field === "route") ? "" : "ocr-clear";
      label.className = (base + fieldClass(r, field)).trim() + (field === "route" ? " ocr-shift-field" : "");
    }
    if (r.confirmed) {
      r.confirmed = false;
      render();
      return;
    }
    refreshRecordCard(r);
    refreshReviewChrome();
  }

  window.MetroModules.ocrImport = {
    start: start,
    startPaste: startPaste,
    applyPasteText: applyPasteText,
    parseOcrText: parseOcrText,
    parseStatementText: parseStatementText,
    parsePasteText: function (text, fallbackMonth) { return parseStatementText(text, [], fallbackMonth); },
    validateRecord: validateRecord,
    revalidateField: revalidateField,
    recordHasErrors: recordHasErrors,
    isOffLetter: isOffLetter,
    recordKind: recordKind,
    applyKindRules: applyKindRules,
    cleanVerticalGridLines: cleanVerticalGridLines,
    findTableRows: findTableRows,
    buildRowStrips: buildRowStrips,
    findVerticalSeparators: findVerticalSeparators,
    buildTableCells: buildTableCells,
    renderCellStrip: renderCellStrip,
    isHeaderRowText: isHeaderRowText,
    looksLikeRoute: looksLikeRoute,
    isMalformedToken: isMalformedToken,
    preprocessLines: preprocessLines,
    findSheetBounds: findSheetBounds,
    computeDiff: computeDiff,
    recordsToMonths: recordsToMonths,
    shiftSignature: shiftSignature,
    extractDate: extractDate,
    validDateKey: validDateKey,
    normTime: normTime,
    __state: state
  };
})();
