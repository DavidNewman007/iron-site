(() => {
  "use strict";

  const FEED = "https://script.google.com/macros/s/AKfycbyOtzn7cQARc_H9heNEvukPwMhsOapCMc8BNNLi1IBZ9zLABBpb2wJvePbHnpQLPKbr/exec?action=public-shelf";
  const CHECK_MS = 30_000;
  const catalog = document.querySelector("#shelf-catalog");
  if (!catalog) return;
  const search = catalog.querySelector("#shelf-search");
  const filter = catalog.querySelector("#shelf-category");
  const showOrder = catalog.querySelector("#shelf-show-order");
  const status = catalog.querySelector("#shelf-status");
  const tables = catalog.querySelector("#shelf-tables");
  const collator = new Intl.Collator("ru", {numeric: true});
  const rub = new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 2});
  const time = new Intl.DateTimeFormat("ru-RU", {timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit"});
  const groups = [
    {key: "battery", name: "АКБ iPhone"},
    {key: "display", name: "Дисплеи и стёкла"},
    {key: "camera", name: "Камеры"},
    {key: "flex", name: "Шлейфы и беспроводная зарядка"},
    {key: "body", name: "Корпуса и задние стёкла"},
    {key: "other", name: "Другие запчасти"},
    {key: "mac-display", name: "Матрицы MacBook", future: true},
    {key: "mac-battery", name: "АКБ MacBook", future: true},
  ];
  let latest = null;
  let orderItems = null;
  let orderLoading = false;
  let orderUnavailable = false;
  let stale = false;
  let request = null;
  let timer = null;
  let failures = 0;
  let previousIds = "";

  function node(tag, value = "", className = "") {
    const element = document.createElement(tag);
    if (value) element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  function normalize(value) {
    return value.toLowerCase().replace(/ё/g, "е").replace(/\bakb\b|аккумулятор[а-я]*/g, "акб").trim();
  }

  function category({part, model}) {
    const mac = /macbook/i.test(model);
    if (/акб|аккумулятор/i.test(part)) return mac ? "mac-battery" : /iphone/i.test(model) ? "battery" : "other";
    if (/заднее стекло|корпус/i.test(part)) return "body";
    if (/диспле|матриц|тачскрин|стекло диспле/i.test(part)) return mac ? "mac-display" : "display";
    if (/шлейф|катушк/i.test(part)) return "flex";
    if (/камер/i.test(part)) return "camera";
    return "other";
  }

  function batteryRank(variant) {
    if (/box/i.test(variant)) return 0;
    if (/подлин/i.test(variant)) return 1;
    if (/б\/у/i.test(variant)) return 2;
    if (/снят/i.test(variant)) return 3;
    return 4;
  }

  function itemKey(item) {
    return [item.part, item.model, item.variant, item.color]
      .map(value => normalize(value).replace(/\s*\/\s*/g, "/").replace(/\s+/g, " "))
      .join("\u001f");
  }

  function publicOrderCatalog(data) {
    if (!Array.isArray(data?.позиции)) throw new Error("Каталог недоступен");
    const unique = new Map();
    for (const row of data.позиции) {
      if (typeof row?.узел !== "string" || typeof row.модель !== "string" ||
          !Number.isFinite(row.цена) || row.цена <= 0) continue;
      const item = {
        part: row.узел, model: row.модель, variant: String(row.вариант || ""),
        color: String(row.цвет || ""), quantity: 0, order: true,
        // A price from the older shelf snapshot may have excluded shipping.
        price: row.наличие > 0 ? null : row.цена,
      };
      unique.set(itemKey(item), item);
    }
    return [...unique.values()];
  }

  function checkPayload(data) {
    if (data?.ok !== true || !Array.isArray(data.items) || !Number.isFinite(Date.parse(data.checkedAt))) {
      throw new Error("Склад недоступен");
    }
    if (data.items.some(item => !item || typeof item.part !== "string" || typeof item.model !== "string" ||
        typeof item.variant !== "string" || typeof item.color !== "string" ||
        !Number.isInteger(item.quantity) || item.quantity <= 0 ||
        (item.price !== null && (!Number.isFinite(item.price) || item.price <= 0)))) {
      throw new Error("Не удалось прочитать прайс");
    }
    return data;
  }

  function priceTable(sections) {
    const table = node("table", "", "shelf-group");
    table.append(node("caption", "Запчасти Apple", "visually-hidden"));
    const heading = node("tr");
    for (const label of ["Запчасть и модель", "Наличие", "Цена, ₽"]) {
      const th = node("th", label);
      th.scope = "col";
      heading.append(th);
    }
    table.createTHead().append(heading);
    for (const {group, items} of sections) {
      const body = table.createTBody();
      const groupHeader = node("th", group.name, "shelf-section-title");
      groupHeader.colSpan = 3;
      groupHeader.scope = "rowgroup";
      body.insertRow().append(groupHeader);
      if (!items.length) {
        const cell = node("td", "Модели и цены добавим после поступления.", "shelf-future");
        cell.colSpan = 3;
        body.insertRow().append(cell);
      }
      const variants = new Map();
      for (const item of items) {
        const variant = item.variant && normalize(item.variant) !== normalize(item.part) ? item.variant.trim() : "Другие варианты";
        if (!variants.has(variant)) variants.set(variant, []);
        variants.get(variant).push(item);
      }
      for (const [variant, variantItems] of variants) {
        const subheading = node("th", variant, "shelf-variant-title");
        subheading.colSpan = 3;
        subheading.scope = "rowgroup";
        body.insertRow().append(subheading);
        for (const item of variantItems) {
          const tr = body.insertRow();
          const color = group.key === "battery" || group.key === "mac-battery" ? "" : item.color;
          const name = [item.part, item.model, color].filter(Boolean).join(" · ");
          const model = node("th", name, "shelf-model");
          model.scope = "row";
          tr.append(model, node("td", item.order ? "Под заказ" : `${item.quantity} шт.`, item.order ? "shelf-order" : "shelf-in-stock"),
            node("td", item.price === null ? "Уточнить" : rub.format(item.price), "shelf-price"));
        }
      }
    }
    return table;
  }

  function render() {
    const ordersEnabled = showOrder.checked;
    status.toggleAttribute("data-stale", stale || (ordersEnabled && orderUnavailable));
    if (!latest && !(ordersEnabled && orderItems)) {
      status.textContent = stale ? "Остатки пока недоступны. Пробуем загрузить прайс." : "Загружаем остатки склада…";
      return;
    }
    const liveItems = latest?.items ?? [];
    let itemsForMode = liveItems;
    if (ordersEnabled && orderItems) {
      const stockKeys = new Set(liveItems.map(itemKey));
      itemsForMode = [...liveItems, ...orderItems.filter(item => !stockKeys.has(itemKey(item)))];
    }
    const cataloguedGroups = new Set(itemsForMode.map(category));
    const selected = filter.value;
    const terms = normalize(search.value).split(/\s+/).filter(Boolean);
    const available = groups.filter(group => group.future || cataloguedGroups.has(group.key));
    const optionIds = available.map(g => g.key).join(",");
    if (optionIds !== previousIds || filter.options.length === 0) {
      filter.replaceChildren(new Option("Все разделы", ""),
        ...available.map(group => new Option(group.name, group.key)));
      filter.value = available.some(group => group.key === selected) ? selected : "";
      previousIds = optionIds;
    }
    const active = available.filter(group => !filter.value || group.key === filter.value);
    const matched = itemsForMode.filter(item => {
      const text = normalize([item.part, item.model, item.variant, item.color].join(" "));
      return (!filter.value || category(item) === filter.value) && terms.every(term => text.includes(term));
    });
    const sections = [];
    for (const group of active) {
      const items = matched.filter(item => category(item) === group.key);
      if (items.length || (group.future && !terms.length)) {
        items.sort((a, b) => Number(Boolean(a.order)) - Number(Boolean(b.order)) ||
          (group.key === "battery" ? batteryRank(a.variant) - batteryRank(b.variant) : 0) ||
          collator.compare(a.model, b.model) || collator.compare(a.variant, b.variant));
        sections.push({group, items});
      }
    }
    const scrollLeft = tables.scrollLeft;
    tables.replaceChildren(...(sections.length ? [priceTable(sections)] : []));
    tables.scrollLeft = scrollLeft;
    const checked = latest ? time.format(new Date(latest.checkedAt)) + " МСК" : "";
    const summary = latest ? (stale ? `Остатки не обновились. Последняя проверка в ${checked}.` : `Остатки проверены в ${checked}.`) :
      (stale ? "Остатки склада временно недоступны." : "Проверяем остатки склада.");
    const orderStatus = !ordersEnabled ? "" : orderLoading ? " Загружаем позиции под заказ." :
      orderUnavailable ? " Часть прайса под заказ временно недоступна." : "";
    const empty = terms.length ? "По вашему запросу запчастей нет." :
      filter.value ? "В этом разделе пока нет позиций в наличии." : "На полке пока нет позиций в наличии.";
    const text = (matched.length ? `Позиций: ${matched.length}. ` : empty + " ") + summary + orderStatus;
    if (status.textContent !== text) status.textContent = text;
  }

  async function loadOrderCatalog() {
    if (orderItems || orderLoading) return;
    orderLoading = true;
    orderUnavailable = false;
    render();
    try {
      const res = await fetch("data/parts.json", {signal: AbortSignal.timeout(12_000)});
      if (!res.ok) throw new Error("Каталог недоступен");
      orderItems = publicOrderCatalog(await res.json());
    } catch {
      orderUnavailable = true;
    } finally {
      orderLoading = false;
      render();
    }
  }

  async function refresh() {
    if (document.hidden || request) return;
    clearTimeout(timer);
    request = new AbortController();
    const timeout = setTimeout(() => request?.abort(), 12_000);
    try {
      const res = await fetch(FEED, {cache: "no-store", credentials: "omit", signal: request.signal});
      if (!res.ok) throw new Error("Прайс недоступен");
      const next = checkPayload(await res.json());
      const changed = !latest || stale || latest.checkedAt !== next.checkedAt;
      latest = next;
      stale = false;
      failures = 0;
      if (changed) render();
    } catch {
      stale = true;
      failures += 1;
      render();
    } finally {
      clearTimeout(timeout);
      request = null;
      if (!document.hidden) timer = setTimeout(refresh, Math.min(120_000, CHECK_MS * 2 ** failures));
    }
  }

  search.addEventListener("input", render);
  filter.addEventListener("change", render);
  showOrder.addEventListener("change", () => {
    if (showOrder.checked && !orderItems && !orderLoading) void loadOrderCatalog();
    else render();
  });
  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer);
    if (!document.hidden) refresh();
  });
  if (showOrder.checked) void loadOrderCatalog();
  refresh();
})();
