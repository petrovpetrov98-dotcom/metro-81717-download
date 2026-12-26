/* ============================================================
   Метро 81-717 — офлайн-OCR и импорт выписки для «Графика» (v2.0.34)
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
    handoverPlace: "Место сдачи",
    totalHours: "Всего"
  };
  // Шесть полей смены — прежний контракт errors/suspect. «Всего» хранится
  // отдельно (totalHours/totalError/totalSuspect), чтобы не менять старый формат.
  var ALL_FIELDS = ["date", "route", "reportTime", "handoverTime", "reportPlace", "handoverPlace"];
  var ALL_REVIEW_FIELDS = ALL_FIELDS.concat(["totalHours"]);
  var PLACE_VALUES = ["Д", "М", "Мко"];
  var KIND_LABELS = { shift: "Смена", off: "Выходной", vacation: "Отпуск", sick: "Больничный" };
  var MONTH_NAMES_RU = [
    ["январ", 1], ["феврал", 2], ["март", 3], ["апрел", 4], ["ма", 5], ["июн", 6],
    ["июл", 7], ["август", 8], ["сентябр", 9], ["октябр", 10], ["ноябр", 11], ["декабр", 12]
  ];

  var state = {
    overlay: null,
    api: null,
    mode: "photo", // photo | paste
    engine: "", // mlkit | tesseract | paste
    previewData: "",
    originalData: "",
    sourceData: "",
    cropSourceData: "",
    cropCanvas: null,
    boundsInfo: null,
    monthInfo: null,
    statementTotal: null,
    totalCheck: null,
    deskewAngle: 0,
    showOriginal: false,
    ocrUrl: "",
    canvas: null,
    worker: null,
    workerPromise: null,
    scriptPromise: null,
    busy: false,
    applying: false,
    stage: "prepare", // prepare | ocr | summary (1-click); legacy: preview | paste | review | diff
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
  /* ---------------- v2.0.33: шапка месяца, 5 колонок, «Всего», ВСЕГО */
  var MONTH_LABELS_RU = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  // Месяц и год из шапки: «Октябрь 2026», «за октябрь 2026 г.», «Мая 2027».
  function parseStatementHeader(text) {
    var lines = String(text || "").split(/\r?\n/);
    var re = /(январ|феврал|март|апрел|ма[йяе]|июн|июл|август|сентябр|октябр|ноябр|декабр)[а-яё]{0,3}\s*[.,]?\s*(20\d{2})/i;
    var limit = Math.min(lines.length, 30);
    for (var i = 0; i < limit; i++) {
      var line = lines[i];
      if (!line) continue;
      var m = re.exec(line);
      if (!m) continue;
      var w = m[1].toLowerCase(), mo = 0;
      if (/^янв/.test(w)) mo = 1;
      else if (/^фев/.test(w)) mo = 2;
      else if (/^мар/.test(w)) mo = 3;
      else if (/^апр/.test(w)) mo = 4;
      else if (/^ма/.test(w)) mo = 5;
      else if (/^июн/.test(w)) mo = 6;
      else if (/^июл/.test(w)) mo = 7;
      else if (/^авг/.test(w)) mo = 8;
      else if (/^сен/.test(w)) mo = 9;
      else if (/^окт/.test(w)) mo = 10;
      else if (/^ноя/.test(w)) mo = 11;
      else if (/^дек/.test(w)) mo = 12;
      if (!mo) continue;
      var y = +m[2];
      if (y < 2000 || y > 2100) continue;
      return { month: y + "-" + pad2(mo), year: y, monthNo: mo, raw: m[0].replace(/\s+/g, " ").trim() };
    }
    return null;
  }
  function monthLabelRu(monthKey) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ""));
    if (!m) return String(monthKey || "");
    var idx = +m[2] - 1;
    return (idx >= 0 && idx < 12 ? MONTH_LABELS_RU[idx] : m[2]) + " " + m[1];
  }
  function statementMonthInfo(text, fallbackMonth) {
    var h = parseStatementHeader(text);
    var fb = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(fallbackMonth || "")) ? fallbackMonth : currentMonth();
    if (h) return { month: h.month, source: "header", raw: h.raw, fallback: fb, mismatch: h.month !== fb };
    return { month: fb, source: "fallback", raw: "", fallback: fb, mismatch: false };
  }
  // Десятичные часы из выписки: «8,48» = 8.48 ч (сотые доли часа), не 8:48.
  function parseHundredths(v) {
    if (v == null || v === "") return null;
    if (typeof v === "number") {
      if (!isFinite(v) || v < 0 || v > 24) return null;
      return Math.round(v * 100);
    }
    var t = String(v).trim().replace(/\s+/g, "").replace(".", ",");
    if (!t || /^[-—–]+$/.test(t)) return null;
    var m = /^(\d{1,2}),(\d{2})$/.exec(t);
    if (!m) return null;
    var h = +m[1], fr = +m[2];
    // Именно сотые доли часа (0,75 = 45 минут; 8,48 = 8,4833 ч), а не минуты:
    // дробная часть 00–99, максимум 24,00 ч.
    if (h > 24 || (h === 24 && fr > 0)) return null;
    return h * 100 + fr;
  }
  function normalizeTotalText(v) {
    var s = String(v == null ? "" : v).trim().replace(/\s+/g, "");
    if (!s || /^[-—–]+$/.test(s)) return "";
    var h = parseHundredths(s);
    if (h == null) return null;
    return Math.floor(h / 100) + "," + pad2(h % 100);
  }
  function fmtHundredths(h) {
    if (h == null || !isFinite(Number(h))) return "—";
    var n = Math.round(Number(h));
    var sign = n < 0 ? "−" : "";
    n = Math.abs(n);
    return sign + Math.floor(n / 100) + "," + pad2(n % 100);
  }
  function timeToMin(t) {
    var m = /^(\d{2}):(\d{2})$/.exec(String(t || ""));
    if (!m) return null;
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  function durationMinCross(start, end) {
    var a = timeToMin(start), b = timeToMin(end);
    if (a == null || b == null) return null;
    var d = b - a;
    if (d < 0) d += 1440;
    return d;
  }
  function minutesToHundredths(min) { return Math.round((Number(min) || 0) * 100 / 60); }

  function anyError(errors) {
    if (!errors) return false;
    for (var i = 0; i < ALL_FIELDS.length; i++) if (isTrue(errors[ALL_FIELDS[i]])) return true;
    return false;
  }

  var lastParseMeta = null;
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
    if (/^\d{1,2}[:.]\S{2}$/.test(t)) return true; // 16:2B, 07:0O — время с искажённой цифрой
    if (/^\d{3,}[A-Za-zА-Яа-яЁё]?$/.test(t)) return true; // 550, 01304, 2000д
    if (/^\d+[A-Za-zА-Яа-яЁё]+\d*$/.test(t)) return true; // 20оо, 15ЗО
    if (/^\d+[.,:;]+\d+(?:[.,:;]+\d+)*$/.test(t)) return true; // 15,32 (запятая), 15:3:0
    return false;
  }
  // Место (Д / М / Мко) из одного токена; латинские двойники M/K/O/D тоже понимаем.
  function placeFromToken(tok) {
    var t = String(tok == null ? "" : tok).trim().replace(/[.,;:]+$/, "");
    if (!t) return "";
    t = t.replace(/[M]/g, "М").replace(/[m]/g, "м").replace(/[K]/g, "К").replace(/[k]/g, "к")
      .replace(/[O]/g, "О").replace(/[o]/g, "о").replace(/^D$/, "Д").replace(/^d$/, "д");
    var low = t.toLowerCase();
    if (low === "д") return "Д";
    if (low === "м") return "М";
    if (low === "мко") return "Мко";
    return "";
  }
  // Ячейка «Начало»/«Оконч.»: время и (необязательно) место, например «16:28 Д»,
  // «00:57 Мко», «16:28Д». «-» — пустая ячейка. Ничего не угадываем.
  function parseTimePlaceCell(raw) {
    var src = String(raw == null ? "" : raw).trim().replace(/\s+/g, " ");
    var out = {
      time: "", place: "", raw: src, empty: !src, dash: /^[-—–]+$/.test(src),
      badTokens: [], bad: { time: false, place: false, other: false }
    };
    if (!src || out.dash) return out;
    var glued = /^(\d{1,2}[:.]\d{2})([A-Za-zА-Яа-яЁё]{1,3})$/.exec(src);
    if (glued) src = glued[1] + " " + glued[2];
    src.split(" ").forEach(function (tok) {
      var t = tok.replace(/^[«»"'()]+|[«»"'()]+$/g, "").replace(/[.,;:]+$/, "");
      if (!t) return;
      if (/^\d{1,2}[:.]\d{2}$/.test(t) || /^\d{1,2}[:.]\S{2}$/.test(t)) {
        var nt = /^\d{1,2}[:.]\d{2}$/.test(t) ? normTime(t) : "";
        if (nt && !out.time) { out.time = nt; return; }
        out.bad.time = true;
        out.badTokens.push(tok);
        return;
      }
      var pl = placeFromToken(t);
      if (pl && !out.place) { out.place = pl; return; }
      if (/^[A-Za-zА-Яа-яЁё]{1,3}$/.test(t) && !STOP_WORDS[t.toLowerCase()]) {
        // Буквенный токен на месте «Д/М/Мко» не распознан как место — не угадываем.
        out.bad.place = true;
        out.badTokens.push(tok);
        return;
      }
      out.bad.other = true;
      out.badTokens.push(tok);
    });
    return out;
  }
  // Ячейка только со временем (старый 6-колоночный формат: места в отдельных колонках).
  function parseTimeOnlyCell(raw) {
    var p = parseTimePlaceCell(raw);
    p.place = "";
    return p;
  }
  function parseDateCell(raw, ctx) {
    var s = String(raw == null ? "" : raw).trim();
    var res = { key: "", day: null, explicit: false, invalid: false, raw: s };
    if (!s) return res;
    var fd = extractDate(s, ctx.monthKey);
    if (fd && validDateKey(fd.key)) { res.key = fd.key; res.explicit = true; res.day = +fd.key.slice(8, 10); return res; }
    if (/\b\d{1,2}[.\/]\d{1,2}[.\/]\d{2,4}\b/.test(s) || /\b\d{4}-\d{2}-\d{2}\b/.test(s)) { res.invalid = true; return res; }
    var m = /^(\d{1,2})[.]?$/.exec(s);
    if (m) {
      var d = +m[1];
      if (d >= 1 && d <= ctx.dim) { res.day = d; res.explicit = true; res.key = keyOf(ctx.year, ctx.month, d); }
      else res.invalid = true;
      return res;
    }
    res.invalid = true;
    return res;
  }
  // Итоговая строка выписки «ВСЕГО: 159,21» (допускаем латинские двойники букв).
  function parseStatementTotal(text) {
    var lines = String(text || "").split(/\r?\n/);
    var re = /(?:^|\s)[ВB][СC][ЕE][ГГ][ОO]\s*[:=.]?\s*(\d{1,4})[.,](\d{2})(?=\s|$)/i;
    for (var i = lines.length - 1; i >= 0; i--) {
      var line = lines[i].replace(/[|]/g, " ").replace(/\s+/g, " ").trim();
      if (!line) continue;
      var m = re.exec(line);
      if (!m) continue;
      var h = +m[1], fr = +m[2];
      if (!isFinite(h) || h > 9999) continue;
      var hundredths = h * 100 + fr;
      return { hundredths: hundredths, value: hundredths / 100, raw: m[0].trim(), text: m[1] + "," + m[2] };
    }
    return null;
  }
  function computeStatementTotalCheck(records, stTotal) {
    if (!stTotal) return null;
    var sum = 0, counted = 0, missing = 0;
    (records || []).forEach(function (r) {
      if (!r) return;
      var kind = r.kind || "shift";
      if (kind !== "shift") { counted++; return; }
      var blankT = r.totalHours == null || !String(r.totalHours).trim() || /^[-—–]+$/.test(String(r.totalHours).trim());
      if (r.totalOverride === true && blankT) { counted++; return; }
      var th = r.hasTotal ? parseHundredths(r.totalHours) : null;
      if (th == null) { missing++; return; }
      sum += th; counted++;
    });
    var delta = sum - stTotal.hundredths;
    var status = (delta === 0 && missing === 0) ? "ok" : (missing > 0 ? "incomplete" : "mismatch");
    return {
      status: status, rowsSum: sum, rowsSumText: fmtHundredths(sum),
      statement: stTotal.hundredths, statementText: fmtHundredths(stTotal.hundredths),
      delta: delta, deltaText: fmtHundredths(Math.abs(delta)),
      counted: counted, missing: missing
    };
  }
  // Матсверка «Всего» = (Оконч. − Начало), часы округляются до сотых; переход
  // через полночь учитывается. Значения полей НЕ пересчитываются автоматически.
  function evaluateTotal(r) {
    if (!r || !r.hasTotal) return false;
    var kind = r.kind || "shift";
    var totalText = r.totalHours == null ? "" : String(r.totalHours).trim();
    var th = parseHundredths(totalText);
    var invalid = !!totalText && th == null && !/^[-—–]+$/.test(totalText);
    var check = { computed: null, stated: th, delta: null, computedMin: null, status: "" };
    if (kind !== "shift") {
      check.computed = 0;
      check.delta = th == null ? 0 : th;
      if (invalid) { check.status = "invalid"; r.totalError = true; }
      else if (th != null && th !== 0) { check.status = "mismatch"; r.totalError = true; }
      else { check.status = "ok"; r.totalError = false; }
    } else {
      var durMin = (timeToMin(r.reportTime) != null && timeToMin(r.handoverTime) != null) ? durationMinCross(r.reportTime, r.handoverTime) : null;
      var computed = durMin != null ? minutesToHundredths(durMin) : null;
      check.computed = computed; check.computedMin = durMin;
      if (computed != null && th != null) check.delta = th - computed;
      if (th == null) { check.status = invalid ? "invalid" : "missing"; r.totalError = true; }
      else if (computed == null) { check.status = "incomplete"; r.totalError = true; }
      else if (check.delta !== 0) { check.status = "mismatch"; r.totalError = true; }
      else { check.status = "ok"; r.totalError = false; }
    }
    // Ручное подтверждение «✓ Верно»: значение валидного формата (или пустое/«-»)
    // принимается без правки цифр; при ручной правке отметка сбрасывается.
    var blankTotal = !totalText || /^[-—–]+$/.test(totalText);
    if (r.totalOverride === true && (th != null || blankTotal)) {
      if (th != null) { check.status = "verified"; r.totalError = false; }
      else { check.status = "blank"; r.totalError = false; check.delta = null; }
    } else if (r.totalOverride === true) {
      r.totalOverride = false;
    }
    r.totalCheck = check;
    return r.totalError;
  }
  function fieldSuspect(r, field) {
    if (!r) return false;
    if (field === "totalHours") return !!(r.hasTotal && r.totalSuspect);
    var kind = r.kind || "shift";
    if (field !== "date" && kind !== "shift") return false;
    return !!(r.suspect && isTrue(r.suspect[field]));
  }
  function fieldBlocked(r, field) {
    if (!r) return false;
    if (field === "totalHours") {
      if (!r.hasTotal) return false;
      if (r.totalError == null) evaluateTotal(r);
      return r.totalError === true || r.totalSuspect === true;
    }
    var kind = r.kind || "shift";
    if (field !== "date" && kind !== "shift") return false;
    if (r.errors && isTrue(r.errors[field])) return true;
    return fieldSuspect(r, field);
  }
  function recordBlocked(r) {
    if (!r) return true;
    if (recordHasErrors(r)) return true;
    for (var i = 0; i < ALL_REVIEW_FIELDS.length; i++) {
      if (fieldBlocked(r, ALL_REVIEW_FIELDS[i])) return true;
    }
    return false;
  }
  // Ручная отметка «Верно» для поля с низкой уверенностью (или правка значения).
  function markFieldReviewed(r, field) {
    if (!r) return false;
    if (field === "totalHours") {
      var rawT = String(r.totalHours == null ? "" : r.totalHours).trim();
      var blankT = !rawT || /^[-—–]+$/.test(rawT);
      var n = blankT ? "" : normalizeTotalText(rawT);
      if (n === null) return false; // неверный формат часов — сначала исправить
      r.totalHours = n;
      r.totalSuspect = false;
      r.totalOverride = true;
      if (r.hasTotal) r.totalError = evaluateTotal(r);
      return !r.totalError;
    }
    if (r.suspect) r.suspect[field] = false;
    revalidateField(r, field);
    return !fieldBlocked(r, field);
  }
  function recordHasSuspects(r) {
    if (!r) return false;
    for (var i = 0; i < ALL_REVIEW_FIELDS.length; i++) if (fieldSuspect(r, ALL_REVIEW_FIELDS[i])) return true;
    return false;
  }
  // Кнопка «Верно» показывается только для низкой уверенности (жёлтое поле),
  // но не для жёсткой ошибки распознавания/формата — её нужно исправлять.
  function fieldNeedsVerify(r, field) {
    if (!r) return false;
    if (field === "totalHours") {
      if (!r.hasTotal) return false;
      if (r.totalError == null) evaluateTotal(r);
      if (!r.totalError) return r.totalSuspect === true;
      // «Верно» доступно и при красном «Всего»: расхождение с (Оконч. − Начало)
      // или пустая 5-я ячейка, если формат значения валидный (или пусто/«-»).
      var rawT = String(r.totalHours == null ? "" : r.totalHours).trim();
      return !rawT || /^[-—–]+$/.test(rawT) || parseHundredths(rawT) != null;
    }
    if (!fieldSuspect(r, field)) return false;
    return !(r.errors && isTrue(r.errors[field]));
  }
  function recordHasHardError(r) {
    if (!r) return true;
    if (recordHasErrors(r)) return true;
    if (r.hasTotal) {
      if (r.totalError == null) evaluateTotal(r);
      return r.totalError === true;
    }
    return false;
  }
  function recordBlockReason(r) {
    if (!r) return "";
    if (recordHasErrors(r)) return "Сначала исправьте выделенные красным поля";
    if (r.hasTotal) {
      if (r.totalError == null) evaluateTotal(r);
      if (r.totalError) {
        return fieldNeedsVerify(r, "totalHours")
          ? "Проверьте поле «Всего»: оно не сходится с расчётом (Оконч. − Начало) — нажмите «Верно» или исправьте значение"
          : "Проверьте поле «Всего»: оно не сходится с расчётом (Оконч. − Начало)";
      }
    }
    for (var i = 0; i < ALL_REVIEW_FIELDS.length; i++) {
      if (fieldNeedsVerify(r, ALL_REVIEW_FIELDS[i])) return "Подтвердите жёлтые поля кнопкой «Верно» или исправьте значение";
    }
    return "";
  }
  function refreshTotalCheck() {
    if (!state.statementTotal) { state.totalCheck = null; return null; }
    state.totalCheck = computeStatementTotalCheck(state.records, state.statementTotal);
    return state.totalCheck;
  }
  function totalCheckBlocked() {
    if (!state.statementTotal) return false;
    var tc = refreshTotalCheck();
    return !!(tc && tc.status !== "ok");
  }

  function structuredCellsForLine(rawLine, meta) {
    if (meta && meta.cells && meta.cells.length >= 4) {
      var mt = meta.cells.map(function (c) { return c && c.text != null ? String(c.text).trim() : ""; });
      if (mt.length >= 6) return { profile: "legacy6", cells: mt.slice(0, 6), meta: meta };
      if (mt.length === 5) return { profile: "v5", cells: mt.slice(0, 5), meta: meta };
      return { profile: "v4", cells: mt.slice(0, 4), meta: meta };
    }
    var line = String(rawLine == null ? "" : rawLine).trim();
    if (line.indexOf("|") < 0) return null;
    var parts = line.split("|").map(function (s) { return s.trim(); });
    if (parts.length > 2 && parts[0] === "" && /^\|/.test(line)) parts.shift();
    if (parts.length > 2 && parts[parts.length - 1] === "" && /\|$/.test(line)) parts.pop();
    if (parts.length >= 6) return { profile: "legacy6", cells: parts.slice(0, 6), meta: null };
    if (parts.length === 5) return { profile: "v5", cells: parts.slice(0, 5), meta: null };
    return null;
  }
  function parseStructuredRow(entry, ctx) {
    var profile = entry.structured;
    var cells = (entry.cells || []).map(function (c) { return c == null ? "" : String(c).trim(); });
    var meta = entry.meta || null;
    // Если в таблице есть 5-я колонка «Всего» (по сетке), а в строке она пустая
    // и обрезана — восстанавливаем пустую ячейку, а не сдвигаем колонки.
    var metaCols = meta ? (Number(meta.colsTotal) || Number(meta.cols) || 0) : 0;
    if (profile === "v4" && metaCols >= 5) {
      profile = "v5";
      cells = cells.slice(0, 5);
      while (cells.length < 5) cells.push("");
    }
    var raw = entry.raw || entry.text || cells.join(" | ");
    if (isHeaderRowText(raw) || parseStatementHeader(raw) || /(^|\s)[ВB][СC][ЕE][ГГ][ОO](?=\s|:|$)/i.test(raw) || /выписк|итого|подпис/i.test(raw)) return null;
    var dateInfo = parseDateCell(cells[0], ctx);
    if (!dateInfo.key && !dateInfo.day && !dateInfo.invalid) {
      if (!cells.some(function (c, i) { return i > 1 && c; })) return null;
    }
    function mcell(i) {
      if (!meta || !meta.cells) return null;
      var c = meta.cells[i];
      return c && c.text != null ? c : null;
    }
    function cellLow(i, rawText) {
      var c = mcell(i);
      if (c && c.confidence != null) {
        var v = Number(c.confidence);
        if (isFinite(v)) return v < 78;
      }
      if (ctx.hasWords) return lowConf(ctx.confMap, rawText);
      return false;
    }
    function cellRect(i) {
      var c = mcell(i);
      if (!c) return null;
      if (c.rect) return c.rect;
      if (c.x0 != null && c.x1 != null) return { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 };
      return null;
    }
    var routeCell = cells[1] || "";
    var rtrim = routeCell.trim();
    var kind = "shift", route = "", routeErr = false;
    if (!rtrim || /^[-—–]+$/.test(rtrim)) routeErr = true;
    else if (isOffLetter(rtrim) || /выходн/i.test(rtrim)) kind = "off";
    else if (/^от(пуск)?$/i.test(rtrim) || /отпуск/i.test(rtrim)) kind = "vacation";
    else if (/^б(ольничн\w*)?$/i.test(rtrim) || /больничн/i.test(rtrim)) kind = "sick";
    else {
      var rc = rtrim.replace(/^[«»"'()]+|[«»"'()]+$/g, "");
      if (looksLikeRoute(rc)) route = rc;
      else routeErr = true;
    }
    var sp = parseTimePlaceCell(""), ep = parseTimePlaceCell("");
    var reportPlace = "", handoverPlace = "", place1Err = false, place2Err = false;
    var totalCell = "", hasTotal = false, incompleteCols = false;
    if (profile === "v5") {
      sp = parseTimePlaceCell(cells[2]); ep = parseTimePlaceCell(cells[3]);
      totalCell = cells[4] || ""; hasTotal = true;
    } else if (profile === "legacy6") {
      sp = parseTimeOnlyCell(cells[2]); ep = parseTimeOnlyCell(cells[3]);
      var p1 = placeFromToken(cells[4]), p2 = placeFromToken(cells[5]);
      reportPlace = p1 || ""; handoverPlace = p2 || "";
      place1Err = !p1; place2Err = !p2;
    } else {
      // 4 колонки вместо 5/6: неизвестно, какая ячейка потеряна. Не сдвигаем
      // «Оконч.» в «Явку» и второе место в первое — строка блокируется.
      incompleteCols = true;
      sp = parseTimePlaceCell(""); ep = parseTimePlaceCell("");
    }
    var reportTime = sp.time || "", handoverTime = ep.time || "";
    if (profile === "v5") { reportPlace = sp.place || ""; handoverPlace = ep.place || ""; }
    var dateKey = dateInfo.key || "", dateErr = !dateKey;
    if (kind !== "shift") {
      reportTime = ""; handoverTime = ""; reportPlace = ""; handoverPlace = "";
      route = ""; routeErr = false;
    }
    var errors = { date: dateErr, route: false, reportTime: false, handoverTime: false, reportPlace: false, handoverPlace: false };
    if (kind === "shift") {
      errors.route = routeErr || !route;
      if (incompleteCols) {
        errors.reportTime = true; errors.handoverTime = true;
        errors.reportPlace = true; errors.handoverPlace = true;
      } else if (profile === "legacy6") {
        // Красная ошибка — только пустое поле или неверный формат самого значения;
        // соседний мусор в ячейке даёт жёлтую рамку (suspect), не блокировку.
        errors.reportTime = !reportTime || sp.bad.time;
        errors.reportPlace = !reportPlace || place1Err;
        errors.handoverTime = !handoverTime || ep.bad.time;
        errors.handoverPlace = !handoverPlace || place2Err;
      } else {
        errors.reportTime = !reportTime || sp.bad.time;
        errors.reportPlace = !reportPlace || sp.bad.place;
        errors.handoverTime = !handoverTime || ep.bad.time;
        errors.handoverPlace = !handoverPlace || ep.bad.place;
      }
    }
    var low0 = cellLow(0, cells[0]), low1 = cellLow(1, routeCell);
    var low2 = cellLow(2, cells[2]), low3 = cellLow(3, cells[3]);
    var suspect = {
      date: !dateKey || low0,
      route: kind === "shift" && (!route || low1),
      reportTime: kind === "shift" && (!reportTime || sp.bad.time || sp.bad.other || low2),
      handoverTime: kind === "shift" && (!handoverTime || ep.bad.time || ep.bad.other || low3),
      reportPlace: kind === "shift" && (!reportPlace || sp.bad.place || sp.bad.other || low2),
      handoverPlace: kind === "shift" && (!handoverPlace || ep.bad.place || ep.bad.other || low3)
    };
    var totalHours = "", totalRaw = "";
    if (hasTotal) {
      totalRaw = String(totalCell || "").trim();
      var nTotal = normalizeTotalText(totalRaw);
      totalHours = nTotal == null ? totalRaw : nTotal;
    }
    var rec = {
      id: uid("r" + (ctx.seq++) + "_"),
      date: dateKey, kind: kind,
      route: kind === "shift" ? route : "",
      reportTime: reportTime, handoverTime: handoverTime,
      reportPlace: reportPlace, handoverPlace: handoverPlace,
      totalHours: totalHours, totalRaw: totalRaw, hasTotal: hasTotal,
      raw: raw, rawParts: entry.parts || [raw],
      confirmed: false, suspect: suspect, errors: errors, totalSuspect: false
    };
    if (hasTotal) {
      rec.totalSuspect = kind === "shift" && cellLow(4, totalCell);
      evaluateTotal(rec);
    }
    if (meta && meta.cells) {
      rec.cells = meta.cells.map(function (c, i) {
        return c ? { col: i, text: c.text || "", confidence: c.confidence, rect: cellRect(i) } : { col: i, text: "", confidence: null, rect: null };
      });
      var map = (profile === "v5") ? { date: 0, route: 1, reportTime: 2, reportPlace: 2, handoverTime: 3, handoverPlace: 3, totalHours: 4 } :
        (profile === "legacy6") ? { date: 0, route: 1, reportTime: 2, handoverTime: 3, reportPlace: 4, handoverPlace: 5 } :
          { date: 0, route: 1, reportTime: 2, reportPlace: 2, handoverTime: 3, handoverPlace: 3 };
      var rects = {};
      ALL_REVIEW_FIELDS.forEach(function (f) {
        var idx = map[f];
        if (idx != null) { var rr = cellRect(idx); if (rr) rects[f] = { x0: rr.x0, y0: rr.y0, x1: rr.x1, y1: rr.y1 }; }
      });
      if (Object.keys(rects).length) {
        rec.cropRects = rects;
        rec.cropFrame = meta.frame ? { w: Number(meta.frame.w) || 0, h: Number(meta.frame.h) || 0 } : null;
      }
    }
    rec.profile = profile;
    if (dateKey) ctx.lastDay = +dateKey.slice(8, 10);
    return rec;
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

  // Итоговое «Всего» в конце обычной строки: только с запятой (8,48 / 0,00),
  // чтобы не спутать с временем 07.00 / 15.30 и не угадывать десятичную точку.
  function extractTrailingTotal(line) {
    var s = String(line == null ? "" : line).replace(/\s+$/, "");
    var m = /(^|\s)(\d{1,2},\d{2})$/.exec(s);
    if (!m) return { line: s, hasTotal: false, raw: "", totalHours: "" };
    var work = s.slice(0, s.length - m[2].length).replace(/\s+$/, "");
    var n = normalizeTotalText(m[2]);
    return { line: work, hasTotal: true, raw: m[2], totalHours: n == null ? m[2] : n };
  }
  // Токен похож на место (валидное Д/М/Мко) или на искажённую букву места (A и т.п.).
  function isPlaceLikeToken(t) {
    if (!t) return false;
    if (placeFromToken(t)) return true;
    return /^[A-Za-zА-Яа-яЁё]$/.test(t) && !isOffLetter(t) && !STOP_WORDS[t.toLowerCase()];
  }

  function parsePlainEntry(entry, ctx) {
    var rawLine = String(entry && entry.text != null ? entry.text : "");
    if (STATEMENT_SKIP_RE.test(rawLine) && extractTimes(rawLine).length === 0) return null;
    var tot = extractTrailingTotal(rawLine);
    var line = tot.line;
    var times = extractTimes(line);
    if (STATEMENT_SKIP_RE.test(rawLine) && times.length === 0) return null;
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
    else if (hasDataAnchor && (hasRouteProbe || hasMalformedProbe || placesProbe.length > 0)) kind = "shift";
    else return null;

    var explicitDay = null;
    var dayInvalid = false;
    if (dayMatch && !fullDate) {
      var dn = +dayMatch[1];
      if (dn >= 1 && dn <= 31) explicitDay = dn;
      else { dayRaw = ""; dayInvalid = true; }
    } else if (!dayMatch) dayRaw = "";

    var dateKey = "", inferred = false, dateError = false;
    if (fullDate) dateKey = fullDate.key;
    else if (invalidDateToken || dayInvalid) { dateKey = ""; dateError = true; }
    else if (explicitDay != null) {
      if (explicitDay < 1 || explicitDay > ctx.dim) { dateKey = ""; dateError = true; }
      else dateKey = keyOf(ctx.year, ctx.month, explicitDay);
    } else {
      if (times.length === 0) return null;
      if (ctx.lastDay >= ctx.dim) { dateKey = ""; dateError = true; }
      else {
        explicitDay = ctx.lastDay + 1;
        dateKey = keyOf(ctx.year, ctx.month, explicitDay);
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
    placesProbe.forEach(function (p) { cutToken(p.raw); });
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
        placesProbe.forEach(function (p) { routeLine = maskTokenOccurrences(routeLine, p.raw); });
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
      placesProbe.forEach(function (p) { consume(p.raw); });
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

    if (kind === "shift" && isOffLetter(route)) kind = "off";
    var errors = { date: false, route: false, reportTime: false, handoverTime: false, reportPlace: false, handoverPlace: false };
    if (dateError || !dateKey) errors.date = true;
    var slotVal = ["", ""], slotRaw = ["", ""], slotErr = [false, false];
    var badAsTime = [];
    var timeGarbage = false, reportPlaceGarbage = false, handoverPlaceGarbage = false, routeGarbage = false;
    var reportPlace = "", handoverPlace = "", reportPlaceRaw = "", handoverPlaceRaw = "";
    var reportPlaceBad = false, handoverPlaceBad = false;
    if (kind === "shift") {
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
      // Позиции токенов-мест (включая искажённые однобуквенные): второе место
      // не переезжает в первое, если первое не распознано.
      var placeToks = [];
      toks.forEach(function (t) {
        if (!isPlaceLikeToken(t.clean)) return;
        placeToks.push({ clean: t.clean, pos: t.pos, value: placeFromToken(t.clean) || "" });
      });
      var placesPos = placeToks.length ? placeToks[0].pos : Infinity;
      var paired = false, between = [], afterSecond = [], beforeFirst = [];
      if (times.length >= 2) {
        var betweenToks = toks.filter(function (t) { return t.pos > times[0].pos && t.pos < times[1].pos; });
        paired = betweenToks.some(function (t) { return isPlaceLikeToken(t.clean) || /^[-—–]+$/.test(t.clean); });
        if (paired) {
          between = placeToks.filter(function (p) { return p.pos > times[0].pos && p.pos < times[1].pos; });
          afterSecond = placeToks.filter(function (p) { return p.pos > times[1].pos; });
          beforeFirst = placeToks.filter(function (p) { return p.pos < times[0].pos; });
        }
      }
      var placeExtra = false;
      if (paired) {
        reportPlaceRaw = between[0] ? between[0].clean : "";
        reportPlace = between[0] ? between[0].value : "";
        reportPlaceBad = !!(between[0] && !between[0].value);
        handoverPlaceRaw = afterSecond[0] ? afterSecond[0].clean : "";
        handoverPlace = afterSecond[0] ? afterSecond[0].value : "";
        handoverPlaceBad = !!(afterSecond[0] && !afterSecond[0].value);
        placeExtra = beforeFirst.length > 0 || between.length > 1 || afterSecond.length > 1;
      } else {
        reportPlaceRaw = placeToks[0] ? placeToks[0].clean : "";
        reportPlace = placeToks[0] ? placeToks[0].value : "";
        reportPlaceBad = !!(placeToks[0] && !placeToks[0].value);
        handoverPlaceRaw = placeToks[1] ? placeToks[1].clean : "";
        handoverPlace = placeToks[1] ? placeToks[1].value : "";
        handoverPlaceBad = !!(placeToks[1] && !placeToks[1].value);
        placeExtra = placeToks.length > 2;
      }
      errors.route = !route || routeAmbiguous || extraRouteTokens.length > 0 || routeGarbage;
      errors.reportPlace = !reportPlace || reportPlaceBad;
      errors.handoverPlace = !handoverPlace || handoverPlaceBad;

      var seq = [];
      times.forEach(function (t) { seq.push({ pos: t.pos, value: t.value, raw: t.raw, bad: false }); });
      if (times.length <= 2) {
        malformedTokens.forEach(function (mt) {
          if (!(mt.pos > Math.max(dateEnd, routeEnd))) return;
          if (mt.pos >= placesPos) return;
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
      timeGarbage = overflow;
      errors.reportTime = slotErr[0];
      errors.handoverTime = slotErr[1];

      var placesRegion = false, extraRegion = false;
      malformedTokens.forEach(function (mt) {
        if (badAsTime.indexOf(mt) >= 0) return;
        if (placeToks.length < 2) placesRegion = true;
        else extraRegion = true;
      });
      if (placesRegion) { reportPlaceGarbage = true; handoverPlaceGarbage = true; }
      if (extraRegion) routeGarbage = true;
    }

    var suspect = {
      date: inferred || !dateKey || (fullDate ? lowConf(ctx.confMap, fullDate.raw) : (dayRaw ? lowConf(ctx.confMap, dayRaw) : true)),
      route: kind === "shift" && (!route || lowConf(ctx.confMap, route) || routeAmbiguous || extraRouteTokens.length > 0 || routeGarbage),
      reportTime: kind === "shift" && (!slotVal[0] || lowConf(ctx.confMap, slotRaw[0]) || timeGarbage),
      handoverTime: kind === "shift" && (!slotVal[1] || lowConf(ctx.confMap, slotRaw[1]) || timeGarbage),
      reportPlace: kind === "shift" && (!reportPlace || (reportPlaceRaw ? lowConf(ctx.confMap, reportPlaceRaw) : false) || placeExtra || reportPlaceGarbage),
      handoverPlace: kind === "shift" && (!handoverPlace || (handoverPlaceRaw ? lowConf(ctx.confMap, handoverPlaceRaw) : false) || placeExtra || handoverPlaceGarbage)
    };
    var rec = {
      id: uid("r" + (ctx.seq++) + "_"),
      date: dateKey,
      kind: kind,
      route: kind === "shift" ? route : "",
      reportTime: kind === "shift" ? slotVal[0] : "",
      handoverTime: kind === "shift" ? slotVal[1] : "",
      reportPlace: kind === "shift" ? reportPlace : "",
      handoverPlace: kind === "shift" ? handoverPlace : "",
      totalHours: tot.hasTotal ? tot.totalHours : "",
      totalRaw: tot.hasTotal ? tot.raw : "",
      hasTotal: !!tot.hasTotal,
      raw: rawLine,
      rawParts: entry.parts || [rawLine],
      confirmed: false,
      suspect: suspect,
      errors: errors,
      totalSuspect: false
    };
    if (rec.hasTotal) evaluateTotal(rec);
    if (dateKey) {
      var dd = +dateKey.slice(8, 10);
      if (dd) ctx.lastDay = dd;
    }
    return rec;
  }

  function parseStatementText(text, words, fallbackMonth, structuredInput) {
    var rawText = String(text == null ? "" : text);
    var monthInfo = statementMonthInfo(rawText, fallbackMonth);
    var effectiveMonth = monthInfo.month;
    var mp = /^(\d{4})-(\d{2})$/.exec(effectiveMonth);
    var now = new Date();
    var year = mp ? +mp[1] : now.getFullYear();
    var month = mp ? +mp[2] : (now.getMonth() + 1);
    var dim = daysInMonth(year, month);
    var ctx = {
      year: year, month: month, dim: dim, monthKey: effectiveMonth,
      confMap: makeConfMap(words), hasWords: !!(words && words.length),
      lastDay: 0, seq: 0
    };
    var stTotal = parseStatementTotal(rawText);
    var records = [];
    if (structuredInput && structuredInput.length) {
      structuredInput.forEach(function (entry) {
        if (!entry) return;
        var cells = entry.cells || [];
        var profile = entry.profile || (cells.length >= 6 ? "legacy6" : (cells.length === 5 ? "v5" : (cells.length === 4 ? "v4" : null)));
        if (!profile) return;
        var rec = parseStructuredRow({
          structured: profile, cells: cells, meta: entry.meta || null,
          raw: entry.raw || "", parts: entry.parts || [entry.raw || ""]
        }, ctx);
        if (rec) records.push(rec);
      });
    } else {
      var rawLines = rawText.split(/\r?\n/);
      var plainBuf = [];
      var flushPlain = function () {
        if (!plainBuf.length) return;
        var logical = preprocessLines(plainBuf);
        plainBuf = [];
        logical.forEach(function (entry) {
          var rec = parsePlainEntry(entry, ctx);
          if (rec) records.push(rec);
        });
      };
      rawLines.forEach(function (rawLine) {
        var trimmed = String(rawLine == null ? "" : rawLine).trim();
        if (!trimmed) return;
        if (trimmed.indexOf("|") >= 0) {
          var st = structuredCellsForLine(trimmed, null);
          if (st && st.profile) {
            flushPlain();
            var rec = parseStructuredRow({
              structured: st.profile, cells: st.cells, meta: st.meta || null,
              raw: trimmed, parts: [trimmed]
            }, ctx);
            if (rec) records.push(rec);
            return;
          }
        }
        plainBuf.push(rawLine);
      });
      flushPlain();
    }
    lastParseMeta = {
      monthInfo: monthInfo,
      statementTotal: stTotal,
      totalCheck: computeStatementTotalCheck(records, stTotal)
    };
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
    if (field === "totalHours") {
      // «Всего» — контрольное поле: принимаем только формат часов «8,48»
      // (точка/запятая), значения не угадываем. Сверка с (Оконч. − Начало)
      // включает переход через полночь и округление до сотых.
      r.hasTotal = true;
      var rawTotal = String(r.totalHours == null ? "" : r.totalHours).trim();
      r.totalHours = rawTotal;
      var normTotal = normalizeTotalText(rawTotal);
      if (normTotal !== null) r.totalHours = normTotal;
      r.totalOverride = false; // ручная правка снимает подтверждение «Верно»
      evaluateTotal(r);
      if (!r.totalError) r.totalSuspect = false;
      return !fieldBlocked(r, "totalHours");
    }
    if ((field === "reportTime" || field === "handoverTime") && r.hasTotal) {
      r.totalOverride = false;
      evaluateTotal(r);
    }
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
  function fieldNeedsAttention(r, field) {
    if (!r) return false;
    if (field === "totalHours") {
      if (!r.hasTotal) return false;
      if (r.totalError == null) evaluateTotal(r);
      return !!(r.totalError || r.totalSuspect);
    }
    if (r.errors && r.errors[field]) return true;
    return fieldSuspect(r, field);
  }
  // Поля строки, из-за которых она сохраняется с пометкой ⚠.
  function recordWarningFields(r) {
    var out = [];
    if (!r) return out;
    if (!r.errors) validateRecord(r);
    ALL_REVIEW_FIELDS.forEach(function (f) {
      if (fieldNeedsAttention(r, f)) out.push(f);
    });
    if (!validDateKey(r.date) && out.indexOf("date") < 0) out.push("date");
    return out;
  }
  function recordNeedsReview(r) {
    return recordWarningFields(r).length > 0;
  }
  // Импорт в 1 клик: сохраняются ВСЕ строки месяца. Сомнительные строки
  // получают needsReview=true (⚠) и не участвуют в расчётах как достоверные.
  // splitGroupId импортом не назначается — связь разрывной смены подтверждает пользователь.
  function recordsToMonthsAll(records) {
    var months = {};
    (records || []).forEach(function (r) {
      if (!r) return;
      if (r.kind === "shift" && isOffLetter(r.route)) r.kind = "off";
      if (!validDateKey(r.date)) return;
      var warnFields = recordWarningFields(r);
      var needsReview = warnFields.length > 0;
      var m = r.date.slice(0, 7);
      if (!months[m]) months[m] = { month: m, days: {}, trash: [], normOverrideMin: null };
      var kind = r.kind || "shift";
      var route = "", rt = "", ht = "", rp = "", hp = "";
      if (kind === "shift") {
        route = String(r.route || "").trim();
        if (!looksLikeRoute(route)) route = "";
        rt = normTime(r.reportTime) || "";
        ht = normTime(r.handoverTime) || "";
        rp = PLACE_VALUES.indexOf(r.reportPlace || "") >= 0 ? r.reportPlace : "";
        hp = PLACE_VALUES.indexOf(r.handoverPlace || "") >= 0 ? r.handoverPlace : "";
      } else {
        route = "";
      }
      var rec = {
        id: r.id || uid("s"), date: r.date, kind: kind,
        route: route, reportTime: rt, handoverTime: ht,
        reportPlace: rp, handoverPlace: hp,
        confirmed: !needsReview, needsReview: needsReview,
        ocrRaw: r.raw || "",
        ocrCrop: needsReview ? { src: r._ocrCropSrc || "", fields: warnFields } : null,
        source: "import", imported: true, updatedAt: Date.now()
      };
      months[m].days[r.date] = rec;
    });
    return months;
  }
  // В график попадают только полностью корректные записи. Строки с ошибкой
  // распознавания не сохраняются, splitGroupId не назначается (без автослияния).
  function recordsToMonths(records) {
    var months = {};
    (records || []).forEach(function (r) {
      if (!r) return;
      var errs = r.errors ? r.errors : validateRecord(r);
      if (anyError(errs)) return;
      if (r.hasTotal) {
        if (r.totalError == null) evaluateTotal(r);
        if (r.totalError) return; // «Всего» не сходится/не заполнено — строку не сохраняем
      }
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
  /* ------------------------------------------- компенсация наклона листа */
  // Оценка небольшого наклона таблицы (до ±5°) по вертикальным линиям/краям
  // символов: ищем угол, при котором проекция тёмных точек на ось X даёт
  // самые острые пики столбцов. Возвращает угол в градусах (0 — ровно).
  function detectDeskewAngle(gray, w, h, opts) {
    if (!gray || w < 80 || h < 80) return 0;
    var thr = (opts && opts.darkThreshold) || 170;
    // Шаг выборки: на больших фото до ~700px по длинной стороне, чтобы
    // перебор углов был быстрым; на небольших — каждый пиксель.
    var step = Math.max(1, Math.ceil(Math.max(w, h) / 700));
    var pts = [];
    for (var y = 0; y < h; y += step) {
      var row = y * w, dy = y - h / 2;
      for (var x = 0; x < w; x += step) {
        var v = gray[row + x];
        if (v >= thr) continue;
        pts.push(x - w / 2, dy, (thr - v) / Math.max(1, thr - 20));
      }
    }
    if (pts.length < 300 * 3) return 0; // мало тёмных точек — не гадаем
    var span = Math.min(4096, Math.ceil(Math.sqrt(w * w + h * h)) + 6);
    var half = span / 2;
    var hist = new Float64Array(span);
    // Взвешенная (по темноте) билинейная проекция на ось X: сумма квадратов
    // корзин максимальна, когда столбцы/линии становятся строго вертикальны.
    function score(deg) {
      var rad = deg * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
      hist.fill(0);
      for (var i = 0; i < pts.length; i += 3) {
        var X = pts[i] * c - pts[i + 1] * s + half;
        var i0 = Math.floor(X), f = X - i0;
        if (i0 >= 0 && i0 + 1 < span) {
          hist[i0] += pts[i + 2] * (1 - f);
          hist[i0 + 1] += pts[i + 2] * f;
        }
      }
      var sc = 0;
      for (var j = 0; j < span; j++) sc += hist[j] * hist[j];
      return sc;
    }
    var base = score(0);
    if (!base) return 0;
    var bestA = 0, bestS = base;
    for (var a = -5; a <= 5.001; a += 0.5) {
      if (Math.abs(a) < 0.01) continue;
      var sc = score(a);
      if (sc > bestS) { bestS = sc; bestA = a; }
    }
    for (var d = -0.375; d <= 0.376; d += 0.125) {
      var a2 = Math.round((bestA + d) * 1000) / 1000;
      if (Math.abs(a2) < 0.01) continue;
      var s2 = score(a2);
      if (s2 > bestS) { bestS = s2; bestA = a2; }
    }
    // Небольшой выигрыш от наклона — считаем лист ровным, чтобы не портить
    // координаты ячеек лишним поворотом.
    if (bestS < base * 1.04) return 0;
    if (Math.abs(bestA) < 0.3) return 0;
    return Math.round(bestA * 1000) / 1000;
  }
  // Поворот серого изображения на angleDeg вокруг центра (обратная выборка).
  // Координаты результата: dest = R(angle) * (src - C) + C.
  function rotateGray(gray, w, h, angleDeg) {
    if (!gray || !w || !h || !angleDeg) return gray;
    var rad = angleDeg * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
    var cx = w / 2, cy = h / 2;
    var out = new Uint8Array(w * h);
    out.fill(255);
    for (var y = 0; y < h; y++) {
      var dy = y - cy, row = y * w;
      for (var x = 0; x < w; x++) {
        var dx = x - cx;
        var sx = Math.round(cx + dx * c + dy * s);
        var sy = Math.round(cy - dx * s + dy * c);
        if (sx >= 0 && sx < w && sy >= 0 && sy < h) out[row + x] = gray[sy * w + sx];
      }
    }
    return out;
  }
  function rotatePoint(x, y, w, h, angleDeg) {
    if (!angleDeg) return { x: x, y: y };
    var rad = angleDeg * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
    var dx = x - w / 2, dy = y - h / 2;
    return { x: w / 2 + dx * c - dy * s, y: h / 2 + dx * s + dy * c };
  }
  // Прямоугольник ячейки из выпрямленных координат обратно в координаты
  // исходного (обработанного) изображения — для кропа и привязки слов ML Kit.
  function unskewRect(rect, w, h, angleDeg) {
    if (!rect || !angleDeg) return rect;
    var rad = angleDeg * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
    var cx = w / 2, cy = h / 2;
    var xs = [rect.x0, rect.x1, rect.x0, rect.x1], ys = [rect.y0, rect.y0, rect.y1, rect.y1];
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < 4; i++) {
      var dx = xs[i] - cx, dy = ys[i] - cy;
      var px = cx + dx * c + dy * s;
      var py = cy - dx * s + dy * c;
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
    }
    return {
      x0: Math.max(0, Math.floor(minX)), y0: Math.max(0, Math.floor(minY)),
      x1: Math.min(w - 1, Math.ceil(maxX)), y1: Math.min(h - 1, Math.ceil(maxY))
    };
  }
  // Вертикальные линии-разделители столбцов по всей высоте таблицы.
  // Возвращает [{x0, x1, center}] слева направо; при ненадёжном результате — [].
  function findVerticalSeparators(gray, w, h, opts) {
    if (!gray || !w || !h) return [];
    var thr = (opts && opts.threshold) || 150;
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
    var res = { ok: false, rows: [], separators: [], columns: [], reason: "", deskewAngle: 0 };
    if (!gray || !w || !h) { res.reason = "bad-input"; return res; }
    var thr = (opts && opts.threshold) || 150;
    // Перед поиском вертикальных разделителей компенсируем небольшой наклон
    // листа: анализ идёт по выпрямленной копии, координаты ячеек возвращаются
    // в систему исходного изображения (для кропа и привязки слов ML Kit).
    var angle = 0;
    if (!(opts && opts.deskew === false)) {
      angle = (opts && typeof opts.deskewAngle === "number") ? opts.deskewAngle : detectDeskewAngle(gray, w, h, opts);
    }
    var work = angle ? rotateGray(gray, w, h, angle) : gray;
    res.deskewAngle = angle;
    var seps = findVerticalSeparators(work, w, h, opts);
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
      for (var x = xL; x <= xR; x++) if (work[y * w + x] < thr) dark++;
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
      splitCellBands(work, w, h, xL, xR, 0, tableTop, { darkThreshold: thr, seps: seps }).forEach(function (b) {
        bands.push({ y0: b.y0, y1: b.y1, top: true });
      });
    }
    if (hg.length >= 2) {
      for (var g = 0; g < hg.length - 1; g++) {
        var by0 = hg[g].y1 + 1, by1 = hg[g + 1].y0;
        if (by1 - by0 >= 6) bands.push({ y0: by0, y1: by1 });
      }
      // Строки ниже последней горизонтальной линии (итог «ВСЕГО» и подпись)
      var afterY = hg[hg.length - 1].y1 + 1;
      if (afterY < h - 6) {
        splitCellBands(work, w, h, xL, xR, afterY, h, { darkThreshold: thr, seps: seps }).forEach(function (b) {
          bands.push({ y0: b.y0, y1: b.y1, bottom: true });
        });
      }
    } else {
      // Горизонтальных линий почти нет — ищем строки по тексту, не теряя
      // верхнюю часть листа (сканируем ниже верхней линии до конца).
      var fromY = hg.length ? hg[0].y1 + 1 : 0;
      splitCellBands(work, w, h, xL, xR, fromY, h, { darkThreshold: thr, seps: seps }).forEach(function (b) {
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
          for (var xx = rx0; xx < rx1; xx++) if (work[yy * w + xx] < 150) dark++;
        }
        var area = (ry1 - ry0) * (rx1 - rx0);
        var skewRect = { x0: rx0, y0: ry0, x1: rx1, y1: ry1 };
        var origRect = angle ? unskewRect(skewRect, w, h, angle) : skewRect;
        cells.push({
          x0: origRect.x0, y0: origRect.y0, x1: origRect.x1, y1: origRect.y1,
          skewRect: angle ? skewRect : null,
          empty: dark < Math.max(3, Math.round(area * 0.0015))
        });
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
    return { width: sw, height: sh, scale: scale, gray: (!(opts && opts.enhance === false)) ? enhanceGrayBuffer(buf, sw, sh) : buf };
  }
  // Локальный контраст (выравнивание фона + мягкая растяжка) для маленького
  // серого массива — применяется ТОЛЬКО внутри вырезанной ячейки перед OCR.
  function enhanceGrayBuffer(srcGray, w, h) {
    if (!srcGray || !w || !h) return srcGray;
    var iw = w + 1, integral = new Float64Array(iw * (h + 1));
    for (var y = 0; y < h; y++) {
      var rowSum = 0, base = (y + 1) * iw, prev = y * iw;
      for (var x = 0; x < w; x++) {
        rowSum += srcGray[y * w + x];
        integral[base + x + 1] = integral[prev + x + 1] + rowSum;
      }
    }
    var r = Math.max(8, Math.round(Math.min(w, h) / 12));
    var vals = new Uint8Array(w * h);
    var hist = new Uint32Array(256);
    for (var yy = 0; yy < h; yy++) {
      var y0 = Math.max(0, yy - r), y1 = Math.min(h - 1, yy + r);
      var rowOff = yy * w;
      for (var xx = 0; xx < w; xx++) {
        var x0 = Math.max(0, xx - r), x1 = Math.min(w - 1, xx + r);
        var sum = integral[(y1 + 1) * iw + (x1 + 1)] - integral[y0 * iw + (x1 + 1)] - integral[(y1 + 1) * iw + x0] + integral[y0 * iw + x0];
        var area = (y1 - y0 + 1) * (x1 - x0 + 1);
        var diff = srcGray[rowOff + xx] - sum / area;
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
    var out = new Uint8Array(w * h);
    for (var k = 0; k < vals.length; k++) {
      var t = (vals[k] - lo) / range;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      var smooth = t * t * (3 - 2 * t);
      out[k] = Math.round(18 + 232 * (smooth * 0.55 + t * 0.45));
    }
    return out;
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
  // Исходное фото (контрастный канал) для поиска сетки и кропов: мелкое
  // увеличиваем так же, как makeProcessedBlob, чтобы размеры совпадали.
  function loadGrayFromPreview(previewData, opts) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var w0 = img.naturalWidth || 1, h0 = img.naturalHeight || 1;
          var scale = 1;
          if (opts && opts.scaleSmall && w0 < 1600 && w0 > 0) scale = Math.min(2, 1800 / w0);
          var w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
          var c = document.createElement("canvas");
          c.width = w; c.height = h;
          var ctx = c.getContext("2d");
          ctx.imageSmoothingEnabled = true;
          if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, 0, 0, w, h);
          var d = ctx.getImageData(0, 0, w, h).data;
          var dataUrl = "";
          try { dataUrl = c.toDataURL("image/jpeg", 0.9); } catch (e1) { dataUrl = previewData; }
          c.width = 0; c.height = 0;
          var gray = new Uint8Array(w * h);
          for (var i = 0, p = 0; i < d.length; i += 4, p++) {
            gray[p] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
          }
          resolve({ gray: gray, w: w, h: h, dataUrl: dataUrl });
        } catch (e) { reject(e); }
      };
      img.onerror = function () { reject(new Error("Не удалось обработать фото")); };
      img.src = previewData;
    });
  }
  function loadOriginalSource(previewData) {
    return loadGrayFromPreview(previewData, { scaleSmall: true });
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
  function buildTableJobFromSource(src, opts) {
    var grid = buildTableCells(src.gray, src.w, src.h);
    if (grid.ok) return { mode: "cells", grid: grid, gray: src.gray, w: src.w, h: src.h };
    if (opts && opts.canvas === false) return { mode: "strips", strips: [] };
    var strips = buildRowStrips(src.gray, src.w, src.h);
    var out = [];
    strips.forEach(function (st) {
      var enh = enhanceGrayBuffer(st.gray, st.width, st.height);
      out.push({ canvas: stripToCanvas({ width: st.width, height: st.height, gray: enh }), y0: st.y0, y1: st.y1, scale: st.scale, width: st.width, height: st.height });
    });
    return { mode: "strips", strips: out };
  }
  function buildTableJobFromData(previewData, opts) {
    return loadGrayFromPreview(previewData).then(function (src) { return buildTableJobFromSource(src, opts); });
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
  // Tesseract: распознаём каждую непустую ячейку отдельно, но храним всю
  // матрицу строки, включая пустые ячейки, чтобы «Оконч.» не переезжало
  // в «Явку». Возвращаем и текст, и structured-записи с rect/confidence.
  function recognizeCellGrid(w, job, runId) {
    var grid = job.grid, gray = job.gray, gw = job.w, gh = job.h;
    var rows = grid.rows || [];
    var totalRows = rows.length;
    var rowResults = [];
    var rIdx = 0;
    function finishGrid() {
      var lastCol = -1;
      rowResults.forEach(function (rr) {
        for (var i = 0; i < rr.texts.length; i++) if (rr.texts[i]) lastCol = Math.max(lastCol, i);
      });
      if (lastCol < 0) lastCol = 0;
      var nCols = grid.columns ? grid.columns.length : (rowResults[0] ? rowResults[0].cells.length : 0);
      nCols = Math.min(Math.max(1, lastCol + 1), Math.max(1, nCols));
          var lines = [], structured = [], words = [];
      rowResults.forEach(function (rr) {
        var cellsTxt = [], metas = [], hasText = false;
        for (var i = 0; i < nCols; i++) {
          var t = rr.texts[i] || "";
          var c = rr.cells[i] || null;
          var wl = rr.wordLists[i] || [];
          cellsTxt.push(t);
          if (t) hasText = true;
          metas.push({
            text: t, confidence: rr.confs[i] == null ? null : rr.confs[i],
            rect: c ? { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 } : null, empty: !t
          });
          if (t) {
            if (wl.length) {
              wl.forEach(function (wd) { words.push({ text: wd.text, confidence: wd.confidence }); });
            } else if (rr.confs[i] != null) {
              t.split(/\s+/).forEach(function (tok) {
                if (tok) words.push({ text: tok, confidence: rr.confs[i] });
              });
            }
          }
        }
        if (!hasText) return;
        var line = cellsTxt.join(" | ");
        lines.push(line);
        structured.push({ raw: line, cells: cellsTxt, meta: { cells: metas, frame: { w: gw, h: gh }, colsTotal: grid.columns ? grid.columns.length : nCols } });
      });
      return { engine: "tesseract", res: { text: lines.join("\n"), words: words }, structured: structured };
    }
    function nextRow() {
      if (rIdx >= totalRows) return Promise.resolve(finishGrid());
      if (runId !== state.runId) return Promise.resolve(null);
      var row = rows[rIdx];
      var cells = row.cells || [];
      var cIdx = 0, texts = [], confs = [], wordLists = [], rowNo = rIdx + 1;
      function nextCell() {
        if (runId !== state.runId) return Promise.resolve(null);
        if (cIdx >= cells.length) {
          rowResults.push({ texts: texts, confs: confs, wordLists: wordLists, cells: cells });
          rIdx++;
          bumpWatchdog();
          return nextRow();
        }
        var cell = cells[cIdx];
        var ci = cIdx;
        cIdx++;
        texts[ci] = ""; confs[ci] = null; wordLists[ci] = [];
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
          var data = (res && res.data) || {};
          var t = data.text ? String(data.text).replace(/\s+/g, " ").trim() : "";
          texts[ci] = t;
          var minConf = null;
          (data.words || []).forEach(function (wd) {
            if (!wd || !wd.text) return;
            var c = Number(wd.confidence);
            if (!isFinite(c)) return;
            minConf = minConf == null ? c : Math.min(minConf, c);
            wordLists[ci].push({ text: String(wd.text), confidence: c });
          });
          confs[ci] = minConf;
          bumpWatchdog();
          return nextCell();
        });
      }
      return nextCell();
    }
    return nextRow();
  }
  // Приводит box из ML Kit ({left, top, right, bottom}) или другой формы
  // ({x0,y0,x1,y1} / {x,y,width,height}) к единому виду.
  function normalizeBox(b) {
    if (!b || typeof b !== "object") return null;
    var l, t, r, bot;
    if (b.left != null && b.top != null && b.right != null && b.bottom != null) {
      l = Number(b.left); t = Number(b.top); r = Number(b.right); bot = Number(b.bottom);
    } else if (b.x0 != null && b.y0 != null && b.x1 != null && b.y1 != null) {
      l = Number(b.x0); t = Number(b.y0); r = Number(b.x1); bot = Number(b.y1);
    } else if (b.x != null && b.y != null && b.width != null && b.height != null) {
      l = Number(b.x); t = Number(b.y); r = l + Number(b.width); bot = t + Number(b.height);
    } else return null;
    if (![l, t, r, bot].every(isFinite)) return null;
    if (r < l) { var tmp = l; l = r; r = tmp; }
    if (bot < t) { var tmp2 = t; t = bot; bot = tmp2; }
    return { left: l, top: t, right: r, bottom: bot };
  }
  // ML Kit: слова с координатами box раскладываются по той же сетке ячеек,
  // что и у Tesseract (та же нарезка обработанного изображения). Пустые
  // ячейки сохраняются; хвостовые пустые колонки отбрасываются по всем строкам.
  function buildMlKitEntries(res, job) {
    if (!job || job.mode !== "cells" || !job.grid || !Array.isArray(job.grid.rows) || !job.grid.rows.length) return null;
    var grid = job.grid, rows = grid.rows, jw = Number(job.w) || 0, jh = Number(job.h) || 0;
    if (!jw || !jh) return null;
    var allWords = nativeWordsFromResult(res);
    if (!allWords.length) return null;
    var hasBox = allWords.some(function (w) { return !!normalizeBox(w && w.box); });
    if (!hasBox) return null;
    var rw = Number(res && res.width) || jw, rh = Number(res && res.height) || jh;
    if (!rw || !rh) return null;
    var kx = jw / rw, ky = jh / rh;
    var angle = Number(grid.deskewAngle) || 0;
    var rowMaps = rows.map(function (row) {
      var cells = row.cells || [];
      var rects = cells.map(function (c) {
        if (!c) return null;
        return c.skewRect || { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 };
      });
      var valid = rects.filter(Boolean);
      var bounds = valid.length ? {
        x0: Math.min.apply(null, valid.map(function (r) { return r.x0; })),
        x1: Math.max.apply(null, valid.map(function (r) { return r.x1; })),
        y0: Math.min.apply(null, valid.map(function (r) { return r.y0; })),
        y1: Math.max.apply(null, valid.map(function (r) { return r.y1; }))
      } : null;
      return {
        cells: cells, rects: rects, bounds: bounds,
        texts: cells.map(function () { return []; }), confs: cells.map(function () { return []; })
      };
    });
    var wordsOut = [];
    allWords.forEach(function (w) {
      var text = w && w.text != null ? String(w.text).trim() : "";
      if (!text) return;
      var box = normalizeBox(w.box);
      var conf = (typeof w.confidence === "number" && isFinite(w.confidence)) ? w.confidence : null;
      if (conf != null) wordsOut.push({ text: text, confidence: conf, box: box });
      else wordsOut.push({ text: text, box: box });
      if (!box) return;
      var px = ((box.left + box.right) / 2) * kx, py = ((box.top + box.bottom) / 2) * ky;
      if (angle) { var p = rotatePoint(px, py, jw, jh, angle); px = p.x; py = p.y; }
      var best = null, bestDy = Infinity;
      for (var ri = 0; ri < rowMaps.length; ri++) {
        var rm = rowMaps[ri];
        if (!rm.bounds) continue;
        var bh = rm.bounds.y1 - rm.bounds.y0;
        var tolY = Math.max(4, bh * 0.35);
        if (py < rm.bounds.y0 - tolY || py > rm.bounds.y1 + tolY) continue;
        var dy = Math.abs(py - (rm.bounds.y0 + rm.bounds.y1) / 2);
        if (dy < bestDy) { bestDy = dy; best = rm; }
      }
      if (!best) return;
      var ci = -1, bestDx = Infinity;
      for (var c2 = 0; c2 < best.rects.length; c2++) {
        var rr = best.rects[c2];
        if (!rr) continue;
        if (px >= rr.x0 - 6 && px <= rr.x1 + 6) { ci = c2; break; }
        var dx = px < rr.x0 ? rr.x0 - px : (px > rr.x1 ? px - rr.x1 : 0);
        if (dx < bestDx) { bestDx = dx; ci = c2; }
      }
      if (ci < 0) return;
      best.texts[ci].push(text);
      if (conf != null) best.confs[ci].push(conf);
    });
    var assigned = 0;
    rowMaps.forEach(function (rm) { rm.texts.forEach(function (arr) { if (arr.length) assigned++; }); });
    if (!assigned) return null;
    var lastCol = -1;
    rowMaps.forEach(function (rm) {
      for (var i = 0; i < rm.texts.length; i++) if (rm.texts[i].length) lastCol = Math.max(lastCol, i);
    });
    if (lastCol < 0) return null;
    var nCols = grid.columns ? Math.min(lastCol + 1, grid.columns.length) : lastCol + 1;
    if (!nCols) nCols = lastCol + 1;
    var lines = [], structured = [];
    rowMaps.forEach(function (rm) {
      var cellsTxt = [], metas = [], hasText = false;
      for (var i = 0; i < nCols; i++) {
        var arr = rm.texts[i] || [];
        var t = arr.join(" ").replace(/\s+/g, " ").trim();
        cellsTxt.push(t);
        if (t) hasText = true;
        var conf = (rm.confs[i] && rm.confs[i].length) ? Math.min.apply(null, rm.confs[i]) : null;
        var c = rm.cells[i] || null;
        metas.push({
          text: t, confidence: conf,
          rect: c ? { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 } : null, empty: !t
        });
      }
      if (!hasText) return;
      var line = cellsTxt.join(" | ");
      lines.push(line);
      structured.push({ raw: line, cells: cellsTxt, meta: { cells: metas, frame: { w: jw, h: jh }, colsTotal: grid.columns ? grid.columns.length : nCols } });
    });
    if (!structured.length) return null;
    return { text: lines.join("\n"), structured: structured, words: wordsOut };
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
      state.error = "Распознавание не отвечает уже 25 секунд. Выберите фото заново или сделайте снимок поменьше.";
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
    state.cropSourceData = ""; state.cropCanvas = null;
    state.monthInfo = null; state.statementTotal = null; state.totalCheck = null;
    state.deskewAngle = 0;
    var runId = ++state.runId;
    var native = (forceEngine === "tesseract") ? null : getNativeOcr();
    state.engine = native ? "mlkit" : "tesseract";
    releaseOcrTemp();
    terminateWorker(); // ML Kit и Tesseract никогда не запускаются одновременно
    render();
    bumpWatchdog();
    // Сетка строк/столбцов и кропы — по ИСХОДНОМУ фото (контрастный канал
    // previewData): выравнивание фона съедает тонкие серые линии сетки.
    // Локальный контраст применяется только внутри вырезанной ячейки перед OCR.
    loadOriginalSource(state.previewData).then(function (src) {
      if (runId !== state.runId) return null;
      bumpWatchdog();
      state.cropSourceData = src.dataUrl || "";
      var job = buildTableJobFromSource(src, { canvas: !native });
      if (native) {
        state.progress = "Распознавание текста (ML Kit, офлайн)…"; state.progressPct = 35; updateProgressDom();
        return makeProcessedBlob(state.previewData).then(blobToDataURL).then(function (dataUrl) {
          if (runId !== state.runId) return null;
          return native.recognize({ image: dataUrl }).then(function (res) {
            return { engine: "mlkit", res: res || {}, job: job };
          });
        });
      }
      state.progress = "Распознавание таблицы по ячейкам (локальный Tesseract)…"; state.progressPct = 18; updateProgressDom();
      return getWorker().then(function (w) {
        if (runId !== state.runId) { if (job.mode === "strips") releaseStrips(job.strips); return null; }
        bumpWatchdog();
        var hasStrips = job && job.mode === "strips" && job.strips.length > 0;
        if (!job || (job.mode === "strips" && !hasStrips)) {
          // Таблица не найдена — читаем лист целиком через мягкую подготовку
          releaseStrips(job && job.strips);
          return makeProcessedBlob(state.previewData).then(function (blob) {
            if (runId !== state.runId) return null;
            state.ocrUrl = URL.createObjectURL(blob);
            bumpWatchdog();
            var setPage = w.setParameters ? w.setParameters({ tessedit_pageseg_mode: "6" }) : null;
            return Promise.resolve(setPage).then(function () {
              return w.recognize(state.ocrUrl, {}, { text: true, blocks: false, hocr: false, tsv: false });
            }).then(function (res) {
              return { engine: "tesseract", res: (res && res.data) || {} };
            });
          });
        }
        // PSM 7: одиночная строка/ячейка текста; читаем строго по одной
        var setP = w.setParameters ? w.setParameters({ tessedit_pageseg_mode: "7", preserve_interword_spaces: "1" }) : null;
        return Promise.resolve(setP).then(function () {
          if (job.mode === "cells") {
            state.deskewAngle = Number(job.grid && job.grid.deskewAngle) || 0;
            return recognizeCellGrid(w, job, runId);
          }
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
    }).then(function (out) {
      if (runId !== state.runId || !out) return;
      clearWatchdog();
      releaseOcrTemp();
      state.busy = false;
      var res = out.res || {};
      var text = out.engine === "mlkit" ? nativeTextFromResult(res) : (res.text || "");
      var words = out.engine === "mlkit" ? nativeWordsFromResult(res) : (res.words || []);
      var structured = (out.engine === "tesseract" && out.structured && out.structured.length) ? out.structured : null;
      if (out.engine === "mlkit") {
        // Единая сетка ячеек + координаты box слов ML Kit: слова
        // раскладываются по ячейкам, пустые ячейки не удаляются.
        var gridJob = out.job && out.job.mode === "cells" ? out.job : null;
        var built = buildMlKitEntries(res, gridJob);
        if (built && built.structured && built.structured.length) {
          structured = built.structured;
          text = built.text;
          words = built.words;
        }
      }
      state.engine = out.engine;
      state.text = String(text || "");
      state.rawEngineText = state.text;
      var fallback = state.fallbackMonth || currentMonth();
      state.records = parseOcrText(state.text, words, fallback, structured);
      var meta = lastParseMeta || {};
      state.monthInfo = meta.monthInfo || null;
      state.statementTotal = meta.statementTotal || null;
      state.totalCheck = meta.totalCheck || null;
      state.stage = "summary";
      if (!state.text.trim()) state.error = "Текст не распознан. Попробуйте другое фото или более чёткий снимок.";
      else if (!state.records.length) state.error = "Текст распознан, но строк выписки не найдено. Проверьте качество фото.";
      render();
    }).catch(function (err) {
      if (runId !== state.runId) return;
      clearWatchdog();
      terminateWorker();
      releaseOcrTemp();
      state.busy = false;
      state.stage = "summary";
      state.records = [];
      state.monthInfo = null; state.statementTotal = null; state.totalCheck = null;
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
    state.cropSourceData = ""; state.cropCanvas = null; state.deskewAngle = 0;
    state.records = parseStatementText(raw, [], state.fallbackMonth || currentMonth());
    var meta = lastParseMeta || {};
    state.monthInfo = meta.monthInfo || null;
    state.statementTotal = meta.statementTotal || null;
    state.totalCheck = meta.totalCheck || null;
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
      // 1 клик: после выбора фото распознавание запускается сразу, без промежуточных экранов.
      state.stage = "ocr";
      render();
      runOcr();
    }).catch(function (err) {
      if (runId !== state.runId) return;
      state.busy = false;
      state.stage = "summary";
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
    state.cropSourceData = "";
    state.cropCanvas = null;
    state.monthInfo = null;
    state.statementTotal = null;
    state.totalCheck = null;
    state.deskewAngle = 0;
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
    // Одно изображение-источник для кропов: то же обработанное фото, что ушло
    // в OCR (координаты ячеек и кропов совпадают). CSS-переменная на оверлее,
    // чтобы не дублировать dataURL в каждой карточке.
    try {
      if (el && el.style && el.style.setProperty) {
        if (state.cropSourceData) el.style.setProperty("--ocr-crop-src", 'url("' + state.cropSourceData + '")');
        else if (el.style.removeProperty) el.style.removeProperty("--ocr-crop-src");
      }
    } catch (e) { }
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
    if (state.stage === "summary") body = renderSummaryStage();
    else if (state.stage === "diff") body = renderDiffStage();
    else if (state.stage === "preview") body = renderPreviewStage();
    else if (state.stage === "paste") body = renderPasteStage();
    else if (state.stage === "ocr" || state.stage === "prepare") body = renderOcrStage();
    else body = renderReviewStage();
    var legacyReview = state.stage === "review";
    var title = legacyReview ? (state.mode === "paste" ? "Импорт текста выписки · двойная сверка" : "Импорт фото выписки · двойная сверка OCR") : "Добавить выписку";
    var sub = legacyReview && state.mode === "paste"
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
  // Короткая сводка перед вставкой всего месяца в 1 клик + две кнопки.
  function summaryCounts() {
    var recs = state.records || [];
    var shifts = 0, off = 0, clean = 0, warn = 0;
    recs.forEach(function (r) {
      if (!r) return;
      var kind = recordKind(r);
      if (kind === "shift") shifts++; else if (kind === "off") off++;
      if (recordNeedsReview(r)) warn++; else clean++;
    });
    return { total: recs.length, shifts: shifts, off: off, clean: clean, warn: warn };
  }
  function summaryMonthLabel() {
    if (state.monthInfo && state.monthInfo.month) return monthLabelRu(state.monthInfo.month);
    for (var i = 0; i < (state.records || []).length; i++) {
      if (state.records[i] && validDateKey(state.records[i].date)) return monthLabelRu(state.records[i].date.slice(0, 7));
    }
    return "—";
  }
  function renderSummaryStage() {
    var c = summaryCounts();
    var recs = state.records || [];
    var mi = state.monthInfo;
    var warnList = [];
    recs.forEach(function (r) {
      if (!recordNeedsReview(r)) return;
      var fields = recordWarningFields(r).map(function (f) {
        return FIELD_LABELS[f] || (f === "totalHours" ? "Всего" : f);
      });
      warnList.push('<li>' + esc(fmtDateFull(r.date)) + ' — ' + esc(fields.join(", ")) + '</li>');
    });
    if (state.statementTotal) state.totalCheck = computeStatementTotalCheck(recs, state.statementTotal);
    else state.totalCheck = null;
    var tc = state.totalCheck;
    var totalNote = '';
    if (tc && tc.status !== "ok") {
      totalNote = '<div class="ocr-summary-total-warn">⚠ Сумма строк не сходится с «ВСЕГО» (' + esc(tc.status === "incomplete" ? "не заполнено «Всего»: " + tc.missing : "расхождение " + fmtHundredths(Math.abs(tc.delta || 0)) + " ч") + '). Строки будут сохранены как сомнительные.</div>';
    }
    var headerWarn = (mi && mi.source === "fallback")
      ? '<div class="ocr-summary-warnline">Месяц и год не найдены в шапке — использован текущий месяц. Проверьте даты после вставки.</div>'
      : '';
    return '<div class="ocr-summary" data-ocr-summary="1">' +
      '<div class="ocr-summary-head"><span class="sch-k">Месяц и год</span><b data-ocr-sum-month="' + esc(mi && mi.month ? mi.month : "") + '">' + esc(summaryMonthLabel()) + '</b></div>' +
      headerWarn +
      '<div class="ocr-summary-grid">' +
        '<div class="ocr-sum-item"><b data-ocr-sum-shifts="1">' + c.shifts + '</b><span>смен</span></div>' +
        '<div class="ocr-sum-item"><b data-ocr-sum-off="1">' + c.off + '</b><span>выходных</span></div>' +
        '<div class="ocr-sum-item ok"><b data-ocr-sum-clean="1">' + c.clean + '</b><span>строк без замечаний</span></div>' +
        '<div class="ocr-sum-item' + (c.warn ? ' warn' : '') + '"><b data-ocr-sum-warn="1">' + c.warn + '</b><span>строк со знаком ⚠</span></div>' +
      '</div>' +
      (warnList.length ? '<div class="ocr-summary-warnlist"><div class="ocr-summary-subtitle">Строки с ⚠ (сохранятся в календаре, время не участвует в расчётах до проверки):</div><ul>' + warnList.join("") + '</ul></div>' : '') +
      totalNote +
      '<p class="sch-hint">Кнопка «✓ Вставить в календарь» добавит весь месяц сразу и создаст автоматическую резервную копию. Повторный импорт того же месяца не создаст дублей. Строки с ⚠ можно будет проверить по кропу фото в календаре.</p>' +
      '<div class="ocr-summary-actions">' +
        '<button type="button" class="btn ghost small" data-ocr-close="1"' + (state.applying ? ' disabled' : '') + '>Отмена</button>' +
        '<button type="button" class="btn primary small" data-ocr-insert="1"' + ((!c.total || state.applying) ? ' disabled' : '') + '>' + (state.applying ? 'Вставка…' : '✓ Вставить в календарь') + '</button>' +
      '</div>' +
      '</div>';
  }
  function rowUnionRect(r) {
    if (!r || !r.cropRects || !r.cropFrame) return null;
    var fw = Number(r.cropFrame.w) || 0, fh = Number(r.cropFrame.h) || 0;
    if (!(fw > 0) || !(fh > 0)) return null;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, any = false;
    Object.keys(r.cropRects).forEach(function (k) {
      var rc = r.cropRects[k];
      if (!rc) return;
      any = true;
      x0 = Math.min(x0, Number(rc.x0) || 0); y0 = Math.min(y0, Number(rc.y0) || 0);
      x1 = Math.max(x1, Number(rc.x1) || 0); y1 = Math.max(y1, Number(rc.y1) || 0);
    });
    if (!any) return null;
    x0 = Math.max(0, Math.min(fw, x0 - 4)); y0 = Math.max(0, Math.min(fh, y0 - 4));
    x1 = Math.max(x0 + 1, Math.min(fw, x1 + 4)); y1 = Math.max(y0 + 1, Math.min(fh, y1 + 4));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, frameW: fw, frameH: fh };
  }
  // Вырезает из исходного фото строку с ⚠ для показа в календаре.
  function ensureRecordCrops() {
    var src = state.cropSourceData;
    if (!src || typeof Image === "undefined" || typeof document === "undefined") return Promise.resolve();
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try {
          (state.records || []).forEach(function (r) {
            if (!recordNeedsReview(r)) return;
            var box = rowUnionRect(r);
            if (!box) return;
            var scaleX = img.naturalWidth / box.frameW, scaleY = img.naturalHeight / box.frameH;
            var sw = Math.max(1, Math.round(box.w * scaleX)), sh = Math.max(1, Math.round(box.h * scaleY));
            var canvas = document.createElement("canvas");
            canvas.width = sw; canvas.height = sh;
            var ctx = canvas.getContext && canvas.getContext("2d");
            if (!ctx) return;
            ctx.drawImage(img, Math.round(box.x * scaleX), Math.round(box.y * scaleY), sw, sh, 0, 0, sw, sh);
            r._ocrCropSrc = canvas.toDataURL("image/jpeg", 0.82);
          });
        } catch (e) { }
        resolve();
      };
      img.onerror = function () { resolve(); };
      img.src = src;
    });
  }
  function quickInsert() {
    if (state.applying || !state.api || !(state.records || []).length) return;
    state.applying = true; state.error = ""; render();
    ensureRecordCrops().then(function () {
      var months = recordsToMonthsAll(state.records);
      var keys = Object.keys(months);
      if (!keys.length) {
        state.applying = false;
        state.error = "Нет строк с корректной датой для добавления.";
        render();
        return;
      }
      var c = summaryCounts();
      var comment = "Импорт выписки (OCR): строк " + c.total + ", смен " + c.shifts + ", выходных " + c.off +
        (c.warn ? ", с ⚠: " + c.warn : "");
      return Promise.resolve(state.api.applyImportedMonths(months, comment)).then(function (ok) {
        if (ok) {
          var api = state.api;
          var target = keys[0];
          state.applying = false;
          close();
          if (api.showMonth) api.showMonth(target);
          else if (api.refresh) api.refresh();
          if (api.notify) api.notify("Выписка добавлена в календарь", false);
        } else {
          state.applying = false;
          state.error = "Не удалось добавить выписку. Проверьте место в хранилище.";
          render();
        }
      });
    }).catch(function (err) {
      state.applying = false;
      state.error = "Ошибка добавления: " + (err && err.message ? err.message : err);
      render();
    });
  }
  function fieldClass(r, field) {
    if (!r) return "";
    if (field === "totalHours") {
      if (!r.hasTotal) return "";
      if (r.totalError == null) evaluateTotal(r);
      if (r.totalError) return " ocr-invalid";
      if (r.totalSuspect) return " ocr-suspect";
      return "";
    }
    if ((r.kind || "shift") !== "shift" && field !== "date") return "";
    if (r.errors && r.errors[field]) return " ocr-invalid";
    if (r.suspect && r.suspect[field]) return " ocr-suspect";
    return "";
  }
  function fieldLabelClass(r, field) {
    var base = "";
    if (field === "route") base = "ocr-shift-field";
    else if (field === "reportTime" || field === "handoverTime" || field === "reportPlace" || field === "handoverPlace") base = "ocr-shift-field ocr-clear";
    return (base + fieldClass(r, field)).trim();
  }
  // Кроп обработанного фото рядом с проблемным полем: координаты ячейки —
  // из сетки OCR, изображение — то же, что ушло в движок (без второго фото).
  function cropBoxFor(r, field) {
    if (!r || !r.cropRects || !state.cropSourceData) return null;
    var rc = r.cropRects[field];
    if (!rc) return null;
    var fw = Number(r.cropFrame && r.cropFrame.w) || 0, fh = Number(r.cropFrame && r.cropFrame.h) || 0;
    if (!(fw > 0) || !(fh > 0)) return null;
    var x0 = Math.max(0, Math.min(fw, Number(rc.x0) || 0));
    var y0 = Math.max(0, Math.min(fh, Number(rc.y0) || 0));
    var x1 = Math.max(x0, Math.min(fw, Number(rc.x1) || 0));
    var y1 = Math.max(y0, Math.min(fh, Number(rc.y1) || 0));
    var w = x1 - x0, h = y1 - y0;
    if (!(w > 0) || !(h > 0)) return null;
    var bgW = fw / w * 100, bgH = fh / h * 100;
    var posX = fw > w ? (x0 / (fw - w) * 100) : 0;
    var posY = fh > h ? (y0 / (fh - h) * 100) : 0;
    return {
      aspect: Math.round(w * 100) / 100 + " / " + Math.round(h * 100) / 100,
      size: (Math.round(bgW * 100) / 100) + "% " + (Math.round(bgH * 100) / 100) + "%",
      pos: (Math.round(posX * 100) / 100) + "% " + (Math.round(posY * 100) / 100) + "%"
    };
  }
  function applyCropBox(node, r, field) {
    var box = cropBoxFor(r, field);
    if (!node || !node.style || !box) return null;
    node.style.aspectRatio = box.aspect;
    node.style.backgroundSize = box.size;
    node.style.backgroundPosition = box.pos;
    return box;
  }
  function fieldCropHtml(r, field) {
    if (!fieldBlocked(r, field)) return "";
    var box = cropBoxFor(r, field);
    if (!box) return "";
    return '<div class="ocr-crop" data-ocr-crop="' + field + '" title="Фрагмент исходного фото: сверьте значение" style="aspect-ratio:' + box.aspect + ';background-size:' + box.size + ';background-position:' + box.pos + '"></div>';
  }
  function verifyButtonHtml(r, field) {
    if (!fieldNeedsVerify(r, field)) return "";
    var hard = field === "totalHours" ? (r.totalError === true) : !!(r.errors && isTrue(r.errors[field]));
    return '<button type="button" class="ocr-verify' + (hard ? " ocr-verify-red" : "") + '" data-ocr-verify="' + field + '" data-id="' + esc(r.id) + '" title="Отметить, что значение сверено с фото или выпиской">✓ Верно</button>';
  }
  function totalCheckClass(r) {
    if (!r || !r.hasTotal) return " is-empty";
    if (r.totalError == null || !r.totalCheck) evaluateTotal(r);
    var st = r.totalCheck ? r.totalCheck.status : "";
    if (st === "ok" || st === "verified" || st === "blank") return " ok";
    if (st === "mismatch" || st === "invalid") return " bad";
    return " warn";
  }
  // Пояснение матсверки строки: (Оконч. − Начало) vs «Всего». Ничего не
  // автоправляем — показываем расчёт, дельту и что проверить вручную.
  function totalCheckInner(r) {
    if (!r || !r.hasTotal) return "";
    if (!r.totalCheck && r.totalError == null) evaluateTotal(r);
    var ck = r.totalCheck || {};
    var kind = r.kind || "shift";
    var stated = r.totalHours == null ? "" : String(r.totalHours).trim();
    var html = "";
    if (ck.status === "verified" || ck.status === "blank") {
      if (ck.status === "blank") {
        html = '<span class="ocr-ok-mark">✓</span> «Всего» подтверждено вручную пустым (в выписке значение не указано).';
      } else {
        var compV = ck.computed != null ? fmtHundredths(ck.computed) : "";
        html = '<span class="ocr-ok-mark">✓</span> «Всего» = ' + esc(stated) + ' ч подтверждено вручную' +
          (compV ? ' (расчёт (Оконч. − Начало) = ' + compV + ' ч)' : '') + '.';
      }
    } else if (kind !== "shift") {
      if (ck.status === "ok") html = '<span class="ocr-ok-mark">✓</span> «' + esc(kindLabel(kind)) + '»: часы не начисляются, «Всего» ' + esc(stated || "0,00") + ' — верно.';
      else if (ck.status === "invalid") html = '<span class="ocr-bad-mark">≠</span> «Всего» заполнено не по формату часов (пример: 0,00 или «-»).';
      else html = '<span class="ocr-bad-mark">≠</span> «' + esc(kindLabel(kind)) + '»: указано «Всего» ' + esc(stated || "—") + ', а должно быть 0,00 или «-». Исправьте вручную.';
    } else {
      var comp = ck.computed != null ? fmtHundredths(ck.computed) : "";
      var formula = comp ? "(Оконч. − Начало) = " + comp + " ч" : "";
      if (ck.status === "ok") {
        html = '<span class="ocr-ok-mark">✓</span> ' + formula + ', «Всего» = ' + esc(stated) + ' ч — сходится.';
      } else if (ck.status === "mismatch") {
        html = '<span class="ocr-bad-mark">≠</span> ' + formula + ', «Всего» = ' + esc(stated) + ' ч · расхождение ' +
          fmtHundredths(Math.abs(ck.delta || 0)) + ' ч. Значение не исправляется автоматически — сверьте по фото и исправьте вручную.';
      } else if (ck.status === "invalid") {
        html = '<span class="ocr-bad-mark">≠</span> «Всего» заполнено не по формату часов (пример: 8,48)' + (formula ? ' · ' + formula : '') + '.';
      } else if (ck.status === "missing") {
        html = '«Всего» не заполнено' + (formula ? ' · ' + formula : '') + '. Впишите значение из выписки, если оно есть.';
      } else {
        html = 'Недостаточно данных для сверки: укажите «Явку» и «Сдачу» (расчёт (Оконч. − Начало) невозможен)' +
          (stated ? ', «Всего» = ' + esc(stated) + ' ч' : '') + '.';
      }
    }
    if (r.totalSuspect && !r.totalError) {
      html += (html ? " " : "") + '<span class="ocr-suspect-note">Низкая уверенность распознавания «Всего» — сверьте по фото и нажмите «Верно».</span>';
    }
    return html;
  }
  function monthInfoHtml() {
    var mi = state.monthInfo;
    if (!mi || !mi.month) return "";
    var label = monthLabelRu(mi.month);
    if (mi.source === "header") {
      return '<div class="ocr-month ocr-month-ok" data-ocr-month="' + esc(mi.month) + '" data-ocr-month-source="header">' +
        '<b>Месяц выписки: ' + esc(label) + '</b>' +
        (mi.raw ? ' · из шапки: «' + esc(mi.raw) + '»' : '') +
        (mi.mismatch ? ' · <span class="ocr-month-warn">не совпадает с текущим месяцем графика (' + esc(monthLabelRu(mi.fallback)) + ')</span>' : '') +
        '</div>';
    }
    return '<div class="ocr-month ocr-month-warn" data-ocr-month="' + esc(mi.month) + '" data-ocr-month-source="fallback">' +
      '<b>Месяц выписки: ' + esc(label) + '</b> · <span class="ocr-month-warn">в тексте не найдена шапка с месяцем и годом (например, «Октябрь 2026») — месяц подставлен по текущей дате. ' +
      'Проверьте даты: строки без полной даты могут попасть не в тот месяц.</span></div>';
  }
  function totalSummaryInner() {
    var recs = state.records || [];
    var st = state.statementTotal;
    var sumAll = 0, filled = 0, totalRows = 0;
    recs.forEach(function (r) {
      if (!r || !r.hasTotal) return;
      totalRows++;
      var h = parseHundredths(r.totalHours);
      if (h != null) { sumAll += h; filled++; }
    });
    var hint = '<div class="ocr-total-hint">Матсверка «Всего» и «ВСЕГО» — дополнительный фильтр, а не гарантия 100% точности: сверяйте с фото и выпиской.</div>';
    if (!st && !totalRows) {
      return '<span class="ocr-total-muted">Итоговая строка «ВСЕГО» в тексте не найдена — сверка общей суммы по строкам недоступна.</span>' + hint;
    }
    if (!st) {
      return '<div><b>Сумма «Всего» по строкам: ' + fmtHundredths(sumAll) + ' ч</b> · заполнено в ' + filled + ' из ' + totalRows + ' строк с «Всего».</div>' +
        '<div class="ocr-total-hint">Итоговая строка «ВСЕГО» в тексте не найдена — сверьте сумму с бумажной выпиской вручную. Матсверка — дополнительный фильтр, а не гарантия 100% точности.</div>';
    }
    var tc = state.totalCheck || computeStatementTotalCheck(recs, st);
    state.totalCheck = tc;
    var head = '<b>ВСЕГО по выписке: ' + fmtHundredths(tc.statement) + ' ч</b> · сумма строк: ' + fmtHundredths(tc.rowsSum) + ' ч';
    var body;
    if (tc.status === "ok") {
      body = '<span class="ocr-ok-mark">✓</span> сходится (' + tc.counted + ' строк).';
    } else if (tc.status === "incomplete") {
      body = '<span class="ocr-bad-mark">≠</span> сумма неполная: не заполнено «Всего» в строках — ' + tc.missing + '. ' +
        'Впишите «Всего» из выписки в каждую смену. Строки не исправляются автоматически; переход к Diff заблокирован.';
    } else {
      body = '<span class="ocr-bad-mark">≠</span> расхождение ' + fmtHundredths(Math.abs(tc.delta)) + ' ч. ' +
        'Строки не исправляются автоматически: найдите ошибку вручную (проверьте часы, даты и «Всего»). Переход к Diff заблокирован.';
    }
    return head + ' — ' + body + hint;
  }
  function totalSummaryClass() {
    var tc = state.totalCheck;
    if (!state.statementTotal || !tc) return " info";
    return tc.status === "ok" ? " ok" : " bad";
  }
  function totalSummaryHtml() {
    return '<div class="ocr-total-summary' + totalSummaryClass() + '" data-ocr-total-summary="1">' + totalSummaryInner() + '</div>';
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
    var blocked = recordBlocked(r);
    var badge = (r.confirmed && !blocked) ? '<span class="ocr-badge ok">✓ Подтверждена</span>' :
      (hasErr ? '<span class="ocr-badge err">Ошибка распознавания</span>' : '<span class="ocr-badge warn">Требует сверки</span>');
    var blockedReason = (!r.confirmed && blocked) ? recordBlockReason(r) : "";
    var disabledAttr = (r.confirmed || blocked) ? ' disabled' : '';
    var btnTitle = blockedReason ? ' title="' + esc(blockedReason) + '"' : '';
    var btnText = r.confirmed ? '✓ Подтверждена' : '✓ Сверил(а) и подтвердить';
    var kk = r.kind || "shift";
    var kindClass = kk === "shift" ? "" : " ocr-kind-nonshift";
    var seg = '<div class="ocr-kind-seg" role="group" aria-label="Тип дня">' +
      '<button type="button" class="' + (kk === "shift" ? "active" : "") + '" data-ocr-kind="shift" data-id="' + esc(r.id) + '">Смена</button>' +
      '<button type="button" class="' + (kk === "off" ? "active" : "") + '" data-ocr-kind="off" data-id="' + esc(r.id) + '">Выходной В</button>' +
      '<button type="button" class="' + (kk === "vacation" ? "active" : "") + '" data-ocr-kind="vacation" data-id="' + esc(r.id) + '">Отпуск ОТ</button>' +
      '</div>';
    var showTotal = kk === "shift" || !!r.hasTotal;
    function fld(field, title, control) {
      return '<label data-ocr-label="' + field + '" class="' + esc(fieldLabelClass(r, field)) + '">' + title + control +
        fieldCropHtml(r, field) + verifyButtonHtml(r, field) + '</label>';
    }
    return '<div class="ocr-rec' + ((r.confirmed && !blocked) ? " confirmed" : "") + (hasErr ? " has-error" : "") + kindClass + '" data-ocr-card="' + esc(r.id) + '">' +
      '<div class="ocr-rec-head"><b>Строка ' + (idx + 1) + ' · ' + esc(kindLabel(kk)) + '</b>' + badge + '</div>' +
      seg +
      '<div class="ocr-rec-raw"><span>Сырой текст строки:</span> <code>' + esc(r.raw || "—") + '</code></div>' +
      '<div class="ocr-fields">' +
        fld("date", "Дата", '<input type="date" data-ocr-field="date" data-id="' + esc(r.id) + '" value="' + esc(r.date || "") + '">') +
        fld("route", "Маршрут", '<input type="text" data-ocr-field="route" data-id="' + esc(r.id) + '" maxlength="40" value="' + esc(r.route || "") + '">') +
        fld("reportTime", "Явка", '<input type="time" data-ocr-field="reportTime" data-id="' + esc(r.id) + '" value="' + esc(r.reportTime || "") + '">') +
        fld("handoverTime", "Сдача", '<input type="time" data-ocr-field="handoverTime" data-id="' + esc(r.id) + '" value="' + esc(r.handoverTime || "") + '">') +
        fld("reportPlace", "Место явки", placesSelect("reportPlace", r)) +
        fld("handoverPlace", "Место сдачи", placesSelect("handoverPlace", r)) +
        (showTotal ? fld("totalHours", "Всего, ч", '<input type="text" inputmode="decimal" autocomplete="off" data-ocr-field="totalHours" data-id="' + esc(r.id) + '" maxlength="8" placeholder="8,48" value="' + esc(r.totalHours || "") + '">') : '') +
      '</div>' +
      '<div class="ocr-total-check' + totalCheckClass(r) + '" data-ocr-total-check="1">' + totalCheckInner(r) + '</div>' +
      '<div class="ocr-rec-foot">' +
        (blockedReason ? '<span class="ocr-rec-block">' + esc(blockedReason) + '</span>' : '') +
        '<button type="button" class="btn primary small" data-ocr-confirm="' + esc(r.id) + '"' + disabledAttr + btnTitle + '>' + btnText + '</button>' +
      '</div>' +
    '</div>';
  }
  function reviewCounts() {
    var recs = state.records || [];
    var confirmed = recs.filter(function (r) { return r.confirmed && !recordBlocked(r); }).length;
    var errCount = recs.filter(function (r) { return recordHasErrors(r); }).length;
    var blockedCount = recs.filter(function (r) { return recordBlocked(r); }).length;
    return { total: recs.length, confirmed: confirmed, errCount: errCount, blockedCount: blockedCount };
  }
  function reviewCountText(c) {
    return "Подтверждено: " + c.confirmed + " из " + c.total +
      (c.errCount ? " · ошибок: " + c.errCount : "") +
      (c.blockedCount > c.errCount ? " · требуют проверки: " + (c.blockedCount - c.errCount) : "");
  }
  function renderReviewStage() {
    var recs = state.records || [];
    if (state.statementTotal) state.totalCheck = computeStatementTotalCheck(recs, state.statementTotal);
    else state.totalCheck = null;
    var tcBlocked = totalCheckBlocked();
    var cnt = reviewCounts();
    var allOk = cnt.total > 0 && cnt.confirmed === cnt.total && cnt.blockedCount === 0 && cnt.errCount === 0 && !tcBlocked;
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
          '<span class="ocr-count">' + esc(reviewCountText(cnt)) + '</span>' +
        '</div>' +
        (canTessRetry ? '<p class="sch-hint">Встроенный ML Kit не распознал русский текст на этом фото. Нажмите «Повторить с русским словарём» — локальный Tesseract запустится отдельно, только после завершения ML Kit (не одновременно).</p>' : '') +
        (cnt.errCount ? '<div class="ocr-error">Ошибок распознавания: ' + cnt.errCount + '. Исправьте выделенные красным поля вручную — такие строки нельзя подтвердить или сохранить, пока ошибка не устранена.</div>' : '') +
        monthInfoHtml() +
        totalSummaryHtml() +
        '<div class="ocr-raw-block"><div class="ocr-raw-title">Сырой текст ' + (state.mode === "paste" ? "выписки (вставлен)" : "OCR (источник)") + '</div><pre>' + (rawText ? esc(rawText) : "—") + '</pre></div>' +
        '<div class="ocr-rec-list">' + list + '</div>' +
      '</div></div>' +
      '<div class="ocr-foot">' +
        '<button type="button" class="btn ghost small" data-ocr-close="1">Отмена</button>' +
        '<button type="button" class="btn primary small" data-ocr-diff="1"' + (allOk ? '' : ' disabled') + '>Сверить и сравнить (Diff) →</button>' +
      '</div>' +
      '<p class="sch-hint">Красная рамка — «Ошибка распознавания»: поле не распознано или искажено, строку нельзя подтвердить и сохранить до ручного исправления. Жёлтая рамка — низкая уверенность OCR: сверьте значение с фрагментом фото рядом с полем и нажмите «Верно» или исправьте вручную. Значения не угадываются и не восстанавливаются из соседних строк. Сверка «Всего» с (Оконч. − Начало) и суммы строк с «ВСЕГО» — дополнительный фильтр, а не гарантия 100% точности.</p>';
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
    return state.records.length > 0 && state.records.every(function (r) { return r.confirmed && !recordBlocked(r); });
  }
  function cardNode(r) {
    if (!state.overlay) return null;
    var cards = state.overlay.querySelectorAll("[data-ocr-card]");
    for (var i = 0; i < cards.length; i++) if (cards[i].getAttribute("data-ocr-card") === r.id) return cards[i];
    return null;
  }
  function ensureCardCrop(r, field, label) {
    if (!label || !label.querySelector) return;
    var node = label.querySelector(".ocr-crop");
    if (fieldBlocked(r, field) && cropBoxFor(r, field)) {
      if (!node) {
        node = document.createElement("div");
        node.className = "ocr-crop";
        node.setAttribute("data-ocr-crop", field);
        node.setAttribute("title", "Фрагмент исходного фото: сверьте значение");
        label.appendChild(node);
      }
      applyCropBox(node, r, field);
    } else if (node && node.parentNode) {
      node.parentNode.removeChild(node);
    }
  }
  function ensureCardVerify(r, field, label) {
    if (!label || !label.querySelector) return;
    var node = label.querySelector(".ocr-verify");
    if (fieldNeedsVerify(r, field)) {
      if (!node) {
        node = document.createElement("button");
        node.type = "button";
        node.className = "ocr-verify";
        node.setAttribute("data-ocr-verify", field);
        node.setAttribute("data-id", r.id);
        node.setAttribute("title", "Отметить, что значение сверено с фото или выпиской");
        node.textContent = "✓ Верно";
        label.appendChild(node);
      }
    } else if (node && node.parentNode) {
      node.parentNode.removeChild(node);
    }
  }
  function refreshRecordCard(r) {
    var card = cardNode(r);
    if (!card) return;
    var hasErr = recordHasErrors(r);
    var blocked = recordBlocked(r);
    var reason = (!r.confirmed && blocked) ? recordBlockReason(r) : "";
    card.className = "ocr-rec" + ((r.confirmed && !blocked) ? " confirmed" : "") + (hasErr ? " has-error" : "") +
      ((r.kind || "shift") === "shift" ? "" : " ocr-kind-nonshift");
    var badge = card.querySelector(".ocr-badge");
    if (badge) {
      badge.className = "ocr-badge " + (hasErr ? "err" : ((r.confirmed && !blocked) ? "ok" : "warn"));
      badge.textContent = hasErr ? "Ошибка распознавания" : ((r.confirmed && !blocked) ? "✓ Подтверждена" : "Требует сверки");
    }
    ALL_REVIEW_FIELDS.forEach(function (f) {
      var lab = card.querySelector('[data-ocr-label="' + f + '"]');
      if (!lab) return;
      lab.className = fieldLabelClass(r, f);
      ensureCardCrop(r, f, lab);
      ensureCardVerify(r, f, lab);
    });
    var check = card.querySelector("[data-ocr-total-check]");
    if (check) {
      check.className = "ocr-total-check" + totalCheckClass(r);
      check.innerHTML = totalCheckInner(r);
    }
    var btn = card.querySelector("[data-ocr-confirm]");
    if (btn) {
      btn.disabled = !!(r.confirmed || blocked);
      btn.textContent = r.confirmed ? "✓ Подтверждена" : "✓ Сверил(а) и подтвердить";
      if (reason) btn.setAttribute("title", reason);
      else btn.removeAttribute("title");
    }
    var foot = card.querySelector(".ocr-rec-foot");
    if (foot) {
      var hint = foot.querySelector(".ocr-rec-block");
      if (reason) {
        if (!hint) {
          hint = document.createElement("span");
          hint.className = "ocr-rec-block";
          foot.insertBefore(hint, foot.firstChild);
        }
        hint.textContent = reason;
      } else if (hint && hint.parentNode) {
        hint.parentNode.removeChild(hint);
      }
    }
  }
  function refreshReviewChrome() {
    if (!state.overlay) return;
    var cnt = reviewCounts();
    var cntEl = state.overlay.querySelector(".ocr-count");
    if (cntEl) cntEl.textContent = reviewCountText(cnt);
    var tcBlocked = totalCheckBlocked();
    var diffBtn = state.overlay.querySelector("[data-ocr-diff]");
    if (diffBtn) diffBtn.disabled = !(cnt.total > 0 && cnt.confirmed === cnt.total && cnt.blockedCount === 0 && cnt.errCount === 0 && !tcBlocked);
    var totalEl = state.overlay.querySelector("[data-ocr-total-summary]");
    if (totalEl) {
      totalEl.className = "ocr-total-summary" + totalSummaryClass();
      totalEl.innerHTML = totalSummaryInner();
    }
    var sum = state.overlay.querySelector("[data-ocr-error-summary]");
    if (cnt.errCount) {
      if (!sum) {
        sum = document.createElement("div");
        sum.className = "ocr-error";
        sum.setAttribute("data-ocr-error-summary", "1");
        var anchor = state.overlay.querySelector(".ocr-raw-block") || state.overlay.querySelector(".ocr-list-col");
        if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(sum, anchor);
      }
      sum.textContent = "Ошибок распознавания: " + cnt.errCount + ". Исправьте выделенные красным поля вручную — такие строки нельзя подтвердить или сохранить, пока ошибка не устранена.";
    } else if (sum && sum.parentNode) {
      sum.parentNode.removeChild(sum);
    }
  }
  function onClick(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    var b;
    if ((b = t.closest("[data-ocr-close]"))) { close(); return; }
    if ((b = t.closest("[data-ocr-insert]"))) { quickInsert(); return; }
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
    if ((b = t.closest("[data-ocr-verify]"))) {
      // Ручная отметка «Верно» у поля с низкой уверенностью (жёлтая рамка):
      // снимает suspect только у этого поля, значение не пересчитывается.
      var vId = b.getAttribute("data-id");
      var vField = b.getAttribute("data-ocr-verify");
      var vr = readRecordFromDom(vId);
      if (!vr) return;
      if ((vr.kind || "shift") === "shift") {
        vr.route = String(vr.route || "").trim();
        vr.reportTime = normTime(vr.reportTime);
        vr.handoverTime = normTime(vr.handoverTime);
      }
      if (vField === "totalHours") {
        var nTotal = normalizeTotalText(vr.totalHours);
        if (nTotal !== null) vr.totalHours = nTotal;
      }
      var wasKindVerify = vr.kind || "shift";
      markFieldReviewed(vr, vField);
      if ((vr.kind || "shift") !== wasKindVerify) applyKindRules(vr);
      vr.confirmed = false;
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
      // «Всего» и жёлтые (низкая уверенность) поля: строку можно подтвердить
      // только после исправления ошибок и ручной отметки «Верно» у suspect-полей.
      if (r.hasTotal) evaluateTotal(r);
      if (recordBlocked(r)) {
        var whyBlocked = recordBlockReason(r) || "есть непроверенные поля";
        state.error = "Строка " + fmtDateFull(r.date) + ": " + whyBlocked + ". Пока поле не проверено, строку нельзя подтвердить и сохранить.";
        render();
        return;
      }
      state.error = "";
      r.confirmed = true;
      r.suspect = { date: false, route: false, reportTime: false, handoverTime: false, reportPlace: false, handoverPlace: false };
      r.totalSuspect = false;
      render();
      return;
    }
    if ((b = t.closest("[data-ocr-diff]"))) {
      if (!allConfirmed()) return;
      if (totalCheckBlocked()) {
        var tcs = state.totalCheck || {};
        state.error = tcs.status === "incomplete"
          ? "Сумма строк неполная: не заполнено «Всего» в строках — " + (tcs.missing || 0) + ". Впишите «Всего» из выписки, затем повторите сравнение."
          : "Сумма строк не сходится с «ВСЕГО» (расхождение " + fmtHundredths(Math.abs(tcs.delta || 0)) + " ч). Строки не исправляются автоматически — найдите ошибку вручную, затем повторите сравнение.";
        render();
        return;
      }
      var records = state.records.map(function (r) { return readRecordFromDom(r.id) || r; });
      var bad = [];
      state.records = records.map(function (r) {
        if (recordKind(r) === "shift") {
          r.route = String(r.route || "").trim();
          r.reportTime = normTime(r.reportTime);
          r.handoverTime = normTime(r.handoverTime);
        }
        if (!r.confirmed || anyError(validateRecord(r)) || recordBlocked(r)) bad.push(r);
        return r;
      });
      if (bad.length) {
        state.error = "Есть строки с ошибками распознавания, непроверенными жёлтыми полями или без подтверждения. Исправьте их и подтвердите перед сравнением.";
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
      if (totalCheckBlocked()) {
        state.stage = "review";
        state.error = "Сумма строк не сходится с «ВСЕГО» или неполная. Применение заблокировано — устраните расхождение вручную на экране сверки.";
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
    if (label) label.className = fieldLabelClass(r, field);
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
    recordsToMonthsAll: recordsToMonthsAll,
    recordWarningFields: recordWarningFields,
    recordNeedsReview: recordNeedsReview,
    summaryCounts: summaryCounts,
    renderSummaryStage: renderSummaryStage,
    quickInsert: quickInsert,
    parsePasteText: function (text, fallbackMonth) { return parseStatementText(text, [], fallbackMonth); },
    validateRecord: validateRecord,
    revalidateField: revalidateField,
    recordHasErrors: recordHasErrors,
    recordBlocked: recordBlocked,
    recordBlockReason: recordBlockReason,
    recordHasSuspects: recordHasSuspects,
    fieldBlocked: fieldBlocked,
    fieldSuspect: fieldSuspect,
    fieldNeedsVerify: fieldNeedsVerify,
    markFieldReviewed: markFieldReviewed,
    evaluateTotal: evaluateTotal,
    computeStatementTotalCheck: computeStatementTotalCheck,
    parseStatementTotal: parseStatementTotal,
    parseStatementHeader: parseStatementHeader,
    statementMonthInfo: statementMonthInfo,
    monthLabelRu: monthLabelRu,
    normalizeTotalText: normalizeTotalText,
    parseHundredths: parseHundredths,
    fmtHundredths: fmtHundredths,
    timeToMin: timeToMin,
    durationMinCross: durationMinCross,
    minutesToHundredths: minutesToHundredths,
    refreshTotalCheck: refreshTotalCheck,
    totalCheckBlocked: totalCheckBlocked,
    getLastParseMeta: function () { return lastParseMeta ? JSON.parse(JSON.stringify(lastParseMeta)) : null; },
    isOffLetter: isOffLetter,
    recordKind: recordKind,
    applyKindRules: applyKindRules,
    cleanVerticalGridLines: cleanVerticalGridLines,
    findTableRows: findTableRows,
    buildRowStrips: buildRowStrips,
    findVerticalSeparators: findVerticalSeparators,
    buildTableCells: buildTableCells,
    enhanceGrayBuffer: enhanceGrayBuffer,
    buildTableJobFromSource: buildTableJobFromSource,
    detectDeskewAngle: detectDeskewAngle,
    rotateGray: rotateGray,
    rotatePoint: rotatePoint,
    unskewRect: unskewRect,
    renderCellStrip: renderCellStrip,
    normalizeBox: normalizeBox,
    buildMlKitEntries: buildMlKitEntries,
    fieldCropHtml: fieldCropHtml,
    cropBoxFor: cropBoxFor,
    applyCropBox: applyCropBox,
    verifyButtonHtml: verifyButtonHtml,
    fieldLabelClass: fieldLabelClass,
    totalCheckInner: totalCheckInner,
    totalCheckClass: totalCheckClass,
    totalSummaryClass: totalSummaryClass,
    monthInfoHtml: monthInfoHtml,
    totalSummaryInner: totalSummaryInner,
    totalSummaryHtml: totalSummaryHtml,
    render: render,
    onClick: onClick,
    onInput: onInput,
    ensureRecordCrops: ensureRecordCrops,
    allConfirmed: allConfirmed,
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
