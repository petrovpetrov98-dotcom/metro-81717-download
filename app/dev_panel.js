(function () {
  "use strict";
  let pwd = "", clicks = 0, timer = null;
  const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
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
    const go = () => window.MetroApp.apiCall("dev_verify_password", inp.value).then((r) => { if (r && r.ok) { pwd = inp.value; openDash(); } else er.textContent = "Неверный пароль"; });
    document.getElementById("devGo").onclick = go;
    inp.focus(); inp.onkeydown = (e) => { if (e.key === "Enter") go(); };
  }
  function syncRank(data) {
    try { localStorage.setItem("metro_user_rank_v1", JSON.stringify(data)); } catch (e) {}
    if (window.MetroModules.ranks) window.MetroModules.ranks.renderBadge();
  }
  function openDash() {
    close();
    const w = document.createElement("div");
    w.id = "devModalOverlay"; w.className = "rank-modal-overlay";
    w.innerHTML = '<div class="rank-modal" style="max-width:780px;max-height:90vh;display:flex;flex-direction:column"><div class="rank-modal-head"><div><h3 style="margin:0">Панель разработчика</h3><div class="tiny muted" id="devSub">Загрузка…</div></div><div style="display:flex;gap:6px"><button class="btn ghost small" id="devNet">Сеть</button><button class="btn ghost small" id="devPing">Пинг</button><button class="btn ghost small" id="devRef">Обновить</button><button class="btn ghost small" id="devX">✕</button></div></div><div id="devBody" style="overflow-y:auto;margin-top:12px;display:flex;flex-direction:column;gap:10px"></div></div>';
    document.body.appendChild(w);
    w.onclick = (e) => { if (e.target === w) close(); };
    document.getElementById("devX").onclick = close;
    document.getElementById("devRef").onclick = load;
    document.getElementById("devPing").onclick = () => window.MetroApp.apiCall("dev_force_ping", pwd).then(() => { window.MetroApp.toast("Пинг отправлен"); setTimeout(load, 1200); });
    document.getElementById("devNet").onclick = () => window.MetroApp.apiCall("dev_diag_connections", pwd).then((r) => { const b = document.getElementById("devNetOut"); if (b && r && r.diag) b.innerHTML = "ВК: <b>" + esc(r.diag.vk) + "</b> · GitHub: <b>" + esc(r.diag.github) + "</b>"; });
    const preset = (m, t) => window.MetroApp.apiCall("dev_set_rank_preset", pwd, m).then((r) => { if (r && r.ok) { syncRank(r.data); window.MetroApp.toast(t); } });
    function load() {
      window.MetroApp.apiCall("dev_get_dashboard", pwd).then((d) => {
        if (!d || !d.ok) { pwd = ""; openLogin(); return; }
        const subEl = document.getElementById("devSub"), bodyEl = document.getElementById("devBody"); if (!subEl || !bodyEl) return; subEl.textContent = "ID: " + d.local_id + " · v" + d.version;
        const vk = d.vk || {};
        const rows = (vk.recent || []).map((u) => '<tr><td style="padding:4px 8px;border-bottom:1px solid var(--border)"><code>' + esc(u.id) + '</code></td><td style="padding:4px 8px;border-bottom:1px solid var(--border)">v' + esc(u.ver) + '</td><td style="padding:4px 8px;border-bottom:1px solid var(--border)">' + esc(u.ts ? new Date(u.ts * 1000).toLocaleString("ru-RU") : "—") + '</td></tr>').join("") || '<tr><td colspan="3" class="muted tiny" style="padding:6px">Нет данных ВК</td></tr>';
        bodyEl.innerHTML =
          '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px"><div style="padding:10px;border-radius:10px;border:1px solid var(--border);background:var(--bg)"><div class="tiny muted">Всего</div><div style="font-size:22px;font-weight:700">' + (vk.users_total || 0) + '</div></div><div style="padding:10px;border-radius:10px;border:1px solid var(--border);background:var(--bg)"><div class="tiny muted">Сегодня</div><div style="font-size:22px;font-weight:700;color:#38bdf8">' + (vk.active_today || 0) + '</div></div><div style="padding:10px;border-radius:10px;border:1px solid var(--border);background:var(--bg)"><div class="tiny muted">За 7 дней</div><div style="font-size:22px;font-weight:700;color:#4ade80">' + (vk.active_7d || 0) + '</div></div></div>' +
          '<div id="devNetOut" class="tiny muted">Нажмите «Сеть» для проверки ВК и GitHub.</div>' +
          '<div style="padding:10px;border-radius:10px;border:1px solid var(--border);background:var(--bg);display:flex;flex-wrap:wrap;gap:6px;align-items:center"><strong class="tiny">1. Релиз:</strong><input id="devRelVer" placeholder="Авто (+0.0.1)" title="Оставьте пустым для автоувеличения версии или введите свою" style="width:96px;padding:5px 8px;border-radius:7px;border:1px solid var(--border);background:var(--surface);color:var(--text);font-size:12px"><button class="btn primary small" id="bRel">Подготовить релиз</button><strong class="tiny" style="margin-left:8px">2. Тесты:</strong><button class="btn ghost small" id="bEnc">Зашифровать JSON → .mtest</button></div>' +
          '<div style="padding:10px;border-radius:10px;border:1px solid var(--border);background:var(--bg);display:flex;flex-wrap:wrap;gap:6px;align-items:center"><strong class="tiny">5. Песочница:</strong><button class="btn ghost small" id="bSbIn">Режим «Новый ПК»</button><button class="btn ghost small" id="bSbOut">Вернуть мой профиль</button><button class="btn ghost small" id="bPlus">+50 очков</button><button class="btn ghost small" id="bDir">Директор</button><button class="btn ghost small" id="bFolder">Папка данных</button><button class="btn ghost small" id="bClr">Очистить лог</button></div>' +
          '<div style="max-height:120px;overflow:auto;border:1px solid var(--border);border-radius:8px"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr><th style="padding:5px 8px;text-align:left">ID</th><th style="padding:5px 8px;text-align:left">Версия</th><th style="padding:5px 8px;text-align:left">Запуск</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
          '<pre style="margin:0;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--bg);font-size:11px;max-height:105px;overflow:auto;white-space:pre-wrap">' + esc(d.logs || "Лог пуст") + '</pre>';
        document.getElementById("bRel").onclick = () => {
          const v = document.getElementById("devRelVer").value;
          window.MetroApp.apiCall("dev_prepare_release", pwd, v).then((r) => {
            if (r && r.ok) {
              if (navigator.clipboard) navigator.clipboard.writeText(r.notes || "").catch(() => {});
              window.MetroApp.toast("Версия v" + r.version + " обновлена, описание в буфере!");
            } else window.MetroApp.toast((r && r.message) || "Ошибка", "err");
          });
        };
        document.getElementById("bEnc").onclick = () => window.MetroApp.apiCall("dev_encrypt_mtest", pwd).then((r) => {
          if (r && r.ok) window.MetroApp.toast("Сохранено: " + r.out);
          else if (r && r.message) window.MetroApp.toast(r.message, "err");
        });
        document.getElementById("bSbIn").onclick = () => window.MetroApp.apiCall("dev_sandbox_mode", pwd, "enter").then((r) => {
          if (r && r.ok) { syncRank(r.data); window.MetroApp.setTestsUnlocked(false); window.MetroApp.render(); window.MetroApp.toast("Включён вид нового пользователя"); }
        });
        document.getElementById("bSbOut").onclick = () => window.MetroApp.apiCall("dev_sandbox_mode", pwd, "exit").then((r) => {
          if (r && r.ok) { syncRank(r.data); window.MetroApp.setTestsUnlocked(true); window.MetroApp.render(); window.MetroApp.toast("Ваш профиль восстановлен"); }
          else window.MetroApp.toast((r && r.message) || "Бэкап не найден", "err");
        });
        document.getElementById("bPlus").onclick = () => preset("bonus", "+50 очков");
        document.getElementById("bDir").onclick = () => preset("director", "Выдан ранг Директор");
        document.getElementById("bFolder").onclick = () => window.MetroApp.apiCall("dev_open_state_dir", pwd);
        document.getElementById("bClr").onclick = () => window.MetroApp.apiCall("dev_clear_logs", pwd).then(load);
      });
    }
    load();
  }
  window.addEventListener("click", (e) => {
    const p = e.target && e.target.closest ? e.target.closest("#versionPill, .version-pill") : null;
    if (!p) return;
    clicks++; clearTimeout(timer); timer = setTimeout(() => { clicks = 0; }, 2200);
    if (clicks >= 5) { clicks = 0; openLogin(); }
  }, true);
  window.MetroModules = window.MetroModules || {};
  window.MetroModules.devPanel = { openLogin, openDash };
})();
