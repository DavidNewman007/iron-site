(function () {
  // Keep the product card in the same compact MAX shop before the shared
  // mini-app script loads. Only the view mode crosses pages, never initData.
  try {
    if (!location.hash.includes("tgWebApp") && (location.hash === "#mxshop" ||
        (document.referrer.startsWith(location.origin + "/") &&
        Date.now() - Number(sessionStorage.getItem("iron_mx_shop")) < 3600000))) {
      window.IRON_MAX_SHOP = true;
      document.documentElement.classList.add("max-miniapp", "tg-miniapp");
      const logo = document.querySelector(".site-header .logo-link");
      if (logo) logo.href = "/magazin.html#mxshop";
    }
  } catch (e) {}

  // Подписи корзины на детальной карточке. Английские страницы лежат в
  // /en/hybrid-products/ и подключают тот же скрипт — язык определяется по
  // <html lang>, как везде на сайте (18.08.2026).
  const T = (key, ru) => (window.IRON_I18N ? window.IRON_I18N.t(key, ru) : ru);
  const CART_KEY = "iron_cart";
  if (!window.IRON_CART_PRICE && !document.querySelector("script[data-cart-pricing]")) {
    const script = document.createElement("script"); script.src = "/js/cart-pricing.js?v=2812gateway";
    script.dataset.cartPricing = "1"; script.onload = () => window.IRON_CART_PRICE?.update(readCart()); document.head.appendChild(script);
  }
  const PID_PARAM = "pid";
  // Prices-3 добавлен 28.08.2026: 27.08 для склада «под заказ» начали собирать
  // карточки, а этот скрипт по-прежнему читал только два листа — открытая
  // напрямую страница S3-товара показывала «Цена: временно недоступна» и
  // неактивную кнопку «Выбрать». Список обязан совпадать с prices.js.
  // Prices-4 (15.09.2026) — предзаказ склада 1 (S4, новые iPhone, 5–8 дней).
  // Prices-5 (30.10.2026) — склад S5, OptSochiMobile, наличие в Сочи.
  const SHEET_TABS = ["Prices", "Prices-2", "Prices-3", "Prices-4", "Prices-5"];
  // Ключи обязаны совпадать с prices.js — там же они и записываются (v3 с
  // 15.09.2026: срок eta стал построчным, из колонки «Срок»).
  const CATALOG_CACHE_KEY = "iron_catalog_products_v3";
  // Исправлено 30.10.2026: здесь стоял «…Prices-4_v5», а prices.js с 23.10 пишет «_v6» — ключи
  // разошлись, и корзина ни разу не находила готовый прайс в sessionStorage, читая листы заново.
  const PRICE_CACHE_KEY = "iron_prices_sheet_Prices_Prices-2_Prices-3_Prices-4_Prices-5_v6";
  const PRICE_CACHE_TTL_MS = 30 * 60 * 1000;
  const LEGACY_COUNTRY_TOKENS = new Set([
    "япония",
    "индия",
    "европа",
    "германия",
    "сша",
    "китай",
    "корея",
    "гонконг",
    "сингапур",
    "оаэ",
    "тайвань",
    "россия",
    "австралия"]);

  const DEFAULT_COL_MAP = { name: 0, warranty: 1, country: 2, qty: 3, price: 4, warehouse: 5 };

  function parsePrice(value) {
    const digits = String(value || "").replace(/[^\d]/g,"");
    return digits ? parseInt(digits, 10) : 0;
  }

  function formatPrice(value) {
    const price = typeof value === "number" ? value : parsePrice(value);
    // Разделитель разрядов по языку страницы: «58 600 ₽» против «58,600 ₽».
    const локаль = window.IRON_I18N && window.IRON_I18N.isEn ? "en-US" : "ru-RU";
    return price.toLocaleString(локаль) + " ₽";
  }

  function slugify(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9а-яё]+/gi, "-")
      .slice(0, 80);
  }

  function normalizeText(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  function normalizeCartIdForCompare(id) {
    const raw = String(id || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^a-z0-9а-я]+/giu, "-")
      .replace(/^-+|-+$/g,"");
    if (!raw) return "";
    return raw
      .split("-")
      .filter(Boolean)
      .filter((token) => !LEGACY_COUNTRY_TOKENS.has(token))
      .map((token) => {
        const gbMatch = token.match(/^(\d{2,4})gb$/u);
        if (gbMatch) return gbMatch[1];
        if (token === "1tb") return "1024";
        if (token === "2tb") return "2048";
        return token;
      })
      .join("-");
  }

  function idsLookEqual(leftId, rightId) {
    if(String(leftId).startsWith("used-")||String(rightId).startsWith("used-"))return leftId===rightId;
    if (!leftId || !rightId) return false;
    if (leftId === rightId) return true;
    const leftNorm = normalizeCartIdForCompare(leftId);
    const rightNorm = normalizeCartIdForCompare(rightId);
    if (!leftNorm || !rightNorm) return false;
    return leftNorm === rightNorm;
  }

  function getScriptBase() {
    const script = document.currentScript;
    if (script?.src) return script.src.replace(/[^/]+$/,"");
    return "../../js/";
  }

  // Страницы карточек товара генерируются пачкой (~1200 файлов) — проще
  // подключить мини-апп детект отсюда (уже грузится на каждой карточке), чем
  // редактировать <head> у всех файлов. Определяет мини-апп + прячет
  // шапку/подвал/MAX/оплату + показывает кнопку «назад» (см. telegram-miniapp.js).
  (function ensureTelegramMiniApp() {
    if (window.IRON_TG_MINIAPP_LOADED) return;
    window.IRON_TG_MINIAPP_LOADED = true;
    const s = document.createElement("script");
    s.src = getScriptBase() + "telegram-miniapp.js?v=20261220b";
    document.head.appendChild(s);
  })();

  // Окно помощника «Спросить мастера» (план 123, этап 6, 28.10.2026) — тем же путём, что и мини-апп: карточек
  // 27 тыс., адрес воркера и версия окна живут здесь, а не в каждой. Только русские карточки: по-английски помощник
  // умеет лишь поздороваться. CSP карточки должен пропускать воркер и Turnstile (card_builder.py).
  (function ensureAgentChat() {
    if (window.IRON_AGENT_CHAT_LOADED || !/^ru/i.test(document.documentElement.lang || "")) return;
    window.IRON_AGENT_CHAT_LOADED = true;
    const s = document.createElement("script");
    s.src = getScriptBase() + "agent-chat.js?v=2026-11-13-voice-1";
    s.defer = true;
    document.head.appendChild(s);
  })();

  function ensureConfig() {
    if (window.IRON_CONFIG?.googleSheetId) return Promise.resolve(window.IRON_CONFIG);
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = getScriptBase() + "config.js";
      s.onload = () => resolve(window.IRON_CONFIG || {});
      s.onerror = () => reject(new Error("Не удалось загрузить config.js"));
      document.head.appendChild(s);
    });
  }

  function getSheetCell(row, index) {
    const cell = row.c && row.c[index];
    if (!cell || cell.v == null) return "";
    return String(cell.v).trim();
  }

  function resolveSheetLayout(rows) {
    if (!rows.length) return { colMap: DEFAULT_COL_MAP, dataRows: [] };

    const firstCell = getSheetCell(rows[0], 0).toLowerCase();
    if (!firstCell.includes("товар")) {
      return { colMap: DEFAULT_COL_MAP, dataRows: rows };
    }

    const map = { name: 0, warranty: 1, country: 2, qty: 3, price: 4, warehouse: 5 };
    for (let i = 0; i < 6; i++) {
      const label = getSheetCell(rows[0], i).toLowerCase();
      if (label.includes("гарант")) map.warranty = i;
      else if (label.includes("страна")) map.country = i;
      else if (label.includes("колич")) map.qty = i;
      else if (label.includes("склад")) map.warehouse = i;
    }
    for (let i = 5; i >= 0; i--) {
      const label = getSheetCell(rows[0], i).toLowerCase();
      if (label.includes("продаж") || label.includes("цена")) {
        map.price = i;
        break;
      }
    }
    return { colMap: map, dataRows: rows.slice(1) };
  }

  function parseSheetRow(row, colMap) {
    const pick = (idx) => (idx >= 0 ? getSheetCell(row, idx) : "");
    return {
      name: cleanStoredProductName(pick(colMap.name)),
      warranty: pick(colMap.warranty),
      country: pick(colMap.country),
      qty: pick(colMap.qty),
      priceRaw: pick(colMap.price),
      warehouse: pick(colMap.warehouse),
    };
  }

  function normalizeProductFields(qty, priceRaw) {
    let q = String(qty || "").trim();
    let p = String(priceRaw || "").trim();
    const priceNum = parsePrice(p);
    const qtyNum = parsePrice(q);

    if (priceNum > 0 && priceNum < 1000 && /шт/i.test(q)) {
      return { qty: q, priceRaw: "" };
    }

    if (priceNum >= 1000 && qtyNum >= 1000 && q === p) {
      return { qty: "", priceRaw: p };
    }

    if ((priceNum < 1000 || !p) && qtyNum >= 1000 && !/шт/i.test(q)) {
      return { qty: "", priceRaw: q };
    }

    return { qty: q, priceRaw: p };
  }

  function cleanStoredProductName(name) {
    return String(name || "")
      .replace(/(\D)(\d{4,})$/, "$1")
      .trim();
  }

  function isCategoryRow(name, warranty, country, qty, price) {
    return name && !warranty && !country && !qty && !price;
  }

  function parseCatalogFromGviz(json) {
    const rows = json.table?.rows || [];
    const { colMap, dataRows } = resolveSheetLayout(rows);
    const products = [];

    for (const row of dataRows) {
      let { name, warranty, country, qty, priceRaw, warehouse } = parseSheetRow(row, colMap);
      if (!name) continue;
      if (/^обновлено:\s*/i.test(name)) continue;
      if (isCategoryRow(name, warranty, country, qty, priceRaw)) continue;

      ({ qty, priceRaw } = normalizeProductFields(qty, priceRaw));
      if (!priceRaw) continue;

      const price = parsePrice(priceRaw);
      if (!price || price < 100) continue;

      products.push({
        id: slugify(name + country + warehouse + price),
        name,
        country: country || "",
        warehouse: warehouse || "",
        price,
        priceLabel: formatPrice(price),
      });
    }

    return products;
  }

  function parseGvizResponse(text) {
    const match = text.match(/setResponse\(([\s\S]*)\);?\s*$/);
    if (!match) throw new Error("Неверный ответ Google Sheets");
    return JSON.parse(match[1]);
  }

  function writeCatalogCache(products) {
    if (!Array.isArray(products) || !products.length) return;
    try {
      sessionStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(products));
    } catch {
      /* sessionStorage может быть недоступен */
    }
  }

  function readCatalogCache() {
    try {
      const raw = sessionStorage.getItem(CATALOG_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length ? parsed : null;
    } catch {
      return null;
    }
  }

  function readPriceSheetCache(allowExpired) {
    try {
      const raw = sessionStorage.getItem(PRICE_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.json) return null;
      if (!allowExpired && Date.now() - parsed.ts > PRICE_CACHE_TTL_MS) return null;
      return parsed.json;
    } catch {
      return null;
    }
  }

  function getCatalogSync() {
    const cached = readCatalogCache();
    if (cached?.length) return cached;

    const sheetJson = readPriceSheetCache(false);
    if (sheetJson) {
      const products = parseCatalogFromGviz(sheetJson);
      if (products.length) {
        writeCatalogCache(products);
        return products;
      }
    }

    return null;
  }

  async function fetchSheetJson(sheetUrl) {
    const res = await fetch(sheetUrl, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return parseGvizResponse(await res.text());
  }

  async function fetchCatalogFromSheet(cfg) {
    const sheetId = cfg.googleSheetId;
    if (!sheetId) return [];

    const apiBase = String(cfg.apiUrl || "").replace(/\/$/,"");
    if (apiBase) {
      const res = await fetch(`${apiBase}/api/prices`);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const payload = await res.json();
      return Array.isArray(payload?.products) ? payload.products : [];
    }

    const base = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq`;
    const merged = [];
    const seenIds = new Set();

    for (const tab of SHEET_TABS) {
      const url = `${base}?tqx=out:json&sheet=${encodeURIComponent(tab)}&range=${encodeURIComponent("A1:F3000")}`;
      const json = await fetchSheetJson(url);
      for (const product of parseCatalogFromGviz(json)) {
        if (seenIds.has(product.id)) continue;
        seenIds.add(product.id);
        merged.push(product);
      }
    }

    return merged;
  }

  async function loadCatalog() {
    const sync = getCatalogSync();
    if (sync?.length) return sync;

    const cfg = await ensureConfig();
    try {
      const products = await fetchCatalogFromSheet(cfg);
      if (products.length) writeCatalogCache(products);
      return products;
    } catch (err) {
      const sheetJson = readPriceSheetCache(true);
      if (sheetJson) {
        const products = parseCatalogFromGviz(sheetJson);
        if (products.length) {
          writeCatalogCache(products);
          return products;
        }
      }
      throw err;
    }
  }

  function hasCanonicalPidInUrl() {
    return Boolean(String(new URLSearchParams(window.location.search).get(PID_PARAM) || "").trim());
  }

  function extractModelCode(name) {
    const appleSku = String(name || "").match(/\b(M[A-Z]{2,3}\d{1,4})\b/i);
    if (appleSku) return appleSku[1].toUpperCase();
    return "";
  }

  function findCatalogProduct(catalog, pickBtn, productId) {
    if (productId) {
      const byId = catalog.find((item) => idsLookEqual(item.id, productId));
      if (byId) return byId;
    }

    const name = pickBtn?.dataset?.name;
    const country = pickBtn?.dataset?.country;
    const warehouse = pickBtn?.dataset?.warehouse;
    if (!name) return null;

    const nName = normalizeText(name);
    const nCountry = normalizeText(country);
    const nWarehouse = normalizeText(warehouse);

    const exactMatches = catalog.filter(
      (item) =>
        normalizeText(item.name) === nName &&
        normalizeText(item.country) === nCountry &&
        normalizeText(item.warehouse) === nWarehouse
    );
    if (exactMatches.length === 1) return exactMatches[0];
    if (exactMatches.length > 1) {
      exactMatches.sort((a, b) => (b.price || 0) - (a.price || 0));
      return exactMatches[0];
    }

    // Страна у позиции меняется чаще, чем название: поставщик привозит ту же
    // модель из другой страны, и карточка, собранная вчера, переставала
    // находить свою цену — страница показывала «Цена: временно недоступна» и
    // мёртвую кнопку «Выбрать». Ищем ещё раз без страны (28.08.2026).
    // Из нескольких берём дорогую: занизить цену хуже, чем завысить.
    const byNameWarehouse = catalog.filter(
      (item) =>
        normalizeText(item.name) === nName &&
        (!nWarehouse || normalizeText(item.warehouse) === nWarehouse)
    );
    if (byNameWarehouse.length) {
      byNameWarehouse.sort((a, b) => (b.price || 0) - (a.price || 0));
      return byNameWarehouse[0];
    }

    const modelCode = extractModelCode(name);
    if (modelCode) {
      const byModel = catalog.filter((item) => {
        if (normalizeText(item.name) !== nName) return false;
        if (nWarehouse && normalizeText(item.warehouse) !== nWarehouse) return false;
        return extractModelCode(item.name) === modelCode;
      });
      if (byModel.length === 1) return byModel[0];
      if (byModel.length > 1) {
        byModel.sort((a, b) => (b.price || 0) - (a.price || 0));
        return byModel[0];
      }
    }

    return null;
  }

  function getDetailWrap() {
    return document.querySelector(".detail-wrap");
  }

  function setPriceState(state) {
    const wrap = getDetailWrap();
    if (wrap) wrap.dataset.priceState = state;
  }

  function applyLivePrice(pickBtn, product) {
    // Подпись собирается заново, а не берётся из product.priceLabel: кэш
    // каталога в localStorage общий для обеих версий сайта, и русская страница
    // показывала «58,600 ₽» после захода на английскую (найдено 18.08.2026).
    // Формат цены — производная от числа и языка, кэшировать её нечего.
    const label = formatPrice(parsePrice(product.price) || parsePrice(product.priceLabel));

    document.querySelectorAll(".price-card__price").forEach((el) => {
      el.textContent = label;
    });

    document.getElementById("retail-snapshot")?.remove();
    document.getElementById("retail-offer")?.remove();
    pickBtn.dataset.price = label;
    pickBtn.dataset.id = product.id;
    setPriceState("ready");
  }

  function markPriceError() {
    document.getElementById("retail-snapshot")?.remove();
    document.getElementById("retail-offer")?.remove();
    setPriceState("error");
  }

  function readCart() {
    try {
      const raw = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
      const input = Array.isArray(raw) ? raw : raw?.items;
      if (!Array.isArray(input)) return [];
      return input.filter((item) => item && item.id);
    } catch (_) {
      return [];
    }
  }

  function dedupeCartById(items) {
    const out = [];
    for (const item of items || []) {
      if (!item?.id) continue;
      if (out.some((existing) => idsLookEqual(existing.id, item.id))) continue;
      out.push(item);
    }
    return out;
  }

  function writeCart(items) {
    localStorage.setItem(CART_KEY, JSON.stringify(dedupeCartById(items)));
    renderMobileCartBar();
  }

  function ensureOrderChannels() {
    if (window.IRON_ORDER) return Promise.resolve(window.IRON_ORDER);
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = getScriptBase() + "order-channels.js?v=2026-11-12-1";
      s.onload = () => resolve(window.IRON_ORDER);
      s.onerror = () => reject(new Error("Не удалось загрузить order-channels.js?v=2026-11-12-1"));
      document.head.appendChild(s);
    });
  }

  function getTelegramUser() {
    return String(window.IRON_CONFIG?.telegramOrderUser || "ironsochi").replace(/^@/, "");
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function clearCart() {
    localStorage.setItem(CART_KEY, JSON.stringify([]));
    renderMobileCartBar();
    const pickBtn = document.getElementById("pickBtn");
    if (pickBtn) syncPickBtn(pickBtn);
  }

  function openTelegramOrder() {
    const cart = readCart();
    if (!cart.length) {
      window.location.href = "../../magazin.html";
      return;
    }
    ensureOrderChannels()
      .then((order) => {
        order.openTelegramOrder(cart);
      })
      .catch((err) => console.warn("[hybrid-cart]", err));
  }

  function openMaxOrder() {
    const cart = readCart();
    if (!cart.length) return;
    ensureOrderChannels()
      .then((order) => {
        order.openMaxOrder(cart);
      })
      .catch((err) => console.warn("[hybrid-cart]", err));
  }

  // Онлайн-оплата. Провайдер-агностично: см. комментарий в prices.js.
  // Ключ конфига payApiUrl (до 11.09.2026 был yandexPayApiUrl).
  function openPayment(method) {
    const cart = readCart();
    if (!cart.length) {
      window.location.href = "../../magazin.html";
      return;
    }
    ensureConfig()
      .then((cfg) => {
        if (!String(cfg?.payApiUrl || "").trim()) return;
        // Ведём на оформление, а не сразу в банк: там спросим телефон и куда
        // везти — без телефона СДЭК не оформит накладную (15.09.2026).
        window.location.href = "/oformlenie.html?method="
          + encodeURIComponent(method === "sbp" ? "sbp" : "card");
      })
      .catch((err) => console.warn("[hybrid-cart]", err));
  }

  /**
   * Подгружает модуль наценки по требованию. Карточек товаров на сайте сотни, и
   * все они собраны генератором — вписывать в каждую ещё один <script> значило бы
   * пересобирать весь каталог ради одной строки. Здесь же он нужен только когда
   * онлайн-оплата включена.
   */
  function ensurePayMarkup() {
    if (window.IRON_PAY) return Promise.resolve(window.IRON_PAY);
    return new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = "/js/pay-markup.js?v=2026-09-14-1";
      el.onload = () => resolve(window.IRON_PAY);
      el.onerror = reject;
      document.head.appendChild(el);
    });
  }

  /** Подписи кнопок с суммой: «Оплатить по СБП · 61 900 ₽». */
  function renderPayButtons() {
    if (window.IRON_CART_PRICE) return;
    const cart = readCart();
    const total = cart.reduce((s, p) => s + (p.price || 0), 0);
    if (!total) return;
    ensurePayMarkup()
      .then((pay) => pay.load().then((rates) => ({ pay, rates })))
      .then(({ pay, rates }) => {
        const b = pay.breakdown(total, rates);
        const set = (id, текст) => {
          document.querySelectorAll(id).forEach((el) => { el.textContent = текст; });
        };
        // Пока прямой СБП-ссылки нет, кнопка одна: способ выбирается на странице
        // банка, а сумма там посчитана по карточной ставке (см. prices.js).
        const base = String((window.IRON_CONFIG || {}).payApiUrl || "").trim();
        fetch(base + (base.includes("?") ? "&" : "?") + "action=modes", { cache: "no-store" })
          .then((r) => r.json())
          .catch(() => ({ sbp_direct: false }))
          .then((modes) => {
            if (modes && modes.sbp_direct) {
              set("#hybrid-cart-pay-sbp", `СБП · ${pay.формат(b.способы.сбп.итог)}`);
              set("#hybrid-cart-pay-card", `Картой · ${pay.формат(b.способы.карта.итог)}`);
              return;
            }
            document.querySelectorAll("#hybrid-cart-pay-sbp").forEach((el) => { el.hidden = true; });
            set("#hybrid-cart-pay-card", `Оплатить · ${pay.формат(b.способы.карта.итог)}`);
          });
      })
      .catch((err) => console.warn("[hybrid-cart] наценка", err));
  }

  function revealPayButton() {
    ensureConfig()
      .then((cfg) => {
        if (!String(cfg?.payApiUrl || "").trim()) return;
        document.querySelectorAll("#hybrid-cart-pay-sbp, #hybrid-cart-pay-card").forEach((el) => {
          el.hidden = false;
        });
        renderPayButtons();
      })
      .catch(() => {});
  }

  // ---- Навигация и корзина на странице товара (24.10.2026, второй заход) ----
  //
  // Утром 24.10 корзину на компьютере сделали плавающей плашкой внизу справа —
  // владелец: «где-то сбоку внизу растянута, неудобно, хотя куча места». И со
  // страницы товара некуда было пойти, кроме «Назад». Теперь как у магазинов
  // техники: над товаром — крошки «Магазин › Apple › iPhone», «← К результатам»
  // (магазин с теми же фильтрами, адрес хранит prices.js в sessionStorage),
  // соседние категории и поиск; корзина — кнопка в шапке и выезжающая панель.
  // На телефоне внизу короткая плашка «N шт · сумма · Корзина».
  // Карточек 24,5 тыс. и все собраны генератором, поэтому всё это строится
  // здесь, в скрипте, а не в разметке страниц.

  // Копия групп из prices.js (CATEGORY_GROUPS/CATEGORY_LABELS) — меняются вместе.
  const PD_GROUPS = [
    { id: "apple", ru: "Apple", en: "Apple", cats: ["iphone", "macbook", "ipad", "watch", "airpods", "mac"] },
    { id: "android", ru: "Android", en: "Android", cats: ["samsung", "xiaomi", "android", "galaxy_watch"] },
    { id: "laptops", ru: "Ноутбуки", en: "Laptops", cats: ["laptops"] },
    { id: "fun", ru: "Игры и гаджеты", en: "Gaming & gadgets", cats: ["gaming", "audio", "dyson", "gadgets", "meta"] },
    { id: "accessories", ru: "Аксессуары", en: "Accessories", cats: ["accessories", "other"] }];
  const PD_LABELS = {
    iphone: ["iPhone", "iPhone"], macbook: ["MacBook", "MacBook"], ipad: ["iPad", "iPad"],
    watch: ["Apple Watch", "Apple Watch"], airpods: ["AirPods", "AirPods"], mac: ["iMac · Mac mini", "iMac · Mac mini"],
    samsung: ["Samsung", "Samsung"], xiaomi: ["Xiaomi · POCO · Redmi", "Xiaomi · POCO · Redmi"],
    android: ["Pixel · OnePlus · Honor", "Pixel · OnePlus · Honor"], galaxy_watch: ["Galaxy Watch", "Galaxy Watch"],
    laptops: ["HP · Lenovo", "HP · Lenovo"], gaming: ["Приставки", "Gaming"], audio: ["Наушники и колонки", "Audio"],
    dyson: ["Dyson", "Dyson"], gadgets: ["Камеры и трекеры", "Cameras & trackers"], meta: ["Очки Meta", "Meta glasses"],
    accessories: ["Аксессуары", "Accessories"], other: ["Прочее", "Other"],
  };

  function isEnPage() {
    return window.IRON_I18N ? Boolean(window.IRON_I18N.isEn) : /^en/i.test(document.documentElement.lang || "");
  }

  function shopUrl(query) {
    return (isEnPage() ? "/en/shop.html" : "/magazin.html") + (query || "");
  }

  function pageCategory() {
    const m = decodeURIComponent(location.pathname).match(/\/hybrid-products\/([a-z_]+)\//);
    return m ? m[1] : "";
  }

  function pdLabel(cat) {
    const pair = PD_LABELS[cat];
    return pair ? pair[isEnPage() ? 1 : 0] : cat;
  }

  /** «← К результатам» — туда, откуда пришли (фильтры в адресе), иначе в категорию. */
  function backToResultsUrl(cat) {
    try {
      const last = sessionStorage.getItem("iron_shop_last");
      const shopPath = shopUrl("").replace(/\?.*$/, "");
      if (last && last.startsWith(shopPath)) return last;
    } catch (_) { /* без хранилища — просто категория */ }
    return shopUrl(cat ? "?cat=" + encodeURIComponent(cat) : "");
  }

  function ensureShopNav() {
    const wrap = getDetailWrap();
    if (!wrap || wrap.querySelector(".pd-nav")) return;
    const en = isEnPage();
    const cat = pageCategory();
    const group = PD_GROUPS.find((g) => g.cats.includes(cat));
    const name = (wrap.querySelector("h1")?.textContent || "").trim();
    const crumbs = [`<a href="${shopUrl("")}">${en ? "Shop" : "Магазин"}</a>`];
    if (group) crumbs.push(`<a href="${shopUrl("?g=" + group.id)}">${escapeHtml(en ? group.en : group.ru)}</a>`);
    if (cat && !(group && group.cats.length === 1)) crumbs.push(`<a href="${shopUrl("?cat=" + cat)}">${escapeHtml(pdLabel(cat))}</a>`);
    if (name) crumbs.push(`<span aria-current="page">${escapeHtml(name)}</span>`);

    const siblings = group && group.cats.length > 1
      ? group.cats
          .map((c) => `<a class="pd-nav__cat${c === cat ? " is-active" : ""}" href="${shopUrl("?cat=" + c)}">${escapeHtml(pdLabel(c))}</a>`)
          .join("")
      : "";

    const nav = document.createElement("nav");
    nav.className = "pd-nav";
    nav.setAttribute("aria-label", en ? "Shop navigation" : "Навигация по магазину");
    nav.innerHTML =
      `<div class="pd-nav__crumbs">${crumbs.join('<span class="pd-nav__sep" aria-hidden="true">›</span>')}</div>` +
      `<div class="pd-nav__row">` +
      `<a class="pd-nav__back" href="${escapeHtml(backToResultsUrl(cat))}">← ${en ? "Back to results" : "К результатам"}</a>` +
      (siblings ? `<div class="pd-nav__cats">${siblings}<a class="pd-nav__cat pd-nav__cat--all" href="${shopUrl("")}">${en ? "All categories" : "Все разделы"}</a></div>` : `<div class="pd-nav__cats"><a class="pd-nav__cat pd-nav__cat--all" href="${shopUrl("")}">${en ? "All categories" : "Все разделы"}</a></div>`) +
      `<form class="pd-nav__search" action="${shopUrl("")}" method="get" role="search">` +
      `<input type="search" name="q" placeholder="${en ? "Search: iPhone 16, MacBook Air…" : "Поиск: iPhone 16, MacBook Air…"}" aria-label="${en ? "Search the shop" : "Поиск по магазину"}">` +
      `</form></div>`;
    wrap.insertBefore(nav, wrap.firstChild);
  }

  function ensureCartUi() {
    if (document.querySelector(".pd-cart")) return;
    const en = isEnPage();

    // Кнопка корзины в шапке (вместо прежней плашки внизу на компьютере).
    const headerInner = document.querySelector(".site-header .header-inner");
    if (headerInner) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pd-cart-btn";
      btn.setAttribute("aria-haspopup", "dialog");
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2.2l2.3 11.2a1.5 1.5 0 0 0 1.5 1.2h8.4a1.5 1.5 0 0 0 1.5-1.1L21 8H6.1"/><circle cx="9.5" cy="20" r="1.3"/><circle cx="17" cy="20" r="1.3"/></svg>' +
        `<span class="pd-cart-btn__label">${en ? "Cart" : "Корзина"}</span><b class="pd-cart-btn__n" id="hybrid-cart-count">0</b>`;
      btn.addEventListener("click", () => toggleCartPanel());
      headerInner.appendChild(btn);
    }

    const panel = document.createElement("aside");
    panel.className = "pd-cart";
    panel.id = "pd-cart";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", en ? "Cart" : "Корзина");
    panel.hidden = true;
    panel.innerHTML =
      `<div class="pd-cart__head"><h3>${en ? "Cart" : "Корзина"} <span id="pd-cart-n">0</span></h3>` +
      `<button type="button" class="pd-cart__close" aria-label="${en ? "Close" : "Закрыть"}">×</button></div>` +
      '<ul class="pd-cart__list" id="pd-cart-list"></ul>' +
      `<div class="pd-cart__sum"><span>${en ? "Total" : "Итого"}</span><strong id="hybrid-cart-total-mobile">—</strong></div>` +
      '<div class="pd-cart__actions">' +
      `<button type="button" class="btn btn-primary" id="hybrid-cart-telegram">${en ? "Reserve in Telegram" : "Забронировать в Telegram"}</button>` +
      `<button type="button" class="btn btn-primary" id="hybrid-cart-max">${en ? "Reserve in MAX" : "Забронировать в MAX"}</button>` +
      `<button type="button" class="btn btn-primary" id="hybrid-cart-pay-sbp" hidden>${T("cart.pay_sbp", "СБП")}</button>` +
      `<button type="button" class="btn btn-primary" id="hybrid-cart-pay-card" hidden>${T("cart.pay_card", "Картой")}</button>` +
      `<a class="btn btn-secondary" href="${shopUrl("#cart")}">${en ? "Open in the shop" : "Открыть в магазине"}</a>` +
      "</div>";
    document.body.appendChild(panel);
    panel.querySelector(".pd-cart__close").addEventListener("click", () => toggleCartPanel(false));
    panel.querySelector("#hybrid-cart-pay-sbp")?.addEventListener("click", () => openPayment("sbp"));
    panel.querySelector("#hybrid-cart-pay-card")?.addEventListener("click", () => openPayment("card"));
    panel.querySelector("#hybrid-cart-telegram")?.addEventListener("click", openTelegramOrder);
    panel.querySelector("#hybrid-cart-max")?.addEventListener("click", openMaxOrder);
    panel.querySelector("#pd-cart-list").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-remove]");
      if (!btn) return;
      writeCart(readCart().filter((item) => !idsLookEqual(item?.id, btn.dataset.remove)));
      const pickBtn = document.getElementById("pickBtn");
      if (pickBtn) syncPickBtn(pickBtn);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") toggleCartPanel(false);
    });
    document.addEventListener("click", (event) => {
      if (panel.hidden) return;
      if (panel.contains(event.target) || event.target.closest(".pd-cart-btn, .hybrid-detail-cart-bar, #pickBtn")) return;
      toggleCartPanel(false);
    });

    // Телефон: короткая плашка внизу — сумма и «Корзина», кнопки заказа в панели.
    const bar = document.createElement("div");
    bar.className = "cart-mobile-bar hybrid-detail-cart-bar";
    bar.innerHTML =
      '<span class="cart-mobile-bar__info">' +
      `<strong id="hybrid-cart-count-mobile">0</strong> <span id="hybrid-cart-units">${T("hybrid.items", "шт.")}</span> · <strong id="hybrid-cart-sum-mobile">—</strong>` +
      "</span>" +
      `<button type="button" class="btn btn-primary">${en ? "Cart" : "Корзина"}</button>`;
    bar.querySelector("button").addEventListener("click", () => toggleCartPanel());
    document.body.appendChild(bar);
    revealPayButton();
  }

  function toggleCartPanel(force) {
    const panel = document.getElementById("pd-cart");
    if (!panel) return;
    const open = typeof force === "boolean" ? force : panel.hidden;
    panel.hidden = !open;
    document.querySelector(".pd-cart-btn")?.setAttribute("aria-expanded", open ? "true" : "false");
  }

  // Имя прежней функции оставлено: её зовут writeCart, clearCart и обработчики.
  function renderMobileCartBar(highlight) {
    ensureCartUi();
    const cart = readCart();
    setTimeout(() => window.IRON_CART_PRICE?.update(cart), 0);
    const count = cart.length;
    const total = cart.reduce((s, p) => s + (p.price || 0), 0);
    const totalLabel = count ? formatPrice(total) : "—";
    const set = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    set("hybrid-cart-count", String(count));
    set("hybrid-cart-count-mobile", String(count));
    set("pd-cart-n", String(count));
    set("hybrid-cart-total-mobile", totalLabel);
    set("hybrid-cart-sum-mobile", totalLabel);
    // «1 items» читается как недоделка — на английском единственное число.
    set("hybrid-cart-units", count === 1 ? T("hybrid.item_one", "шт.") : T("hybrid.items", "шт."));
    document.querySelector(".pd-cart-btn")?.classList.toggle("has-items", count > 0);
    document.querySelector(".hybrid-detail-cart-bar")?.classList.toggle("is-empty", count === 0);

    const list = document.getElementById("pd-cart-list");
    if (list) {
      list.onclick = (event) => { const b=event.target.closest("[data-qty]"); if(!b)return;
        const items=readCart(), item=items.find((x)=>idsLookEqual(x.id,b.dataset.id)); if(!item||item.бу)return;
        item.orderQty=Math.max(1,Math.min(99,(Number(item.orderQty)||1)+Number(b.dataset.qty))); writeCart(items); };
      list.innerHTML = count
        ? cart
            .map(
              (item) =>
                `<li><span class="pd-cart__name">${escapeHtml(item.name || "")}<small>${escapeHtml(
                  [item.priceLabel || formatPrice(item.price || 0), item.country].filter(Boolean).join(" · ")
                )}</small><span class="cart-quantity"${item.бу?" hidden":""}><button type="button" data-qty="-1" data-id="${escapeHtml(item.id)}">−</button><b>${item.orderQty || 1} шт.</b><button type="button" data-qty="1" data-id="${escapeHtml(item.id)}">+</button></span></span><button type="button" class="pd-cart__remove" data-remove="${escapeHtml(
                  item.id
                )}" aria-label="${isEnPage() ? "Remove" : "Убрать"}">×</button></li>`
            )
            .join("")
        : `<li class="pd-cart__empty">${isEnPage() ? "The cart is empty" : "Корзина пуста — нажмите «+ Выбрать»"}</li>`;
    }
    document.querySelectorAll("#hybrid-cart-telegram, #hybrid-cart-max, #hybrid-cart-pay-sbp, #hybrid-cart-pay-card").forEach((b) => {
      b.disabled = !count;
    });
    // Подписи «СБП · сумма» пересчитываются при каждом изменении корзины,
    // а не только при загрузке страницы (иначе первая покупка шла без суммы).
    if (count && !document.getElementById("hybrid-cart-pay-sbp")?.hidden) renderPayButtons();

    if (highlight) {
      // Добавили товар: на компьютере открываем панель, на телефоне мигает плашка.
      if (window.matchMedia("(min-width: 901px)").matches) toggleCartPanel(true);
      const target = document.querySelector(".hybrid-detail-cart-bar");
      if (target) {
        target.classList.add("is-highlight");
        window.setTimeout(() => target.classList.remove("is-highlight"), 900);
      }
    }
  }

  function getCartIndex(cart, productId) {
    if (!productId) return -1;
    return cart.findIndex((item) => idsLookEqual(item?.id, productId));
  }

  function resolveProductId(pickBtn) {
    const urlPid = new URLSearchParams(window.location.search).get(PID_PARAM);
    const canonical = String(urlPid || "").trim();
    if (canonical) return canonical;
    return String(pickBtn?.dataset?.id || "").trim();
  }

  function buildCartItem(pickBtn, productId) {
    const price = parsePrice(pickBtn.dataset.price);
    return {
      id: productId,
      name: String(pickBtn.dataset.name || "").trim(),
      country: String(pickBtn.dataset.country || "").trim(),
      warehouse: String(pickBtn.dataset.warehouse || "").trim(),
      price,
      priceLabel: formatPrice(price),
    };
  }

  function syncPickBtn(pickBtn) {
    if (!pickBtn) return;
    const wrap = getDetailWrap();
    if (wrap?.dataset.priceState !== "ready") {
      pickBtn.textContent = T("shop.select", "+ Выбрать");
      pickBtn.classList.remove("is-active");
      return;
    }

    const productId = resolveProductId(pickBtn);
    const inCart = getCartIndex(readCart(), productId) >= 0;
    pickBtn.textContent = inCart ? T("shop.selected", "✓ В корзине") : T("shop.select", "+ Выбрать");
    pickBtn.classList.toggle("is-active", inCart);
  }

  function tryApplyCatalogPrice(pickBtn, catalog) {
    if (!catalog?.length) return false;

    const productId = resolveProductId(pickBtn);
    const product = findCatalogProduct(catalog, pickBtn, productId);
    if (!product) return false;

    applyLivePrice(pickBtn, product);
    syncPickBtn(pickBtn);
    return true;
  }

  // A filename can contain yesterday's price. Use only a successfully
  // resolved variant, never a partial-name match or a stale number in a URL.
  function productSchema(pickBtn, product) {
    document.getElementById("retail-offer")?.remove();
    if (!product || !["name", "country", "warehouse"].every(k =>
        normalizeText(product[k] || "") === normalizeText(pickBtn.dataset[k] || ""))) return;
    const price = parsePrice(product.price);
    const url = document.querySelector('link[rel="canonical"]')?.href;
    const name = document.querySelector("h1")?.textContent.trim();
    if (!url || !name || !Number.isSafeInteger(price) || price <= 0) return;
    const offer = {"@type": "Offer", url, price, priceCurrency: "RUB",
      itemCondition: "https://schema.org/NewCondition",
      seller: {"@type": "Organization", "@id": "https://1iron.ru/#business", name: "IRON SERVICE"}};
    // Do not infer in-store availability from a price. S3 and S4 are orders.
    if (product.warehouse === "(S4)") offer.availability = "https://schema.org/PreOrder";
    else if (product.warehouse === "(S3)") offer.availability = "https://schema.org/BackOrder";
    else if (product.inStock === true) offer.availability = "https://schema.org/InStock";
    const schema = document.createElement("script");
    schema.type = "application/ld+json";
    schema.id = "retail-offer";
    schema.textContent = JSON.stringify({"@context": "https://schema.org", "@type": "Product",
      name, url, image: document.getElementById("mainImg")?.src, offers: offer});
    document.head.append(schema);
  }

  async function syncLivePrice(pickBtn) {
    setPriceState("pending");

    const syncCatalog = getCatalogSync();
    if (tryApplyCatalogPrice(pickBtn, syncCatalog)) {
      /* показали цену из того же кэша, что и листинг */
    }

    try {
      const catalog = await loadCatalog();
      if (!catalog.length) {
        if (getDetailWrap()?.dataset.priceState !== "ready") markPriceError();
        return;
      }

      const productId = resolveProductId(pickBtn);
      const product = findCatalogProduct(catalog, pickBtn, productId);
      if (!product) {
        if (getDetailWrap()?.dataset.priceState !== "ready") markPriceError();
        return;
      }

      applyLivePrice(pickBtn, product);
      syncPickBtn(pickBtn);
      productSchema(pickBtn, product);
    } catch (err) {
      console.warn("[hybrid-cart] price sync failed:", err);
      if (getDetailWrap()?.dataset.priceState !== "ready") markPriceError();
    }
  }

  function initDetailCart() {
    const pickBtn = document.getElementById("pickBtn");
    if (!pickBtn || pickBtn.dataset.cartBound === "1") return;
    pickBtn.dataset.cartBound = "1";

    pickBtn.addEventListener("click", () => {
      if (getDetailWrap()?.dataset.priceState !== "ready") return;

      const productId = resolveProductId(pickBtn);
      if (!productId) return;

      let cart = readCart();
      const idx = getCartIndex(cart, productId);
      if (idx >= 0) {
        cart = cart.filter((item) => !idsLookEqual(item?.id, productId));
      } else {
        cart.push(buildCartItem(pickBtn, productId));
      }
      writeCart(cart);
      syncPickBtn(pickBtn);
      renderMobileCartBar(idx < 0);
    });

    // Корзину могли поменять в соседней вкладке магазина — подхватываем.
    window.addEventListener("storage", (event) => {
      if (event.key !== CART_KEY) return;
      syncPickBtn(pickBtn);
      renderMobileCartBar();
    });
    window.addEventListener("pageshow", () => {
      syncPickBtn(pickBtn);
      renderMobileCartBar();
    });

    syncPickBtn(pickBtn);
    syncLivePrice(pickBtn);
    ensureShopNav();
    renderMobileCartBar();
  }

  // Словарь грузится здесь: на детальной карточке нет prices.js, который делает
  // это в магазине. На русской версии load() не делает ни одного запроса.
  function запуск() {
    const словарь = window.IRON_I18N
      ? window.IRON_I18N.load("/data/i18n/shop.en.json")
      : Promise.resolve(null);
    словарь.then(initDetailCart, initDetailCart);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", запуск);
  } else {
    запуск();
  }
})();
