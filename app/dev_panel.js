(function () {
  "use strict";
  let pwd = "", clicks = 0, timer = null;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const deviceLabel = (v) => (v === "pc" ? "ПК" : v === "phone" ? "Телефон" : "Не указано");
  const close = () => { const el = document.getElementById("devModalOverlay"); if (el) el.remove(); };

  function openLogin() {
    if (pwd) { openDash(); return; }
    close();
    const w = document.createElement("div");
    w.id = "devModalOverlay"; w.className = "rank-modal-overlay";
    w.innerHTML = '<div class="rank-modal" style="max-width:360px"><div class="rank-modal-head"><h3 style="margin:0">Панель разработчика</h3><button class="btn ghost small" id="devX">✕</button></div><p class="tiny muted" style="margin:8px 0">Пароль:</p><input id="devIn" type="password" style="width:100%;padding:9px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text)"><div id="devEr" class="tiny" style="color:#f87171;min-height:18px;margin:6px 0"></div><button class="btn primary small" id="devGo" style="width:100%">Войти</button></div>';
    document.body.appendChild(w);
    w.onclick = (e) => { if (e.target === w) close(); };
    document.getElementById("devX").onclick = close;
    const inp = document.getElementById("devIn"), er = document.getElementById("devEr");
    const go = () => window.MetroApp.apiCall("dev_verify_password", inp.value).then((r) => {
      if (r && r.ok) { pwd = inp.value; openDash(); }
      else er.textContent = "Неверный пароль";
    }).catch(() => { er.textContent = "Ошибка проверки пароля"; });
    document.getElementById("devGo").onclick = go;
    inp.focus();
    inp.onkeydown = (e) => { if (e.key === "Enter") go(); };
  }

  function openDash() {
    close();
    const w = document.createElement("div");
    w.id = "devModalOverlay"; w.className = "rank-modal-overlay";
    w.innerHTML = '<div class="rank-modal" style="max-width:860px;max-height:90vh;display:flex;flex-direction:column"><div class="rank-modal-head"><div><h3 style="margin:0">Панель разработчика</h3><div class="tiny muted" id="devSub">Загрузка…</div></div><div style="display:flex;gap:6px"><button class="btn ghost small" id="devNet">Сеть</button><button class="btn ghost small" id="devPing">Пинг</button><button class="btn ghost small" id="devRef">Обновить</button><button class="btn ghost small" id="devX">✕</button></div></div><div id="devBody" style="overflow-y:auto;margin-top:12px;display:flex;flex-direction:column;gap:10px"></div></div>';
    document.body.appendChild(w);
    w.onclick = (e) => { if (e.target === w) close(); };
    document.getElementById("devX").onclick = close;
    document.getElementById("devRef").onclick = load;
    document.getElementById("devPing").onclick = () => window.MetroApp.apiCall("dev_force_ping", pwd).then((r) => {
      if (r && r.ok) {
        window.MetroApp.toast("Пинг отправлен");
        setTimeout(load, 1200);
      } else {
        window.MetroApp.toast((r && r.message) || "Не удалось отправить пинг", "err");
      }
    }).catch(() => window.MetroApp.toast("Ошибка отправки пинга", "err"));
    document.getElementById("devNet").onclick = () => window.MetroApp.apiCall("dev_diag_connections", pwd).then((r) => {
      const b = document.getElementById("devNetOut");
      if (b && r && r.diag) b.innerHTML = "ВК: <b>" + esc(r.diag.vk) + "</b> · GitHub: <b>" + esc(r.diag.github) + "</b>";
    }).catch(() => {
      const b = document.getElementById("devNetOut");
      if (b) b.textContent = "Не удалось проверить сеть";
    });

    function card(label, value, color) {
      return '<div style="padding:10px;border-radius:10px;border:1px solid var(--border);background:var(--bg)"><div class="tiny muted">' + esc(label) + '</div><div style="font-size:22px;font-weight:700' + (color ? ";color:" + color : "") + '">' + esc(value) + '</div></div>';
    }

    function load() {
      window.MetroApp.apiCall("dev_get_dashboard", pwd).then((d) => {
        if (!d || !d.ok) { pwd = ""; openLogin(); return; }
        const subEl = document.getElementById("devSub"), bodyEl = document.getElementById("devBody");
        if (!subEl || !bodyEl) return;
        const bootVer = window.MetroApp && window.MetroApp.boot && window.MetroApp.boot.app && window.MetroApp.boot.app.version;
        subEl.textContent = "ID: " + (d.local_id || "—") + " · v" + (d.version || bootVer || "—");
        const vk = d.vk || {};
        const rows = (vk.recent || []).map((u) => '<tr><td style="padding:4px 8px;border-bottom:1px solid var(--border)"><code>' + esc(u.id) + '</code></td><td style="padding:4px 8px;border-bottom:1px solid var(--border)">v' + esc(u.ver) + '</td><td style="padding:4px 8px;border-bottom:1px solid var(--border)"><span class="badge ' + (u.device === "pc" ? "blue" : u.device === "phone" ? "amber" : "") + '">' + esc(deviceLabel(u.device)) + '</span></td><td style="padding:4px 8px;border-bottom:1px solid var(--border)">' + esc(u.ts ? new Date(u.ts * 1000).toLocaleString("ru-RU") : "—") + '</td></tr>').join("") || '<tr><td colspan="4" class="muted tiny" style="padding:6px">Нет данных ВК</td></tr>';
        bodyEl.innerHTML =
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px">' +
            card("Всего", vk.users_total || 0) +
            card("Сегодня", vk.active_today || 0, "#38bdf8") +
            card("За 7 дней", vk.active_7d || 0, "#4ade80") +
            card("ПК", vk.pc_total || 0, "#38bdf8") +
            card("Телефоны", vk.phone_total || 0, "#a78bfa") +
          '</div>' +
          '<div id="devNetOut" class="tiny muted">Нажмите «Сеть» для проверки ВК и GitHub.</div>' +
          '<div style="max-height:150px;overflow:auto;border:1px solid var(--border);border-radius:8px"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr><th style="padding:5px 8px;text-align:left">ID</th><th style="padding:5px 8px;text-align:left">Версия</th><th style="padding:5px 8px;text-align:left">Устройство</th><th style="padding:5px 8px;text-align:left">Запуск</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
          '<pre style="margin:0;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--bg);font-size:11px;max-height:105px;overflow:auto;white-space:pre-wrap">' + esc(d.logs || "Лог пуст") + '</pre>';
      }).catch(() => {
        const subEl = document.getElementById("devSub");
        if (subEl) subEl.textContent = "Ошибка загрузки панели";
      });
    }
    load();
  }

  window.addEventListener("click", (e) => {
    const p = e.target && e.target.closest ? e.target.closest("#versionPill, .version-pill") : null;
    if (!p) return;
    clicks++;
    clearTimeout(timer);
    timer = setTimeout(() => { clicks = 0; }, 2200);
    if (clicks >= 5) { clicks = 0; openLogin(); }
  }, true);
  window.MetroModules = window.MetroModules || {};
  window.MetroModules.devPanel = { openLogin, openDash };
})();
