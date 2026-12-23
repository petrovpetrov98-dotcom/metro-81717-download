(function () {
  "use strict";
  const LS_KEY = "metro_user_rank_v1";
  const KEYS = ["tickets", "schemes", "stations", "books", "tests"];
  const RANKS = [
    { min: 0,   title: "Помощник машиниста",             type: "junior",  stars: 0 },
    { min: 15,  title: "Машинист без класса",            type: "driver",  stars: 0 },
    { min: 35,  title: "Машинист 3-го класса",           type: "driver",  stars: 1 },
    { min: 65,  title: "Машинист 2-го класса",           type: "driver",  stars: 2 },
    { min: 105, title: "Машинист 1-го класса",           type: "driver",  stars: 3 },
    { min: 155, title: "Машинист-инструктор",            type: "senior",  stars: 1 },
    { min: 215, title: "Зам. начальника электродепо",    type: "senior",  stars: 2 },
    { min: 285, title: "Начальник электродепо",          type: "senior",  stars: 3 },
    { min: 365, title: "Главный ревизор по безопасности",type: "chief",   stars: 1 },
    { min: 450, title: "Директор метрополитена",         type: "director",stars: 2 }
  ];

  function empty() {
    return { tickets: [], schemes: [], stations: [], books: [], tests: [] };
  }

  function merge(a, b) {
    const out = empty();
    KEYS.forEach((k) => {
      const s = new Set();
      if (a && Array.isArray(a[k])) a[k].forEach((x) => s.add(String(x)));
      if (b && Array.isArray(b[k])) b[k].forEach((x) => s.add(String(x)));
      out[k] = Array.from(s);
    });
    return out;
  }

  function loadLocal() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      return raw ? merge(empty(), JSON.parse(raw)) : empty();
    } catch (e) {
      return empty();
    }
  }

  function saveLocal(data) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(data)); } catch (e) {}
  }

  let progress = loadLocal();
  let syncDone = false;

  function score() {
    return (progress.tickets.length * 2) +
           (progress.schemes.length * 3) +
           (progress.stations.length * 2) +
           (progress.books.length * 1) +
           (progress.tests.length * 5);
  }

  function info() {
    const s = score();
    let cur = RANKS[0], next = RANKS[1] || null;
    for (let i = 0; i < RANKS.length; i++) {
      if (s >= RANKS[i].min) { cur = RANKS[i]; next = RANKS[i + 1] || null; }
    }
    return { cur, next, s };
  }

  function svg(r, w, h) {
    let base = "";
    if (r.type === "junior") {
      base = `<rect x="4" y="32.2" width="18" height="1.5" fill="#fbbf24"/>`;
    } else if (r.type === "driver") {
      base = `<rect x="4" y="31.5" width="18" height="2.6" fill="#fbbf24"/>`;
    } else if (r.type === "senior") {
      base = `<rect x="4" y="31.5" width="18" height="2.4" fill="#fbbf24"/><rect x="4" y="27.8" width="18" height="2.4" fill="#fbbf24"/>`;
    } else if (r.type === "chief") {
      base = `<rect x="4" y="29" width="18" height="5" fill="#fbbf24"/><line x1="4" y1="31.5" x2="22" y2="31.5" stroke="#0f172a" stroke-width="0.9"/>`;
    } else if (r.type === "director") {
      base = `<rect x="4" y="28.5" width="18" height="5.5" fill="#fbbf24"/><path d="M7 25 Q13 21 19 25" fill="none" stroke="#fbbf24" stroke-width="1.4"/>`;
    }
    const isBig = r.type === "chief" || r.type === "director";
    const rad = isBig ? 2.7 : 2.1;
    const pos = r.stars === 1 ? [17] : r.stars === 2 ? [12, 21] : r.stars === 3 ? [9, 16.5, 24] : [];
    const stars = pos.map((y) => `<circle cx="13" cy="${y}" r="${rad}" fill="#fbbf24"/>`).join("");
    return `<svg viewBox="0 0 26 36" width="${w||15}" height="${h||21}" aria-hidden="true">
      <path d="M5 4 L13 1 L21 4 L22 34 H4 Z" fill="#0f172a" stroke="#fbbf24" stroke-width="1.3"/>
      ${base}${stars}
    </svg>`;
  }

  function modal() {
    const old = document.getElementById("rankModalOverlay");
    if (old) old.remove();
    const { cur, next, s } = info();
    const pct = next ? Math.min(100, Math.round(((s - cur.min) / (next.min - cur.min)) * 100)) : 100;
    const rows = RANKS.map((r) => `<div class="rank-row ${r.title===cur.title?"current":""} ${s>=r.min?"done":""}">
      ${svg(r,20,28)}
      <div style="flex:1"><strong>${r.title}</strong><div class="tiny muted">${r.min===0?"Стартовое звание":"От "+r.min+" очков"}</div></div>
      <span class="tiny">${r.title===cur.title?"Текущее":s>=r.min?"Получено":"Закрыто"}</span>
    </div>`).join("");
    const d = document.createElement("div");
    d.id = "rankModalOverlay"; d.className = "rank-modal-overlay";
    d.innerHTML = `<div class="rank-modal" style="max-height:86vh;display:flex;flex-direction:column">
      <div class="rank-modal-head">
        <div style="display:flex;align-items:center;gap:12px">${svg(cur,28,38)}<div><h3 style="margin:0">${cur.title}</h3><div class="tiny muted">Очков: ${s}${next?" · до «"+next.title+"» ещё "+(next.min-s):" · высшее звание"}</div></div></div>
        <button class="btn ghost small" id="closeRankModal">✕</button>
      </div>
      <div class="rank-bar"><div class="rank-bar-fill" style="width:${pct}%"></div></div>
      <div class="rank-stats" style="flex-wrap:wrap;gap:6px 12px">
        <span>Билетов: <b>${progress.tickets.length}</b> (+2)</span>
        <span>Схем: <b>${progress.schemes.length}</b> (+3)</span>
        <span>Станций: <b>${progress.stations.length}</b> (+2)</span>
        <span>Страниц: <b>${progress.books.length}</b> (+1)</span>
        <span>Тестов: <b>${progress.tests.length}</b> (+5)</span>
      </div>
      <div class="rank-list" style="overflow-y:auto;padding-right:4px">${rows}</div>
    </div>`;
    document.body.appendChild(d);
    d.onclick = (e) => { if (e.target === d) d.remove(); };
    document.getElementById("closeRankModal").onclick = () => d.remove();
  }

  function badge() {
    const h = document.getElementById("rankBadgeHost");
    if (!h) return;
    const { cur, s } = info();
    h.innerHTML = `<button class="rank-pill" id="rankPillBtn" title="Звание: ${cur.title} (${s} очков)">${svg(cur,15,21)}<span>${cur.title}</span></button>` +
      `<button class="rank-mini" id="rankMiniBtn" aria-label="Звание: ${cur.title}, ${s} очков" title="Звание: ${cur.title} (${s} очков)">${svg(cur,14,20)}<b>${s}</b></button>`;
    document.getElementById("rankPillBtn").onclick = modal;
    const mini = document.getElementById("rankMiniBtn");
    if (mini) mini.onclick = modal;
  }

  function persist() {
    saveLocal(progress);
    if (window.MetroApp && window.MetroApp.apiCall) {
      window.MetroApp.apiCall("save_user_rank", progress).then((res) => {
        if (res && res.data) {
          progress = merge(progress, res.data);
          saveLocal(progress);
          badge();
        }
      }).catch(() => {});
    }
  }

  function track(kind, id) {
    if (!id || !KEYS.includes(kind)) return;
    const k = String(id);
    if (!progress[kind].includes(k)) {
      const prev = info().cur.title;
      progress[kind].push(k);
      badge();
      persist();
      const nxt = info().cur.title;
      if (nxt !== prev && window.MetroApp && window.MetroApp.toast) {
        window.MetroApp.toast("Присвоено звание: " + nxt);
      }
    }
  }

  function init() {
    badge();
    if (syncDone) return;
    syncDone = true;
    if (window.MetroApp && window.MetroApp.apiCall) {
      window.MetroApp.apiCall("get_user_rank").then((r) => {
        progress = merge(progress, r);
        saveLocal(progress);
        badge();
        persist();
      }).catch(() => badge());
    }
  }

  window.MetroModules = window.MetroModules || {};
  window.MetroModules.ranks = { init, track, renderBadge: badge, openRankModal: modal };
})();