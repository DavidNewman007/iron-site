/**
 * Страница оформления заказа: контакты, способ получения, расчёт доставки СДЭК.
 * Заведено 15.09.2026 (план 71).
 *
 * Зачем эта страница вообще. Раньше из корзины уходили сразу на оплату, и о
 * покупателе не оставалось НИЧЕГО: ни имени, ни телефона, ни адреса — владелец
 * видел только сумму и состав. Оформить доставку по такому заказу нельзя:
 * телефон получателя в API СДЭК обязателен, без него накладная не создаётся.
 *
 * Что здесь считается, а что нет. Доставку клиент платит ПРИ ПОЛУЧЕНИИ (решение
 * владельца), поэтому её сумма здесь — справочная: в платёж она не входит и на
 * наценку не влияет. В банк уходит только стоимость товаров с налогом и
 * комиссией, как и раньше.
 *
 * Данные оформления уходят POST-ом в функцию оплаты и получают короткий id;
 * в адресной строке едет только он. Телефон и адрес через query не передаём:
 * URL оседает в логах, истории браузера и заголовке Referer.
 */
(function () {
  "use strict";

  var CART_KEY = "iron_cart";
  var mini = new URLSearchParams(location.search).get("from") === "mini";
  var pair = new URLSearchParams(location.hash.slice(1)).get("pair");
  var control = pair !== null;
  var view = null, version = 0;
  function miniBasket() {
    var saved = JSON.parse(sessionStorage.getItem("iron_payment_cart") || "null");
    return saved && Date.now() - saved.at <= 1800000 ? saved : null;
  }
  var cfg = window.IRON_CONFIG || {};
  var PAY_URL = String(cfg.payApiUrl || "").trim();
  var CDEK_URL = String(cfg.cdekApiUrl || "").trim();

  var DRAFT_KEY = "iron_checkout_draft";
  var $ = function (id) { return document.getElementById(id); };
  var состояние = {
    город: null,        // {code, name}
    пункты: [],
    доставка: null,     // {tariff_code, sum, period_min, period_max}
    занят: false,
  };

  /** Доступна ли прямая оплата по СБП (спрашиваем у функции оплаты). */
  var кэшРежимов = null;
  function режимыОплаты() {
    if (кэшРежимов) return Promise.resolve(кэшРежимов);
    if (!PAY_URL) return Promise.resolve({ sbp_direct: false });
    return fetch(PAY_URL + (PAY_URL.indexOf("?") >= 0 ? "&" : "?") + "action=modes", { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (d) { return (кэшРежимов = d || { sbp_direct: false }); })
      .catch(function () { return { sbp_direct: false }; });
  }

  // --- корзина -----------------------------------------------------------
  function корзина() {
    // The test link has its own two fixed rows and no access to the regular cart.
    if (control) {
      if (!/^[a-f0-9]{32}$/.test(pair)) return [];
      return [
        {id:"pair-new", name:"Тестовый товар · новый", price:1, orderQty:1, warehouse:"(TEST)"},
        {id:"used-control-"+pair, бу:"control-"+pair, used:true, name:"Тестовый товар · б/у", price:1, orderQty:1}
      ];
    }
    try {
      var items = mini ? (miniBasket() || {}).lines : JSON.parse(localStorage.getItem(CART_KEY) || "[]");
      return Array.isArray(items) ? items : [];
    }
    catch (e) { return []; }
  }

  function деньги(n) { return (Number(n) || 0).toLocaleString("ru-RU") + " ₽"; }

  /** Склонение по последнему числу диапазона: «3–4 дня», «11–12 дней». */
  function дней(n) {
    var x = Math.abs(Number(n) || 0) % 100;
    if (x > 10 && x < 20) return "дней";
    var y = x % 10;
    if (y === 1) return "день";
    if (y >= 2 && y <= 4) return "дня";
    return "дней";
  }

  function blockPay(block) {
    $("pay-card").disabled = block;
    $("pay-sbp").disabled = block || !view || !view.sbp;
  }

  async function отрисоватьЗаказ() {
    var items = корзина(), current = ++version;
    view = null;
    blockPay(true);
    $("pay-sbp").hidden = true;
    if (!items.length) {
      if (control) { $("checkout-pay-note").textContent = "Проверьте ссылку на тестовый заказ."; return; }
      location.replace(mini ? "/mini.html?tab=shop" : "/magazin.html#cart");
      return;
    }
    $("checkout-pay-note").textContent = "Проверяем цены и наличие…";
    try {
      var q = await window.IRON_CART_PRICE.update(items, true);
      if (current !== version) return;
      window.IronCheckoutLines.prepare(items, q, "card");
      if (control && (!q.controlPair || q.cashTotal !== 2 || !q.lines.every(function(line){return line.cash === 1;}))) {
        throw Error("Состав тестовой пары не подтвердился.");
      }
      var hasUsed = items.some(function (item) {return item.used;});
      $("checkout-items").innerHTML = items.map(function (p,n) {
        var label = (p.used && !control ? "Б/у · " : "") + p.name + (p.orderQty > 1 ? " × " + p.orderQty : "");
        if (p.extraWarranty) label += " + доп. гарантия";
        return "<li><span>" + экранировать(label) + "</span><b>" + деньги(q.lines[n].cash) + "</b></li>";
      }).join("");
      $("checkout-goods").textContent = деньги(q.cashTotal);
      $("checkout-pay-note").textContent = (q.discount.amount ? "Скидка " + деньги(q.discount.amount) + " учтена. " : "") +
        (hasUsed ? "Б/у товар зарезервируем, когда вы перейдёте к оплате. " : "") +
        "Картой к оплате " + деньги(q.payments.card) + ".";
      if (control) $("checkout-pay-note").textContent = "Проверяем доступность СБП…";
      $("pay-card").textContent = "Оплатить картой · " + деньги(q.payments.card);
      view = {items: JSON.stringify(items), quote: q, sbp: 0};
      if (!состояние.занят) blockPay(false);
      var modes = await режимыОплаты();
      if (current !== version) return;
      if (control && modes.control_provider !== "ozon") {
        $("checkout-pay-note").textContent = "Проверка оплаты через Ozon Банк пока недоступна.";
        blockPay(true);
        return;
      }
      if (control || (window.IRON_PAY && modes.sbp_direct)) {
        var rates = control ? null : await window.IRON_PAY.load();
        if (current !== version) return;
        view.sbp = control ? 2 : window.IRON_PAY.gross(q.cashTotal, "сбп", rates);
        if (control) $("checkout-pay-note").textContent = "Две позиции по 1 ₽, без доставки и выдачи. На телефоне откроется выбор банка, на компьютере — QR-код. Проверьте сумму перед подтверждением.";
        else $("checkout-pay-note").textContent += " По СБП " + деньги(view.sbp) + ".";
        $("pay-sbp").textContent = (control ? "СБП через Ozon Банк · " : "Оплатить по СБП · ") + деньги(view.sbp);
        $("pay-sbp").hidden = false;
        $("pay-sbp").disabled = состояние.занят;
      } else if (control) {
        $("checkout-pay-note").textContent = "СБП временно недоступна. Обновите страницу позже.";
      }
    } catch (e) {
      if (control && current === version) {
        $("checkout-pay-note").textContent = "Ссылка занята, уже использована или недоступна. Если вы оплатили заказ, повторно платить не нужно.";
      } else if (current === version && !view) {
        $("checkout-pay-note").textContent = "Не удалось подтвердить все позиции. Вернитесь в корзину и проверьте наличие и цены.";
      }
    }
  }

  function экранировать(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  // --- СДЭК ---------------------------------------------------------------
  function cdek(params) {
    if (!CDEK_URL) return Promise.reject(new Error("доставка не настроена"));
    var qs = Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]);
    }).join("&");
    return fetch(CDEK_URL + (CDEK_URL.indexOf("?") >= 0 ? "&" : "?") + qs, { cache: "no-store" })
      .then(function (r) { return r.json(); });
  }

  var таймерПодсказок = null;
  function искатьГород(текст) {
    clearTimeout(таймерПодсказок);
    if (текст.length < 2) { $("city-suggest").hidden = true; return; }
    // Подсказки дёргаются на каждой букве, поэтому ждём паузу в наборе —
    // иначе на «Краснодар» ушло бы девять запросов вместо одного.
    таймерПодсказок = setTimeout(function () {
      cdek({ action: "suggest", q: текст }).then(function (d) {
        var список = (d && d.cities) || [];
        var ul = $("city-suggest");
        if (!список.length) { ul.hidden = true; return; }
        ul.innerHTML = список.map(function (c) {
          return '<li data-code="' + c.code + '">' + экранировать(c.name) + "</li>";
        }).join("");
        ul.hidden = false;
      }).catch(function () { $("city-suggest").hidden = true; });
    }, 350);
  }

  function выбратьГород(code, name) {
    состояние.город = { code: code, name: name };
    $("f-city").value = name;
    $("city-suggest").hidden = true;
    состояние.доставка = null;
    if (режим() === "pvz") загрузитьПункты();
    посчитатьДоставку();
    сохранитьЧерновик();
  }

  function загрузитьПункты(выбранный) {
    if (!состояние.город) return;
    var sel = $("f-point");
    sel.innerHTML = "<option value=''>— загружаем пункты… —</option>";
    cdek({ action: "points", city_code: состояние.город.code }).then(function (d) {
      состояние.пункты = (d && d.points) || [];
      if (!состояние.пункты.length) {
        sel.innerHTML = "<option value=''>— в этом городе нет пунктов, выберите курьера —</option>";
        return;
      }
      sel.innerHTML = состояние.пункты.map(function (p) {
        return '<option value="' + экранировать(p.code) + '">' + экранировать(p.address || p.code) + "</option>";
      }).join("");
      if (выбранный) sel.value = выбранный;
    }).catch(function () {
      sel.innerHTML = "<option value=''>— не удалось загрузить пункты —</option>";
    });
  }

  function посчитатьДоставку() {
    var m = режим();
    if (m !== "pvz" && m !== "door") { $("delivery-result").textContent = ""; return; }
    if (!состояние.город) {
      $("delivery-result").textContent = "Выберите город — посчитаем доставку.";
      return;
    }
    var сумма = view ? view.quote.cashTotal : корзина().reduce(function (s, p) { return s + (Number(p.price) || 0) * Math.max(1, Math.min(99, Number(p.orderQty) || 1)); }, 0);
    $("delivery-result").textContent = "Считаем доставку…";
    cdek({
      action: "calc",
      to_code: состояние.город.code,
      mode: m,
      cost: сумма,
      insurance: $("f-insurance").checked ? 1 : 0,
    }).then(function (d) {
      var v = (d && d.variants) || [];
      if (!v.length) {
        состояние.доставка = null;
        $("delivery-result").textContent = "Не удалось посчитать доставку — оформим и уточним по телефону.";
        return;
      }
      состояние.доставка = v[0];
      $("delivery-result").textContent =
        "Доставка " + деньги(v[0].sum) + " · " + v[0].period_min + "–" + v[0].period_max +
        " " + дней(v[0].period_max) + ". Оплачивается при получении.";
    }).catch(function () {
      состояние.доставка = null;
      $("delivery-result").textContent = "Доставку посчитаем при подтверждении заказа.";
    });
  }

  function режим() {
    var el = document.querySelector('input[name="mode"]:checked');
    return el ? el.value : "pvz";
  }

  function обновитьФормуПодРежим() {
    var m = режим();
    $("cdek-block").hidden = (m !== "pvz" && m !== "door");
    $("pvz-block").hidden = m !== "pvz";
    $("door-block").hidden = m !== "door";
    $("own-block").hidden = m !== "own";
    $("self-hint").hidden = m !== "self";
    if (m === "pvz" && состояние.город && !состояние.пункты.length) загрузитьПункты();
    посчитатьДоставку();
  }

  /**
   * Черновик формы. Человек уходит посмотреть товар, возвращается — и ничего не
   * надо заполнять заново. Хранится в localStorage, то есть только в его же
   * браузере: никуда не отправляется, поэтому и согласия на куки не требует
   * (баннер нужен для аналитики и сторонних трекеров, а их на сайте нет).
   *
   * Чистится после успешного перехода к оплате — вместе с корзиной.
   */
  function сохранитьЧерновик() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        name: $("f-name").value,
        phone: $("f-phone").value,
        mode: режим(),
        city: состояние.город,
        point: $("f-point").value,
        address: $("f-address").value,
        own: $("f-own").value,
        insurance: $("f-insurance").checked,
      }));
    } catch (e) { /* приватный режим — просто не сохраним */ }
  }

  function восстановитьЧерновик() {
    var d;
    try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch (e) { d = null; }
    if (!d) return;
    $("f-name").value = d.name || "";
    $("f-phone").value = d.phone || "";
    $("f-address").value = d.address || "";
    $("f-own").value = d.own || "";
    $("f-insurance").checked = !!d.insurance;
    var r = document.querySelector('input[name="mode"][value="' + (d.mode || "pvz") + '"]');
    if (r) r.checked = true;
    обновитьФормуПодРежим();
    if (d.city && d.city.code) {
      состояние.город = d.city;
      $("f-city").value = d.city.name || "";
      if (режим() === "pvz") {
        // Пункты подгружаются заново — список мог измениться, — и уже после
        // загрузки возвращаем ранее выбранный.
        загрузитьПункты(d.point);
      }
      посчитатьДоставку();
    }
  }

  function забытьЧерновик() {
    try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* не страшно */ }
  }

  // --- отправка -----------------------------------------------------------
  function собратьДанные() {
    var m = режим();
    var phone = $("f-phone").value.trim();
    if (phone.replace(/\D/g, "").length < 10) {
      return { ошибка: "Укажите телефон — без него заказ не оформить." };
    }
    var delivery = { mode: m };
    if (m === "pvz" || m === "door") {
      if (!состояние.город) return { ошибка: "Выберите город доставки." };
      delivery.city_code = состояние.город.code;
      delivery.city_name = состояние.город.name;
      delivery.insurance = $("f-insurance").checked;
      if (состояние.доставка) {
        delivery.tariff_code = состояние.доставка.tariff_code;
        delivery.sum = состояние.доставка.sum;
      }
      if (m === "pvz") {
        var code = $("f-point").value;
        if (!code) return { ошибка: "Выберите пункт выдачи." };
        delivery.point_code = code;
        var p = состояние.пункты.filter(function (x) { return x.code === code; })[0];
        delivery.point_address = p ? p.address : "";
      } else {
        var addr = $("f-address").value.trim();
        if (addr.length < 5) return { ошибка: "Укажите адрес доставки." };
        delivery.address = addr;
      }
    } else if (m === "own") {
      delivery.comment = $("f-own").value.trim();
      if (!delivery.comment) return { ошибка: "Напишите, какой компанией и куда везти." };
    }
    return {
      данные: {
        recipient: { name: $("f-name").value.trim(), phone: phone },
        delivery: delivery,
        cartItems: корзина(),
        pricingVersion: "bundle-v1",
      },
    };
  }

  async function оплатить(способ) {
    if (состояние.занят || !view || (control && (способ !== "sbp" || view.sbp !== 2))) return;
    var res = control ? {данные:{cartItems:корзина(), delivery:{mode:"self"},pricingVersion:"bundle-v1"}} : собратьДанные();
    var err = $("checkout-error");
    if (res.ошибка || !PAY_URL) {
      err.textContent = res.ошибка || "Онлайн-оплата временно выключена.";
      err.hidden = false;
      return;
    }
    err.hidden = true;
    состояние.занят = true;
    blockPay(true);
    try {
      var items = res.данные.cartItems, displayed = view;
      var q = displayed.quote;
      if (JSON.stringify(items) !== displayed.items) {
        throw Error("Состав, наличие или цена изменились. Проверьте заказ ещё раз.");
      }
      var amounts = window.IronCheckoutLines.prepare(items, q, способ);
      var ref = Array.from(crypto.getRandomValues(new Uint8Array(18)), function(b){
        return b.toString(16).padStart(2, "0");
      }).join("");
      Object.assign(res.данные, amounts, {
        paymentVersion: "stock-v1", cartRef: ref,
        expectedLines: q.lines.map(function (x) { return x.cash; }),
        expectedGross: способ === "sbp" ? displayed.sbp : amounts.expectedCard
      });
      var base = PAY_URL + (PAY_URL.indexOf("?") >= 0 ? "&" : "?");
      var response = await fetch(base + "action=checkout", {
        method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(res.данные)
      });
      var d = await response.json();
      if (!response.ok || !d || !d.id) throw Error(d && d.error || "Не удалось сохранить заказ.");
      if (JSON.stringify(корзина()) !== displayed.items) throw Error("Корзина изменилась. Проверьте заказ.");
      if (!control) {
        try {
          var key = mini ? miniBasket().sessionKey : CART_KEY;
          var storage = mini ? sessionStorage : localStorage;
          sessionStorage.setItem("iron_paid_" + ref, JSON.stringify({
            key:key, mini:mini, value:key && storage.getItem(key), basket:mini && sessionStorage.getItem("iron_payment_cart")
          }));
        } catch (_) {}
        забытьЧерновик();
      }
      location.assign(base + "ids=checkout" +
        "&method=" + encodeURIComponent(способ) + "&checkout=" + encodeURIComponent(d.id));
    } catch (e) {
      состояние.занят = false;
      err.textContent = e.message || "Не удалось оформить заказ. Проверьте соединение и попробуйте ещё раз.";
      err.hidden = false;
      отрисоватьЗаказ();
    }
  }

  /**
   * Контрольная покупка: ?test=test-1rub кладёт в корзину виртуальный товар за
   * 1 ₽, которого нет в каталоге. Нужно, чтобы проверить всю цепочку — оплату,
   * уведомление, накладную СДЭК — не покупая настоящий телефон.
   *
   * Подменить цену этим нельзя: сумму всё равно считает облачная функция, а
   * товар с таким id она узнаёт по своей переменной PAY_TEST_ITEM_ID. Здесь
   * задаётся только то, что человек видит на экране.
   */
  (function положитьТестовыйТовар() {
    var id = new URLSearchParams(location.search).get("test") || "";
    if (control || !/^test-[a-z0-9-]{1,30}$/i.test(id)) return;
    try {
      localStorage.setItem(CART_KEY, JSON.stringify([
        { id: id, name: "Тестовый платёж IRON SERVICE", price: 1 },
      ]));
    } catch (e) { /* приватный режим — ничего не поделать */ }
  })();

  if (control) {
    document.body.classList.add("checkout-mini", "checkout-control");
    document.querySelector(".page-hero h1").textContent = "Проверка оплаты";
    document.querySelector(".page-hero p").textContent = "Проверка СБП · реальный платёж в Ozon Банке";
    $("pay-sbp").addEventListener("click", function () { оплатить("sbp"); });
    window.addEventListener("pageshow", function(e) {
      if (e.persisted) { состояние.занят = false; отрисоватьЗаказ(); }
    });
    отрисоватьЗаказ();
    return;
  }
  if (mini) {
    document.body.classList.add("checkout-mini");
    document.querySelectorAll(".checkout__back,#back-cart").forEach(function(link){
      link.href = "/mini.html?tab=shop";
      if (document.referrer.split("?")[0] === location.origin + "/mini.html" ||
          (history.length > 1 && sessionStorage.getItem("iron_payment_cart"))) {
        link.onclick = function(e){ e.preventDefault(); history.back(); };
      }
    });
  }
  window.addEventListener("pageshow", function(e) {
    if (e.persisted) { состояние.занят = false; отрисоватьЗаказ(); }
  });
  // --- запуск -------------------------------------------------------------
  отрисоватьЗаказ();
  обновитьФормуПодРежим();

  $("f-city").addEventListener("input", function () { искатьГород(this.value.trim()); });
  $("city-suggest").addEventListener("click", function (e) {
    var li = e.target.closest("li[data-code]");
    if (li) выбратьГород(Number(li.dataset.code), li.textContent);
  });
  document.querySelectorAll('input[name="mode"]').forEach(function (r) {
    r.addEventListener("change", function () {
      обновитьФормуПодРежим();
      сохранитьЧерновик();
    });
  });
  $("f-insurance").addEventListener("change", function () {
    посчитатьДоставку();
    сохранитьЧерновик();
  });
  ["f-name", "f-phone", "f-address", "f-own", "f-point"].forEach(function (id) {
    $(id).addEventListener("change", сохранитьЧерновик);
    $(id).addEventListener("blur", сохранитьЧерновик);
  });
  восстановитьЧерновик();
  $("pay-sbp").addEventListener("click", function () { оплатить("sbp"); });
  $("pay-card").addEventListener("click", function () { оплатить("card"); });
})();
