/* ============================================================
   Метро 81-717 — справочник маршрутов для «Выбора смен»
   Три наряда: Р.1 (Рабочие дни 1), В.1 (Выходные дни 1), В.2 (Выходные дни 2)
   Поля маршрута: code, start, startPlace, end, endPlace, note.
   ============================================================ */
(function () {
  "use strict";

  window.MetroModules = window.MetroModules || {};

  function r(code, start, startPlace, end, endPlace, note) {
    return {
      code: code,
      start: start,
      startPlace: startPlace,
      end: end,
      endPlace: endPlace,
      note: note || ""
    };
  }
  function tmi(code, start, startPlace, end, endPlace) {
    return r(code, start, startPlace, end, endPlace, "ТМИ, ДДЭ");
  }

  var R1 = [
    tmi("М-1", "04:15", "Д", "08:00", "Д"),
    tmi("М-2", "04:15", "Д", "08:00", "Д"),
    tmi("М-3", "06:30", "Д", "14:00", "М"),
    tmi("М-4", "08:00", "Д", "16:00", "Д"),
    tmi("М-5", "13:30", "М", "21:00", "Д"),
    tmi("М-6", "13:30", "М", "21:00", "Д"),
    tmi("М-7", "20:00", "Д", "01:30", "Д"),
    tmi("М-8", "20:00", "Д", "01:30", "Д"),
    r("1-3", "16:05", "М", "00:00", "Д"),
    r("2-1", "04:17", "Д", "08:08", "М"),
    r("2-2", "07:37", "М", "15:29", "М"),
    r("2-2А", "14:55", "М", "21:58", "Д"),
    r("3-1", "04:20", "Д", "07:53", "М"),
    r("3-2", "07:22", "М", "15:47", "М"),
    r("3-3", "17:24", "М", "01:11", "Мко"),
    r("4-1", "05:00", "Мко", "07:55", "М"),
    r("4-2", "07:05", "М", "15:05", "М"),
    r("4-2А", "14:16", "М", "21:01", "М"),
    r("5-1", "04:29", "Д", "08:02", "М"),
    r("5-2", "07:33", "М", "15:55", "М"),
    r("5-3", "16:05", "М", "00:25", "Д"),
    r("6-1", "04:34", "Д", "08:03", "М"),
    r("6-2", "07:32", "М", "14:32", "М"),
    r("6-2А", "12:13", "М", "20:20", "Д"),
    r("7-1", "04:39", "Д", "08:18", "М"),
    r("7-2", "07:49", "М", "16:05", "М"),
    r("7-3", "15:34", "М", "23:03", "Д"),
    r("8-1", "04:49", "Д", "08:18", "М"),
    r("8-2", "07:47", "М", "16:16", "М"),
    r("8-3", "16:28", "М", "00:57", "Мко"),
    r("9-1", "04:58", "Мко", "08:14", "Д"),
    r("10-1", "04:58", "Д", "08:37", "М"),
    r("10-2", "08:08", "М", "16:36", "М"),
    r("10-3", "15:06", "М", "23:01", "Д"),
    r("11-1", "05:42", "Д", "09:11", "М"),
    r("11-2", "08:40", "М", "16:52", "М"),
    r("11-3", "16:58", "М", "01:06", "Мко"),
    r("12-1", "04:58", "Мко", "08:35", "М"),
    r("12-2А", "12:36", "М", "20:04", "Д"),
    r("14-2", "06:33", "Д", "13:45", "М"),
    r("14-3", "17:10", "М", "01:32", "Д"),
    r("15-1", "05:55", "Д", "09:08", "М"),
    r("15-2", "08:39", "М", "17:07", "М"),
    r("15-3", "16:38", "М", "01:06", "Мко"),
    r("16-1", "04:58", "Мко", "08:16", "М"),
    r("16-2", "07:29", "М", "14:25", "М"),
    r("16-2А", "12:46", "М", "20:07", "Д"),
    r("17-2", "06:38", "Д", "13:35", "М"),
    r("17-3", "16:43", "М", "01:07", "Д"),
    r("18-1", "05:50", "Д", "08:43", "М"),
    r("18-2", "08:12", "М", "16:36", "М"),
    r("18-3", "17:00", "М", "01:19", "Д"),
    r("П-1", "04:42", "Д", "07:43", "М"),
    r("П-10", "15:45", "М", "00:10", "Д"),
    r("П-11", "16:22", "М", "00:36", "Мко"),
    r("П-12", "16:42", "М", "00:10", "Д"),
    r("П-2", "04:42", "Д", "07:58", "М"),
    r("П-3", "05:30", "Мко", "08:28", "М"),
    r("П-4", "07:39", "М", "15:22", "М"),
    r("П-5", "12:33", "М", "19:15", "Д"),
    r("П-6", "14:28", "М", "21:29", "М"),
    r("П-7", "14:58", "М", "22:46", "Д"),
    r("П-8", "14:48", "М", "22:46", "Д"),
    r("П-9", "15:32", "М", "23:45", "Д"),
    r("Р-1", "04:53", "Д", "09:10", "М"),
    r("Р-1Д1", "06:00", "Д", "08:00", "Д"),
    r("Р-1Д2", "06:00", "Д", "08:00", "Д"),
    r("Р-1М1", "05:46", "Д", "08:00", "М"),
    r("Р-1М2", "05:46", "Мко", "08:00", "М"),
    r("Р-1М3", "05:46", "Д", "08:00", "М"),
    r("Р-2", "09:00", "М", "17:10", "М"),
    r("Р-3", "17:00", "М", "00:10", "Д")
  ];

  var V1 = [
    r("М-1", "04:15", "Д", "08:00", "Д"),
    r("М-2", "04:50", "Д", "09:00", "Д"),
    r("М-3", "08:00", "Д", "16:00", "Д"),
    r("М-4", "09:00", "М", "17:00", "Д"),
    r("М-5", "16:00", "М", "00:00", "Д"),
    r("М-6", "20:00", "Д", "01:30", "Д"),
    r("1-1", "04:17", "Д", "08:18", "М"),
    r("1-2", "07:48", "М", "16:01", "М"),
    r("1-3", "15:32", "М", "23:10", "Д"),
    r("2-1", "04:21", "Д", "07:58", "М"),
    r("2-2", "09:12", "М", "16:58", "М"),
    r("2-3", "16:27", "М", "00:57", "Д"),
    r("3-1", "05:00", "Мко", "07:45", "М"),
    r("3-2", "07:14", "М", "15:35", "М"),
    r("3-3", "17:45", "М", "01:08", "Мко"),
    r("4-1", "05:03", "Д", "08:14", "М"),
    r("4-2", "07:45", "М", "16:15", "М"),
    r("4-3", "15:22", "М", "23:22", "Д"),
    r("5-2А", "12:16", "М", "20:26", "М"),
    r("5-3", "15:56", "М", "22:55", "Д"),
    r("6-1", "04:25", "Д", "08:11", "М"),
    r("6-2", "08:57", "М", "17:28", "М"),
    r("6-3", "16:57", "М", "01:21", "Д"),
    r("7-2А", "11:17", "М", "18:47", "М"),
    r("7-3", "17:02", "М", "00:43", "Д"),
    r("8-1", "04:58", "Мко", "07:48", "М"),
    r("8-2", "07:17", "М", "15:10", "М"),
    r("8-2А", "15:07", "М", "21:57", "М"),
    r("8-3", "16:53", "М", "00:51", "Мко"),
    r("10-1", "04:33", "Д", "08:08", "М"),
    r("10-2", "08:37", "М", "17:07", "М"),
    r("10-3", "16:37", "М", "01:07", "Д"),
    r("11-1", "04:58", "Мко", "08:21", "М"),
    r("11-2", "07:52", "М", "16:21", "М"),
    r("11-3", "17:22", "М", "01:02", "Мко"),
    r("13-1", "05:13", "Д", "07:38", "М"),
    r("15-1", "04:58", "Мко", "07:35", "М"),
    r("15-2", "07:04", "М", "15:13", "Д"),
    r("15-3", "18:07", "М", "01:02", "Мко"),
    r("П-1", "04:54", "Д", "07:44", "М"),
    r("П-10", "17:30", "М", "01:31", "Д"),
    r("П-2", "04:54", "Д", "07:28", "М"),
    r("П-3", "07:27", "М", "15:45", "М"),
    r("П-4", "07:37", "М", "15:55", "М"),
    r("П-5", "07:41", "М", "15:58", "М"),
    r("П-6", "09:07", "М", "17:19", "Д"),
    r("П-7", "10:57", "М", "18:16", "М"),
    r("П-8", "16:15", "М", "00:43", "Д"),
    r("П-9", "16:27", "М", "00:43", "Д"),
    r("Р-1", "04:54", "Д", "09:10", "М"),
    r("Р-1Д1", "06:00", "Д", "08:00", "Д"),
    r("Р-1Д2", "06:00", "Д", "08:00", "Д"),
    r("Р-1М1", "05:46", "Д", "08:00", "М"),
    r("Р-1М2", "05:46", "Мко", "08:00", "М"),
    r("Р-1М3", "05:46", "Д", "08:00", "М"),
    r("Р-2", "09:00", "М", "17:10", "М"),
    r("Р-3", "17:00", "М", "00:33", "Д")
  ];

  var V2 = [
    r("М-1", "04:15", "Д", "08:00", "Д"),
    r("М-2", "04:50", "Д", "09:00", "Д"),
    r("М-3", "08:00", "Д", "16:00", "Д"),
    r("М-4", "09:00", "М", "17:00", "Д"),
    r("М-5", "16:00", "М", "00:00", "Д"),
    r("М-6", "20:00", "Д", "01:30", "Д"),
    r("1-1", "04:17", "Д", "08:18", "М"),
    r("1-2", "07:48", "М", "16:01", "М"),
    r("1-3", "15:32", "М", "23:10", "Д"),
    r("2-1", "04:21", "Д", "07:58", "М"),
    r("2-2", "09:12", "М", "16:58", "М"),
    r("2-3", "16:27", "М", "00:57", "Д"),
    r("3-1", "05:00", "Мко", "07:45", "М"),
    r("3-2", "07:14", "М", "15:35", "М"),
    r("3-3", "17:45", "М", "01:08", "Мко"),
    r("4-1", "05:03", "Д", "08:14", "М"),
    r("4-2", "07:45", "М", "16:15", "М"),
    r("4-3", "15:46", "М", "23:22", "Д"),
    r("5-2А", "12:16", "М", "20:26", "М"),
    r("5-3", "15:56", "М", "22:55", "Д"),
    r("6-1", "04:25", "Д", "08:11", "М"),
    r("6-2", "08:57", "М", "17:28", "М"),
    r("6-3", "16:57", "М", "01:21", "Д"),
    r("7-2А", "11:17", "М", "18:47", "М"),
    r("7-3", "17:02", "М", "00:43", "Д"),
    r("8-1", "04:58", "Мко", "07:48", "М"),
    r("8-2", "07:17", "М", "13:41", "М"),
    r("8-3", "16:53", "М", "00:51", "Мко"),
    r("10-1", "04:33", "Д", "08:08", "М"),
    r("10-2", "08:37", "М", "17:07", "М"),
    r("10-3", "16:37", "М", "01:07", "Д"),
    r("11-1", "04:58", "Мко", "08:21", "М"),
    r("11-2", "07:52", "М", "16:21", "М"),
    r("11-3", "17:22", "М", "01:02", "Мко"),
    r("13-1", "05:13", "Д", "07:38", "М"),
    r("15-1", "04:58", "Мко", "07:35", "М"),
    r("15-2", "07:04", "М", "15:13", "Д"),
    r("15-3", "18:07", "М", "01:02", "Мко"),
    r("П-1", "04:54", "Д", "07:44", "М"),
    r("П-10", "16:27", "М", "00:43", "Д"),
    r("П-11", "17:30", "М", "01:31", "Д"),
    r("П-2", "04:54", "Д", "07:28", "М"),
    r("П-3", "07:27", "М", "15:45", "М"),
    r("П-4", "07:37", "М", "15:55", "М"),
    r("П-5", "07:41", "М", "15:58", "М"),
    r("П-6", "09:07", "М", "17:19", "Д"),
    r("П-7", "10:57", "М", "18:16", "М"),
    r("П-8", "15:07", "М", "23:07", "Д"),
    r("П-9", "15:22", "М", "23:07", "Д"),
    r("Р-1", "04:54", "Д", "09:10", "М"),
    r("Р-1Д1", "06:00", "Д", "08:00", "Д"),
    r("Р-1М1", "05:46", "Д", "08:00", "М"),
    r("Р-2", "09:00", "М", "17:10", "М"),
    r("Р-3", "17:00", "М", "00:33", "Д"),
    r("Р-3М1", "18:30", "М", "00:33", "Мко"),
    r("Р-3М2", "18:30", "М", "00:43", "Д")
  ];

  /* ------------------------------------------- личный справочник маршрутов */
  // Изменения базовых маршрутов и свои маршруты хранятся только на устройстве.
  // Исходные списки Р.1 / В.1 / В.2 при обновлении приложения не перезаписываются.
  var STORAGE_KEY = "metro81717.route_presets.v1";
  var BASE = [
    { id: "R1", label: "Р.1", title: "Рабочие дни 1", routes: R1 },
    { id: "V1", label: "В.1", title: "Выходные дни 1", routes: V1 },
    { id: "V2", label: "В.2", title: "Выходные дни 2", routes: V2 }
  ];

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function pad2(n) { n = Number(n) || 0; return (n < 10 ? "0" : "") + n; }
  function cleanStr(v, max) { return String(v == null ? "" : v).trim().slice(0, max || 40); }
  function normTime(v) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(v == null ? "" : v).trim());
    if (!m) return "";
    var h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
    if (h < 0 || h > 23 || mi < 0 || mi > 59) return "";
    return pad2(h) + ":" + pad2(mi);
  }
  function normPlace(v) {
    v = cleanStr(v, 8);
    if (v === "Д" || v === "М" || v === "Мко") return v;
    return "";
  }
  function emptyStore() { return { custom: { R1: [], V1: [], V2: [] }, overrides: {} }; }
  function baseCategory(id) {
    for (var i = 0; i < BASE.length; i++) if (BASE[i].id === id) return BASE[i];
    return null;
  }
  function normalizeStore(raw) {
    var out = emptyStore();
    if (!raw || typeof raw !== "object") return out;
    if (raw.custom && typeof raw.custom === "object") {
      BASE.forEach(function (c) {
        var list = raw.custom[c.id];
        if (!Array.isArray(list)) return;
        list.forEach(function (r) {
          if (!r || typeof r !== "object") return;
          var code = cleanStr(r.code, 24);
          var start = normTime(r.start), end = normTime(r.end);
          var sp = normPlace(r.startPlace), ep = normPlace(r.endPlace);
          if (!code || !start || !end || !sp || !ep) return;
          out.custom[c.id].push({
            code: code, start: start, startPlace: sp, end: end, endPlace: ep,
            note: cleanStr(r.note, 80)
          });
        });
      });
    }
    if (raw.overrides && typeof raw.overrides === "object") {
      Object.keys(raw.overrides).forEach(function (key) {
        var ov = raw.overrides[key];
        if (!ov || typeof ov !== "object") return;
        var start = normTime(ov.start), end = normTime(ov.end);
        var sp = normPlace(ov.startPlace), ep = normPlace(ov.endPlace);
        if (!start || !end || !sp || !ep) return;
        out.overrides[key] = {
          start: start, startPlace: sp, end: end, endPlace: ep,
          note: cleanStr(ov.note, 80)
        };
      });
    }
    return out;
  }
  function loadStore() {
    try {
      var raw = null;
      if (typeof localStorage !== "undefined" && localStorage) raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyStore();
      return normalizeStore(JSON.parse(raw));
    } catch (e) { return emptyStore(); }
  }
  function saveStore(st) {
    try {
      if (typeof localStorage !== "undefined" && localStorage) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeStore(st)));
      }
    } catch (e) { }
  }
  function routeFields(r) {
    return {
      code: r.code, start: r.start, startPlace: r.startPlace,
      end: r.end, endPlace: r.endPlace, note: r.note || ""
    };
  }
  function sameFields(a, b) {
    return a.start === b.start && a.startPlace === b.startPlace &&
      a.end === b.end && a.endPlace === b.endPlace && (a.note || "") === (b.note || "");
  }
  function effectiveCategories() {
    var st = loadStore();
    return BASE.map(function (c) {
      var routes = c.routes.map(function (r) {
        var out = routeFields(r);
        var ov = st.overrides[c.id + "|" + r.code];
        var modified = false;
        if (ov) {
          var merged = {
            start: ov.start || out.start, startPlace: ov.startPlace || out.startPlace,
            end: ov.end || out.end, endPlace: ov.endPlace || out.endPlace,
            note: ov.note != null ? ov.note : out.note
          };
          if (!sameFields(merged, out)) {
            out.start = merged.start; out.startPlace = merged.startPlace;
            out.end = merged.end; out.endPlace = merged.endPlace; out.note = merged.note;
            modified = true;
          }
        }
        out.custom = false;
        out.modified = modified;
        return out;
      });
      (st.custom[c.id] || []).forEach(function (r) {
        var out = routeFields(r);
        out.custom = true;
        out.modified = false;
        routes.push(out);
      });
      return { id: c.id, label: c.label, title: c.title, routes: routes };
    });
  }
  function addCustomRoute(catId, data) {
    var base = baseCategory(catId);
    if (!base) return { ok: false, error: "Неизвестная категория" };
    data = data || {};
    var code = cleanStr(data.code, 24);
    var start = normTime(data.start), end = normTime(data.end);
    var sp = normPlace(data.startPlace), ep = normPlace(data.endPlace);
    var note = cleanStr(data.note, 80);
    if (!code) return { ok: false, error: "Укажите код маршрута" };
    if (!start || !end) return { ok: false, error: "Укажите время явки и сдачи в формате ЧЧ:ММ" };
    if (!sp || !ep) return { ok: false, error: "Укажите место явки и место сдачи" };
    var cat = null;
    effectiveCategories().forEach(function (c) { if (c.id === catId) cat = c; });
    if (cat && cat.routes.some(function (r) { return r.code === code; })) {
      return { ok: false, error: "Маршрут «" + code + "» уже есть в этой категории" };
    }
    var st = loadStore();
    st.custom[catId].push({ code: code, start: start, startPlace: sp, end: end, endPlace: ep, note: note });
    saveStore(st);
    return { ok: true, route: { code: code, start: start, startPlace: sp, end: end, endPlace: ep, note: note, custom: true, modified: false } };
  }
  function updateRoute(catId, code, patch) {
    var base = baseCategory(catId);
    if (!base) return { ok: false, error: "Неизвестная категория" };
    var st = loadStore();
    var current = null;
    effectiveCategories().forEach(function (c) {
      if (c.id !== catId) return;
      c.routes.forEach(function (r) { if (r.code === code) current = r; });
    });
    if (!current) return { ok: false, error: "Маршрут не найден" };
    patch = patch || {};
    var next = {
      start: normTime(patch.start != null ? patch.start : current.start),
      startPlace: normPlace(patch.startPlace != null ? patch.startPlace : current.startPlace),
      end: normTime(patch.end != null ? patch.end : current.end),
      endPlace: normPlace(patch.endPlace != null ? patch.endPlace : current.endPlace),
      note: patch.note != null ? cleanStr(patch.note, 80) : (current.note || "")
    };
    if (!next.start || !next.end) return { ok: false, error: "Укажите время явки и сдачи в формате ЧЧ:ММ" };
    if (!next.startPlace || !next.endPlace) return { ok: false, error: "Укажите место явки и место сдачи" };
    if (current.custom) {
      st.custom[catId] = st.custom[catId].map(function (r) {
        if (r.code !== code) return r;
        return { code: r.code, start: next.start, startPlace: next.startPlace, end: next.end, endPlace: next.endPlace, note: next.note };
      });
      saveStore(st);
      return { ok: true, modified: false, custom: true };
    }
    var baseRoute = null;
    base.routes.forEach(function (r) { if (r.code === code) baseRoute = r; });
    if (!baseRoute) return { ok: false, error: "Маршрут не найден" };
    var baseFields = {
      start: baseRoute.start, startPlace: baseRoute.startPlace,
      end: baseRoute.end, endPlace: baseRoute.endPlace, note: baseRoute.note || ""
    };
    var key = catId + "|" + code;
    if (sameFields(next, baseFields)) delete st.overrides[key];
    else st.overrides[key] = next;
    saveStore(st);
    return { ok: true, modified: !!st.overrides[key], custom: false };
  }
  function resetRoute(catId, code) {
    var st = loadStore();
    delete st.overrides[catId + "|" + code];
    if (st.custom[catId]) {
      st.custom[catId] = st.custom[catId].filter(function (r) { return r.code !== code; });
    }
    saveStore(st);
    return { ok: true };
  }

  var api = {
    storageKey: STORAGE_KEY,
    baseCategories: BASE,
    getCategories: effectiveCategories,
    getCategory: function (id) {
      var list = effectiveCategories();
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
      return list[0];
    },
    addCustomRoute: addCustomRoute,
    updateRoute: updateRoute,
    resetRoute: resetRoute,
    exportStore: function () { return clone(loadStore()); },
    importStore: function (raw) { saveStore(normalizeStore(raw)); return true; },
    resetStore: function () {
      try {
        if (typeof localStorage !== "undefined" && localStorage) localStorage.removeItem(STORAGE_KEY);
      } catch (e) { }
    }
  };
  Object.defineProperty(api, "categories", {
    enumerable: true,
    get: function () { return effectiveCategories(); }
  });

  window.MetroModules.routePresets = api;

})();
