// Keep the MAX bridge in the original WebView. No login data in the iframe URL.
(function () {
  "use strict";
  const roots = {
    connect: "https://connect.1iron.ru/?entry=mxapp",
    apps: "https://order-bot.4489530.workers.dev/apps-pilot?entry=mxapp"
  };
  const fragment = new URLSearchParams(location.hash.slice(1));
  const init = fragment.get("WebAppData");
  const scope = new URLSearchParams(init || "").get("start_param");
  const main = document.querySelector("main");
  const text = document.querySelector("p");
  const button = document.querySelector("button");
  let frame, target, sdk;
  function show(message, caption, click) {
    main.hidden = false;
    if (frame) frame.hidden = true;
    text.textContent = message;
    button.hidden = !caption;
    button.textContent = caption || "";
    button.onclick = click || null;
  }
  function stale() {
    show("Закройте это окно и откройте нужное приложение заново через /menu в вашем боте MAX.");
  }
  if (!init || fragment.getAll("WebAppData").length !== 1 || !Object.hasOwn(roots, scope)) {
    history.replaceState(null, "", location.pathname);
    return stale();
  }
  target = new URL(roots[scope]);
  document.title = document.querySelector("#title").textContent =
    scope === "connect" ? "IRON CONNECT" : "IRON RuStore";
  let busy = false;
  async function authorize(contact) {
    if (busy) return;
    busy = true;
    show("Проверяем вход через MAX…");
    try {
      const r = await fetch("https://functions.yandexcloud.net/d4etdogrrq9ersodqqpl", {
        method: "POST", cache: "no-store", credentials: "omit", redirect: "error",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(14000),
        body: JSON.stringify({ action: "mini_login", scope, init, contact })
      });
      if (r.status === 403) {
        if (contact) return show("MAX не подтвердил номер. Запросите подтверждение в чате через /connect.", "Открыть чат", chat);
        return stale();
      }
      if (!r.ok) throw Error();
      const {proof, mac} = await r.json();
      if (!proof || !mac) throw Error();
      main.hidden = true;
      frame.hidden = false;
      frame.contentWindow.postMessage({type: "iron-login", scope, proof, mac}, target.origin);
    } catch {
      show("Не удалось связаться с сервисом. Проверьте интернет и повторите вход.", "Повторить", () => authorize());
    } finally { busy = false; }
  }
  function chat() {
    if (window.WebApp?.openMaxLink) window.WebApp.openMaxLink("https://max.ru/id231708534609_bot?start=shop_c");
    else show("Закройте окно и отправьте /connect в чате с ботом MAX.");
  }
  async function requestPhone() {
    if (!window.WebApp?.requestContact) {
      return show("Для первого входа подтвердите номер в чате MAX.", "Подтвердить в чате", chat);
    }
    button.disabled = true;
    try {
      const {phone, authDate, hash} = await window.WebApp.requestContact();
      if (!phone || !hash) throw Error();
      await authorize({phone, authDate, hash});
    } catch {
      show("Для первого входа нужен номер MAX, на который вы получили приглашение.", "Подтвердить номер", requestPhone);
    } finally { button.disabled = false; }
  }
  window.addEventListener("message", function(e) {
    if (!frame || e.origin !== target.origin || e.source !== frame.contentWindow || e.data?.scope !== scope) return;
    if (e.data.type === "iron-open" && scope === "connect") {
      // Only a short-lived browser hand-off or one of two public store pages.
      // Never forward a user-provided destination, session or subscription URL.
      const {app, ticket} = e.data;
      if (!["Happ", "INCY", "Karing", "OneXray"].includes(app)) return;
      const stores = {
        Karing: "https://apps.apple.com/ru/app/karing/id6472431552",
        OneXray: "https://apps.apple.com/ru/app/onexray/id6745748773"
      };
      const link = ticket === undefined ? stores[app] :
        typeof ticket === "string" && /^[\w-]{32}$/.test(ticket)
          ? target.origin + "/open.html#" + app + "." + ticket : null;
      if (link) {
        try {
          if (window.WebApp?.openLink) window.WebApp.openLink(link);
          else window.open(link, "_blank", "noopener,noreferrer");
        } catch { /* The cabinet also offers local copy and QR. */ }
      }
      return;
    }
    if (e.data.type === "iron-ready") {
      clearTimeout(slow);
      authorize();
    }
    if (e.data.type === "iron-phone" && scope === "connect") {
      show("Подтвердите свой номер MAX, чтобы открыть приглашение. В следующий раз кабинет откроется сразу.",
        "Подтвердить номер", requestPhone);
    }
    if (e.data.type === "iron-close") {
      if (window.WebApp?.close) window.WebApp.close();
      else show("Вы вышли. Можно закрыть окно.");
    }
  });
  const slow = setTimeout(() => show("Приложение загружается дольше обычного. Попробуйте открыть его снова через /menu."), 15000);
  function mount() {
    if (frame) return;
    history.replaceState(null, "", location.pathname);
    try { window.WebApp?.ready?.(); window.WebApp?.expand?.(); } catch {}
    frame = document.createElement("iframe");
    frame.title = document.title;
    frame.allow = "clipboard-write; web-share";
    frame.referrerPolicy = "no-referrer";
    frame.src = target.href;
    frame.hidden = true;
    document.body.appendChild(frame);
  }
  sdk = document.createElement("script");
  sdk.src = "https://st.max.ru/js/max-web-app.js";
  sdk.onload = sdk.onerror = mount;
  document.head.appendChild(sdk);
  setTimeout(mount, 2500);
})();
