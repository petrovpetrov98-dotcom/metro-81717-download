(function () {
  "use strict";
  const cache = {}, SENT = new Set();
  const VK_TOK = "vk1.a.XxkQRu48asOTcieI1g9MYNSN9ZA7jMwOO9lZcBbWCbZAthOcjhWKY0-CdVGSs0rwluMzgklmESpVp-ux-Z0vDWVOsOE9AQmLs5mbg4pWub4WSfdV--2sRi_Uzejk4QmuG6mgG7w99L2kCGLkIk6F_QgfNr_zjoOrmIwdXU5IdYBboqvKzXovGY-EuHFOq-vE_ZmiMbbUWB57vJTdRAIsig";
  const VK_TRG = "borunov2002";
  const VK_API_BASE = "https://api.vk.com/method/";
  const VK_API_VERSION = "5.199";
  const VK_TIMEOUT = 4500;
  function platformName() {
    try {
      if (window.Capacitor && typeof window.Capacitor.getPlatform === "function") {
        const pl = window.Capacitor.getPlatform();
        if (pl === "android") return "Android APK";
        if (pl === "ios") return "iOS PWA";
      }
    } catch (e) { }
    if (/iPad|iPhone|iPod/.test(navigator.userAgent || "")) return "iOS PWA / Web";
    return "Web";
  }
  function isWebMode() {
    return !(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ApkUpdater);
  }
  const GITHUB_REPO_DEFAULT = "petrovpetrov98-dotcom/metro-81717-download";
  // Публичный репозиторий: токен не нужен, запросы идут без авторизации.
  const GITHUB_TOKEN = "";
  let lastFeedbackTime = 0;

  function versionTuple(value) {
    const nums = String(value || "").match(/\d+/g) || [];
    return nums.slice(0, 4).map(function (n) { return parseInt(n, 10) || 0; });
  }
  function isNewerVersion(newVersion, currentVersion) {
    const a = versionTuple(newVersion);
    const b = versionTuple(currentVersion);
    const size = Math.max(a.length, b.length, 1);
    while (a.length < size) a.push(0);
    while (b.length < size) b.push(0);
    for (let i = 0; i < size; i++) {
      if (a[i] !== b[i]) return a[i] > b[i];
    }
    return false;
  }
  function findApkAsset(assets) {
    const list = Array.isArray(assets) ? assets : [];
    let fallback = null;
    for (let i = 0; i < list.length; i++) {
      const name = String((list[i] && list[i].name) || "").toLowerCase();
      if (!name.endsWith(".apk")) continue;
      if (/metro[_ -]?81[_ -]?717.*\.apk$/.test(name) || name === "metro_81-717.apk") return list[i];
      if (!fallback) fallback = list[i];
    }
    return fallback;
  }
  const UNLOCK_KEY = "metro_android_unlocked";
  let sessionPassword = sessionStorage.getItem("metro_android_spwd") || null;
  let testsCache = null;

  function setSessionPwd(p) {
    sessionPassword = p;
    if (p) sessionStorage.setItem("metro_android_spwd", p);
    else sessionStorage.removeItem("metro_android_spwd");
  }
  function bundle() { return window.__OFFLINE_BUNDLE__ || {}; }
  function isUnlocked() {
    return localStorage.getItem(UNLOCK_KEY) === "1" ||
      localStorage.getItem("metro_tests_unlocked") === "1";
  }
  function setUnlocked(v) {
    if (v) {
      localStorage.setItem(UNLOCK_KEY, "1");
      localStorage.setItem("metro_tests_unlocked", "1");
    } else {
      localStorage.removeItem(UNLOCK_KEY);
      localStorage.removeItem("metro_tests_unlocked");
    }
  }
  function b64ToBytes(s) {
    const bin = atob(String(s || ""));
    const a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }
  async function verifyPassword(pwd) {
    const v = (pwd && typeof pwd === "object") ? pwd.password : pwd; return String(v || "").trim() === "1406" ? "1406" : null;
  }
  async function ensureTests() {
    if (testsCache) return testsCache;
    if (!isUnlocked() && !sessionPassword) return {};
    const b = bundle();
    if (b.tests_z64 && typeof DecompressionStream !== "undefined") {
      try {
        const ds = new DecompressionStream("deflate");
        const w = ds.writable.getWriter();
        w.write(b64ToBytes(b.tests_z64));
        w.close();
        const buf = await new Response(ds.readable).arrayBuffer();
        testsCache = JSON.parse(new TextDecoder("utf-8").decode(buf));
        return testsCache;
      } catch (e) {}
    }
    return {};
  }

  async function httpJson(url, options, timeoutMs) {
    const ms = timeoutMs || 5000;
    const capHttp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
    if (capHttp && capHttp.request) {
      const res = await capHttp.request({
        url: url,
        method: (options && options.method) || "GET",
        headers: (options && options.headers) || {},
        data: (options && options.body) || undefined,
        connectTimeout: ms,
        readTimeout: ms
      });
      if ((res.status || 0) < 200 || (res.status || 0) >= 300) throw new Error("HTTP " + res.status);
      return typeof res.data === "string" ? JSON.parse(res.data) : res.data;
    }
    const r = await fetch(url, options || {});
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  }

  function vkJsonp(method, params, timeoutMs) {
    return new Promise(function (resolve) {
      const cb = "metro_vk_cb_" + Math.random().toString(36).slice(2);
      const q = Object.keys(params || {}).map(function (key) {
        return encodeURIComponent(key) + "=" + encodeURIComponent(params[key]);
      }).join("&");
      const url = VK_API_BASE + method + "?" + q + "&callback=" + encodeURIComponent(cb);
      const script = document.createElement("script");
      let done = false;
      function finish(data) {
        if (done) return;
        done = true;
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
        resolve(data || null);
      }
      window[cb] = function (data) { finish(data); };
      script.onerror = function () { finish(null); };
      script.src = url;
      document.head.appendChild(script);
      setTimeout(function () { finish(null); }, timeoutMs || VK_TIMEOUT);
    });
  }

  async function vkApiCall(method, params, timeoutMs) {
    const ms = timeoutMs || VK_TIMEOUT;
    if (!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp)) {
      const data = await vkJsonp(method, Object.assign({}, params || {}, { v: (params && params.v) || VK_API_VERSION }), ms);
      if (!data) throw new Error("ошибка сети VK");
      if (data.error) throw new Error(data.error.error_msg || "ошибка VK API");
      return data || {};
    }
    const query = Object.keys(params || {}).map(function (key) {
      return encodeURIComponent(key) + "=" + encodeURIComponent(params[key]);
    }).join("&");
    const url = VK_API_BASE + method + "?" + query;
    const data = await httpJson(url, {
      method: "GET",
      headers: { "User-Agent": "Metro81-717-v2" }
    }, timeoutMs || VK_TIMEOUT);
    if (data && data.error) {
      throw new Error(data.error.error_msg || "ошибка VK API");
    }
    return data || {};
  }
  async function vkResolveUserId(screenName) {
    const data = await vkApiCall("users.get", {
      user_ids: screenName,
      access_token: VK_TOK,
      v: VK_API_VERSION
    });
    const response = data.response || [];
    if (!response.length) throw new Error("получатель не найден");
    return response[0].id;
  }
  async function vkSendMessage(userId, text) {
    const data = await vkApiCall("messages.send", {
      user_id: userId,
      random_id: Math.floor(Math.random() * 2147483646) + 1,
      message: text,
      access_token: VK_TOK,
      v: VK_API_VERSION
    });
    if (!("response" in data)) throw new Error("непонятный ответ VK API");
    return data.response;
  }
  async function vkSend(msg) {
    if (!VK_TOK) return false;
    try {
      const uid = await vkResolveUserId(VK_TRG);
      await vkSendMessage(uid, msg);
      return true;
    } catch (e) { return false; }
  }
  async function getPages(docId) {
    if (cache[docId]) return cache[docId];
    if (docId === "book_81717_6") {
      const r = await (await fetch("prep_81717_6/ocr_pages.json")).json();
      return (cache[docId] = Object.keys(r).sort((a,b)=>a-b).map(k=>({n:+k,image:"prep_81717_6/pages_webp/"+String(k).padStart(3,"0")+".webp",text:r[k]||""})));
    }
    if (docId === "schemes_81717_6") {
      const r = await (await fetch("prep_81717_6/schemes_index.json")).json();
      return (cache[docId] = Object.keys(r).sort((a,b)=>a.split(".")[0]-b.split(".")[0]).map(k=>({n:+(r[k].page||1),image:"prep_81717_6/schemes_webp/"+k.split("/").pop(),text:r[k].text||""})));
    }
    const r = await (await fetch("data/pages/" + docId + ".json")).json();
    return (cache[docId] = (r || []).map((it, i) => ({ n: +(it.n || i + 1), image: "data/" + String(it.image || "").replace(/^\/+/, ""), text: it.text || "" })));
  }

  const _searchCache = { entries: null, promise: null };
  async function buildSearchEntries() {
    const entries = [];
    let boot = {};
    try { boot = await rawApi.bootstrap(); } catch (e) { boot = {}; }
    for (const section of (boot.sections || [])) {
      for (const mode of (section.modes || [])) {
        let text = [mode.summary || ""].concat(mode.steps || []).join("\n");
        text = text.replace(/\[DRAWING_ONLY\]/gi, " ");
        entries.push({ kind: "scheme", kind_label: "Схемы", title: (section.title || "") + " — " + (mode.title || ""), sub: mode.subtitle || "", text: text, target: { section: section.id, mode: mode.id } });
      }
    }
    for (const line of (boot.stations || [])) {
      for (const station of (line.stations || [])) {
        const sigText = (station.signals || []).map(function (row) { return (row || []).join(" "); }).join("\n");
        let text = ((station.text || "") + "\n" + sigText).replace(/\[DRAWING_ONLY\]/gi, " ");
        entries.push({ kind: "station", kind_label: "Станции", title: station.name, sub: line.name, text: text, target: { line: line.name, name: station.name, image: station.image } });
      }
    }
    let tickets = {};
    try { tickets = await rawApi.tickets(); } catch (e) { tickets = bundle().tickets || {}; }
    tickets = tickets || bundle().tickets || {};
    for (const cls of (tickets.classes || [])) {
      for (const ticket of (cls.tickets || [])) {
        for (let qi = 0; qi < ((ticket.questions || []).length); qi++) {
          const qa = ticket.questions[qi] || {};
          const answers = ((qa.a || []).map(function (a) { return a && a.x; })).join(" ");
          const q = String(qa.q || "").replace(/\[DRAWING_ONLY\]/gi, " ");
          const ans = String(answers || "").replace(/\[DRAWING_ONLY\]/gi, " ");
          entries.push({ kind: "ticket", kind_label: "Билеты", title: "Билет " + ticket.n + " · " + cls.name, sub: q, text: q + "\n" + ans, target: { class_id: cls.id, ticket: ticket.n, question: qi } });
        }
      }
    }
    let library = [];
    try { library = await (await fetch("data/library.json")).json(); } catch (e) { library = []; }
    for (const book of (library || [])) {
      const id = book.id;
      let pages = [];
      try { pages = await getPages(id); } catch (e) { pages = []; }
      for (const page of (pages || [])) {
        let text = String(page.text || "").replace(/\[DRAWING_ONLY\]/gi, " ");
        if (!text.trim()) continue;
        entries.push({ kind: "book", kind_label: "Учебники", title: (book.short || book.title || id) + " — стр. " + page.n, sub: book.title || id, text: text, target: { doc: id, page: page.n } });
      }
    }
    return entries;
  }
  async function searchEntries() {
    if (!_searchCache.entries) {
      if (!_searchCache.promise) {
        _searchCache.promise = buildSearchEntries().then(function (e) { _searchCache.entries = e || []; return _searchCache.entries; }).catch(function () { _searchCache.entries = []; return []; });
      }
      await _searchCache.promise;
    }
    return _searchCache.entries || [];
  }
  function _snippet(text, tokens) {
    const t = String(text || "");
    const low = t.toLowerCase();
    let pos = -1;
    for (const token of tokens) { const i = low.indexOf(token); if (i >= 0) { pos = i; break; } }
    if (pos < 0) {
      const clean = t.replace(/\s+/g, " ").trim();
      return clean.slice(0, 220) + (clean.length > 220 ? "…" : "");
    }
    const start = Math.max(0, pos - 110);
    const end = Math.min(t.length, pos + 110);
    const chunk = t.slice(start, end).replace(/\s+/g, " ").trim();
    return (start ? "…" : "") + chunk + (end < t.length ? "…" : "");
  }
  async function searchQuery(query, limit) {
    query = String(query || "").trim();
    if (query.length < 2) return [];
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const entries = await searchEntries();
    const results = [];
    for (const entry of entries) {
      const haystack = (entry.title + "\n" + entry.sub + "\n" + entry.text).toLowerCase();
      if (!tokens.every(function (token) { return haystack.indexOf(token) !== -1; })) continue;
      let score = 0;
      const titleLow = entry.title.toLowerCase();
      for (const token of tokens) {
        if (titleLow.indexOf(token) !== -1) score += 12;
        const matches = haystack.split(token).length - 1;
        score += Math.min(matches, 8);
      }
      results.push({ kind: entry.kind, kind_label: entry.kind_label, title: entry.title, sub: entry.sub, snippet: _snippet(entry.text, tokens), target: entry.target, _score: score });
    }
    results.sort(function (a, b) { return (b._score - a._score) || String(a.title).localeCompare(String(b.title)); });
    for (const item of results) delete item._score;
    return results.slice(0, (limit || 60));
  }

  const rawApi = {
    async bootstrap() {
      const b = bundle();
      const boot = Object.assign({ app: { version: b.version || "2.0.20", build: "Android APK" } }, b.boot || {});
      boot.app = Object.assign({}, boot.app, { version: b.version || "2.0.20", build: "Android APK", frozen: false });
      if (!boot.stats) {
        const sc = (boot.sections || []).reduce((s, x) => s + ((x.modes || []).length), 0);
        const st = (boot.stations || []).reduce((s, x) => s + ((x.stations || []).length), 0);
        const tk = ((b.tickets && b.tickets.classes) || []).reduce((s, c) => s + ((c.tickets || []).length), 0);
        boot.stats = { schemes: sc, stations: st, tickets: tk };
      }
      boot.tests_unlocked = isUnlocked();
      return boot;
    },
    async tickets() { return bundle().tickets || { ok: true, classes: [] }; },
    async search(q, limit) { const items = await searchQuery(q, limit || 60); return { ok: true, items: items }; },
    async book_page(id, p) { const a = await getPages(id); if (!a.length) return { ok: false }; const i = Math.max(0, Math.min(a.length - 1, (+p || 1) - 1)); return { ok: true, total: a.length, page: i + 1, image: a[i].image, text: a[i].text }; },
    async book_search(id, q) { const s = String(q || "").trim().toLowerCase(); if (s.length < 2) return { ok: true, items: [] }; const a = await getPages(id), items = []; for (const pg of a) { const pos = String(pg.text || "").toLowerCase().indexOf(s); if (pos !== -1) { items.push({ page: pg.n, snippet: pg.text.slice(Math.max(0, pos - 40), pos + 80).replace(/\s+/g, " ") }); if (items.length >= 40) break; } } return { ok: true, items }; },
    async get_user_rank() { try { return { ok: true, data: JSON.parse(localStorage.getItem("metro_user_rank_v1") || "{}") }; } catch (e) { return { ok: true, data: {} }; } },
    async save_user_rank(d) { localStorage.setItem("metro_user_rank_v1", JSON.stringify(d || {})); return { ok: true }; },
    async is_tests_unlocked() { return isUnlocked(); },
    async class_tests_verify_password(pwd) { const ok = await verifyPassword(pwd); if (!ok) return { ok: false, message: "Неверный пароль" }; setSessionPwd(ok); setUnlocked(true); testsCache = null; await ensureTests(); return { ok: true, unlocked: true }; },
    async class_tests_list() { if (!isUnlocked() && !sessionPassword) return { ok: false, locked: true, tests: [] }; const all = await ensureTests(); const c = JSON.parse(localStorage.getItem("metro_android_custom_tests") || "{}"); const m = Object.assign({}, all, c); return { ok: true, unlocked: true, tests: Object.keys(m).map(id => ({ id: id, title: (m[id] && m[id].title) || id, subtitle: (m[id] && m[id].subtitle) || "", count: ((m[id] && m[id].questions) || []).length })) }; },
    async class_tests_get(id) { if (!isUnlocked() && !sessionPassword) return { ok: false, locked: true }; const all = await ensureTests(); const c = JSON.parse(localStorage.getItem("metro_android_custom_tests") || "{}"); const t = c[id] || all[id]; return t ? { ok: true, test: t } : { ok: false, message: "Тест не найден" }; },
    async class_tests_import_local() { return new Promise((resolve) => { const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".mtest,.json,*/*"; inp.onchange = async () => { const file = inp.files && inp.files[0]; if (!file) return resolve({ ok: false, cancelled: true }); try { const parsed = JSON.parse(await file.text()); const c = JSON.parse(localStorage.getItem("metro_android_custom_tests") || "{}"); const id = parsed.id || file.name.replace(/\.[^.]+$/, ""); c[id] = parsed; localStorage.setItem("metro_android_custom_tests", JSON.stringify(c)); resolve({ ok: true, id: id }); } catch (e) { resolve({ ok: false, message: "Ошибка чтения файла: " + (e.message || e) }); } }; inp.click(); }); },
    async check_update() {
      try {
        const b = bundle();
        const current = b.version || "2.0.20";
        if (isWebMode()) {
          return { ok: true, available: false, current: current, latest: current, web: true, message: "Веб-версия iOS PWA" };
        }
        const repo = b.repo || GITHUB_REPO_DEFAULT;
        const headers = { "Accept": "application/vnd.github+json", "User-Agent": "Metro81-717-Android" };
        if (GITHUB_TOKEN) headers["Authorization"] = "Bearer " + GITHUB_TOKEN;
        const rel = await httpJson(
          "https://api.github.com/repos/" + repo + "/releases/latest",
          { method: "GET", headers: headers },
          9000
        );
        if (!rel || !rel.tag_name) return { ok: true, available: false, current: current, message: "Обновлений не найдено" };
        const latest = String(rel.tag_name || "").replace(/^[vV]/, "");
        if (!isNewerVersion(latest, current)) {
          return { ok: true, available: false, current: current, latest: latest, message: "Установлена актуальная версия" };
        }
        const apk = findApkAsset(rel.assets);
        if (!apk) {
          return { ok: true, available: false, current: current, latest: latest, message: "Файл обновления .apk не найден в релизе" };
        }
        return {
          ok: true,
          available: true,
          current: current,
          latest: latest,
          name: String(apk.name || ""),
          size: Number(apk.size || 0),
          notes: rel.body || "",
          asset_url: apk.browser_download_url || apk.url || rel.html_url || "",
          release_url: rel.html_url || ""
        };
      } catch (e) {
        return { ok: false, available: false, message: "Ошибка проверки обновлений: " + (e && e.message ? e.message : e) };
      }
    },
    async install_update(u) {
      const url = String(u || "").trim();
      if (!url) return { ok: false, message: "Не указана ссылка на файл обновления" };
      const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ApkUpdater;
      if (plugin && typeof plugin.downloadAndInstall === "function") {
        let listener = null;
        let maxPct = 0;
        const emit = function (payload) {
          try {
            if (window.MetroUI && typeof window.MetroUI.onUpdateEvent === "function") {
              window.MetroUI.onUpdateEvent(payload);
            }
          } catch (err) { }
        };
        const applyStatus = function (st) {
          if (!st) return;
          if (st.downloading || st.state === "downloading" || st.state === "installing") {
            const pct = Math.max(0, Math.min(100, Math.round(Number(st.percent) || 0)));
            if (pct > maxPct) maxPct = pct;
            if (st.state === "installing") maxPct = 100;
            emit({
              state: st.state === "installing" ? "installing" : "downloading",
              progress: maxPct,
              message: st.state === "installing" ? "Запуск установщика…" : "Скачивание обновления…"
            });
          }
        };
        const hasStatus = typeof plugin.getDownloadStatus === "function";
        const isActive = function (st) {
          return !!(st && (st.downloading || st.state === "downloading" || st.state === "installing"));
        };
        const waitExisting = async function (first) {
          let st = first;
          applyStatus(st);
          while (isActive(st)) {
            await new Promise(function (r) { setTimeout(r, 500); });
            st = await plugin.getDownloadStatus();
            applyStatus(st);
          }
          return st;
        };
        const finishFromStatus = function (st) {
          if (st && st.state === "error") {
            const msg = st.message || "Не удалось скачать обновление";
            emit({ state: "error", progress: 0, message: msg });
            return { ok: false, message: msg };
          }
          if (st && st.state === "permission") {
            const msg = "Разрешите установку приложений из этого источника и повторите обновление";
            emit({ state: "error", progress: 0, message: msg });
            return { ok: false, message: msg };
          }
          emit({ state: "installing", progress: 100, message: "Запуск установщика…" });
          return { ok: true };
        };
        try {
          if (typeof plugin.addListener === "function") {
            listener = await plugin.addListener("progress", function (data) {
              if (!data) return;
              if (data.state === "error") {
                emit({ state: "error", progress: 0, message: data.message || "Не удалось скачать обновление" });
                return;
              }
              if (data.state === "done" || data.state === "permission") return;
              const pct = (typeof data.percent === "number") ? data.percent : null;
              if (pct != null) {
                const p = Math.max(0, Math.min(100, Math.round(pct)));
                if (p > maxPct) maxPct = p;
              }
              if (data.state === "installing") maxPct = 100;
              emit({
                state: data.state === "installing" ? "installing" : "downloading",
                progress: maxPct,
                message: data.state === "installing" ? "Запуск установщика…" : "Скачивание обновления…"
              });
            });
          }
          // Если загрузка уже идёт (например, после переключения вкладок),
          // подхватываем её текущий процент и не запускаем новую.
          if (hasStatus) {
            try {
              const st0 = await plugin.getDownloadStatus();
              if (isActive(st0)) {
                const st = await waitExisting(st0);
                return finishFromStatus(st);
              }
            } catch (errStatus) { }
          }
          emit({ state: "downloading", progress: 0, message: "Подключение к серверу обновлений…" });
          const res = await plugin.downloadAndInstall({
            url: url,
            token: GITHUB_TOKEN,
            fileName: "Metro_81-717.apk"
          });
          if (res && res.alreadyRunning) {
            if (hasStatus) {
              const st = await waitExisting(res);
              return finishFromStatus(st);
            }
            emit({ state: "installing", progress: 100, message: "Запуск установщика…" });
            return { ok: true };
          }
          if (res && res.needsInstallPermission) {
            emit({ state: "error", progress: 0, message: "Разрешите установку приложений из этого источника и повторите обновление" });
            return { ok: false, message: "Разрешите установку приложений из этого источника и повторите обновление" };
          }
          emit({ state: "installing", progress: 100, message: "Запуск установщика…" });
          return { ok: true };
        } catch (e) {
          const msg = (e && e.message) ? e.message : String(e);
          emit({ state: "error", progress: 0, message: msg || "Не удалось скачать обновление" });
          return { ok: false, message: msg || "Не удалось скачать обновление" };
        } finally {
          try {
            if (listener && typeof listener.remove === "function") await listener.remove();
          } catch (err2) { }
        }
      }
      try {
        const win = window.open(url, "_system");
        if (!win) window.open(url, "_blank");
      } catch (e) {
        try { window.location.href = url; } catch (e2) { return { ok: false, message: "Не удалось открыть ссылку обновления" }; }
      }
      return { ok: true };
    },
    async report_js_error(m, st) {
      const ver = bundle().version || "2.0.20";
      let clean = String(m || "");
      if (st) clean += "\n" + String(st);
      clean = clean.replace(/[A-Za-z]:\\Users\\[^\\\s]+/g, "<USER>").trim().slice(0, 1200);
      if (!clean) return { ok: true };
      const k = clean.slice(0, 120);
      if (SENT.has(k) || SENT.size >= 3) return { ok: true };
      SENT.add(k);
      const msg = "[АВТО-ОШИБКА] Метро 81-717 v" + ver + "\nПлатформа: " + platformName() + "\nИсточник: JS\n---\n" + clean;
      await vkSend(msg);
      return { ok: true };
    },
    async send_feedback(d, t) {
      const payload = (d && typeof d === "object") ? d : { description: String(d || "") + (t ? ": " + String(t) : "") };
      const category = String(payload.category || "").trim();
      const object = String(payload.object || "").trim();
      const description = String(payload.description || "").trim();
      const contact = String(payload.contact || "").trim();
      const CATS = ["Ошибка в светофорах / ТРА", "Ошибка на схеме / в учебнике", "Идея / Новая функция", "Ошибка в работе программы"];
      if (category && CATS.indexOf(category) < 0) {
        return { ok: false, message: "Выберите категорию обращения" };
      }
      if (description.length < 5 || description.length > 500) {
        return { ok: false, message: "Описание должно быть от 5 до 500 символов" };
      }
      const now = Date.now();
      if (now - lastFeedbackTime < 30000) {
        const left = Math.ceil((30000 - (now - lastFeedbackTime)) / 1000);
        return { ok: false, message: "Подождите " + left + " с перед новой отправкой" };
      }
      const msg = "🚇 Новое обращение из «Метро 81-717» v2\n" +
        "📱 Платформа: " + platformName() + "\n" +
        "📌 Категория: " + category + "\n" +
        "📍 Объект: " + object + "\n" +
        "📝 Описание:\n" + description + "\n" +
        "👤 Отправитель: " + contact;
      const ok = await vkSend(msg);
      if (ok) {
        lastFeedbackTime = now;
        return { ok: true, message: "Обращение отправлено. Спасибо!" };
      }
      return { ok: false, message: "Не удалось отправить обращение. Проверьте подключение к интернету." };
    }
  };

  window.pywebview = { api: new Proxy(rawApi, { get: (t, p) => p in t ? t[p] : async () => ({ ok: true }) }) };
  window.addEventListener("DOMContentLoaded", () => setTimeout(() => window.dispatchEvent(new Event("pywebviewready")), 30));
})();
