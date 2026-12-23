(function () {
  "use strict";
  function esc(s) {
    return String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }
  function closeQr() {
    const el = document.getElementById("qrModalOverlay");
    if (el) el.remove();
  }
  function openQrModal() {
    closeQr();
    const wrap = document.createElement("div");
    wrap.id = "qrModalOverlay";
    wrap.className = "rank-modal-overlay";
    wrap.innerHTML = `<div class="rank-modal" style="max-width:400px;text-align:center">
      <div class="rank-modal-head">
        <h3 style="margin:0">Открыть на телефоне</h3>
        <button class="btn ghost small" id="qrCloseBtn">✕</button>
      </div>
      <p class="tiny muted" style="margin:8px 0 12px">Подключите телефон к тому же Wi-Fi, что и компьютер, и наведите камеру на QR-код:</p>
      <div id="qrBox" style="padding:14px;border-radius:16px;background:#ffffff;display:inline-flex;align-items:center;justify-content:center;min-width:210px;min-height:210px;margin:4px auto 12px">
        <span style="color:#0f172a;font-size:13px">Запуск сервера…</span>
      </div>
      <div id="qrUrlBox" style="font-family:var(--mono);font-size:14px;font-weight:700;color:#38bdf8;margin-bottom:8px"></div>
      <div class="tiny muted" style="margin-bottom:14px">Сервер работает локально внутри вашей Wi-Fi сети, интернет не требуется.</div>
      <div style="display:flex;justify-content:center;gap:8px">
        <button class="btn ghost small" id="qrCopyBtn">Копировать ссылку</button>
        <button class="btn danger small" id="qrStopBtn">Остановить сервер</button>
      </div>
    </div>`;
    document.body.appendChild(wrap);
    wrap.onclick = (e) => { if (e.target === wrap) closeQr(); };
    document.getElementById("qrCloseBtn").onclick = closeQr;

    let currentUrl = "";
    window.MetroApp.apiCall("lan_server_start").then((res) => {
      const box = document.getElementById("qrBox");
      const ubox = document.getElementById("qrUrlBox");
      if (!res || !res.ok) {
        if (box) box.innerHTML = `<span style="color:#ef4444;font-size:13px">${esc((res && res.message) || "Ошибка")}</span>`;
        return;
      }
      currentUrl = res.url || "";
      if (ubox) ubox.textContent = currentUrl;
      if (box) {
        if (res.qr) {
          box.innerHTML = `<img src="${res.qr}" alt="QR" style="width:200px;height:200px;display:block">`;
        } else {
          box.innerHTML = `<span style="color:#0f172a;font-size:13px">Откройте адрес вручную:<br><b>${esc(currentUrl)}</b></span>`;
        }
      }
    });

    document.getElementById("qrCopyBtn").onclick = () => {
      if (currentUrl && navigator.clipboard) {
        navigator.clipboard.writeText(currentUrl).then(() => {
          if (window.MetroApp.toast) window.MetroApp.toast("Ссылка скопирована: " + currentUrl);
        });
      }
    };
    document.getElementById("qrStopBtn").onclick = () => {
      window.MetroApp.apiCall("lan_server_stop").then(() => {
        if (window.MetroApp.toast) window.MetroApp.toast("Локальный сервер остановлен");
        closeQr();
      });
    };
  }

  document.addEventListener("click", (e) => {
    const btn = e.target && e.target.closest ? e.target.closest("#mobileQrBtn") : null;
    if (btn) openQrModal();
  });

  window.MetroModules = window.MetroModules || {};
  window.MetroModules.mobileQr = { openQrModal };
})();
