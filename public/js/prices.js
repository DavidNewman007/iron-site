/**
 * Прайс из Google Таблицы (лист PriceDA-All) + корзина → Telegram @ironsochi
 */
(function () {
  const cfg = window.IRON_CONFIG || {};

  // Локализация подписей (17.08.2026). Данные — товары, цены, наличие — берутся
  // из той же Google Таблицы, что и на русской версии, поэтому новая позиция
  // появляется на /en/ сама. Переводятся только подписи и служебные значения.
  // Фолбэк обязан повторять ВЕСЬ интерфейс модуля. 17.08.2026 в нём не хватало
  // productName — и русская страница магазина, где i18n.js тогда ещё не был
  // подключён, падала с TypeError и не показывала ни одного товара. Проверка в
  // браузере поймала это до деплоя.
  const I18N = window.IRON_I18N || {
    isEn: false,
    t: (key, ru) => ru,
    value: (section, v) => v,
    country: (v) => v,
    quantity: (v) => v,
    productName: (v) => v,
    ready: (fn) => fn(),
    load: () => Promise.resolve(null),
  };
  const T = (key, ru, params) => I18N.t(key, ru, params);
  const SHEET_ID = cfg.googleSheetId || "";
  // Prices/Prices-2 — наличие (склады S1/S2), Prices-3 — поставка под заказ
  // (склад S3, Dr.Store МСК, добавлен 16.08.2026). Порядок важен: товары
  // складываются в том же порядке, что и листы, поэтому «под заказ» встаёт
  // хвостом каждой секции, а не оттесняет наличие.
  // Prices-4 — предзаказ склада 1 (S4, Double Apple, новые iPhone, 5–8 дней,
  // добавлен 15.09.2026). Prices-5 — склад S5, OptSochiMobile, наличие в Сочи
  // (30.10.2026). Список обязан совпадать с hybrid-cart.js.
  const SHEET_TABS = ["Prices", "Prices-2", "Prices-3", "Prices-4", "Prices-5"];
  // Лист, у которого строки обязаны быть своего склада: пока Apps Script не создал
  // лист, gviz отдаёт вместо него ПЕРВЫЙ лист книги (см. parseSheetJson), и без
  // проверки S5 показал бы копию склада 1 под чужой меткой.
  const TAB_WAREHOUSE_RE = { "Prices-5": /\(?\s*S5\s*\)?/i };
  const PREORDER_SHEET_TABS = ["Prices-3", "Prices-4"];
  const PREORDER_WAREHOUSE_RE = /\(?\s*S[34]\s*\)?/i;
  // Склад 1 в режиме предзаказа: для клиента это «предзаказ», а не «под заказ».
  const PREORDER_NEW_WAREHOUSE_RE = /\(?\s*S4\s*\)?/i;
  // Запасной срок для строк без колонки «Срок» (старый лист S3). Срок каждой
  // позиции приходит из колонки G публичного листа и лежит в product.eta.
  const PREORDER_ETA_TEXT = I18N.isEn ? "1–2 days" : "1–2 дня";

  /** «1–2 дня» / «5–8 дней» → «1–2 days» / «5–8 days» для английских страниц. */
  function localizeEta(eta) {
    const text = String(eta || "").trim().replace(/\b5[–-]7(?=\s*(?:дн|days))/g, "5–8");
    if (!text) return "";
    return I18N.isEn ? text.replace(/\s*дн(?:я|ей)\s*$/u, " days") : text;
  }

  /**
   * Бейдж на карточке и в корзине: «🛩️ под заказ, 1–2 дня» (Dr.Store, S3) или
   * «🛩️ предзаказ, 5–8 дней» (новые iPhone, S4). Срок берётся из товара, а
   * не из константы — с 15.09.2026 сроки у складов разные.
   */
  function preorderBadgeText(product) {
    const isNew = PREORDER_NEW_WAREHOUSE_RE.test(String((product && product.warehouse) || ""));
    // Без срока в товаре (позиция, добавленная со страницы карточки) — по складу:
    // S4 — 5–8 дней, иначе 1–2. Раньше S4 без срока показывался «1–2 дня» (12.10.2026).
    const eta = localizeEta(product && product.eta) || (isNew ? (I18N.isEn ? "5–8 days" : "5–8 дней") : PREORDER_ETA_TEXT);
    if (I18N.isEn) return `🛩️ ${isNew ? "pre-order" : "to order"}, ${eta}`;
    return `🛩️ ${isNew ? "предзаказ" : "под заказ"}, ${eta}`;
  }

  // ——— Гарантии (те же правила, что в боте: cloudflare-order-bot/src/worker.js) ———
  //
  // Видов три, и они отличаются не только сроком, но и тем, КТО принимает
  // решение по обращению:
  //   included — только склад S1 и только у части позиций: обслуживаем мы,
  //              1–2 недели, при невозможности ремонта деньги или аналог;
  //   extra    — платная 2000₽ у обоих Dr.Store (S2/S3): устройство уезжает в
  //              сервис Apple за границу, решение за Apple, 1–2 месяца;
  //   basic    — всё остальное: 7 дней либо до активации.
  //
  // Правила продублированы, а не вынесены в общий модуль: сайт и бот — разные
  // репозитории и разные среды выполнения. При правке менять В ОБОИХ местах.
  const EXTRA_WARRANTY_PRICE = 2000;
  const WARRANTY_INCLUDED_MARK = "Гарантия 1 год включена";
  const EXTRA_WARRANTY_DR_STORE_RE = /\(?\s*S[23]\s*\)?/i;
  const EXTRA_WARRANTY_EXCLUDED_CATEGORIES = ["accessories", "airpods"];
  const EXTRA_WARRANTY_EXCLUDED_NAME_RE = /galaxy\s*buds/i;
  const WARRANTY_CONTACT_USERNAME = "ironsochi";

  function hasIncludedWarranty(product) {
    return String(product?.warranty || "").includes(WARRANTY_INCLUDED_MARK);
  }

  function isExtraWarrantyEligible(product) {
    if (!product) return false;
    if (!EXTRA_WARRANTY_DR_STORE_RE.test(product.warehouse || "")) return false;
    if (hasIncludedWarranty(product)) return false;
    if (String(product.warranty || "").trim()) return false;
    if (EXTRA_WARRANTY_EXCLUDED_CATEGORIES.includes(product.category)) return false;
    if (EXTRA_WARRANTY_EXCLUDED_NAME_RE.test(product.name || "")) return false;
    return true;
  }

  /** "included" | "extra" | "basic" — как и в боте, extra значит «можно купить». */
  function warrantyKindFor(product) {
    if (hasIncludedWarranty(product)) return "included";
    if (isExtraWarrantyEligible(product)) return "extra";
    return "basic";
  }

  const WARRANTY_SHORT_LABEL = I18N.isEn
    ? {
        included: "🛡️ 1-year warranty included",
        extra: "🛡 7 days basic · can be extended to a year",
        basic: "🛡 Basic warranty — 7 days or until activation",
      }
    : {
        included: "🛡️ Гарантия 1 год включена",
        extra: "🛡 Базовая 7 дней · можно продлить до года",
        basic: "🛡 Базовая гарантия — 7 дней либо до активации",
      };

  // Вступление одно на все три вида: гарантия — страховка, а не ожидание
  // поломки. Формулировка владельца (16.08.2026).
  //
  // Тексты собираются из ключей, а не лежат готовым HTML: раньше три больших
  // блока были захардкожены по-русски и на /en/ модалка открывалась целиком на
  // русском — единственное место магазина, где так было. Русский текст остаётся
  // здесь значением по умолчанию, английский приходит из shop.en.json
  // (18.08.2026).
  const WARRANTY_INTRO_HTML = () =>
    "<p>" + T("warranty.intro",
      "Гарантия — это, по сути, страховка. Пользуются ей единицы: техника Apple " +
      "надёжная, и на тысячи проданных устройств приходятся единичные обращения. " +
      "Но если случай окажется вашим — вот что будет.") + "</p>";

  const WARRANTY_EXCLUSIONS_HTML = () =>
    "<h4>" + T("warranty.not_covered", "Что не покрывает") + "</h4><ul>" +
    "<li>" + T("warranty.not_covered_1",
      "Механические повреждения: удары, трещины, сколы, попадание влаги.") + "</li>" +
    "<li>" + T("warranty.not_covered_2",
      "Последствия самостоятельного или стороннего ремонта.") + "</li>" +
    "<li>" + T("warranty.not_covered_3",
      "Естественный износ, в том числе снижение ёмкости батареи.") + "</li>" +
    "</ul>";

  function warrantyInfoHtml(kind) {
    const how = "<h4>" + T("warranty.how_we_handle", "Как обслуживаем") + "</h4>";

    if (kind === "included") {
      return "<h3>" + T("warranty.included_title", "🛡️ Гарантия 1 год — уже включена в цену") + "</h3>" +
        WARRANTY_INTRO_HTML() + how + "<ul>" +
        "<li>" + T("warranty.included_1",
          "Разбираемся сами, за свой счёт — везти никуда не нужно.") + "</li>" +
        "<li>" + T("warranty.included_2",
          "Срок — обычно <strong>1–2 недели</strong>, часто быстрее.") + "</li>" +
        "<li>" + T("warranty.included_3",
          "Если ремонт невозможен — вернём деньги в размере стоимости покупки " +
          "или заменим на аналогичное устройство.") + "</li>" +
        "</ul>" + WARRANTY_EXCLUSIONS_HTML();
    }

    if (kind === "extra") {
      const price = formatPrice(EXTRA_WARRANTY_PRICE);
      return "<h3>" + T("warranty.extra_title", "🛡 Дополнительная гарантия на 1 год") + "</h3>" +
        WARRANTY_INTRO_HTML() +
        "<p>" + T("warranty.extra_price",
          `Стоимость — <strong>${price}</strong> за устройство, оформляется в момент покупки.`,
          { price }) + "</p>" + how + "<ul>" +
        "<li>" + T("warranty.extra_1",
          "Устройство отправляется в авторизованный сервис Apple за границей — " +
          "решение по гарантийному случаю принимает <strong>Apple</strong>, не мы.") + "</li>" +
        "<li>" + T("warranty.extra_2",
          "Срок обслуживания — <strong>от 1 до 2 месяцев</strong>, включая дорогу.") + "</li>" +
        "<li>" + T("warranty.extra_3",
          "Все расходы по отправке и обслуживанию берём на себя.") + "</li>" +
        "</ul>" + WARRANTY_EXCLUSIONS_HTML() +
        "<h4>" + T("warranty.no_extra_title", "Без допгарантии") + "</h4>" +
        "<p>" + T("warranty.no_extra",
          "Действует только базовая — 7 дней с покупки либо до активации, " +
          "дальше обслуживание платное.") + "</p>";
    }

    return "<h3>" + T("warranty.basic_title", "🛡 Базовая гарантия") + "</h3>" +
      WARRANTY_INTRO_HTML() +
      "<p>" + T("warranty.basic_1",
        "На это устройство действует базовая гарантия: <strong>7 дней с момента " +
        "покупки</strong> либо <strong>до активации</strong> — зависит от позиции.") + "</p>" +
      "<p>" + T("warranty.basic_2",
        "Перед выдачей мы проверяем устройство при вас: внешний вид, комплект и работу.") + "</p>" +
      "<p>" + T("warranty.basic_3",
        "Точные условия по конкретной позиции лучше уточнить — ответим сразу.") + "</p>";
  }

  /**
   * Ссылка на переписку с нами с уже набранным вопросом про гарантию.
   * Товары берутся ИЗ КОРЗИНЫ: вопрос «а какая тут гарантия?» без названия
   * устройства бесполезен, оператор всё равно переспросит.
   * Пустая корзина — возвращаем null, вызывающий скажет об этом словами.
   */
  function warrantyAskUrl() {
    const names = cart.map((i) => i.name).filter(Boolean);
    if (!names.length) return null;
    const list = names.length === 1 ? names[0] : names.map((n) => `• ${n}`).join("\n");
    // Название уходит в чат ОРИГИНАЛЬНОЕ, не переведённое: читает его наш
    // оператор, и оно должно совпадать со строкой в прайсе.
    const text = `${T("warranty.ask_message", "Здравствуйте! Хочу уточнить гарантию по товару:")}\n${list}`;
    return `https://t.me/${WARRANTY_CONTACT_USERNAME}?text=${encodeURIComponent(text)}`;
  }

  /** Показывает условия гарантии для конкретного товара отдельным окном. */
  function showWarrantyInfo(id) {
    const product = allProducts.find((p) => idsLookEqual(p.id, id));
    if (!product) return;
    const askUrl = warrantyAskUrl();
    const footer = askUrl
      ? `<a class="warranty-modal__ask" href="${escapeHtml(askUrl)}" target="_blank" rel="noopener">${escapeHtml(T("warranty.ask", "✍️ Уточнить гарантию у IRON SERVICE"))}</a>`
      : `<p class="warranty-modal__hint">${escapeHtml(T("warranty.hint",
          "Чтобы уточнить условия по конкретному устройству, сначала добавьте его в " +
          "корзину — тогда вопрос уйдёт нам вместе с названием товара."))}</p>`;

    openWarrantyModal(warrantyInfoHtml(warrantyKindFor(product)) + footer);
  }

  /**
   * Простое модальное окно под условия гарантии. Своё, а не готовый компонент:
   * в магазине других модалок нет, тянуть ради одной библиотеку незачем.
   */
  function openWarrantyModal(innerHtml) {
    document.querySelector(".warranty-modal")?.remove();
    const el = document.createElement("div");
    el.className = "warranty-modal";
    el.innerHTML =
      '<div class="warranty-modal__backdrop" data-close="1"></div>' +
      `<div class="warranty-modal__box" role="dialog" aria-modal="true" aria-label="${escapeHtml(T("warranty.modal_aria", "Условия гарантии"))}">` +
      `<button type="button" class="warranty-modal__close" data-close="1" aria-label="${escapeHtml(T("warranty.close", "Закрыть"))}">×</button>` +
      `<div class="warranty-modal__body">${innerHtml}</div></div>`;
    el.addEventListener("click", (e) => {
      if (e.target.dataset.close) el.remove();
    });
    document.addEventListener("keydown", function onEsc(e) {
      if (e.key !== "Escape") return;
      el.remove();
      document.removeEventListener("keydown", onEsc);
    });
    document.body.appendChild(el);
  }
  const HYBRID_IPHONE_MANIFEST = "/hybrid-products/iphone-cards.json";
  const HYBRID_IPAD_MANIFEST = "/hybrid-products/ipad-cards.json";
  const HYBRID_MACBOOK_MANIFEST = "/hybrid-products/macbook-cards.json";
  const HYBRID_WATCH_MANIFEST = "/hybrid-products/watch-cards.json";
  const HYBRID_AIRPODS_MANIFEST = "/hybrid-products/airpods-cards.json";
  const HYBRID_SAMSUNG_MANIFEST = "/hybrid-products/samsung-cards.json";
  const HYBRID_ACCESSORIES_MANIFEST = "/hybrid-products/accessories-cards.json";
  const HYBRID_IPHONE_MANIFEST_VERSION = "2026-06-20-3";
  const HYBRID_IPAD_MANIFEST_VERSION = "2026-06-20-1";
  const HYBRID_MACBOOK_MANIFEST_VERSION = "2026-06-26-3";
  const HYBRID_WATCH_MANIFEST_VERSION = "2026-06-26-2";
  const HYBRID_AIRPODS_MANIFEST_VERSION = "2026-06-26-2";
  const HYBRID_SAMSUNG_MANIFEST_VERSION = "2026-06-27-3";
  const HYBRID_ACCESSORIES_MANIFEST_VERSION = "2026-09-28-1"; // PITAKA из ручного источника
  /**
   * Категории без собственных правил сопоставления (27.08.2026).
   *
   * У аудио, игровых приставок, Dyson, фото-гаджетов, Galaxy Watch и умных
   * очков hybrid-карточек не было вовсе: `HYBRID_CATEGORIES` в питоновском
   * конвейере их не знал, манифестов не существовало, и в магазине эти позиции
   * рисовались плиткой без фотографии — 112 карточек из 622 на 27.08.2026.
   * Отдельные правила им не нужны: имена в прайсе и в каталоге поставщика
   * совпадают почти дословно, поэтому обвязка общая — «id без цены», ключ
   * каталога и нормализованное название.
   */
  const HYBRID_PREVIEW_CATEGORIES = [
    "iphone",
    "ipad",
    "macbook",
    "watch",
    "airpods",
    "samsung",
    "accessories",
  ];
  const EXTRA_HYBRID_CATEGORIES = [
    "audio",
    "gaming",
    "dyson",
    "gadgets",
    "galaxy_watch",
    "meta",
    // xiaomi (28.09.2026): категорию магазин знал давно, а манифеста не было —
    // конвейер карточек Xiaomi не узнавал, и 80 телефонов S3 шли без фото.
    "xiaomi",
    // android, mac, laptops (23.10.2026, план 108): разделы предзаказа S4.
    "android",
    "mac",
    "laptops",
  ];
  // Поднимать при каждом изменении списка выше: иначе браузер отдаст манифесты
  // из кэша, и новая категория останется без фото до его истечения.
  const EXTRA_HYBRID_MANIFEST_VERSION = "2026-10-23-1";
  const TG_USER = cfg.telegramOrderUser || "ironsochi";
  const CART_KEY = "iron_cart";
  const CART_PRODUCT_ID_QUERY_PARAM = "pid";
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
    "россия"]);

  // Порядок и регулярки — ОДНИ И ТЕ ЖЕ с CATEGORY_RULES в
  // scripts/hybrid/price_parser.py (конвейер карточек). Карточка собирается в
  // папку категории, которую назначил конвейер, а магазин ищет её в манифесте
  // категории, которую назначил этот список: разойдутся — плитка без фото.
  // Меняешь здесь — меняй и там.
  const CATEGORY_RULES = [
    // Accessories must come before iPhone/Samsung so that items like
    // "Защитное стекло 3D Remax для iPhone 14 Pro Max" land here, not in iPhone.
    {
      id: "accessories",
      label: "Accessories",
      icon: "🔌",
      // Dyson — не аксессуар, даже «с кейсом» или «PencilVac» (28.09.2026).
      test: (t) =>
        /pencil|remax|pitaka|чехол|кейс|ремешк|wallet|сзу|charger|кабель|аксесс|accessories|magic mouse|magic keyboard|magic trackpad|smart keyboard|airtag|smarttag/i.test(t) &&
        !/dyson/i.test(t),
    },
    { id: "iphone", label: "iPhone", icon: "📱", test: (t) => /iphone/i.test(t) },
    { id: "ipad", label: "iPad", icon: "🔳", test: (t) => /ipad/i.test(t) },
    {
      id: "airpods",
      label: "AirPods",
      icon: "🎧",
      test: (t) => /airpods/i.test(t),
    },
    {
      id: "gaming",
      label: "Gaming · Console",
      icon: "🎮",
      // \bgaming\b — заголовок «🎮 Gaming» (28.09.2026): раньше не узнавался,
      // и раздел наследовал Dyson («Подставка Sony Vertical Stand» — в Dyson).
      // dualsense|meta quest — предзаказ S4 (23.10.2026): без них геймпады и шлемы уходили в Audio / Meta.
      test: (t) => /playstation|ps5|ps vr|vr2|gamepad|dualsense|meta\s+quest|pulse|xbox|nintendo|\bgaming\b/i.test(t),
    },
    {
      id: "audio",
      label: "Audio",
      icon: "🎵",
      // \baudio\b — заголовок «🎵 Audio»; Dyson — «… + Док станция» это
      // пылесос, а не «Станция» (оба 28.09.2026).
      test: (t) =>
        /galaxy\s*buds|jbl|marshall|акустик|колонк|станци|speaker|street|дуо max|midi|max zigbee|\baudio\b/i.test(
          t
        ) && !/dyson/i.test(t),
    },
    {
      id: "dyson",
      label: "Dyson",
      icon: "💨",
      test: (t) => /dyson|\bhs\d{2}\b|\bhd\d{2}\b|\bht\d{2}\b/i.test(t),
    },
    {
      id: "xiaomi",
      label: "Xiaomi / POCO / Redmi",
      icon: "🤖",
      // Только у склада «под заказ» (S3). Правило стоит до samsung: у Xiaomi и
      // Samsung пересечений в названиях нет, но раздел не должен утечь в
      // «Прочее», если поставщик напишет модель без бренда в строке.
      test: (t) => /xiaomi|\bpoco\b|\bredmi\b/i.test(t),
    },
    {
      id: "gadgets",
      label: "Gadgets",
      icon: "🖱",
      // magic mouse / airtag / smarttag moved to accessories
      // fitbit добавлен 27.08.2026: из-за эмодзи ⌚️ он попадал в apple watch
      // и искал карточку не в том манифесте (правило зеркалит price_parser.py).
      // «фототехник|фитнес» — заголовки «🎥 Фототехника», «🏃‍♂️ Фитнес-браслеты» (28.09.2026).
      test: (t) => /whoop|gopro|instax|fujifilm|canon|dji|osmo|apple tv|fitbit|фототехник|фитнес/i.test(t),
    },
    {
      id: "macbook",
      label: "MacBook",
      icon: "💻",
      test: (t) => /macbook/i.test(t),
    },
    // iMac / Mac mini / Mac Studio (12.10.2026) — пришли с предзаказом Double Apple
    // (склад S4, Prices-4). Правило ПОСЛЕ macbook: «MacBook Pro» должен уйти в MacBook,
    // а не сюда. Без правила эти позиции падали в «Прочее» или в соседний MacBook.
    // Зеркало — scripts/hybrid/price_parser.py.
    {
      id: "mac",
      label: "iMac / Mac mini / Studio",
      icon: "🖥",
      test: (t) => /\bimac\b|\bmac\s+(?:mini|studio|pro)\b/i.test(t),
    },
    // Бренды предзаказа Double Apple (S4, 23.10.2026): раньше их не было ни у одного склада.
    // Зеркало — scripts/hybrid/price_parser.py; ключи — как у бота заказов и канала.
    {
      id: "android",
      label: "Google Pixel / OnePlus / Honor",
      icon: "📲",
      test: (t) => /\bgoogle\s+pixel\b|\boneplus\b|\bhonor\b|📲/i.test(t),
    },
    {
      id: "laptops",
      label: "Ноутбуки HP / Lenovo",
      icon: "⌨️",
      test: (t) => /\bhp\s|\blenovo\b|omnibook|ideapad|thinkpad|ноутбук|⌨/i.test(t),
    },
    {
      id: "samsung",
      label: "Samsung",
      icon: "📱",
      test: (t) => /samsung/i.test(t) && !/galaxy\s*buds/i.test(t),
    },
    {
      id: "galaxy_watch",
      label: "Samsung Galaxy Watch",
      icon: "⌚",
      test: (t) => /galaxy watch|^watch\s*(8|ultra|classic)\b/i.test(t),
    },
    {
      id: "meta",
      label: "Meta",
      icon: "👓",
      // «умные очки» — заголовок «🕶️ Умные очки» (28.09.2026).
      test: (t) => /meta|oakley|wayfarer|skyler|умные\s*очки/i.test(t),
    },
    // Apple Watch only (Galaxy Watch handled by galaxy_watch rule above).
    {
      id: "watch",
      label: "Apple Watch",
      icon: "⌚",
      test: (t) =>
        /apple\s*watch|series\s*(?:se\s*\d*|\d+|ultra(?:\s*\d+)?)|^series\s+ultra|^\s*ultra\s*\d+\b|^\s*se\d+\s+\d{2}mm\b|^\s*s\d{1,2}\s+\d{2}mm\b|⌚/iu.test(
          t
        ) && !/galaxy\s*watch|samsung|whoop|fitbit/i.test(t),
    },
    { id: "other", label: "Прочее", icon: "◆", test: () => true }];

  const SEARCH_DICT = window.IRON_SEARCH_DICT || { translit: {}, translate: [] };
  // v6 (23.10.2026) — новые разделы android / laptops: старый кэш держал прежнюю раскладку.
  const PRICE_CACHE_KEY = `iron_prices_sheet_${SHEET_TABS.join("_")}_v6`;
  // v2 (16.08.2026): у товара появились поля preorder/eta. Без смены ключа
  // вкладка, открытая до деплоя, продолжила бы отдавать из sessionStorage
  // товары без признака «под заказ» — то есть без пометки в карточке.
  // v3 (15.09.2026): срок (eta) у товара стал построчным, из колонки «Срок».
  const CATALOG_CACHE_KEY = "iron_catalog_products_v3";
  const PRICE_CACHE_TTL_MS = 30 * 60 * 1000;
  // Функция, а не константа: словарь приезжает асинхронно, а константа
  // вычислилась бы до его загрузки и на /en/ осталась русской.
  const userLoadError = () => T("shop.load_error",
    "Не удалось загрузить товары. Идут технические работы. Скоро все починим");

  const els = {
    root: document.getElementById("shop-prices"),
    grid: document.getElementById("price-grid"),
    loading: document.getElementById("price-loading"),
    error: document.getElementById("price-error"),
    updated: document.getElementById("price-updated"),
    search: document.getElementById("price-search"),
    category: document.getElementById("price-category"),
    filtersRoot: document.getElementById("shop-filters"),
    cartList: document.getElementById("cart-list"),
    cartCount: document.getElementById("cart-count"),
    cartTotal: document.getElementById("cart-total"),
    cartPanel: document.getElementById("cart-panel"),
    cartToggle: document.getElementById("cart-toggle"),
    cartClose: document.getElementById("cart-close"),
    cartClear: document.getElementById("cart-clear"),
    cartTelegram: document.getElementById("cart-telegram"),
    cartMax: document.getElementById("cart-max"),
    cartPaySbp: document.getElementById("cart-pay-sbp"),
    cartPayCard: document.getElementById("cart-pay-card"),
    cartPayBreakdown: document.getElementById("cart-pay-breakdown"),
    cartMobileBar: document.querySelector(".cart-mobile-bar"),
    cartTotalMobile: document.getElementById("cart-total-mobile"),
  };

  if (!els.root) return;

  let allProducts = [];
  let usedProducts = [], conditionMode = "all", usedLoading = false, usedFailed=false, usedChecked=0;
  const inventory = () => conditionMode==="new" ? allProducts :
    conditionMode==="used" ? usedProducts : usedProducts.concat(allProducts);
  const productById = id => (String(id).startsWith("used-")?usedProducts:allProducts).find(p=>idsLookEqual(p.id,id));
  function paintCondition(){
    const host=document.getElementById("stock-condition");
    if(!host)return;
    for(const btn of host.querySelectorAll("button"))btn.setAttribute("aria-pressed",String(btn.dataset.kind===conditionMode));
    document.getElementById("used-count").textContent=usedFailed||!usedChecked?"":String(usedProducts.length);
    const status=document.getElementById("used-status");
    status.replaceChildren();
    status.hidden=true;
    if(conditionMode==="new")return;
    if(usedFailed){
      status.hidden=false;status.textContent="Не удалось обновить б/у товары. ";
      const btn=document.createElement("button");btn.type="button";btn.textContent="Повторить";btn.onclick=refreshUsed;status.append(btn);
    }else if(conditionMode==="used"&&usedLoading){
      status.hidden=false;status.textContent="Обновляем наличие…";
    }
  }
  async function refreshUsed(){
    if(!window.IronUsedModel||usedLoading)return;
    usedLoading=true;usedFailed=false;paintCondition();
    try{
      const data=await window.IronUsedModel.fetchRows();
      usedProducts=data.map(item=>{
        const category=item.category.startsWith("iphone")?"iphone":detectCategory(item.name)||item.category;
        const section="Б/у · "+categoryLabel(category);
        const info=item.specs.map(x=>x.key+" "+x.value).join(" ");
        return {...item,category,section,inStock:true,qty:"1 шт.",searchText:buildSearchText(item.name,"",section+" "+info,item.warranty)};
      });
      usedChecked=Date.now();
    }catch{usedFailed=true;usedProducts=[]}
    finally{usedLoading=false;paintCondition();renderGrid()}
  }
  function bindCondition(){
    const host=document.getElementById("stock-condition");
    if(!host||!window.IronUsedModel)return;
    const mode=new URLSearchParams(location.search).get("condition");
    if(mode==="new"||mode==="used")conditionMode=mode;
    host.onclick=e=>{
      const b=e.target.closest("button[data-kind]");if(!b)return;
      conditionMode=b.dataset.kind;
      if(conditionMode==="used")availMode="all";
      paintCondition();renderGrid();
      if(conditionMode!=="new"&&Date.now()-usedChecked>30000)refreshUsed();
    };
    const recheck=()=>{if(!document.hidden&&Date.now()-usedChecked>30000)refreshUsed()};
    window.addEventListener("pageshow",recheck);
    document.addEventListener("visibilitychange",recheck);
    refreshUsed();
  }
  let sortMode = "default";
  let iphoneHybridById = {};
  let iphoneHybridByIdNoPrice = new Map();
  let iphoneHybridByVariantKey = new Map();
  let iphoneHybridByModelKey = new Map();
  let ipadHybridById = {};
  let ipadHybridByIdNoPrice = new Map();
  let ipadHybridByVariantKey = new Map();
  let ipadHybridByModelKey = new Map();
  let macbookHybridById = {};
  let macbookHybridByIdNoPrice = new Map();
  let macbookHybridByVariantKey = new Map();
  let macbookHybridByCatalogKey = new Map();
  let macbookHybridByModelCodeKey = new Map();
  let watchHybridById = {};
  let watchHybridByIdNoPrice = new Map();
  let watchHybridByVariantKey = new Map();
  let watchHybridByCatalogKey = new Map();
  let airpodsHybridById = {};
  let airpodsHybridByIdNoPrice = new Map();
  let airpodsHybridByCatalogKey = new Map();
  let airpodsHybridByVariantKey = new Map();
  let samsungHybridById = {};
  let samsungHybridByIdNoPrice = new Map();
  let samsungHybridByCatalogKey = new Map();
  let samsungHybridByVariantKey = new Map();
  let samsungHybridByModelKey = new Map();
  let accessoriesHybridById = {};
  let accessoriesHybridByIdNoPrice = new Map();
  let accessoriesHybridByCatalogKey = new Map();
  let accessoriesHybridByVariantKey = new Map();
  let accessoriesHybridByModelKey = new Map();
  let iphoneHybridManifestLoaded = false;
  let ipadHybridManifestLoaded = false;
  let macbookHybridManifestLoaded = false;
  let watchHybridManifestLoaded = false;
  let airpodsHybridManifestLoaded = false;
  let samsungHybridManifestLoaded = false;
  let accessoriesHybridManifestLoaded = false;
  const extraHybridIndex = new Map();
  let cart = loadCart();
  let searchRenderTimer = null;
  let queryPlanCache = { raw: "", plan: null };
  let filtersLayoutMode = null;
  const categoryFilterState = {};
  /** idle | loading | partial | ready */
  let catalogLoadState = "loading";

  async function init() {
    // ССЫЛКА ИЗ РОЛИКА НА СЕРИЮ (28.09.2026): magazin.html?q=iPhone%2018%20Pro#tehnika — поиск заполнен сразу, и видна
    // вся серия (18 Pro и 18 Pro Max). Владелец: «QR и ссылки должны вести максимально на то, о чём ролик». До этого
    // магазин понимал только #tehnika / #zapchasti, и QR вёл на сайт вообще.
    try {
      const q = new URLSearchParams(location.search).get("q");
      if (q && els.search) els.search.value = q.slice(0, 60);
    } catch { /* старый браузер без URLSearchParams — просто без поиска */ }
    readUrlState();
    bindEvents();
    bindCondition();
    bindMobileCartCountSync();
    renderCart();
    openCartFromHash();

    if (!SHEET_ID) {
      catalogLoadState = "ready";
      showError(
        "Укажите ID публичной таблицы в js/config.js → googleSheetId (отдельный файл, только прайс для сайта)."
      );
      return;
    }

    const iphoneHybridPromise = loadIphoneHybridCards();
    const otherHybridPromise = Promise.all([
      loadIpadHybridCards(),
      loadMacbookHybridCards(),
      loadWatchHybridCards(),
      loadAirpodsHybridCards(),
      loadSamsungHybridCards(),
      loadAccessoriesHybridCards(),
      ...EXTRA_HYBRID_CATEGORIES.map(loadExtraHybridCards)]);

    const hadFreshCache = tryShowCachedProducts();
    if (hadFreshCache) {
      catalogLoadState = "ready";
      await Promise.all([iphoneHybridPromise, otherHybridPromise]);
      applyHybridData();
      renderGrid();
      refreshProductsInBackground(iphoneHybridPromise, otherHybridPromise);
      return;
    }

    catalogLoadState = "loading";
    renderGrid();

    try {
      await fetchProductsProgressive({
        async onPartial(result) {
          if (!result.products.length) return;
          catalogLoadState = "partial";
          applyProducts(result, { partial: true });
          await iphoneHybridPromise;
          applyHybridData();
          renderGrid();
        },
        async onComplete(result) {
          catalogLoadState = "ready";
          applyProducts(result, { partial: false });
          await otherHybridPromise;
          applyHybridData();
          renderGrid();
        },
      });
    } catch (e) {
      console.error(e);
      if (!allProducts.length && !tryShowCachedProducts(true)) {
        catalogLoadState = "ready";
        showError(userLoadError());
        renderGrid();
      }
    }
  }

  async function refreshProductsInBackground(iphoneHybridPromise, otherHybridPromise) {
    try {
      await fetchProductsProgressive({
        async onComplete(result) {
          applyProducts(result, { partial: false, silent: false });
          await otherHybridPromise;
          applyHybridData();
          renderGrid();
        },
      });
    } catch (e) {
      console.warn("Фоновое обновление прайса не удалось:", e);
    }
  }

  async function loadIphoneHybridCards() {
    try {
      const manifestUrl = `${HYBRID_IPHONE_MANIFEST}?v=${encodeURIComponent(
        HYBRID_IPHONE_MANIFEST_VERSION
      )}`;
      const res = await fetch(manifestUrl, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      iphoneHybridById = data && typeof data.byId === "object" ? data.byId : {};
      buildIphoneHybridIndex();
      iphoneHybridManifestLoaded = true;
    } catch (_) {
      iphoneHybridById = {};
      iphoneHybridByIdNoPrice = new Map();
      iphoneHybridManifestLoaded = false;
    }
  }

  async function loadMacbookHybridCards() {
    try {
      const manifestUrl = `${HYBRID_MACBOOK_MANIFEST}?v=${encodeURIComponent(
        HYBRID_MACBOOK_MANIFEST_VERSION
      )}`;
      const res = await fetch(manifestUrl, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      macbookHybridById = data && typeof data.byId === "object" ? data.byId : {};
      buildMacbookHybridIndex();
      macbookHybridManifestLoaded = true;
    } catch (_) {
      macbookHybridById = {};
      macbookHybridByIdNoPrice = new Map();
      macbookHybridByVariantKey = new Map();
      macbookHybridByCatalogKey = new Map();
      macbookHybridByModelCodeKey = new Map();
      macbookHybridManifestLoaded = false;
    }
  }

  async function loadIpadHybridCards() {
    try {
      const manifestUrl = `${HYBRID_IPAD_MANIFEST}?v=${encodeURIComponent(
        HYBRID_IPAD_MANIFEST_VERSION
      )}`;
      const res = await fetch(manifestUrl, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      ipadHybridById = data && typeof data.byId === "object" ? data.byId : {};
      buildIpadHybridIndex();
      ipadHybridManifestLoaded = true;
    } catch (_) {
      ipadHybridById = {};
      ipadHybridByIdNoPrice = new Map();
      ipadHybridByVariantKey = new Map();
      ipadHybridByModelKey = new Map();
      ipadHybridManifestLoaded = false;
    }
  }

  async function loadWatchHybridCards() {
    try {
      const manifestUrl = `${HYBRID_WATCH_MANIFEST}?v=${encodeURIComponent(
        HYBRID_WATCH_MANIFEST_VERSION
      )}`;
      const res = await fetch(manifestUrl, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      watchHybridById = data && typeof data.byId === "object" ? data.byId : {};
      buildWatchHybridIndex();
      watchHybridManifestLoaded = true;
    } catch (_) {
      watchHybridById = {};
      watchHybridByIdNoPrice = new Map();
      watchHybridByVariantKey = new Map();
      watchHybridByCatalogKey = new Map();
      watchHybridManifestLoaded = false;
    }
  }

  async function loadAirpodsHybridCards() {
    try {
      const manifestUrl = `${HYBRID_AIRPODS_MANIFEST}?v=${encodeURIComponent(
        HYBRID_AIRPODS_MANIFEST_VERSION
      )}`;
      const res = await fetch(manifestUrl, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      airpodsHybridById = data && typeof data.byId === "object" ? data.byId : {};
      buildAirpodsHybridIndex();
      airpodsHybridManifestLoaded = true;
    } catch (_) {
      airpodsHybridById = {};
      airpodsHybridByIdNoPrice = new Map();
      airpodsHybridByCatalogKey = new Map();
      airpodsHybridByVariantKey = new Map();
      airpodsHybridManifestLoaded = false;
    }
  }

  async function loadSamsungHybridCards() {
    try {
      const manifestUrl = `${HYBRID_SAMSUNG_MANIFEST}?v=${encodeURIComponent(
        HYBRID_SAMSUNG_MANIFEST_VERSION
      )}`;
      const res = await fetch(manifestUrl, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      samsungHybridById = data && typeof data.byId === "object" ? data.byId : {};
      buildSamsungHybridIndex();
      samsungHybridManifestLoaded = true;
    } catch (_) {
      samsungHybridById = {};
      samsungHybridByIdNoPrice = new Map();
      samsungHybridByCatalogKey = new Map();
      samsungHybridByVariantKey = new Map();
      samsungHybridByModelKey = new Map();
      samsungHybridManifestLoaded = false;
    }
  }

  async function loadAccessoriesHybridCards() {
    try {
      const manifestUrl = `${HYBRID_ACCESSORIES_MANIFEST}?v=${encodeURIComponent(
        HYBRID_ACCESSORIES_MANIFEST_VERSION
      )}`;
      const res = await fetch(manifestUrl, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      accessoriesHybridById = data && typeof data.byId === "object" ? data.byId : {};
      buildAccessoriesHybridIndex();
      accessoriesHybridManifestLoaded = true;
    } catch (_) {
      accessoriesHybridById = {};
      accessoriesHybridByIdNoPrice = new Map();
      accessoriesHybridByCatalogKey = new Map();
      accessoriesHybridByVariantKey = new Map();
      accessoriesHybridByModelKey = new Map();
      accessoriesHybridManifestLoaded = false;
    }
  }

  /**
   * Манифест для категории без собственных правил (см. EXTRA_HYBRID_CATEGORIES).
   * Индексы те же три, что у samsung/accessories, но без разбора модели и
   * цвета: у колонок, приставок и фенов нет общей схемы названия.
   */
  async function loadExtraHybridCards(category) {
    const state = {
      byId: {},
      byIdNoPrice: new Map(),
      byCatalogKey: new Map(),
      byNameKey: new Map(),
      loaded: false,
    };
    extraHybridIndex.set(category, state);
    try {
      const manifestUrl = `/hybrid-products/${category}-cards.json?v=${encodeURIComponent(
        EXTRA_HYBRID_MANIFEST_VERSION
      )}`;
      const res = await fetch(manifestUrl, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      state.byId = data && typeof data.byId === "object" ? data.byId : {};
      for (const [id, meta] of Object.entries(state.byId)) {
        const price = extractTrailingPrice(id) || parsePrice(meta?.price);
        const noPrice = stripTrailingPrice(id);
        if (noPrice) {
          if (!state.byIdNoPrice.has(noPrice)) state.byIdNoPrice.set(noPrice, []);
          state.byIdNoPrice.get(noPrice).push({ id, meta, price });
        }
        pushHybridCandidate(
          state.byCatalogKey,
          buildHybridCatalogKey(meta?.name || "", meta?.warehouse || "", price),
          id,
          meta,
          price
        );
        pushHybridCandidate(state.byNameKey, buildExtraHybridNameKey(meta?.name || ""), id, meta, price);
      }
      state.loaded = true;
    } catch (_) {
      state.byId = {};
      state.byIdNoPrice = new Map();
      state.byCatalogKey = new Map();
      state.byNameKey = new Map();
      state.loaded = false;
    }
  }

  /** Название без эмодзи и знаков: «🔈Яндекс Станция MAX Зеленый» → «яндекс станция max зеленый». */
  function buildExtraHybridNameKey(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^\wа-я0-9\s]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function resolveExtraHybridMeta(product) {
    const state = extraHybridIndex.get(product.category);
    if (!state) return null;

    const exact = state.byId[product.id];
    if (exact && exact.url) return exact;

    const targetPrice = parsePrice(product.price) || parsePrice(product.priceLabel);

    const catalogKey = buildHybridCatalogKey(product.name, product.warehouse, targetPrice);
    const catalogMatch = pickHybridMetaFromMap(state.byCatalogKey, catalogKey, targetPrice);
    if (catalogMatch) return catalogMatch;

    const nameMatch = pickHybridMetaFromMap(
      state.byNameKey,
      buildExtraHybridNameKey(product.name),
      targetPrice
    );
    if (nameMatch) return nameMatch;

    const noPrice = stripTrailingPrice(product.id);
    const candidates = noPrice ? state.byIdNoPrice.get(noPrice) : null;
    if (!candidates?.length) return null;

    return pickBestIphoneHybridCandidate(candidates, targetPrice);
  }

  function applyHybridData() {
    if (!allProducts.length) return;
    for (const product of allProducts) {
      if (isHybridIphoneCandidate(product)) {
        const allowHeuristicFallback = location.protocol === "file:" || !iphoneHybridManifestLoaded;
        const meta = resolveIphoneHybridMeta(product);
        if (meta && meta.url) {
          product.hybridDetailUrl = encodeURI(siteRootUrl(detailUrlFor(meta)));
          product.hybridCoverUrl = normalizeHybridCoverUrl(meta.cover);
          continue;
        }
        product.hybridDetailUrl = allowHeuristicFallback ? buildIphoneDetailFallbackUrl(product) : "";
        product.hybridCoverUrl = "";
        continue;
      }

      if (isHybridMacbookCandidate(product)) {
        const allowHeuristicFallback = location.protocol === "file:" || !macbookHybridManifestLoaded;
        const meta = resolveMacbookHybridMeta(product);
        if (meta && meta.url) {
          product.hybridDetailUrl = encodeURI(siteRootUrl(detailUrlFor(meta)));
          product.hybridCoverUrl = normalizeHybridCoverUrl(meta.cover);
          continue;
        }
        product.hybridDetailUrl = allowHeuristicFallback ? buildMacbookDetailFallbackUrl(product) : "";
        product.hybridCoverUrl = "";
        continue;
      }

      if (isHybridIpadCandidate(product)) {
        const allowHeuristicFallback = location.protocol === "file:" || !ipadHybridManifestLoaded;
        const meta = resolveIpadHybridMeta(product);
        if (meta && meta.url) {
          product.hybridDetailUrl = encodeURI(siteRootUrl(detailUrlFor(meta)));
          product.hybridCoverUrl = normalizeHybridCoverUrl(meta.cover);
          continue;
        }
        product.hybridDetailUrl = allowHeuristicFallback ? buildIpadDetailFallbackUrl(product) : "";
        product.hybridCoverUrl = "";
        continue;
      }

      if (isHybridWatchCandidate(product)) {
        const allowHeuristicFallback = location.protocol === "file:" || !watchHybridManifestLoaded;
        const meta = resolveWatchHybridMeta(product);
        if (meta && meta.url) {
          product.hybridDetailUrl = encodeURI(siteRootUrl(detailUrlFor(meta)));
          product.hybridCoverUrl = normalizeHybridCoverUrl(meta.cover);
          continue;
        }
        product.hybridDetailUrl = allowHeuristicFallback ? buildWatchDetailFallbackUrl(product) : "";
        product.hybridCoverUrl = "";
        continue;
      }

      if (isHybridAirpodsCandidate(product)) {
        const allowHeuristicFallback = location.protocol === "file:" || !airpodsHybridManifestLoaded;
        const meta = resolveAirpodsHybridMeta(product);
        if (meta && meta.url) {
          product.hybridDetailUrl = encodeURI(siteRootUrl(detailUrlFor(meta)));
          product.hybridCoverUrl = normalizeHybridCoverUrl(meta.cover);
          continue;
        }
        product.hybridDetailUrl = allowHeuristicFallback ? buildAirpodsDetailFallbackUrl(product) : "";
        product.hybridCoverUrl = "";
        continue;
      }

      if (isHybridSamsungCandidate(product)) {
        const meta = resolveSamsungHybridMeta(product);
        if (meta && meta.url) {
          product.hybridDetailUrl = encodeURI(siteRootUrl(detailUrlFor(meta)));
          product.hybridCoverUrl = normalizeHybridCoverUrl(meta.cover);
          continue;
        }
        product.hybridDetailUrl = "";
        product.hybridCoverUrl = "";
        continue;
      }

      if (isHybridAccessoriesCandidate(product)) {
        const meta = resolveAccessoriesHybridMeta(product);
        if (meta && meta.url) {
          product.hybridDetailUrl = encodeURI(siteRootUrl(detailUrlFor(meta)));
          product.hybridCoverUrl = normalizeHybridCoverUrl(meta.cover);
          continue;
        }
        product.hybridDetailUrl = "";
        product.hybridCoverUrl = "";
        continue;
      }

      if (EXTRA_HYBRID_CATEGORIES.includes(product.category)) {
        const meta = resolveExtraHybridMeta(product);
        if (meta && meta.url) {
          product.hybridDetailUrl = encodeURI(siteRootUrl(detailUrlFor(meta)));
          product.hybridCoverUrl = normalizeHybridCoverUrl(meta.cover);
          continue;
        }
        product.hybridDetailUrl = "";
        product.hybridCoverUrl = "";
        continue;
      }

      product.hybridDetailUrl = "";
      product.hybridCoverUrl = "";
    }
  }

  function buildIphoneHybridIndex() {
    iphoneHybridByIdNoPrice = new Map();
    iphoneHybridByVariantKey = new Map();
    iphoneHybridByModelKey = new Map();
    for (const [id, meta] of Object.entries(iphoneHybridById)) {
      const noPrice = stripTrailingPrice(id);
      if (!noPrice) continue;
      if (!iphoneHybridByIdNoPrice.has(noPrice)) iphoneHybridByIdNoPrice.set(noPrice, []);
      iphoneHybridByIdNoPrice.get(noPrice).push({ id, meta, price: extractTrailingPrice(id) });

      const variantKey = buildIphoneVariantKey(meta?.name || "");
      if (variantKey) {
        if (!iphoneHybridByVariantKey.has(variantKey)) iphoneHybridByVariantKey.set(variantKey, []);
        iphoneHybridByVariantKey.get(variantKey).push({ id, meta, price: extractTrailingPrice(id) });
      }

      const modelKey = buildIphoneModelKey(meta?.name || "");
      if (modelKey) {
        if (!iphoneHybridByModelKey.has(modelKey)) iphoneHybridByModelKey.set(modelKey, []);
        iphoneHybridByModelKey.get(modelKey).push({ id, meta, price: extractTrailingPrice(id) });
      }
    }
  }

  function buildMacbookHybridIndex() {
    macbookHybridByIdNoPrice = new Map();
    macbookHybridByVariantKey = new Map();
    macbookHybridByCatalogKey = new Map();
    macbookHybridByModelCodeKey = new Map();
    for (const [id, meta] of Object.entries(macbookHybridById)) {
      const price = extractTrailingPrice(id) || parsePrice(meta?.price);
      const noPrice = stripTrailingPrice(id);
      if (noPrice) {
        if (!macbookHybridByIdNoPrice.has(noPrice)) macbookHybridByIdNoPrice.set(noPrice, []);
        macbookHybridByIdNoPrice.get(noPrice).push({ id, meta, price });
      }

      pushHybridCandidate(macbookHybridByVariantKey, buildMacbookVariantKey(meta?.name || ""), id, meta, price);
      pushHybridCandidate(
        macbookHybridByCatalogKey,
        buildHybridCatalogKey(meta?.name || "", meta?.warehouse || "", price),
        id,
        meta,
        price
      );
      pushHybridCandidate(
        macbookHybridByModelCodeKey,
        buildMacbookModelCodeKey(meta?.name || "", meta?.warehouse || "", price),
        id,
        meta,
        price
      );
    }
  }

  function buildIpadHybridIndex() {
    ipadHybridByIdNoPrice = new Map();
    ipadHybridByVariantKey = new Map();
    ipadHybridByModelKey = new Map();
    for (const [id, meta] of Object.entries(ipadHybridById)) {
      const noPrice = stripTrailingPrice(id);
      if (!noPrice) continue;
      if (!ipadHybridByIdNoPrice.has(noPrice)) ipadHybridByIdNoPrice.set(noPrice, []);
      ipadHybridByIdNoPrice.get(noPrice).push({ id, meta, price: extractTrailingPrice(id) });

      const variantKey = buildIpadVariantKey(meta?.name || "");
      if (variantKey) {
        if (!ipadHybridByVariantKey.has(variantKey)) ipadHybridByVariantKey.set(variantKey, []);
        ipadHybridByVariantKey.get(variantKey).push({ id, meta, price: extractTrailingPrice(id) });
      }

      const modelKey = buildIpadModelKey(meta?.name || "");
      if (modelKey) {
        if (!ipadHybridByModelKey.has(modelKey)) ipadHybridByModelKey.set(modelKey, []);
        ipadHybridByModelKey.get(modelKey).push({ id, meta, price: extractTrailingPrice(id) });
      }
    }
  }

  function buildWatchHybridIndex() {
    watchHybridByIdNoPrice = new Map();
    watchHybridByVariantKey = new Map();
    watchHybridByCatalogKey = new Map();
    for (const [id, meta] of Object.entries(watchHybridById)) {
      const price = extractTrailingPrice(id) || parsePrice(meta?.price);
      const noPrice = stripTrailingPrice(id);
      if (noPrice) {
        if (!watchHybridByIdNoPrice.has(noPrice)) watchHybridByIdNoPrice.set(noPrice, []);
        watchHybridByIdNoPrice.get(noPrice).push({ id, meta, price });
      }

      pushHybridCandidate(watchHybridByVariantKey, buildWatchVariantKey(meta?.name || ""), id, meta, price);
      pushHybridCandidate(
        watchHybridByCatalogKey,
        buildHybridCatalogKey(meta?.name || "", meta?.warehouse || "", price),
        id,
        meta,
        price
      );
    }
  }

  function buildAirpodsHybridIndex() {
    airpodsHybridByIdNoPrice = new Map();
    airpodsHybridByCatalogKey = new Map();
    airpodsHybridByVariantKey = new Map();
    for (const [id, meta] of Object.entries(airpodsHybridById)) {
      const price = extractTrailingPrice(id) || parsePrice(meta?.price);
      const noPrice = stripTrailingPrice(id);
      if (noPrice) {
        if (!airpodsHybridByIdNoPrice.has(noPrice)) airpodsHybridByIdNoPrice.set(noPrice, []);
        airpodsHybridByIdNoPrice.get(noPrice).push({ id, meta, price });
      }

      pushHybridCandidate(airpodsHybridByVariantKey, buildAirpodsVariantKey(meta?.name || ""), id, meta, price);
      pushHybridCandidate(
        airpodsHybridByCatalogKey,
        buildHybridCatalogKey(meta?.name || "", meta?.warehouse || "", price),
        id,
        meta,
        price
      );
    }
  }

  function buildSamsungHybridIndex() {
    samsungHybridByIdNoPrice = new Map();
    samsungHybridByCatalogKey = new Map();
    samsungHybridByVariantKey = new Map();
    samsungHybridByModelKey = new Map();
    for (const [id, meta] of Object.entries(samsungHybridById)) {
      const price = extractTrailingPrice(id) || parsePrice(meta?.price);
      const noPrice = stripTrailingPrice(id);
      if (noPrice) {
        if (!samsungHybridByIdNoPrice.has(noPrice)) samsungHybridByIdNoPrice.set(noPrice, []);
        samsungHybridByIdNoPrice.get(noPrice).push({ id, meta, price });
      }

      pushHybridCandidate(samsungHybridByVariantKey, buildSamsungVariantKey(meta?.name || ""), id, meta, price);
      pushHybridCandidate(samsungHybridByModelKey, buildSamsungModelKey(meta?.name || ""), id, meta, price);
      pushHybridCandidate(
        samsungHybridByCatalogKey,
        buildHybridCatalogKey(meta?.name || "", meta?.warehouse || "", price),
        id,
        meta,
        price
      );
    }
  }

  function buildAccessoriesHybridIndex() {
    accessoriesHybridByIdNoPrice = new Map();
    accessoriesHybridByCatalogKey = new Map();
    accessoriesHybridByVariantKey = new Map();
    accessoriesHybridByModelKey = new Map();
    for (const [id, meta] of Object.entries(accessoriesHybridById)) {
      const price = extractTrailingPrice(id) || parsePrice(meta?.price);
      const noPrice = stripTrailingPrice(id);
      if (noPrice) {
        if (!accessoriesHybridByIdNoPrice.has(noPrice)) accessoriesHybridByIdNoPrice.set(noPrice, []);
        accessoriesHybridByIdNoPrice.get(noPrice).push({ id, meta, price });
      }

      pushHybridCandidate(
        accessoriesHybridByVariantKey,
        buildAccessoriesVariantKey(meta?.name || ""),
        id,
        meta,
        price
      );
      pushHybridCandidate(
        accessoriesHybridByModelKey,
        buildAccessoriesModelKey(meta?.name || ""),
        id,
        meta,
        price
      );
      pushHybridCandidate(
        accessoriesHybridByCatalogKey,
        buildHybridCatalogKey(meta?.name || "", meta?.warehouse || "", price),
        id,
        meta,
        price
      );
    }
  }

  function pushHybridCandidate(map, key, id, meta, price) {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({ id, meta, price });
  }

  function buildHybridCatalogKey(name, warehouse, price) {
    const priceInt = parsePrice(price);
    if (!priceInt) return "";
    return slugify(String(name || "") + String(warehouse || "") + priceInt);
  }

  function buildAirpodsVariantKey(name) {
    return normalizeAirpodsNameKey(name);
  }

  function buildSamsungVariantKey(name) {
    return normalizeSamsungNameKey(name);
  }

  function normalizeAirpodsNameKey(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/[^\wа-я\s]/gi, " ")
      .replace(/ё/g, "е")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeSamsungNameKey(name) {
    return normalizeSamsungHybridTraits(name).normalizedName;
  }

  const SAMSUNG_COLOR_ALIASES = {
    graygreen: "graygreen",
    lightgray: "lightgray",
    icyblue: "iceblue",
    iceblue: "iceblue",
    jetblack: "jetblack",
    silvershadow: "silvershadow",
    silverblue: "silverblue",
    pinkgold: "pinkgold",
    skyblue: "skyblue",
  };

  function normalizeSamsungColorToken(color) {
    const key = String(color || "")
      .toLowerCase()
      .replace(/\s+/g,"")
      .trim();
    if (!key) return "";
    return SAMSUNG_COLOR_ALIASES[key] || key;
  }

  function normalizeSamsungHybridTraits(name) {
    const productName = String(name || "").trim();
    let line = "";
    const samsungMatch = productName.match(/^Samsung\s+((?:A\d+|S\d+(?:\s+(?:Ultra|Plus|FE))?))\b/i);
    if (samsungMatch) line = samsungMatch[1].replace(/\s+/g, " ").trim().toLowerCase();
    const shortMatch = productName.match(/^S(\d+(?:\s+(?:Ultra|Plus|FE))?)\b/i);
    if (!line && shortMatch) line = `s${shortMatch[1]}`.replace(/\s+/g, " ").trim().toLowerCase();

    let storage = "";
    const slashMatch = productName.match(/\b\d+\/(\d+)\b/);
    if (slashMatch) storage = slashMatch[1];
    if (!storage) {
      const plusMatch = productName.match(/\b\d+\+\s*(\d+)\s*(?:Gb|GB|Tb|TB)?\b/i);
      if (plusMatch) storage = plusMatch[1];
    }
    if (!storage) {
      const capMatch = productName.match(/\b(\d+)\s*(?:Gb|GB|Tb|TB)\b/i);
      if (capMatch) storage = capMatch[1];
    }

    let color = "";
    if (line) {
      let tail = productName
        .replace(/^Samsung\s+/i,"")
        .replace(/^S\d+(?:\s+(?:Ultra|Plus|FE))?\s+/i,"")
        .replace(/^(?:A\d+|S\d+(?:\s+(?:Ultra|Plus|FE))?)\s+/i,"")
        .replace(/\bSM-[A-Z0-9]+\b/gi, " ")
        .replace(/\bB\/DS\b/gi, " ")
        .replace(/\b\d+\/\d+\b/g, " ")
        .replace(/\b\d+\+\s*\d+\s*(?:Gb|GB|Tb|TB)?\b/gi, " ")
        .replace(/\b\d+\s*(?:Gb|GB|Tb|TB)\b/gi, " ")
        .replace(/\b[A-Z]{2,4}\b(?=\s*$)/i, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
      color = normalizeSamsungColorToken(tail.replace(/\s+/g,""));
    }

    const normalizedName = String(name || "")
      .toLowerCase()
      .replace(/[^\wа-я\s]/gi, " ")
      .replace(/ё/g, "е")
      .replace(/\bicyblue\b/g, "iceblue")
      .replace(/\s+/g, " ")
      .trim();

    return { line, storage, color, normalizedName };
  }

  function buildSamsungModelKey(name) {
    const traits = normalizeSamsungHybridTraits(name);
    if (!traits.line) return "";
    return `${traits.line}|${traits.storage}|${traits.color}`;
  }

  function buildAccessoriesVariantKey(name) {
    return normalizeAccessoriesNameKey(name);
  }

  function normalizeAccessoriesNameKey(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/[^\wа-я\s]/gi, " ")
      .replace(/ё/g, "е")
      .replace(/\bmuwa3\b|\bmx2d3\b|\bmhje3\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildAccessoriesModelKey(name) {
    const n = normalizeAccessoriesNameKey(name);
    if (!n) return "";

    if (/pencil/.test(n)) {
      if (/pro/.test(n)) return "pencil|pro";
      if (/usb c|\b2\b/.test(n)) return "pencil|usb-c";
      return "pencil|standard";
    }
    if (/airtag/.test(n)) {
      const pack = n.match(/\b(\d+)\s*pack\b/);
      const gen = /2026/.test(n) ? "2026" : /\bairtag 2\b/.test(n) ? "v2" : "v1";
      return `airtag|${gen}|${pack ? pack[1] : "1"}`;
    }
    if (/smarttag/.test(n)) {
      const pack = n.match(/\b(\d+)\s*pack\b/);
      return `smarttag|${pack ? pack[1] : "1"}`;
    }
    if (/magic mouse/.test(n)) {
      const color = (n.match(/\b(black|white|silver)\b/) || [])[1] || "";
      const gen = (n.match(/\b(\d+)\b/) || [])[1] || "";
      return `magic-mouse|${gen}|${color}`;
    }
    if (/pitaka/.test(n)) {
      const tail = String(name || "").split(",").pop()?.trim().toLowerCase().replace(/\s+/g,"") || "";
      const iphone = n.match(/iphone\s*(\d+\s*pro(?:\s*max)?|\d+\s*plus|\d+)/);
      const watch = n.match(/galaxy watch\s*(\w+)/);
      const samsung = n.match(/samsung\s*(s\d+(?:\s*ultra)?)/);
      if (/wallet|бумажник/.test(n)) return `pitaka-wallet|${tail}`;
      if (watch) return `pitaka-watch|${watch[1]}|${tail}`;
      if (samsung) return `pitaka-case|${samsung[1].replace(/\s+/g,"")}|${tail}`;
      if (iphone) return `pitaka-case|${iphone[1].replace(/\s+/g,"")}|${tail}`;
      return `pitaka|${tail}`;
    }
    if (/remax|стекл/.test(n)) {
      const iphone = n.match(/iphone\s*(\d+\s*pro(?:\s*max)?|\d+\s*plus|\d+)/);
      const privacy = /антишпион/.test(n) ? "privacy" : "standard";
      return `remax|${privacy}|${iphone ? iphone[1].replace(/\s+/g,"") : "generic"}`;
    }
    if (/сзу|charger|заряд/.test(n)) {
      const watts = (n.match(/\b(20|35|67|140)\s*w\b/i) || [])[1] || "";
      return `charger|${watts || "generic"}`;
    }
    return n.slice(0, 80);
  }

  function extractAppleModelCode(name) {
    const matches = String(name || "").match(/\b[A-Z][A-Z0-9]{3,4}\b/g);
    return matches?.length ? matches[matches.length - 1].toLowerCase() : "";
  }

  function buildMacbookModelCodeKey(name, warehouse, price) {
    const code = extractAppleModelCode(name);
    const priceInt = parsePrice(price);
    if (!code || !priceInt) return "";
    return `${code}|${String(warehouse || "").toLowerCase()}|${priceInt}`;
  }

  function pickHybridMetaFromMap(map, key, targetPrice) {
    if (!key) return null;
    const candidates = map.get(key);
    if (!candidates?.length) return null;
    return pickBestIphoneHybridCandidate(candidates, targetPrice);
  }

  function resolveIphoneHybridMeta(product) {
    const exact = iphoneHybridById[product.id];
    if (exact && exact.url) return exact;

    const targetPrice = parsePrice(product.price) || parsePrice(product.priceLabel);

    const noPrice = stripTrailingPrice(product.id);
    const candidates = noPrice ? iphoneHybridByIdNoPrice.get(noPrice) : null;
    if (candidates?.length) return pickBestIphoneHybridCandidate(candidates, targetPrice);

    const variantKey = buildIphoneVariantKey(product.name, product.section);
    const variantCandidates = variantKey ? iphoneHybridByVariantKey.get(variantKey) : null;
    if (variantCandidates?.length) return pickBestIphoneHybridCandidate(variantCandidates, targetPrice);

    const modelKey = buildIphoneModelKey(product.name, product.section);
    const modelCandidates = modelKey ? iphoneHybridByModelKey.get(modelKey) : null;
    if (modelCandidates?.length) return pickBestIphoneHybridCandidate(modelCandidates, targetPrice);

    return null;
  }

  function resolveMacbookHybridMeta(product) {
    const exact = macbookHybridById[product.id];
    if (exact && exact.url) return exact;

    const targetPrice = parsePrice(product.price) || parsePrice(product.priceLabel);

    const catalogKey = buildHybridCatalogKey(product.name, product.warehouse, targetPrice);
    const catalogMatch = pickHybridMetaFromMap(macbookHybridByCatalogKey, catalogKey, targetPrice);
    if (catalogMatch) return catalogMatch;

    const modelCodeKey = buildMacbookModelCodeKey(product.name, product.warehouse, targetPrice);
    const modelCodeMatch = pickHybridMetaFromMap(macbookHybridByModelCodeKey, modelCodeKey, targetPrice);
    if (modelCodeMatch) return modelCodeMatch;

    const noPrice = stripTrailingPrice(product.id);
    const candidates = noPrice ? macbookHybridByIdNoPrice.get(noPrice) : null;
    if (candidates?.length) return pickBestIphoneHybridCandidate(candidates, targetPrice);

    const variantKey = buildMacbookVariantKey(product.name);
    const variantCandidates = variantKey ? macbookHybridByVariantKey.get(variantKey) : null;
    if (variantCandidates?.length) return pickBestIphoneHybridCandidate(variantCandidates, targetPrice);

    return null;
  }

  function resolveIpadHybridMeta(product) {
    const exact = ipadHybridById[product.id];
    if (exact && exact.url) return exact;

    const targetPrice = parsePrice(product.price) || parsePrice(product.priceLabel);

    const noPrice = stripTrailingPrice(product.id);
    const candidates = noPrice ? ipadHybridByIdNoPrice.get(noPrice) : null;
    if (candidates?.length) return pickBestIphoneHybridCandidate(candidates, targetPrice);

    const variantKey = buildIpadVariantKey(product.name, product.section);
    const variantCandidates = variantKey ? ipadHybridByVariantKey.get(variantKey) : null;
    if (variantCandidates?.length) return pickBestIphoneHybridCandidate(variantCandidates, targetPrice);

    const modelKey = buildIpadModelKey(product.name, product.section);
    const modelCandidates = modelKey ? ipadHybridByModelKey.get(modelKey) : null;
    if (modelCandidates?.length) return pickBestIphoneHybridCandidate(modelCandidates, targetPrice);

    return null;
  }

  function resolveWatchHybridMeta(product) {
    const exact = watchHybridById[product.id];
    if (exact && exact.url) return exact;

    const targetPrice = parsePrice(product.price) || parsePrice(product.priceLabel);

    const catalogKey = buildHybridCatalogKey(product.name, product.warehouse, targetPrice);
    const catalogMatch = pickHybridMetaFromMap(watchHybridByCatalogKey, catalogKey, targetPrice);
    if (catalogMatch) return catalogMatch;

    const noPrice = stripTrailingPrice(product.id);
    const candidates = noPrice ? watchHybridByIdNoPrice.get(noPrice) : null;
    if (candidates?.length) return pickBestIphoneHybridCandidate(candidates, targetPrice);

    const variantKey = buildWatchVariantKey(product.name, product.section);
    const variantCandidates = variantKey ? watchHybridByVariantKey.get(variantKey) : null;
    if (variantCandidates?.length) return pickBestIphoneHybridCandidate(variantCandidates, targetPrice);

    return null;
  }

  function resolveAirpodsHybridMeta(product) {
    const exact = airpodsHybridById[product.id];
    if (exact && exact.url) return exact;

    const targetPrice = parsePrice(product.price) || parsePrice(product.priceLabel);

    const catalogKey = buildHybridCatalogKey(product.name, product.warehouse, targetPrice);
    const catalogMatch = pickHybridMetaFromMap(airpodsHybridByCatalogKey, catalogKey, targetPrice);
    if (catalogMatch) return catalogMatch;

    const variantKey = buildAirpodsVariantKey(product.name);
    const variantMatch = pickHybridMetaFromMap(airpodsHybridByVariantKey, variantKey, targetPrice);
    if (variantMatch) return variantMatch;

    const noPrice = stripTrailingPrice(product.id);
    const candidates = noPrice ? airpodsHybridByIdNoPrice.get(noPrice) : null;
    if (!candidates?.length) return null;

    if (!targetPrice) return candidates[0].meta;
    return pickBestIphoneHybridCandidate(candidates, targetPrice);
  }

  function resolveSamsungHybridMeta(product) {
    const exact = samsungHybridById[product.id];
    if (exact && exact.url) return exact;

    const targetPrice = parsePrice(product.price) || parsePrice(product.priceLabel);

    const catalogKey = buildHybridCatalogKey(product.name, product.warehouse, targetPrice);
    const catalogMatch = pickHybridMetaFromMap(samsungHybridByCatalogKey, catalogKey, targetPrice);
    if (catalogMatch) return catalogMatch;

    const variantKey = buildSamsungVariantKey(product.name);
    const variantMatch = pickHybridMetaFromMap(samsungHybridByVariantKey, variantKey, targetPrice);
    if (variantMatch) return variantMatch;

    const modelKey = buildSamsungModelKey(product.name);
    const modelMatch = pickHybridMetaFromMap(samsungHybridByModelKey, modelKey, targetPrice);
    if (modelMatch) return modelMatch;

    const noPrice = stripTrailingPrice(product.id);
    const candidates = noPrice ? samsungHybridByIdNoPrice.get(noPrice) : null;
    if (!candidates?.length) return null;

    if (!targetPrice) return candidates[0].meta;
    return pickBestIphoneHybridCandidate(candidates, targetPrice);
  }

  function resolveAccessoriesHybridMeta(product) {
    const exact = accessoriesHybridById[product.id];
    if (exact && exact.url) return exact;

    const targetPrice = parsePrice(product.price) || parsePrice(product.priceLabel);

    const catalogKey = buildHybridCatalogKey(product.name, product.warehouse, targetPrice);
    const catalogMatch = pickHybridMetaFromMap(accessoriesHybridByCatalogKey, catalogKey, targetPrice);
    if (catalogMatch) return catalogMatch;

    const variantKey = buildAccessoriesVariantKey(product.name);
    const variantMatch = pickHybridMetaFromMap(accessoriesHybridByVariantKey, variantKey, targetPrice);
    if (variantMatch) return variantMatch;

    const modelKey = buildAccessoriesModelKey(product.name);
    const modelMatch = pickHybridMetaFromMap(accessoriesHybridByModelKey, modelKey, targetPrice);
    if (modelMatch) return modelMatch;

    const noPrice = stripTrailingPrice(product.id);
    const candidates = noPrice ? accessoriesHybridByIdNoPrice.get(noPrice) : null;
    if (!candidates?.length) return null;

    if (!targetPrice) return candidates[0].meta;
    return pickBestIphoneHybridCandidate(candidates, targetPrice);
  }

  function pickBestIphoneHybridCandidate(candidates, targetPrice) {
    if (!candidates?.length) return null;
    if (!targetPrice) return candidates[0].meta;
    let best = candidates[0];
    let bestDelta = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      const candidatePrice = candidate.price || 0;
      const delta = Math.abs(candidatePrice - targetPrice);
      if (delta < bestDelta) {
        bestDelta = delta;
        best = candidate;
      }
    }
    return best.meta;
  }

  function normalizeIphoneNameKey(name, section) {
    let source = String(name || "");
    const sectionText = String(section || "");
    if (!/\biphone\b/i.test(source) && /\biphone\b/i.test(sectionText)) {
      source = `iPhone ${source}`;
    }

    return source
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\b(sim\s*\+\s*esim|esim|sim)\b/gi, " ")
      .replace(/\b(j\/a|hn\/a|za\/a|kh\/a|af\/a|be\/a|zd\/a|qn\/a|ll\/a|x\/a|ah\/a)\b/gi, " ")
      .replace(/[^\wа-я\s]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildIphoneVariantKey(name, section) {
    const normalized = normalizeIphoneNameKey(name, section);
    if (!normalized) return "";
    return normalized
      .replace(/\b(128|256|512|1024)\s*(gb|tb)\b/gi, "$1$2")
      .replace(/\bgb\b/gi,"")
      .replace(/\btb\b/gi,"")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildIphoneModelKey(name, section) {
    const normalized = normalizeIphoneNameKey(name, section);
    if (!normalized) return "";
    const modelMatch = normalized.match(/\biphone\s+(air|1[4-9](?:\s+pro(?:\s+max)?|\s+plus|e)?)/i);
    if (!modelMatch) return "";
    return `iphone ${String(modelMatch[1] || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim()}`;
  }

  function normalizeIpadNameKey(name, section) {
    let source = String(name || "");
    const sectionText = String(section || "");
    if (!/\bipad\b/i.test(source) && /\bipad\b/i.test(sectionText)) {
      source = `iPad ${source}`;
    }

    return source
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\b(wi[\s-]*fi|wifi|cellular|sim\s*\+\s*esim|esim|sim|lte)\b/gi, " ")
      .replace(/\b(j\/a|hn\/a|za\/a|kh\/a|af\/a|be\/a|zd\/a|qn\/a|ll\/a|x\/a|ah\/a)\b/gi, " ")
      .replace(/[^\wа-я.\s]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildIpadVariantKey(name, section) {
    const normalized = normalizeIpadNameKey(name, section);
    if (!normalized) return "";
    return normalized
      .replace(/\b(64|128|256|512|1024|2048)\s*(gb|tb)\b/gi, "$1$2")
      .replace(/\bgb\b/gi,"")
      .replace(/\btb\b/gi,"")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildIpadModelKey(name, section) {
    const normalized = normalizeIpadNameKey(name, section);
    if (!normalized) return "";
    const modelMatch = normalized.match(/\bipad\s+(air|pro|mini)\b/i) || normalized.match(/\bipad\b/i);
    if (!modelMatch) return "";
    const model = modelMatch[1] ? String(modelMatch[1]).toLowerCase() : "";
    return model ? `ipad ${model}` : "ipad";
  }

  function normalizeWatchNameKey(name, section) {
    let source = String(name || "");
    const sectionText = String(section || "");
    const watchHint =
      /apple\s*watch|series\s*(?:se\s*\d*|\d+|ultra(?:\s*\d+)?)|^series\s+ultra|^\s*ultra\s*\d+\b|^\s*se\d+\s+\d{2}mm\b|^\s*s\d{1,2}\s+\d{2}mm\b/i;
    if (!watchHint.test(source) && watchHint.test(sectionText)) {
      source = `Apple Watch ${source}`;
    }

    return source
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\b(gps\s*\+\s*cellular|gps|cellular|lte)\b/gi, " ")
      .replace(/[^\wа-я\s]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildWatchVariantKey(name, section) {
    const normalized = normalizeWatchNameKey(name, section);
    if (!normalized) return "";
    return normalized
      .replace(/\b(\d{2})\s*mm\b/gi, "$1mm")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeMacbookNameKey(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\b(j\/a|hn\/a|za\/a|kh\/a|af\/a|be\/a|zd\/a|qn\/a|ll\/a|x\/a|ah\/a)\b/gi, " ")
      .replace(/[^\wа-я\s]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildMacbookVariantKey(name) {
    let normalized = normalizeMacbookNameKey(name);
    if (!normalized) return "";
    if (/\bmdhh4\b/.test(normalized) && /\b512\b/.test(normalized) && /\bblue\b/.test(normalized)) {
      normalized = normalized.replace(/\bblue\b/, "sky blue");
    }
    return normalized
      .replace(/\b(\d+)\s*\+\s*(\d+)\b/g, "$1plus$2")
      .replace(/\b(\d+)\s*(gb|tb)\b/gi, "$1$2")
      .replace(/\bgb\b/gi,"")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isWatchLikeName(text) {
    const t = String(text || "").trim();
    if (/galaxy\s*watch|samsung|whoop|fitbit/i.test(t)) return false;
    return /apple\s*watch|series\s*(?:se\s*\d*|\d+|ultra(?:\s*\d+)?)|^series\s+ultra|^\s*ultra\s*\d+\b|⌚|^\s*se\d+\s+\d{2}mm\b|^\s*s\d{1,2}\s+\d{2}mm\b|^\s*ultra\s+\d+\b/iu.test(
      t
    );
  }

  function isIphoneSectionLabel(section) {
    return /^📱\s*iPhone\b/i.test(String(section || "").trim());
  }

  function isWatchSectionLabel(section) {
    const s = String(section || "").trim();
    if (/galaxy\s*watch|samsung|whoop|fitbit/i.test(s)) return false;
    return /⌚|apple\s*watch|series\s*(?:se\s*\d*|\d+|ultra(?:\s*\d+)?)|\bultra\s*\d+|^\s*🔘\s*(?:se\d+|s\d{1,2}|ultra)/iu.test(
      s
    );
  }

  function isMacbookSectionLabel(section) {
    return /^💻\s*macbook/i.test(String(section || "").trim());
  }

  function resolveWatchSection(name, currentSection) {
    const n = String(name || "").trim();
    const s = String(currentSection || "").trim();

    if (isWatchSectionLabel(s) && !isIphoneSectionLabel(s)) {
      return normalizeSectionLabel(s);
    }

    const seriesUltra = n.match(/^Series\s+Ultra\s+(\d+)\s+(\d{2})mm/i);
    if (seriesUltra) return `⌚ Ultra ${seriesUltra[1]} ${seriesUltra[2]}mm`;

    const seriesSe = n.match(/^Series\s+SE\s+(\d+)\s+(\d{2})mm/i);
    if (seriesSe) return `⌚ Series SE ${seriesSe[1]} ${seriesSe[2]}mm`;

    const seriesNum = n.match(/^Series\s+(\d+)\s+(\d{2})mm/i);
    if (seriesNum) return `⌚ Series ${seriesNum[1]} ${seriesNum[2]}mm`;

    const seShort = n.match(/^SE(\d+)\s+(\d{2})mm/i);
    if (seShort) return `⌚ SE ${seShort[1]} ${seShort[2]}mm`;

    const sShort = n.match(/^S(\d{1,2})\s+(\d{2})mm/i);
    if (sShort) return `⌚ Series ${sShort[1]} ${sShort[2]}mm`;

    const ultraShort = n.match(/^Ultra\s+(\d+)\b/i);
    if (ultraShort) return `⌚ Ultra ${ultraShort[1]}`;

    return "⌚ Apple Watch";
  }

  function resolveMacbookSection(name, currentSection) {
    const s = String(currentSection || "").trim();
    if (isMacbookSectionLabel(s)) return normalizeSectionLabel(s);

    const n = String(name || "").trim();
    if (/^MacBook\s+Neo/i.test(n)) return "💻 MacBook Neo";
    if (/^MacBook\s+Air\s+15/i.test(n)) return "💻 MacBook Air 15";
    if (/^MacBook\s+Air\s+13/i.test(n)) return "💻 MacBook Air 13";
    if (/^MacBook\s+Pro/i.test(n)) return "💻 MacBook Pro";
    if (/^MacBook\s+Air/i.test(n)) return "💻 MacBook Air";
    return "💻 MacBook";
  }

  function isHybridIphoneCandidate(product) {
    if (!product || product.category !== "iphone") return false;
    if (isWatchLikeName(product.name) || isWatchLikeName(product.section)) return false;

    const hasIphoneInName = /\biphone\b/i.test(String(product.name || ""));
    const hasIphoneInSection = /\biphone\b/i.test(String(product.section || ""));
    const shorthandIphoneName = /^\s*(1[4-9](?:\s+pro(?:\s+max)?|\s+plus|e)?|air)\b/i.test(
      String(product.name || "")
    );
    return hasIphoneInName || hasIphoneInSection || shorthandIphoneName;
  }

  function isHybridMacbookCandidate(product) {
    if (!product || product.category !== "macbook") return false;
    const name = String(product.name || "");
    const section = String(product.section || "");
    return /\bmacbook\b/i.test(name) || /\bmacbook\b/i.test(section);
  }

  function isHybridIpadCandidate(product) {
    if (!product || product.category !== "ipad") return false;
    const name = String(product.name || "");
    const section = String(product.section || "");
    return /\bipad\b/i.test(name) || /\bipad\b/i.test(section);
  }

  function isHybridWatchCandidate(product) {
    if (!product || product.category !== "watch") return false;
    const name = String(product.name || "");
    const section = String(product.section || "");
    if (/galaxy\s*watch|samsung/i.test(name) || /galaxy\s*watch|samsung/i.test(section)) return false;
    return isWatchLikeName(name) || isWatchLikeName(section);
  }

  function isHybridAirpodsCandidate(product) {
    if (!product || product.category !== "airpods") return false;
    const name = String(product.name || "");
    const section = String(product.section || "");
    if (/galaxy\s*buds|samsung/i.test(name) || /galaxy\s*buds|samsung/i.test(section)) return false;
    return /\bairpods\b/i.test(name) || /\bairpods\b/i.test(section);
  }

  function isHybridSamsungCandidate(product) {
    if (!product || product.category !== "samsung") return false;
    const name = String(product.name || "");
    const section = String(product.section || "");
    if (/galaxy\s*buds|galaxy\s*watch/i.test(name) || /galaxy\s*buds|galaxy\s*watch/i.test(section)) {
      return false;
    }
    // «A37 8/128 GrayGreen» — так склад S2 пишет серию A, без слова Samsung и
    // в разделе «🔘 Series A». Без /^a\d/ такие позиции не считались Samsung:
    // карточка у них есть, а плитка в режиме «Все категории» шла без фото
    // (12 плиток A37/A57, найдено 28.09.2026). Z Flip/Fold — на тот же случай.
    return /\bsamsung\b/i.test(name) || /^[sa]\d/i.test(name) || /^z\s*(?:flip|fold)/i.test(name) ||
      /\bsamsung\b/i.test(section);
  }

  function isHybridAccessoriesCandidate(product) {
    return Boolean(product && product.category === "accessories");
  }

  /**
   * Путь из манифеста — от корня сайта, а не от текущей папки.
   *
   * Манифесты hybrid-products пишут пути относительными («assets/product-images/
   * x.jpg», «hybrid-products/iphone/y.html»), и на русских страницах в корне это
   * работало. На /en/shop.html тот же путь превращался в /en/assets/… — фотографии
   * товаров не грузились вовсе, а ссылки на подробные страницы вели в 404.
   * Найдено 18.08.2026 по логам сервера; глазами не видно — карточка просто
   * остаётся без картинки.
   */
  /**
   * Ссылка на подробную страницу товара с учётом языка (18.08.2026).
   *
   * Английские карточки генерируются рядом с русскими и лежат в
   * /en/hybrid-products/. Манифест хранит оба пути; старые записи без url_en
   * ведут на русскую страницу — это лучше, чем 404.
   */
  /**
   * Подпись цены строится в момент показа, а не берётся из товара: кэш каталога
   * в sessionStorage общий для русской и английской версий, и подпись,
   * сохранённая на одной, всплывала на другой — «58,600 ₽» вместо «58 600 ₽»
   * (найдено 18.08.2026 при проверке детальных карточек).
   */
  function priceLabelOf(product) {
    const value = parsePrice(product.price) || parsePrice(product.priceLabel);
    return value ? formatPrice(value) : product.priceLabel || "";
  }

  function detailUrlFor(meta) {
    if (!meta) return "";
    if (I18N.isEn && meta.url_en) return meta.url_en;
    return meta.url || "";
  }

  function siteRootUrl(path) {
    const raw = String(path || "").trim();
    if (!raw) return "";
    if (/^[a-z]+:/i.test(raw) || raw.startsWith("/") || raw.startsWith("#")) return raw;
    return "/" + raw.replace(/^\.\//, "");
  }

  function normalizeHybridCoverUrl(cover) {
    const raw = siteRootUrl(cover);
    if (!raw) return "";
    try {
      const parsed = new URL(raw);
      parsed.pathname = parsed.pathname.replace(/ /g, "%20");
      return parsed.toString();
    } catch {
      return raw.replace(/ /g, "%20");
    }
  }

  function stripTrailingPrice(id) {
    return String(id || "").replace(/-\d{3,}$/u,"");
  }

  function extractTrailingPrice(id) {
    const match = String(id || "").match(/-(\d{3,})$/u);
    return match ? parseInt(match[1], 10) : 0;
  }

  function tryShowCachedProducts(allowExpired) {
    try {
      const catalogRaw = sessionStorage.getItem(CATALOG_CACHE_KEY);
      if (catalogRaw) {
        const products = JSON.parse(catalogRaw);
        if (Array.isArray(products) && products.length) {
          catalogLoadState = "ready";
          return applyProducts(
            { products, updatedAt: formatNow() },
            { partial: false, fromCache: true }
          );
        }
      }
    } catch (e) {
      console.warn("Кэш каталога повреждён:", e);
    }

    const cached = readPriceCache(allowExpired);
    if (!cached) return false;
    try {
      catalogLoadState = "ready";
      return applyProducts(parseSheetJson(cached.json), { partial: false, fromCache: true });
    } catch (e) {
      console.warn("Кэш прайса повреждён, очищаем:", e);
      clearPriceCache();
      return false;
    }
  }

  function applyProducts(result, options) {
    const opts = options || {};
    const partial = Boolean(opts.partial);
    const fromCache = Boolean(opts.fromCache);
    const silent = Boolean(opts.silent);

    allProducts = result.products || [];
    if (!allProducts.length) {
      if (!partial) showError(userLoadError());
      return false;
    }

    if (!partial) {
      try {
        sessionStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(allProducts));
      } catch {
        /* sessionStorage может быть недоступен */
      }
    }

    if (els.loading) {
      if (partial) {
        els.loading.hidden = false;
        els.loading.textContent = T("shop.loading_more", "Загружаем остальные позиции…");
      } else {
        els.loading.hidden = true;
        els.loading.textContent = T("shop.loading", "Загрузка прайса…");
      }
    }
    if (els.error) els.error.hidden = true;
    if (els.updated && !silent) {
      const when = result.updatedAt || formatNow();
      const suffix = partial ? T("shop.still_loading", " · загрузка продолжается")
        : fromCache ? T("shop.from_cache", " · из кэша") : "";
      els.updated.textContent = I18N.isEn
        ? T("shop.updated", "", { when: when, count: allProducts.length, suffix: suffix })
        : `Обновлено: ${when} · ${allProducts.length} позиций${suffix}`;
      // Те же цифры на табло над шапкой магазина (редизайн 03.09.2026).
      // Отдельных данных не заводим — берём ровно то, что уже посчитано.
      const boardUpdated = document.getElementById("board-updated");
      if (boardUpdated) {
        // «Обновлён», а не «Прайс обновлён»: слово «Прайс» стоит 58 пикселей,
        // а табло при 1200 ширины впритык (замер 11.09.2026). Что обновлено,
        // понятно из соседнего счётчика позиций.
        boardUpdated.textContent = I18N.isEn
          ? `Updated ${when}`
          : `Обновлён ${when}`;
      }
      const boardCount = document.getElementById("board-count");
      if (boardCount) {
        boardCount.textContent = I18N.isEn
          ? `${allProducts.length} items`
          : `${allProducts.length} позиций`;
        boardCount.hidden = false;
      }
    }
    renderGrid();
    return true;
  }

  function bindMobileCartCountSync() {
    const cartCount = els.cartCount;
    const cartCountMobile = document.getElementById("cart-count-mobile");
    if (!cartCount || !cartCountMobile) return;

    new MutationObserver(() => {
      cartCountMobile.textContent = cartCount.textContent || "0";
    }).observe(cartCount, { childList: true, characterData: true, subtree: true });
  }

  function syncCartFromStorage() {
    cart = loadCart();
    renderCart();
    renderGrid();
  }

  function bindEvents() {
    initCategoryPicker();
    buildShopControls();
    els.search?.addEventListener("input", scheduleRenderGrid);
    els.category?.addEventListener("change", () => {
      if (els.category.value !== "all") activeGroup = groupOfCategory(els.category.value);
      // Раньше смена категории уносила страницу на самый верх, к шапке с
      // фотографией, — товары приходилось листать заново. Теперь прокручиваем
      // только если начало списка уже ушло выше экрана, и ровно к поиску.
      const anchor = document.querySelector("#shop-prices .shop-toolbar");
      if (anchor && anchor.getBoundingClientRect().top < 0) {
        const headerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 0;
        window.scrollTo({ top: window.scrollY + anchor.getBoundingClientRect().top - headerH - 8, behavior: "smooth" });
      }
      renderGrid();
    });
    els.cartClear?.addEventListener("click", () => {
      cart = [];
      saveCart();
      renderCart();
      renderGrid();
    });
    els.cartTelegram?.addEventListener("click", openTelegramOrder);
    els.cartMax?.addEventListener("click", openMaxOrder);
    els.cartPaySbp?.addEventListener("click", () => openPayment("sbp"));
    els.cartPayCard?.addEventListener("click", () => openPayment("card"));
    revealPayButton();
    els.cartToggle?.addEventListener("click", () => {
      els.cartPanel?.classList.toggle("is-open");
    });
    els.cartClose?.addEventListener("click", () => {
      els.cartPanel?.classList.remove("is-open");
    });
    window.addEventListener("pageshow", syncCartFromStorage);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") syncCartFromStorage();
    });
    window.addEventListener("resize", () => {
      const nextMode = isMobileFiltersView() ? "mobile" : "desktop";
      if (filtersLayoutMode && filtersLayoutMode !== nextMode) renderGrid();
      filtersLayoutMode = nextMode;
    });
    filtersLayoutMode = isMobileFiltersView() ? "mobile" : "desktop";
  }

  function initCategoryPicker() {
    const select = els.category;
    const picker = document.getElementById("price-category-picker");
    const trigger = document.getElementById("price-category-trigger");
    const menu = document.getElementById("price-category-menu");
    const label = trigger?.querySelector(".shop-category-picker__label");
    if (!select || !picker || !trigger || !menu || !label || picker.dataset.ready === "1") return;

    menu.innerHTML = "";
    for (const option of select.options) {
      const item = document.createElement("li");
      item.className = "shop-category-picker__option";
      item.setAttribute("role", "option");
      item.dataset.value = option.value;
      item.textContent = option.textContent;
      item.setAttribute("aria-selected", option.selected ? "true" : "false");
      if (option.selected) {
        item.classList.add("is-active");
        label.textContent = option.textContent;
      }
      item.addEventListener("click", () => setCategoryValue(option.value));
      menu.appendChild(item);
    }

    function setCategoryValue(value) {
      const changed = select.value !== value;
      if (changed) select.value = value;
      label.textContent =
        select.options[select.selectedIndex]?.textContent || select.options[0]?.textContent ||
        T("page.all_categories", "Все категории");
      menu.querySelectorAll(".shop-category-picker__option").forEach((node) => {
        const active = node.dataset.value === value;
        node.classList.toggle("is-active", active);
        node.setAttribute("aria-selected", active ? "true" : "false");
      });
      closeCategoryMenu();
      if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function openCategoryMenu() {
      menu.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      picker.classList.add("is-open");
    }

    function closeCategoryMenu() {
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      picker.classList.remove("is-open");
    }

    trigger.addEventListener("click", () => {
      if (picker.classList.contains("is-open")) closeCategoryMenu();
      else openCategoryMenu();
    });

    document.addEventListener("click", (event) => {
      if (!picker.contains(event.target)) closeCategoryMenu();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeCategoryMenu();
    });

    picker.dataset.ready = "1";
  }

  /**
   * magazin.html#cart — сюда ведёт «Корзина →» с детальной карточки товара
   * (24.10.2026). На телефоне раскрываем корзину поверх прайса, на компьютере
   * она и так стоит справа — прокручиваем к ней. Хэш убираем, чтобы при
   * обновлении страницы корзина не выскакивала снова.
   */
  function openCartFromHash() {
    if (location.hash !== "#cart") return;
    try { history.replaceState(null, "", location.pathname + location.search); } catch { /* без истории — не страшно */ }
    if (isMobileShop()) els.cartPanel?.classList.add("is-open");
    else els.cartPanel?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function isMobileShop() {
    return window.matchMedia("(max-width: 900px)").matches;
  }

  function pulseMobileCartBar() {
    if (!els.cartMobileBar) return;
    els.cartMobileBar.classList.add("is-highlight");
    window.setTimeout(() => els.cartMobileBar.classList.remove("is-highlight"), 700);
  }

  function getSheetUrl() {
    // 3000, а не 1200 (23.10.2026): предзаказ S4 со всеми группами — ~1270 строк в Prices-4.
    const range = "A1:G3000";
    return (
      `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq`
    );
  }

  async function fetchProducts() {
    let result = { products: [], updatedAt: "" };
    await fetchProductsProgressive({
      onPartial(parsed) {
        result = parsed;
      },
      onComplete(parsed) {
        result = parsed;
      },
    });
    return result;
  }

  function mergeSheetResults(tabResults) {
    const merged = { products: [], updatedAt: "" };
    const seenIds = new Set();

    for (const tab of SHEET_TABS) {
      const parsed = tabResults.get(tab);
      if (!parsed) continue;
      if (!merged.updatedAt && parsed.updatedAt) merged.updatedAt = parsed.updatedAt;
      for (const product of parsed.products || []) {
        if (seenIds.has(product.id)) continue;
        seenIds.add(product.id);
        merged.products.push(product);
      }
    }

    return merged;
  }

  async function fetchProductsProgressive(handlers) {
    const base = getSheetUrl();
    const tabResults = new Map();

    const fetchTab = async (tab) => {
      const url = `${base}?tqx=out:json&sheet=${encodeURIComponent(tab)}&range=${encodeURIComponent("A1:G3000")}`;
      const json = await loadSheetJson(url, { cache: false });
      return { tab, parsed: parseSheetJson(json, tab) };
    };

    const firstTab = SHEET_TABS[0];
    const otherTabs = SHEET_TABS.slice(1);
    // Падение ОДНОГО дополнительного листа не должно ронять весь каталог.
    // Раньше Promise.all отклонялся целиком, и отсутствующий лист (например
    // Prices-3, пока Apps Script его ещё не создал) оставлял магазин вообще без
    // товаров. Первый лист по-прежнему обязателен: если не читается он, это не
    // «нет одного склада», а «прайс не загрузился» — такую ошибку прячут зря.
    const otherPromises = otherTabs.map((tab) =>
      fetchTab(tab)
        .then((result) => {
          tabResults.set(result.tab, result.parsed);
        })
        .catch((e) => {
          console.warn(`Лист «${tab}» не загрузился, показываю каталог без него:`, e);
        })
    );

    const first = await fetchTab(firstTab);
    tabResults.set(first.tab, first.parsed);
    const partial = mergeSheetResults(tabResults);
    if (handlers?.onPartial) await handlers.onPartial(partial);

    await Promise.all(otherPromises);
    const complete = mergeSheetResults(tabResults);
    if (handlers?.onComplete) await handlers.onComplete(complete);
    return complete;
  }

  /**
   * @param {string} tab имя листа, из которого пришли строки
   *
   * Про tab: gviz при НЕСУЩЕСТВУЮЩЕМ имени листа не отдаёт ошибку — он молча
   * возвращает ПЕРВЫЙ лист книги (проверено 16.08.2026: запрос sheet=Prices-3
   * до создания листа вернул 208 строк листа Prices со status:"ok"). Значит
   * «листа нет» неотличимо от «лист есть», и обычная обработка ошибок тут не
   * срабатывает вовсе. Поэтому строки листа под заказ дополнительно
   * проверяются по метке склада — чужие в него не попадут.
   */
  function parseSheetJson(json, tab) {
    const requirePreorder = PREORDER_SHEET_TABS.includes(tab);
    const rows = json.table?.rows || [];
    const { colMap, dataRows } = resolveSheetLayout(rows);

    const products = [];
    let updatedAt = "";
    let currentCategory = "other";
    let currentSection = "";

    for (const row of dataRows) {
      let { name, warranty, country, qty, priceRaw, warehouse, eta: etaRaw } = parseSheetRow(row, colMap);
      if (!name) continue;

      const updatedMatch = name.match(/^обновлено:\s*(.+)$/i);
      if (updatedMatch) {
        updatedAt = updatedMatch[1].trim();
        continue;
      }

      if (isCategoryRow(name, warranty, country, qty, priceRaw)) {
        // Strip trailing 🆕 so that S1 sections ("📱 iPhone 17 Pro eSIM 🆕")
        // and S2 sections ("📱 iPhone 17 Pro eSIM") group together on the website.
        currentSection = normalizeSectionLabel(name.replace(/\s*🆕\s*$/u,"").trim());
        const cat = detectCategory(currentSection);
        if (cat) {
          currentCategory = cat;
        } else if (isWatchSectionLabel(currentSection)) {
          currentCategory = "watch";
        } else if (isMacbookSectionLabel(currentSection)) {
          currentCategory = "macbook";
        } else if (!isSubsectionLabel(currentSection)) {
          // Новый главный раздел, которого правила не знают. Раньше он молча
          // наследовал категорию предыдущего раздела (так Xiaomi числились
          // часами Galaxy Watch у конвейера карточек). Теперь — «Прочее»,
          // как в price_parser.py (28.09.2026).
          currentCategory = "other";
          console.warn(`[prices] раздел «${currentSection}» не узнан CATEGORY_RULES — позиции без категории в названии уйдут в «Прочее»`);
        }
        continue;
      }

      ({ qty, priceRaw } = normalizeProductFields(qty, priceRaw));
      if (priceRaw === "") continue;

      const price = parsePrice(priceRaw);
      if (!price || price < 100) continue;

      const detectedCategory = detectCategory(name);
      let productCategory = detectedCategory || currentCategory;
      if (productCategory === "iphone" && (isWatchLikeName(name) || isWatchLikeName(currentSection))) {
        productCategory = "watch";
      }
      if (isWatchLikeName(name) && isWatchSectionLabel(currentSection)) {
        productCategory = "watch";
      }
      // For accessories items, assign section by product name so that
      // S1 and S2 items land in the same sub-section regardless of the
      // last category header seen (fixes "Meta Glasses" appearing for Pencil/AirTag).
      let productSection = currentSection;
      if (productCategory === "accessories") {
        productSection = resolveAccessorySection(name);
      } else if (productCategory === "watch") {
        productSection = resolveWatchSection(name, currentSection);
      } else if (productCategory === "macbook") {
        productSection = resolveMacbookSection(name, currentSection);
      }

      const id = slugify(name + country + warehouse + price);
      // «Под заказ» определяем по метке склада (S3), а не по колонке
      // количества: колонок у листов разное число, а метка склада есть всегда
      // и приходит из одного места — Apps Script.
      const preorder = PREORDER_WAREHOUSE_RE.test(warehouse || "");
      // Лист под заказ отдал строку не своего склада — это подмена листа
      // самим gviz (см. докстринг), а не товар. Молча пропускаем.
      if (requirePreorder && !preorder) continue;
      if (TAB_WAREHOUSE_RE[tab] && !TAB_WAREHOUSE_RE[tab].test(warehouse || "")) continue;
      products.push({
        id,
        name,
        warranty: warranty || "",
        country: country || "",
        qty: qty || "",
        warehouse: warehouse || "",
        price,
        priceLabel: formatPrice(price),
        category: productCategory,
        section: productSection,
        searchText: buildSearchText(name, country, productSection, warranty),
        // inStock сейчас нигде не читается, но поле есть в модели товара —
        // держим его честным, чтобы будущий фильтр «только наличие» не начал
        // с молчаливой лжи про позиции под заказ.
        inStock: preorder ? false : !/0\s*шт/i.test(qty),
        preorder,
        // Срок — из колонки «Срок» листа (у Prices-3 «1–2 дня», у Prices-4
        // «5–8 дней»); запасной вариант — для листа без колонки.
        eta: preorder ? (String(etaRaw || "").trim() || PREORDER_ETA_TEXT) : "",
      });
    }

    return { products, updatedAt };
  }

  function readPriceCache(allowExpired) {
    try {
      const raw = sessionStorage.getItem(PRICE_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.json) return null;
      if (!allowExpired && Date.now() - parsed.ts > PRICE_CACHE_TTL_MS) return null;
      return { json: parsed.json, ts: parsed.ts };
    } catch {
      return null;
    }
  }

  function writePriceCache(json) {
    try {
      sessionStorage.setItem(
        PRICE_CACHE_KEY,
        JSON.stringify({ ts: Date.now(), json })
      );
    } catch {
      /* sessionStorage может быть недоступен */
    }
  }

  function clearPriceCache() {
    try {
      sessionStorage.removeItem(PRICE_CACHE_KEY);
    } catch {
      /* ignore */
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function parseGvizResponse(text) {
    const match = text.match(/setResponse\(([\s\S]*)\);?\s*$/);
    if (!match) throw new Error("Неверный ответ Google Sheets");
    return JSON.parse(match[1]);
  }

  /** fetch на http(s); JSONP через <script> при file:// (иначе CORS блокирует Google Sheets). */
  async function loadSheetJsonOnce(sheetUrl) {
    const apiBase = (cfg.apiUrl || "").replace(/\/$/,"");
    if (apiBase) {
      const res = await fetch(`${apiBase}/api/prices`);
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }

    if (location.protocol !== "file:") {
      try {
        const res = await fetch(sheetUrl, { cache: "no-store" });
        if (res.ok) return parseGvizResponse(await res.text());
      } catch {
        /* fallback to JSONP below */
      }
    }

    return loadSheetJsonp(sheetUrl);
  }

  async function loadSheetJson(sheetUrl, options) {
    const opts = options || {};
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const json = await loadSheetJsonOnce(sheetUrl);
        if (opts.cache !== false) writePriceCache(json);
        return json;
      } catch (e) {
        lastError = e;
        if (attempt < 1) await sleep(400);
      }
    }
    throw lastError || new Error("Не удалось загрузить таблицу");
  }

  function loadSheetJsonp(sheetUrl) {
    return new Promise((resolve, reject) => {
      const handler = "__ironSheet_" + Date.now();
      const timer = setTimeout(() => cleanup(new Error("Таймаут загрузки таблицы")), 25000);

      function cleanup(err, data) {
        clearTimeout(timer);
        delete window[handler];
        if (script.parentNode) script.parentNode.removeChild(script);
        if (err) reject(err);
        else resolve(data);
      }

      window[handler] = (data) => cleanup(null, data);

      const script = document.createElement("script");
      script.src = sheetUrl.replace(
        "tqx=out:json",
        `tqx=out:json;responseHandler:${handler}`
      );
      script.onerror = () => cleanup(new Error("Не удалось загрузить таблицу"));
      document.head.appendChild(script);
    });
  }

  function getSheetCell(row, index) {
    const cell = row.c && row.c[index];
    if (!cell || cell.v == null) return "";
    return String(cell.v).trim();
  }

  /** Фиксированная схема публичной таблицы: A–F. */
  const DEFAULT_COL_MAP = { name: 0, warranty: 1, country: 2, qty: 3, price: 4, warehouse: 5, eta: -1 };

  /**
   * gviz не отдаёт русские заголовки в cols.label (там буквы A,B,C…),
   * поэтому читаем первую строку диапазона или используем DEFAULT_COL_MAP.
   */
  function resolveSheetLayout(rows) {
    if (!rows.length) return { colMap: DEFAULT_COL_MAP, dataRows: [] };

    const firstCell = getSheetCell(rows[0], 0).toLowerCase();
    if (!firstCell.includes("товар")) {
      return { colMap: DEFAULT_COL_MAP, dataRows: rows };
    }

    const map = { name: 0, warranty: 1, country: 2, qty: 3, price: 4, warehouse: 5, eta: -1 };
    for (let i = 0; i < 7; i++) {
      const label = getSheetCell(rows[0], i).toLowerCase();
      if (label.includes("гарант")) map.warranty = i;
      else if (label.includes("страна")) map.country = i;
      else if (label.includes("колич")) map.qty = i;
      else if (label.includes("склад")) map.warehouse = i;
      // «Срок» есть только у листов под заказ (Prices-3/4), колонка G.
      else if (label.includes("срок")) map.eta = i;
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
      eta: pick(colMap.eta),
    };
  }

  /** Различаем «2шт» и «58200₽», если колонки перепутаны или D/E дублируют цену. */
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
    return String(name || "").replace(/(\D)(\d{4,})$/, "$1").trim();
  }

  function resolveAccessorySection(name) {
    const t = name || "";
    if (/pencil/i.test(t))                              return "✏️ Pencil";
    if (/magic mouse/i.test(t))                         return "🖱 Apple Mouse";
    if (/airtag/i.test(t))                              return "📍 AirTag";
    if (/smarttag/i.test(t))                            return "📍 Galaxy SmartTag";
    if (/антишпион/i.test(t))                           return "🛡 Стекло 3D Remax Антишпион";
    if (/remax|защитное стекло/i.test(t))               return "🛡 Стекло 3D Remax";
    if (/чехол-бумажник|wallet/i.test(t))               return "👜 Чехол-бумажник PITAKA";
    if (/чехол pitaka/i.test(t))                        return "📱 Чехлы PITAKA";
    if (/ремешк/i.test(t))                              return "⌚ Ремешки PITAKA";
    if (/сзу|charger|зарядк/i.test(t))                  return "🔌 Зарядки";
    return "🔌 Accessories";
  }

  function normalizeSectionLabel(section) {
    const s = String(section || "").replace(/\s+/g, " ").trim();
    if (/^📱\s*iPhone Air(?:\s+eSIM)?$/i.test(s)) return "📱 iPhone Air eSIM";
    return s;
  }

  function isCategoryRow(name, warranty, country, qty, price) {
    return name && !warranty && !country && !qty && !price;
  }

  /**
   * Подзаголовок внутри раздела, а не новый раздел (28.09.2026). То же правило,
   * что is_subsection_label в scripts/hybrid/price_parser.py.
   *
   * Главный заголовок начинается со своей картинки («📱 Samsung», «🎮 Gaming»,
   * «🤖 Xiaomi»); подзаголовок — с 🔘 («🔘 Series A») или без картинки вовсе
   * («Sony», «(С 🇷🇺 гравировкой клавиатуры)»). Подзаголовку законно достаётся
   * категория раздела, неузнанному главному — нет. Картинку отличаем от буквы,
   * цифры и знака препинания по классу Юникода, а не по списку эмодзи.
   */
  function isSubsectionLabel(section) {
    const s = String(section || "").replace(/^[\s\uFE0F\u200D]+/u, "");
    if (!s || s.startsWith("🔘")) return true;
    return /^[\p{L}\p{N}\p{P}]/u.test(s);
  }

  function detectCategory(text) {
    for (const rule of CATEGORY_RULES) {
      if (rule.id !== "other" && rule.test(text)) return rule.id;
    }
    return null;
  }

  function parsePrice(v) {
    if (typeof v === "number") return Math.round(v);
    const n = String(v).replace(/[^\d]/g,"");
    return n ? parseInt(n, 10) : 0;
  }

  function formatPrice(n) {
    return n.toLocaleString(I18N.isEn ? "en-US" : "ru-RU") + " ₽";
  }

  function formatNow() {
    return new Date().toLocaleString("ru-RU", {
      timeZone: "Europe/Moscow",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function showError(msg) {
    if (els.loading) els.loading.hidden = true;
    if (els.error) {
      els.error.hidden = false;
      els.error.textContent = msg;
    }
  }

  function normalizeSearch(s) {
    return String(s)
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^\wа-я\s]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function translitRuToLat(s) {
    const map = {
      а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "y",
      к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
      ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e",
      ю: "yu", я: "ya",
    };
    return normalizeSearch(s)
      .split("")
      .map((ch) => map[ch] ?? ch)
      .join("");
  }

  const SORTED_TRANSLATIONS = [...SEARCH_DICT.translate].sort((a, b) => b[0].length - a[0].length);
  const SORTED_TRANSLIT_ENTRIES = Object.entries(SEARCH_DICT.translit).sort(
    (a, b) => b[0].length - a[0].length
  );
  const REVERSE_TRANSLATIONS = new Map();
  for (const [en, ruList] of SORTED_TRANSLATIONS) {
    const normEn = normalizeSearch(en);
    for (const ru of ruList) {
      const normRu = normalizeSearch(ru);
      if (!REVERSE_TRANSLATIONS.has(normRu)) REVERSE_TRANSLATIONS.set(normRu, new Set());
      REVERSE_TRANSLATIONS.get(normRu).add(normEn);
      ruList.forEach((r) => REVERSE_TRANSLATIONS.get(normRu).add(normalizeSearch(r)));
    }
  }

  const termPatternCache = new Map();
  const longestTranslitCache = new Map();
  const longestTranslateCache = new Map();
  const expandTokenCache = new Map();

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function termPattern(term) {
    const t = normalizeSearch(term);
    if (!termPatternCache.has(t)) {
      const re =
        t.length <= 3
          ? new RegExp(`\\b${escapeRegExp(t)}\\b`, "i")
          : new RegExp(escapeRegExp(t), "i");
      termPatternCache.set(t, re);
    }
    return termPatternCache.get(t);
  }

  function textHasTerm(text, term) {
    const normalized = normalizeSearch(text);
    const t = normalizeSearch(term);
    if (t.length > 3) return normalized.includes(t);
    return termPattern(term).test(normalized);
  }

  function expandTransliteration(text) {
    const parts = new Set();
    const normalized = normalizeSearch(text);
    parts.add(normalized);

    for (const [en, variants] of SORTED_TRANSLIT_ENTRIES) {
      if (!textHasTerm(normalized, en)) continue;
      parts.add(en);
      variants.forEach((v) => parts.add(normalizeSearch(v)));
    }

    for (const [en, ruList] of SORTED_TRANSLATIONS) {
      if (!textHasTerm(normalized, en)) continue;
      parts.add(normalizeSearch(en));
      ruList.forEach((ru) => parts.add(normalizeSearch(ru)));
    }

    return parts;
  }

  function expandTranslations(text) {
    const parts = new Set();
    const normalized = normalizeSearch(text);

    for (const [en, ruList] of SORTED_TRANSLATIONS) {
      if (!textHasTerm(normalized, en)) continue;
      parts.add(normalizeSearch(en));
      ruList.forEach((ru) => parts.add(normalizeSearch(ru)));
    }

    return parts;
  }

  function expandNeedles(variants) {
    const out = new Set();
    for (const variant of variants) {
      if (!variant) continue;
      out.add(variant);
      const lat = translitRuToLat(variant);
      if (lat) out.add(lat);
    }
    return [...out];
  }

  function compactToken(s) {
    return normalizeSearch(s).replace(/\s+/g,"");
  }

  /** Строгое совпадение формы слова (с учётом мн. ч. и пробелов). */
  function tokenMatchesForm(token, form) {
    const t = compactToken(token);
    const f = compactToken(form);
    if (!t || !f) return false;
    if (t === f) return true;
    if (t === f + "ы" || t === f + "и" || t + "ы" === f || t + "и" === f) return true;
    return false;
  }

  function getLongestTranslitMatch(token) {
    const key = compactToken(token);
    if (longestTranslitCache.has(key)) return longestTranslitCache.get(key);
    let hit = null;
    for (const [en, variants] of SORTED_TRANSLIT_ENTRIES) {
      const forms = [en, ...variants];
      if (forms.some((f) => tokenMatchesForm(token, f))) {
        hit = { en, variants };
        break;
      }
    }
    longestTranslitCache.set(key, hit);
    return hit;
  }

  function getLongestTranslateMatch(token) {
    const key = compactToken(token);
    if (longestTranslateCache.has(key)) return longestTranslateCache.get(key);
    let hit = null;
    for (const [en, ruList] of SORTED_TRANSLATIONS) {
      const forms = [en, ...ruList];
      if (forms.some((f) => tokenMatchesForm(token, f))) {
        hit = { en, ruList };
        break;
      }
    }
    longestTranslateCache.set(key, hit);
    return hit;
  }

  /** Составное слово (airpods) в запросе — убираем укороченные токены (эир, air). */
  function refineQueryTokens(tokens) {
    const compoundKeys = new Set();

    for (const token of tokens) {
      const translitHit = getLongestTranslitMatch(token);
      const translateHit = getLongestTranslateMatch(token);
      const candidates = [];
      if (translitHit) candidates.push(translitHit.en);
      if (translateHit) candidates.push(compactToken(translateHit.en));
      const best = candidates.sort((a, b) => b.length - a.length)[0];
      if (best && best.length >= 5) compoundKeys.add(best);
    }

    if (!compoundKeys.size) return tokens;

    const subsumedShort = new Set();
    for (const compound of compoundKeys) {
      for (const [en] of SORTED_TRANSLIT_ENTRIES) {
        if (en.length < compound.length && compound.startsWith(en)) subsumedShort.add(en);
      }
    }

    const refined = tokens.filter((token) => {
      const translitHit = getLongestTranslitMatch(token);
      if (translitHit && compoundKeys.has(translitHit.en)) return true;

      const translateHit = getLongestTranslateMatch(token);
      if (translateHit && compoundKeys.has(compactToken(translateHit.en))) return true;

      for (const short of subsumedShort) {
        const forms = [short, ...SEARCH_DICT.translit[short]];
        if (forms.some((f) => tokenMatchesForm(token, f))) return false;
      }
      return true;
    });

    return refined.length ? refined : tokens;
  }

  function expandToken(token) {
    const key = compactToken(token);
    if (expandTokenCache.has(key)) return expandTokenCache.get(key);

    const variants = new Set();
    const norm = normalizeSearch(token);
    if (!norm) {
      expandTokenCache.set(key, []);
      return [];
    }

    const translitHit = getLongestTranslitMatch(token);
    const translateHit = getLongestTranslateMatch(token);
    const hits = [];
    if (translitHit) hits.push({ key: translitHit.en, forms: [translitHit.en, ...translitHit.variants] });
    if (translateHit) {
      hits.push({
        key: compactToken(translateHit.en),
        forms: [translateHit.en, ...translateHit.ruList],
      });
    }
    hits.sort((a, b) => b.key.length - a.key.length);

    if (hits.length) {
      const best = hits[0];
      best.forms.forEach((f) => {
        variants.add(normalizeSearch(f));
        variants.add(compactToken(f));
      });
    } else {
      variants.add(norm);
      const reverse = REVERSE_TRANSLATIONS.get(norm);
      if (reverse) reverse.forEach((v) => variants.add(v));
    }

    const result = expandNeedles([...variants].filter(Boolean));
    expandTokenCache.set(key, result);
    return result;
  }

  /** Синонимы только из слов, уже есть в названии товара — быстрее при загрузке. */
  function appendProductSynonyms(base, parts) {
    for (const [en, ruList] of SORTED_TRANSLATIONS) {
      const normEn = normalizeSearch(en);
      if (normEn.length < 2 || !base.includes(normEn)) continue;
      parts.add(normEn);
      ruList.forEach((ru) => parts.add(normalizeSearch(ru)));
    }
    for (const [en, variants] of SORTED_TRANSLIT_ENTRIES) {
      if (!base.includes(en)) continue;
      parts.add(en);
      variants.forEach((v) => parts.add(normalizeSearch(v)));
    }
  }

  function buildSearchText(name, country, section, warranty) {
    const base = normalizeSearch([name, country, section, warranty].filter(Boolean).join(" "));
    const parts = new Set([base, translitRuToLat(base)]);
    appendProductSynonyms(base, parts);
    // На английской версии в индекс добавляется ПЕРЕВЕДЁННОЕ название и
    // английская страна. Иначе получается разрыв: посетитель видит «Protective
    // glass», ищет «glass» — и не находит ничего, потому что в индексе лежит
    // «Защитное стекло». Найдено проверкой 17.08.2026.
    if (I18N.isEn) {
      parts.add(normalizeSearch([I18N.productName(name), I18N.country(country)].filter(Boolean).join(" ")));
    }
    [...parts].forEach((p) => parts.add(translitRuToLat(p)));
    return [...parts].join(" ");
  }

  /** Разбор запроса один раз на ввод, не на каждый товар. */
  function prepareQueryPlan(query) {
    const q = normalizeSearch(query);
    if (queryPlanCache.raw === q && queryPlanCache.plan) return queryPlanCache.plan;

    if (!q) {
      queryPlanCache = { raw: q, plan: { matchAll: true } };
      return queryPlanCache.plan;
    }

    const phraseVariants = new Set([q]);
    expandTransliteration(q).forEach((v) => phraseVariants.add(v));
    expandTranslations(q).forEach((v) => phraseVariants.add(v));

    const tokens = refineQueryTokens(q.split(/\s+/).filter(Boolean));
    const plan = {
      matchAll: false,
      phraseNeedles: expandNeedles([...phraseVariants]),
      tokenNeedles: tokens.map((token) => expandToken(token)),
    };

    queryPlanCache = { raw: q, plan };
    return plan;
  }

  function matchesSearch(product, plan) {
    if (!plan || plan.matchAll) return true;

    const hay = product.searchText;
    if (!hay) return false;

    for (let i = 0; i < plan.phraseNeedles.length; i++) {
      if (hay.includes(plan.phraseNeedles[i])) return true;
    }

    if (!plan.tokenNeedles.length) return true;

    for (let t = 0; t < plan.tokenNeedles.length; t++) {
      const needles = plan.tokenNeedles[t];
      let found = false;
      for (let n = 0; n < needles.length; n++) {
        if (hay.includes(needles[n])) {
          found = true;
          break;
        }
      }
      if (!found) return false;
    }

    return true;
  }

  function getCategoryFilterRegistry() {
    const cat = els.category?.value || "all";
    if (cat === "all") return null;
    return window.IRON_SHOP_FILTERS?.[cat] || null;
  }

  function getActiveCategoryFilters() {
    const cat = els.category?.value || "all";
    if (cat === "all") return {};
    if (!categoryFilterState[cat]) categoryFilterState[cat] = {};
    return categoryFilterState[cat];
  }

  function resetCategoryFiltersForSelection() {
    const cat = els.category?.value || "all";
    if (cat !== "all" && categoryFilterState[cat]) {
      for (const key of Object.keys(categoryFilterState[cat])) {
        categoryFilterState[cat][key] = "";
      }
    }
  }

  function getCategoryProducts(cat) {
    return inventory().filter((p) => p.category === cat);
  }

  function matchesCategoryFilters(product) {
    const registry = getCategoryFilterRegistry();
    if (!registry) return true;
    return registry.matches(product, getActiveCategoryFilters());
  }

  function isMobileFiltersView() {
    return window.matchMedia("(max-width: 900px)").matches;
  }

  // Сколько позиций останется, если выбрать значение. Нулевые значения прячем
  // (кроме выбранного): чип, который приводит к пустому списку, только мешает.
  // Длинные группы (цвета iPhone — 25 штук) свёрнуты до FACET_VISIBLE с «Ещё N».
  // Добавлено 24.10.2026 по исследованию Baymard: числа у фильтров и свёрнутые
  // длинные списки — два главных отличия удобного каталога от неудобного.
  const FACET_VISIBLE = 8;

  function facetValueCounts(registry, products, active, facetId, options) {
    const plan = currentPlan || prepareQueryPlan((els.search?.value || "").trim());
    const base = products.filter((p) => matchesAvail(p) && matchesSearch(p, plan));
    const counts = {};
    for (const value of options) {
      const want = { ...active, [facetId]: value };
      let n = 0;
      for (const p of base) if (registry.matches(p, want)) n += 1;
      counts[value] = n;
    }
    return counts;
  }

  function buildFilterGroupHtml(registry, products, active, facet, includeAllChip, hideLabel) {
    const allOptions = registry.collectOptions(products, facet.id, { ...active, [facet.id]: "" });
    const counts = facetValueCounts(registry, products, active, facet.id, allOptions);
    let options = allOptions.filter((v) => counts[v] > 0 || active[facet.id] === v);
    if (!options.length) return "";
    const moreKey = (els.category?.value || "") + ":" + facet.id;
    let hiddenCount = 0;
    if (options.length > FACET_VISIBLE + 2 && !expandedFacets.has(moreKey)) {
      const head = options.slice(0, FACET_VISIBLE);
      const chosen = active[facet.id];
      if (chosen && !head.includes(chosen)) head.push(chosen);
      hiddenCount = options.length - head.length;
      options = head;
    }

    const chips = [];
    if (includeAllChip) {
      chips.push(
        `<button type="button" class="shop-filter-chip${active[facet.id] ? "" : " is-active"}" data-facet="${escapeHtml(
          facet.id
        )}" data-value="">${escapeHtml(T("filters.all", "Все"))}</button>`
      );
    }
    for (const value of options) {
      const isActive = active[facet.id] === value;
      chips.push(
        `<button type="button" class="shop-filter-chip${isActive ? " is-active" : ""}" data-facet="${escapeHtml(
          facet.id
        )}" data-value="${escapeHtml(value)}">${escapeHtml(registry.formatValue(facet.id, value))}<span class="shop-filter-chip__n">${
          counts[value] || 0
        }</span></button>`
      );
    }
    if (hiddenCount) {
      chips.push(
        `<button type="button" class="shop-filter-more" data-more="${escapeHtml(moreKey)}">${escapeHtml(
          T("filters.more", "Ещё")
        )} ${hiddenCount}</button>`
      );
    }

    const labelHtml = hideLabel
      ? ""
      : `<span class="shop-filter-group__label">${escapeHtml(I18N.value("filter_labels", facet.label))}</span>`;

    return `
      <div class="shop-filter-group">
        ${labelHtml}
        <div class="shop-filter-group__chips">${chips.join("")}</div>
      </div>`;
  }

  function buildMobileSelectionTrailHtml(registry, active) {
    const items = registry.facets
      .filter((facet) => active[facet.id])
      .map((facet) => ({
        facetId: facet.id,
        label: registry.formatValue(facet.id, active[facet.id]),
      }));

    if (!items.length) return "";

    return `
      <div class="shop-filters-trail" aria-label="${escapeHtml(T("filters.trail_aria", "Выбранные параметры"))}">
        ${items
          .map(
            (item) =>
              `<button type="button" class="shop-filters-trail__chip" data-action="wizard-edit-step" data-facet="${escapeHtml(
                item.facetId
              )}">${escapeHtml(item.label)}</button>`
          )
          .join("")}
      </div>`;
  }

  function bindFilterChipHandlers(root, active, rerender) {
    root.querySelectorAll("[data-more]").forEach((btn) => {
      btn.addEventListener("click", () => {
        expandedFacets.add(btn.dataset.more);
        rerender();
      });
    });
    root.querySelectorAll(".shop-filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const facetId = btn.dataset.facet || "";
        const value = btn.dataset.value || "";
        if (!facetId) return;
        if (value && active[facetId] === value) {
          active[facetId] = "";
        } else {
          active[facetId] = value;
        }
        rerender();
      });
    });

    root.querySelector('[data-action="reset-filters"]')?.addEventListener("click", () => {
      resetCategoryFiltersForSelection();
      rerender();
    });

    root.querySelector('[data-action="wizard-back"]')?.addEventListener("click", () => {
      const registry = getCategoryFilterRegistry();
      const stepId = root.querySelector(".shop-filters-wizard")?.dataset.step || "";
      if (registry?.goBackMobileWizardStep && stepId) {
        registry.goBackMobileWizardStep(active, stepId);
      }
      rerender();
    });

    root.querySelectorAll('[data-action="wizard-edit-step"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        const registry = getCategoryFilterRegistry();
        const facetId = btn.dataset.facet || "";
        if (registry?.clearMobileWizardFromStep && facetId) {
          registry.clearMobileWizardFromStep(active, facetId);
        }
        rerender();
      });
    });
  }

  function renderDesktopCategoryFilters(root, registry, products, active, cat) {
    const hasActive = Object.values(active).some(Boolean);
    const groupsHtml = registry.facets
      .map((facet) => buildFilterGroupHtml(registry, products, active, facet, true))
      .filter(Boolean)
      .join("");

    if (!groupsHtml) {
      root.hidden = true;
      root.innerHTML = "";
      return;
    }

    root.hidden = false;
    root.innerHTML = `
      <div class="shop-filters shop-filters--desktop">
        <div class="shop-filters__head">
          <strong class="shop-filters__title">${escapeHtml(T("filters.picker", "Подбор"))} ${escapeHtml(registry.label || cat)}</strong>
          ${
            hasActive
              ? `<button type="button" class="shop-filters__reset" data-action="reset-filters">${escapeHtml(T("filters.reset", "Сбросить"))}</button>`
              : ""
          }
        </div>
        <div class="shop-filters__groups">${groupsHtml}</div>
      </div>`;

    bindFilterChipHandlers(root, active, renderGrid);
  }

  function renderMobileCategoryFilters(root, registry, products, active, cat) {
    const firstFacetId = registry.facets?.[0]?.id || "series";
    const step = registry.getMobileWizardStep?.(products, active) || firstFacetId;
    const hasActive = Object.values(active).some(Boolean);
    const trailHtml = buildMobileSelectionTrailHtml(registry, active);

    if (step === "done") {
      root.hidden = false;
      root.innerHTML = `
        <div class="shop-filters shop-filters--mobile">
          <div class="shop-filters__head">
            <strong class="shop-filters__title">${escapeHtml(T("filters.picker", "Подбор"))} ${escapeHtml(registry.label || cat)}</strong>
            <button type="button" class="shop-filters__reset" data-action="reset-filters">Сбросить</button>
          </div>
          ${trailHtml}
        </div>`;
      bindFilterChipHandlers(root, active, renderGrid);
      return;
    }

    const facet = registry.facets.find((item) => item.id === step);
    if (!facet) {
      root.hidden = true;
      root.innerHTML = "";
      return;
    }

    const prompt = I18N.value("filter_prompts",
      registry.getMobileWizardPrompt?.(step) || facet.label);
    const groupHtml = buildFilterGroupHtml(registry, products, active, facet, false, true);
    if (!groupHtml) {
      root.hidden = true;
      root.innerHTML = "";
      return;
    }

    root.hidden = false;
    root.innerHTML = `
      <div class="shop-filters shop-filters--mobile">
        <div class="shop-filters__head">
          <strong class="shop-filters__title">${escapeHtml(T("filters.picker", "Подбор"))} ${escapeHtml(registry.label || cat)}</strong>
          ${
            hasActive
              ? `<button type="button" class="shop-filters__reset" data-action="reset-filters">${escapeHtml(T("filters.reset_short", "Сброс"))}</button>`
              : ""
          }
        </div>
        ${trailHtml}
        <div class="shop-filters-wizard" data-step="${escapeHtml(step)}">
          <div class="shop-filters-wizard__head">
            ${
              step !== firstFacetId
                ? `<button type="button" class="shop-filters-wizard__back" data-action="wizard-back">${escapeHtml(T("filters.back", "← Назад"))}</button>`
                : ""
            }
            <p class="shop-filters-wizard__prompt">${escapeHtml(prompt)}</p>
          </div>
          <div class="shop-filters-wizard__body">${groupHtml}</div>
        </div>
      </div>`;

    bindFilterChipHandlers(root, active, renderGrid);
  }

  function renderCategoryFilters() {
    const root = els.filtersRoot;
    if (!root) return;

    const cat = els.category?.value || "all";
    const registry = getCategoryFilterRegistry();
    if (!registry) {
      root.hidden = true;
      root.innerHTML = "";
      return;
    }

    const products = getCategoryProducts(cat);
    const active = getActiveCategoryFilters();

    if (isMobileFiltersView()) {
      renderMobileCategoryFilters(root, registry, products, active, cat);
    } else {
      renderDesktopCategoryFilters(root, registry, products, active, cat);
    }
  }

  function getFiltered() {
    const q = (els.search?.value || "").trim();
    const cat = els.category?.value || "all";
    const plan = prepareQueryPlan(q);
    const groupCats = cat === "all" ? activeGroupCats() : null;

    return inventory().filter((p) => {
      if (cat !== "all" && p.category !== cat) return false;
      if (groupCats && !groupCats.includes(p.category)) return false;
      if (!matchesAvail(p)) return false;
      if (!matchesCategoryFilters(p)) return false;
      return matchesSearch(p, plan);
    });
  }

  // ---- Каталог: группы → подкатегории, наличие, сортировка (24.10.2026) ----
  //
  // История. До 24.10 категория выбиралась выпадающим списком из 18 пунктов
  // вперемешку (половина по-английски, пустая «Прочее», ни одной цифры). Утром
  // 24.10 его заменили сплошным рядом из 20 кнопок — владелец: «не сказал бы, что
  // стало удобней». Теперь два уровня, как у крупных магазинов техники: сверху
  // шесть групп плитками со значками (Apple, Android, ноутбуки, игры и гаджеты,
  // аксессуары), под ними — подкатегории только выбранной группы. Выбранная
  // группа без подкатегории показывает все товары группы.
  // Сам <select id="price-category"> остаётся носителем состояния: на нём
  // держатся фильтры, мобильный подбор и ссылки ?q=.
  const CATEGORY_LABELS = {
    iphone: ["iPhone", "iPhone"],
    macbook: ["MacBook", "MacBook"],
    ipad: ["iPad", "iPad"],
    watch: ["Apple Watch", "Apple Watch"],
    airpods: ["AirPods", "AirPods"],
    mac: ["iMac · Mac mini", "iMac · Mac mini"],
    samsung: ["Samsung", "Samsung"],
    xiaomi: ["Xiaomi · POCO · Redmi", "Xiaomi · POCO · Redmi"],
    android: ["Pixel · OnePlus · Honor", "Pixel · OnePlus · Honor"],
    galaxy_watch: ["Galaxy Watch", "Galaxy Watch"],
    laptops: ["HP · Lenovo", "HP · Lenovo"],
    gaming: ["Приставки", "Gaming"],
    audio: ["Наушники и колонки", "Audio"],
    dyson: ["Dyson", "Dyson"],
    gadgets: ["Камеры и трекеры", "Cameras & trackers"],
    meta: ["Очки Meta", "Meta glasses"],
    accessories: ["Аксессуары", "Accessories"],
    other: ["Прочее", "Other"],
  };

  const CATEGORY_GROUPS = [
    { id: "all", ru: "Все товары", en: "Everything", hintRu: "весь прайс", hintEn: "full price list", icon: "all", cats: null },
    { id: "apple", ru: "Apple", en: "Apple", hintRu: "iPhone, MacBook, iPad, Watch", hintEn: "iPhone, MacBook, iPad, Watch", icon: "apple",
      cats: ["iphone", "macbook", "ipad", "watch", "airpods", "mac"] },
    { id: "android", ru: "Android", en: "Android", hintRu: "Samsung, Xiaomi, Pixel", hintEn: "Samsung, Xiaomi, Pixel", icon: "android",
      cats: ["samsung", "xiaomi", "android", "galaxy_watch"] },
    { id: "laptops", ru: "Ноутбуки", en: "Laptops", hintRu: "HP, Lenovo на Windows", hintEn: "HP, Lenovo, Windows", icon: "laptop",
      cats: ["laptops"] },
    { id: "fun", ru: "Игры и гаджеты", en: "Gaming & gadgets", hintRu: "PlayStation, Dyson, аудио", hintEn: "PlayStation, Dyson, audio", icon: "game",
      cats: ["gaming", "audio", "dyson", "gadgets", "meta"] },
    { id: "accessories", ru: "Аксессуары", en: "Accessories", hintRu: "чехлы, зарядки, AirTag", hintEn: "cases, chargers, AirTag", icon: "plug",
      cats: ["accessories", "other"] }];

  const GROUP_ICONS = {
    all: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
    apple: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.4"/><path d="M10.5 5.3h3"/><circle cx="12" cy="18.2" r=".6"/>',
    android: '<rect x="5.5" y="2.5" width="13" height="19" rx="2"/><path d="M5.5 6h13M5.5 18h13"/><circle cx="12" cy="4.3" r=".5"/>',
    laptop: '<rect x="4.5" y="4.5" width="15" height="10.5" rx="1.4"/><path d="M2.5 18.5h19l-1.5-3.5h-16z"/>',
    game: '<path d="M7 8.5h10a4 4 0 0 1 3.9 4.9l-.9 3.9a2 2 0 0 1-3.4.9L14.5 16h-5l-2.1 2.2a2 2 0 0 1-3.4-.9l-.9-3.9A4 4 0 0 1 7 8.5z"/><path d="M8 11v3M6.5 12.5h3"/><circle cx="15.5" cy="11.5" r=".6"/><circle cx="17" cy="13.5" r=".6"/>',
    plug: '<path d="M9 3v4M15 3v4"/><path d="M6.5 7h11v3.5a5.5 5.5 0 0 1-11 0z"/><path d="M12 16v5"/>',
  };

  let activeGroup = "all";
  let availMode = "all";
  const expandedFacets = new Set();
  let currentPlan = null;

  function groupById(id) {
    return CATEGORY_GROUPS.find((g) => g.id === id) || CATEGORY_GROUPS[0];
  }

  function groupOfCategory(cat) {
    const g = CATEGORY_GROUPS.find((x) => x.cats && x.cats.includes(cat));
    return g ? g.id : "all";
  }

  function activeGroupCats() {
    return activeGroup === "all" ? null : groupById(activeGroup).cats;
  }

  function categoryLabel(cat) {
    const pair = CATEGORY_LABELS[cat];
    if (!pair) return cat;
    return I18N.isEn ? pair[1] : pair[0];
  }

  /** Наличие: в Сочи · под заказ 1–2 дня (склад S3) · предзаказ 5–8 дней (S4). */
  function availKind(p) {
    if (PREORDER_NEW_WAREHOUSE_RE.test(String((p && p.warehouse) || ""))) return "pre57";
    if (p && p.preorder) return "order12";
    return "stock";
  }

  function matchesAvail(p) {
    return availMode === "all" || availKind(p) === availMode;
  }

  const AVAIL_LABELS = {
    all: ["Любое наличие", "Any availability"],
    stock: ["В наличии в Сочи", "In stock in Sochi"],
    order12: ["Под заказ, 1–2 дня", "To order, 1–2 days"],
    pre57: ["Предзаказ, 5–8 дней", "Pre-order, 5–8 days"],
  };

  function availLabel(mode) {
    const pair = AVAIL_LABELS[mode] || AVAIL_LABELS.all;
    return I18N.isEn ? pair[1] : pair[0];
  }

  function buildShopControls() {
    const toolbar = document.querySelector("#shop-prices .shop-toolbar");
    if (!toolbar || toolbar.dataset.controls === "1") return;
    toolbar.dataset.controls = "1";
    toolbar.classList.add("shop-toolbar--chips");

    const avail = document.createElement("select");
    avail.id = "price-avail";
    avail.className = "shop-sort shop-avail";
    avail.setAttribute("aria-label", T("page.avail_aria", "Наличие"));
    avail.innerHTML = Object.keys(AVAIL_LABELS)
      .map((v) => `<option value="${v}">${escapeHtml(availLabel(v))}</option>`)
      .join("");
    avail.value = availMode;
    avail.addEventListener("change", () => {
      availMode = avail.value;
      renderGrid();
    });
    toolbar.appendChild(avail);

    const sort = document.createElement("select");
    sort.id = "price-sort";
    sort.className = "shop-sort";
    sort.setAttribute("aria-label", T("page.sort_aria", "Сортировка"));
    sort.innerHTML = [
      ["default", T("page.sort_default", "По моделям")],
      ["asc", T("page.sort_cheap", "Сначала дешевле")],
      ["desc", T("page.sort_expensive", "Сначала дороже")]]
      .map(([v, l]) => `<option value="${v}">${escapeHtml(l)}</option>`)
      .join("");
    sort.value = sortMode;
    sort.addEventListener("change", () => {
      sortMode = sort.value;
      renderGrid();
    });
    toolbar.appendChild(sort);

    const groups = document.createElement("nav");
    groups.className = "shop-groups";
    groups.id = "price-groups";
    groups.setAttribute("aria-label", T("page.categories_aria", "Категории"));
    const subcats = document.createElement("div");
    subcats.className = "shop-cats";
    subcats.id = "price-cats";
    toolbar.insertAdjacentElement("afterend", groups);
    groups.insertAdjacentElement("afterend", subcats);

    const applied = document.createElement("div");
    applied.className = "shop-applied";
    applied.id = "price-applied";
    applied.setAttribute("aria-live", "polite");
    document.querySelector("#shop-prices .shop-layout")?.insertAdjacentElement("beforebegin", applied);

    groups.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-group]");
      if (!btn) return;
      const g = groupById(btn.dataset.group);
      activeGroup = g.id;
      const target = g.cats && g.cats.length === 1 ? g.cats[0] : "all";
      setCategory(target, true);
    });

    subcats.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-cat]");
      if (!btn) return;
      setCategory(btn.dataset.cat, true);
    });

    applied.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-clear]");
      if (!btn) return;
      const what = btn.dataset.clear;
      if (what === "all") {
        resetCategoryFiltersForSelection();
        availMode = "all";
        if (els.search) els.search.value = "";
        activeGroup = "all";
        syncControlValues();
        setCategory("all", false);
        return;
      }
      if (what === "group") {
        activeGroup = "all";
        setCategory("all", false);
        return;
      }
      if (what === "cat") {
        setCategory("all", false);
        return;
      }
      if (what === "avail") availMode = "all";
      if (what === "q" && els.search) els.search.value = "";
      if (what.startsWith("facet:")) {
        const active = getActiveCategoryFilters();
        active[what.slice(6)] = "";
      }
      syncControlValues();
      renderGrid();
    });
  }

  /** Меняет категорию через сам <select>, чтобы сработали все прежние обработчики. */
  function setCategory(value, keepGroup) {
    if (!els.category) return;
    if (!keepGroup && value === "all") {
      /* группа уже выставлена вызывающим */
    }
    if (value !== "all") activeGroup = groupOfCategory(value);
    if (els.category.value === value) {
      renderGrid();
      return;
    }
    els.category.value = value;
    els.category.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function syncControlValues() {
    const a = document.getElementById("price-avail");
    if (a) a.value = availMode;
    const s = document.getElementById("price-sort");
    if (s) s.value = sortMode;
  }

  function groupIconSvg(icon) {
    return `<svg class="shop-group__icon" viewBox="0 0 24 24" aria-hidden="true">${GROUP_ICONS[icon] || ""}</svg>`;
  }

  let categoryNavSignature = "";

  /**
   * Плитки групп, подкатегории, числа в «Наличии» и строка «Найдено N · фильтры ×».
   * Числа учитывают поиск и наличие (но не фасеты) — набрал «pixel», видно, где нашлось.
   */
  function renderCategoryNav(foundCount) {
    const groupsRoot = document.getElementById("price-groups");
    const catsRoot = document.getElementById("price-cats");
    if (!groupsRoot || !catsRoot) return;
    const plan = currentPlan || prepareQueryPlan((els.search?.value || "").trim());
    const counts = { all: 0 };
    const availCounts = { all: 0, stock: 0, order12: 0, pre57: 0 };
    const cat = els.category?.value || "all";
    const scopeCats = cat !== "all" ? [cat] : activeGroupCats();
    for (const p of inventory()) {
      if (!matchesSearch(p, plan)) continue;
      if (!scopeCats || scopeCats.includes(p.category)) {
        availCounts.all += 1;
        availCounts[availKind(p)] += 1;
      }
      if (!matchesAvail(p)) continue;
      counts.all += 1;
      counts[p.category] = (counts[p.category] || 0) + 1;
    }
    const loading = !inventory().length && (usedLoading || catalogLoadState!=="ready");
    const isEn = Boolean(I18N.isEn);

    const groupHtml = CATEGORY_GROUPS.map((g) => {
      const n = g.cats ? g.cats.reduce((sum, c) => sum + (counts[c] || 0), 0) : counts.all;
      if (!loading && !n && g.id !== activeGroup && g.id !== "all") return "";
      const on = g.id === activeGroup;
      return `<button type="button" class="shop-group${on ? " is-active" : ""}" data-group="${g.id}" aria-pressed="${on}">
          ${groupIconSvg(g.icon)}
          <span class="shop-group__text"><span class="shop-group__name">${escapeHtml(isEn ? g.en : g.ru)}${
            loading ? "" : ` <span class="shop-group__n">${n}</span>`
          }</span><span class="shop-group__hint">${escapeHtml(isEn ? g.hintEn : g.hintRu)}</span></span>
        </button>`;
    }).join("");

    const group = groupById(activeGroup);
    let catsHtml = "";
    if (group.cats && group.cats.length > 1) {
      const total = group.cats.reduce((sum, c) => sum + (counts[c] || 0), 0);
      const allLabel = isEn ? `All ${group.en}` : `Все ${group.id === "fun" ? "гаджеты" : group.ru}`;
      const items = [
        `<button type="button" class="shop-cat${cat === "all" ? " is-active" : ""}" data-cat="all">${escapeHtml(allLabel)}${
          loading ? "" : `<span class="shop-cat__n">${total}</span>`
        }</button>`];
      for (const c of group.cats) {
        const n = counts[c] || 0;
        if (!loading && !n && c !== cat) continue;
        items.push(
          `<button type="button" class="shop-cat${c === cat ? " is-active" : ""}" data-cat="${c}">${escapeHtml(categoryLabel(c))}${
            loading ? "" : `<span class="shop-cat__n">${n}</span>`
          }</button>`
        );
      }
      catsHtml = items.join("");
    }

    const signature = groupHtml + "|" + catsHtml;
    if (signature !== categoryNavSignature) {
      categoryNavSignature = signature;
      groupsRoot.innerHTML = groupHtml;
      catsRoot.innerHTML = catsHtml;
      catsRoot.hidden = !catsHtml;
      // На телефоне ленты прокручиваются вбок: выбранное — на виду.
      for (const root of [groupsRoot, catsRoot]) {
        const current = root.querySelector(".is-active");
        if (current && root.scrollWidth > root.clientWidth) {
          root.scrollLeft = current.offsetLeft - (root.clientWidth - current.offsetWidth) / 2;
        }
      }
    }

    const availSelect = document.getElementById("price-avail");
    if (availSelect && !loading) {
      for (const option of availSelect.options) {
        const n = availCounts[option.value] || 0;
        option.textContent = `${availLabel(option.value)} · ${n}`;
        option.disabled = !n && option.value !== availMode;
      }
    }

    renderAppliedFilters(foundCount, loading);
  }

  function renderAppliedFilters(foundCount, loading) {
    const root = document.getElementById("price-applied");
    if (!root) return;
    const cat = els.category?.value || "all";
    const chips = [];
    const chip = (key, label) =>
      `<button type="button" class="shop-applied__chip" data-clear="${escapeHtml(key)}" aria-label="${escapeHtml(
        T("filters.remove", "Убрать")
      )}: ${escapeHtml(label)}">${escapeHtml(label)} <span aria-hidden="true">×</span></button>`;
    if (cat !== "all") chips.push(chip("cat", categoryLabel(cat)));
    else if (activeGroup !== "all") chips.push(chip("group", I18N.isEn ? groupById(activeGroup).en : groupById(activeGroup).ru));
    const registry = getCategoryFilterRegistry();
    if (registry) {
      const active = getActiveCategoryFilters();
      for (const facet of registry.facets) {
        if (active[facet.id]) chips.push(chip("facet:" + facet.id, registry.formatValue(facet.id, active[facet.id])));
      }
    }
    if (availMode !== "all") chips.push(chip("avail", availLabel(availMode)));
    const q = (els.search?.value || "").trim();
    if (q) chips.push(chip("q", `«${q}»`));
    const found = loading ? "" : `<span class="shop-applied__found">${escapeHtml(T("shop.found", "Найдено"))}: <b>${foundCount}</b></span>`;
    const reset = chips.length > 1
      ? `<button type="button" class="shop-applied__reset" data-clear="all">${escapeHtml(T("filters.reset_all", "Сбросить всё"))}</button>`
      : "";
    root.innerHTML = found + chips.join("") + reset;
  }

  // ---- Состояние в адресе страницы (24.10.2026) ----
  // magazin.html?cat=iphone&f_series=17 Pro&avail=stock&sort=asc&q=… — «Назад» с
  // карточки товара возвращает ровно туда, где человек был, а ссылкой на
  // подборку можно поделиться. Пишется replaceState, историю не засоряем.
  function readUrlState() {
    let params;
    try { params = new URLSearchParams(location.search); } catch { return; }
    const cat = params.get("cat");
    const hasCat = cat && [...(els.category?.options || [])].some((o) => o.value === cat);
    if (hasCat) {
      els.category.value = cat;
      activeGroup = groupOfCategory(cat);
    } else {
      const g = params.get("g");
      if (g && CATEGORY_GROUPS.some((x) => x.id === g)) activeGroup = g;
    }
    const avail = params.get("avail");
    if (avail && AVAIL_LABELS[avail]) availMode = avail;
    const sort = params.get("sort");
    if (sort === "asc" || sort === "desc") sortMode = sort;
    if (hasCat) {
      const state = {};
      for (const [key, value] of params) {
        if (key.startsWith("f_") && value) state[key.slice(2)] = value.slice(0, 60);
      }
      if (Object.keys(state).length) categoryFilterState[cat] = state;
    }
  }

  let lastUrlState = null;

  function writeUrlState() {
    const params = new URLSearchParams();
    const q = (els.search?.value || "").trim();
    const cat = els.category?.value || "all";
    if (cat !== "all") params.set("cat", cat);
    else if (activeGroup !== "all") params.set("g", activeGroup);
    if (cat !== "all" && categoryFilterState[cat]) {
      for (const [key, value] of Object.entries(categoryFilterState[cat])) {
        if (value) params.set("f_" + key, value);
      }
    }
    if (conditionMode!=="all") params.set("condition",conditionMode);
    if (availMode !== "all") params.set("avail", availMode);
    if (sortMode !== "default") params.set("sort", sortMode);
    if (q) params.set("q", q.slice(0, 60));
    const qs = params.toString();
    if (qs === lastUrlState) return;
    lastUrlState = qs;
    try {
      history.replaceState(history.state, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
      // «← К результатам» на карточке товара ведёт сюда (hybrid-cart.js).
      sessionStorage.setItem("iron_shop_last", location.pathname + (qs ? "?" + qs : ""));
    } catch { /* без истории или хранилища — просто без памяти */ }
  }

  function scheduleRenderGrid() {
    if (searchRenderTimer) clearTimeout(searchRenderTimer);
    searchRenderTimer = setTimeout(() => {
      searchRenderTimer = null;
      renderGrid();
    }, 120);
  }

  function groupBySection(items) {
    const groups = [];
    const indexBySection = new Map();

    for (const product of items) {
      const key = product.section || "";
      if (!indexBySection.has(key)) {
        indexBySection.set(key, groups.length);
        groups.push({ section: key, items: [] });
      }
      groups[indexBySection.get(key)].items.push(product);
    }

    return groups;
  }

  function getIphoneSectionSortKey(section) {
    const s = String(section || "")
      .replace(/^📱\s*/u,"")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();

    let modelRank = 9999;
    // Pro и Pro Max у 14–16 поколений получили свои ранги 24.10.2026: раньше
    // «iPhone 15 Pro» считался равным базовому 15 и вставал как придётся.
    const tier = /\bpro max\b/.test(s) ? 4 : /\bpro\b/.test(s) ? 3 : /\bplus\b/.test(s) ? 2 : 1;
    if (/^iphone 14\b/.test(s)) modelRank = 140 + tier;
    else if (/^iphone 15\b/.test(s)) modelRank = 150 + tier;
    else if (/^iphone 16e\b/.test(s)) modelRank = 160;
    else if (/^iphone 16\b/.test(s)) modelRank = 160 + tier;
    else if (/^iphone 18 pro max\b/.test(s)) modelRank = 184;
    else if (/^iphone 18 pro\b/.test(s)) modelRank = 183;
    else if (/^iphone 18e\b/.test(s)) modelRank = 180;
    else if (/^iphone 18\b/.test(s)) modelRank = 181;
    else if (/^iphone 17e\b/.test(s)) modelRank = 170;
    else if (/^iphone 17 pro max\b/.test(s)) modelRank = 174;
    else if (/^iphone 17 pro\b/.test(s)) modelRank = 173;
    else if (/^iphone air\b/.test(s)) modelRank = 172;
    else if (/^iphone 17\b/.test(s)) modelRank = 171;

    let simRank = 0;
    if (/\bsim\s*\+\s*esim\b/.test(s)) simRank = 2;
    else if (/\besim\b/.test(s)) simRank = 1;

    return modelRank * 10 + simRank;
  }

  // Изменено 24.10.2026: iPhone идут от новых к старым — так же, как серии в
  // фильтре слева. Раньше список начинался с iPhone 14, а фильтр — с 18 Pro Max,
  // и клиенту, открывшему «iPhone», первым экраном показывали самое старое.
  // Внутри серии порядок SIM прежний: eSIM, потом SIM + eSIM.
  function sortGroups(groups, selectedCategory) {
    if (selectedCategory !== "iphone") return groups;
    return [...groups].sort((a, b) => {
      const ka = getIphoneSectionSortKey(a.section);
      const kb = getIphoneSectionSortKey(b.section);
      const ma = Math.floor(ka / 10);
      const mb = Math.floor(kb / 10);
      if (ma !== mb) {
        if (ma === 9999) return 1;
        if (mb === 9999) return -1;
        return mb - ma;
      }
      if (ka !== kb) return ka - kb;
      return String(a.section || "").localeCompare(String(b.section || ""), "ru");
    });
  }

  /**
   * Сортировка «дешевле / дороже» (24.10.2026): разделы по моделям при ней
   * не нужны — получается один плоский список. Позиции без цены — в конец.
   */
  function applySortMode(groups, items) {
    if (sortMode === "default") return groups;
    const dir = sortMode === "desc" ? -1 : 1;
    const sorted = [...items].sort((a, b) => {
      const pa = a.price || 0;
      const pb = b.price || 0;
      if (!pa !== !pb) return pa ? -1 : 1;
      return (pa - pb) * dir;
    });
    return sorted.length ? [{ section: "", items: sorted }] : [];
  }

  function renderProductCard(p, group) {
    const inCart = getCartIndexByProductId(p.id) >= 0;
    // Список категорий с подробной страницей. Шесть «дополнительных» добавлены
    // 27.08.2026: без них карточка получала обложку в applyHybridData, но
    // отрисовщик её молча выбрасывал — фото так и не появлялось.
    const hasHybrid =
      (HYBRID_PREVIEW_CATEGORIES.includes(p.category) ||
        EXTRA_HYBRID_CATEGORIES.includes(p.category)) &&
      p.hybridDetailUrl;
    const detailLink = p.used ? "/used.html?id="+encodeURIComponent(p.бу) : hasHybrid ? withProductIdQueryParam(p.hybridDetailUrl, p.id) : "";
    const previewImage = p.used ? p.cover : hasHybrid && p.hybridCoverUrl ? p.hybridCoverUrl : "";
    const nameHtml = detailLink
      ? `<a href="${escapeHtml(detailLink)}" class="price-card__name-link">${escapeHtml(I18N.productName(p.name))}</a>`
      : escapeHtml(I18N.productName(p.name));
    return `
      <article class="price-card ${inCart ? "is-selected" : ""}" data-id="${p.id}">
        ${
          previewImage
            ? `<a class="price-card__media" href="${escapeHtml(detailLink)}" aria-label="${escapeHtml(
                p.name
              )}"><img src="${escapeHtml(previewImage)}" alt="${escapeHtml(
                p.name
              )}" width="260" height="150" loading="lazy" decoding="async"></a>`
            : ""
        }
        <div class="price-card__meta">
          ${p.used ? '<span class="used-tag">Б/у · 1 шт.</span>' : ""}
          ${p.country ? `<span class="price-card__country">${escapeHtml(I18N.country(p.country))}</span>` : ""}
        </div>
        <h3 class="price-card__name">${nameHtml}</h3>
        ${group ? variantChipsHtml(group, group.selected) : ""}
        ${p.preorder ? `<p class="price-card__preorder">${escapeHtml(preorderBadgeText(p))}</p>` : ""}
        <p class="price-card__warranty">
          ${p.used ? escapeHtml([p.condition,p.warranty].filter(Boolean).join(" · ") || "Смотреть состояние")+' <a class="price-card__warranty-link" href="'+detailLink+'">подробнее</a>' : `
          ${escapeHtml(WARRANTY_SHORT_LABEL[warrantyKindFor(p)])}
          <button type="button" class="price-card__warranty-link" data-action="warranty" data-id="${p.id}">${T("shop.details", "подробнее")}</button>`}
        </p>
        ${p.warehouse ? `<p class="price-card__qty">${escapeHtml(I18N.quantity(p.warehouse))}</p>` : ""}
        ${extraWarrantyRowHtml(p, inCart)}
        <div class="price-card__footer">
          <strong class="price-card__price">${escapeHtml(priceLabelOf(p))}</strong>
          <!-- Цена в прайсе — та, что владелец получает чистыми. При оплате картой
               или по СБП к ней добавляются налог и комиссия эквайринга, поэтому в
               корзине сумма будет выше — подпись предупреждает об этом заранее,
               чтобы разница не выглядела скрытой наценкой. -->
          ${p.used&&!p.price ? '<a href="'+detailLink+'">Уточнить цену</a>' : `
          <span class="price-card__cash-note">${T("shop.cash_price", "Цена указана за наличный расчет")}</span>
          <button type="button" class="price-card__btn ${inCart ? "is-active" : ""}" data-action="toggle" data-id="${p.id}">
            ${inCart ? T("shop.selected", "✓ В корзине") : T("shop.select", "+ Выбрать")}
          </button>`}
        </div>
      </article>`;
  }

  /**
   * Кнопка допгарантии — только у товара, УЖЕ добавленного в корзину.
   * Та же логика, что в боте: пока человек выбирает, предложение доплатить
   * мешает сравнивать цены, а после выбора оно уместно.
   */
  function extraWarrantyRowHtml(p, inCart) {
    if (!inCart || !isExtraWarrantyEligible(p)) return "";
    const entry = cart.find((c) => idsLookEqual(c.id, p.id));
    const on = Boolean(entry && entry.extraWarranty);
    return `
        <button type="button"
          class="price-card__warranty-add ${on ? "is-active" : ""}"
          data-action="extra-warranty" data-id="${p.id}">
          ${on ? T("cart.extra_warranty_on", "✓ Гарантия 1 год добавлена")
            : T("cart.extra_warranty_add", `+ Гарантия 1 год — ${formatPrice(EXTRA_WARRANTY_PRICE)}`, { price: formatPrice(EXTRA_WARRANTY_PRICE) })}
        </button>`;
  }

  function hasActiveShopQuery() {
    const q = (els.search?.value || "").trim();
    if (q) return true;
    const cat = els.category?.value || "all";
    if (cat !== "all") return true;
    const active = categoryFilterState[cat];
    return Boolean(active && Object.values(active).some(Boolean));
  }

  /**
   * Скелетоны на месте будущих карточек.
   *
   * Раньше здесь была строчка «Загрузка прайса…» посреди пустого экрана: сетка
   * появлялась рывком и сдвигала всё вниз. Геометрия скелетона повторяет
   * настоящую карточку, поэтому подмена проходит незаметно. Восемь штук —
   * примерно первый экран на десктопе.
   */
  function renderGridLoadingHtml() {
    const card =
      '<article class="price-card price-card--skeleton" aria-hidden="true">' +
      '<span class="sk-line sk-line--meta"></span>' +
      '<span class="sk-line sk-line--media"></span>' +
      '<span class="sk-line sk-line--title"></span>' +
      '<span class="sk-line sk-line--sub"></span>' +
      '<div class="price-card__footer--skeleton">' +
      '<span class="sk-line sk-line--price"></span>' +
      '<span class="sk-line sk-line--btn"></span>' +
      "</div></article>";
    return (
      '<p class="price-grid-loading__title" aria-live="polite">' +
      escapeHtml(T("shop.loading", "Загрузка прайса…")) +
      "</p>" +
      card.repeat(8)
    );
  }

  /* ═══════════════════════════════════════════════════════════════
     ВАРИАНТЫ ВНУТРИ КАРТОЧКИ: цвет и память (03.09.2026, план 27)

     Было: четыре цвета одной модели — четыре почти одинаковые карточки
     подряд, а с учётом памяти на iPhone 15 их набиралось двенадцать.
     Стало: одна карточка с переключателями цвета и памяти.

     Осторожность здесь важнее красоты — магазин живой:
     1. Цвет и память берём НЕ своим парсером, а через getTraits() из
        shop-filters.js: этот код уже работает в фильтрах и ему доверяем.
     2. Значение цвета проверяем на вменяемость — оно обязано встречаться
        в названии товара. У iPad и AirPods в поле цвета иногда лежит
        целое название модели; такие позиции просто не группируются.
     3. Ни один товар не должен пропасть. Если в группе оказались две
        позиции с одинаковым цветом и памятью (одна модель у двух
        поставщиков по разной цене), в переключателе остаётся дешёвая,
        а остальные рисуются отдельными карточками, как раньше.
     ═══════════════════════════════════════════════════════════════ */

  /** Выбранный вариант в каждой группе: ключ группы → id товара. */
  const variantChoice = Object.create(null);

  function normalizeForStem(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9а-яё]+/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function filtersRegistryFor(product) {
    const reg = window.IRON_SHOP_FILTERS?.[product?.category];
    if (!reg || typeof reg.getTraits !== "function") return null;
    if (!Array.isArray(reg.facets) || !reg.facets.some((f) => f.id === "color")) return null;
    if (typeof reg.isFilterable === "function" && !reg.isFilterable(product)) return null;
    return reg;
  }

  /**
   * «Основа» названия — то, что остаётся после вычёркивания цвета и памяти.
   * Пустая строка означает «группировать нельзя»: цвет не нашёлся в названии
   * или от названия почти ничего не осталось.
   */
  function variantStem(product, traits) {
    const color = normalizeForStem(traits.color);
    if (!color) return "";
    const name = normalizeForStem(product.name);
    if (!name.includes(color)) return "";
    let stem = name.split(color).join(" ");
    const storage = String(traits.storage || "").trim();
    if (storage) {
      stem = stem.replace(new RegExp("\\b" + storage + "\\s*(gb|tb)?\\b", "g"), " ");
    }
    stem = stem.replace(/\s+/g, " ").trim();
    return stem.length >= 8 ? stem : "";
  }

  function variantGroupKey(product) {
    if(product.used)return "";
    const reg = filtersRegistryFor(product);
    if (!reg) return "";
    const traits = reg.getTraits(product) || {};
    const stem = variantStem(product, traits);
    if (!stem) return "";
    const rest = reg.facets
      .filter((f) => f.id !== "color" && f.id !== "storage")
      .map((f) => f.id + "=" + (traits[f.id] ?? ""))
      .join("|");
    return [
      product.category,
      stem,
      rest,
      "c=" + (product.country || ""),
      "w=" + (product.warehouse || ""),
      "p=" + (product.preorder ? 1 : 0),
      "g=" + warrantyKindFor(product),
    ].join("|");
  }

  /**
   * Складывает список товаров в «карточки»: либо одиночный товар, либо
   * группа вариантов. Порядок исходного списка сохраняется — он уже
   * отсортирован, и первым в группе оказывается самый дешёвый вариант.
   */
  function buildCardList(items) {
    const groups = new Map();
    const order = [];

    for (const product of items) {
      const key = variantGroupKey(product);
      const reg = key ? filtersRegistryFor(product) : null;
      if (!key || !reg) {
        order.push({ kind: "single", product });
        continue;
      }
      const traits = reg.getTraits(product) || {};
      const pair = (traits.color || "") + "\u0000" + (traits.storage || "");
      let group = groups.get(key);
      if (!group) {
        group = { kind: "group", key, reg, variants: [], seen: new Set() };
        groups.set(key, group);
        order.push(group);
      }
      if (group.seen.has(pair)) {
        // Такой цвет с такой памятью в группе уже есть — не прячем товар,
        // а показываем его отдельной карточкой, как было до редизайна.
        order.push({ kind: "single", product });
        continue;
      }
      group.seen.add(pair);
      group.variants.push({ product, traits });
    }

    // Группа из одного варианта — обычная карточка без переключателей.
    return order.map((entry) => {
      if (entry.kind === "group" && entry.variants.length < 2) {
        return { kind: "single", product: entry.variants[0].product };
      }
      return entry;
    });
  }

  function selectedVariantOf(group) {
    const chosenId = variantChoice[group.key];
    if (chosenId) {
      const hit = group.variants.find((v) => idsLookEqual(v.product.id, chosenId));
      if (hit) return hit;
    }
    return group.variants[0];
  }

  /** Уникальные значения одной характеристики в порядке появления. */
  function variantValues(group, facetId) {
    const seen = new Set();
    const out = [];
    for (const v of group.variants) {
      const value = String(v.traits[facetId] || "").trim();
      if (!value || seen.has(value)) continue;
      seen.add(value);
      out.push(value);
    }
    return out;
  }

  /**
   * Куда переключиться при клике: ищем вариант с новым значением и, по
   * возможности, с тем же вторым параметром. Если такой пары нет — берём
   * первый (он же самый дешёвый) вариант с новым значением.
   */
  function findVariant(group, facetId, value, keepFacetId, keepValue) {
    const sameBoth = group.variants.find(
      (v) =>
        String(v.traits[facetId] || "") === value &&
        String(v.traits[keepFacetId] || "") === keepValue
    );
    if (sameBoth) return sameBoth;
    return group.variants.find((v) => String(v.traits[facetId] || "") === value) || null;
  }

  function variantChipsHtml(group, selected) {
    const rows = [];
    const facetLabel = (id) => group.reg.facets.find((f) => f.id === id)?.label || "";
    const format = (id, value) =>
      typeof group.reg.formatValue === "function" ? group.reg.formatValue(id, value) : value;

    for (const facetId of ["color", "storage"]) {
      const values = variantValues(group, facetId);
      if (values.length < 2) continue;
      const current = String(selected.traits[facetId] || "");
      const chips = values
        .map((value) => {
          const target = findVariant(
            group,
            facetId,
            value,
            facetId === "color" ? "storage" : "color",
            String(selected.traits[facetId === "color" ? "storage" : "color"] || "")
          );
          if (!target) return "";
          const on = value === current;
          return `<button type="button" class="price-card__variant${on ? " is-active" : ""}" data-action="variant" data-group="${escapeHtml(
            group.key
          )}" data-id="${escapeHtml(target.product.id)}" aria-pressed="${on ? "true" : "false"}" title="${escapeHtml(
            facetLabel(facetId) + ": " + format(facetId, value)
          )}">${escapeHtml(format(facetId, value))}</button>`;
        })
        .join("");
      if (chips) rows.push(`<div class="price-card__variants">${chips}</div>`);
    }
    return rows.join("");
  }

  /*
   * Сетка рисуется порциями.
   *
   * Было: innerHTML сразу на все отфильтрованные позиции — при «Все категории»
   * это под восемьсот карточек за один заход, и первый экран ждал, пока браузер
   * соберёт весь список. Стало: первая порция 24 карточки, дальше по кнопке.
   * Порция сбрасывается, когда меняется выборка (поиск, категория, фильтры) —
   * иначе после нового запроса остался бы старый «показать ещё».
   */
  const GRID_CHUNK = 24;
  let gridLimit = GRID_CHUNK;
  let gridSignature = "";
  let gridAnimateFrom = 0;

  /** Отпечаток текущей выборки: длина плюс края списка. */
  function filteredSignature(items) {
    if (!items.length) return "0";
    return items.length + "|" + items[0].id + "|" + items[items.length - 1].id;
  }

  /**
   * Колонка фильтров слева включается только когда фильтры реально есть.
   * Без этого в сетке остался бы пустой первый столбец, а на телефоне
   * подбор уехал бы вбок вместо привычного положения над списком.
   */
  function syncFiltersColumn() {
    const layout = document.querySelector(".shop-layout");
    if (!layout) return;
    const on =
      !!els.filtersRoot && !els.filtersRoot.hidden && !isMobileFiltersView();
    layout.classList.toggle("shop-layout--with-filters", on);
  }

  function renderGrid() {
    if (!els.grid) return;
    renderCategoryFilters();
    syncFiltersColumn();
    const selectedCategory = els.category?.value || "all";
    currentPlan = prepareQueryPlan((els.search?.value || "").trim());
    const filtered = getFiltered();
    const groups = applySortMode(sortGroups(groupBySection(filtered), selectedCategory), filtered);
    renderCategoryNav(filtered.length);
    writeUrlState();

    if (!groups.length && conditionMode==="used" && (usedLoading||usedFailed)){
      els.grid.replaceChildren();return;
    }
    if (!groups.length) {
      if (conditionMode!=="used" && catalogLoadState !== "ready" && !hasActiveShopQuery()) {
        els.grid.innerHTML = renderGridLoadingHtml();
        return;
      }
      els.grid.innerHTML = `<p class="price-grid-empty">${escapeHtml(T("shop.nothing_found", "Ничего не найдено. Попробуйте другой запрос."))}</p>`;
      return;
    }

    const signature = filteredSignature(filtered);
    if (signature !== gridSignature) {
      gridSignature = signature;
      gridLimit = GRID_CHUNK;
      gridAnimateFrom = 0;
    }

    // Раскладываем группы в порцию: заголовок раздела попадает в вёрстку
    // только если под ним есть хотя бы одна карточка этой порции.
    let shown = 0;
    let animIndex = 0;
    let totalCards = 0;
    const parts = [];
    const cardsBySection = groups.map(({ section, items }) => {
      const cards = buildCardList(items);
      totalCards += cards.length;
      return { section, cards };
    });

    for (const { section, cards } of cardsBySection) {
      if (shown >= gridLimit) break;
      const slice = cards.slice(0, gridLimit - shown);
      if (!slice.length) continue;
      if (section) {
        parts.push(
          `<header class="price-section-head"><h2 class="price-section-title">${escapeHtml(I18N.section(section))}</h2></header>`
        );
      }
      for (const card of slice) {
        let html;
        if (card.kind === "group") {
          const selected = selectedVariantOf(card);
          card.selected = selected;
          html = renderProductCard(selected.product, card);
        } else {
          html = renderProductCard(card.product);
        }
        // Анимируем только то, что появилось в этот заход: при «показать ещё»
        // уже показанные карточки не должны мигать заново.
        if (shown >= gridAnimateFrom) {
          parts.push(
            html.replace(
              '<article class="price-card',
              `<article style="--i:${animIndex++}" class="price-card price-card--enter`
            )
          );
        } else {
          parts.push(html);
        }
        shown += 1;
      }
    }

    const total = totalCards;
    const restHtml =
      shown < total
        ? `<button type="button" class="price-grid-more-btn" data-action="more">${escapeHtml(
            T("shop.show_more", "Показать ещё")
          )} ${Math.min(GRID_CHUNK, total - shown)} ${escapeHtml(T("shop.of", "из"))} ${total - shown}</button>`
        : "";

    const tailHtml =
      catalogLoadState === "partial"
        ? `<p class="price-grid-more" aria-live="polite">${escapeHtml(T("shop.loading_more", "Загружаем остальные позиции…"))}</p>`
        : "";

    els.grid.innerHTML = parts.join("") + restHtml + tailHtml;
    // Показанное уже «появилось»: при следующей перерисовке того же списка (клик «Выбрать» — toggleCart,
    // допгарантия, смена цвета) карточки не проявляются заново. Раньше gridAnimateFrom менялся только
    // в «Показать ещё», и каждый клик в корзину гасил и проявлял ВСЮ сетку — страница «моргала, как будто
    // обновляется» (владелец 30.10.2026). Новый фильтр или поиск сбрасывают его в 0 выше — там анимация нужна.
    gridAnimateFrom = shown;

    // Переключение цвета или памяти внутри карточки: запоминаем выбор и
    // перерисовываем сетку. Порция и позиция прокрутки не меняются, потому
    // что высота карточки от выбора не зависит.
    els.grid.querySelectorAll("[data-action=variant]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.group;
        const id = btn.dataset.id;
        if (!key || !id) return;
        variantChoice[key] = id;
        gridAnimateFrom = gridLimit;
        renderGrid();
      });
    });

    const moreBtn = els.grid.querySelector("[data-action=more]");
    if (moreBtn) {
      moreBtn.addEventListener("click", () => {
        gridAnimateFrom = gridLimit;
        gridLimit += GRID_CHUNK;
        renderGrid();
      });
    }

    els.grid.querySelectorAll("[data-action=toggle]").forEach((btn) => {
      btn.addEventListener("click", () => toggleCart(btn.dataset.id));
    });
    els.grid.querySelectorAll("[data-action=extra-warranty]").forEach((btn) => {
      btn.addEventListener("click", () => toggleExtraWarranty(btn.dataset.id));
    });
    els.grid.querySelectorAll("[data-action=warranty]").forEach((btn) => {
      btn.addEventListener("click", () => showWarrantyInfo(btn.dataset.id));
    });
  }

  /** Включает/выключает допгарантию у позиции, уже лежащей в корзине. */
  function toggleExtraWarranty(id) {
    const entry = cart.find((c) => idsLookEqual(c.id, id));
    if (!entry) return;
    entry.extraWarranty = !entry.extraWarranty;
    saveCart();
    renderCart();
    renderGrid();
  }

  function toggleCart(id) {
    const product = productById(id);
    const idx = getCartIndexByProductId(id);
    if(idx<0 && (!product||!product.price))return;
    const added = idx < 0;
    if (added) cart.push(product.used?window.IronUsedModel.cartLine(product):product);
    else removeCartByProductId(id);
    saveCart();
    renderCart();
    renderGrid();
    if (isMobileShop()) {
      if (added) pulseMobileCartBar();
      else if (!cart.length) els.cartPanel?.classList.remove("is-open");
    } else {
      els.cartPanel?.classList.add("is-open");
    }
  }

  function renderCart() {
    setTimeout(() => window.IRON_CART_PRICE?.update(cart), 0);
    const count = cart.length;
    // Допгарантия — отдельная услуга, но платит клиент одной суммой, поэтому
    // в итог входит наравне с товарами.
    const total = cart.reduce((s, p) => s + p.price + (p.extraWarranty ? EXTRA_WARRANTY_PRICE : 0), 0);

    const totalLabel = count ? formatPrice(total) : "—";
    if (els.cartCount) els.cartCount.textContent = String(count);
    if (els.cartTotal) els.cartTotal.textContent = totalLabel;
    if (els.cartTotalMobile) els.cartTotalMobile.textContent = totalLabel;
    if (els.cartTelegram) els.cartTelegram.disabled = count === 0;
    if (els.cartMax) els.cartMax.disabled = count === 0;
    if (els.cartPaySbp) els.cartPaySbp.disabled = count === 0;
    if (els.cartPayCard) els.cartPayCard.disabled = count === 0;
    renderPayBreakdown(total, count);

    if (!els.cartList) return;
    if (!count) {
      els.cartList.innerHTML = `<li class="cart-empty">${T("cart.empty", "Выберите устройства в прайсе")}</li>`;
      return;
    }

    els.cartList.innerHTML = cart
      .map(
        (p, i) => `
      <li class="cart-item">
        <span class="cart-item__num">${i + 1}</span>
        <div class="cart-item__body">
          <strong>${p.used?"Б/у · ":""}${escapeHtml(I18N.productName(p.name))}</strong>
          <span>${escapeHtml(priceLabelOf(p))}${p.country ? " · " + escapeHtml(I18N.country(p.country)) : ""}${p.warehouse ? " · " + escapeHtml(I18N.quantity(p.warehouse)) : ""}${p.preorder ? " · " + escapeHtml(preorderBadgeText(p)) : ""}</span>
          <span class="cart-quantity"${p.used?" hidden":""}><button type="button" data-qty="-1" data-id="${p.id}" aria-label="Уменьшить количество">−</button><b>${p.orderQty || 1} шт.</b><button type="button" data-qty="1" data-id="${p.id}" aria-label="Увеличить количество">+</button></span>
          ${p.extraWarranty ? `<span class="cart-item__warranty">${escapeHtml(T("cart.extra_warranty_item", `🛡 + гарантия 1 год — ${formatPrice(EXTRA_WARRANTY_PRICE)}`, { price: formatPrice(EXTRA_WARRANTY_PRICE) }))}</span>` : ""}
        </div>
        <button type="button" class="cart-item__remove" data-id="${p.id}" aria-label="${escapeHtml(T("cart.remove", "Убрать"))}">×</button>
      </li>`
      )
      .join("");

    els.cartList.querySelectorAll("[data-qty]").forEach((btn) => btn.addEventListener("click", () => {
      const item = cart.find((p) => p.id === btn.dataset.id);
      if (!item || item.бу) return; item.orderQty = Math.max(1, Math.min(99, (Number(item.orderQty) || 1) + Number(btn.dataset.qty)));
      saveCart(); renderCart();
    }));

    els.cartList.querySelectorAll(".cart-item__remove").forEach((btn) => {
      btn.addEventListener("click", () => toggleCart(btn.dataset.id));
    });
  }

  function openTelegramOrder() {
    if (!cart.length || !window.IRON_ORDER) return;
    window.IRON_ORDER.openTelegramOrder(cart);
  }

  function openMaxOrder() {
    if (!cart.length || !window.IRON_ORDER) return;
    window.IRON_ORDER.openMaxOrder(cart);
  }

  // Онлайн-оплата. Клиент НЕ знает, чей платёжный шлюз стоит за функцией:
  // уходим навигацией верхнего уровня на payApiUrl со списком id товаров, а
  // сумму считает функция по прайсу. Поэтому смена провайдера (Яндекс Пэй →
  // Альфа-Банк, 11.09.2026) здесь не меняет ни строчки, кроме имени ключа —
  // и имя намеренно нейтральное, чтобы третья смена прошла вообще без правок.
  function payBase() {
    return String((window.IRON_CONFIG || {}).payApiUrl || "").trim();
  }

  function revealPayButton() {
    if (!payBase()) return;
    if (els.cartPaySbp) els.cartPaySbp.hidden = false;
    if (els.cartPayCard) els.cartPayCard.hidden = false;
  }

  /**
   * Разбивка суммы под корзиной: цена товаров и сколько к ней добавит онлайн-оплата.
   * Цифры здесь — предварительные: окончательную сумму считает облачная функция по
   * тому же файлу ставок (/data/pay-rates.json), потому что цену из браузера принимать
   * нельзя. Расхождения быть не должно — формула и файл одни и те же.
   */
  /**
   * Доступна ли прямая оплата по СБП. Спрашиваем у функции один раз за визит.
   *
   * Пока её нет, отдельной кнопки «по СБП» быть НЕ ДОЛЖНО: без прямой ссылки
   * человек попадает на общую страницу банка, где рядом с СБП лежат карта и
   * Pay-сервисы, а сумма заказа посчитана по карточной ставке. Показывать при
   * этом кнопку с меньшей суммой — значит обещать цену, которой не будет.
   * (Поймано владельцем 18.09.2026: по кнопке СБП за 174 900 ₽ в банке
   * открывалось 175 450 ₽.)
   */
  let режимыОплаты = null;
  function загрузитьРежимы() {
    if (режимыОплаты) return Promise.resolve(режимыОплаты);
    const base = payBase();
    if (!base) return Promise.resolve({ sbp_direct: false });
    return fetch(base + (base.includes("?") ? "&" : "?") + "action=modes", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => (режимыОплаты = d || { sbp_direct: false }))
      // Не достучались — считаем, что прямого СБП нет: одна честная кнопка
      // лучше двух, из которых одна врёт про цену.
      .catch(() => ({ sbp_direct: false }));
  }

  function renderPayBreakdown(total, count) {
    if (window.IRON_CART_PRICE) return;
    const box = els.cartPayBreakdown;
    if (!box || !window.IRON_PAY) return;
    if (!payBase() || !count) {
      box.hidden = true;
      return;
    }
    Promise.all([window.IRON_PAY.load(), загрузитьРежимы()]).then(([rates, modes]) => {
      const b = window.IRON_PAY.breakdown(total, rates);
      const f = window.IRON_PAY.формат;
      box.hidden = false;
      if (!modes.sbp_direct) {
        // Одна кнопка и одна сумма: способ человек выберет уже на странице банка.
        box.innerHTML =
          `<div class="cart-pay-breakdown__row"><span>Наличными при самовывозе</span><span>${f(total)}</span></div>` +
          `<div class="cart-pay-breakdown__row"><span>Онлайн: картой, СБП, Alfa Pay, SberPay, T-Pay</span><span>${f(b.способы.карта.итог)}</span></div>` +
          `<div class="cart-pay-breakdown__note">Наличными — забронируйте в Telegram или MAX. В сумму онлайн-оплаты включены налог и комиссия банка; способ выберете на странице банка.</div>`;
        if (els.cartPaySbp) els.cartPaySbp.hidden = true;
        if (els.cartPayCard) {
          els.cartPayCard.hidden = false;
          els.cartPayCard.textContent = `Оплатить онлайн · ${f(b.способы.карта.итог)}`;
        }
        return;
      }
      // Первая строка — цена прайса. Она не «просто товары», а цена при расчёте
      // наличными на месте: онлайн-оплата дороже на налог и комиссию, и человек
      // должен понимать, откуда разница, не дочитывая мелкий шрифт.
      box.innerHTML =
        `<div class="cart-pay-breakdown__row"><span>Наличными при самовывозе</span><span>${f(total)}</span></div>` +
        `<div class="cart-pay-breakdown__row"><span>По СБП</span><span>${f(b.способы.сбп.итог)}</span></div>` +
        `<div class="cart-pay-breakdown__row"><span>Картой, Alfa Pay, SberPay, Mir Pay, T-Pay</span><span>${f(b.способы.карта.итог)}</span></div>` +
        `<div class="cart-pay-breakdown__note">Наличными — забронируйте в Telegram или MAX. В онлайн-суммы включены налог и комиссия банка, по СБП она ниже.</div>`;
      if (els.cartPaySbp) {
        els.cartPaySbp.hidden = false;
        els.cartPaySbp.textContent = `Оплатить по СБП · ${f(b.способы.сбп.итог)}`;
      }
      if (els.cartPayCard) {
        els.cartPayCard.hidden = false;
        els.cartPayCard.textContent = `Оплатить картой · ${f(b.способы.карта.итог)}`;
      }
    }).catch(() => { box.hidden = true; });
  }

  /**
   * Кнопки оплаты ведут не в банк, а на страницу оформления: сначала нужно
   * узнать, кому и куда везти. Добавлено 15.09.2026 — раньше из корзины уходили
   * прямо на платёжную страницу, и о покупателе не оставалось ни телефона, ни
   * адреса, а без телефона СДЭК не оформляет накладную.
   */
  function openPayment(method) {
    if (!payBase() || !cart.length || cart.some(item=>item.бу)) return;
    window.location.assign("oformlenie.html?method=" + encodeURIComponent(method === "sbp" ? "sbp" : "card"));
  }

  function loadCart() {
    try {
      const raw = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
      const normalized = normalizeStoredCart(raw);
      localStorage.setItem(CART_KEY, JSON.stringify(normalized));
      return normalized;
    } catch {
      return [];
    }
  }

  function saveCart() {
    const normalized = normalizeStoredCart(cart);
    cart = normalized;
    localStorage.setItem(CART_KEY, JSON.stringify(normalized));
  }

  function withProductIdQueryParam(url, productId) {
    const safeUrl = String(url || "").trim();
    const safeId = String(productId || "").trim();
    if (!safeUrl || !safeId) return safeUrl;
    return safeUrl + (safeUrl.includes("?") ? "&" : "?") + `${CART_PRODUCT_ID_QUERY_PARAM}=${encodeURIComponent(safeId)}`;
  }

  function normalizeStoredCart(rawCart) {
    const input = Array.isArray(rawCart) ? rawCart : rawCart?.items;
    if (!Array.isArray(input)) return [];
    const out = [];
    for (const item of input) {
      if (!item || typeof item !== "object") continue;
      const id = String(item.id || "").trim();
      if (!id) continue;
      if(item.бу || id.startsWith("used-")){
        if(item.used===true && /^[a-zA-Z0-9_-]{1,64}$/.test(item.бу) && id==="used-"+item.бу && parsePrice(item.price)>0)
          out.push({id,бу:item.бу,used:true,name:String(item.name||""),price:parsePrice(item.price),priceLabel:formatPrice(parsePrice(item.price)),country:"",warehouse:"",orderQty:1});
        continue;
      }
      const name = String(item.name || "").trim();
      const country = String(item.country || "").trim();
      const warehouse = String(item.warehouse || "").trim();
      const price = parsePrice(item.price) || parsePrice(item.priceLabel);
      out.push({
        id,
        name,
        country,
        warehouse,
        price,
        priceLabel: formatPrice(price),
        // Признак «под заказ» восстанавливаем из метки склада, а не из
        // сохранённого поля: корзина живёт в localStorage и могла быть
        // записана версией сайта, которая про него ещё не знала.
        preorder: PREORDER_WAREHOUSE_RE.test(warehouse),
        // Срок — как сохранён; у старой корзины его нет, тогда бейдж возьмёт
        // запасной «1–2 дня» (для S4 — см. preorderBadgeText, там по складу).
        eta: String(item.eta || "").trim(),
        // А вот допгарантию восстановить неоткуда — это выбор человека,
        // поэтому читаем сохранённый флаг как есть.
        extraWarranty: item.extraWarranty === true,
        orderQty: Math.max(1, Math.min(99, Math.trunc(Number(item.orderQty) || 1))),
        ...(item.offerToken ? { offerToken: String(item.offerToken), retailPrice: item.retailPrice } : {}),
      });
    }
    return dedupeCartById(out);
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
    if (!leftId || !rightId) return false;
    if (leftId === rightId) return true;
    if(String(leftId).startsWith("used-")||String(rightId).startsWith("used-"))return false;
    const leftNorm = normalizeCartIdForCompare(leftId);
    const rightNorm = normalizeCartIdForCompare(rightId);
    if (!leftNorm || !rightNorm) return false;
    return leftNorm === rightNorm;
  }

  function getCartIndexByProductId(productId) {
    if (!productId) return -1;
    return cart.findIndex((item) => idsLookEqual(item?.id, productId));
  }

  function removeCartByProductId(productId) {
    if (!productId) return;
    cart = cart.filter((item) => !idsLookEqual(item?.id, productId));
  }

  function slugify(s) {
    return s.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, "-").slice(0, 80);
  }

  function slugifyWithSuffix(prefix, suffix) {
    const normalize = (value) =>
      String(value || "")
        .toLowerCase()
        .replace(/[^a-z0-9а-яё]+/gi, "-")
        .replace(/^-+|-+$/g,"");

    const safePrefix = normalize(prefix);
    const safeSuffix = normalize(suffix);
    if (!safeSuffix) return safePrefix.slice(0, 80);

    const maxPrefixLen = 80 - safeSuffix.length - 1;
    if (maxPrefixLen <= 0) return safeSuffix.slice(-80);

    const trimmedPrefix = safePrefix.slice(0, maxPrefixLen).replace(/-+$/g,"");
    return trimmedPrefix ? `${trimmedPrefix}-${safeSuffix}` : safeSuffix;
  }

  function buildIphoneDetailFallbackUrl(product) {
    const byName = slugify(product.name || "");
    if (byName) return `${I18N.isEn ? "/en" : ""}/hybrid-products/${byName}.html`;

    const priceSuffix = parsePrice(product.price) || parsePrice(product.priceLabel);
    const byWarehouseAndPrice = slugifyWithSuffix(
      `${product.name || ""}${product.warehouse || ""}`,
      priceSuffix
    );
    return byWarehouseAndPrice ? `${I18N.isEn ? "/en" : ""}/hybrid-products/iphone/${byWarehouseAndPrice}.html` : "";
  }

  function buildMacbookDetailFallbackUrl(product) {
    const priceSuffix = parsePrice(product.price) || parsePrice(product.priceLabel);
    const byWarehouseAndPrice = slugifyWithSuffix(
      `${product.name || ""}${product.warehouse || ""}`,
      priceSuffix
    );
    return byWarehouseAndPrice ? `${I18N.isEn ? "/en" : ""}/hybrid-products/macbook/${byWarehouseAndPrice}.html` : "";
  }

  function buildIpadDetailFallbackUrl(product) {
    const priceSuffix = parsePrice(product.price) || parsePrice(product.priceLabel);
    const byWarehouseAndPrice = slugifyWithSuffix(
      `${product.name || ""}${product.warehouse || ""}`,
      priceSuffix
    );
    return byWarehouseAndPrice ? `${I18N.isEn ? "/en" : ""}/hybrid-products/ipad/${byWarehouseAndPrice}.html` : "";
  }

  function buildWatchDetailFallbackUrl(product) {
    const priceSuffix = parsePrice(product.price) || parsePrice(product.priceLabel);
    const byWarehouseAndPrice = slugifyWithSuffix(
      `${product.name || ""}${product.warehouse || ""}`,
      priceSuffix
    );
    return byWarehouseAndPrice ? `${I18N.isEn ? "/en" : ""}/hybrid-products/watch/${byWarehouseAndPrice}.html` : "";
  }

  function buildAirpodsDetailFallbackUrl(product) {
    const priceSuffix = parsePrice(product.price) || parsePrice(product.priceLabel);
    const byWarehouseAndPrice = slugifyWithSuffix(
      `${product.name || ""}${product.warehouse || ""}`,
      priceSuffix
    );
    return byWarehouseAndPrice ? `${I18N.isEn ? "/en" : ""}/hybrid-products/airpods/${byWarehouseAndPrice}.html` : "";
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Сначала словарь, потом каталог: подписи нужны уже при первой отрисовке.
  // На русской версии load() не делает ни одного запроса и резолвится сразу,
  // поэтому лишней задержки там не появляется.
  I18N.load("/data/i18n/shop.en.json").then(init);
})();
