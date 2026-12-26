/* ============================================================
   Метро 81-717 — модуль «График» (schedule.js)
   IndexedDB: metro81717_schedule_db (профили, графики, журнал, резервные копии)
   В localStorage хранятся только лёгкие настройки отображения.
   ============================================================ */
(function () {
  "use strict";

  window.MetroModules = window.MetroModules || {};

  var DB_NAME = "metro81717_schedule_db";
  var DB_VERSION = 1;
  var UI_KEY = "metro81717.schedule.ui.v1";
  var BASE_PROFILE = "base";
  var MAX_BACKUPS = 8;
  var REST_NORM_MIN = 12 * 60;
  var DAY_NORM_MIN = 432; // 36-часовая неделя: 7,2 ч в день

  var MONTHS_RU = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
    "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  var WEEKDAYS_RU = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
  var WEEK_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  var JOURNAL_TYPES = ["swap", "move", "edit_route", "edit_time", "edit_place", "add", "delete", "restore", "import", "import_edit"];
  var FIXED_HOLIDAYS = {
    "01-01": 1, "01-02": 1, "01-03": 1, "01-04": 1, "01-05": 1, "01-06": 1, "01-07": 1, "01-08": 1,
    "02-23": 1, "03-08": 1, "05-01": 1, "05-09": 1, "06-12": 1, "11-04": 1
  };

  var db = null;
  var writerOverride = null; // тестовый хук: подменяет запись в IndexedDB
  var profilesList = [];
  var pd = { months: {}, journal: [], backups: [] };
  var initPromise = null;
  var renderPending = false;

  var ui = {
    toast: null,
    profileId: BASE_PROFILE,
    month: "",
    sub: "calendar",
    selectedDate: null,
    viewMode: "grid",
    preHoliday: true,
    modal: null,
    status: "",
    undo: {},
    redo: {}
  };

  /* ------------------------------------------------------------ utils */
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function uid(prefix) {
    return (prefix || "x") + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function pad2(n) { n = Number(n) || 0; return (n < 10 ? "0" : "") + n; }
  function qval(id) {
    var node = document.getElementById(id);
    return node ? String(node.value == null ? "" : node.value) : "";
  }
  function notify(msg, isErr) {
    try {
      if (window.MetroApp && typeof window.MetroApp.toast === "function") {
        window.MetroApp.toast(msg, isErr ? "err" : "ok");
      }
    } catch (e) { }
  }
  function isQuotaError(err) {
    return !!(err && (err.name === "QuotaExceededError" ||
      /quota/i.test(String(err.message || ""))));
  }
  function handleError(err) {
    var msg = isQuotaError(err)
      ? "Недостаточно места в хранилище (QuotaExceededError). Удалите старые резервные копии или экспортируйте данные."
      : "Ошибка сохранения: " + (err && err.message ? err.message : err);
    ui.status = msg;
    notify(msg, true);
  }

  /* ------------------------------------------------------------ dates */
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function currentMonthKey() { return todayKey().slice(0, 7); }
  function splitMonth(month) {
    var p = String(month || "").split("-");
    return { y: parseInt(p[0], 10) || 1970, m: parseInt(p[1], 10) || 1 };
  }
  function splitDate(key) {
    var p = String(key || "").split("-");
    return { y: parseInt(p[0], 10) || 1970, m: parseInt(p[1], 10) || 1, d: parseInt(p[2], 10) || 1 };
  }
  function keyOf(y, m, d) { return y + "-" + pad2(m) + "-" + pad2(d); }
  function monthKeyOf(dateKey) { return String(dateKey || "").slice(0, 7); }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function addMonths(month, delta) {
    var p = splitMonth(month);
    var total = p.y * 12 + (p.m - 1) + delta;
    var ny = Math.floor(total / 12);
    var nm = total % 12 + 1;
    return ny + "-" + pad2(nm);
  }
  function dowOf(y, m, d) { return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
  function dayStartAbs(dateKey) {
    var p = splitDate(dateKey);
    return Date.UTC(p.y, p.m - 1, p.d) / 60000;
  }
  function parseHM(s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "").trim());
    if (!m) return null;
    var h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
    if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
    return h * 60 + mi;
  }
  function normHM(s) {
    var v = parseHM(s);
    if (v == null) return "";
    return pad2(Math.floor(v / 60)) + ":" + pad2(v % 60);
  }
  function fmtHM(min) {
    var sign = min < 0 ? "-" : "";
    min = Math.abs(Math.round(min || 0));
    return sign + pad2(Math.floor(min / 60)) + ":" + pad2(min % 60);
  }
  function fmtText(min) {
    var sign = min < 0 ? "-" : "";
    min = Math.abs(Math.round(min || 0));
    return sign + Math.floor(min / 60) + " ч " + pad2(min % 60) + " мин";
  }
  function fmtDecimal(min) {
    return (Math.round((Number(min) || 0) / 60 * 100) / 100).toFixed(2).replace(".", ",");
  }
  function fmtDateFull(dateKey) {
    var p = splitDate(dateKey);
    return pad2(p.d) + "." + pad2(p.m) + "." + p.y + " · " + WEEKDAYS_RU[dowOf(p.y, p.m, p.d)];
  }
  function fmtMonth(month) {
    var p = splitMonth(month);
    return MONTHS_RU[p.m - 1] + " " + p.y;
  }
  function fmtStamp(ts) {
    var d = new Date(Number(ts) || Date.now());
    return pad2(d.getDate()) + "." + pad2(d.getMonth() + 1) + "." + d.getFullYear() +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  /* ----------------------------------------------------- IndexedDB */
  function migrate(database, oldVersion) {
    if (oldVersion < 1) {
      if (!database.objectStoreNames.contains("schedules")) {
        var s = database.createObjectStore("schedules", { keyPath: "key" });
        s.createIndex("by_profile", "profileId", { unique: false });
        s.createIndex("by_profile_month", ["profileId", "month"], { unique: false });
      }
      if (!database.objectStoreNames.contains("journal")) {
        var j = database.createObjectStore("journal", { keyPath: "id" });
        j.createIndex("by_profile", "profileId", { unique: false });
        j.createIndex("by_profile_month", ["profileId", "month"], { unique: false });
        j.createIndex("by_ts", "ts", { unique: false });
      }
      if (!database.objectStoreNames.contains("profiles")) {
        database.createObjectStore("profiles", { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains("backups")) {
        var b = database.createObjectStore("backups", { keyPath: "id" });
        b.createIndex("by_profile", "profileId", { unique: false });
        b.createIndex("by_ts", "ts", { unique: false });
      }
    }
    // Будущие версии схемы добавляются сюда блоками if (oldVersion < N) { ... }
  }

  function openDB() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error("IndexedDB недоступен в этой среде")); return; }
      var req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { reject(e); return; }
      req.onupgradeneeded = function (e) {
        try { migrate(req.result, e.oldVersion || 0); }
        catch (err) { reject(err); }
      };
      req.onsuccess = function () {
        db = req.result;
        db.onversionchange = function () { try { db.close(); } catch (e) { } };
        resolve(db);
      };
      req.onerror = function () { reject(req.error || new Error("Не удалось открыть базу")); };
      req.onblocked = function () { reject(new Error("База открыта в другой вкладке")); };
    });
  }

  function dbGetAll(store) {
    return new Promise(function (resolve, reject) {
      if (!db) { reject(new Error("База данных не открыта")); return; }
      var req;
      try { req = db.transaction(store, "readonly").objectStore(store).getAll(); }
      catch (e) { reject(e); return; }
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function () { reject(req.error || new Error("Ошибка чтения " + store)); };
    });
  }

  function runWrite(ops) {
    return new Promise(function (resolve, reject) {
      if (writerOverride) {
        try { writerOverride(ops); resolve(); } catch (e) { reject(e); }
        return;
      }
      if (!db) { reject(new Error("База данных не открыта")); return; }
      var tx;
      try { tx = db.transaction(["schedules", "journal", "profiles", "backups"], "readwrite"); }
      catch (e) { reject(e); return; }
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error("Ошибка записи")); };
      tx.onabort = function () { reject(tx.error || new Error("Запись отменена")); };
      try {
        (ops.put || []).forEach(function (item) { tx.objectStore(item.store).put(item.value); });
        (ops.del || []).forEach(function (item) { tx.objectStore(item.store).delete(item.key); });
      } catch (e) {
        try { tx.abort(); } catch (e2) { }
        reject(e);
      }
    });
  }

  function monthKeyId(profileId, month) { return profileId + "|" + month; }

  /* ------------------------------------------------ settings (light) */
  function loadUISettings() {
    try {
      var raw = localStorage.getItem(UI_KEY);
      if (!raw) return;
      var o = JSON.parse(raw) || {};
      if (typeof o.profileId === "string" && o.profileId) ui.profileId = o.profileId;
      if (/^\d{4}-\d{2}$/.test(o.month || "")) ui.month = o.month;
      if (["calendar", "journal", "stats"].indexOf(o.sub) >= 0) ui.sub = o.sub;
      if (typeof o.selectedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.selectedDate)) ui.selectedDate = o.selectedDate;
      if (o.viewMode === "table" || o.viewMode === "grid") ui.viewMode = o.viewMode;
      if (typeof o.preHoliday === "boolean") ui.preHoliday = o.preHoliday;
    } catch (e) { }
    if (!ui.month) ui.month = currentMonthKey();
  }
  function saveUISettings() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({
        profileId: ui.profileId,
        month: ui.month,
        sub: ui.sub,
        selectedDate: ui.selectedDate,
        viewMode: ui.viewMode,
        preHoliday: ui.preHoliday
      }));
    } catch (e) { }
  }

  /* -------------------------------------------------- profile data */
  function loadProfileData(pid) {
    return Promise.all([
      dbGetAll("schedules"), dbGetAll("journal"), dbGetAll("backups")
    ]).then(function (res) {
      var months = {}, journal = [], backups = [];
      (res[0] || []).forEach(function (m) { if (m && m.profileId === pid) months[m.month] = m; });
      (res[1] || []).forEach(function (j) { if (j && j.profileId === pid) journal.push(j); });
      (res[2] || []).forEach(function (b) { if (b && b.profileId === pid) backups.push(b); });
      journal.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      backups.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      pd = { months: months, journal: journal, backups: backups.slice(0, MAX_BACKUPS) };
      return migrateLoadedSplits();
    });
  }

  function profileName(id) {
    for (var i = 0; i < profilesList.length; i++) {
      if (profilesList[i].id === id) return profilesList[i].name || (profilesList[i].isBase ? "Основной" : "Профиль");
    }
    return id === BASE_PROFILE ? "Основной" : "Профиль";
  }

  function randomSaltHex() {
    var arr = new Uint8Array(16), out = "";
    try { crypto.getRandomValues(arr); }
    catch (e) { for (var i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256); }
    for (var k = 0; k < arr.length; k++) out += ("0" + arr[k].toString(16)).slice(-2);
    return out;
  }
  function sha256Hex(text) {
    if (!(window.crypto && crypto.subtle && window.TextEncoder)) {
      return Promise.reject(new Error("SHA-256 недоступен"));
    }
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(function (buf) {
      var arr = new Uint8Array(buf), out = "";
      for (var i = 0; i < arr.length; i++) out += ("0" + arr[i].toString(16)).slice(-2);
      return out;
    });
  }

  function ensureInit() {
    if (initPromise) return initPromise;
    initPromise = openDB().then(function () {
      try {
        if (navigator.storage && typeof navigator.storage.persist === "function") {
          navigator.storage.persist().catch(function () { });
        }
      } catch (e) { }
      return dbGetAll("profiles");
    }).then(function (list) {
      profilesList = list || [];
      var hasBase = profilesList.some(function (p) { return p.id === BASE_PROFILE; });
      if (!hasBase) {
        var base = { id: BASE_PROFILE, name: "Основной", pinSalt: "", pinHash: "", isBase: true, createdAt: Date.now() };
        return runWrite({ put: [{ store: "profiles", value: base }] }).then(function () {
          profilesList.push(base);
        });
      }
    }).then(function () {
      if (!profilesList.some(function (p) { return p.id === ui.profileId; })) {
        ui.profileId = BASE_PROFILE;
        saveUISettings();
      }
      return loadProfileData(ui.profileId);
    }).catch(function (err) {
      initPromise = null;
      ui.status = "Ошибка базы данных: " + (err && err.message ? err.message : err);
    });
    return initPromise;
  }

  /* --------------------------------------------------- snapshots */
  function snapShift(shift) {
    if (!shift) return null;
    return clone({
      date: shift.date || "",
      kind: shift.kind || "shift",
      route: shift.route || "",
      reportTime: shift.reportTime || "",
      handoverTime: shift.handoverTime || "",
      reportPlace: shift.reportPlace || "",
      handoverPlace: shift.handoverPlace || "",
      route2: shift.route2 || "",
      start2: shift.start2 || "",
      startPlace2: shift.startPlace2 || "",
      end2: shift.end2 || "",
      endPlace2: shift.endPlace2 || "",
      durationMin: Number(shift.durationMin) || 0,
      confirmed: !!shift.confirmed,
      source: shift.source || "manual",
      splitGroupId: shift.splitGroupId || ""
    });
  }
  function makeJournal(dateKey, type, badge, color, comment, before, after, extra, monthOverride) {
    return {
      id: uid("j"),
      ts: Date.now(),
      month: monthOverride || monthKeyOf(dateKey),
      date: dateKey || "",
      type: type,
      badge: badge,
      color: color || "teal",
      comment: comment || "",
      before: before == null ? null : clone(before),
      after: after == null ? null : clone(after),
      extra: extra == null ? null : clone(extra)
    };
  }

  /* ------------------------------------------------ commit & undo */
  function commitAction(opts) {
    var pid = ui.profileId;
    var monthDocs = opts.monthDocs || [];
    var beforeMap = {}, afterMap = {};
    monthDocs.forEach(function (it) {
      beforeMap[it.month] = pd.months[it.month] ? clone(pd.months[it.month]) : null;
      afterMap[it.month] = it.doc ? clone(it.doc) : null;
    });
    var entries = (opts.journalEntries || []).map(function (e) {
      var r = clone(e);
      r.id = r.id || uid("j");
      r.ts = r.ts || Date.now();
      r.profileId = pid;
      return r;
    });
    var backupDoc = null;
    if (opts.backupReason) {
      backupDoc = {
        id: uid("b"), ts: Date.now(), profileId: pid, reason: opts.backupReason,
        snapshot: { months: clone(pd.months), journal: clone(pd.journal), routePresets: routeStoreSnapshot() }
      };
    }
    var ops = { put: [], del: [] };
    if (backupDoc) ops.put.push({ store: "backups", value: backupDoc });
    monthDocs.forEach(function (it) {
      if (it.doc) ops.put.push({ store: "schedules", value: it.doc });
      else ops.del.push({ store: "schedules", key: monthKeyId(pid, it.month) });
    });
    entries.forEach(function (e) { ops.put.push({ store: "journal", value: e }); });

    if (backupDoc) {
      var all = [backupDoc].concat(pd.backups);
      all.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      for (var i = MAX_BACKUPS; i < all.length; i++) {
        ops.del.push({ store: "backups", key: all[i].id });
      }
    }

    return runWrite(ops).then(function () {
      monthDocs.forEach(function (it) {
        if (it.doc) pd.months[it.month] = clone(it.doc);
        else delete pd.months[it.month];
      });
      entries.forEach(function (e) { pd.journal.unshift(e); });
      pd.journal.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      if (backupDoc) {
        pd.backups.unshift(backupDoc);
        pd.backups.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
        if (pd.backups.length > MAX_BACKUPS) pd.backups = pd.backups.slice(0, MAX_BACKUPS);
      }
      var act = {
        label: opts.label || "Изменение",
        before: beforeMap,
        after: afterMap,
        journalIds: entries.map(function (e) { return e.id; }),
        journalEntries: clone(entries)
      };
      var und = ui.undo[pid] || (ui.undo[pid] = []);
      und.push(act);
      ui.redo[pid] = [];
      return true;
    }).catch(function (err) {
      handleError(err);
      return false;
    });
  }

  function undoAction() {
    var pid = ui.profileId;
    var stack = ui.undo[pid] || [];
    if (!stack.length) { notify("Нечего отменять", false); return Promise.resolve(); }
    var act = stack.pop();
    var ops = { put: [], del: [] };
    Object.keys(act.before).forEach(function (m) {
      var d = act.before[m];
      if (d) ops.put.push({ store: "schedules", value: d });
      else ops.del.push({ store: "schedules", key: monthKeyId(pid, m) });
    });
    (act.journalIds || []).forEach(function (id) { ops.del.push({ store: "journal", key: id }); });
    return runWrite(ops).then(function () {
      Object.keys(act.before).forEach(function (m) {
        if (act.before[m]) pd.months[m] = clone(act.before[m]);
        else delete pd.months[m];
      });
      var ids = act.journalIds || [];
      pd.journal = pd.journal.filter(function (j) { return ids.indexOf(j.id) < 0; });
      var red = ui.redo[pid] || (ui.redo[pid] = []);
      red.push(act);
      ui.status = "Отменено: " + act.label;
      renderInto();
      notify(ui.status, false);
    }).catch(handleError);
  }

  function redoAction() {
    var pid = ui.profileId;
    var stack = ui.redo[pid] || [];
    if (!stack.length) { notify("Нечего повторять", false); return Promise.resolve(); }
    var act = stack.pop();
    var ops = { put: [], del: [] };
    Object.keys(act.after).forEach(function (m) {
      var d = act.after[m];
      if (d) ops.put.push({ store: "schedules", value: d });
      else ops.del.push({ store: "schedules", key: monthKeyId(pid, m) });
    });
    (act.journalEntries || []).forEach(function (e) { ops.put.push({ store: "journal", value: e }); });
    return runWrite(ops).then(function () {
      Object.keys(act.after).forEach(function (m) {
        if (act.after[m]) pd.months[m] = clone(act.after[m]);
        else delete pd.months[m];
      });
      (act.journalEntries || []).forEach(function (e) { pd.journal.push(clone(e)); });
      pd.journal.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      var und = ui.undo[pid] || (ui.undo[pid] = []);
      und.push(act);
      ui.status = "Повторено: " + act.label;
      renderInto();
      notify(ui.status, false);
    }).catch(handleError);
  }

  /* ------------------------------------------- расчёты и данные */
  function fieldLabelRu(f) {
    var map = { date: "Дата", route: "Маршрут", reportTime: "Явка", handoverTime: "Сдача", reportPlace: "Место явки", handoverPlace: "Место сдачи", totalHours: "Всего" };
    return map[f] || f;
  }
  function kindLabel(kind) {
    if (kind === "off") return "Выходной";
    if (kind === "vacation") return "Отпуск";
    if (kind === "sick") return "Больничный";
    if (kind === "donor") return "Донорский день";
    return "Смена";
  }
  function sourceLabel(source) {
    if (source === "extract" || source === "import") return "Выписка";
    if (source === "swap") return "Обмен";
    if (source === "correction") return "Исправление";
    return "Ручной ввод";
  }
  function normalizePlace(v) {
    v = String(v || "").trim();
    if (v === "Д" || v === "М" || v === "Мко") return v;
    return "";
  }
  function normalizeShift(raw, date) {
    raw = raw || {};
    var kind = raw.kind;
    if (["shift", "off", "vacation", "sick", "donor"].indexOf(kind) < 0) kind = "shift";
    var sh = {
      id: String(raw.id || uid("s")),
      date: /^\d{4}-\d{2}-\d{2}$/.test(date || raw.date || "") ? (date || raw.date) : todayKey(),
      kind: kind,
      route: String(raw.route || "").slice(0, 80),
      reportTime: normHM(raw.reportTime),
      handoverTime: normHM(raw.handoverTime),
      reportPlace: normalizePlace(raw.reportPlace),
      handoverPlace: normalizePlace(raw.handoverPlace),
      route2: String(raw.route2 || "").slice(0, 80),
      start2: normHM(raw.start2),
      startPlace2: normalizePlace(raw.startPlace2),
      end2: normHM(raw.end2),
      endPlace2: normalizePlace(raw.endPlace2),
      durationMin: 0,
      confirmed: !!raw.confirmed,
      source: ["extract", "manual", "swap", "correction", "import"].indexOf(raw.source) >= 0 ? raw.source : "manual",
      imported: !!raw.imported,
      updatedAt: Number(raw.updatedAt) || Date.now(),
      splitGroupId: String(raw.splitGroupId || "").trim().slice(0, 80)
    };
    if (kind !== "shift" || !sh.start2 || !sh.end2) {
      sh.route2 = ""; sh.start2 = ""; sh.end2 = "";
      sh.startPlace2 = ""; sh.endPlace2 = "";
    }
    if (kind !== "shift") {
      sh.reportTime = ""; sh.handoverTime = "";
      sh.reportPlace = ""; sh.handoverPlace = "";
    }
    // Разрывная смена нового формата — две отдельные даты с общим splitGroupId.
    // В одной записи нельзя одновременно хранить старую 2-ю часть (start2/end2) и splitGroupId.
    if (kind !== "shift" || (sh.start2 && sh.end2)) sh.splitGroupId = "";
    var iv = shiftInterval(sh);
    sh.durationMin = iv ? iv.dur : 0;
    return sh;
  }
  function freshMonth(month) {
    return {
      key: monthKeyId(ui.profileId, month), profileId: ui.profileId, month: month,
      days: {}, trash: [], normOverrideMin: null, updatedAt: Date.now()
    };
  }
  function getDoc(month) {
    return pd.months[month] ? clone(pd.months[month]) : freshMonth(month);
  }
  function shiftIntervals(shift) {
    if (!shift || shift.kind !== "shift") return [];
    var base = dayStartAbs(shift.date);
    var out = [];
    var st = parseHM(shift.reportTime);
    var en = parseHM(shift.handoverTime);
    if (st != null && en != null) {
      var dur = en - st;
      if (dur <= 0) dur += 1440;
      out.push({ start: base + st, end: base + st + dur, dur: dur });
    }
    // 2-я часть разрывной смены: начало может быть после полуночи
    var st2 = parseHM(shift.start2);
    var en2 = parseHM(shift.end2);
    if (st2 != null && en2 != null) {
      var start2 = base + st2;
      if (out.length && start2 <= out[0].end) start2 += 1440;
      var dur2 = en2 - st2;
      if (dur2 <= 0) dur2 += 1440;
      out.push({ start: start2, end: start2 + dur2, dur: dur2 });
    }
    out.sort(function (a, b) { return a.start - b.start; });
    return out;
  }
  function shiftInterval(shift) {
    var ivs = shiftIntervals(shift);
    if (!ivs.length) return null;
    var dur = 0;
    ivs.forEach(function (iv) { dur += iv.dur; });
    return { start: ivs[0].start, end: ivs[ivs.length - 1].end, dur: dur };
  }
  function nightMinutes(startAbs, endAbs) {
    if (endAbs <= startAbs) return 0;
    var base = Math.floor(startAbs / 1440) * 1440;
    var total = 0;
    for (var ds = base - 1440; ds <= endAbs; ds += 1440) {
      var ns = ds + 22 * 60;
      var ne = ds + 1440 + 6 * 60;
      var a = Math.max(startAbs, ns);
      var b = Math.min(endAbs, ne);
      if (b > a) total += b - a;
    }
    return total;
  }
  function isHoliday(y, m, d) {
    return !!FIXED_HOLIDAYS[pad2(m) + "-" + pad2(d)];
  }
  function isWorkday(y, m, d) {
    var dow = dowOf(y, m, d);
    if (dow === 0 || dow === 6) return false;
    return !isHoliday(y, m, d);
  }
  /* ------------------------------------------- выбор смен по календарю */
  function routesApi() {
    var rp = window.MetroModules && window.MetroModules.routePresets;
    return rp && typeof rp.getCategories === "function" ? rp : null;
  }
  function routeStoreSnapshot() {
    var rp = routesApi();
    return rp ? rp.exportStore() : null;
  }
  function routeStoreRestore(snap) {
    var rp = routesApi();
    if (rp && snap) rp.importStore(snap);
  }
  function presetCategories() {
    var rp = window.MetroModules && window.MetroModules.routePresets;
    if (!rp) return [];
    return (typeof rp.getCategories === "function" ? rp.getCategories() : rp.categories) || [];
  }
  function presetCategory(id) {
    var list = presetCategories();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[0] || { id: "R1", label: "Р.1", title: "Рабочие дни 1", routes: [] };
  }
  // Будни (Пн–Пт, не праздник) -> Р.1; суббота -> В.1; воскресенье или праздник -> В.2.
  function presetCategoryForDate(dateKey) {
    var p = splitDate(dateKey);
    if (isHoliday(p.y, p.m, p.d)) return "V2";
    var dow = dowOf(p.y, p.m, p.d);
    if (dow === 6) return "V1";
    if (dow === 0) return "V2";
    return "R1";
  }
  function isEveningOrNightShift(sh) {
    if (!sh || sh.kind !== "shift") return false;
    var st = parseHM(sh.reportTime), en = parseHM(sh.handoverTime);
    if (en == null) return false;
    if (en >= 21 * 60) return true;
    if (st != null && en < st) return true; // переход через полночь
    var iv = shiftInterval(sh);
    if (iv && iv.end > dayStartAbs(sh.date) + 1440) return true;
    return false;
  }
  // Утренние «хвосты» после вечерней/ночной смены: явка через 2,5–6,5 ч после сдачи.
  function suggestMorningTails(prev, dateKey, catId) {
    if (!isEveningOrNightShift(prev)) return [];
    var iv = shiftInterval(prev);
    if (!iv) return [];
    var base = dayStartAbs(dateKey);
    var cat = presetCategory(catId || presetCategoryForDate(dateKey));
    var out = [];
    (cat.routes || []).forEach(function (route) {
      var st = parseHM(route.start);
      if (st == null) return;
      var gap = base + st - iv.end;
      if (gap < 150 || gap > 390) return;
      out.push({
        route: route, gapMin: gap,
        placeMatch: !!(prev.handoverPlace && route.startPlace && prev.handoverPlace === route.startPlace)
      });
    });
    out.sort(function (a, b) {
      if (a.placeMatch !== b.placeMatch) return a.placeMatch ? -1 : 1;
      if (a.gapMin !== b.gapMin) return a.gapMin - b.gapMin;
      return (parseHM(a.route.start) || 0) - (parseHM(b.route.start) || 0);
    });
    return out;
  }
  function isPreHoliday(y, m, d) {
    if (!isWorkday(y, m, d)) return false;
    var nd = new Date(Date.UTC(y, m - 1, d + 1));
    return isHoliday(nd.getUTCFullYear(), nd.getUTCMonth() + 1, nd.getUTCDate());
  }
  function calcNormMinutes(month, doc, preHolidayEnabled) {
    var p = splitMonth(month);
    var dim = daysInMonth(p.y, p.m);
    var workdays = 0, preDays = 0, norm = 0;
    var days = (doc && doc.days) || {};
    for (var d = 1; d <= dim; d++) {
      if (!isWorkday(p.y, p.m, d)) continue;
      workdays++;
      var pre = isPreHoliday(p.y, p.m, d);
      if (pre) preDays++;
      var dayMin = DAY_NORM_MIN - ((pre && preHolidayEnabled) ? 60 : 0);
      var sh = days[keyOf(p.y, p.m, d)];
      if (sh && (sh.kind === "vacation" || sh.kind === "sick")) continue;
      norm += dayMin;
      // Донорский день уменьшает личную норму ровно на 7,2 ч (432 мин).
      if (sh && sh.kind === "donor") norm -= DAY_NORM_MIN;
    }
    return {
      normMin: norm, workdays: workdays, preDays: preDays,
      preReductionMin: preHolidayEnabled ? preDays * 60 : 0
    };
  }
  /* ------------------------------------------- разрывные смены: связь двух дат */
  // Возвращает карту валидных связей splitGroupId -> { id, part1, part2, totalMin, gapMin, byDate }.
  // Связь считается валидной только если это ровно две смены на соседних датах.
  function splitGroups(months) {
    var source = months || pd.months;
    var raw = {};
    Object.keys(source || {}).forEach(function (m) {
      var days = (source[m] && source[m].days) || {};
      Object.keys(days).forEach(function (dk) {
        var sh = days[dk];
        if (!sh || sh.kind !== "shift" || !sh.splitGroupId) return;
        if (sh.start2 && sh.end2) return;
        var gid = String(sh.splitGroupId);
        (raw[gid] || (raw[gid] = [])).push({ date: dk, shift: sh });
      });
    });
    var out = {};
    Object.keys(raw).forEach(function (gid) {
      var parts = raw[gid];
      if (parts.length !== 2) return;
      parts.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
      var a = parts[0], b = parts[1];
      if (addDaysKey(a.date, 1) !== b.date) return;
      var iva = shiftInterval(a.shift), ivb = shiftInterval(b.shift);
      if (!iva || !ivb) return;
      // Вторая часть должна начинаться после окончания первой.
      if (ivb.start < iva.end) return;
      var totalMin = iva.dur + ivb.dur;
      if (totalMin <= 0) return;
      var gapMin = ivb.start - iva.end;
      if (gapMin < 0) gapMin = 0;
      var info = {
        id: gid, part1: a, part2: b, totalMin: totalMin, gapMin: gapMin, byDate: {}
      };
      info.byDate[a.date] = { part: 1, info: info, own: a, other: b };
      info.byDate[b.date] = { part: 2, info: info, own: b, other: a };
      out[gid] = info;
    });
    return out;
  }
  function splitInfoFor(date, months) {
    var source = months || pd.months;
    var doc = source[monthKeyOf(date)];
    var sh = doc && doc.days ? doc.days[date] : null;
    if (!sh || !sh.splitGroupId) return null;
    var groups = splitGroups(source);
    var info = groups[sh.splitGroupId];
    if (!info) return null;
    return info.byDate[date] || null;
  }
  function findSplitPartnerByGroup(groupId, excludeDate) {
    if (!groupId) return null;
    var found = null;
    Object.keys(pd.months).forEach(function (m) {
      var days = (pd.months[m] && pd.months[m].days) || {};
      Object.keys(days).forEach(function (dk) {
        if (dk === excludeDate) return;
        var sh = days[dk];
        if (sh && sh.kind === "shift" && sh.splitGroupId === groupId) found = { date: dk, shift: sh };
      });
    });
    return found;
  }
  function getDayShift(dateKey) {
    var doc = pd.months[monthKeyOf(dateKey)];
    return doc && doc.days ? (doc.days[dateKey] || null) : null;
  }
  function getShiftFrom(months, dateKey) {
    var doc = months && months[monthKeyOf(dateKey)];
    return doc && doc.days ? (doc.days[dateKey] || null) : null;
  }
  // Миграция старых разрывных смен: 2-я часть (start2/end2) выносится на D+1
  // отдельной карточкой с общим splitGroupId. D+1 при этом не остаётся пустой.
  function migrateLegacySplits(months) {
    var source = months || {};
    var changed = {};
    var keys = [];
    Object.keys(source).forEach(function (m) {
      var days = (source[m] && source[m].days) || {};
      Object.keys(days).forEach(function (dk) { keys.push({ month: m, date: dk }); });
    });
    keys.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    keys.forEach(function (item) {
      var m = item.month, dk = item.date;
      var days = source[m] && source[m].days;
      var sh = days ? days[dk] : null;
      if (!sh || sh.kind !== "shift") return;
      if (!sh.start2 || !sh.end2) return;
      var nextDate = addDaysKey(dk, 1);
      var nextMonth = monthKeyOf(nextDate);
      var nextDoc = source[nextMonth];
      if (nextDoc && nextDoc.days && nextDoc.days[nextDate]) return; // не затираем существующую запись
      if (!nextDoc) {
        nextDoc = {
          key: monthKeyId(ui.profileId, nextMonth), profileId: ui.profileId, month: nextMonth,
          days: {}, trash: [], normOverrideMin: null, updatedAt: Date.now()
        };
        source[nextMonth] = nextDoc;
      }
      if (!nextDoc.days) nextDoc.days = {};
      var now = Date.now();
      var gid = sh.splitGroupId || uid("sg");
      var p1 = normalizeShift(Object.assign({}, sh, {
        start2: "", end2: "", route2: "", startPlace2: "", endPlace2: "",
        splitGroupId: gid, updatedAt: now
      }), dk);
      var p2 = normalizeShift({
        id: uid("s"), date: nextDate, kind: "shift",
        route: sh.route2 || sh.route || "",
        reportTime: sh.start2, handoverTime: sh.end2,
        reportPlace: sh.startPlace2 || "", handoverPlace: sh.endPlace2 || "",
        confirmed: false, source: sh.source || "correction",
        imported: !!sh.imported, splitGroupId: gid, updatedAt: now
      }, nextDate);
      days[dk] = p1;
      nextDoc.days[nextDate] = p2;
      source[m].updatedAt = now;
      nextDoc.updatedAt = now;
      changed[m] = true;
      changed[nextMonth] = true;
    });
    return Object.keys(changed);
  }
  function migrateLoadedSplits() {
    var changed = migrateLegacySplits(pd.months);
    if (!changed.length) return Promise.resolve();
    var ops = { put: [] };
    changed.forEach(function (m) {
      if (pd.months[m]) ops.put.push({ store: "schedules", value: pd.months[m] });
    });
    return runWrite(ops);
  }
  // Очищает splitGroupId у записей, у которых нет валидной пары
  // (ровно две смены на соседних датах, вторая начинается после первой).
  function sanitizeSplitLinks(months) {
    var source = months || {};
    var groups = {};
    Object.keys(source).forEach(function (m) {
      var days = (source[m] && source[m].days) || {};
      Object.keys(days).forEach(function (dk) {
        var sh = days[dk];
        if (!sh || sh.kind !== "shift" || !sh.splitGroupId) return;
        if (sh.start2 && sh.end2) return;
        var gid = String(sh.splitGroupId);
        (groups[gid] || (groups[gid] = [])).push(dk);
      });
    });
    Object.keys(groups).forEach(function (gid) {
      var dates = groups[gid];
      var valid = dates.length === 2;
      if (valid) {
        dates.sort();
        if (addDaysKey(dates[0], 1) !== dates[1]) valid = false;
        else {
          var iva = shiftInterval(getShiftFrom(source, dates[0]));
          var ivb = shiftInterval(getShiftFrom(source, dates[1]));
          if (!iva || !ivb || ivb.start < iva.end) valid = false;
        }
      }
      if (valid) return;
      dates.forEach(function (dk) {
        var m = monthKeyOf(dk);
        var sh = source[m] && source[m].days ? source[m].days[dk] : null;
        if (sh) sh.splitGroupId = "";
      });
    });
    return months;
  }
  // Применяет санитизацию связей к набору изменяемых документов с учётом остальных месяцев.
  function sanitizeDocsAgainstBase(baseMonths, docs) {
    var view = {};
    Object.keys(baseMonths || {}).forEach(function (m) { if (baseMonths[m]) view[m] = clone(baseMonths[m]); });
    var changed = {};
    (docs || []).forEach(function (it) {
      if (it.doc) { view[it.month] = clone(it.doc); changed[it.month] = true; }
      else delete view[it.month];
    });
    sanitizeSplitLinks(view);
    var out = [];
    (docs || []).forEach(function (it) {
      if (it.doc) {
        if (view[it.month]) out.push({ month: it.month, doc: view[it.month] });
      } else out.push(it);
    });
    Object.keys(view).forEach(function (m) {
      if (changed[m]) return;
      var before = baseMonths && baseMonths[m];
      if (JSON.stringify(view[m]) !== JSON.stringify(before)) out.push({ month: m, doc: view[m] });
    });
    return out;
  }

  function computeRestMap(monthsOverride) {
    var source = monthsOverride || pd.months;
    var groups = splitGroups(source);
    var handled = {};
    var list = [];
    Object.keys(source).forEach(function (m) {
      var days = (source[m] && source[m].days) || {};
      Object.keys(days).forEach(function (dk) {
        var sh = days[dk];
        if (!sh || sh.kind !== "shift") return;
        if (sh.splitGroupId && groups[sh.splitGroupId]) {
          var g = groups[sh.splitGroupId];
          if (handled[g.id]) return;
          handled[g.id] = true;
          var iv1 = shiftInterval(g.part1.shift), iv2 = shiftInterval(g.part2.shift);
          if (!iv1 || !iv2) return;
          list.push({
            key: g.id, anchorDate: g.part1.date, endDate: g.part2.date,
            start: iv1.start, end: iv2.end, dur: g.totalMin,
            groupId: g.id, split: true
          });
          return;
        }
        var iv = shiftInterval(sh);
        if (!iv) return;
        list.push({
          key: dk, anchorDate: dk, endDate: dk,
          start: iv.start, end: iv.end, dur: iv.dur,
          groupId: "", split: false
        });
      });
    });
    list.sort(function (a, b) { return a.start - b.start || (a.endDate < b.endDate ? -1 : 1); });
    var map = {};
    for (var i = 0; i < list.length; i++) {
      var entry;
      if (i + 1 < list.length) {
        var gap = list[i + 1].start - list[i].end;
        if (gap < 0) gap = 0;
        entry = {
          nextDate: list[i + 1].anchorDate, gapMin: gap,
          violation: gap < REST_NORM_MIN,
          deficit: gap < REST_NORM_MIN ? (REST_NORM_MIN - gap) : 0,
          groupId: list[i].groupId, split: list[i].split,
          anchorDate: list[i].anchorDate, endDate: list[i].endDate,
          restStart: list[i].end, restEnd: list[i + 1].start
        };
      } else {
        entry = {
          nextDate: null, gapMin: null, violation: false, deficit: 0,
          groupId: list[i].groupId, split: list[i].split,
          anchorDate: list[i].anchorDate, endDate: list[i].endDate,
          restStart: list[i].end, restEnd: null
        };
      }
      map[list[i].endDate] = entry;
      if (list[i].anchorDate !== list[i].endDate) map[list[i].anchorDate] = entry;
    }
    return map;
  }
  function calcMonthSummary(month) {
    var doc = pd.months[month] || freshMonth(month);
    var days = doc.days || {};
    // Официальная норма по производственному календарю (без ОТ/Б/донорских).
    var officialNorm = calcNormMinutes(month, { days: {} }, ui.preHoliday);
    var autoNorm = calcNormMinutes(month, doc, ui.preHoliday);
    var manual = doc.normOverrideMin != null && isFinite(Number(doc.normOverrideMin));
    var normMin = manual ? Math.round(Number(doc.normOverrideMin)) : autoNorm.normMin;
    var workedMin = 0, nightMin = 0, shifts = 0, offDays = 0, preDays = 0, pendingShifts = 0;
    var vacDays = 0, sickDays = 0, donorDays = 0;
    Object.keys(days).forEach(function (dk) {
      var e = days[dk];
      if (!e) return;
      if (e.kind === "vacation") vacDays++;
      else if (e.kind === "sick") sickDays++;
      else if (e.kind === "donor") donorDays++;
    });
    var restMap = computeRestMap();
    var groups = splitGroups();
    var shiftKeys = {};
    var seenViolations = {};
    var violations = [];
    Object.keys(days).forEach(function (dk) {
      var sh = days[dk];
      if (!sh) return;
      if (sh.kind === "shift") {
        // Связанная разрывная смена считается одной сменой, даже если её части в разных месяцах.
        var shiftKey = (sh.splitGroupId && groups[sh.splitGroupId]) ? sh.splitGroupId : dk;
        if (!shiftKeys[shiftKey]) { shiftKeys[shiftKey] = true; shifts++; }
        // Каждая часть добавляет только свои интервалы — часы не задваиваются.
        shiftIntervals(sh).forEach(function (iv) {
          workedMin += iv.dur;
          nightMin += nightMinutes(iv.start, iv.end);
        });
        var rest = restMap[dk];
        if (rest && rest.violation) {
          // Нарушение отдыха после разрывной смены относится к месяцу окончания 2-й части.
          if (rest.split && monthKeyOf(rest.endDate) !== month) return;
          var vkey = rest.groupId || dk;
          if (!seenViolations[vkey]) {
            seenViolations[vkey] = true;
            violations.push({
              date: rest.endDate || dk, deficit: rest.deficit, gapMin: rest.gapMin,
              nextDate: rest.nextDate, groupId: rest.groupId || ""
            });
          }
        }
      } else {
        offDays++;
      }
    });
    violations.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var p = splitMonth(month);
    var dim = daysInMonth(p.y, p.m);
    for (var d = 1; d <= dim; d++) { if (isPreHoliday(p.y, p.m, d)) preDays++; }
    return {
      doc: doc, autoNorm: autoNorm, manualNorm: manual,
      officialNormMin: officialNorm.normMin, normMin: normMin,
      normReductionMin: Math.max(0, officialNorm.normMin - autoNorm.normMin),
      vacationDays: vacDays, sickDays: sickDays, donorDays: donorDays,
      workedMin: workedMin, nightMin: nightMin, deltaMin: workedMin - normMin,
      overworkMin: Math.max(0, workedMin - normMin), underworkMin: Math.max(0, normMin - workedMin),
      shifts: shifts, pendingShifts: pendingShifts, offDays: offDays, violations: violations,
      preDays: preDays, preReductionMin: ui.preHoliday ? preDays * 60 : 0
    };
  }
  function findNearestShift() {
    var t = todayKey();
    var list = [];
    Object.keys(pd.months).forEach(function (m) {
      var days = (pd.months[m] && pd.months[m].days) || {};
      Object.keys(days).forEach(function (dk) {
        if (dk < t) return;
        var sh = days[dk];
        if (!sh || sh.kind !== "shift") return;
        var iv = shiftInterval(sh);
        if (!iv) return;
        list.push({ shift: sh, start: iv.start });
      });
    });
    list.sort(function (a, b) { return a.start - b.start; });
    return list.length ? list[0].shift : null;
  }
  function countShifts(months) {
    var n = 0;
    Object.keys(months || {}).forEach(function (m) {
      var doc = months[m];
      if (!doc || !doc.days) return;
      Object.keys(doc.days).forEach(function (dk) {
        if (doc.days[dk] && doc.days[dk].kind === "shift") n++;
      });
    });
    return n;
  }

  /* ------------------------------------------------ разрывные смены */
  function splitMergeCandidate(prev, next) {
    if (!prev || !next) return null;
    if (prev.kind !== "shift" || next.kind !== "shift") return null;
    if (prev.start2 || prev.end2 || next.start2 || next.end2) return null;
    // Уже связанные смены (splitGroupId) повторно не связываем.
    if (prev.splitGroupId || next.splitGroupId) return null;
    if (addDaysKey(prev.date, 1) !== next.date) return null;
    var st1 = parseHM(prev.reportTime), en1 = parseHM(prev.handoverTime);
    var st2 = parseHM(next.reportTime), en2 = parseHM(next.handoverTime);
    if (st1 == null || en1 == null || st2 == null || en2 == null) return null;
    // Сдача вечером или ночью: 21:00–23:59 или 00:00–02:30
    if (!(en1 >= 21 * 60 || en1 <= 2 * 60 + 30)) return null;
    // Новая явка утром: 04:00–06:30
    if (st2 < 4 * 60 || st2 > 6 * 60 + 30) return null;
    var ivsPrev = shiftIntervals(prev);
    var ivsNext = shiftIntervals(next);
    if (!ivsPrev.length || !ivsNext.length) return null;
    var prevEnd = ivsPrev[ivsPrev.length - 1].end;
    var nextStart = dayStartAbs(next.date) + st2;
    var gap = nextStart - prevEnd;
    // Ночной отстой между сменами: от 2 до 6,5 часов
    if (gap < 120 || gap > 390) return null;
    var prevDur = 0, nextDur = 0;
    ivsPrev.forEach(function (iv) { prevDur += iv.dur; });
    ivsNext.forEach(function (iv) { nextDur += iv.dur; });
    // Суммарная длительность обеих частей <= 13 часов
    if (prevDur + nextDur > 780) return null;
    return { gapMin: gap, prevDur: prevDur, nextDur: nextDur, totalMin: prevDur + nextDur };
  }
  // Мягкое правило для утреннего хвоста из «Выбора смен»: явка через 2,5–6,5 ч после ночной сдачи.
  function tailMergeCandidate(prev, next) {
    if (!prev || !next) return null;
    if (prev.kind !== "shift" || next.kind !== "shift") return null;
    if (!isEveningOrNightShift(prev)) return null;
    if (prev.start2 || prev.end2 || next.start2 || next.end2) return null;
    if (prev.splitGroupId || next.splitGroupId) return null;
    if (addDaysKey(prev.date, 1) !== next.date) return null;
    var st2 = parseHM(next.reportTime), en2 = parseHM(next.handoverTime);
    if (st2 == null || en2 == null) return null;
    if (st2 >= 12 * 60) return null;
    var ivPrev = shiftIntervals(prev);
    if (!ivPrev.length) return null;
    var prevEnd = ivPrev[ivPrev.length - 1].end;
    var nextStart = dayStartAbs(next.date) + st2;
    var gap = nextStart - prevEnd;
    if (gap < 150 || gap > 390) return null;
    var prevDur = 0, nextDur = 0;
    ivPrev.forEach(function (iv) { prevDur += iv.dur; });
    var ivNext = shiftIntervals(next);
    ivNext.forEach(function (iv) { nextDur += iv.dur; });
    if (prevDur + nextDur > 780) return null;
    return { gapMin: gap, prevDur: prevDur, nextDur: nextDur, totalMin: prevDur + nextDur };
  }
  /* Связывание двух соседних смен в разрывную: обе даты остаются в календаре,
     записи получают общий splitGroupId. Часы/ночные считаются по каждой части
     отдельно и не задваиваются; отдых проверяется только после 2-й части. */
  function mergeSplitPure(months, prevDate, nextDate, nextOverride, opts) {
    var pm = monthKeyOf(prevDate), nm = monthKeyOf(nextDate);
    var prevDocSrc = months && months[pm];
    var nextDocSrc = months && months[nm];
    if (!prevDocSrc || !prevDocSrc.days) return { ok: false, error: "Нет смены на предыдущей дате" };
    var prev = prevDocSrc.days[prevDate] || null;
    var next = nextOverride || (nextDocSrc && nextDocSrc.days ? nextDocSrc.days[nextDate] : null);
    if (!prev || !next) return { ok: false, error: "Нет двух смен для объединения" };
    if (prev.kind !== "shift" || next.kind !== "shift") return { ok: false, error: "Объединять можно только рабочие смены" };
    if (prev.start2 || prev.end2 || next.start2 || next.end2) return { ok: false, error: "У смены уже есть 2-я часть" };
    if (prev.splitGroupId || next.splitGroupId) return { ok: false, error: "Смена уже входит в разрывную" };
    if (addDaysKey(prevDate, 1) !== nextDate) return { ok: false, error: "Смены должны стоять на соседних днях" };
    var nextNorm = normalizeShift(Object.assign({}, next, { date: nextDate }), nextDate);
    // Проверка условий объединения идёт по исходным записям без splitGroupId.
    var cand = splitMergeCandidate(prev, nextNorm);
    if (!cand && opts && opts.allowTail) cand = tailMergeCandidate(prev, nextNorm);
    if (!cand) return { ok: false, error: "Смены не подходят для объединения в разрывную" };
    var now = Date.now();
    var gid = uid("sg");
    var p1 = normalizeShift(Object.assign({}, prev, {
      splitGroupId: gid, confirmed: false, source: "correction", updatedAt: now
    }), prevDate);
    var p2 = normalizeShift(Object.assign({}, nextNorm, {
      splitGroupId: gid, confirmed: false, source: "correction", updatedAt: now
    }), nextDate);
    var prevDoc = clone(prevDocSrc);
    var nextDoc = pm === nm ? prevDoc : (nextDocSrc ? clone(nextDocSrc) : freshMonth(nm));
    if (!prevDoc.days) prevDoc.days = {};
    if (!nextDoc.days) nextDoc.days = {};
    prevDoc.days[prevDate] = p1;
    nextDoc.days[nextDate] = p2;
    prevDoc.updatedAt = now;
    if (nextDoc !== prevDoc) nextDoc.updatedAt = now;
    var comment = "Связано: " + fmtDayMonth(prevDate) + " " + (prev.reportTime || "—") + "–" + (prev.handoverTime || "—") +
      " + " + fmtDayMonth(nextDate) + " " + (next.reportTime || "—") + "–" + (next.handoverTime || "—") +
      " → разрывная смена (обе даты сохранены)";
    var entry = makeJournal(prevDate, "edit_time", "Объединение смены", "violet", comment,
      snapShift(prev), snapShift(p1),
      { splitLink: "link", groupId: gid, part1Date: prevDate, part2Date: nextDate });
    var docs = [{ month: pm, doc: prevDoc }];
    if (nextDoc !== prevDoc) docs.push({ month: nm, doc: nextDoc });
    return {
      ok: true, docs: docs, entry: entry, comment: comment, gapMin: cand.gapMin,
      groupId: gid, part1: p1, part2: p2
    };
  }
  function fmtDayMonth(key) {
    var p = splitDate(key);
    return pad2(p.d) + "." + pad2(p.m);
  }
  function splitMarkText(group, part) {
    if (!group || !group.part1 || !group.part2) return "";
    if (part === 2) return "Разрывная смена (часть 2 от " + fmtDayMonth(group.part1.date) + ")";
    return "Разрывная смена (часть 1, продолжение " + fmtDayMonth(group.part2.date) + ")";
  }
  function splitLinkText(group) {
    if (!group || !group.part1 || !group.part2) return "";
    var g1 = group.part1, g2 = group.part2;
    return "Часть 1: " + fmtDayMonth(g1.date) + " " + (g1.shift.reportTime || "—") + "–" + (g1.shift.handoverTime || "—") +
      " • Часть 2: " + fmtDayMonth(g2.date) + " " + (g2.shift.reportTime || "—") + "–" + (g2.shift.handoverTime || "—") +
      " • Всего за смену: " + fmtHM(group.totalMin);
  }
  function mergeSplitNow(prevDate, nextDate, nextOverride, opts) {
    var res = mergeSplitPure(pd.months, prevDate, nextDate, nextOverride, opts);
    if (!res.ok) { notify(res.error || "Не удалось объединить смены", true); return; }
    commitAction({
      label: "Объединение смен",
      monthDocs: res.docs,
      journalEntries: [res.entry]
    }).then(function (ok) {
      if (ok) {
        ui.modal = null;
        ui.selectedDate = prevDate;
        ui.status = "Смены связаны в разрывную (обе даты сохранены)";
        ui.toast = {
          text: "Связана разрывная смена (" + fmtDayMonth(prevDate) + " + " + fmtDayMonth(nextDate) + ")",
          unlinkDate: nextDate
        };
        renderInto();
        notify(ui.status, false);
      }
    });
  }
  /* Разрыв связи: обе даты и обе смены остаются, splitGroupId очищается. */
  function unlinkSplitPure(months, date) {
    var info = splitInfoFor(date, months);
    if (!info) return { ok: false, error: "Связь разрывной смены не найдена" };
    var g = info.info;
    var d1 = g.part1.date, d2 = g.part2.date;
    var m1 = monthKeyOf(d1), m2 = monthKeyOf(d2);
    var src1 = months && months[m1], src2 = months && months[m2];
    if (!src1 || !src1.days || !src2 || !src2.days) return { ok: false, error: "Не найдены записи разрывной смены" };
    var now = Date.now();
    var doc1 = clone(src1);
    var doc2 = m1 === m2 ? doc1 : clone(src2);
    var old1 = doc1.days[d1], old2 = doc2.days[d2];
    if (!old1 || !old2) return { ok: false, error: "Не найдены записи разрывной смены" };
    var s1 = normalizeShift(Object.assign({}, old1, { splitGroupId: "", updatedAt: now }), d1);
    var s2 = normalizeShift(Object.assign({}, old2, { splitGroupId: "", updatedAt: now }), d2);
    doc1.days[d1] = s1;
    doc2.days[d2] = s2;
    doc1.updatedAt = now;
    if (doc2 !== doc1) doc2.updatedAt = now;
    var comment = "Разделена разрывная смена: " + fmtDayMonth(d1) + " " + (s1.reportTime || "—") + "–" + (s1.handoverTime || "—") +
      " и " + fmtDayMonth(d2) + " " + (s2.reportTime || "—") + "–" + (s2.handoverTime || "—") + " → две отдельные смены";
    var entry = makeJournal(d1, "edit_time", "Разделение связи", "amber", comment,
      snapShift(old1), snapShift(s1),
      { splitLink: "unlink", groupId: g.id, part1Date: d1, part2Date: d2 });
    var docs = [{ month: m1, doc: doc1 }];
    if (doc2 !== doc1) docs.push({ month: m2, doc: doc2 });
    return {
      ok: true, docs: docs, entry: entry, comment: comment, groupId: g.id,
      part1Date: d1, part2Date: d2, part1: s1, part2: s2
    };
  }
  function unlinkSplitNow(date) {
    ui.toast = null;
    var res = unlinkSplitPure(pd.months, date);
    if (!res.ok) { notify(res.error || "Не удалось разделить связь", true); return; }
    commitAction({
      label: "Разделение связи", monthDocs: res.docs, journalEntries: [res.entry]
    }).then(function (ok) {
      if (ok) {
        ui.modal = null;
        ui.selectedDate = date;
        ui.status = "Связь разрывной смены разделена";
        renderInto();
        notify(ui.status, false);
      }
    });
  }

  /* ------------------------------------------------ изменения */
  function confirmShift(date) {
    var month = monthKeyOf(date);
    var doc = getDoc(month);
    var sh = doc.days[date];
    if (!sh) return;
    sh.confirmed = true;
    sh.updatedAt = Date.now();
    doc.updatedAt = Date.now();
    commitAction({ label: "Подтверждение смены", monthDocs: [{ month: month, doc: doc }] }).then(function (ok) {
      if (ok) { ui.status = "Смена подтверждена"; renderInto(); }
    });
  }

  function modalSaveEdit() {
    var m = ui.modal;
    if (!m || m.type !== "edit") return;
    ui.toast = null;
    var date = m.date;
    var kind = qval("schEditKind") || "shift";
    var route = qval("schEditRoute");
    var rt = qval("schEditReportTime");
    var ht = qval("schEditHandoverTime");
    var rp = qval("schEditReportPlace");
    var hp = qval("schEditHandoverPlace");
    var start2 = qval("schEditStart2");
    var end2 = qval("schEditEnd2");
    var startPlace2 = qval("schEditStartPlace2");
    var endPlace2 = qval("schEditEndPlace2");
    var route2 = qval("schEditRoute2");
    if (kind === "shift" && (parseHM(rt) == null || parseHM(ht) == null)) {
      notify("Укажите время явки и сдачи в формате ЧЧ:ММ", true);
      return;
    }
    if (kind === "shift" && (start2 || end2) && (parseHM(start2) == null || parseHM(end2) == null)) {
      notify("Укажите начало и конец 2-й части смены в формате ЧЧ:ММ", true);
      return;
    }
    var month = monthKeyOf(date);
    var doc = getDoc(month);
    var old = doc.days[date] || null;
    var sh = normalizeShift({
      id: old ? old.id : null, date: date, kind: kind, route: route,
      reportTime: rt, handoverTime: ht, reportPlace: rp, handoverPlace: hp,
      route2: route2, start2: start2, startPlace2: startPlace2, end2: end2, endPlace2: endPlace2,
      confirmed: old ? !!old.confirmed : false,
      source: old ? "correction" : "manual",
      imported: old ? !!old.imported : false, updatedAt: Date.now(),
      splitGroupId: old ? (old.splitGroupId || "") : ""
    }, date);
    // Если смена стыкуется с вечерней сменой предыдущего дня — предлагаем объединить в разрывную
    // Опция формы: сохранить изменённые маршрут/время/места в личный справочник.
    var saveRouteChk = document.getElementById("schEditSaveRoute");
    if (saveRouteChk && saveRouteChk.checked && kind === "shift" && String(route || "").trim()) {
      var rap = routesApi();
      if (rap) {
        var rcat = (m.picker && m.picker.cat) || presetCategoryForDate(date);
        var rcode = String(route).trim();
        var existsInCat = false;
        (presetCategory(rcat).routes || []).forEach(function (r0) { if (r0.code === rcode) existsInCat = true; });
        if (existsInCat) {
          var rres = rap.updateRoute(rcat, rcode, { start: rt, startPlace: rp, end: ht, endPlace: hp });
          if (rres && rres.ok) {
            ui.status = rres.modified ? "Маршрут сохранён в личном справочнике" : "Изменение маршрута сохранено";
          } else if (rres && rres.error) {
            notify(rres.error, true);
          }
        }
      }
    }
    if (kind === "shift") {
      var prevDate = addDaysKey(date, -1);
      var prevDocSrc = pd.months[monthKeyOf(prevDate)];
      var prevShift = prevDocSrc && prevDocSrc.days ? prevDocSrc.days[prevDate] : null;
      var strictCand = prevShift ? splitMergeCandidate(prevShift, sh) : null;
      var tailCand = (!strictCand && prevShift) ? tailMergeCandidate(prevShift, sh) : null;
      if (strictCand || tailCand) {
        // Связывание происходит автоматически, без большого модального окна.
        mergeSplitNow(prevDate, date, sh, { allowTail: !strictCand });
        return;
      }
    }
    saveShiftNow(date, sh);
  }

  function saveLegacySplitNow(date, sh, old, month, doc) {
    var nextDate = addDaysKey(date, 1);
    var view = clone(pd.months);
    if (!view[month]) view[month] = clone(doc);
    if (!view[month].days) view[month].days = {};
    view[month].days[date] = sh;
    migrateLegacySplits(view);
    var changed = [];
    Object.keys(view).forEach(function (m) {
      if (JSON.stringify(view[m]) !== JSON.stringify(pd.months[m])) changed.push(m);
    });
    var monthDocs = sanitizeDocsAgainstBase(pd.months, changed.map(function (m) { return { month: m, doc: view[m] }; }));
    var entries = [];
    if (!old) {
      entries.push(makeJournal(date, "add", "Добавление смены", "green",
        "Добавлено: разрывная смена · " + (sh.route || "") + " (ч.1 " + fmtDayMonth(date) + ", ч.2 " + fmtDayMonth(nextDate) + ")",
        null, snapShift(view[month].days[date])));
    } else {
      entries.push(makeJournal(date, "edit_time", "Правка смены", "amber",
        "Разрывная смена разложена на две даты: " + fmtDayMonth(date) + " и " + fmtDayMonth(nextDate),
        snapShift(old), snapShift(view[month].days[date])));
    }
    commitAction({
      label: old ? "Правка смены" : "Добавление смены",
      monthDocs: monthDocs, journalEntries: entries
    }).then(function (ok) {
      if (ok) {
        ui.modal = null;
        ui.selectedDate = date;
        ui.status = old ? "Смена изменена" : "Смена добавлена";
        renderInto();
      }
    });
  }

  function saveShiftNow(date, sh) {
    ui.toast = null;
    var month = monthKeyOf(date);
    var doc = getDoc(month);
    var old = doc.days[date] || null;
    // Новая разрывная смена со 2-й частью сразу раскладывается на две даты D и D+1.
    if (sh.kind === "shift" && sh.start2 && sh.end2 && !getDayShift(addDaysKey(date, 1))) {
      saveLegacySplitNow(date, sh, old, month, doc);
      return;
    }
    // Правка одной части разрывной смены сохраняет связь, если запись остаётся сменой.
    if (old && old.splitGroupId && sh.kind === "shift" && !sh.start2 && !sh.end2 && !sh.splitGroupId) {
      sh = normalizeShift(Object.assign({}, sh, { splitGroupId: old.splitGroupId }), date);
    }
    doc.days[date] = sh;
    doc.updatedAt = Date.now();
    // Если правка разрушила связь (тип дня, неверные части и т.п.), вторая часть теряет splitGroupId.
    var monthDocs = sanitizeDocsAgainstBase(pd.months, [{ month: month, doc: doc }]);
    var finalDoc = doc;
    for (var mi = 0; mi < monthDocs.length; mi++) {
      if (monthDocs[mi].month === month && monthDocs[mi].doc) finalDoc = monthDocs[mi].doc;
    }
    var finalSh = (finalDoc.days && finalDoc.days[date]) || sh;
    var kind = finalSh.kind;
    var route = finalSh.route;
    var entries = [];
    if (!old) {
      entries.push(makeJournal(date, "add", "Добавление смены", "green",
        "Добавлено: " + kindLabel(kind) + (route ? " · " + route : ""), null, snapShift(finalSh)));
    } else {
      var changes = [];
      if ((old.route || "") !== (finalSh.route || "")) changes.push("маршрут");
      if ((old.reportTime || "") !== (finalSh.reportTime || "") || (old.handoverTime || "") !== (finalSh.handoverTime || "")) changes.push("время");
      if ((old.reportPlace || "") !== (finalSh.reportPlace || "") || (old.handoverPlace || "") !== (finalSh.handoverPlace || "")) changes.push("место");
      if ((old.kind || "") !== (finalSh.kind || "")) changes.push("тип дня");
      if ((old.start2 || "") !== (finalSh.start2 || "") || (old.end2 || "") !== (finalSh.end2 || "") ||
          (old.startPlace2 || "") !== (finalSh.startPlace2 || "") || (old.endPlace2 || "") !== (finalSh.endPlace2 || "") ||
          (old.route2 || "") !== (finalSh.route2 || "")) changes.push("2-я часть");
      if ((old.splitGroupId || "") !== (finalSh.splitGroupId || "")) changes.push("связь разрывной смены");
      if (changes.length) {
        var type = "edit_time", badge = "Правка времени", color = "amber";
        if (finalSh.imported && old.imported) { type = "import_edit"; badge = "Правка импорта"; }
        else if (changes.length > 1) { type = "edit_time"; badge = "Правка смены"; }
        else if (changes[0] === "маршрут") { type = "edit_route"; badge = "Правка маршрута"; }
        else if (changes[0] === "место") { type = "edit_place"; badge = "Правка места"; }
        entries.push(makeJournal(date, type, badge, color,
          "Изменено: " + changes.join(", "), snapShift(old), snapShift(finalSh)));
      }
    }
    commitAction({
      label: old ? "Правка смены" : "Добавление смены",
      monthDocs: monthDocs,
      journalEntries: entries
    }).then(function (ok) {
      if (ok) {
        ui.modal = null;
        ui.selectedDate = date;
        ui.status = old ? "Смена изменена" : "Смена добавлена";
        renderInto();
      }
    });
  }

  function deleteShift(date) {
    var month = monthKeyOf(date);
    var doc = getDoc(month);
    var sh = doc.days[date];
    if (!sh) return;
    var wasLinked = !!(sh.splitGroupId && splitInfoFor(date));
    var confirmText = "Удалить запись на " + fmtDateFull(date) + "? Её можно будет восстановить.";
    if (wasLinked) {
      confirmText = "Запись на " + fmtDateFull(date) + " — часть разрывной смены. Удалить только эту часть? " +
        "Связь будет разорвана, вторая часть останется в календаре.";
    }
    if (!window.confirm(confirmText)) return;
    if (!Array.isArray(doc.trash)) doc.trash = [];
    doc.trash.push({ id: sh.id, deletedAt: Date.now(), shift: clone(sh) });
    delete doc.days[date];
    doc.updatedAt = Date.now();
    // Вторая часть разрывной смены остаётся, но без одиночного splitGroupId.
    var monthDocs = sanitizeDocsAgainstBase(pd.months, [{ month: month, doc: doc }]);
    var entry = makeJournal(date, "delete", "Удаление смены", "red",
      "Удалено: " + kindLabel(sh.kind) + (sh.route ? " · " + sh.route : "") + (wasLinked ? " (часть разрывной смены, связь разорвана)" : ""),
      snapShift(sh), null);
    commitAction({
      label: "Удаление смены", monthDocs: monthDocs, journalEntries: [entry]
    }).then(function (ok) {
      if (ok) { ui.status = "Смена удалена"; renderInto(); }
    });
  }

  function restoreTrashFromDoc(doc, month) {
    if (!doc || !Array.isArray(doc.trash)) return null;
    for (var i = doc.trash.length - 1; i >= 0; i--) {
      var t = doc.trash[i];
      if (t && t.shift && monthKeyOf(t.shift.date) === month) {
        doc.trash.splice(i, 1);
        return t;
      }
    }
    return null;
  }
  function restoreTrash(date) {
    var month = monthKeyOf(date);
    var doc = getDoc(month);
    var item = restoreTrashFromDoc(doc, month);
    if (!item) return;
    var sh = normalizeShift(item.shift, item.shift.date);
    if (doc.days[sh.date]) {
      notify("На эту дату уже есть запись", true);
      return;
    }
    sh.source = "correction";
    sh.confirmed = false;
    sh.updatedAt = Date.now();
    doc.days[sh.date] = sh;
    doc.updatedAt = Date.now();
    // Восстановленная запись могла когда-то быть частью разрывной смены:
    // связь сохраняется только если вторая часть всё ещё существует и валидна.
    var monthDocs = sanitizeDocsAgainstBase(pd.months, [{ month: month, doc: doc }]);
    var finalDoc = doc;
    for (var mi = 0; mi < monthDocs.length; mi++) {
      if (monthDocs[mi].month === month && monthDocs[mi].doc) finalDoc = monthDocs[mi].doc;
    }
    var finalSh = (finalDoc.days && finalDoc.days[sh.date]) || sh;
    var entry = makeJournal(sh.date, "restore", "Восстановление смены", "green",
      "Восстановлено: " + kindLabel(finalSh.kind) + (finalSh.route ? " · " + finalSh.route : ""), null, snapShift(finalSh));
    commitAction({
      label: "Восстановление смены", monthDocs: monthDocs, journalEntries: [entry]
    }).then(function (ok) {
      if (ok) { ui.selectedDate = sh.date; ui.status = "Смена восстановлена"; renderInto(); }
    });
  }

  function swapShiftsPure(months, from, to, mode) {
    var fromMonth = monthKeyOf(from), toMonth = monthKeyOf(to);
    if (!months[fromMonth]) return { ok: false, error: "На исходной дате нет записи" };
    var docA = clone(months[fromMonth]);
    var docB = fromMonth === toMonth ? docA : (months[toMonth] ? clone(months[toMonth]) : freshMonth(toMonth));
    if (!docA.days) docA.days = {};
    if (!docB.days) docB.days = {};
    var shA = docA.days[from] || null;
    var shB = docB.days[to] || null;
    if (!shA) return { ok: false, error: "На исходной дате нет записи" };
    var entries = [], label = "", docs = [];
    var now = Date.now();
    if (mode === "swap") {
      if (!shB) return { ok: false, error: "На выбранной дате нет смены для обмена" };
      var newA = normalizeShift(Object.assign({}, shB, {
        id: shA.id, date: from, source: "swap", confirmed: false, updatedAt: now
      }), from);
      var newB = normalizeShift(Object.assign({}, shA, {
        id: shB.id, date: to, source: "swap", confirmed: false, updatedAt: now
      }), to);
      docA.days[from] = newA;
      docB.days[to] = newB;
      label = "Обмен сменами";
      entries.push(makeJournal(from, "swap", "Обмен сменами", "violet",
        "Обмен: " + fmtDateFull(from) + " ↔ " + fmtDateFull(to),
        { your: snapShift(shA), new: snapShift(shB) },
        { your: snapShift(newA), new: snapShift(newB) },
        { yourBefore: snapShift(shA), newBefore: snapShift(shB), yourAfter: snapShift(newA), newAfter: snapShift(newB) }));
    } else {
      if (shB) return { ok: false, error: "На выбранной дате уже есть запись. Используйте обмен." };
      var moved = normalizeShift(Object.assign({}, shA, {
        date: to, source: "correction", confirmed: false, updatedAt: now
      }), to);
      delete docA.days[from];
      docB.days[to] = moved;
      label = "Перенос смены";
      entries.push(makeJournal(from, "move", "Перенос смены", "blue",
        "Перенос: " + fmtDateFull(from) + " → " + fmtDateFull(to),
        snapShift(shA), snapShift(moved)));
    }
    docA.updatedAt = now; docB.updatedAt = now;
    if (fromMonth === toMonth) docs = [{ month: fromMonth, doc: docA }];
    else docs = [{ month: fromMonth, doc: docA }, { month: toMonth, doc: docB }];
    // Обмен/перенос мог сдвинуть одну из частей разрывной смены — невалидные связи снимаются.
    docs = sanitizeDocsAgainstBase(months, docs);
    return { ok: true, label: label, docs: docs, entries: entries };
  }

  function modalSaveSwap() {
    var m = ui.modal;
    if (!m || m.type !== "swap") return;
    var from = m.date;
    var to = qval("schSwapDate");
    var mode = qval("schSwapMode") || "swap";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) { notify("Выберите дату", true); return; }
    if (to === from) { notify("Выберите другую дату", true); return; }
    var res = swapShiftsPure(pd.months, from, to, mode);
    if (!res.ok) { notify(res.error, true); return; }
    commitAction({
      label: res.label, monthDocs: res.docs, journalEntries: res.entries,
      backupReason: mode === "swap" ? "Перед обменом сменами" : ""
    }).then(function (ok) {
      if (ok) {
        ui.modal = null;
        ui.selectedDate = from;
        ui.status = res.label + " выполнено";
        renderInto();
      }
    });
  }

  function modalSaveNorm() {
    var m = ui.modal;
    if (!m || m.type !== "norm") return;
    var month = m.month;
    var doc = getDoc(month);
    var hRaw = qval("schNormHours");
    var mRaw = qval("schNormMins");
    var h = parseInt(hRaw, 10), mi = parseInt(mRaw, 10);
    if (!isFinite(h) || h < 0 || !isFinite(mi) || mi < 0 || mi > 59) {
      notify("Укажите норму: часы 0–744, минуты 0–59", true);
      return;
    }
    doc.normOverrideMin = h * 60 + mi;
    doc.updatedAt = Date.now();
    commitAction({ label: "Ручная правка нормы", monthDocs: [{ month: month, doc: doc }] }).then(function (ok) {
      if (ok) { ui.modal = null; ui.status = "Норма месяца изменена"; renderInto(); }
    });
  }

  function resetNormAuto(month) {
    var doc = getDoc(month);
    doc.normOverrideMin = null;
    doc.updatedAt = Date.now();
    commitAction({ label: "Сброс нормы к авторасчёту", monthDocs: [{ month: month, doc: doc }] }).then(function (ok) {
      if (ok) { ui.modal = null; ui.status = "Норма считается автоматически"; renderInto(); }
    });
  }

  /* ------------------------------------------- экспорт / импорт / ICS */
  function downloadFile(filename, content, mime) {
    try {
      var blob = new Blob([content], { type: mime || "application/json;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        try { document.body.removeChild(a); } catch (e) { }
        try { URL.revokeObjectURL(url); } catch (e2) { }
      }, 600);
    } catch (e) {
      notify("Не удалось сохранить файл: " + (e && e.message ? e.message : e), true);
    }
  }

  function exportJSON() {
    var payload = {
      app: "metro81717",
      kind: "schedule-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      profileId: ui.profileId,
      routePresets: routeStoreSnapshot(),
      months: clone(pd.months)
    };
    downloadFile("metro81717-grafik-" + todayKey() + ".json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    ui.status = "Экспорт JSON сохранён";
    renderInto();
  }

  function validateImport(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Корень JSON должен быть объектом");
    if (obj.app && obj.app !== "metro81717") throw new Error("Файл принадлежит другому приложению");
    if (obj.kind && obj.kind !== "schedule-export") throw new Error("Неизвестный тип файла");
    if (!obj.months || typeof obj.months !== "object" || Array.isArray(obj.months)) throw new Error("В файле нет объекта months");
    var out = {};
    Object.keys(obj.months).forEach(function (m) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new Error("Неверный ключ месяца: " + m);
      var src = obj.months[m];
      if (!src || typeof src !== "object" || Array.isArray(src)) throw new Error("Повреждён месяц " + m);
      var days = {};
      var srcDays = (src.days && typeof src.days === "object") ? src.days : {};
      Object.keys(srcDays).forEach(function (dk) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dk) || monthKeyOf(dk) !== m) throw new Error("Неверная дата " + dk);
        var sh = srcDays[dk];
        if (!sh || typeof sh !== "object") throw new Error("Повреждена запись " + dk);
        var norm = normalizeShift(sh, dk);
        norm.date = dk;
        norm.imported = true;
        if (norm.source === "manual") norm.source = "import";
        days[dk] = norm;
      });
      var trash = [];
      if (Array.isArray(src.trash)) {
        src.trash.forEach(function (t) {
          if (!t || !t.shift || !/^\d{4}-\d{2}-\d{2}$/.test(t.shift.date || "")) return;
          trash.push({
            id: String(t.id || t.shift.id || uid("d")),
            deletedAt: Number(t.deletedAt) || Date.now(),
            shift: normalizeShift(t.shift, t.shift.date)
          });
        });
      }
      var override = null;
      if (src.normOverrideMin != null) {
        var n = Number(src.normOverrideMin);
        if (isFinite(n) && n >= 0 && n <= 44640) override = Math.round(n);
      }
      out[m] = {
        key: "", profileId: ui.profileId, month: m, days: days, trash: trash,
        normOverrideMin: override, updatedAt: Date.now()
      };
    });
    // Связи разрывных смен сохраняются, только если обе части есть в импорте и стоят на соседних датах.
    sanitizeSplitLinks(out);
    return out;
  }

  function handleImportFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      importJsonText(String(reader.result || ""));
    };
    reader.onerror = function () { notify("Не удалось прочитать файл", true); };
    reader.readAsText(file, "utf-8");
  }

  function importJsonText(text) {
    var obj;
    try { obj = JSON.parse(text); }
    catch (e) { notify("Ошибка JSON: " + e.message, true); return; }
    var imported;
    try { imported = validateImport(obj); }
    catch (e) { notify("Проверка целостности не пройдена: " + e.message, true); return; }
    if (!window.confirm("Импорт заменит графики и журнал текущего профиля. Продолжить?")) return;
    var pendingRouteStore = obj.routePresets || null;
    var now = Date.now();
    var docs = {};
    Object.keys(imported).forEach(function (m) {
      var d = imported[m];
      d.profileId = ui.profileId;
      d.key = monthKeyId(ui.profileId, m);
      d.month = m;
      d.updatedAt = now;
      docs[m] = d;
    });
    Object.keys(pd.months).forEach(function (m) { if (!docs[m]) docs[m] = null; });
    var monthDocs = Object.keys(docs).map(function (m) { return { month: m, doc: docs[m] }; });
    var beforeCount = countShifts(pd.months);
    var afterCount = countShifts(docs);
    var entry = makeJournal(todayKey(), "import", "Импорт графика", "teal",
      "Импортировано месяцев: " + Object.keys(imported).length + " · смен: " + afterCount + " (было: " + beforeCount + ")",
      { months: Object.keys(pd.months).length, shifts: beforeCount },
      { months: Object.keys(imported).length, shifts: afterCount }, null, ui.month);
    commitAction({
      label: "Импорт графика", monthDocs: monthDocs, journalEntries: [entry],
      backupReason: "Перед импортом JSON"
    }).then(function (ok) {
      if (ok) {
        if (pendingRouteStore) routeStoreRestore(pendingRouteStore);
        ui.status = "Импорт выполнен";
        renderInto();
        notify(ui.status, false);
      }
    });
  }

  function absToICS(absMin) {
    var d = new Date(absMin * 60000);
    return d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) +
      "T" + pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + "00";
  }
  function icsEscape(s) {
    return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  }
  function exportICS(date) {
    var sh = (pd.months[monthKeyOf(date)] && pd.months[monthKeyOf(date)].days && pd.months[monthKeyOf(date)].days[date]);
    if (!sh || sh.kind !== "shift") { notify("Нет смены для экспорта в календарь", true); return; }
    var iv = shiftInterval(sh);
    if (!iv) { notify("У смены не указано время", true); return; }
    var stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    var summary = "Смена" + (sh.route ? " · " + sh.route : "");
    var location = sh.reportPlace ? ("Явка: " + sh.reportPlace) : "";
    var desc = "Явка: " + (sh.reportTime || "—") + (sh.reportPlace ? " (" + sh.reportPlace + ")" : "") +
      " · Сдача: " + (sh.handoverTime || "—") + (sh.handoverPlace ? " (" + sh.handoverPlace + ")" : "");
    var lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Metro 81-717//Schedule//RU", "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT", "UID:" + sh.id + "@metro81717", "DTSTAMP:" + stamp,
      "DTSTART:" + absToICS(iv.start), "DTEND:" + absToICS(iv.end),
      "SUMMARY:" + icsEscape(summary), "LOCATION:" + icsEscape(location), "DESCRIPTION:" + icsEscape(desc),
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT1H30M", "DESCRIPTION:" + icsEscape("Напоминание о смене за 1,5 ч"), "END:VALARM",
      "END:VEVENT", "END:VCALENDAR"
    ];
    downloadFile("smena-" + date + ".ics", lines.join("\r\n"), "text/calendar;charset=utf-8");
    ui.status = "Файл .ics сохранён (напоминание за 1,5 ч)";
    renderInto();
  }

  function shiftToText(sh) {
    if (!sh) return "";
    var parts = [fmtDateFull(sh.date), kindLabel(sh.kind)];
    if (sh.route) parts.push("Маршрут: " + sh.route);
    if (sh.kind === "shift") {
      parts.push("Явка: " + (sh.reportTime || "—") + (sh.reportPlace ? " (" + sh.reportPlace + ")" : ""));
      parts.push("Сдача: " + (sh.handoverTime || "—") + (sh.handoverPlace ? " (" + sh.handoverPlace + ")" : ""));
      parts.push("Продолжительность: " + fmtText(sh.durationMin));
    }
    return parts.join("\n");
  }
  function copyShift(date) {
    var sh = pd.months[monthKeyOf(date)] && pd.months[monthKeyOf(date)].days && pd.months[monthKeyOf(date)].days[date];
    if (!sh) return;
    var text = shiftToText(sh);
    function done() { notify("Смена скопирована", false); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
    } else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    try {
      var area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      document.body.removeChild(area);
      done();
    } catch (e) { notify("Не удалось скопировать", true); }
  }

  function restoreBackup(id) {
    var b = null;
    for (var i = 0; i < pd.backups.length; i++) if (pd.backups[i].id === id) b = pd.backups[i];
    if (!b || !b.snapshot) return;
    if (!window.confirm("Восстановить резервную копию от " + fmtStamp(b.ts) + "? Текущие графики и журнал профиля будут заменены.")) return;
    var snap = b.snapshot;
    var months = clone(snap.months || {});
    sanitizeSplitLinks(months);
    if (snap.routePresets) routeStoreRestore(snap.routePresets);
    var journal = snap.journal || [];
    var ops = { put: [], del: [] };
    Object.keys(pd.months).forEach(function (m) { ops.del.push({ store: "schedules", key: monthKeyId(ui.profileId, m) }); });
    pd.journal.forEach(function (j) { ops.del.push({ store: "journal", key: j.id }); });
    Object.keys(months).forEach(function (m) { ops.put.push({ store: "schedules", value: months[m] }); });
    journal.forEach(function (j) { ops.put.push({ store: "journal", value: j }); });
    runWrite(ops).then(function () {
      pd.months = clone(months);
      pd.journal = clone(journal);
      pd.journal.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      ui.undo[ui.profileId] = [];
      ui.redo[ui.profileId] = [];
      ui.modal = null;
      ui.status = "Резервная копия восстановлена";
      renderInto();
      notify(ui.status, false);
    }).catch(handleError);
  }

  /* ------------------------------------------------ профили */
  function doSwitchProfile(id) {
    ui.profileId = id;
    saveUISettings();
    return loadProfileData(id).then(function () {
      ui.modal = null;
      ui.selectedDate = null;
      ui.status = "Профиль: " + profileName(id);
      renderInto();
      notify(ui.status, false);
    }).catch(handleError);
  }
  function profileSwitchClick(id) {
    var p = null;
    for (var i = 0; i < profilesList.length; i++) if (profilesList[i].id === id) p = profilesList[i];
    if (!p) return;
    if (id === ui.profileId) { ui.modal = null; renderInto(); return; }
    if (p.isBase || !p.pinHash) { doSwitchProfile(id); return; }
    ui.modal = { type: "profiles", targetId: id, error: "" };
    renderInto();
  }
  function submitProfilePin() {
    var m = ui.modal;
    if (!m || m.type !== "profiles" || !m.targetId) return;
    var p = null;
    for (var i = 0; i < profilesList.length; i++) if (profilesList[i].id === m.targetId) p = profilesList[i];
    if (!p) return;
    var pin = qval("schProfilePin").trim();
    sha256Hex((p.pinSalt || "") + ":" + pin).then(function (hash) {
      if (hash !== p.pinHash) {
        ui.modal = { type: "profiles", targetId: m.targetId, error: "Неверный PIN" };
        renderInto();
        return;
      }
      doSwitchProfile(p.id);
    }).catch(function (e) { notify("Ошибка проверки PIN: " + e.message, true); });
  }
  function createProfile() {
    var name = qval("schProfileName").trim();
    var pin = qval("schProfilePinNew").trim();
    if (!name) { ui.modal = { type: "profiles", targetId: null, error: "Укажите название профиля" }; renderInto(); return; }
    if (!/^\d{4,8}$/.test(pin)) { ui.modal = { type: "profiles", targetId: null, error: "PIN — от 4 до 8 цифр" }; renderInto(); return; }
    var salt = randomSaltHex();
    sha256Hex(salt + ":" + pin).then(function (hash) {
      var p = {
        id: uid("p"), name: name.slice(0, 40), pinSalt: salt, pinHash: hash,
        isBase: false, createdAt: Date.now()
      };
      return runWrite({ put: [{ store: "profiles", value: p }] }).then(function () {
        profilesList.push(p);
        ui.modal = { type: "profiles", targetId: null, error: "" };
        renderInto();
        notify("Профиль создан", false);
      });
    }).catch(function (e) { handleError(e); });
  }
  function deleteProfile(id) {
    var p = null;
    for (var i = 0; i < profilesList.length; i++) if (profilesList[i].id === id) p = profilesList[i];
    if (!p || p.isBase) return;
    if (!window.confirm("Удалить профиль «" + (p.name || "") + "» вместе с его графиками и журналом?")) return;
    Promise.all([dbGetAll("schedules"), dbGetAll("journal"), dbGetAll("backups")]).then(function (res) {
      var ops = { put: [], del: [] };
      (res[0] || []).forEach(function (m) { if (m.profileId === id) ops.del.push({ store: "schedules", key: m.key }); });
      (res[1] || []).forEach(function (j) { if (j.profileId === id) ops.del.push({ store: "journal", key: j.id }); });
      (res[2] || []).forEach(function (b) { if (b.profileId === id) ops.del.push({ store: "backups", key: b.id }); });
      ops.del.push({ store: "profiles", key: id });
      return runWrite(ops);
    }).then(function () {
      profilesList = profilesList.filter(function (x) { return x.id !== id; });
      delete ui.undo[id]; delete ui.redo[id];
      if (ui.profileId === id) return doSwitchProfile(BASE_PROFILE);
      ui.modal = { type: "profiles", targetId: null, error: "" };
      renderInto();
    }).catch(handleError);
  }

  /* --------------------------------------------------- отрисовка */
  function renderNearest() {
    var sh = findNearestShift();
    var body;
    if (!sh) {
      body = '<div class="sch-nearest-empty">Ближайшая смена не назначена. Добавьте смену в календаре.</div>';
    } else {
      var iv = shiftInterval(sh);
      var dur = iv ? iv.dur : 0;
      var statusCls = sh.confirmed ? "ok" : "warn";
      var statusTxt = sh.confirmed ? "✓ Подтверждена" : "⚠ Требует сверки";
      body = '<div class="sch-nearest-grid">' +
        '<div><span class="sch-k">Дата</span><b>' + esc(fmtDateFull(sh.date)) + '</b></div>' +
        '<div><span class="sch-k">Маршрут</span><b>' + esc(sh.route || "Не указан") + '</b></div>' +
        '<div><span class="sch-k">Время</span><b>' + esc((sh.reportTime || "—") + " – " + (sh.handoverTime || "—") + (dur ? " · " + fmtHM(dur) : "")) + '</b></div>' +
        '<div><span class="sch-k">Место явки</span><b>' + esc(sh.reportPlace || "—") + '</b></div>' +
        '<div><span class="sch-k">Статус</span><b class="sch-status ' + statusCls + '">' + statusTxt + '</b></div>' +
        '</div>';
    }
    return '<div class="sch-card sch-nearest"><div class="sch-nearest-title">Ближайшая смена</div>' + body + '</div>';
  }

  function renderMonthNav(showToday) {
    return '<div class="sch-monthnav">' +
      '<button type="button" class="sch-icon-btn" data-sch-month-nav="-1" aria-label="Предыдущий месяц">←</button>' +
      '<div class="sch-month-label">' + esc(fmtMonth(ui.month)) + '</div>' +
      '<button type="button" class="sch-icon-btn" data-sch-month-nav="1" aria-label="Следующий месяц">→</button>' +
      (showToday ? '<button type="button" class="btn ghost small" data-sch-month-nav="today">Сегодня</button>' : '') +
      '</div>';
  }

  function normPersonalNote(s) {
    var parts = [];
    if (s.vacationDays) parts.push("ОТ: " + s.vacationDays + " дн.");
    if (s.sickDays) parts.push("Б: " + s.sickDays + " дн.");
    if (s.donorDays) parts.push("донор: " + s.donorDays + " дн. (−7,2 ч)");
    return parts.length ? parts.join(", ") : "ОТ/Б/донор нет";
  }
  function renderSummaryCards(s) {
    var over = s.overworkMin || 0;
    var overSign = over > 0 ? "+" : "";
    return '<div class="sch-summary">' +
      '<div class="sch-stat-card"><span class="sch-k">Отработано</span>' +
        '<b>' + esc(fmtHM(s.workedMin)) + '</b><small>' + esc(fmtDecimal(s.workedMin)) + ' ч' +
        ((s.pendingShifts || 0) > 0 ? ' · ⚠ не учтено смен: ' + s.pendingShifts : '') + '</small></div>' +
      '<div class="sch-stat-card sch-norm-card"><span class="sch-k">Норма месяца</span>' +
        '<b class="sch-norm-official">' + esc(fmtHM(s.officialNormMin != null ? s.officialNormMin : s.normMin)) + '</b>' +
        '<small class="sch-norm-official-note">официальная норма по производственному календарю</small>' +
        '<small class="sch-norm-personal">Личная норма: <b>' + esc(fmtHM(s.normMin)) + '</b>' +
          (s.manualNorm ? ' (ручная правка)' : ' · ' + esc(normPersonalNote(s)) +
            ((s.normReductionMin || 0) > 0 ? ' · −' + esc(fmtDecimal(s.normReductionMin)) + ' ч' : '')) + '</small>' +
        '<button type="button" class="sch-link-btn" data-sch-norm-edit="1">Изменить личную норму</button></div>' +
      '<div class="sch-stat-card"><span class="sch-k">Переработка (от личной нормы)</span>' +
        '<b class="ok">' + overSign + esc(fmtHM(over)) + '</b>' +
        '<small>' + overSign + esc(fmtDecimal(over)) + ' ч</small></div>' +
      '</div>';
  }

  function dayCellHtml(dk, y, m, d, days, restMap) {
    var sh = days[dk];
    var cls = "sch-cell";
    if (dk === todayKey()) cls += " today";
    if (dk === ui.selectedDate) cls += " selected";
    var dots = "";
    var sub = "";
    var cellTitle = "";
    if (sh) {
      if (sh.kind === "shift") {
        var isNight = shiftIntervals(sh).some(function (iv) { return nightMinutes(iv.start, iv.end) > 0; });
        // Строка с ⚠: время не достоверно, отдельная отметка в календаре.
        var rest = restMap[dk];
        var spinfo = splitInfoFor(dk);
        // У связанной разрывной смены нарушение отдыха относится только ко 2-й части (после её окончания).
        var viol = !!(rest && rest.violation && (!rest.split || rest.endDate === dk));
        cls += " has-shift";
        if (spinfo) cls += " split-linked";
        if (viol) cls += " violation";
        if (sh.source === "swap" || sh.source === "correction") cls += " edited";
        if (!sh.confirmed) cls += " unconfirmed";
        dots += '<span class="sch-dot dot-shift" title="Смена"></span>';
        if (isNight) dots += '<span class="sch-dot dot-night" title="Ночная смена"></span>';
        if (spinfo) dots += '<span class="sch-dot dot-split" title="Разрывная смена"></span>';
        if (viol) dots += '<span class="sch-dot dot-violation" title="Нарушение нормы отдыха"></span>';
        if (sh.source === "swap" || sh.source === "correction") dots += '<span class="sch-dot dot-edit" title="Обмен / правка"></span>';
        if (!sh.confirmed) dots += '<span class="sch-dot dot-unseen" title="Не просмотрено"></span>';
        var routeTxt = (sh.route || "Смена").slice(0, 9);
        if (spinfo) {
          var otherKey = spinfo.part === 1 ? spinfo.info.part2.date : spinfo.info.part1.date;
          cellTitle = ' title="' + esc(splitMarkText(spinfo.info, spinfo.part)) + '"';
          sub = '<span class="sch-cell-route">' + esc(routeTxt) + '</span>' +
            '<span class="sch-cell-split">' + esc(spinfo.part === 2 ? ("ч.2 от " + fmtDayMonth(otherKey)) : ("ч.1 → " + fmtDayMonth(otherKey))) + '</span>';
        } else {
          sub = '<span class="sch-cell-route">' + esc(routeTxt) + '</span>';
        }
      } else {
        cls += " off";
        if (sh.kind === "off") cls += " weekend-off";
        dots += '<span class="sch-dot dot-off' + (sh.kind === "off" ? " dot-weekend" : "") + '" title="' + esc(kindLabel(sh.kind)) + '"></span>';
        sub = '<span class="sch-cell-route">' + esc(sh.kind === "off" ? "В" : (sh.kind === "vacation" ? "ОТ" : (sh.kind === "donor" ? "Дн" : "Б"))) + '</span>';
      }
    }
    return '<button type="button" class="' + cls + '" data-sch-day="' + esc(dk) + '"' + cellTitle + '>' +
      '<span class="sch-cell-num">' + d + '</span>' + sub +
      '<span class="sch-cell-dots">' + dots + '</span></button>';
  }

  function renderCalendarGrid(s) {
    var p = splitMonth(ui.month);
    var dim = daysInMonth(p.y, p.m);
    var firstDow = dowOf(p.y, p.m, 1);
    var offset = (firstDow + 6) % 7;
    var restMap = computeRestMap();
    var days = (s.doc && s.doc.days) || {};
    var html = '<div class="sch-grid">';
    WEEK_SHORT.forEach(function (w) { html += '<div class="sch-wd">' + w + '</div>'; });
    for (var i = 0; i < offset; i++) html += '<div class="sch-cell sch-cell-empty"></div>';
    for (var d = 1; d <= dim; d++) {
      html += dayCellHtml(keyOf(p.y, p.m, d), p.y, p.m, d, days, restMap);
    }
    var tail = (offset + dim) % 7;
    if (tail) for (var k = tail; k < 7; k++) html += '<div class="sch-cell sch-cell-empty"></div>';
    html += '</div>';
    return html;
  }

  function renderCalendarTable(s) {
    var p = splitMonth(ui.month);
    var dim = daysInMonth(p.y, p.m);
    var days = (s.doc && s.doc.days) || {};
    var rows = "";
    for (var d = 1; d <= dim; d++) {
      var dk = keyOf(p.y, p.m, d);
      var sh = days[dk];
      if (!sh) continue;
      var tinfo = sh.kind === "shift" ? splitInfoFor(dk) : null;
      var routeCell = sh.kind === "shift" ? (sh.route || "—") : kindLabel(sh.kind);
      if (tinfo) routeCell += " · " + (tinfo.part === 2 ? ("ч.2 от " + fmtDayMonth(tinfo.info.part1.date)) : ("ч.1 → " + fmtDayMonth(tinfo.info.part2.date)));
      rows += '<tr data-sch-day="' + esc(dk) + '"' + (sh.kind === "off" ? ' class="sch-table-off"' : '') + '><td>' + esc(pad2(d) + "." + pad2(p.m)) + '</td>' +
        '<td>' + esc(routeCell) + '</td>' +
        '<td>' + esc(sh.reportTime || "—") + '</td><td>' + esc(sh.handoverTime || "—") + '</td>' +
        '<td>' + esc((sh.reportPlace || "—") + " / " + (sh.handoverPlace || "—")) + '</td>' +
        '<td>' + (sh.kind === "shift" ? esc(fmtHM(sh.durationMin)) : "—") + '</td>' +
        '<td>' + esc(sourceLabel(sh.source)) + '</td></tr>';
    }
    if (!rows) return '<div class="sch-empty">В этом месяце записей пока нет.</div>';
    return '<div class="sch-table-wrap"><table class="sch-table"><thead><tr>' +
      '<th>Дата</th><th>Маршрут</th><th>Явка</th><th>Сдача</th><th>Место</th><th>Часы</th><th>Источник</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function fmtAbsDateTime(abs) {
    var d = new Date(Math.round(abs) * 60000);
    return pad2(d.getUTCDate()) + "." + pad2(d.getUTCMonth() + 1) + " " +
      pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes());
  }
  function restText(rest) {
    if (!rest) return "";
    if (rest.gapMin == null) return "Отдых после смены: следующая смена не указана";
    var span = (rest.restStart != null && rest.restEnd != null)
      ? " (с " + fmtAbsDateTime(rest.restStart) + " до " + fmtAbsDateTime(rest.restEnd) + ", норма ≥ 12:00)"
      : " (норма ≥ 12:00)";
    if (rest.violation) {
      return "⚠ Нарушение нормы отдыха после смены: недосып " + fmtText(rest.deficit) +
        " (отдых " + fmtText(rest.gapMin) + " вместо 12:00" + span + ")";
    }
    return "✓ Отдых после смены: " + fmtText(rest.gapMin) + span;
  }

  function renderSelectedCard(restMap, dateOverride) {
    var date = dateOverride || ui.selectedDate;
    if (!date) return '<div class="sch-card sch-selected"><div class="sch-empty">Выберите дату в календаре.</div></div>';
    var month = monthKeyOf(date);
    var doc = getDoc(month);
    var sh = doc.days[date];
    var html = '<div class="sch-card sch-selected">';
    html += '<div class="sch-selected-head"><h3>' + esc(fmtDateFull(date)) + '</h3>';
    if (sh && sh.kind === "shift") {
      html += '<span class="sch-confirm-chip ' + (sh.confirmed ? "ok" : "warn") + '">' + (sh.confirmed ? "✓ Подтверждена" : "⚠ Требует сверки") + '</span>';
    }
    html += '</div>';
    if (!sh) {
      html += '<div class="sch-empty-inline">Смены нет</div>' +
        '<div class="sch-actions"><button type="button" class="btn primary small" data-sch-add="' + esc(date) + '">+ Добавить смену</button></div>';
    } else if (sh.kind !== "shift") {
      html += '<div class="sch-record"><div class="sch-row"><span class="sch-k">Тип дня</span><b>' + esc(kindLabel(sh.kind)) + '</b></div>' +
        (sh.route ? '<div class="sch-row"><span class="sch-k">Примечание</span><b>' + esc(sh.route) + '</b></div>' : '') +
        '<div class="sch-row"><span class="sch-k">Источник данных</span><span class="sch-source">' + esc(sourceLabel(sh.source)) + '</span></div></div>' +
        '<div class="sch-actions"><button type="button" class="btn ghost small" data-sch-edit="' + esc(date) + '">Изменить</button>' +
        '<button type="button" class="btn ghost small danger" data-sch-delete="' + esc(date) + '">Удалить</button></div>';
    } else {
      var iv = shiftInterval(sh);
      var dur = iv ? iv.dur : 0;
      var spinfo = splitInfoFor(date);
      html += '<div class="sch-record">';
      if (spinfo) {
        html += '<div class="sch-split-mark">🔗 ' + esc(splitMarkText(spinfo.info, spinfo.part)) + '</div>';
      }
      html += '<div class="sch-row"><span class="sch-k">Маршрут</span><b>' + esc(sh.route || "Не указан") + '</b></div>' +
        '<div class="sch-row"><span class="sch-k">Явка</span><b>' + esc((sh.reportTime || "—") + (sh.reportPlace ? " · " + sh.reportPlace : "")) + '</b></div>' +
        '<div class="sch-row"><span class="sch-k">Сдача</span><b>' + esc((sh.handoverTime || "—") + (sh.handoverPlace ? " · " + sh.handoverPlace : "")) + '</b></div>' +
        (sh.start2 && sh.end2 ? '<div class="sch-row"><span class="sch-k">2-я часть</span><b>' + esc((sh.route2 ? "маршрут " + sh.route2 + " · " : "") + sh.start2 + (sh.startPlace2 ? " · " + sh.startPlace2 : "") + " — " + sh.end2 + (sh.endPlace2 ? " · " + sh.endPlace2 : "")) + '</b></div>' : '') +
        '<div class="sch-row"><span class="sch-k">' + (spinfo ? "Продолжительность части" : "Продолжительность") + '</span><b>' + esc(fmtHM(dur) + " (" + fmtText(dur) + ")") + '</b></div>' +
        '<div class="sch-row"><span class="sch-k">Источник данных</span><span class="sch-source">' + esc(sourceLabel(sh.source)) + '</span></div>' +
        '</div>';
      if (spinfo) {
        html += '<div class="sch-split-link">' +
          '<div class="sch-split-link-text">' + esc(splitLinkText(spinfo.info)) + '</div>' +
          '<div class="sch-split-link-actions">' +
            '<button type="button" class="btn ghost small" data-sch-unlink="' + esc(date) + '">✂ Разделить связь</button>' +
          '</div>' +
          '</div>';
      }
      var rest = restMap[date];
      if (spinfo && spinfo.part === 1) {
        // Отдых 12:00 проверяется только после окончания 2-й части разрывной смены.
        html += '<div class="sch-rest">Отдых 12:00 учитывается после окончания 2-й части (' +
          esc(fmtDayMonth(spinfo.info.part2.date) + " " + (spinfo.info.part2.shift.handoverTime || "—")) + ')</div>';
      } else if (rest && rest.nextDate) {
        if (rest.violation) {
          html += '<div class="sch-rest bad">⚠ Нарушение нормы отдыха после смены: недосып ' + esc(fmtText(rest.deficit)) +
            ' (отдых ' + esc(fmtText(rest.gapMin)) + ' вместо 12:00, следующая смена ' + esc(fmtDateFull(rest.nextDate)) + ')';
          var nextDaySh = null;
          try {
            var ndoc = pd.months[monthKeyOf(rest.nextDate)];
            nextDaySh = ndoc && ndoc.days ? ndoc.days[rest.nextDate] : null;
          } catch (e2) { }
          if (nextDaySh && splitMergeCandidate(sh, nextDaySh)) {
            html += '<div class="sch-rest-merge"><button type="button" class="btn primary small sch-merge-btn" data-sch-merge-next="' + esc(rest.nextDate) + '">🔗 Связать со сменой ' + esc(fmtDayMonth(rest.nextDate)) + ' в разрывную (обе даты сохранятся)</button></div>';
          }
          html += '</div>';
        } else {
          html += '<div class="sch-rest ok">' + esc(restText(rest)) + '</div>';
        }
      } else {
        html += '<div class="sch-rest">Отдых после смены: следующая смена не указана</div>';
      }
      html += '<div class="sch-actions">';
      if (!sh.confirmed) html += '<button type="button" class="btn primary small" data-sch-confirm="' + esc(date) + '">✓ Ознакомлен / Подтвердить</button>';
      html += '<button type="button" class="btn ghost small" data-sch-swap="' + esc(date) + '">⇄ Обменять / Перенести</button>' +
        '<button type="button" class="btn ghost small" data-sch-edit="' + esc(date) + '">Изменить</button>' +
        '<button type="button" class="btn ghost small" data-sch-copy="' + esc(date) + '">Копировать</button>' +
        '<button type="button" class="btn ghost small danger" data-sch-delete="' + esc(date) + '">Удалить</button>' +
        '<button type="button" class="btn ghost small" data-sch-ics="' + esc(date) + '">📅 В Календарь телефона (.ics)</button>';
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function renderCalendarTab() {
    var s = calcMonthSummary(ui.month);
    var doc = s.doc;
    var trash = Array.isArray(doc.trash) ? doc.trash.length : 0;
    var html = renderMonthNav(true) + renderSummaryCards(s) +
      '<div class="sch-card sch-calendar-card">' +
      '<div class="sch-calendar-tools">' +
        '<div class="seg sch-viewseg">' +
          '<button type="button" class="' + (ui.viewMode === "grid" ? "active" : "") + '" data-sch-viewmode="grid">Сетка</button>' +
          '<button type="button" class="' + (ui.viewMode === "table" ? "active" : "") + '" data-sch-viewmode="table">Таблица выписки</button>' +
        '</div>' +
      '</div>' +
      (ui.viewMode === "table" ? renderCalendarTable(s) : renderCalendarGrid(s)) +
      '</div>' +
      renderSelectedCard(computeRestMap()) +
      '<div class="sch-foot-actions">' +
        '<button type="button" class="btn primary small" data-sch-period="1">📅 Заполнить период</button>' +
        '<button type="button" class="btn ghost small" data-sch-backups="1">Резервные копии (' + pd.backups.length + ')</button>' +
        (trash ? '<button type="button" class="btn ghost small" data-sch-restore-trash="' + esc(ui.month) + '">↶ Восстановить удалённую (' + trash + ')</button>' : '') +
      '</div>';
    return html;
  }

  function renderSnapshot(snap) {
    if (!snap) return '<div class="sch-snap-empty">Записи не было</div>';
    var lines = [];
    if (snap.date) lines.push((snap.kind && snap.kind !== "shift" ? kindLabel(snap.kind) : "Смена") + " · " + fmtDateFull(snap.date));
    if (snap.route) lines.push("Маршрут: " + snap.route);
    if (snap.kind === "shift" || snap.reportTime || snap.handoverTime) {
      lines.push("Явка: " + (snap.reportTime || "—") + (snap.reportPlace ? " (" + snap.reportPlace + ")" : ""));
      lines.push("Сдача: " + (snap.handoverTime || "—") + (snap.handoverPlace ? " (" + snap.handoverPlace + ")" : ""));
      if (snap.durationMin) lines.push("Часы: " + fmtHM(snap.durationMin));
      if (snap.splitGroupId) lines.push("Связь: разрывная смена (связанные даты)");
    }
    if (!lines.length) return '<div class="sch-snap-empty">Нет данных</div>';
    return '<ul class="sch-snap-list">' + lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join("") + '</ul>';
  }

  function renderJournalCard(e) {
    var html = '<div class="sch-card sch-jcard">' +
      '<div class="sch-jhead"><span class="sch-jtime">' + esc(fmtStamp(e.ts)) + '</span>' +
      '<span class="sch-badge badge-' + esc(e.color || "teal") + '">' + esc(e.badge || "Изменение") + '</span></div>' +
      (e.comment ? '<div class="sch-jcomment">' + esc(e.comment) + '</div>' : '');
    if (e.type === "swap" && e.extra) {
      var ex = e.extra;
      html += '<div class="sch-swap-sides">' +
        '<div class="sch-swap-side"><div class="sch-swap-label">Твоя смена</div>' +
          '<div class="sch-compare"><div class="sch-snap old"><span class="sch-snap-tag">БЫЛО</span>' + renderSnapshot(ex.yourBefore) + '</div>' +
          '<div class="sch-arrow">→</div>' +
          '<div class="sch-snap new"><span class="sch-snap-tag">СТАЛО</span>' + renderSnapshot(ex.yourAfter) + '</div></div></div>' +
        '<div class="sch-swap-side"><div class="sch-swap-label">Новая смена</div>' +
          '<div class="sch-compare"><div class="sch-snap old"><span class="sch-snap-tag">БЫЛО</span>' + renderSnapshot(ex.newBefore) + '</div>' +
          '<div class="sch-arrow">→</div>' +
          '<div class="sch-snap new"><span class="sch-snap-tag">СТАЛО</span>' + renderSnapshot(ex.newAfter) + '</div></div></div>' +
        '</div>';
    } else if (e.type === "import") {
      html += '<div class="sch-compare"><div class="sch-snap old"><span class="sch-snap-tag">БЫЛО</span>' + renderImportSnap(e.before) + '</div>' +
        '<div class="sch-arrow">→</div><div class="sch-snap new"><span class="sch-snap-tag">СТАЛО</span>' + renderImportSnap(e.after) + '</div></div>';
    } else {
      html += '<div class="sch-compare"><div class="sch-snap old"><span class="sch-snap-tag">БЫЛО</span>' + renderSnapshot(e.before) + '</div>' +
        '<div class="sch-arrow">→</div><div class="sch-snap new"><span class="sch-snap-tag">СТАЛО</span>' + renderSnapshot(e.after) + '</div></div>';
    }
    html += '</div>';
    return html;
  }
  function renderImportSnap(s) {
    if (!s) return '<div class="sch-snap-empty">Нет данных</div>';
    return '<ul class="sch-snap-list"><li>Месяцев: ' + esc(s.months || 0) + '</li><li>Смен: ' + esc(s.shifts || 0) + '</li></ul>';
  }

  function renderJournalTab() {
    var list = pd.journal.filter(function (e) { return e.month === ui.month; });
    list.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    var swaps = list.filter(function (e) { return e.type === "swap"; }).length;
    var html = renderMonthNav(false) +
      '<div class="sch-summary sch-summary-2">' +
        '<div class="sch-stat-card"><span class="sch-k">Изменений за месяц</span><b>' + list.length + '</b></div>' +
        '<div class="sch-stat-card"><span class="sch-k">Обменов сменами</span><b>' + swaps + '</b></div>' +
      '</div>';
    if (!list.length) {
      html += '<div class="sch-card sch-empty">В этом месяце изменений графика пока нет</div>';
      return html;
    }
    html += '<div class="sch-jlist">' + list.map(renderJournalCard).join("") + '</div>';
    return html;
  }

  function renderStatsTab() {
    var s = calcMonthSummary(ui.month);
    var over = s.overworkMin || 0;
    var under = s.underworkMin || 0;
    var overSign = over > 0 ? "+" : "";
    var html = renderMonthNav(false) + '<div class="sch-stats">' +
              '<div class="sch-stat-card sch-norm-card"><span class="sch-k">Норма месяца</span><b class="sch-norm-official">' + esc(fmtHM(s.officialNormMin != null ? s.officialNormMin : s.normMin)) + '</b>' +
          '<small class="sch-norm-personal">Личная норма: ' + esc(fmtHM(s.normMin)) + (s.manualNorm ? ' (ручная правка)' : ' · ' + esc(normPersonalNote(s))) + '</small></div>' +
      '<div class="sch-stat-card"><span class="sch-k">Отработано</span><b>' + esc(fmtHM(s.workedMin)) + '</b><small>' + esc(fmtDecimal(s.workedMin)) + ' ч</small></div>' +
      '<div class="sch-stat-card"><span class="sch-k">Переработка</span><b class="ok">' + overSign + esc(fmtHM(over)) + '</b><small>' + overSign + esc(fmtDecimal(over)) + ' ч</small></div>' +
      '<div class="sch-stat-card"><span class="sch-k">Недоработка</span><b class="' + (under > 0 ? "bad" : "ok") + '">' + esc(fmtHM(under)) + '</b><small>' + esc(fmtDecimal(under)) + ' ч</small></div>' +
      '<div class="sch-stat-card"><span class="sch-k">Ночные часы (22:00–06:00)</span><b>' + esc(fmtHM(s.nightMin)) + '</b><small>' + esc(fmtText(s.nightMin)) + '</small></div>' +
      '<div class="sch-stat-card"><span class="sch-k">Смены / выходные, ОТ, Б</span><b>' + s.shifts + ' / ' + s.offDays + '</b></div>' +
      '<div class="sch-stat-card"><span class="sch-k">Предпраздничные часы</span><b>' + s.preDays + ' дн. · −' + esc(fmtDecimal(s.preReductionMin)) + ' ч</b>' +
        '<label class="sch-check"><input type="checkbox" data-sch-preholiday="1"' + (ui.preHoliday ? ' checked' : '') + '> −1 ч за предпраздничный день</label></div>' +
      '</div>' +
      '<div class="sch-card sch-violations"><h3>Нарушения отдыха (норма ≥ 12:00 между сменами)</h3>';
    if (!s.violations.length) {
      html += '<div class="sch-empty-inline">Нарушений не найдено.</div>';
    } else {
      html += '<ul class="sch-violation-list">' + s.violations.map(function (v) {
        return '<li><b>' + esc(fmtDateFull(v.date)) + '</b> — недосып ' + esc(fmtText(v.deficit)) +
          ' (отдых ' + esc(fmtText(v.gapMin)) + ', следующая смена ' + esc(fmtDateFull(v.nextDate)) + ')</li>';
      }).join("") + '</ul>';
    }
    html += '</div>';
    return html;
  }

  /* --------------------------------------------------- модальные окна */
  function optionsHtml(values, current) {
    return values.map(function (v) {
      return '<option value="' + esc(v.value) + '"' + (v.value === current ? ' selected' : '') + '>' + esc(v.label) + '</option>';
    }).join("");
  }
  function placesList() {
    return [{ value: "", label: "—" }, { value: "Д", label: "Д" }, { value: "М", label: "М" }, { value: "Мко", label: "Мко" }];
  }
  function renderRoutePicker(date, m) {
    var picker = m.picker || (m.picker = { cat: presetCategoryForDate(date), query: "" });
    if (!picker.cat) picker.cat = presetCategoryForDate(date);
    var prevDate = addDaysKey(date, -1);
    var prev = getDayShift(prevDate);
    var tails = suggestMorningTails(prev, date, picker.cat);
    var tailByCode = {};
    tails.forEach(function (t) { tailByCode[t.route.code] = t; });
    var tabs = presetCategories().map(function (c) {
      return '<button type="button" class="' + (c.id === picker.cat ? "active" : "") +
        '" data-sch-picker-cat="' + esc(c.id) + '" title="' + esc(c.title) + '">' + esc(c.label) + '</button>';
    }).join("");
    var cat = presetCategory(picker.cat);
    var q = String(picker.query || "").trim().toLowerCase();
    function matches(route) {
      if (!q) return true;
      return [route.code, route.start, route.startPlace, route.end, route.endPlace, route.note]
        .join(" ").toLowerCase().indexOf(q) >= 0;
    }
    var tailBanner = "";
    if (tails.length) {
      tailBanner = '<div class="sch-picker-tail">' +
        '<div class="sch-picker-tail-title">Рекомендуемые утренние части (хвосты) после смены ' + esc(fmtDayMonth(prevDate)) + '</div>' +
        tails.map(function (t) {
          return '<button type="button" class="sch-tail-chip" data-sch-route-pick="' + esc(t.route.code) + '">' +
            '<b>' + esc(t.route.code) + '</b> ' + esc(t.route.start + " " + t.route.startPlace + " → " + t.route.end + " " + t.route.endPlace) +
            '<span>+' + esc(fmtText(t.gapMin)) + (t.placeMatch ? " · место совпадает" : "") + '</span></button>';
        }).join("") + '</div>';
    }
    var items = (cat.routes || []).filter(matches).map(function (route) {
      var t = tailByCode[route.code];
      return '<div class="sch-route-row">' +
        '<button type="button" class="sch-route-item' + (t ? " is-tail" : "") + (route.custom ? " is-custom" : "") +
        '" data-sch-route-pick="' + esc(route.code) + '" data-route-search="' + esc([route.code, route.start, route.startPlace, route.end, route.endPlace, route.note].join(" ").toLowerCase()) + '">' +
        '<span class="sch-route-code">' + esc(route.code) + '</span>' +
        '<span class="sch-route-time">' + esc(route.start + " " + route.startPlace + " → " + route.end + " " + route.endPlace) + '</span>' +
        (t ? '<span class="sch-route-tail-badge">хвост +' + esc(fmtText(t.gapMin)) + '</span>' : '') +
        (route.note ? '<span class="sch-route-note">' + esc(route.note) + '</span>' : '') +
        (route.modified ? '<span class="sch-route-badge modified">изм.</span>' : (route.custom ? '<span class="sch-route-badge custom">личный</span>' : '')) +
        '</button>' +
        '<button type="button" class="sch-route-edit" data-sch-route-edit="' + esc(route.code) + '" title="Изменить маршрут" aria-label="Изменить маршрут">✎</button>' +
        (route.modified ? '<button type="button" class="sch-route-reset" data-sch-route-reset="' + esc(route.code) + '" title="Вернуть заводское значение">↺ Сбросить к заводскому</button>' : '') +
        '</div>';
    }).join("");
    if (!items) items = "";
    var rec = presetCategory(presetCategoryForDate(date));
    var recNote = 'Рекомендация для этой даты: ' + esc(rec.label) + ' — ' + esc(rec.title) +
      (picker.cat === rec.id ? '' : ' · выбран ' + esc(cat.label) + ' — ' + esc(cat.title)) +
      ' · любой справочник доступен в любой день';
    return '<div class="sch-picker">' +
      '<div class="sch-picker-head">' +
        '<div class="sch-picker-date"><span class="sch-picker-date-k">Дата смены</span><b>' + esc(fmtDateFull(date)) + '</b></div>' +
        '<button type="button" class="btn ghost small sch-route-add" data-sch-add-route="1">+ Добавить свою смену</button></div>' +
      '<div class="sch-picker-warning" role="note">ВНИМАНИЕ — ПРОВЕРЬТЕ СМЕНУ: перед добавлением обязательно сверьте маршрут, время явки и сдачи с официальной выпиской</div>' +
      '<div class="sch-picker-tabs" role="tablist" aria-label="Справочник маршрутов">' + tabs + '</div>' +
      '<div class="sch-picker-rec">' + recNote + '</div>' +
      '<div class="sch-search-wrap">' +
        '<span class="sch-search-icon" aria-hidden="true">⌕</span>' +
        '<input id="schRouteSearch" class="sch-route-search" type="search" placeholder="Код, время, место…" value="' + esc(picker.query || "") + '" autocomplete="off" enterkeyhint="search">' +
        '<button type="button" class="sch-search-clear" data-sch-search-clear="1" aria-label="Очистить поиск" title="Очистить"' + (picker.query ? '' : ' hidden') + '>✕</button>' +
      '</div>' +
      tailBanner +
      '<div class="sch-route-list">' + items +
        '<div class="sch-route-empty"' + (items.indexOf("sch-route-item") >= 0 ? ' hidden' : '') + '>Маршруты не найдены</div>' +
      '</div>' +
      '</div>';
  }
  function renderEditModal() {
    var m = ui.modal;
    var date = m.date;
    var doc = pd.months[monthKeyOf(date)];
    var sh = doc && doc.days ? doc.days[date] : null;
    if (!sh) sh = m.isNew ? { kind: "shift" } : { kind: "shift" };
    if (!m.picker) m.picker = { cat: presetCategoryForDate(date), query: "" };
    var d = m.draft || {};
    function dv(key, fallback) { return d[key] != null ? d[key] : fallback; }
    var kindVal = dv("kind", sh.kind || "shift");
    var showSecond = !!(sh.start2 || sh.end2 || sh.startPlace2 || sh.endPlace2);
    var editSplitInfo = !m.isNew && sh && sh.splitGroupId ? splitInfoFor(date) : null;
    var prevShift = getDayShift(addDaysKey(date, -1));
    var pickedRoute = null;
    if (d.route) {
      var catNow = presetCategory(m.picker.cat || presetCategoryForDate(date));
      (catNow.routes || []).forEach(function (rt) { if (rt.code === d.route) pickedRoute = rt; });
    }
    var pickedTail = pickedRoute ? suggestMorningTails(prevShift, date, m.picker.cat).filter(function (t) {
      return t.route.code === pickedRoute.code && (!d.reportTime || d.reportTime === t.route.start);
    })[0] : null;
    return '<div class="sch-modal-backdrop" data-sch-backdrop="1"><div class="sch-modal sch-modal-picker" role="dialog" aria-modal="true">' +
      '<div class="sch-modal-head"><h3>Выбор смены</h3>' +
      '<button type="button" class="btn ghost small" data-sch-modal-close="1" aria-label="Закрыть">✕</button></div>' +
      '<div class="sch-form">' +
      (editSplitInfo ? '<p class="sch-hint sch-split-edit-hint">🔗 ' + esc(splitMarkText(editSplitInfo.info, editSplitInfo.part)) +
        '. Правка сохраняет связь, пока вторая часть остаётся на соседней дате и запись остаётся рабочей сменой.</p>' : '') +
      renderRoutePicker(date, m) +
      (pickedTail ? '<p class="sch-hint sch-tail-hint">🌙 Выбран утренний хвост после ночной смены ' + esc(fmtDayMonth(addDaysKey(date, -1))) +
        '. При сохранении будет предложено связать смены в разрывную на двух датах (splitGroupId).</p>' : '') +
      '<details class="sch-manual-edit">' +
      '<summary>Ручная правка: тип дня, время, места, 2-я часть смены</summary>' +
      '<div class="sch-form sch-manual-body">' +
      '<label>Тип дня<select id="schEditKind">' + optionsHtml([
        { value: "shift", label: "Смена" }, { value: "off", label: "Выходной (В)" },
        { value: "vacation", label: "Отпуск (ОТ)" }, { value: "sick", label: "Больничный (Б)" },
        { value: "donor", label: "Донорский день (−7,2 ч)" }
      ], kindVal) + '</select></label>' +
      '<label>Маршрут<input id="schEditRoute" type="text" maxlength="80" placeholder="Например: 1" value="' + esc(dv("route", sh.route || "")) + '"></label>' +
      '<div class="sch-form-row"><label>Явка<input id="schEditReportTime" type="time" value="' + esc(dv("reportTime", sh.reportTime || "")) + '"></label>' +
      '<label>Сдача<input id="schEditHandoverTime" type="time" value="' + esc(dv("handoverTime", sh.handoverTime || "")) + '"></label></div>' +
      '<div class="sch-form-row"><label>Место явки<select id="schEditReportPlace">' + optionsHtml(placesList(), dv("reportPlace", sh.reportPlace || "")) + '</select></label>' +
      '<label>Место сдачи<select id="schEditHandoverPlace">' + optionsHtml(placesList(), dv("handoverPlace", sh.handoverPlace || "")) + '</select></label></div>' +
      '<button type="button" class="btn ghost small" data-sch-second-toggle="1">' + (showSecond ? '− Скрыть 2-ю часть смены' : '+ 2-я часть смены (разрывная / Мко)') + '</button>' +
      '<div id="schSecondBox" class="sch-second-box"' + (showSecond ? '' : ' style="display:none"') + '>' +
        '<label>Маршрут 2-й части<input id="schEditRoute2" type="text" maxlength="80" placeholder="Например: 2" value="' + esc(sh.route2 || "") + '"></label>' +
        '<div class="sch-form-row"><label>2-я часть: начало<input id="schEditStart2" type="time" value="' + esc(sh.start2 || "") + '"></label>' +
        '<label>2-я часть: конец<input id="schEditEnd2" type="time" value="' + esc(sh.end2 || "") + '"></label></div>' +
        '<div class="sch-form-row"><label>Место начала 2-й части<select id="schEditStartPlace2">' + optionsHtml(placesList(), sh.startPlace2 || "") + '</select></label>' +
        '<label>Место конца 2-й части<select id="schEditEndPlace2">' + optionsHtml(placesList(), sh.endPlace2 || "") + '</select></label></div>' +
        '<button type="button" class="btn ghost small" data-sch-second-clear="1">Очистить 2-ю часть</button>' +
        '<p class="sch-hint">Пример разрывной смены с ночным отстоем: 1-я часть 15:32–23:42, 2-я часть 04:29–08:15. Ночной перерыв между частями в рабочее время не входит. Отдых 12:00 считается только от конца 2-й части.</p>' +
      '</div>' +
      '<p class="sch-hint">Если время сдачи раньше времени явки, смена считается переходящей через 00:00. Отметки В/ОТ/Б не дают отработанных часов и уменьшают норму месяца только в рабочие дни.</p>' +
      '<label class="sch-save-route-check"><input type="checkbox" id="schEditSaveRoute" data-sch-save-route="1"> Сохранить изменения в справочник маршрутов</label>' +
      '<div class="sch-modal-actions"><button type="button" class="btn ghost small" data-sch-modal-close="1">Отмена</button>' +
      '<button type="button" class="btn primary small" data-sch-edit-save="1">Сохранить</button></div>' +
      '</div></details>' +
      '</div></div></div>';
  }
  function openEditModal(date, pickerCat, draft) {
    var catId = pickerCat || presetCategoryForDate(date);
    ui.modal = {
      type: "edit", date: date, isNew: !getDayShift(date),
      picker: { cat: catId, query: "" }, draft: draft || {}
    };
    renderInto();
  }
  function openRouteEditModal(cat, code, isNew) {
    var m = ui.modal;
    if (!m || m.type !== "edit") return;
    ui.modal = {
      type: "route-edit", date: m.date, cat: cat || (m.picker && m.picker.cat) || presetCategoryForDate(m.date),
      code: code || "", isNew: !!isNew, picker: m.picker || null, editDraft: m.draft || {}, error: ""
    };
    renderInto();
  }
  function closeModal() {
    var m = ui.modal;
    if (m && m.type === "route-edit" && m.date) {
      openEditModal(m.date, m.cat, m.editDraft || {});
      return;
    }
    ui.modal = null;
    renderInto();
  }
  function renderRouteEditModal() {
    var m = ui.modal;
    var cat = presetCategory(m.cat);
    var route = null;
    if (!m.isNew) {
      (cat.routes || []).forEach(function (r) { if (r.code === m.code) route = r; });
    }
    var r = route || { code: "", start: "", startPlace: "", end: "", endPlace: "", note: "" };
    var catOptions = presetCategories().map(function (c) {
      return { value: c.id, label: c.label + " — " + c.title };
    });
    return '<div class="sch-modal-backdrop" data-sch-backdrop="1"><div class="sch-modal" role="dialog" aria-modal="true">' +
      '<div class="sch-modal-head"><h3>' + (m.isNew ? "Своя смена" : "Маршрут " + esc(m.code)) + ' · ' + esc(cat.label) + '</h3>' +
      '<button type="button" class="btn ghost small" data-sch-modal-close="1">✕</button></div>' +
      '<div class="sch-form">' +
      (m.error ? '<div class="sch-error">' + esc(m.error) + '</div>' : '') +
      '<label>Категория<select id="schRouteCat"' + (m.isNew ? '' : ' disabled') + '>' + optionsHtml(catOptions, m.cat) + '</select></label>' +
      '<label>Код маршрута<input id="schRouteCode" type="text" maxlength="24" placeholder="Например: 1-1" value="' + esc(r.code) + '"' + (m.isNew ? '' : ' readonly') + '></label>' +
      '<div class="sch-form-row"><label>Время явки<input id="schRouteStart" type="time" value="' + esc(r.start) + '"></label>' +
      '<label>Место явки<select id="schRouteStartPlace">' + optionsHtml(placesList(), r.startPlace) + '</select></label></div>' +
      '<div class="sch-form-row"><label>Время сдачи<input id="schRouteEnd" type="time" value="' + esc(r.end) + '"></label>' +
      '<label>Место сдачи<select id="schRouteEndPlace">' + optionsHtml(placesList(), r.endPlace) + '</select></label></div>' +
      '<label>Примечание (необязательно)<input id="schRouteNote" type="text" maxlength="80" value="' + esc(r.note || "") + '"></label>' +
      (route && route.modified ? '<button type="button" class="btn ghost small" data-sch-route-reset-inline="1">↺ Сбросить к заводскому</button>' : '') +
      '<p class="sch-hint">' + (m.isNew ? 'Маршрут сохранится в личном справочнике на этом устройстве и попадёт в резервные копии.' : 'Изменение базового маршрута хранится в личном справочнике; заводской список не меняется.') + '</p>' +
      '<div class="sch-modal-actions"><button type="button" class="btn ghost small" data-sch-modal-close="1">Отмена</button>' +
      '<button type="button" class="btn primary small" data-sch-route-save="1">Сохранить</button></div>' +
      '</div></div></div>';
  }
  function saveRouteModal() {
    var m = ui.modal;
    if (!m || m.type !== "route-edit") return;
    var rap = routesApi();
    if (!rap) return;
    var code = m.isNew ? qval("schRouteCode").trim() : m.code;
    var catId = m.isNew ? (qval("schRouteCat") || m.cat) : m.cat;
    var data = {
      code: code, start: qval("schRouteStart"), startPlace: qval("schRouteStartPlace"),
      end: qval("schRouteEnd"), endPlace: qval("schRouteEndPlace"), note: qval("schRouteNote")
    };
    var res = m.isNew ? rap.addCustomRoute(catId, data) : rap.updateRoute(catId, code, data);
    if (!res || !res.ok) {
      m.error = (res && res.error) || "Не удалось сохранить маршрут";
      renderInto();
      return;
    }
    ui.status = m.isNew ? "Личный маршрут добавлен" : "Маршрут сохранён в личном справочнике";
    openEditModal(m.date, catId, m.editDraft || {});
  }
  function renderMergeSplitModal() {
    var m = ui.modal;
    var prevDate = m.prevDate, nextDate = m.date;
    var prev = getDayShift(prevDate);
    var nextSh = m.shift || getDayShift(nextDate);
    var cand = (prev && nextSh) ? (splitMergeCandidate(prev, nextSh) || (m.allowTail ? tailMergeCandidate(prev, nextSh) : null)) : null;
    var text = 'Связать смены ' + esc(fmtDayMonth(prevDate)) +
      (prev ? ' (' + esc((prev.reportTime || "—") + "–" + (prev.handoverTime || "—")) + ')' : '') +
      ' и ' + esc(fmtDayMonth(nextDate)) +
      (nextSh ? ' (' + esc((nextSh.reportTime || "—") + "–" + (nextSh.handoverTime || "—")) + ')' : '') +
      ' в одну разрывную смену?';
    return '<div class="sch-modal-backdrop" data-sch-backdrop="1"><div class="sch-modal" role="dialog" aria-modal="true">' +
      '<div class="sch-modal-head"><h3>Разрывная смена · объединение</h3>' +
      '<button type="button" class="btn ghost small" data-sch-modal-close="1">✕</button></div>' +
      '<div class="sch-form">' +
      '<p>' + text + '</p>' +
      '<p class="sch-hint">Обе даты останутся в календаре: ' + esc(fmtDayMonth(prevDate)) + ' — часть 1, ' +
      esc(fmtDayMonth(nextDate)) + ' — часть 2. Суммарное рабочее время — ' +
      (cand ? esc(fmtHM(cand.totalMin) + " (" + fmtText(cand.totalMin) + ")") : '—') +
      ', ночной отстой между частями — ' + (cand ? esc(fmtText(cand.gapMin)) : '—') +
      ' (в рабочее время не входит). Нарушения отдыха между частями нет; отдых 12:00 проверяется только после окончания 2-й части. ' +
      'Связь можно разорвать кнопкой «✂ Разделить связь» или отменить действие.</p>' +
      '<div class="sch-modal-actions"><button type="button" class="btn ghost small" data-sch-merge-leave="1">Оставить отдельно</button>' +
      '<button type="button" class="btn primary small" data-sch-merge-confirm="1">Объединить</button></div>' +
      '</div></div></div>';
  }
  function renderPeriodModal() {
    var m = ui.modal;
    var from = m.from || (ui.month + "-01");
    var to = m.to || from;
    var kind = m.kind || "vacation";
    return '<div class="sch-modal-backdrop" data-sch-backdrop="1"><div class="sch-modal" role="dialog" aria-modal="true">' +
      '<div class="sch-modal-head"><h3>Заполнить период</h3>' +
      '<button type="button" class="btn ghost small" data-sch-modal-close="1">✕</button></div>' +
      '<div class="sch-form">' +
      (m.error ? '<div class="sch-error">' + esc(m.error) + '</div>' : '') +
      '<div class="sch-form-row"><label>С<input id="schPeriodStart" type="date" value="' + esc(from) + '"></label>' +
      '<label>По<input id="schPeriodEnd" type="date" value="' + esc(to) + '"></label></div>' +
      '<label>Тип дня<select id="schPeriodKind">' + optionsHtml([
        { value: "vacation", label: "Отпуск ОТ" }, { value: "sick", label: "Больничный Б" },
        { value: "off", label: "Выходной В" }, { value: "donor", label: "Донорский день" }
      ], kind) + '</select></label>' +
      '<p class="sch-hint">Отметки будут проставлены на каждый день периода, включая выходные. Дни «ОТ» и «Б» уменьшают норму месяца только в рабочие дни (Пн–Пт, не праздник); за субботу, воскресенье и праздники норма не вычитается.</p>' +
      '<div class="sch-modal-actions"><button type="button" class="btn ghost small" data-sch-modal-close="1">Отмена</button>' +
      '<button type="button" class="btn primary small" data-sch-period-save="1">Заполнить</button></div>' +
      '</div></div></div>';
  }
  function savePeriod() {
    var m = ui.modal;
    if (!m || m.type !== "period") return;
    var from = qval("schPeriodStart") || "";
    var to = qval("schPeriodEnd") || "";
    var kind = qval("schPeriodKind") || "vacation";
    function bad(msg) { m.error = msg; m.from = from; m.to = to; m.kind = kind; renderInto(); }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) { bad("Укажите даты начала и конца периода"); return; }
    if (to < from) { bad("Дата «По» раньше даты «С»"); return; }
    if (["vacation", "sick", "off", "donor"].indexOf(kind) < 0) kind = "vacation";
    var dates = [];
    var cur = from;
    while (cur <= to && dates.length <= 366) { dates.push(cur); cur = addDaysKey(cur, 1); }
    if (!dates.length || dates[dates.length - 1] !== to) { bad("Период слишком длинный (максимум 366 дней)"); return; }
    var docs = {};
    var now = Date.now();
    dates.forEach(function (dk) {
      var mm = monthKeyOf(dk);
      if (!docs[mm]) docs[mm] = getDoc(mm);
      var doc = docs[mm];
      var old = doc.days[dk] || null;
      doc.days[dk] = normalizeShift({
        id: old ? old.id : null, date: dk, kind: kind, route: "",
        confirmed: false, source: old ? "correction" : "manual",
        imported: old ? !!old.imported : false, updatedAt: now
      }, dk);
      doc.updatedAt = now;
    });
    var docsList = Object.keys(docs).sort().map(function (mm) { return { month: mm, doc: docs[mm] }; });
    var entries = docsList.map(function (it) {
      var first = dates.filter(function (dk) { return monthKeyOf(dk) === it.month; })[0];
      var n = dates.filter(function (dk) { return monthKeyOf(dk) === it.month; }).length;
      return makeJournal(first, "add", "Заполнение периода", kind === "sick" ? "amber" : "green",
        "Проставлено: " + kindLabel(kind) + " с " + fmtDateShort(from) + " по " + fmtDateShort(to) + " (" + n + " дн.)",
        null, { kind: kind, from: from, to: to, days: n }, it.month);
    });
    // Заполнение периода могло заменить одну из частей разрывной смены — связь перепроверяется.
    var monthDocs = sanitizeDocsAgainstBase(pd.months, docsList);
    commitAction({ label: "Заполнение периода", monthDocs: monthDocs, journalEntries: entries }).then(function (ok) {
      if (ok) {
        ui.modal = null;
        ui.selectedDate = from;
        ui.status = "Период заполнен: " + dates.length + " дн.";
        renderInto();
      }
    });
  }
  function addDaysKey(key, delta) {
    var p = splitDate(key);
    var d = new Date(Date.UTC(p.y, p.m - 1, p.d + delta));
    return keyOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  function fmtDateShort(key) {
    var p = splitDate(key);
    return pad2(p.d) + "." + pad2(p.m) + "." + p.y;
  }
  function renderSwapModal() {
    var m = ui.modal;
    return '<div class="sch-modal-backdrop" data-sch-backdrop="1"><div class="sch-modal" role="dialog" aria-modal="true">' +
      '<div class="sch-modal-head"><h3>Обмен / перенос · ' + esc(fmtDateFull(m.date)) + '</h3>' +
      '<button type="button" class="btn ghost small" data-sch-modal-close="1">✕</button></div>' +
      '<div class="sch-form">' +
      '<label>Дата обмена или переноса<input id="schSwapDate" type="date" value=""></label>' +
      '<label>Действие<select id="schSwapMode">' + optionsHtml([
        { value: "swap", label: "Обменять смены местами" }, { value: "move", label: "Перенести смену на другую дату" }
      ], "swap") + '</select></label>' +
      '<p class="sch-hint">При обмене меняются маршрут, время и места явки/сдачи. Соседние смены пересчитываются заново, включая стыки месяцев.</p>' +
      '<div class="sch-modal-actions"><button type="button" class="btn ghost small" data-sch-modal-close="1">Отмена</button>' +
      '<button type="button" class="btn primary small" data-sch-swap-save="1">Применить</button></div>' +
      '</div></div></div>';
  }
  function renderNormModal() {
    var m = ui.modal;
    var month = m.month;
    var doc = getDoc(month);
    var auto = calcNormMinutes(month, doc, ui.preHoliday);
    var manual = doc.normOverrideMin != null && isFinite(Number(doc.normOverrideMin));
    var cur = manual ? Math.round(Number(doc.normOverrideMin)) : auto.normMin;
    var h = Math.floor(cur / 60), mi = cur % 60;
    return '<div class="sch-modal-backdrop" data-sch-backdrop="1"><div class="sch-modal" role="dialog" aria-modal="true">' +
      '<div class="sch-modal-head"><h3>Норма месяца · ' + esc(fmtMonth(month)) + '</h3>' +
      '<button type="button" class="btn ghost small" data-sch-modal-close="1">✕</button></div>' +
      '<div class="sch-form">' +
      '<p class="sch-hint">Авторасчёт для 36-часовой недели (7,2 ч в рабочий день, −1 ч в предпраздничный) с учётом отпуска и больничного. Праздники РФ: 1–8 января, 23 февраля, 8 марта, 1 и 9 мая, 12 июня, 4 ноября. Переносы выходных и особые графики задайте вручную.</p>' +
      '<div class="sch-form-row"><label>Часы<input id="schNormHours" type="number" min="0" max="744" step="1" value="' + h + '"></label>' +
      '<label>Минуты<input id="schNormMins" type="number" min="0" max="59" step="1" value="' + mi + '"></label></div>' +
      '<p class="sch-hint">Авторасчёт сейчас: ' + esc(fmtHM(auto.normMin)) + ' (' + esc(fmtText(auto.normMin)) + ').</p>' +
      '<div class="sch-modal-actions">' + (manual ? '<button type="button" class="btn ghost small" data-sch-norm-auto="1">Сбросить к авторасчёту</button>' : '') +
      '<button type="button" class="btn ghost small" data-sch-modal-close="1">Отмена</button>' +
      '<button type="button" class="btn primary small" data-sch-norm-save="1">Сохранить</button></div>' +
      '</div></div></div>';
  }
  function renderProfilesModal() {
    var m = ui.modal;
    var list = profilesList.map(function (p) {
      var isCur = p.id === ui.profileId;
      return '<div class="sch-profile-row"><div><b>' + esc(p.name || "Профиль") + '</b>' +
        '<small>' + (p.isBase ? 'базовый · вход без PIN' : 'локальный профиль · защищён PIN') + '</small></div>' +
        '<div class="sch-profile-btns">' + (isCur ? '<span class="sch-source">Текущий</span>' :
          '<button type="button" class="btn ghost small" data-sch-profile-switch="' + esc(p.id) + '">Войти</button>') +
        (p.isBase ? '' : '<button type="button" class="btn ghost small danger" data-sch-profile-delete="' + esc(p.id) + '">Удалить</button>') + '</div></div>';
    }).join("");
    var pinBox = "";
    if (m.targetId) {
      pinBox = '<div class="sch-pin-box"><label>PIN для профиля «' + esc(profileName(m.targetId)) + '»' +
        '<input id="schProfilePin" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label>' +
        '<button type="button" class="btn primary small" data-sch-pin-submit="1">Войти</button></div>';
    }
    return '<div class="sch-modal-backdrop" data-sch-backdrop="1"><div class="sch-modal" role="dialog" aria-modal="true">' +
      '<div class="sch-modal-head"><h3>Локальные профили</h3>' +
      '<button type="button" class="btn ghost small" data-sch-modal-close="1">✕</button></div>' +
      '<div class="sch-form">' +
      (m.error ? '<div class="sch-error">' + esc(m.error) + '</div>' : '') +
      '<div class="sch-profile-list">' + list + '</div>' +
      pinBox +
      '<div class="sch-create-box"><h4>Новый профиль</h4>' +
      '<div class="sch-form-row"><label>Название<input id="schProfileName" type="text" maxlength="40" placeholder="Например: основной график"></label>' +
      '<label>PIN (4–8 цифр)<input id="schProfilePinNew" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label></div>' +
      '<button type="button" class="btn ghost small" data-sch-profile-create="1">Создать профиль</button></div>' +
      '<p class="sch-hint">PIN защищает только интерфейс профиля и не является криптографическим шифрованием базы данных. Базовый профиль «Основной» открывается сразу без регистрации и PIN.</p>' +
      '</div></div></div>';
  }
  function renderBackupsModal() {
    var list = pd.backups.map(function (b) {
      return '<div class="sch-backup-row"><div><b>' + esc(fmtStamp(b.ts)) + '</b><small>' + esc(b.reason || "Резервная копия") + '</small></div>' +
        '<button type="button" class="btn ghost small" data-sch-backup-restore="' + esc(b.id) + '">Восстановить</button></div>';
    }).join("");
    return '<div class="sch-modal-backdrop" data-sch-backdrop="1"><div class="sch-modal" role="dialog" aria-modal="true">' +
      '<div class="sch-modal-head"><h3>Резервные копии</h3>' +
      '<button type="button" class="btn ghost small" data-sch-modal-close="1">✕</button></div>' +
      '<div class="sch-form">' +
      (list || '<div class="sch-empty-inline">Резервных копий пока нет.</div>') +
      '<p class="sch-hint">Копии создаются автоматически перед импортом, обменом сменами и другими массовыми изменениями. Хранятся последние ' + MAX_BACKUPS + '.</p>' +
      '</div></div></div>';
  }
  function renderModal() {
    var m = ui.modal;
    if (!m) return "";
    if (m.type === "edit") return renderEditModal();
    if (m.type === "route-edit") return renderRouteEditModal();
    if (m.type === "merge-split") return renderMergeSplitModal();
    if (m.type === "period") return renderPeriodModal();
    if (m.type === "swap") return renderSwapModal();
    if (m.type === "norm") return renderNormModal();
    if (m.type === "profiles") return renderProfilesModal();
    if (m.type === "backups") return renderBackupsModal();
    return "";
  }

  /* ---------------------------------------------------- корень и события */
  function renderRoot() {
    var pid = ui.profileId;
    var und = (ui.undo[pid] || []).length;
    var red = (ui.redo[pid] || []).length;
    var content = ui.sub === "journal" ? renderJournalTab() : (ui.sub === "stats" ? renderStatsTab() : renderCalendarTab());
    return '<div class="sch-head">' +
      '<div class="sch-head-title"><h1>График</h1><p>Календарь, журнал изменений и статистика · локальная база IndexedDB</p></div>' +
      '<div class="sch-head-actions">' +
        '<button type="button" class="btn ghost small" data-sch-profile="1">Профиль: ' + esc(profileName(ui.profileId)) + '</button>' +
        '<button type="button" class="btn ghost small" data-sch-undo="1"' + (und ? '' : ' disabled') + '>↶ Отменить</button>' +
        '<button type="button" class="btn ghost small" data-sch-redo="1"' + (red ? '' : ' disabled') + '>↷ Повторить</button>' +
      '</div></div>' +
      renderNearest() +
      '<div class="seg sch-subtabs">' +
        '<button type="button" data-sch-subtab="calendar" class="' + (ui.sub === "calendar" ? "active" : "") + '">Календарь</button>' +
        '<button type="button" data-sch-subtab="journal" class="' + (ui.sub === "journal" ? "active" : "") + '">Журнал</button>' +
        '<button type="button" data-sch-subtab="stats" class="' + (ui.sub === "stats" ? "active" : "") + '">Статистика</button>' +
      '</div>' +
      '<div class="sch-content">' + content + '</div>' +
      (ui.status ? '<div class="sch-statusline">' + esc(ui.status) + '</div>' : '') +
      renderModal() +
      (ui.toast ? '<div class="sch-toast" role="status"><span>' + esc(ui.toast.text) + '</span><button type="button" class="sch-toast-btn" data-sch-toast-unlink="' + esc(ui.toast.unlinkDate) + '">Разделить</button></div>' : '')
  }

  function renderInto() {
    var root = document.getElementById("scheduleRoot");
    if (!root) return;
    root.innerHTML = renderRoot();
  }

  function closestAttr(target, attr) {
    return target && target.closest ? target.closest("[" + attr + "]") : null;
  }

  function dispatchClick(ev) {
    var t = ev.target;
    var el;
    if ((el = closestAttr(t, "data-sch-toast-unlink"))) { unlinkSplitNow(el.getAttribute("data-sch-toast-unlink")); return; }
    if (!t) return;
    if (t.getAttribute && t.getAttribute("data-sch-backdrop") === "1") {
      closeModal();
      return;
    }
    var el;
    if ((el = closestAttr(t, "data-sch-modal-close"))) { closeModal(); return; }
    if ((el = closestAttr(t, "data-sch-add-route"))) {
      if (ui.modal && ui.modal.type === "edit") {
        openRouteEditModal((ui.modal.picker && ui.modal.picker.cat) || presetCategoryForDate(ui.modal.date), null, true);
      }
      return;
    }
    if ((el = closestAttr(t, "data-sch-route-edit"))) {
      if (ui.modal && ui.modal.type === "edit") {
        openRouteEditModal((ui.modal.picker && ui.modal.picker.cat) || presetCategoryForDate(ui.modal.date), el.getAttribute("data-sch-route-edit"), false);
      }
      return;
    }
    if ((el = closestAttr(t, "data-sch-route-reset"))) {
      var rrap = routesApi();
      if (rrap && ui.modal && ui.modal.picker) {
        rrap.resetRoute(ui.modal.picker.cat || presetCategoryForDate(ui.modal.date), el.getAttribute("data-sch-route-reset"));
        ui.status = "Маршрут сброшен к заводскому значению";
        renderInto();
      }
      return;
    }
    if ((el = closestAttr(t, "data-sch-route-reset-inline"))) {
      var rrap2 = routesApi();
      if (rrap2 && ui.modal && ui.modal.type === "route-edit") {
        rrap2.resetRoute(ui.modal.cat, ui.modal.code);
        ui.status = "Маршрут сброшен к заводскому значению";
        closeModal();
      }
      return;
    }
    if ((el = closestAttr(t, "data-sch-route-save"))) { saveRouteModal(); return; }
    if ((el = closestAttr(t, "data-sch-subtab"))) { ui.sub = el.getAttribute("data-sch-subtab"); saveUISettings(); renderInto(); return; }
    if ((el = closestAttr(t, "data-sch-month-nav"))) {
      var nav = el.getAttribute("data-sch-month-nav");
      if (nav === "today") { ui.month = currentMonthKey(); ui.selectedDate = todayKey(); }
      else {
        ui.month = addMonths(ui.month, parseInt(nav, 10) || 0);
        if (ui.selectedDate && monthKeyOf(ui.selectedDate) !== ui.month) ui.selectedDate = null;
      }
      saveUISettings(); renderInto(); return;
    }
    if ((el = closestAttr(t, "data-sch-viewmode"))) { ui.viewMode = el.getAttribute("data-sch-viewmode"); saveUISettings(); renderInto(); return; }
    if ((el = closestAttr(t, "data-sch-day"))) { ui.selectedDate = el.getAttribute("data-sch-day"); saveUISettings(); renderInto(); return; }
    if ((el = closestAttr(t, "data-sch-add"))) {
      var addDate = el.getAttribute("data-sch-add");
      ui.modal = { type: "edit", date: addDate, isNew: true, picker: { cat: presetCategoryForDate(addDate), query: "" }, draft: {} };
      renderInto(); return;
    }
    if ((el = closestAttr(t, "data-sch-edit"))) {
      var editDate = el.getAttribute("data-sch-edit");
      ui.modal = { type: "edit", date: editDate, isNew: false, picker: { cat: presetCategoryForDate(editDate), query: "" }, draft: {} };
      renderInto(); return;
    }
    if ((el = closestAttr(t, "data-sch-search-clear"))) {
      if (ui.modal && ui.modal.type === "edit") {
        if (!ui.modal.picker) ui.modal.picker = { cat: presetCategoryForDate(ui.modal.date), query: "" };
        ui.modal.picker.query = "";
        renderInto();
        var searchInput = document.getElementById("schRouteSearch");
        if (searchInput && searchInput.focus) searchInput.focus();
      }
      return;
    }
    if ((el = closestAttr(t, "data-sch-picker-cat"))) {
      captureEditDraft(t);
      if (ui.modal && ui.modal.type === "edit") {
        if (!ui.modal.picker) ui.modal.picker = {};
        ui.modal.picker.cat = el.getAttribute("data-sch-picker-cat");
        ui.modal.picker.query = "";
        renderInto();
      }
      return;
    }
    if ((el = closestAttr(t, "data-sch-route-pick"))) {
      pickRouteIntoForm(el.getAttribute("data-sch-route-pick"));
      return;
    }
    if ((el = closestAttr(t, "data-sch-norm-edit"))) { ui.modal = { type: "norm", month: ui.month }; renderInto(); return; }
    if ((el = closestAttr(t, "data-sch-swap"))) { ui.modal = { type: "swap", date: el.getAttribute("data-sch-swap") }; renderInto(); return; }
    if ((el = closestAttr(t, "data-sch-confirm"))) { confirmShift(el.getAttribute("data-sch-confirm")); return; }
    if ((el = closestAttr(t, "data-sch-copy"))) { copyShift(el.getAttribute("data-sch-copy")); return; }
    if ((el = closestAttr(t, "data-sch-delete"))) { deleteShift(el.getAttribute("data-sch-delete")); return; }
    if ((el = closestAttr(t, "data-sch-ics"))) { exportICS(el.getAttribute("data-sch-ics")); return; }
    if ((el = closestAttr(t, "data-sch-merge-confirm"))) {
      if (ui.modal && ui.modal.type === "merge-split") mergeSplitNow(ui.modal.prevDate, ui.modal.date, ui.modal.shift || null, { allowTail: !!ui.modal.allowTail });
      return;
    }
    if ((el = closestAttr(t, "data-sch-merge-leave"))) {
      if (ui.modal && ui.modal.type === "merge-split") {
        if (ui.modal.shift) saveShiftNow(ui.modal.date, ui.modal.shift);
        else { ui.modal = null; renderInto(); }
      }
      return;
    }
    if ((el = closestAttr(t, "data-sch-merge-next"))) {
      var mNext = el.getAttribute("data-sch-merge-next");
      if (mNext) {
        ui.modal = { type: "merge-split", date: mNext, prevDate: addDaysKey(mNext, -1), shift: null };
        renderInto();
      }
      return;
    }
    if ((el = closestAttr(t, "data-sch-unlink"))) {
      var unlinkDate = el.getAttribute("data-sch-unlink");
      if (unlinkDate) unlinkSplitNow(unlinkDate);
      return;
    }
    if ((el = closestAttr(t, "data-sch-period"))) { ui.modal = { type: "period", from: (ui.selectedDate || (ui.month + "-01")), to: (ui.selectedDate || (ui.month + "-01")), kind: "vacation", error: "" }; renderInto(); return; }
    if ((el = closestAttr(t, "data-sch-period-save"))) { savePeriod(); return; }
    if ((el = closestAttr(t, "data-sch-second-toggle"))) {
      var sbox = document.getElementById("schSecondBox");
      if (sbox) {
        var show = sbox.style.display === "none";
        sbox.style.display = show ? "" : "none";
        el.textContent = show ? "− Скрыть 2-ю часть смены" : "+ 2-я часть смены (разрывная / Мко)";
      }
      return;
    }
    if ((el = closestAttr(t, "data-sch-second-clear"))) {
      ["schEditStart2", "schEditEnd2"].forEach(function (id) { var n = document.getElementById(id); if (n) n.value = ""; });
      ["schEditStartPlace2", "schEditEndPlace2"].forEach(function (id) { var n = document.getElementById(id); if (n) n.value = ""; });
      return;
    }
    if ((el = closestAttr(t, "data-sch-backups"))) { ui.modal = { type: "backups" }; renderInto(); return; }
    if ((el = closestAttr(t, "data-sch-restore-trash"))) { restoreTrash(el.getAttribute("data-sch-restore-trash") + "-01"); return; }
    if ((el = closestAttr(t, "data-sch-backup-restore"))) { restoreBackup(el.getAttribute("data-sch-backup-restore")); return; }
    if ((el = closestAttr(t, "data-sch-undo"))) { undoAction(); return; }
    if ((el = closestAttr(t, "data-sch-redo"))) { redoAction(); return; }
    if ((el = closestAttr(t, "data-sch-profile"))) { ui.modal = { type: "profiles", targetId: null, error: "" }; renderInto(); return; }
    if ((el = closestAttr(t, "data-sch-profile-switch"))) { profileSwitchClick(el.getAttribute("data-sch-profile-switch")); return; }
    if ((el = closestAttr(t, "data-sch-profile-delete"))) { deleteProfile(el.getAttribute("data-sch-profile-delete")); return; }
    if ((el = closestAttr(t, "data-sch-pin-submit"))) { submitProfilePin(); return; }
    if ((el = closestAttr(t, "data-sch-profile-create"))) { createProfile(); return; }
    if ((el = closestAttr(t, "data-sch-edit-save"))) { modalSaveEdit(); return; }
    if ((el = closestAttr(t, "data-sch-swap-save"))) { modalSaveSwap(); return; }
    if ((el = closestAttr(t, "data-sch-norm-save"))) { modalSaveNorm(); return; }
    if ((el = closestAttr(t, "data-sch-norm-auto"))) { if (ui.modal && ui.modal.month) resetNormAuto(ui.modal.month); return; }
  }

  function captureEditDraft(target) {
    var m = ui.modal;
    if (!m || m.type !== "edit" || !target) return;
    if (target.id === "schRouteSearch") {
      if (!m.picker) m.picker = {};
      m.picker.query = String(target.value || "");
      return;
    }
    var map = {
      schEditKind: "kind", schEditRoute: "route", schEditReportTime: "reportTime",
      schEditHandoverTime: "handoverTime", schEditReportPlace: "reportPlace",
      schEditHandoverPlace: "handoverPlace"
    };
    if (map[target.id]) {
      if (!m.draft) m.draft = {};
      m.draft[map[target.id]] = String(target.value == null ? "" : target.value);
    }
  }
  function pickRouteIntoForm(code) {
    var m = ui.modal;
    if (!m || m.type !== "edit" || !code) return;
    ui.toast = null;
    if (!m.picker) m.picker = { cat: presetCategoryForDate(m.date), query: "" };
    var cat = presetCategory(m.picker.cat);
    var route = null;
    (cat.routes || []).forEach(function (rt) { if (rt.code === code) route = rt; });
    if (!route) return;
    var date = m.date;
    var month = monthKeyOf(date);
    var doc = getDoc(month);
    var old = doc.days[date] || null;
    var sh = normalizeShift({
      id: old ? old.id : null, date: date, kind: "shift", route: route.code,
      reportTime: route.start, handoverTime: route.end,
      reportPlace: route.startPlace, handoverPlace: route.endPlace,
      confirmed: old ? !!old.confirmed : false,
      source: old ? "correction" : "manual",
      imported: old ? !!old.imported : false, updatedAt: Date.now(),
      splitGroupId: old ? (old.splitGroupId || "") : ""
    }, date);
    // Нажатие на маршрут сразу добавляет смену на выбранную дату.
    // Если смена стыкуется с вечерней сменой прошлого дня, предлагаем связать разрывную.
    var prevDate = addDaysKey(date, -1);
    var prevDocSrc = pd.months[monthKeyOf(prevDate)];
    var prevShift = prevDocSrc && prevDocSrc.days ? prevDocSrc.days[prevDate] : null;
    var strictCand = prevShift ? splitMergeCandidate(prevShift, sh) : null;
    var tailCand = (!strictCand && prevShift) ? tailMergeCandidate(prevShift, sh) : null;
    if (strictCand || tailCand) {
      // Связывание происходит автоматически, без большого модального окна.
      mergeSplitNow(prevDate, date, sh, { allowTail: !strictCand });
      return;
    }
    saveShiftNow(date, sh);
  }
  function dispatchInput(ev) {
    var t = ev.target;
    if (!t) return;
    captureEditDraft(t);
    if (t.id === "schRouteSearch") {
      var q = String(t.value || "").trim().toLowerCase();
      var root = document.getElementById("scheduleRoot");
      if (root && root.querySelectorAll) {
        var items = root.querySelectorAll(".sch-route-item");
        var visible = 0;
        for (var i = 0; i < items.length; i++) {
          var hay = String(items[i].getAttribute("data-route-search") || "");
          var row = items[i].parentNode && items[i].parentNode.classList && items[i].parentNode.classList.contains("sch-route-row") ? items[i].parentNode : items[i];
          var ok = !q || hay.indexOf(q) >= 0;
          row.style.display = ok ? "" : "none";
          if (ok) visible++;
        }
        var emptyEl = root.querySelector(".sch-route-empty");
        if (emptyEl) emptyEl.hidden = visible > 0;
        if (t.parentNode && t.parentNode.querySelector) {
          var clr = t.parentNode.querySelector(".sch-search-clear");
          if (clr) clr.hidden = !q;
        }
      }
    }
  }

  function dispatchChange(ev) {
    var t = ev.target;
    if (!t) return;
    if (t.getAttribute && t.getAttribute("data-sch-preholiday") != null) {
      ui.preHoliday = !!t.checked;
      saveUISettings();
      renderInto();
      return;
    }
  }

  function renderShell() {
    return '<div class="view-inner schedule-view" id="scheduleRoot"><div class="loading-line"><span class="spinner small"></span>Загрузка графика…</div></div>';
  }

  function init(tab) {
    var root = document.getElementById("scheduleRoot");
    if (!root) return;
    loadUISettings();
    root.onclick = dispatchClick;
    root.onchange = dispatchChange;
    root.oninput = dispatchInput;
    ensureInit().then(function () {
      if (!document.body.contains(root)) return;
      renderInto();
    });
  }

  window.MetroModules.schedule = {
    render: function () { return renderShell(); },
    init: init,
    __test: {
      journalTypes: JOURNAL_TYPES,
      shiftInterval: shiftInterval,
      shiftIntervals: shiftIntervals,
      splitMergeCandidate: splitMergeCandidate,
      tailMergeCandidate: tailMergeCandidate,
      presetCategoryForDate: presetCategoryForDate,
      presetCategory: presetCategory,
      isEveningOrNightShift: isEveningOrNightShift,
      suggestMorningTails: suggestMorningTails,
      migrateLegacySplits: migrateLegacySplits,
      restText: restText,
      fmtAbsDateTime: fmtAbsDateTime,
      mergeSplitPure: mergeSplitPure,
      unlinkSplitPure: unlinkSplitPure,
      splitGroups: splitGroups,
      splitInfoFor: splitInfoFor,
      splitMarkText: splitMarkText,
      splitLinkText: splitLinkText,
      sanitizeSplitLinks: sanitizeSplitLinks,
      sanitizeDocsAgainstBase: sanitizeDocsAgainstBase,
      getShiftFrom: getShiftFrom,
      fmtDayMonth: fmtDayMonth,
      addDaysKey: addDaysKey,
      nightMinutes: nightMinutes,
      calcNormMinutes: calcNormMinutes,
      computeRestMap: computeRestMap,
      normalizeShift: normalizeShift,
      snapShift: snapShift,
      swapShiftsPure: swapShiftsPure,
      restoreTrashFromDoc: restoreTrashFromDoc,
      validateImport: validateImport,
      makeJournal: makeJournal,
      commitAction: commitAction,
      undoAction: undoAction,
      redoAction: redoAction,
      restoreBackup: restoreBackup,
      restoreTrash: restoreTrash,
      saveShiftNow: saveShiftNow,
      deleteShift: deleteShift,
      modalSaveEdit: modalSaveEdit,
      mergeSplitNow: mergeSplitNow,
      renderRoutePicker: renderRoutePicker,
      pickRouteIntoForm: pickRouteIntoForm,
      dayCellHtml: dayCellHtml,
      renderEditModal: renderEditModal,
      unlinkSplitNow: unlinkSplitNow,
      __setModal: function (m) { ui.modal = m ? clone(m) : null; },
      __getModal: function () { return ui.modal ? clone(ui.modal) : null; },
      __getToast: function () { return ui.toast ? clone(ui.toast) : null; },
      calcMonthSummary: calcMonthSummary,
      renderSelectedCard: renderSelectedCard,
      renderSummaryCards: renderSummaryCards,
      __setData: function (months, journal, backups) {
        ui.profileId = BASE_PROFILE;
        pd.months = clone(months || {});
        pd.journal = clone(journal || []);
        pd.backups = clone(backups || []);
        ui.undo = {};
        ui.redo = {};
        ui.modal = null;
        ui.selectedDate = null;
        ui.month = currentMonthKey();
        ui.status = "";
      },
      __getState: function () {
        return {
          months: clone(pd.months), journal: clone(pd.journal), backups: clone(pd.backups),
          undo: clone(ui.undo), redo: clone(ui.redo), status: ui.status, profileId: ui.profileId
        };
      },
      __injectWriter: function (fn) { writerOverride = typeof fn === "function" ? fn : null; },
      calcMonthSummaryFor: function (month, months, pre) {
        var oldMonths = pd.months, oldPre = ui.preHoliday;
        pd.months = months || {};
        ui.preHoliday = (pre !== false);
        try { return calcMonthSummary(month); }
        finally { pd.months = oldMonths; ui.preHoliday = oldPre; }
      },
      keyOf: keyOf,
      monthKeyOf: monthKeyOf,
      daysInMonth: daysInMonth,
      addMonths: addMonths
    }
  };

})();
