/** A single payment page for IRON SERVICE. Never navigate automatically to a QR payload. */
(function () {
  "use strict";
  var base = String((window.IRON_CONFIG || {}).payApiUrl || "").trim();
  var order = new URLSearchParams(location.search).get("order") || "";
  var $ = function (id) { return document.getElementById(id); };
  if (!order || !base) { location.replace("magazin.html"); return; }

  var done = false, inactive = false, expires = 0, polls = 0;
  var mobile = /Android|iPhone|iPad|iPod|Opera Mini|IEMobile/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  function request(field) {
    return fetch(base + (base.includes("?") ? "&" : "?") + field + "=" + encodeURIComponent(order),
      {cache:"no-store", credentials:"omit"}).then(function (res) {
      if (res.ok === false) throw Error("Сервис временно недоступен");
      return res.json();
    });
  }

  function hideCode() {
    inactive = true;
    $("sbp-qr").replaceChildren();
    ["sbp-open","sbp-save"].forEach(function (name) {
      $(name).hidden = true;
      $(name).removeAttribute("href");
    });
    $("sbp-guide").hidden = true;
    $("sbp-lead").textContent = "Этот код больше не доступен для оплаты.";
    $("sbp-status").textContent = "Сверяем статус с банком. Если деньги списались, не платите повторно.";
  }
  function usable() {
    if (!inactive && expires && Date.now() >= expires) hideCode();
    return !done && !inactive;
  }

  async function offerBank(payload, hasImage) {
    // Desktop payers scan in their banking app. For the phone button, first
    // verify browser connectivity to the public host, without the order URL.
    if (!mobile && hasImage) return;
    try {
      var url = new URL(payload);
      if (url.protocol !== "https:" || url.host !== "qr.nspk.ru" ||
          url.username || url.password || url.hash || !/^\/[A-Za-z0-9_-]{8,128}$/.test(url.pathname)) return;
      var probe = await fetch("https://qr.nspk.ru/",{
        method:"HEAD",mode:"no-cors",credentials:"omit",referrerPolicy:"no-referrer",
        redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(3500)
      });
      // Opaque HEAD is only a reachability check. TLS errors reject the fetch.
      if (!probe || !usable()) return;
      var link = $("sbp-open");
      link.href = payload;
      link.hidden = false;
      link.onclick = function (e) { if (!usable()) e.preventDefault(); };
      $("sbp-lead").textContent = hasImage ?
        "Выберите банк или оплатите по QR-коду из галереи." : "Нажмите кнопку и выберите свой банк.";
    } catch (_) {
      if (!hasImage && usable()) $("sbp-status").textContent =
        "Не удалось безопасно открыть банк. Проверьте статус заказа или позвоните нам.";
    }
  }

  function addImage(value) {
    var data = value.replace(/^data:image\/png;base64,/i,"");
    if (!/^[a-zA-Z0-9+/=\r\n]+$/.test(data)) throw Error("QR");
    var img = new Image();
    img.alt = "QR-код для оплаты по СБП";
    img.width = img.height = 260;
    img.src = "data:image/png;base64," + data;
    $("sbp-qr").appendChild(img);
    if (!mobile) return;
    $("sbp-guide").hidden = false;
    var save = $("sbp-save");
    save.href = img.src;
    save.download = "IRON-SBP.png";
    save.hidden = false;
    save.onclick = function (e) {
      if (!usable()) { e.preventDefault(); return; }
      // iOS saves photos via the share sheet. A screenshot also works if a webview blocks downloads.
      if (!navigator.canShare || !navigator.share || !/iPhone|iPad|iPod|MacIntel/i.test(navigator.userAgent + navigator.platform)) return;
      try {
        var file = new File([Uint8Array.from(atob(data),function (ch) { return ch.charCodeAt(0); })],
          "IRON-SBP.png",{type:"image/png"});
        if (!navigator.canShare({files:[file]})) return;
        e.preventDefault();
        navigator.share({files:[file]}).catch(function () {});
      } catch (_) {}
    };
  }

  request("sbpinfo").then(function (d) {
    if (done) return;
    if (d.inactive) { hideCode(); return; }
    if (d.expiresAt) {
      expires = Number(d.expiresAt)*1000;
      if (!Number.isFinite(expires) || expires <= Date.now()) { hideCode(); return; }
      setTimeout(hideCode,expires-Date.now());
    }
    if (d.сумма) $("sbp-sum").textContent = "К оплате " + Number(d.сумма).toLocaleString("ru-RU") + " ₽";
    if (d.image) {
      addImage(d.image);
      $("sbp-lead").textContent = mobile ?
        "Оплатите по QR-коду в приложении вашего банка." :
        "Откройте приложение банка на телефоне и отсканируйте QR-код.";
    }
    if (d.payload) offerBank(d.payload,Boolean(d.image));
    if (!d.payload && !d.image) throw Error("QR");
  }).catch(function () {
    if (!done) $("sbp-status").textContent = "Не удалось загрузить код. Обновите эту страницу, сохранив заказ.";
  });

  function poll() {
    if (++polls > 600) {
      hideCode();
      $("sbp-status").textContent = "Время ожидания вышло. Если деньги списались, не платите снова. Проверьте статус заказа.";
      return;
    }
    request("check").then(function (d) {
      if (d && (d.оплачен === true || (d.provider === "ozon" &&
        ["STATUS_REFUNDED","STATUS_PARTITIONAL_REFUND","STATUS_CANCELED","STATUS_EXPIRED"].includes(d.статус)))) {
        done = true;
        hideCode();
        location.replace("pay-success.html?order=" + encodeURIComponent(order));
        return;
      }
      setTimeout(poll,document.hidden ? 15000 : inactive ? 10000 : 4000);
    }).catch(function () { setTimeout(poll,6500); });
  }
  if (window.addEventListener) window.addEventListener("pageshow",function (e) {
    if (e.persisted) location.reload();
  });
  poll();
})();
