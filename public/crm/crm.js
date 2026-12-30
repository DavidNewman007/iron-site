/* IRON CRM — оболочка над «Листом заказов» (план 93, §11.8–11.13).
 *
 * Доступ. Страница не хранит данных и секретов. Человек входит через Google, получает
 * токен на Google-таблицы, и все чтения и записи идут напрямую в Sheets API ЕГО токеном.
 * Права проверяет сам Google: нет доступа к файлу базы — 403, только просмотр — запись
 * отклоняется. Убрали человека из доступа к таблице — следующий запрос не пройдёт.
 *
 * Уведомления. Запись через API не запускает onEdit, а на нём держится всё живое:
 * сообщение клиенту о статусе, итоговый отчёт и его правка при изменении работ и суммы,
 * уведомление мастеру, Google Контакты, «История статусов», напоминание об отзыве.
 * Поэтому после записи оболочка зовёт «дверь» (Apps Script, CrmDoor.js): та прогоняет
 * каждую изменённую клетку через те же обработчики, что и правка руками.
 * Пока двери не заданы (CFG.doors пуст), поля, от которых зависят сообщения,
 * меняются в таблице по кнопке «↗» — иначе клиенту молча ничего бы не ушло.
 *
 * Выпадающие списки берутся из правил проверки данных самой таблицы: поменяли список в
 * таблице — он поменялся и здесь.
 *
 * ?demo — выдуманные сделки из demo.json, без входа и без записи в таблицу.
 */
(() => {
  "use strict";

  const CFG = {
    clientId: "837579026697-5h9pa4mphpd2s48tmglu4vg62qh0n57l.apps.googleusercontent.com",
    scope: "openid email https://www.googleapis.com/auth/spreadsheets",
    sheetId: "1ik-UGHVgJgzrWVmdjBWSlHz1qv5jh8xHRkDMgd-buA8",
    sheet: "Лист заказов",
    lastCol: "AT", // AS — получатели; AT — своё устройство/оценка внутреннего ремонта; AR — «Услуги: данные»; AQ — «Напоминание: стоп»; // AP — результат автоматического подбора; // AO «Напоминание: данные» (08.11.2026); // AM–AN «Предоплата» (24.10.2026, v77); AL «Залог: выкупить до» (22.10.2026, v73); AK «Трейд-ин» (17.10.2026, v71); AJ «Оплата» (09.10.2026, v62); AH–AI «На связи» (03.10.2026); до этого — AG
    // Двери — один и тот же CrmDoor.js, развёрнутый из-под двух аккаунтов, потому что
    // onEdit-триггеры разнесены (владелец, 25.09.2026): рабочий ironsapple держит только
    // Google Контакты, дату выдачи и «Историю статусов» (onEditTrigger), личный — всё
    // остальное (сообщения клиенту, отчёт, мастер). Каждая дверь исполняет только свои
    // триггеры. Порядок — doorOrder(): с v44 (03.10.2026) личная первой, чтобы сообщение клиенту не
    // ждало ~45 с Google-контакта; рабочая первой — только для отчёта (L) и отзыва (J), им нужна дата
    // выдачи. Раньше было «всегда рабочая, потом личная».
    doors: [
      "https://script.google.com/macros/s/AKfycbwHC5_EA-wndVqLcRW0ehkZ_r56Hcji1cqmwGgfCF7vY7a13_35T4ckh5n6YE-GoXO7/exec", // ironsapple, @123 (CRM v99; выкладывается `clasp -u ironsapple`)
      "https://script.google.com/macros/s/AKfycbyOtzn7cQARc_H9heNEvukPwMhsOapCMc8BNNLi1IBZ9zLABBpb2wJvePbHnpQLPKbr/exec", // личный, @123 (CRM v99)
    ],
    newStatus: "Принят на диагностику",
    // Заказы бота для «Продажи» (план 93 §11.17): бот пишет их в D1 с 26.09.2026.
    botOrders: "https://order-bot.4489530.workers.dev/crm/orders",
    // Товары для «Продажи» (v47): каталог новых и б/у из бота; «продано» для б/у после оформления.
    botGoods: "https://order-bot.4489530.workers.dev/crm/goods",
    botUsedSold: "https://order-bot.4489530.workers.dev/crm/used/sold",
    botSupplier: "https://order-bot.4489530.workers.dev/crm/supplier", // запрос поставщику (v51)
    botAuth: "https://order-bot.4489530.workers.dev/crm/auth", // долгий вход (v51)
    siteOrdersSheet: "заказы с сайта",
    reportValue: "Ok",
    // Склад запчастей Витали (v31, 02.10.2026): остатки — колонка I листа «Запчасти Витали»,
    // журнал — «Запчасти — движение». publicUrl — публичная таблица для Витали (только остатки).
    stock: { sheet: "Запчасти Витали", gid: 1838809765, ledger: "Запчасти — движение", supplier: "Виталя Ростов", publicUrl: "https://docs.google.com/spreadsheets/d/1r7nxyCG4dcAmMqFKQ_xP2Ry5bR7iCyPh7CXfwSNLRmw/edit",
      own: "Склад — свои позиции", ownGid: 1960400593 }, // v33: всё, что добавлено руками (свои варианты Витали, другие поставщики, доноры)
  };

  // Колонки «Листа заказов» (0 = A). Сверено с шапкой листа 25.09.2026.
  const C = { num: 0, date: 1, name: 2, phone: 3, device: 4, issue: 5, work: 6, status: 7, issued: 8,
    review: 9, report: 11, comment: 12, warranty: 13, parts: 14, master: 15, total: 16, labor: 17,
    partCost: 18, extra: 19, partFrom: 20, source: 21,
    discount: 22, // W «Скидка» — «500 ₽» или «10%»; Q «Итого» уже со скидкой (28.09.2026)
    // Добавлены 25.09.2026 (план 93 §11.3): K «Пароль», AC–AF — тип сделки и её данные.
    pass: 10, type: 28, imei: 29, buyback: 30, linked: 31,
    group: 32, // AG — «Группа»: № первого заказа, если устройств у клиента несколько (26.09.2026)
    // AH–AI «На связи» (03.10.2026, план 93 §11.38): телефон клиента в ремонте — уведомления
    // уходят этому человеку, а заказ остаётся за клиентом (C/D). Логика — ContactPerson.js.
    contactName: 33, contactPhone: 34,
    gcontact: 23, // X «Google Contact ID» — пишет оболочка, если контакт заведён заранее (v45)
    payment: 35, // AJ «Оплата» (v62, 09.10.2026): наличные / перевод / карта или QR / счёт на организацию
    tradein: 36, // AK «Трейд-ин» (v71, 17.10.2026): сданные в зачёт устройства продажи, по строке на устройство
    pawnUntil: 37, // AL «Залог: выкупить до» (v73, 22.10.2026) — дата, до которой клиент выкупает устройство
    prepay: 38, prepayKind: 39, reminder: 40, reminderRun: 41, reminderStop: 42, serviceMeta: 43, notify: 44, internalMeta: 45 }; // AR — сохранённые суммы услуг и связи деталей;  AM «Предоплата, ₽», AN «Предоплата: частичная / полная» (v77, 24.10.2026)
  const LETTER = i => { let s = ""; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

  // Все поля карточки.
  //  door   — на поле висит реакция onEdit (сообщение клиенту, правка уже отправленного отчёта,
  //           мастер, контакт): без двери правится только в таблице, иначе реакция молча пропадёт.
  //           Список сверен с onEditTelegramTrigger (relevantColumns), onEditTrigger и
  //           onEditMasterNotifierTrigger 25.09.2026.
  //  notify — правка отправляет НОВОЕ сообщение (статус, отчёт, отзыв, мастер).
  //  entered — пишется как «набрано руками» (даты), остальное — как есть.
  //  spell  — проверка правописания браузера (подчёркивание, исправление правой кнопкой).
  //  free   — у колонки в таблице есть список, но пишут и своё: подсказки + свободный ввод.
  //  calc   — в клетке формула таблицы: показываем, но не пишем (запись стёрла бы формулу).
  const F = {
    [C.date]: { label: "Дата приёма", entered: true },
    [C.name]: { label: "Имя клиента", door: true },
    [C.phone]: { label: "Телефон(ы)", door: true, tel: true },
    [C.device]: { label: "Устройство", door: true },
    [C.issue]: { label: "Неисправность / с чем пришёл", area: true, door: true, spell: true },
    [C.work]: { label: "Выполненные работы", area: true, door: true, spell: true },
    [C.status]: { label: "Статус", door: true, notify: true },
    [C.issued]: { label: "Дата выдачи", entered: true, door: true },
    [C.review]: { label: "Напомнить об отзыве", door: true, notify: true },
    [C.report]: { label: "Отчёт клиенту", door: true, notify: true },
    [C.comment]: { label: "Комментарии", area: true, spell: true },
    [C.warranty]: { label: "Гарантия", door: true, spell: true },
    [C.parts]: { label: "Запчасти", door: true, spell: true, free: true },
    [C.master]: { label: "Мастер", door: true, notify: true },
    [C.total]: { label: "Итого, ₽ (платит клиент)", num: true, door: true },
    // R = Q − S − T — формула таблицы. До 26.09.2026 поле было редактируемым: число из
    // оболочки молча затирало формулу (так в истории 137 строк с R, вписанной руками).
    [C.labor]: { label: "Чистая работа, ₽", num: true, calc: true },
    [C.partCost]: { label: "Запчасть (закуп), ₽", num: true, free: true },
    [C.extra]: { label: "Сторонний мастер / расходы, ₽", num: true },
    [C.partFrom]: { label: "Откуда запчасть" },
    [C.source]: { label: "Источник клиента" },
    // Без door: сама правка ничего не шлёт. Отправить на новый номер — кнопкой «Отправить статус ещё раз».
    [C.contactName]: { label: "Имя того, кто на связи", door: true },
    [C.contactPhone]: { label: "Телефон того, кто на связи", door: true, tel: true },
    [C.pass]: { label: "Пароль устройства 🔑", area: true },
    [C.type]: { label: "Тип сделки", door: true },
    [C.imei]: { label: "IMEI / S\\N", door: true }, // AD1 в таблице — «IMEI / S\N» (28.09.2026)
    [C.buyback]: { label: "Выкуп / зачёт, ₽", num: true, door: true },
    [C.linked]: { label: "Связанная сделка №" },
    [C.group]: { label: "Группа" },
    [C.discount]: { label: "Скидка" },
    [C.payment]: { label: "Оплата" },
    [C.tradein]: { label: "Трейд-ин: сданные устройства" },
    [C.pawnUntil]: { label: "Выкупить до", entered: true, door: true },
    [C.prepay]: { label: "Предоплата, ₽", num: true },
    [C.prepayKind]: { label: "Предоплата" },
    [C.reminder]: { label: "Просьба клиента" },
    [C.reminderRun]: { label: "Подбор по напоминанию" },
    [C.reminderStop]: { label: "Остановить автоподбор" },
    [C.notify]: { label: "Получатели уведомлений" },
    [C.internalMeta]: { label: "Внутренний ремонт: данные" },
  };

  // Тип сделки (колонка AC). Пусто = ремонт. Ключи — как в DealTypes.js на стороне таблицы.
  function dealKey(v) {
    const s = norm(v);
    if (s === "напоминание") return "reminder";
    if (s === "внутренний ремонт") return "internal";
    if (!s || s === "ремонт") return "repair";
    if (s.startsWith("выкуп") && s.includes("запчаст")) return "parts";
    if (s.startsWith("выкуп")) return "buyback";
    if (s.includes("trade") || s.includes("трейд")) return "tradein";
    if (s.startsWith("продажа") && s.includes("запчаст")) return "sale_parts"; // v62
    if (s.startsWith("продажа") && (s.includes("б/у") || s.includes("бу"))) return "sale_used";
    if (s.startsWith("продажа")) return "sale_new";
    if (s.startsWith("залог")) return "pawn"; // v73
    return "other";
  }
  // Подписи полей по типу: одна и та же колонка значит разное в ремонте, выкупе и продаже.
  // Пересмотрено 26.09.2026 по замечанию владельца: в продаже стояли ремонтные подписи.
  const LABELS = {
    repair:   { [C.device]: "Устройство", [C.imei]: "IMEI / S\\N (по желанию)", [C.issue]: "Неисправность / с чем пришёл", [C.work]: "Выполненные работы",
                [C.total]: "Итого, ₽ (платит клиент)", [C.date]: "Дата приёма", [C.issued]: "Дата выдачи" },
    buyback:  { [C.device]: "Что выкупаем", [C.issue]: "Дефекты", [C.work]: "Состояние и комплект (уйдёт клиенту в отчёте)",
                [C.buyback]: "Сумма выкупа (платим клиенту), ₽", [C.extra]: "Прочие расходы, ₽", [C.date]: "Дата обращения", [C.issued]: "Дата выкупа" },
    parts:    { [C.device]: "Что выкупаем на запчасти", [C.issue]: "Неисправности", [C.work]: "Что годится на детали",
                [C.buyback]: "Сумма выкупа (платим клиенту), ₽", [C.extra]: "Прочие расходы, ₽", [C.date]: "Дата обращения", [C.issued]: "Дата выкупа" },
    tradein:  { [C.device]: "Что сдаёт клиент", [C.issue]: "Состояние сданного", [C.work]: "Что выдали взамен (модель, IMEI)", [C.warranty]: "Гарантия на выданное",
                [C.total]: "Доплата клиента, ₽", [C.buyback]: "Зачёт за сданное, ₽", [C.partCost]: "Закупка выданного, ₽", [C.extra]: "Прочие расходы, ₽",
                [C.date]: "Дата обращения", [C.issued]: "Дата обмена" },
    sale_used:{ [C.device]: "Что продаём", [C.issue]: "Примечание", [C.work]: "Подготовка перед продажей", [C.warranty]: "Гарантия магазина",
                [C.total]: "Цена продажи, ₽", [C.partCost]: "Себестоимость, ₽", [C.extra]: "Прочие расходы, ₽", [C.linked]: "Из какой сделки устройство (№ выкупа)",
                [C.pass]: "Пароли для переноса данных 🔑 (код телефона, iCloud — клиенту не уходит)",
                [C.date]: "Дата обращения", [C.issued]: "Дата продажи" },
    sale_new: { [C.device]: "Что продаём", [C.issue]: "Примечание", [C.work]: "Комплектация", [C.warranty]: "Гарантия",
                [C.total]: "Цена продажи, ₽", [C.partCost]: "Закупка, ₽", [C.extra]: "Прочие расходы, ₽", [C.date]: "Дата обращения", [C.issued]: "Дата продажи",
                [C.pass]: "Пароли для переноса данных 🔑 (код телефона, iCloud — клиенту не уходит)" },
    // Продажа запчастей (v62, 09.10.2026): запчасти — списком из склада (как в ремонте), E — что продали кратко
    // (заполняется само из выбранного, уходит клиенту в сообщении), Q — цена, S — закупка из списка.
    sale_parts: { [C.device]: "Что продаём (уйдёт клиенту)", [C.issue]: "Примечание", [C.warranty]: "Гарантия",
                [C.total]: "Цена продажи, ₽", [C.partCost]: "Закупка, ₽", [C.extra]: "Прочие расходы, ₽", [C.date]: "Дата обращения", [C.issued]: "Дата продажи" },
    other:    { [C.work]: "Что сделано", [C.total]: "Итого, ₽ (платит клиент)" },
    // Залог (v73): деньги под устройство с правом выкупа. AE — что выдали клиенту, Q — что он вернёт, AL — до когда.
    pawn:     { [C.device]: "Что в залоге", [C.issue]: "Состояние и комплект", [C.buyback]: "Выдали клиенту, ₽",
                [C.total]: "Сумма выкупа, ₽ (вернёт клиент)", [C.pawnUntil]: "Выкупить до", [C.date]: "Дата залога", [C.issued]: "Дата закрытия" },
  };
  // Что по типу сделки вообще не показываем. Мастер в выкупе и продаже не нужен: его
  // назначение шлёт мастеру «Для тебя новый заказ!» — о продаже это сбивает с толку.
  // Пароль — только для устройства, которое остаётся у нас в ремонте.
  const HIDE = {
    repair: [], other: [],
    internal: [C.phone,C.name,C.contactName,C.contactPhone,C.total,C.report,C.review,C.payment,C.discount,C.prepay,C.prepayKind,C.source,C.buyback],
    buyback:  [C.master, C.pass, C.parts, C.partFrom, C.warranty, C.labor, C.total, C.partCost],
    parts:    [C.master, C.pass, C.parts, C.partFrom, C.warranty, C.labor, C.total, C.partCost],
    tradein:  [C.master, C.pass, C.parts, C.partFrom, C.labor],
    // Пароль (K) в продажах — с v72: для переноса данных со сданного телефона на новый (владелец 17.10.2026).
    sale_used:[C.master, C.parts, C.partFrom, C.labor],
    sale_new: [C.master, C.parts, C.partFrom, C.labor, C.linked],
    sale_parts: [C.master, C.pass, C.labor, C.linked, C.imei, C.work, C.buyback],
    pawn:     [C.master, C.pass, C.parts, C.partFrom, C.labor, C.warranty, C.partCost, C.work, C.linked],
  };
  // Поля ОДНОГО устройства — одинаковые у каждого устройства заказа, включая первое
  // (владелец, 26.09.2026: «карточки товаров не идентичны» — у первого цена была в общем
  // блоке «Деньги», у остальных не было гарантии и закупки). Клиент, комментарий, дата,
  // источник и прочие расходы — общие для всех устройств.
  const PER_DEVICE = {
    repair:   [C.device, C.imei, C.issue, C.master, C.pass, C.total],
    internal: [C.device,C.imei,C.issue,C.master,C.pass],
    other:    [C.device, C.imei, C.issue, C.work, C.master, C.pass, C.total],
    buyback:  [C.device, C.imei, C.issue, C.work, C.buyback],
    parts:    [C.device, C.imei, C.issue, C.work, C.buyback],
    tradein:  [C.device, C.imei, C.issue, C.work, C.warranty, C.total, C.buyback, C.partCost],
    sale_used:[C.device, C.imei, C.issue, C.work, C.warranty, C.linked, C.total, C.partCost],
    sale_new: [C.device, C.imei, C.issue, C.work, C.warranty, C.total, C.partCost],
    sale_parts: [C.device, C.issue, C.warranty, C.total, C.partCost],
    pawn:     [C.device, C.imei, C.issue, C.buyback, C.total, C.pawnUntil],
  };
  const AREAS = [C.issue, C.work, C.pass];
  // Раскладка полей устройства: короткие — попарно, тексты — рядом, деньги — в строку.
  function deviceGrid(cols, fieldFn) {
    const text = cols.filter(c => !AREAS.includes(c) && !F[c]?.num), areas = cols.filter(c => AREAS.includes(c)), nums = cols.filter(c => F[c]?.num);
    return (text.length ? `<div class="grid2">${text.map(fieldFn).join("")}</div>` : "") +
      (areas.length ? `<div class="grid2">${areas.map(fieldFn).join("")}</div>` : "") +
      (nums.length ? `<div class="grid4">${nums.map(fieldFn).join("")}</div>` : "");
  }
  const TYPE_UI = {
    reminder: { multi: "", start: "Ищем / ждём поступления" },
    internal: {multi:"",start:"Принят на диагностику"},
    repair:   { multi: "Клиент сдаёт несколько устройств", start: "Принят на диагностику" },
    buyback:  { multi: "Выкупаем несколько устройств", start: "Выкуплен" },
    parts:    { multi: "Выкупаем на запчасти несколько устройств", start: "Выкуплен" },
    tradein:  { multi: "Клиент сдаёт несколько устройств", start: "Обмен оформлен" },
    // Стартовый статус продаж — «Заказ создан» (владелец 26.11.2026): клиент сразу
    // получает состав заказа, скидку и зачёт; «Продан» ставится при выдаче.
    sale_used:{ multi: "Продаём несколько устройств", start: "Заказ создан" },
    sale_new: { multi: "Продаём несколько устройств", start: "Заказ создан" },
    sale_parts:{ multi: "Несколько отдельных продаж", start: "Продан" },
    pawn:     { multi: "В залоге несколько устройств", start: "В залоге" },
    other:    { multi: "Несколько устройств в сделке", start: "Принят на диагностику" },
  };
  // Статусы, уместные для типа (текущий статус строки показывается всегда).
  const DEAL_FINAL = ["выкуплен", "разобран", "обмен оформлен", "продан", "залог", "в залоге"]; // «залог…», «в залоге» — v73
  // «Выполнен» — сразу под «Готов ожидает клиента» (владелец, 03.10.2026). В списке таблицы он
  // 13-й, после пяти отказов, и в оболочке приходилось тянуться вниз мимо них. Порядок в самой
  // таблице не меняем — только здесь; остальные статусы стоят, как стояли.
  function doneAfterReady(list) {
    const out = list.slice(), i = out.findIndex(x => norm(x).startsWith("выполнен"));
    if (i < 0) return out;
    const [done] = out.splice(i, 1), j = out.findIndex(x => norm(x).startsWith("готов"));
    out.splice(j < 0 ? i : j + 1, 0, done);
    return out;
  }
  function statusesFor(dk) {
    if (dk === "reminder") return REM_STAGES;
    const all = doneAfterReady((S.opts[C.status] || []).filter(x => !isSilent(x) && !REM_STAGES.includes(x)));
    const pick = names => all.filter(x => names.some(n => norm(x).startsWith(n)));
    if (dk === "internal") return [...all.filter(x=>!DEAL_FINAL.some(n=>norm(x).startsWith(n))),"Разобран на запчасти"];
    if (dk === "repair") return all.filter(x => !DEAL_FINAL.some(n => norm(x).startsWith(n)));
    if (dk === "buyback") return pick(["на согл", "выкуплен"]);
    if (dk === "parts") return pick(["на согл", "выкуплен", "разобран"]);
    if (dk === "tradein") return pick(["на согл", "ждем предоплату", "обмен оформлен"]);
    if (dk === "sale_used" || dk === "sale_new" || dk === "sale_parts") return pick(["заказ создан", "на согл", "ждем предоплату", "продан"]);
    if (dk === "pawn") return pick(["в залоге", "залог выкуплен", "залог не выкуплен"]);
    return all.filter(x => !norm(x).startsWith("залог") && !norm(x).startsWith("в залоге"));
  }
  const labelFor = (c, key) => LABELS[key]?.[c] || F[c]?.label || "";
  // Меняется ли поле здесь прямо сейчас. С дверью — всё. Без двери — поля без реакций, а
  // поля ремонта (устройство, работы, сумма…) ещё и пока отчёт клиенту не отправлен: их
  // реакция — правка уже отправленного отчёта, а если отчёта нет, реагировать нечему.
  const editable = (c, r) => {
    const f = F[c]; if (!f) return false;
    if (!f.door || CFG.doors.length || DEMO) return true;
    return !f.notify && c !== C.name && c !== C.phone && !!r && !isTrue(cell(r, C.report));
  };

  const FINAL = ["неактуально / отказ", "выполнен", "отказ от ремонта", "ремонт невозможен", "без ремонта", "продан", "разобран", "выкуплен", "обмен оформлен", "закрыт", "залог выкуплен", "залог не выкуплен"];
  // «Закрыт» — архивное закрытие без уведомления клиенту (28.09.2026: 1475 заказов старше
  // двух месяцев закрыты разом). В таблице для простоты просто «Закрыт», в оболочке — с
  // пояснением. Кнопкой в оболочке не ставится; руками в таблице — клиенту ничего не уходит.
  const CLOSED_LABEL = "Закрыт по сроку давности — состояние неизвестно";
  const stLabel = st => norm(st) === "закрыт" ? CLOSED_LABEL : st;
  // «Закрыт без уведомления» — то же тихое закрытие, но руками из карточки (владелец,
  // 28.09.2026). Отдельное значение, чтобы не путать со старыми «по сроку давности».
  // Суммы не требует. В дверь не уходит: у двери закреплена версия кода до 28.09, и она
  // отправила бы клиенту сообщение — статус пишется напрямую, «Историю статусов» оболочка
  // дополняет сама (как это делает onEditTrigger).
  const SILENT = "Закрыт без уведомления";
  const isSilent = st => norm(st).startsWith("закрыт");
  const ORDER = ["принят на диагностику", "ждем предоплату", "заказана запчасть", "готов"];
  const isFinal = s => FINAL.some(f => norm(s).startsWith(f));
  const isReady = s => norm(s).startsWith("готов");
  const statusKind = s => {
    const n = norm(s);
    if (!n) return "new";
    if (n.startsWith("неактуально")) return "stop";
    if (["есть вариант", "сообщили клиенту", "ждем ответа"].includes(n)) return "wait";
    if (n.startsWith("готов")) return "ready";
    if (["выполнен", "продан", "выкуплен", "обмен оформлен", "разобран", "закрыт"].some(x => n.startsWith(x))) return "done";
    if (n.startsWith("отказ") || n.startsWith("ремонт невозможен") || n.startsWith("без ремонта")) return "stop";
    if (n.startsWith("жд") || n.startsWith("заказана")) return "wait";
    return "new";
  };

  const DEMO = new URLSearchParams(location.search).has("demo");
  const S = { token: null, email: "", rows: [], byNum: new Map(), gid: 0, loadedAt: 0, loading: false,
    since: new Map(), hist: new Map(), jr: null, histOpen: null, tab: "all", q: "", limit: 60, dirty: new Map(), error: "", opts: {}, bools: new Set(), draft: null, boolVals: {}, multi: false, extra: [],
    parts: new Map(), svc: null, pp: null, view: null, // parts: ключ карточки → строки запчастей; svc — прайс сайта; pp — окно «работа из прайса»
    stock: null, skDirty: new Map(), skFailed: null, sk: { q: "", grp: "", node: "", ser: "", cls: "", tier: "", src: "", mac: "", only: null, more: false, limit: 150 }, skAdd: null, skSend: new Map(), skSent: null, tins: {} }; // склад Витали (v31); skSend/skSent — брак на возврат (v48); mac — поколение MacBook (v159); more — панель «Ещё фильтры» (v160)
  S.bools.add(C.reminderStop);
  S.listFilters={master:'',device:''};
  const $app = document.getElementById("app");
  const $toast = document.getElementById("toast");

  // ── мелочи ──────────────────────────────────────────────
  function norm(s) { return String(s ?? "").trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " "); }
  function esc(s) { return String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch])); }
  function money(v) { const n = toNum(v); return n == null ? "" : n.toLocaleString("ru-RU") + " ₽"; }
  function toNum(v) { if (v == null || v === "") return null; const n = parseFloat(String(v).replace(/[\s ₽]/g, "").replace(",", ".")); return Number.isFinite(n) ? n : null; }
  function parseDate(v) {
    const s = String(v ?? "").trim(); let m;
    if ((m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/))) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return new Date(y, +m[2] - 1, +m[1]); }
    if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return new Date(+m[1], +m[2] - 1, +m[3]);
    return null;
  }
  function today() { const d = new Date(); return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`; }
  function daysSince(v) { const d = parseDate(v); return d ? Math.floor((Date.now() - d) / 864e5) : null; }
  function digits(s) { return String(s ?? "").replace(/\D/g, ""); }
  const Customer = globalThis.IRON_CUSTOMER_RULES;
  function phones(cell) { return Customer.parse(cell); }
  // Страна по коду номера (владелец 26.11.2026): Абхазия 940/941, Южная Осетия 943 —
  // обычные звонки туда платные, лучше писать в WhatsApp/Telegram. Пометки в карточке:
  // флажок у заголовка «Клиент» (для любых завершённых номеров, включая Россию) и
  // чип-подпись у кнопок WhatsApp/Telegram (только Абхазия/ЮО — это сигнал «не звонить»).
  function countryOf(d) {
    if (!/^7\d{10}$/.test(String(d || ""))) return null;
    const c = String(d).slice(1, 4);
    if (c === "940" || c === "941") return { k: "abkh", n: "Абхазия" };
    if (c === "943") return { k: "osset", n: "Южная Осетия" };
    return { k: "ru", n: "Россия" };
  }
  const COUNTRY_FILE = { ru: "russia", abkh: "abkhazia", osset: "south_ossetia" };
  function countryFlag(d) {
    const co = countryOf(d);
    return `<span class="cflag-wrap"${co ? "" : " hidden"} title="${co ? (co.k === "ru" ? "Россия" : co.n + " — звонки платные, лучше писать в WhatsApp/Telegram") : ""}"><img class="cflag" src="/assets/flags/${co ? COUNTRY_FILE[co.k] : "russia"}.svg" alt=""></span>`;
  }
  function countryChip(d) {
    const co = countryOf(d);
    return co && co.k !== "ru" ? `<span class="btn country-chip cc-${co.k}" title="звонки платные — пишите в WhatsApp или Telegram"><img class="cflag-mini" src="/assets/flags/${COUNTRY_FILE[co.k]}.svg" alt="">${co.n}</span>` : "";
  }
  function paintCflag(slot, cellValue) {
    const co = countryOf(phones(cellValue)[0]?.d);
    slot.hidden = !co;
    if (!co) return;
    slot.title = co.k === "ru" ? "Россия" : co.n + " — звонки платные, лучше писать в WhatsApp/Telegram";
    const img = slot.querySelector("img");
    if (img) img.src = "/assets/flags/" + COUNTRY_FILE[co.k] + ".svg";
  }


  function isTrue(v) { return v === true || ["true", "ok", "да"].includes(norm(v)); }
  function toast(text, action, long) {
    $toast.innerHTML = `<span>${esc(text)}</span>` + (action ? `<button type="button">${esc(action.label)}</button>` : "");
    $toast.hidden = false;
    if (action) $toast.querySelector("button").onclick = () => { $toast.hidden = true; action.run(); };
    clearTimeout(toast.t); toast.t = setTimeout(() => { $toast.hidden = true; }, typeof long === "number" ? long : action || long ? 9000 : 3500);
  }
  function sheetLink(row, col) { return `https://docs.google.com/spreadsheets/d/${CFG.sheetId}/edit#gid=${S.gid}&range=${LETTER(col)}${row}`; }

  // ── вход ────────────────────────────────────────────────
  // Вход помнится на устройстве (владелец, 26.09.2026: «закрыл страницу — приходится входить
  // заново»). Токен Google живёт час; он лежит в localStorage, поэтому закрыть и открыть
  // страницу в течение часа можно без входа. Когда час на исходе, токен обновляется сам на
  // ближайшем нажатии (Google требует для этого действие человека — окно мелькнёт и
  // закроется), а если страница была закрыта дольше — одна кнопка «Продолжить как …» без
  // выбора аккаунта. Раньше токен лежал в sessionStorage и пропадал с закрытием вкладки.
  let tokenClient = null, refreshing = null;
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  function saved() { const t = store.get("crm.tok"); return t && t.exp > Date.now() + 60e3 ? t : null; }
  const lastEmail = () => store.get("crm.who") || "";
  function signIn(prompt, hint) {
    return new Promise((resolve, reject) => {
      if (!window.google?.accounts?.oauth2) return reject(new Error("Google ещё грузится — нажмите ещё раз через пару секунд"));
      tokenClient = tokenClient || google.accounts.oauth2.initTokenClient({ client_id: CFG.clientId, scope: CFG.scope, callback: () => {} });
      tokenClient.callback = r => {
        if (r.error) return reject(new Error(r.error === "access_denied" ? "Вход отменён: на экране Google нажали «Отмена» или закрыли его (access_denied)" : "Google не пустил: " + (r.error_description || r.error)));
        // С 2024 года Google даёт снять галочку у каждой области. Без «таблиц» токен есть, а
        // читать базу нельзя — раньше это выглядело как «нет доступа к базе» (28.09.2026, Артур).
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, "https://www.googleapis.com/auth/spreadsheets")) {
          store.set("crm.consent", true);
          return reject(new Error("Google не выдал доступ к таблицам: на экране входа нужно отметить галочку «Просматривать, изменять, создавать и удалять таблицы Google». Нажмите «Войти» ещё раз и отметьте её."));
        }
        store.del("crm.consent");
        S.token = r.access_token;
        store.set("crm.tok", { t: r.access_token, exp: Date.now() + (r.expires_in - 60) * 1000 });
        resolve();
      };
      tokenClient.error_callback = e => reject(new Error(e?.type === "popup_closed" ? "Окно входа закрыли" : e?.type === "popup_failed_to_open"
        ? "Браузер не открыл окно входа Google — разрешите всплывающие окна для 1iron.ru" + (inApp() ? " или откройте ссылку в Safari/Chrome" : "") : "Не удалось войти" + (e?.type ? " (" + e.type + ")" : "")));
      // login_hint — сам выбирает нужный аккаунт. До v46 передавался только `hint` (старое имя), и при
      // нескольких Google-аккаунтах в браузере Google каждый раз показывал выбор аккаунта.
      tokenClient.requestAccessToken({ prompt: store.get("crm.consent") ? "consent" : prompt ?? "", ...(hint ? { hint, login_hint: hint } : {}) });
    });
  }
  // ── долгий вход (v51, 05.10.2026) ────────────────────────────────────────────────────
  // Владелец: «при простое просит войти — можно сохранить вход надолго?». Токен выше живёт час и
  // продлевается только нажатием (v46: окно Google мелькает). Долгий вход: один раз — код Google
  // (окно с выбором аккаунта и согласием «доступ офлайн»), бот заказов меняет его на токены и
  // хранит refresh у себя, а сюда отдаёт ключ сессии (crm.sid). Дальше новый токен берётся по
  // ключу за 5 минут до конца часа — без окон и без нажатий; ключ живёт 30 дней с последнего
  // входа. Включается, когда в боте задан секрет OAuth-клиента (/crm/auth/status → enabled);
  // до этого — вход как в v46.
  const sidGet = () => store.get("crm.sid") || "";
  async function authPost(action, body) {
    const r = await fetch(`${CFG.botAuth}/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  }
  function takeToken(x) {
    S.token = x.access_token;
    store.set("crm.tok", { t: x.access_token, exp: Date.now() + ((x.expires_in || 3600) - 60) * 1000 });
    if (x.email) store.set("crm.who", x.email);
  }
  // Новый токен по ключу сессии. false — не вышло; почему — в sidLast: «gone» — ключа нет, он истёк или Google его
  // отозвал (входить заново); «net» — бот не ответил или ответил сбоем (сеть, VPN, Google), ключ цел.
  // v92 (28.10.2026), владелец: «у Артура часто просит войти повторно и предоставить разрешения заново; он носит ноутбук
  // домой и на работу, VPN то включает, то выключает, сети разные». До v92 любой сбой продления (секунды после смены сети
  // или выхода из сна) выкидывал на экран входа, а «Продолжить» открывал Google с выбором аккаунта и согласием — хотя
  // сохранённый вход был цел (у Артура один ключ с 11.10, днём продлевается). Теперь: три попытки с паузой, при «net» —
  // сообщение «нет связи, вход сохранён» и «Повторить», без окон Google; сеть вернулась — продление само.
  let sidLast = "";
  const NET_MSG = "Нет связи с сервером входа (бот заказов) — вход сохранён. Проверьте интернет или VPN и нажмите «Повторить»: окна Google не нужны.";
  async function sidRefresh() {
    const sid = sidGet(); if (!sid || DEMO) return false;
    for (let i = 0; i < 3; i++) {
      try {
        const r = await authPost("refresh", { sid });
        if (r.ok) { takeToken(r); sidLast = "ok"; return true; }
        if (r.status === 401) { store.del("crm.sid"); sidLast = "gone"; return false; }
      } catch { /* сеть: повторить */ }
      sidLast = "net";
      if (i < 2) await new Promise(res => setTimeout(res, 1500 * (i + 1)));
    }
    return false;
  }
  function codeSignIn(hint) {
    return new Promise((resolve, reject) => {
      if (!window.google?.accounts?.oauth2) return reject(new Error("Google ещё грузится — нажмите ещё раз через пару секунд"));
      google.accounts.oauth2.initCodeClient({
        client_id: CFG.clientId, scope: CFG.scope, ux_mode: "popup", ...(hint ? { login_hint: hint } : { select_account: true }),
        callback: async r => {
          if (r.error) return reject(new Error(r.error === "access_denied" ? "Вход отменён: на экране Google нажали «Отмена» или закрыли его" : "Google не пустил: " + (r.error_description || r.error)));
          if (!google.accounts.oauth2.hasGrantedAllScopes(r, "https://www.googleapis.com/auth/spreadsheets"))
            return reject(new Error("Google не выдал доступ к таблицам: на экране входа нужно отметить галочку «Просматривать, изменять, создавать и удалять таблицы Google». Нажмите «Войти» ещё раз и отметьте её."));
          try {
            const x = await authPost("code", { code: r.code });
            if (!x.ok) return reject(new Error(x.error || "бот заказов не принял вход"));
            takeToken(x);
            if (x.sid) store.set("crm.sid", x.sid); else if (x.note) toast(x.note, null, true);
            resolve();
          } catch (e) { reject(new Error("Бот заказов не ответил: " + e.message)); }
        },
        error_callback: e => reject(new Error(e?.type === "popup_closed" ? "Окно входа закрыли" : e?.type === "popup_failed_to_open"
          ? "Браузер не открыл окно входа Google — разрешите всплывающие окна для 1iron.ru" + (inApp() ? " или откройте ссылку в Safari/Chrome" : "") : "Не удалось войти" + (e?.type ? " (" + e.type + ")" : ""))),
      }).requestCode();
    });
  }
  // Встроенный браузер мессенджера: Google там вход запрещает (disallowed_useragent).
  const inApp = () => /Telegram|WhatsApp|Instagram|FBAN|FBAV|Line\/|VKClient|; wv\)/i.test(navigator.userAgent);
  function signOut() {
    // С долгим входом токен у Google НЕ отзываем: отзыв access-токена гасит и refresh, а он общий
    // для всех устройств владельца. Выход — удалить ключ этого устройства в боте.
    const sid = sidGet();
    if (sid) authPost("logout", { sid }).catch(() => {});
    else if (S.token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(S.token, () => {});
    store.del("crm.tok"); store.del("crm.who"); store.del("crm.sid");
    S.token = null; S.rows = []; S.byNum.clear(); location.hash = ""; render();
  }

  async function api(path, opts = {}, again) {
    // Идёт тихое продление входа (клик после простоя) — дождаться нового токена, а не падать в 401.
    if (refreshing) await refreshing;
    const r = await fetch("https://sheets.googleapis.com/v4/spreadsheets/" + CFG.sheetId + path, {
      ...opts, headers: { Authorization: "Bearer " + S.token, "Content-Type": "application/json", ...(opts.headers || {}) },
    });
    if (r.status === 401 && refreshing && !again) { await refreshing; return api(path, opts, true); }
    if (r.status === 401 && !again && sidGet()) { refreshing ||= sidRefresh().finally(() => { refreshing = null; }); if (await refreshing) return api(path, opts, true); }
    if (r.status === 401 && sidGet() && sidLast === "net") throw Object.assign(new Error(NET_MSG), { code: "net" }); // v92: ключ цел — не на экран входа
    if (r.status === 401) { store.del("crm.tok"); S.token = null; setTimeout(render, 0); throw Object.assign(new Error("Вход истёк — нажмите «Продолжить»"), { code: 401 }); }
    if (r.status === 403) {
      const why = await r.json().catch(() => ({}));
      const msg = String(why?.error?.message || ""), who = S.email ? ` Вы вошли как ${S.email}.` : "";
      if (/scope/i.test(msg)) { store.set("crm.consent", true); throw Object.assign(new Error("Google не выдал доступ к таблицам: при входе нужно отметить галочку про таблицы Google. Нажмите «Войти другим аккаунтом» и отметьте её."), { code: 403 }); }
      throw Object.assign(new Error(opts.method && opts.method !== "GET"
        ? "Google не дал записать: у вашего аккаунта доступ к таблице только на просмотр." + who
        : "У этого Google-аккаунта нет доступа к базе." + who + " Если доступ открыт на другой адрес — войдите им; иначе попросите владельца открыть доступ к таблице."), { code: 403 });
    }
    if (!r.ok) throw Object.assign(new Error("Google ответил " + r.status),{code:r.status,retryAfter:r.headers?.get?.('retry-after')});
    return r.json();
  }
  const A1 = (col, row, col2, row2) => encodeURIComponent(`'${CFG.sheet}'!${LETTER(col)}${row}` + (col2 != null ? `:${LETTER(col2)}${row2}` : ""));

  // ── загрузка ────────────────────────────────────────────
  // Кэш последней загрузки в IndexedDB (v129, 26.11.2026): лист тянется несколько
  // секунд, и владелец всё это время видит пустую оболочку. При старте сразу рисуем
  // прошлую загрузку (тост честно говорит, что данные прошлые), параллельно тянем
  // свежие; правки всегда уходят в живой API, кэш только для первого экрана.
  function idbOpen() {
    return new Promise((res, rej) => {
      const q = indexedDB.open("crm-cache", 1);
      q.onupgradeneeded = () => q.result.createObjectStore("kv");
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  }
  async function idbGet(key) {
    const db = await idbOpen();
    try {
      return await new Promise((res, rej) => {
        const tx = db.transaction("kv", "readonly"), rq = tx.objectStore("kv").get(key);
        rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
      });
    } finally { db.close(); }
  }
  async function idbPut(key, val) {
    const db = await idbOpen();
    try {
      await new Promise((res, rej) => {
        const tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(val, key);
        tx.oncomplete = res; tx.onerror = () => rej(tx.error);
      });
    } finally { db.close(); }
  }
  // Хвост листа для быстрой первой порции (v156). Номера проставлены на сотни строк
  // вперёд пустыми заготовками, поэтому берём с запасом — последние реальные заказы
  // попадают в хвост гарантированно.
  const TAIL_ROWS = 400;
  async function load() {
    S.loading = true; S.error = ""; S.jr = null; S.hist = new Map(); render();
    const run = S.loadRun = (S.loadRun || 0) + 1;
    let cacheShown = false;
    if (!DEMO) {
      try {
        const c = await idbGet("rows");
        if (c && Array.isArray(c.rows) && Date.now() - c.at < 7 * 24 * 3600e3) {
          S.gid = c.gid || 0;
          setRows(c.rows);
          S.loadedAt = c.at;
          cacheShown = true;
          render();
          toast(`Показываем прошлую загрузку (${Math.max(1, Math.round((Date.now() - c.at) / 1000))} с назад) — свежие данные уже подгружаются`, null, true);
        }
      } catch {}
    }
    try {
      if (DEMO) {
        const rows = await fetch("demo.json?v=3").then(r => r.json());
        S.email = "демо"; S.gid = 0; setRows(rows.map((cells, i) => ({ row: i + 2, cells })));
        for (const r of S.rows) r.fresh = true;
        demoOptions();
      } else {
        // v156 (владелец 28.12): сначала живые последние заказы, остальные — в фоне.
        // Весь лист стартует сразу параллельно с meta; как только meta даёт число строк,
        // тянем хвост листа и заменяем им соответствующие строки кэша. Кэш v129 остаётся
        // подложкой для старых заказов, пока весь лист не пришёл.
        const fullP = api(`/values/${encodeURIComponent(`'${CFG.sheet}'!A2:${CFG.lastCol}`)}?valueRenderOption=FORMATTED_VALUE`);
        fullP.catch(() => {}); // при сбое meta ошибка листа не должна стать необработанным отказом
        const [metaR, whoR] = await Promise.allSettled([
          api("?fields=sheets(properties(sheetId,title,gridProperties(rowCount)))"),
          fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: "Bearer " + S.token } }).then(r => r.ok ? r.json() : {}),
        ]);
        S.email = whoR.value?.email || lastEmail(); // v92: адрес не ответил (сеть) — почта с прошлого входа, иначе «Кто» в журнале пустой
        if (metaR.status === "rejected") {
          const e = metaR.reason;
          if (e?.code === 403 && S.email && !e.message.includes(S.email)) e.message = e.message.replace("нет доступа к базе.", `нет доступа к базе. Вы вошли как ${S.email}.`);
          throw e;
        }
        const meta = metaR.value;
        if (S.email) store.set("crm.who", S.email);
        const sh = meta.sheets.find(s => s.properties.title === CFG.sheet);
        if (!sh) throw new Error("В таблице нет листа «" + CFG.sheet + "»");
        S.gid = sh.properties.sheetId;
        const rowCount = sh.properties.gridProperties?.rowCount || 0;
        const tailStart = Math.max(2, rowCount - TAIL_ROWS + 1);
        if (rowCount >= tailStart && S.loadRun === run) {
          try {
            const t = await api(`/values/${encodeURIComponent(`'${CFG.sheet}'!A${tailStart}:${CFG.lastCol}${rowCount}`)}?valueRenderOption=FORMATTED_VALUE`);
            if (S.loadRun === run) {
              const tail = (t.values || []).map((cells, i) => ({ row: tailStart + i, cells }));
              for (const r of tail) r.fresh = true;
              setRows([...S.rows.filter(r => r.row < tailStart), ...tail]);
              render();
              toast(cacheShown ? "Последние заказы — свежие, остальные догружаются в фоне" : "Последние заказы загружены, остальные догружаются в фоне", null, true);
            }
          } catch (e) { console.warn("хвост заказов:", e); } // хвост — ускорение, не обязательный шаг: весь лист всё равно придёт
        }
        const dataR = await fullP;
        if (S.loadRun !== run) return;
        const raw = (dataR.values || []).map((cells, i) => ({ row: i + 2, cells }));
        for (const r of raw) r.fresh = true;
        setRows(raw);
        idbPut("rows", { at: Date.now(), gid: S.gid, rows: raw }).catch(() => {});
        await loadOptions().catch(e => console.warn("списки:", e));
        loadHistory().catch(e => console.warn("история статусов:", e)); // в фоне, не держит загрузку
      }
      S.loadedAt = Date.now();
    } catch (e) {
      if (S.loadRun !== run) return;
      S.error = e.message;
      if (e.code === 401) S.token = null;
    }
    if (S.loadRun !== run) return;
    S.loading = false; render();
  }
  // v156: карточка, открытая из кэша, перечитывается вживую (одна строка — дёшево).
  // Старый статус не должен вести к действию; сама запись уже защищена сверкой клеток в save().
  const rowReadAt = new Map();
  async function readRowLive(r) {
    if (DEMO || !S.token || r.fresh) return;
    const last = rowReadAt.get(r.row);
    if (last && Date.now() - last < 15e3) return; // сбой сети не должен порождать запрос на каждую перерисовку
    rowReadAt.set(r.row, Date.now());
    try {
      const j = await api(`/values/${encodeURIComponent(`'${CFG.sheet}'!A${r.row}:${CFG.lastCol}${r.row}`)}?valueRenderOption=FORMATTED_VALUE`);
      const cells = j.values?.[0];
      if (!cells || String(cells[C.num] ?? "").trim() !== String(r.cells[C.num] ?? "").trim()) return; // строка сдвинулась — починит полная загрузка
      r.cells = cells; r.fresh = true; index(r);
      if (![...S.dirty.keys()].some(k => k.startsWith(r.row + ":")) && !(S.parts.get(r.row) || []).some(p => p.stock && !p.stockRestored)) {
        S.parts.delete(r.row); if (S.svcLog) delete S.svcLog[r.row]; if (S.partsSum) delete S.partsSum[r.row];
      }
      S.clients = null;
      if (location.hash === "#/" + String(cell(r, C.num)).trim()) { const y = window.scrollY; render(); window.scrollTo(0, y); }
    } catch {} // нет сети — карточка остаётся как была, повтор при следующем открытии
  }
  function setRows(list) {
    S.quoteStats = null;
    const cached=new Set([...S.parts.keys(),...Object.keys(S.svcLog||{}).filter(k=>/^\d+$/.test(k)).map(Number)]);
    for(const key of cached)if(key!=='new'&&![...S.dirty.keys()].some(k=>k.startsWith(key+':'))&&!(S.parts.get(key)||[]).some(p=>p.stock&&!p.stockRestored)){
      S.parts.delete(key);if(S.svcLog)delete S.svcLog[key];if(S.partsSum)delete S.partsSum[key];
    }
    // Строка — заказ, если есть номер И хоть что-то ещё: номера в таблице проставлены
    // заранее на сотни строк вперёд, и пустые заготовки не должны попадать в «В работе».
    S.rows = list.filter(r => String(r.cells[C.num] ?? "").trim() &&
      [C.name, C.phone, C.device, C.issue, C.status].some(c => String(r.cells[c] ?? "").trim()));
    S.byNum.clear();
    for (const r of S.rows) { S.byNum.set(String(r.cells[C.num]).trim(), r); index(r); }
    S.clients = null; // книга клиентов строится при первом обращении
  }
  // Поисковые ключи строки считаются один раз при загрузке (и после правки строки), а не
  // на каждое нажатие клавиши: по 7–8 тысячам строк поиск так идёт за миллисекунды.
  function index(r) {
    S.tipRevision = (S.tipRevision || 0) + 1;
    if(S.quoteStats?.rows)S.quoteStats.rows.set(r.row,r);
    if(S.quoteStats?.pending)(S.quoteStats.localUpdates ||= new Map()).set(r.row,r);
    r.hay = norm([C.num, C.name, C.phone, C.contactName, C.contactPhone, C.device, C.issue, C.work, C.parts, C.comment, C.master, C.imei, C.type, C.status, C.reminder].map(c => c === C.status ? stLabel(r.cells[c] ?? "") : r.cells[c] ?? "").join(" "));
    r.ph = phones(r.cells[C.phone]).map(p => p.d);
    // Номер «на связи» — только для поиска (звонит дочь: «я по папиному телефону»). В r.ph его
    // класть нельзя: по r.ph склеивается книга клиентов, и владелец слился бы с человеком на связи.
    r.ph2 = phones(r.cells[C.contactPhone]).map(p => p.d);
    r.nameN = norm(String(r.cells[C.name] ?? "").split("\n")[0]);
    r.deviceSearch=globalThis.IRON_DEVICE_SEARCH?.prepare(cell(r,C.device));
    r.acceptedAt = globalThis.IRON_REPAIR_MODELS.dateKey(cell(r, C.date));
  }
  const compareOrderDates = (a, b) => (b.acceptedAt ?? -Infinity) - (a.acceptedAt ?? -Infinity) || 0;
  const newestOrderFirst = (a, b) => compareOrderDates(a, b) || b.row - a.row;
  function orderDateLabel(r) {
    return r.acceptedAt == null ? "—" : new Date(r.acceptedAt).toISOString().slice(0, 10).split("-").reverse().join(".");
  }
  function normDigits(d) { return d.length === 11 && d[0] === "8" ? "7" + d.slice(1) : d; }
  const isDigitQuery = q => Customer.isPhoneQuery(q);
  const exactOrderQuery = q => isDigitQuery(q) ? S.byNum.get(normDigits(digits(q))) : null;

  // Книга клиентов из самой базы: одно имя — один клиент, у клиента может быть несколько
  // телефонов. Свежие написание имени и телефоны — сверху.
  // Книга клиентов из самой базы. Клиент = общий номер телефона (владелец, 28.09.2026:
  // «если номер один — значит это один клиент»). Строки с общим номером склеиваются, даже
  // если имя записано по-разному («Алексей Шишкин» / «Алексей чоп-чоп» — 626 таких номеров).
  // Заказ без телефона присоединяется к клиенту с точно таким же именем, если такой клиент
  // один; иначе такие заказы группируются между собой по имени.
  // Раньше (v6–v22) клиентом было одно имя: разные люди с одинаковым именем склеивались
  // («александр» — 18 разных номеров), а один человек с двумя написаниями — двоился.
  function personLabel(raw) {
    const text=String(raw||''),first=text.split('\n')[0],core=first.replace(/\([^)]*\)/g,'').trim(),parts=core.split(/\s+/),name=Customer.splitName(core);
    if(parts.length===2&&name.reordered&&!name.uncertain&&/(ов|ев|ёв|ова|ева|ин|ина|ский|ская|цкий|цкая|енко|ян|дзе|швили|ко|ич|юк|ук|ых|их|янц)$/i.test(name.lastName))return [name.firstName,name.lastName].join(' ')+(first.match(/\s*\([^)]*\)/g)||[]).join('')+(text.includes('\n')?'\n'+text.split('\n').slice(1).join('\n'):'');
    return text;
  }
  function clients() {
    if (S.clients) return S.clients;
    const parent = new Map();
    const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(a, b); };
    const withPhone = [], noPhone = [], byPhone = new Map();
    for (const r of S.rows) {
      if(dealKey(cell(r,C.type))==='internal')continue;
      const ps = phones(cell(r, C.phone));
      if (!ps.length && !r.nameN) continue;
      parent.set(r, r);
      if (!ps.length) { noPhone.push(r); continue; }
      withPhone.push(r);
      for (const p of ps) { if (byPhone.has(p.d)) union(r, byPhone.get(p.d)); else byPhone.set(p.d, r); }
    }
    const rootsByName = new Map();
    for (const r of withPhone) if (r.nameN) { if (!rootsByName.has(r.nameN)) rootsByName.set(r.nameN, new Set()); rootsByName.get(r.nameN).add(find(r)); }
    const lone = new Map();
    for (const r of noPhone) {
      const roots = rootsByName.get(r.nameN);
      if (roots?.size === 1) union(r, [...roots][0]);
      else if (lone.has(r.nameN)) union(r, lone.get(r.nameN)); else lone.set(r.nameN, r);
    }
    const map = new Map();
    for (const r of parent.keys()) {
      const root = find(r);
      let c = map.get(root);
      if (!c) map.set(root, c = { key: "c" + root.row, name: "", names: new Map(), words: new Set(), phones: new Map(), rows: [], count: 0, last: null });
      c.rows.push(r);
    }
    for (const c of map.values()) {
      c.rows.sort((a, b) => a.row - b.row);
      c.count = c.rows.length; c.last = c.rows[c.rows.length - 1];
      for (const r of c.rows) {
        const nm = personLabel(cell(r,C.name)).split("\n")[0].trim();
        if (nm) { c.name = nm; c.names.set(r.nameN, nm); r.nameN.split(" ").forEach(w => w && c.words.add(w)); }
        for (const p of phones(cell(r, C.phone))) c.phones.set(p.d, { text: p.text, d: p.d, row: r.row, date: cell(r, C.date) });
      }
      c.words = [...c.words];
      c.aka = [...c.names.values()].filter(n => norm(n) !== norm(c.name));
    }
    return (S.clients = [...map.values()]);
  }
  const clientOfRow = r => clients().find(c => c.rows.includes(r));
  function clientByPhone(text) {
    const ds = phones(text).map(p => p.d); if (!ds.length) return null;
    return clients().find(c => ds.some(d => c.phones.has(d))) || null;
  }
  // Устройства клиента из его заказов: одно устройство — одна строка (по IMEI / S\N, а без
  // него — по названию), самое свежее сверху. Заказ на несколько устройств («iPhone 5s\niPhone
  // SE», в AD «iPhone 5s: …; iPhone SE: …») раскладывается по устройствам.
  function clientDevices(c) {
    const seen = new Map();
    for (const r of c.rows) {
      const dev = String(cell(r, C.device)).trim(); if (!dev) continue;
      const ad = String(cell(r, C.imei)).trim();
      const lines = dev.split("\n").map(x => x.trim()).filter(Boolean);
      const tagged = ad.split(/;\s*/).map(x => x.match(/^(.+?):\s*(.+)$/)).filter(Boolean);
      const items = lines.length > 1 && tagged.length ? lines.map(l => ({ dev: l, imei: (tagged.find(m => norm(m[1]) === norm(l)) || [])[2] || "" }))
        : [{ dev: lines.join(" · "), imei: ad }];
      for (const it of items) {
        const k = it.imei ? "i:" + norm(it.imei) : "d:" + norm(it.dev);
        seen.set(k, { ...it, r });
      }
    }
    return [...seen.values()].sort((a, b) => b.r.row - a.r.row);
  }
  function clientDevicesHtml(c) {
    if (!c) return "";
    const list = clientDevices(c);
    const aka = c.aka.length ? ` · также записан как ${c.aka.slice(0, 3).map(esc).join(", ")}${c.aka.length > 3 ? "…" : ""}` : "";
    return `<div class="cdevs"><div class="note">В базе: ${c.count} ${ordersWord(c.count)}${aka}</div>
      ${list.length ? `<div class="cdevs__h">Устройства клиента — нажмите, чтобы подставить:</div><div class="cdevs__list">${list.slice(0, 12).map((x, i) =>
        `<button type="button" class="cdev" data-cdev="${i}"><b>${esc(x.dev)}</b><span>${x.imei ? esc(x.imei) + " · " : ""}№${esc(cell(x.r, C.num))}, ${esc(String(cell(x.r, C.date)).slice(0, 10))}</span></button>`).join("")}</div>` : ""}</div>`;
  }
  function currentNewClient() {
    if (S.newClient) { const c = clients().find(x => x.key === S.newClient); if (c) return c; }
    return clientByPhone(S.dirty.get("new:" + C.phone) || "");
  }
  function pickDevice(i) {
    const c = currentNewClient(), x = c && clientDevices(c)[i]; if (!x) return;
    if (!S.multi || !String(S.dirty.get("new:" + C.device) ?? "").trim()) {
      S.dirty.set("new:" + C.device, x.dev); if (x.imei) S.dirty.set("new:" + C.imei, x.imei); else S.dirty.delete("new:" + C.imei);
    } else {
      const slot = S.extra.find(e => !String(e[C.device] ?? "").trim()) || (S.extra.push(blankDevice()), S.extra[S.extra.length - 1]);
      slot[C.device] = x.dev; slot[C.imei] = x.imei;
    }
    const y = window.scrollY; render(); window.scrollTo(0, y);
    toast(`Подставлено: ${x.dev}${x.imei ? " · " + x.imei : ""}`);
  }
  function findClients(q, limit = 8, includeOrders = false) {
    let res;
    if (isDigitQuery(q) || includeOrders && /^\s*[№#]\s*\d+\s*$/.test(q)) {
      const raw=digits(q), d=normDigits(raw); if(d.length<4&&!includeOrders)return [];
      res=clients().filter(c=>d.length>=4&&[...c.phones.keys()].some(p=>Customer.phoneMatches(p,q))||includeOrders&&c.rows.some(r=>String(cell(r,C.num)).trim()===raw));
    } else {
      const tokens = norm(q).split(" ").filter(Boolean);
      if (tokens.join("").length < 3) return [];
      res = clients().filter(c => tokens.every(t => c.words.some(w => w.startsWith(t))));
    }
    return res.sort((a, b) => b.last.row - a.last.row).slice(0, limit);
  }
  const phonesOf = c => [...c.phones.values()].sort((a, b) => b.row - a.row);
  const ordersWord = n => n % 10 === 1 && n % 100 !== 11 ? "заказ" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "заказа" : "заказов";
  const cell = (r, c) => r.cells[c] ?? "";

  // Выпадающие списки — из правил проверки данных последних строк листа.
  async function loadOptions() {
    const lastRow = S.rows.length ? S.rows[S.rows.length - 1].row : 2;
    const from = Math.max(2, lastRow - 5);
    const g = await api(`?ranges=${A1(0, from, C.linked, lastRow + 5)}&fields=sheets(data(rowData(values(dataValidation))))`);
    const rows = g.sheets?.[0]?.data?.[0]?.rowData || [];
    const rules = {};
    for (const rd of rows.slice().reverse()) (rd.values || []).forEach((v, c) => { if (v?.dataValidation && !rules[c]) rules[c] = v.dataValidation.condition; });
    const ranges = [];
    for (const [c, cond] of Object.entries(rules)) {
      if (cond.type === "BOOLEAN") S.bools.add(+c);
      else if (cond.type === "ONE_OF_LIST") S.opts[c] = (cond.values || []).map(x => x.userEnteredValue).filter(Boolean);
      else if (cond.type === "ONE_OF_RANGE") ranges.push([+c, String(cond.values?.[0]?.userEnteredValue || "").replace(/^=/, "")]);
    }
    await Promise.all(ranges.map(async ([c, rng]) => {
      const v = await api(`/values/${encodeURIComponent(rng)}`);
      S.opts[c] = [...new Set((v.values || []).flat().map(x => String(x).trim()).filter(Boolean))];
    }));
    if(S.listFilters.master&&S.listFilters.master!=='__none'&&!(S.opts[C.master]||[]).some(x=>norm(x)===norm(S.listFilters.master)))S.listFilters.master='';
  }
  function demoOptions() {
    const uniq = c => [...new Set(S.rows.map(r => String(cell(r, c)).trim()).filter(Boolean))];
    S.opts[C.status] = ["Принят на диагностику", "Заказ создан", "На согласовании", "Ждем предоплату", "Заказана запчасть", "В работе", "Готов ожидает клиента", "Выполнен", "Отказ от ремонта после диагностики", "Выкуплен", "Разобран на запчасти", "Обмен оформлен", "Продан", "В залоге", "Залог выкуплен", "Залог не выкуплен"];
    S.opts[C.master] = uniq(C.master).sort();
    S.opts[C.source] = uniq(C.source);
    S.opts[C.type] = ["Ремонт", "Выкуп", "Выкуп на запчасти", "Trade-in", "Продажа б/у", "Продажа нового", "Продажа запчастей", "Залог", "Другое"];
    S.bools.add(C.review); S.bools.add(C.report);
  }

  // ── выборки для главного экрана ─────────────────────────
  function inWork(r) {
    if (dealKey(cell(r, C.type)) === "reminder") return false;
    if (isFinal(cell(r, C.status))) return false;
    const age = daysSince(cell(r, C.date));
    return age == null || age <= 365;
  }
  function isStale(r) {
    if (dealKey(cell(r, C.type)) === "reminder") return reminderOverdue(r);
    if (!inWork(r)) return false;
    if (dealKey(cell(r, C.type)) === "pawn") return pawnLeft(r) != null && pawnLeft(r) < 0; // залог — по сроку выкупа (v73)
    const age = daysSince(cell(r, C.date));
    if (age == null) return false;
    return isReady(cell(r, C.status)) ? age > 7 : age > 14;
  }
  function pickBase() {
    const q = norm(S.q);
    if (q) return search(q);
    if (S.tab === "reminders") return S.rows.filter(r => dealKey(cell(r, C.type)) === "reminder").sort((a, b) => Number(isFinal(cell(a,C.status))) - Number(isFinal(cell(b,C.status))) || (remMeta(a).nextDate || "9999").localeCompare(remMeta(b).nextDate || "9999"));
    if (S.tab === "stale") return S.rows.filter(isStale).reverse();
    if (S.tab === "work") return S.rows.filter(r => inWork(r) && !isReady(cell(r, C.status))).reverse();
    if (S.tab === "ready") return S.rows.filter(r => inWork(r) && isReady(cell(r, C.status))).reverse();
    if (S.tab === "done") return S.rows.filter(r => dealKey(cell(r, C.type)) !== "reminder" && isFinal(cell(r, C.status)) && (daysSince(cell(r, C.issued) || cell(r, C.date)) ?? 999) <= 30).reverse();
    return S.rows.slice().reverse();
  }
  function filterOrders(rows, sortByDate = false, first = null) {
    const F=S.listFilters,query=F.device.trim(),variants=query?globalThis.IRON_DEVICE_SEARCH.queries(query):null;
    const masters=v=>norm(v).split(/[,;\n/]+/).map(s=>s.trim()).filter(Boolean);
    const matches = [];
    for (const r of rows) {
      const master = cell(r, C.master);
      const matchesMaster = F.master === '__none' ? !norm(master) : !F.master || masters(master).includes(norm(F.master));
      if (!matchesMaster) continue;
      const score = query ? globalThis.IRON_DEVICE_SEARCH.score(r.deviceSearch || cell(r, C.device), variants) : 1;
      if (score > 0) matches.push({ r, score });
    }
    if (query && sortByDate) matches.sort((a, b) => Number(b.r === first) - Number(a.r === first) || compareOrderDates(a.r, b.r) || b.score - a.score);
    return matches.map(x => x.r);
  }
  function pick() { return filterOrders(pickBase(), true, exactOrderQuery(norm(S.q))); }
  // Dropdown option colours observed in the sheet's validation editor, 27.11.2026.
  // The Sheets API does not expose these colours; bind to the exact master name,
  // never to its position, so reordering the validation list does not change them.
  const MASTER_COLORS={'Давид':'#c8ee66','Артур':'#4b9188','Владимир':'#7d51a0','Флорид':'#e2e2e2','Арсен':'#cf5430','Клим':'#d67e25','Володя (фото-техника)':'#4792d9','Дмитрий':'#e0c9ef','Адам':'#1e459b','Юра West':'#353535'};
  function listFiltersHtml(){
    const names=[...new Set((S.opts[C.master]||[]).map(v=>String(v||'').trim()).filter(Boolean))];
    return `<section class="list-filters"><label class="field"><span>Мастер</span>${selHtml('data-list-master="1"',S.listFilters.master,[{v:'',t:'Все мастера'},{v:'__none',t:'Без мастера'},...names.map(v=>({v,t:v,color:MASTER_COLORS[v]}))],'Все мастера')}${!names.length?'<small class="note">Список мастеров загружается из таблицы. Если он не появился, обновите данные.</small>':''}</label><label class="field"><span>Устройство</span><input type="search" data-act="listdevice" value="${esc(S.listFilters.device)}" placeholder="Айфон 13, макбук эйр м1, Honor 9X…" autocomplete="off"></label>${S.listFilters.master||S.listFilters.device?'<button class="btn btn--ghost btn--sm" data-act="listfilterclear">Сбросить фильтры</button>':''}</section>`;
  }
  // Общий поиск сохраняет совпадения по тексту, телефону, IMEI и началу номера.
  // Точный номер показываем сразу, остальные заказы — по дате приёма.
  function search(q) {
    // «все заказы клиента» — весь клиент целиком: все его номера и заказы без телефона
    if (q.startsWith("@c")) { const c = clients().find(x => x.key === q.slice(1)); return c ? c.rows.slice().sort(newestOrderFirst) : []; }
    const tokens = q.split(" ").filter(Boolean);
    const d = normDigits(digits(q)), digitsOnly = isDigitQuery(q);
    const exact = exactOrderQuery(q);
    const matches = [];
    for (const r of S.rows) {
      if (r === exact) continue;
      let score;
      if (digitsOnly) {
        const num = String(cell(r, C.num)).trim();
        if (d.length >= 4 && r.ph.some(p => Customer.phoneMatches(p, q))) score = 400;
        else if (d.length >= 4 && r.ph2.some(p => Customer.phoneMatches(p, q))) score = 350;
        else if (d.length >= 4 && digits(cell(r, C.imei)).includes(d)) score = 300;
        else if (num.startsWith(d)) score = 200;
        else continue;
      } else {
        if (!tokens.every(t => /^\+?\d[\d.()-]*$/.test(t) && digits(t).length>=4 ? [...r.ph,...r.ph2].some(p=>Customer.phoneMatches(p,t)) || String(cell(r,C.num)).includes(t) : r.hay.includes(t))) continue;
        const words = r.nameN.split(" ");
        score = 100 + tokens.filter(t => words.some(w => w.startsWith(t))).length * 50;
      }
      matches.push({ r, score });
    }
    const ordered = matches.sort((a, b) => compareOrderDates(a.r, b.r) || b.score - a.score || b.r.row - a.r.row).map(x => x.r);
    if (exact) ordered.unshift(exact);
    return ordered;
  }
  // Подсветка найденного в результатах поиска.
  function mark(text) {
    const safe = esc(text);
    const tokens = norm(S.q).split(" ").filter(t => t.length >= 2);
    if (!tokens.length) return safe;
    const re = new RegExp("(" + tokens.map(t => esc(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "giu");
    return safe.replace(re, "<mark>$1</mark>");
  }

  function counts() {
    let work = 0, ready = 0, stale = 0;
    for (const r of filterOrders(S.rows)) { if (inWork(r)) isReady(cell(r, C.status)) ? ready++ : work++; if (isStale(r)) stale++; }
    return { work, ready, stale };
  }

  // ── экраны ──────────────────────────────────────────────
  function render() {
    if(S.approval&&location.hash!=='#/'+S.approval.number){clearTimeout(S.approval.poll);S.approval=null;}
    hideSugg?.(); // плавающий список подсказок остался бы у поля, которого после перерисовки уже нет
    if (!DEMO && !S.token) return renderLogin();
    if (S.loading && !S.rows.length) return renderShell(`<div class="spinner">Загружаю базу…</div>`);
    if (S.error && !S.rows.length) return renderShell(`<div class="empty">${esc(S.error)}<div class="row" style="justify-content:center"><button class="btn" data-act="reload">Попробовать ещё раз</button>
      <button class="btn btn--ghost" data-act="relogin">Войти другим аккаунтом</button></div></div>`);
    if (location.hash === "#/new") return renderNew();
    if (location.hash === "#/quote") return renderQuote();
    if (location.hash === "#/sklad") return renderStock();
    const m = location.hash.match(/^#\/(\d+)/);
    if (m) return renderCard(m[1]);
    renderList();
  }

  function renderLogin() {
    $app.innerHTML = `<main class="login"><div class="login__box">
      <img class="login__logo" src="../assets/logo-horizontal.png" alt="IRON SERVICE" width="210" height="56">
      <h1>CRM</h1>
      <p>Вход по Google-аккаунту. Пускает всех, у кого есть доступ к таблице базы, — и только их.</p>
      ${lastEmail() ? `<button class="btn btn--red" data-act="login" data-hint="${esc(lastEmail())}">${sidGet() && sidLast === "net" ? "Повторить" : `Продолжить как <span style="text-transform:none;letter-spacing:0">${esc(lastEmail())}</span>`}</button>
        ${sidGet() && sidLast === "net" ? `<div class="row" style="justify-content:center"><button class="btn btn--ghost btn--sm" data-act="login" data-hint="${esc(lastEmail())}" data-hour="1">Войти через Google на час, без бота</button></div>` : ""}
        <div class="row" style="justify-content:center"><button class="btn btn--ghost" data-act="login">Другой аккаунт</button></div>`
        : `<button class="btn btn--red" data-act="login">Войти через Google</button>`}
      ${S.error ? `<p class="note">${esc(S.error)}</p>` : ""}
      ${inApp() ? `<p class="note" style="color:var(--wait)">Похоже, страница открыта внутри мессенджера — там Google вход запрещает. Откройте ссылку в Safari или Chrome (⋯ → «Открыть в браузере»).</p>` : ""}
      <p class="note">При первом входе Google покажет «приложение не проверено» — нажмите «Дополнительно» → «Перейти». На следующем экране <b>отметьте галочку доступа к таблицам Google</b>.</p>
    </div></main>`;
  }

  function renderShell(body, { search = true } = {}) {
    if (store.get("crm.pendingReminder")) body = `<div class="longbar">🔔 Заказ сохранён, связанное напоминание ожидает создания. <button class="btn btn--sm" data-act="remretry">Повторить создание</button></div>` + body;
    $app.innerHTML = (DEMO ? `<div class="demo-bar">ДЕМО — выдуманные сделки, в таблицу ничего не пишется</div>` : "") + `
      <header class="top"><div class="top__row">
        <a class="brand" href="#"><img src="../assets/logo-horizontal.png" alt="IRON SERVICE" width="128" height="34"><b>CRM</b></a><div class="top__spacer"></div>
        <div class="who">${esc(S.email)} <small class="ver">v${VERSION}</small></div>
        ${canCreate() ? `<a class="iconbtn iconbtn--add" href="#/new" title="Новый заказ">＋</a>` : ""}
        <a class="iconbtn" href="#/quote" title="Рассчитать ремонт" aria-label="Рассчитать ремонт">₽</a>
        <a class="iconbtn" href="#/sklad" title="Склад запчастей Витали">📦</a>
        <button class="iconbtn" data-act="reload" title="Обновить">⟳</button>
        ${DEMO ? "" : `<button class="iconbtn" data-act="logout" title="Выйти">⎋</button>`}
      </div>
      ${search ? `<input class="search" type="search" inputmode="search" placeholder="Номер, телефон, имя или устройство" value="${esc(S.q.startsWith("@c") ? clients().find(x => x.key === S.q.slice(1))?.name || "" : S.q)}" data-act="search" autocomplete="off">` : ""}
      </header><main class="wrap">${body}</main>`;
  }
  const canCreate = () => DEMO || CFG.doors.length > 0;

  // Карточка в списке (v28, 01.10.2026). Владелец: «ФИО, дата и статус как-то сливаются —
  // хочется структурнее, чтобы быстрее найти заказ». Теперь три строки с постоянными местами:
  // №, клиент крупно и статус цветной плашкой справа; устройство и неисправность; дата
  // приёма, возраст, мастер и сумма. Плюс вид «Строки» — по одной строке на заказ, как в таблице.
  // v89 (25.10.2026), владелец выбрал из предложенного: «под устройством — что с ним». Выполненная работа, а пока её нет —
  // неисправность: заказ узнаётся без открытия карточки. Одна серая строка с многоточием; тип сделки (не ремонт) — впереди.
  function riWhat(r, dk) {
    const flat = c => String(cell(r, c) ?? "").replace(/\s*\n+\s*/g, " · ").trim();
    const t = [dk !== "repair" ? String(cell(r, C.type) || "") : "", flat(C.work) || flat(C.issue)].filter(Boolean).join(" · ");
    return t ? `<small title="${esc(t)}">${mark(t)}</small>` : "";
  }
  function listPhoneHtml(r) {
    const ps=phones(cell(r,C.phone)),proxy=phones(cell(r,C.contactPhone)).length;
    return `<small class="list-phone">${ps[0]?esc(ps[0].text):''}${ps.length>1?` <span class="phone-more" title="Дополнительных номеров: ${ps.length-1}">(+${ps.length-1})</span>`:''}${proxy?` <span class="phone-proxy" title="Контакт для связи: ${esc(cell(r,C.contactName)||'указан другой номер')}">📲</span>`:''}</small>`;
  }
  function itemHtml(r) {
    const st = cell(r, C.status), age = daysSince(cell(r, C.date));
    const old = dealKey(cell(r,C.type)) === "reminder" ? reminderOverdue(r) : !isFinal(st) && age != null && age > 14;
    const dk = dealKey(cell(r, C.type)), date = orderDateLabel(r);
    const ageTxt = dk === "reminder" ? (reminderOverdue(r) ? "просрочен контакт" : "") : age == null ? "" : age === 0 ? "сегодня" : age + " дн.";
    const stChip = lstHtml(r, st), menu = S.lst?.num === String(cell(r, C.num)).trim() ? " has-menu" : ""; // у элемента overflow:hidden — меню иначе обрежется
    if (S.view === "rows") return `<div class="ritem${menu}" role="button" tabindex="0" data-open="${esc(cell(r, C.num))}">
      <span class="ri__num">№${mark(cell(r, C.num))}</span>
      <span class="ri__date">${esc(date)}<small${old ? ' class="is-old"' : ""}>${esc(ageTxt)}</small></span>
      <span class="ri__name">${mark(personLabel(cell(r,C.name)) || "без имени")}${listPhoneHtml(r)}</span>
      <span class="ri__dev">${mark(cell(r, C.device) || "—")}${riWhat(r, dk)}</span>
      <span class="ri__st">${stChip}</span>
      <span class="ri__sum">${dealKey(cell(r,C.type)) === "reminder" ? esc(remMeta(r).nextDate || "без срока") : money(dealKey(cell(r,C.type))==='internal'?(toNum(cell(r,C.partCost))||0)+(toNum(cell(r,C.extra))||0):cell(r,C.total))}</span>
    </div>`;
    return `<div class="item${menu}" role="button" tabindex="0" data-open="${esc(cell(r, C.num))}">
      <div class="item__top"><span class="item__num">№${mark(cell(r, C.num))}</span><span class="item__name">${mark(personLabel(cell(r,C.name)) || "без имени")}${listPhoneHtml(r)}</span>${stChip}</div>
      <div class="item__dev">${mark(cell(r, C.device) || "—")}${cell(r, C.issue) ? `<span class="item__issue"> · ${mark(cell(r, C.issue))}</span>` : ""}</div>
      <div class="item__meta"><span class="item__date">📅 ${esc(date || "—")}${ageTxt ? ` <em class="${old ? "is-old" : ""}">${esc(ageTxt)}</em>` : ""}</span>
        ${cell(r, C.master) ? `<span>🔧 ${mark(cell(r, C.master))}</span>` : ""}
        ${dk !== "repair" ? `<span class="chip">${esc(cell(r, C.type))}</span>` : ""}
        ${dk === "pawn" && pawnLeft(r) != null ? `<span class="chip${pawnLeft(r) < 0 ? " chip--bad" : ""}">${esc(pawnDue(pawnLeft(r)))}</span>` : ""}
        <span class="item__sum">${dealKey(cell(r,C.type)) === "reminder" ? esc(remMeta(r).nextDate || "без срока") : money(dealKey(cell(r,C.type))==='internal'?(toNum(cell(r,C.partCost))||0)+(toNum(cell(r,C.extra))||0):cell(r,C.total))}</span></div>
    </div>`;
  }
  // ── статус прямо из списка (v39, 03.10.2026) ──────────────────────────────────────
  // Владелец: «сделай возможным изменение статуса прямо из списка». Тап по статусу открывает тот же
  // цветной список, что в карточке (статусы по типу сделки); выбор просит подтверждения — статус
  // уходит клиенту уведомлением, случайный тап в списке не должен ничего отправить. Дальше — та же
  // запись, что «Сохранить» в карточке (save): группы, история, двери, уведомления. Если для статуса
  // нужна сумма или в заказе есть несохранённые правки — открывается карточка со статусом наготове.
  // Элемент списка стал <div role="button"> вместо <button>: кнопка внутри кнопки — невалидная разметка.
  function lstHtml(r, st) {
    const num = String(cell(r, C.num)).trim();
    const chip = `<span class="chip chip--${statusKind(st)}">${esc(stLabel(st) || "без статуса")}</span>`;
    if (!editable(C.status, r) || isSilent(st)) return chip;
    const open = S.lst?.num === num;
    const list = statusesFor(dealKey(cell(r, C.type)));
    const opts = list.includes(st) || !st ? list : [st, ...list];
    const menu = !open ? "" : S.lst.v
      ? `<div class="lst__menu"><p>«${esc(stLabel(S.lst.v))}» — ${["reminder","internal"].includes(dealKey(cell(r,C.type))) ? "этап сохранится без автоматических сообщений" : `клиенту уйдёт уведомление${groupOf(r)?.shared ? ", статус сменится у всех устройств группы" : ""}`}.</p>
        <div class="lst__row"><button type="button" class="btn btn--sm" data-act="lstsave" data-num="${esc(num)}">Сохранить</button><button type="button" class="btn btn--ghost btn--sm" data-act="lstback" data-num="${esc(num)}">Назад</button></div></div>`
      : `<div class="lst__menu" role="listbox">${opts.map(o => `<button type="button" class="dd__opt ${toneOf(C.status, o)}" data-act="lstpick" data-num="${esc(num)}" data-value="${esc(o)}" aria-pressed="${o === st}">${esc(stLabel(o))}</button>`).join("")}</div>`;
    return `<span class="lst${open ? " is-open" : ""}"><button type="button" class="chip chip--${statusKind(st)} lst__btn" data-act="lst" data-num="${esc(num)}" title="Сменить статус">${esc(stLabel(st) || "без статуса")} ▾</button>${menu}</span>`;
  }
  async function lstAct(act, t) {
    const num = t.dataset.num, r = S.byNum.get(num);
    const again = () => { const y = window.scrollY; render(); window.scrollTo(0, y); };
    if (act === "lst") { S.lst = S.lst?.num === num ? null : { num }; return again(); }
    if (act === "lstback") { S.lst = { num }; return again(); }
    if (!r) { S.lst = null; return again(); }
    if (act === "lstpick") {
      const v = t.dataset.value;
      if (v === cell(r, C.status)) { S.lst = null; return again(); }
      const other = [...S.dirty.keys()].some(k => k.startsWith(r.row + ":") && k !== r.row + ":" + C.status);
      const miss = needSum(v, dealKey(cell(r, C.type)), c => cell(r, c));
      if (other || miss != null) { // в карточку: там видно, что ещё не сохранено, и куда вписать сумму
        S.dirty.set(r.row + ":" + C.status, v); S.lst = null; location.hash = "#/" + num; // setDirty сверяет с открытой карточкой — в списке её нет
        setTimeout(() => miss != null ? askSum(miss, `Для «${v}» нужна сумма`) : toast(`№${num}: есть несохранённые правки — проверьте и нажмите «Сохранить»`, null, true), 300);
        return;
      }
      S.lst = { num, v }; return again();
    }
    if (act === "lstsave") {
      const v = S.lst?.num === num ? S.lst.v : null; if (!v) return;
      S.lst = null; S.dirty.set(r.row + ":" + C.status, v);
      await save(num);
    }
  }
  const listCls = () => "list" + (S.view === "rows" ? " list--rows" : "");
  const viewToggle = () => `<span class="viewtog"><button type="button" data-act="view" data-v="cards" aria-pressed="${S.view !== "rows"}" title="Карточками">▦</button><button type="button" data-act="view" data-v="rows" aria-pressed="${S.view === "rows"}" title="Строками, как в таблице">☰</button></span>`;

  function renderList() {
    const list = pick(), n = counts();
    const tabs = [["all", "Все"], ["reminders", "🔔 Напоминания", S.rows.filter(r => dealKey(cell(r, C.type)) === "reminder" && !isFinal(cell(r, C.status))).length], ["work", "В работе", n.work], ["stale", "⚡ Долго висят", n.stale], ["ready", "Готовы, ждут клиента", n.ready], ["done", "Выданы за 30 дней"] ];
    // Долгий вход включили, а это устройство ещё на часовом (v51) — одна кнопка, один раз.
    const longBar = S.authOn && !DEMO && S.token && !sidGet() && !inApp() ? `<div class="longbar">🔐 Можно не входить заново после простоя: <button type="button" class="btn btn--sm" data-act="longlogin">Запомнить вход на 30 дней</button></div>` : "";
    const pawns = S.q ? [] : S.rows.filter(r => dealKey(cell(r, C.type)) === "pawn" && pawnLeft(r) != null && pawnLeft(r) <= 1);
    const pawnBar = pawns.length ? `<div class="longbar pawnbar">⏰ Залоги — срок выкупа: ${pawns.map(r => `<a href="#/${esc(cell(r, C.num))}">№${esc(cell(r, C.num))} ${esc(cell(r, C.device) || "")} — ${esc(pawnDue(pawnLeft(r)))}</a>`).join(" · ")}</div>` : "";
    let body = longBar + pawnBar + (S.q ? "" : `<nav class="tabs">${tabs.map(([k, t, c]) =>
      `<button class="tab" data-tab="${k}" aria-pressed="${S.tab === k}">${t}${c != null ? `<small>${c}</small>` : ""}</button>`).join("")}${viewToggle()}</nav>`);
    body+=listFiltersHtml();
    if (S.q) {
      const one = S.q.startsWith("@c") ? clients().find(x => x.key === S.q.slice(1)) : null;
      const found = one ? [] : !isDigitQuery(S.q) ? findClients(S.q, 3) : [];
      body += one ? `<div class="section"><h2>Все заказы клиента: ${esc(one.name)}</h2><span>${list.length}</span></div>`
        : `<div class="section"><h2>Найдено</h2><span>${list.length}</span>${viewToggle()}</div>`;
      if (found.length) body += `<div class="clients">${found.map(c => { const p = phonesOf(c)[0];
        return `<button class="client" data-q="@${esc(c.key)}"><b>${mark(c.name)}</b><span>${c.count} ${ordersWord(c.count)}${p ? " · " + esc(p.text) : ""}${c.phones.size > 1 ? ` (+${c.phones.size - 1})` : ""}${c.aka.length ? " · также: " + esc(c.aka.slice(0, 2).join(", ")) : ""}</span><em>все заказы клиента →</em></button>`; }).join("")}</div>`;
    }
    if (!list.length) body += `<div class="empty">${S.q ? "Ничего не нашлось" : "Здесь пусто"}</div>`;
    else if (!S.q && S.tab === "work" && !S.listFilters.device.trim()) {
      const groups = new Map();
      for (const r of list) { const k = cell(r, C.status) || "без статуса"; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
      const rank = k => { const i = ORDER.findIndex(o => norm(k).startsWith(o)); return i < 0 ? 50 : i; };
      for (const [k, rs] of [...groups].sort((a, b) => rank(a[0]) - rank(b[0])))
        body += `<div class="section"><h2>${esc(stLabel(k))}</h2><span>${rs.length}</span></div><div class="${listCls()}">${rs.map(itemHtml).join("")}</div>`;
    } else {
      const shown = list.slice(0, S.limit);
      body += `<div class="${listCls()}" style="margin-top:14px">${shown.map(itemHtml).join("")}</div>`;
      if (list.length > shown.length) body += `<button class="more" data-act="more">Показать ещё (${list.length - shown.length})</button>`;
    }
    renderShell(body);
  }

  // Поле карточки: текст, число, список, подсказки или флажок — смотря по правилу таблицы.
  function fieldHtml(key, c, value, opts = {}) {
    const f = F[c]; if (!f) return "";
    const label = opts.label || f.label;
    const dirty = S.dirty.has(key + ":" + c);
    const v = dirty ? S.dirty.get(key + ":" + c) : value;
    if (f.calc) return opts.r ? `<div class="field"><span>${esc(label)} <small class="note">(считает таблица)</small></span><div class="ro">${esc(value || "—")}</div></div>` : "";
    const lock = !editable(c, opts.r) && !opts.force;
    if (lock) return `<div class="field"><span>${esc(label)} 🔒</span><div class="ro">${esc(value || "—")}</div>
      ${opts.row ? `<a class="btn btn--ghost" style="margin-top:6px" href="${sheetLink(opts.row, c)}" target="_blank" rel="noopener">Изменить в таблице ↗</a>` : ""}</div>`;
    const spell = f.spell ? ' spellcheck="true" lang="ru" autocorrect="on" autocapitalize="sentences"' : ' spellcheck="false" autocorrect="off" autocapitalize="off"';
    let input;
    if (S.bools.has(c)) {
      input = `<label class="check"><input type="checkbox" data-edit="${c}" ${isTrue(v) ? "checked" : ""}><b>${isTrue(v) ? "Да" : "Нет"}</b></label>`;
    } else if (S.opts[c]?.length && c !== C.status && !f.free) {
      return `<div class="field${dirty ? " is-dirty" : ""}"><span>${esc(label)}</span>${ddHtml(key, c, String(v ?? ""), S.opts[c])}</div>`;
    } else if (f.area || opts.area) {
      input = `<textarea data-edit="${c}" rows="3"${spell}>${esc(v)}</textarea>`;
    } else if (f.tel) {
      return telFieldHtml(c, label, v, dirty);
    } else {
      const shown = f.num && !dirty ? String(toNum(v) ?? v) : v;
      const dl = f.free && S.opts[c]?.length ? ` data-list="dl-${c}"` : "";
      input = `<input data-edit="${c}" value="${esc(shown)}"${c===C.name?' placeholder="Имя, телефон или № заказа"':""}${dl}${spell} ${f.num ? 'inputmode="decimal"' : f.tel ? 'inputmode="tel"' : ""}>` +
        (dl ? `<datalist id="dl-${c}">${S.opts[c].map(o => `<option value="${esc(o)}">`).join("")}</datalist>` : "");
    }
    return `<label class="field${dirty ? " is-dirty" : ""}"><span>${esc(label)}</span>${input}</label>`;
  }


  // ── несколько номеров у одного контакта (v42, 03.10.2026) ──────────────────────────
  // Владелец: «добавь возможность записать второй номер на один контакт прям в заявке». Номера
  // лежат в ОДНОЙ клетке (D у клиента, AI у того, кто на связи) с новой строки — так в базе уже
  // записаны 166 заказов, и это понимают все: уведомления шлют на каждый номер
  // (parsePhonesFromCell), Google Контакты кладут оба номера в контакт (processMultiplePhones),
  // книга клиентов оболочки склеивает клиента по любому из них. Здесь — только удобство ввода:
  // каждый номер своим полем и «＋ второй номер». Клетку с одним номером и пояснением вроде
  // «писать на вотсап» не дробим — делим, только когда номеров в ней два и больше.
  const telParts = v => Customer.format(v).split(/\r?\n|[,;/\\]+/).map(x=>x.trim()).filter(Boolean).length ? Customer.format(v).split(/\r?\n|[,;/\\]+/).map(x=>x.trim()).filter(Boolean) : [''];
  const telNorm = v => Customer.format(v);
  const telRow = (c, i, value) => `<div class="tel__row"><input data-edit="${c}" data-i="${i}" value="${esc(value)}" inputmode="tel" spellcheck="false" autocorrect="off" autocapitalize="off"${i ? ' placeholder="второй номер"' : ""}>${i ? `<button type="button" class="linkbtn tel__rm" data-act="telrm" data-c="${c}" title="Убрать этот номер">✕</button>` : ""}</div>`;
  function telFieldHtml(c, label, v, dirty) {
    const parts = telParts(v);
    return `<div class="field tel${dirty ? " is-dirty" : ""}"><span>${esc(label)}</span>${parts.map((x, i) => telRow(c, i, x)).join("")}
      <button type="button" class="linkbtn tel__add" data-act="teladd" data-c="${c}">＋ ${parts.length > 1 ? "ещё номер" : "второй номер"}</button></div>`;
  }
  // Значение клетки из всех полей номера: по строке на номер.
  const telJoin = c => [...$app.querySelectorAll(`[data-edit="${c}"]`)].map(i => i.value.trim()).filter(Boolean).join("\n");
  // Подставить номер целиком (выбор клиента из подсказок): лишние поля убрать.
  function telSet(c, v) {
    const rows = [...$app.querySelectorAll(`[data-edit="${c}"]`)];
    rows.slice(1).forEach(i => i.closest(".tel__row")?.remove());
    if (rows[0]) rows[0].value = v;
    const add = $app.querySelector(`[data-act="teladd"][data-c="${c}"]`); if (add) add.textContent = "＋ второй номер";
  }

  // ── выпадающие списки в стиле оболочки (v28, 01.10.2026) ─────────────────────
  // Владелец: «статусы лучше укомпоновать в выпадающем списке… все всплывающие списки
  // стилизованными и с разными цветами, как статусы». Свой список вместо <select>: у
  // системного нельзя покрасить пункты. Цвет статуса — по смыслу (statusKind), у мастера,
  // источника и т. п. — свой цвет у каждого значения (по месту в списке таблицы).
  // Выбор идёт через тот же data-choice, что и кнопки статусов, — вся логика одна.
  const TONES = 8;
  function toneOf(c, v) {
    if (!v) return "t-none";
    if (c === C.status) return "st-" + statusKind(v);
    const i = (S.opts[c] || []).indexOf(v);
    return i < 0 ? "t-none" : "t" + (i % TONES);
  }
  function ddHtml(key, c, value, opts, { allowEmpty = true, placeholder = "—" } = {}) {
    const list = opts.includes(value) || !value ? opts : [value, ...opts];
    const open = S.ddOpen === key + ":" + c, show = v => c === C.status ? stLabel(v) : v;
    return `<div class="dd${open ? " is-open" : ""}">
      <button type="button" class="dd__btn ${toneOf(c, value)}" data-act="dd" data-c="${c}" aria-expanded="${open}">${value ? esc(show(value)) : `<span class="dd__ph">${esc(placeholder)}</span>`}<i>▾</i></button>
      ${open ? `<div class="dd__list" role="listbox">${allowEmpty ? `<button type="button" class="dd__opt t-none" data-choice="${c}" data-value="">—</button>` : ""}${list.map(o =>
        `<button type="button" class="dd__opt ${toneOf(c, o)}" data-choice="${c}" data-value="${esc(o)}" aria-pressed="${o === value}">${esc(show(o))}</button>`).join("")}</div>` : ""}
    </div>`;
  }

  // Свой список вместо системного <select> (v77, 24.10.2026). Владелец: «в оболочке где-то были обычные всплывающие
  // списки стиля по умолчанию, как на айфоне — сделай как на сайте». Вид — как у статусов (.dd), пункты — золотом при
  // выборе. Значение — в скрытом поле с прежними data-атрибутами: выбор шлёт ему input и change, обработчики прежние.
  function selHtml(attrs, value, opts, placeholder = "—", disabled=false) {
    const list = opts.map(o => typeof o === "string" ? { v: o, t: o } : o), cur = list.find(o => o.v === (value ?? ""));
    const swatch=o=>/^#[0-9a-f]{6}$/i.test(o?.color||'')?`<span class="master-swatch" style="background:${o.color}" aria-hidden="true"></span>`:'';
    return `<div class="dd sel"><button type="button" class="dd__btn t-none" data-sel-btn aria-expanded="false" ${disabled?'disabled':''}>${cur && cur.v ? `<span>${swatch(cur)}${esc(cur.t)}</span>` : `<span class="dd__ph">${esc(placeholder)}</span>`}<i>▾</i></button>
      <div class="dd__list sel__list" role="listbox">${list.map(o => `<button type="button" class="dd__opt sel__opt" ${disabled?'disabled':''} data-sel-v="${esc(o.v)}" aria-pressed="${o.v === (value ?? "")}">${swatch(o)}${esc(o.t)}</button>`).join("")}</div>
      <input type="hidden" data-sel ${attrs} value="${esc(value ?? "")}"></div>`;
  }
  function choiceButtons(key, col, current, opts, kindOf) {
    const chosen = S.dirty.has(key + ":" + col) ? S.dirty.get(key + ":" + col) : current;
    const list = opts.includes(current) || !current ? opts : [current, ...opts];
    return `<div class="statuses">${list.map(o => `<button type="button" class="st st--${kindOf(o)}" data-choice="${col}" data-value="${esc(o)}" aria-pressed="${o === chosen}">${esc(col === C.status ? stLabel(o) : o)}</button>`).join("")}</div>`;
  }
  const typeOptions = () => [...new Set([...(S.opts[C.type]?.length ? S.opts[C.type] : ["Ремонт", "Выкуп", "Выкуп на запчасти", "Trade-in", "Продажа б/у", "Продажа нового", "Продажа запчастей", "Залог", "Другое"]), "Напоминание", "Внутренний ремонт"])];

  // Деньги по типу сделки: что считаем «остаётся нам».
  function moneySummary(key, val, r) {
    const n = c => toNum(val(c)) ?? 0;
    if(key==='internal')return `Расходы сервиса: <b>${money(n(C.partCost)+n(C.extra))}</b> <span class="note">запчасти и сторонние расходы; выручка 0 ₽</span>`;
    if (key === "buyback" || key === "parts") return `Отдали клиенту: <b>${n(C.buyback).toLocaleString("ru-RU")} ₽</b> <span class="note">(маржа — при продаже)</span>`;
    if (key === "pawn") { // v73
      const given = n(C.buyback), back = n(C.total), gain = back - given, pct = given ? Math.round(gain / given * 1000) / 10 : 0;
      const left = pawnLeft(r, val), until = String(val(C.pawnUntil) || "").trim();
      return `Выдали <b>${given.toLocaleString("ru-RU")} ₽</b> · вернёт <b>${back.toLocaleString("ru-RU")} ₽</b> · наш доход при выкупе: <b>${gain.toLocaleString("ru-RU")} ₽</b>${given ? ` <span class="note">(${pct}%)</span>` : ""}`
        + `<div class="note">${until ? `Выкупить до ${esc(until)}${left != null ? " · " + pawnDue(left) : ""}` : "Срок выкупа не задан — поставьте «Выкупить до» или кнопку срока выше"}<br>Не выкупит — устройство наше, себестоимость при продаже — ${given.toLocaleString("ru-RU")} ₽.</div>`;
    }
    let m, how;
    if (key === "tradein") { m = n(C.total) + n(C.buyback) - n(C.partCost) - n(C.extra); how = "доплата + зачёт − закупка выданного − расходы"; }
    else { m = n(C.total) - n(C.partCost) - n(C.extra); how = key.startsWith("sale") ? "цена − себестоимость − расходы" : "итого − закупка запчастей − сторонний мастер / расходы"; }
    let extra = "";
    if (key === "sale_used" && val(C.linked)) {
      const src = S.byNum.get(String(val(C.linked)).trim());
      if (src) extra = `<div class="note">Устройство из сделки №${esc(val(C.linked))}: выкуплено за ${money(cell(src, C.buyback)) || "—"}</div>`;
    }
    const d = parseDiscount(val(C.discount)), q = toNum(val(C.total)), pay = val(C.payment), up = payUp(pay) && !["buyback", "parts", "pawn"].includes(key);
    const cr = TIN_TYPES.includes(key) ? (toNum(val(C.buyback)) || 0) : 0; // зачёт трейд-ина (v71: AE этой же строки)
    const b = q != null ? baseOf(q, d, up ? pay : "", cr) : null;
    const dline = (d || up) && q != null ? `<div class="note">${d ? `Без скидки ${b.toLocaleString("ru-RU")} ₽ · скидка ${discText(d)}${d.pct != null ? ` (−${discRub(d, b).toLocaleString("ru-RU")} ₽)` : ""}` : `Без наценки ${b.toLocaleString("ru-RU")} ₽`}${up ? ` · +10% за оплату «${esc(pay)}»${cr ? " с доплаты" : ""}` : ""}${cr ? "" : ` · клиент платит ${q.toLocaleString("ru-RU")} ₽`}</div>` : "";
    if (cr) extra += `<div class="note">🔄 Трейд-ин: зачёт ${money(cr)} → клиент доплачивает <b>${money(Math.max(0, (q ?? 0) - cr)) || "0 ₽"}</b></div>`;
    // У ремонта это и есть «Чистая работа» — колонка R таблицы (она же Q − S − T), здесь — на лету.
    const title = key === "repair" || key === "other" ? "Чистая работа (остаётся нам)" : "Остаётся нам";
    return `${title}: <b>${m.toLocaleString("ru-RU")} ₽</b> <span class="note">(${how})</span>${dline}${extra}`;
  }

  // ── типовые неисправности и работы (v18, 28.09.2026) ─────────────────────────
  // Списки собраны из самой базы: самые частые формулировки колонок F и G за последние
  // ~3000 заказов, без опечаток и дублей («не вкл» = «Не включается»). Чип дописывает
  // фразу в поле через точку — так в базе и пишут («Не включается. Требуется
  // диагностика»); повторное нажатие убирает фразу. Своё можно дописать руками, как раньше.
  const FAMILIES = [
    ["tablet", /ipad|айпад|планшет|галакси таб|galaxy tab|\btab\b|matepad|pad \d/],
    ["phone", /iphone|айфон|смартфон|телефон|samsung|galaxy|xiaomi|redmi|poco|honor|huawei|realme|oneplus|pixel|nokia|tecno|infinix|vivo|oppo|zenfone|rog ?phone|nothing ?phone|cmf ?phone|meizu|(?:motorola|moto)\s*(?:moto\s*)?(?:[geczx]\d|xt\d|edge|razr|one)|blackview\s*bv|doogee\s*[snvx]\d|oukitel\s*(?:wp|c|k)\d|ulefone\s*(?:armor|note|power)|sony\s*xperia|самсунг|галакси|сяоми|ксиоми|редми|поко|хонор|хуавей|хуавэй|реалми|техно|инфиникс|виво|оппо|андроид/],
    ["watch", /watch|часы/],
    ["audio", /airpods|наушник|колонк|jbl|marshall|beats/],
    ["console", /playstation|ps ?[345]\b|xbox|nintendo|switch|джойстик|геймпад|dual ?sen|dualshock/],
    ["desktop", /imac|аймак|mac ?mini|мак ?мини|mac ?studio|mac ?pro|мак ?студио|системн|моноблок|\bпк\b|компьютер/],
    ["laptop", /macbook|макбук|ноутбук|notebook|laptop|ультрабук|asus|acer|lenovo|\bhp\b|dell|msi|matebook|magicbook|thinkpad/],
  ];
  function familyOf(device) { const s = norm(device); if(/magicbook|matebook/.test(s))return 'laptop'; return (FAMILIES.find(([, re]) => re.test(s)) || ["other"])[0]; }
  const TYPICAL = {
    issue: {
      all: ["Не включается", "Требуется диагностика", "Не заряжается", "Попадание влаги", "Перезагружается", "Выключается", "Греется", "Нет изображения", "Нет звука", "Тормозит"],
      phone: ["Разбит дисплей", "Разбито стекло дисплея", "Необходима замена АКБ", "Быстро разряжается", "Вздулся АКБ", "Разбита задняя крышка", "Разбито стекло камеры", "Не работает сенсор", "Полосы на дисплее", "Завис на яблоке", "Забыли пароль", "Не работает камера", "Не работает кнопка Home", "Не работает динамик", "Не работает микрофон", "Не ловит сеть"],
      tablet: ["Разбит дисплей", "Разбито стекло дисплея", "Необходима замена АКБ", "Быстро разряжается", "Не работает сенсор", "Завис на яблоке", "Забыли пароль", "Не работает кнопка Home"],
      laptop: ["Разбита матрица", "Не работает клавиатура", "Не работает тачпад", "Необходима замена АКБ", "Быстро разряжается", "Профилактика", "Шумит", "Нет подсветки", "Полосы на дисплее", "Переустановка ОС", "Необходима установка ПО", "Замена HDD на SSD", "Не грузится ОС"],
      desktop: ["Профилактика", "Шумит", "Переустановка ОС", "Необходима установка ПО", "Замена HDD на SSD", "Не грузится ОС", "Нет подсветки"],
      watch: ["Разбит дисплей", "Необходима замена АКБ", "Быстро разряжается", "Не работает сенсор"],
      audio: ["Не заряжается кейс", "Не работает наушник", "Тихий звук", "Быстро разряжается"],
      console: ["Дрейф стика", "Не работает кнопка", "Не читает диски", "Нет изображения", "Шумит"],
      other: [],
    },
    work: {
      all: ["Диагностика", "Без ремонта", "Ремонт нецелесообразен", "Восстановление после залития", "Ремонт платы"],
      phone: ["Замена АКБ", "Замена дисплея (оригинал)", "Замена дисплея (копия)", "Замена стекла дисплея (переклейка)", "Замена задней крышки", "Замена стекла камеры", "Замена камеры", "Замена нижнего шлейфа", "Замена разъёма зарядки", "Замена динамика", "Замена кнопки Home", "Прошивка без потери данных", "Прошивка с потерей данных", "Чистка", "Защитное стекло в подарок"],
      tablet: ["Замена АКБ", "Замена дисплея", "Замена сенсора", "Замена разъёма зарядки", "Прошивка", "Чистка"],
      laptop: ["Профилактика (чистка и замена термопасты)", "Замена АКБ", "Замена матрицы", "Замена клавиатуры", "Замена топкейса", "Замена тачпада", "Замена кейкапов", "Замена HDD на SSD", "Установка ОС", "Установка ПО", "Увеличение памяти"],
      desktop: ["Профилактика (чистка и замена термопасты)", "Замена HDD на SSD", "Установка ОС", "Установка ПО", "Увеличение памяти", "Замена блока питания"],
      watch: ["Замена АКБ", "Замена дисплея", "Замена стекла"],
      audio: ["Замена АКБ", "Чистка", "Замена наушника"],
      console: ["Замена стика", "Чистка", "Профилактика (чистка и замена термопасты)", "Замена кнопки"],
      other: ["Чистка", "Установка ПО"],
    },
  };
  // Дополняем привычные фразы, не меняя текст прежних заказов.
  const TIP_EXTRA = {
    issue: {
      phone: ["Не работает Face ID", "Не работает Touch ID", "Не работает NFC", "Не работает Wi-Fi", "Не работает Bluetooth", "Не работает вибрация", "Не работает беспроводная зарядка", "Не видит SIM-карту", "Не слышно собеседника"],
      tablet: ["Не работает Face ID", "Не работает Touch ID", "Вздулся АКБ", "Разъём зарядки повреждён", "Не работает Wi-Fi", "Не работает микрофон", "Не работает камера"],
      laptop: ["Повреждены петли", "Повреждён корпус", "Не работает камера", "Не работает микрофон", "Не работает Wi-Fi", "Не работает USB-порт", "Вздулся АКБ", "Не видит накопитель"],
      desktop: ["Не видит накопитель", "Не работает USB-порт", "Не работает Wi-Fi", "Не работает камера", "Не работает блок питания"],
      watch: ["Отклеился дисплей", "Вздулся АКБ", "Не работает колесо Digital Crown", "Не работает кнопка", "Не подключается к телефону"],
      audio: ["Не заряжается наушник", "Не подключается Bluetooth", "Не работает микрофон", "Хрипит звук", "Не заряжается колонка"],
      console: ["Повреждён HDMI-разъём", "Перегревается", "Не подключается геймпад", "Не работает привод", "Не заряжается геймпад"]
    },
    work: {
      phone: ["Замена микрофона", "Замена вибромотора", "Чистка разъёма зарядки", "Чистка динамиков", "Перенос данных", "Восстановление данных", "Диагностика Face ID", "Диагностика Touch ID"],
      tablet: ["Замена задней крышки", "Замена динамика", "Перенос данных", "Восстановление после залития"],
      laptop: ["Замена разъёма зарядки", "Замена динамика", "Замена вентилятора", "Ремонт петель", "Перенос данных", "Восстановление данных", "Замена дисплейного модуля в сборе"],
      desktop: ["Замена вентилятора", "Замена дисплея", "Перенос данных", "Восстановление данных"],
      watch: ["Проклейка дисплея", "Замена кнопки", "Ремонт Digital Crown", "Полировка стекла", "Чистка после влаги"],
      audio: ["Замена разъёма зарядки", "Ремонт кейса", "Замена динамика", "Замена микрофона"],
      console: ["Замена HDMI-разъёма", "Ремонт привода", "Замена термопасты", "Ремонт геймпада"]
    }
  };
  const MAC_FLEX_WORKS=['Ремонт шлейфа дисплея','Ремонт шлейфа подсветки дисплея'];
  function flexRelevant(device,issue) {
    const t=norm(issue);
    const broken=/(?:разбит[а-я]*|тресн[а-я]*|лопну[а-я]*|трещин[а-я]*|скол[а-я]*)[^.;\n]{0,25}(?:матриц|диспле|экран)|(?:матриц|диспле|экран)[^.;\n]{0,25}(?:разбит|тресн|лопну|трещин|скол)/.test(t);
    return /macbook|макбук/i.test(device)&&!broken&&/диспле|экран|матриц|мерца|полос|подсвет|гаснет|потух|изображ/.test(t);
  }
  function rankedWorkTips(list,device,issue) {
    return flexRelevant(device,issue)?[...MAC_FLEX_WORKS,...list.filter(x=>!MAC_FLEX_WORKS.includes(x))]:list;
  }
  function tipPhrases(kind, fam, device = "") {
    const text=norm(device), apple=/iphone|айфон|ipad|айпад|mac|мак|apple|airpods/.test(text);
    const home=/(?:iphone|айфон) (?:[4-8](?:s| plus)?|se)\b/.test(text);
    const face=/iphone|айфон/.test(text)&&!home||/(?:ipad|айпад) pro/.test(text);
    const touch=/(?:iphone|айфон) (?:5s|[6-8](?:s| plus)?|se)\b/.test(text)||/ipad|айпад|macbook|макбук/.test(text);
    return [...new Set([...(TYPICAL[kind][fam]||[]),...(TIP_EXTRA[kind][fam]||[]),...(kind==="work"&&/macbook|макбук/i.test(device)?MAC_FLEX_WORKS:[]),...TYPICAL[kind].all])].filter(p=>
      (!device||apple||!/яблоке|кнопк[аи] Home|Face ID|Touch ID/.test(p))&&
      (!device||fam!=="phone"||home||!/кнопк[аи] Home/.test(p))&&
      (!device||!/^Не работает Face ID|^Диагностика Face ID/.test(p)||face)&&
      (!device||!/^Не работает Touch ID|^Диагностика Touch ID/.test(p)||touch)&&
      (!/колонк|jbl|marshall/.test(text)||!/кейс|наушник/.test(p))&&
      (fam!=="desktop"||p!=="Не заряжается")&&(fam!=="audio"||p!=="Нет изображения"));
  }
  const cap = s => String(s ?? "").charAt(0).toUpperCase() + String(s ?? "").slice(1);
  // Фразы поля: куски между точкой, «;» и переводом строки. Запятую не трогаем — ею перечисляют.
  const sentences = text => String(text ?? "").split(/[.;\n]+/).map(s => s.trim()).filter(Boolean);
  const hasPhrase = (text, p) => sentences(text).some(s => norm(s) === norm(p));
  function addPhrase(text, p) { const t = String(text ?? "").trim().replace(/[.;,\s]+$/, ""); return t ? t + ". " + p : p; }
  function removePhrase(text, p) {
    const toks = String(text ?? "").split(/([.;\n]+\s*)/), out = [];
    for (let i = 0; i < toks.length; i += 2) if (norm(toks[i]) !== norm(p)) out.push(toks[i] + (toks[i + 1] ?? ""));
    return out.join("").replace(/^[.;\s]+/, "").replace(/[.;\s]+$/, "");
  }
  // Видны первые 8 (частые для этой техники) и уже выбранные; остальные — под «ещё».
  const TIPS_SHOWN = 8;
  // Порядок — по тому, как часто фраза встречается в заказах этой техники (v76, 23.10.2026). Владелец: «самые часто
  // используемые неисправности и виды работ перенеси в верх списка». До v76 порядок был ручной (снят с базы 28.09)
  // и не менялся. Считается по последним 4000 заказам: заказ засчитывается фразе, если в поле есть предложение,
  // которое ей равно или с неё начинается; при равенстве — прежний порядок. Пересчёт — после загрузки и изменения строки базы.
  function tipsOrder(kind, fam, device = "") {
    const key = kind + "|" + fam + "|" + norm(device), hit = (S.tipFreq ||= {})[key];
    if (hit && hit.n === S.rows.length && hit.rev === S.tipRevision) return hit.list;
    const base = tipPhrases(kind, fam, device), keys = base.map(norm), cnt = base.map(() => 0);
    const col = kind === "issue" ? C.issue : C.work;
    for (const r of S.rows.slice(-4000)) {
      if (fam !== "other" && familyOf(cell(r, C.device)) !== fam) continue;
      const ss = sentences(cell(r, col)).map(norm); if (!ss.length) continue;
      keys.forEach((k, i) => { if (ss.some(x => x === k || x.startsWith(k))) cnt[i]++; });
    }
    const list = base.map((p, i) => ({ p, i, n: cnt[i] })).sort((a, b) => b.n - a.n || a.i - b.i).map(x => x.p);
    S.tipFreq[key] = { n: S.rows.length, rev:S.tipRevision, list };
    return list;
  }
  function refreshDeviceTips(key,r) {
    const val=serviceValues(key,r),device=val(C.device),fam=familyOf(device);
    for(const [kind,col] of [['issue',C.issue],['work',C.work]]){const block=$app.querySelector(`[data-tip="${col}"]`)?.closest('.tchips');if(block)block.outerHTML=typicalHtml(kind,col,fam,val(col),device);}
  }
  function typicalHtml(kind, c, fam, text, device = "") {
    const key=curKey(),r=key==='new'?null:S.rows.find(x=>x.row===key);
    const list = kind==='work'?rankedWorkTips(tipsOrder(kind,fam,device),device,serviceValues(key,r)(C.issue)):tipsOrder(kind,fam,device);
    const open = S.tipsOpen?.has(c);
    const more = list.filter((p, i) => i >= TIPS_SHOWN && !hasPhrase(text, p)).length;
    return `<div class="tchips${open ? " is-open" : ""}">${list.map((p, i) => `<button type="button" class="tchip${i >= TIPS_SHOWN && !hasPhrase(text, p) ? " tchip--more" : ""}" data-tip="${c}" data-text="${esc(p)}" aria-pressed="${hasPhrase(text, p)}">${esc(p)}</button>`).join("")}${
      more ? `<button type="button" class="tchip tchip--toggle" data-act="tmore" data-c="${c}">${open ? "свернуть" : "ещё " + more + " ▾"}</button>` : ""}</div>`;
  }

  // ── работы из прайса сайта ─────────────────────────────────────────────────
  // Прайс ремонта уже лежит на сайте (/data/services.json, 1001 услуга): модель, работа,
  // вариант запчасти, цена клиенту, гарантия. Добавленная работа
  // дописывается в «Выполненные работы», её цена прибавляется к «Итого», запчасть с
  // поставщиком и закупкой встаёт строкой в «Запчасти», гарантия — если больше прежней.
  // Работа, закупка и поставщик (v74, 23.10.2026) — НЕ из файла сайта: до v74 они лежали в нём, и закупку видел
  // любой. Теперь их кладёт scripts/crm_supplier_prices.py на скрытый лист «CRM — прайс ремонта» книги БАЗА, а
  // оболочка читает его входом пользователя и подмешивает к услугам по «устройство|работа|вариант|№ повтора»
  // (у модели бывают две одинаковые строки с разной ценой — номер по порядку, порядок у файла и листа один).
  // Лист не прочитался — прайс работает, но без «= работа + запчасть» и без закупки в «Запчастях».
  // В ?demo работа и закупка выдуманные: работа — четверть цены (1000–6000 ₽), запчасть — остальное.
  // v75 (23.10.2026, план 93 §11.61): у вариантов iPhone закупка бывает «Виталя (полка)» — деталь Витали с нашей полки
  // дешевле MOS и Liberti. Без строки ниже «Работа из прайса» ставила пустое «Откуда», а сводка — «MosLCD».
  const SRC_NAME = [[/mos-?lcd/i, "MosLCD"], [/wepro/i, "WePro"], [/macsuper/i, "MacSuper"], [/liberti/i, "Liberti"], [/partslog/i, "PartsLog"], [/detaliapple/i, "DetaliApple"], [/витал/i, "Виталя Ростов"], [/skymob|скай ?моби/i, "Скаймоби"]];
  const OP_PART = { "замена дисплея": "Дисплейный модуль", "замена аккумулятора": "АКБ", "замена заднего стекла": "Задняя крышка", "замена задней крышки": "Задняя крышка", "замена стекла": "Стекло дисплея",
    "замена стекла камеры": "Стекло камеры", "замена камеры": "Камера", "замена динамика": "Динамик", "замена клавиатуры": "Клавиатура", "замена корпуса": "Корпус",
    "замена матрицы без крышки": "Матрица", "замена накопителя (ssd)": "SSD", "замена нижнего шлейфа": "Нижний шлейф", "замена разъёма зарядки": "Разъём зарядки",
    "замена сенсора": "Тачскрин", "замена тачпада": "Трекпад", "замена шлейфа": "Шлейф", "замена материнской платы": "Материнская плата" };
  for (const [op,part] of Object.entries(OP_PART)) OP_PART[norm(op)] = part;
  const SVC_SHEET = "CRM — прайс ремонта";
  async function loadServices(force=false) {
    if (!force && S.svc?.list || S.svc?.loading) return;
    const previous = S.svc; S.svc = { ...previous, loading: true };
    try {
      const [j, cost] = await Promise.all([
        fetch("/data/services.json", { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error("прайс не ответил (" + r.status + ")"); return r.json(); }),
        DEMO ? null : api(`/values/${encodeURIComponent(`'${SVC_SHEET}'!A2:I`)}`).catch(e => ({ error: e.message }))]);
      const list = (j.services || []).filter(x => x.device && x.operation);
      if (DEMO) for (const x of list) {
        const w = Math.min(6000, Math.max(1000, Math.round(x.price / 400) * 100));
        if (x.variant && OP_PART[norm(x.operation)] && x.price > w) Object.assign(x, { work: w, part_cost: x.price - w, part_source: "MOS-LCD" });
      } else if (!cost.error) {
        // A устройство, B работа, C вариант, D № повтора, E цена клиенту, F работа, G закупка, H поставщик
        const by = new Map((cost.values || []).map(([d, o, v, n, , w, c, s, item]) => [`${d}|${o}|${v || ""}|${toNum(n) || 1}`, { w: toNum(w), c: toNum(c), s: s || "", item: item || "" }]));
        const seen = new Map();
        for (const x of list) {
          const b = `${x.device}|${x.operation}|${x.variant || ""}`, n = (seen.get(b) || 0) + 1, y = by.get(b + "|" + n);
          seen.set(b, n);
          if (!y) continue;
          if (y.w) x.work = y.w;
          if (y.c) x.part_cost = y.c;
          if (((x.family === "mac" && x.operation === "замена аккумулятора") || x.operation === "замена заднего стекла") && y.w && y.c) x.part_price = x.price - y.w;
          if (y.s) x.part_source = y.s;
          if (y.item) x.part_item = y.item;
        }
      }
      // v83 (24.10.2026): варианты одной услуги — отдельными строками. Владелец: «добавь в оболочку и в общий прайс прошивку
      // айфона через режим восстановления: с потерей данных 1500, без потери данных 2500». В прайсе это одна услуга
      // «установка ПО» с вариантами (options, подпись — примечание строки листа), и до v83 оболочка видела только первую
      // цену: прошивку без потери данных, переклейку «без гарантии», заднее стекло «оригинал», диагностику iMac с разборкой
      // нельзя было выбрать. Разворачиваем, только если подписи разные: одинаковые («запчастей нет — цена целиком за
      // работу» у двух групп профилактики) — это не варианты, а пересечение групп в листе. Работа и закупка с листа CRM
      // относятся к первому варианту (он и есть строка услуги), у остальных их нет.
      const flat = [];
      for (const x of list) {
        const opts = Array.isArray(x.options) ? x.options : [];
        if (opts.length < 2 || new Set(opts.map(o => norm(o.label || ""))).size < opts.length || opts.some(o => !String(o.label || "").trim())) { flat.push(x); continue; }
        opts.forEach((o, i) => {
          const y = { ...x, price: o.price || 0, price_is_from: !!o.from, price_free: !!o.free, variant: [x.variant, o.label].filter(Boolean).join(", "), opt: true };
          delete y.options;
          if (i) { delete y.work; delete y.part_cost; delete y.part_source; }
          flat.push(y);
        });
      }
      list.splice(0, list.length, ...flat);
      S.svc = { list, devices: [...new Set((j.services || []).map(x => x.device))], costError: cost?.error || "" };
    } catch (e) { S.svc = { ...previous, loading: false, error: e.message }; }
  }
  // Модель из поля «Устройство»: самое длинное имя прайса, все слова которого есть в тексте
  // («iPhone 13 Pro Max» → «iPhone 13 Pro Max», а не «iPhone 13»). Скобки с годами не в счёт.
  // ── Mac по записи в заказе (v59, 09.10.2026) ─────────────────────────────────────────
  // Владелец: «когда вбиваешь работу из прайса — устройство определял не только айфоны, но и макбуки, и
  // предлагал запчасти именно на него». Макбуки в базе пишут номером модели («Macbook air a1466», «Macbook
  // Pro 13" A1708» — 1063 записи), а в прайсе они названы поколениями («MacBook Pro 13" Intel (2016–2020)»,
  // «M1–M5»): поиск по словам названия их не находил, а «Pro 13" A1708» и вовсе узнавал как «(2009–2015)» —
  // скобки отбрасывались. Теперь сначала номер модели (A1466 → «MacBook Air 13" Intel»), потом чип,
  // диагональ и год. Неоднозначное («MacBook Air 13"» без чипа и года) не угадываем — модель выбирается в списке.
  const MAC_A = {
    'MacBook Neo': "A3404",
    'MacBook Pro 17" (2006–2011)': "A1151 A1212 A1229 A1261 A1297",
    'MacBook Air 11" (2010–2015)': "A1370 A1465",
    'MacBook Air 13" Intel (2010–2020)': "A1237 A1304 A1369 A1466 A1932 A2179",
    'MacBook 12" Retina (2015–2017)': "A1534",
    'MacBook Air 13" M5': "A3449", 'MacBook Air 15" M5': "A3448",
    'MacBook Air 13" M1': "A2337", 'MacBook Air 13" M2': "A2681", 'MacBook Air 13" M3': "A3113", 'MacBook Air 13" M4': "A3240",
    'MacBook Air 15" M2–M4': "A2941 A3114 A3241",
    'MacBook Pro 13" (2009–2015)': "A1278 A1425 A1502",
    'MacBook Pro 13" Intel (2016–2020)': "A1706 A1708 A1989 A2159 A2251 A2289",
    'MacBook Pro 13" M1/M2': "A2338",
    'MacBook Pro 14" M1–M5': "A2442 A2779 A2918 A2992 A3112 A3185 A3401 A3434",
    'MacBook Pro 15" (2008–2015)': "A1286 A1398",
    'MacBook Pro 15" Intel (2016–2019)': "A1707 A1990",
    'MacBook Pro 16" Intel (2019)': "A2141",
    'MacBook Pro 16" M1–M5': "A2485 A2780 A2991 A3186 A3403",
    'iMac 21.5" Intel': "A1311 A1418 A2116", 'iMac 24" M1 и новее': "A2438 A2439 A2873 A2874 A3137 A3247", 'iMac 27" Intel': "A1312 A1419 A2115",
    "Mac mini": "A1347 A1993 A2348 A2686 A2816 A3238 A3239",
  };
  const MAC_BY_A = new Map(Object.entries(MAC_A).flatMap(([d, list]) => list.split(" ").map(a => [a.toLowerCase(), d])));
  function macDevice(text) {
    // «а1398» — русская «а» перед номером модели; «pro 1502» — номер без буквы (годы 2000–2030 не путаем).
    const t = " " + String(text || "").toLowerCase().replace(/[”″“"']/g, '" ').replace(/ё/g, "е").replace(/(^|[^a-zа-я])а(?=\s?-?\d{4}\b)/g, "$1a") + " ";
    if (!/mac|мак|imac|аймак/.test(t)) return "";
    const a = (t.match(/\ba\s?-?(1\d{3}|2\d{3}|3\d{3})\b/) || [])[1];
    if (a && MAC_BY_A.has("a" + a)) return MAC_BY_A.get("a" + a);
    for (const n of t.match(/\b[123]\d{3}\b/g) || []) if ((+n < 2000 || +n > 2030) && MAC_BY_A.has("a" + n)) return MAC_BY_A.get("a" + n);
    if (/neo|нео/.test(t)) return "MacBook Neo";
    const chip = +(t.replace(/м([1-6])/g, "m$1").match(/\bm([1-6])\b/) || [])[1] || 0;
    const size = +(t.match(/(?:^|[^\da-z])(11|12|13|14|15|16|17|21|24|27)(?:[.,]\d)?\s*(?:"|дюйм|inch|\s|$)/) || [])[1] || 0;
    const year = +(t.match(/\b(20[012]\d)\b/) || [])[1] || 0;
    const intel = /intel|интел|touch ?bar|тачбар/.test(t) || (year && year <= 2020 && !chip);
    if (/mac ?mini|macmini|мак ?мини/.test(t)) return "Mac mini";
    if (/imac|аймак/.test(t)) return size === 27 ? 'iMac 27" Intel' : size === 24 || chip ? 'iMac 24" M1 и новее' : size === 21 ? 'iMac 21.5" Intel' : "";
    if (size === 12 && !chip) return 'MacBook 12" Retina (2015–2017)';
    if (/air|эйр/.test(t)) {
      if (size === 11) return 'MacBook Air 11" (2010–2015)';
      if (chip === 5 && size === 15) return 'MacBook Air 15" M5';
      if (chip >= 2 && chip <= 4 && size === 15) return 'MacBook Air 15" M2–M4';
      if (chip >= 1 && chip <= 5) return `MacBook Air 13" M${chip}`;
      return intel ? 'MacBook Air 13" Intel (2010–2020)' : "";
    }
    if (/pro|про/.test(t)) {
      if (size === 17) return 'MacBook Pro 17" (2006–2011)';
      if (size === 14) return chip === 6 ? 'MacBook Pro 14" M6' : 'MacBook Pro 14" M1–M5';
      if (chip === 6) return "";
      if (size === 16) return chip ? 'MacBook Pro 16" M1–M5' : intel || year === 2019 ? 'MacBook Pro 16" Intel (2019)' : "";
      if (chip) return size === 13 || (!size && chip <= 2) ? 'MacBook Pro 13" M1/M2' : "";
      if (size === 13 && year) return year <= 2015 ? 'MacBook Pro 13" (2009–2015)' : 'MacBook Pro 13" Intel (2016–2020)';
      if (size === 15 && year) return year <= 2015 ? 'MacBook Pro 15" (2008–2015)' : 'MacBook Pro 15" Intel (2016–2019)';
      if (/touch ?bar|тачбар/.test(t)) return size === 15 ? 'MacBook Pro 15" Intel (2016–2019)' : size === 13 ? 'MacBook Pro 13" Intel (2016–2020)' : "";
    }
    return "";
  }
  // v157 (29.12.2026): позиция полки может покрывать несколько поколений сразу —
  // «LCD Матрица MacBook Air 13 A2681 / A3113 / A3240 Оригинал» это M2/M3/M4. macDevice возвращает
  // модель первого номера (A2681 → M2), и заказ M4 такую позицию не видел (заказ 8020, 2 шт на полке).
  // Здесь — все модели прайса, чьи номера есть в строке, плюс обычное распознавание.
  function macModelsOf(text) {
    const t = " " + String(text || "").toLowerCase().replace(/[”″“"']/g, '" ').replace(/ё/g, "е").replace(/(^|[^a-zа-я])а(?=\s?-?\d{4}\b)/g, "$1a") + " ";
    const out = new Set();
    for (const m of t.matchAll(/\ba\s?-?([123]\d{3})\b/g)) { const d = MAC_BY_A.get("a" + m[1]); if (d) out.add(d); }
    for (const n of t.match(/\b[123]\d{3}\b/g) || []) if ((+n < 2000 || +n > 2030) && MAC_BY_A.has("a" + n)) out.add(MAC_BY_A.get("a" + n));
    const one = macDevice(text); if (one) out.add(one);
    return out;
  }
  // Подпись и порядок кнопок поколений MacBook на складе (v159). Канонические имена — из MAC_A
  // («MacBook Air 13" M1»); у Intel годы не нужны, у старых Pro без чипа — нужны.
  const skMacLabel = m => m.replace(/^MacBook\s*/, "").replace(/"/g, "").replace(/\s*\(([^)]*)\)/, (_s, y) => /intel/i.test(m) ? "" : " " + y);
  function skMacRank(m) {
    const line = /air/i.test(m) ? 0 : /pro/i.test(m) ? 1 : 2;
    const size = +(m.match(/(\d{2})"/) || [])[1] || 0;
    const year = +(m.match(/\b(20\d\d)\b/) || [])[1] || 0;
    const chip = +(m.match(/\bm(\d)/i) || [])[1] || 0;
    return line * 100000 + size * 1000 + (year ? year - 2000 : chip ? 50 + chip : 99);
  }
  function matchDevice(text) {
    // Mac — по номеру модели, чипу, диагонали и году (v59); неоднозначный Mac не угадываем словами названия.
    if (/mac|мак|imac|аймак/i.test(String(text || ""))) { const m = macDevice(text); return m && (S.svc?.devices || []).includes(m) ? m : ""; }
    const s = " " + norm(text).replace(/["”]/g, "") + " ";
    let best = null, bestLen = 0;
    for (const d of S.svc?.devices || []) {
      const words = norm(d.replace(/\(.*?\)/g, "")).replace(/["”]/g, "").split(/\s+/).filter(Boolean);
      if (words.length && words.every(w => s.includes(" " + w + " ") || s.includes(" " + w)) && words.join(" ").length > bestLen) { best = d; bestLen = words.join(" ").length; }
    }
    if (best) return best;
    const fam = familyOf(text);
    return fam === "laptop" && !/mac/.test(norm(text)) ? "Ноутбуки на Windows" : fam === "phone" && !/iphone/.test(norm(text)) ? "Смартфон Android" : fam === "desktop" && !/mac/.test(norm(text)) ? "ПК / системный блок" : "";
  }
  // Как говорят в сервисе → как написано в прайсе.
  // v83: у «по / прошивка» убран синоним «по» — он совпадал внутри любого слова («под привязку», «после залития»).
  const PP_SYN = [[/^акб|^батар|^аккум/, ["аккумулятор"]], [/^экран|^диспл/, ["диспле", "матриц"]], [/^крышк|^задн/, ["заднего стекла", "корпус"]],
    [/^ссд|^ssd|^диск/, ["ssd", "накопител", "диск"]], [/^клав/, ["клавиатур"]], [/^тач|^трек/, ["тачпад", "сенсор"]], [/^зарядк|^разъ/, ["разъёма зарядки", "разъема зарядки"]],
    [/^чистк|^профил/, ["профилактик"]], [/^по$|^po$|^программ|^софт|^приложен/, ["установка по"]], [/^(?:ос|os|oc|оc|oс)$|^систем|^macos$|^макос$/, ["установка ос"]], [/^прош|^переустан/, ["установка"]], [/^залит|^влаг/, ["залития"]], [/^вотч|^watch|^час/, ["watch"]]];
  // Склад — первым блоком, наверху списка (v61). Владелец, 09.10.2026: «не видит деталь на складе, когда
  // добавляю работу из прайса на MacBook Air M1 — замена матрицы; один оригинал есть». Позиция с полки была,
  // но в самом низу — под всеми работами прайса, в блоке «Наш склад и другие поставщики»: её не видели.
  // data-svx — номер в общем P.extra, поэтому индекс берётся из него, а не из отфильтрованного куска.
  function ppXHtml(extras, take, title) {
    const list = extras.map((x, j) => ({ x, j })).filter(({ x }) => take(x));
    if (!list.length) return "";
    return `<div class="pp__sub">${title}</div>` + list.map(({ x, j }) => `<button type="button" class="pp__item${x.kind === "stock" ? " is-stock" : ""}" data-svx="${j}">
        <b>${esc(cap(x.operation))} <span class="note">${x.kind === "stock" ? "📦 с полки" : esc(x.src)} · ${esc(x.variant)}</span>${x.here ? ` <span class="psup__here">в Сочи</span>` : ""}</b>
        <span>${money(x.price)} <em class="note">= работа ${money(x.work)} + запчасть ${money(x.part_price || x.cost)}${x.part_price && x.part_price !== x.cost ? ` (закупка ${money(x.cost)})` : ""}${x.kind === "stock" ? ` · на полке ${x.qty} шт` + ((() => { const rv = skReserve().get(String(x.key || "").trim()) || 0; return rv ? ` · в резерве ${rv}` : ""; })()) + (isVitalya(x.src) ? " (Виталя)" : isDonor(x.src) ? " (донор)" : x.src ? " (" + esc(x.src) + ")" : "") : ""}</em>${x.warranty_days ? " · гар. " + x.warranty_days + " дн." : ""}</span><i>＋</i></button>`).join("") + (title.startsWith("📦") ? `<div class="pp__sub">Прайс</div>` : "");
  }
  // Сколько заказов этой техники с такой работой (v76, 23.10.2026; владелец — «самые часто используемые виды работ
  // перенеси в верх списка»): работа узнаётся в «Выполненных работах» по детали (PART_OP: «акб» → замена
  // аккумулятора) или по основам слов её названия («профилактика», «прошивка»). Последние 4000 заказов, с кэшем.
  function opPopularity(fam) {
    const hit = (S.opPop ||= {})[fam];
    if (hit && hit.n === S.rows.length && hit.rev === S.tipRevision) return hit.m;
    const ops = [...new Set((S.svc?.list || []).map(x => x.operation))];
    const stems = ops.map(op => norm(op).split(/[^a-zа-я0-9]+/).filter(w => w.length > 4 && w !== "замена").map(w => w.slice(0, 5)));
    const m = new Map();
    for (const r of S.rows.slice(-4000)) {
      if (familyOf(cell(r, C.device)) !== fam) continue;
      const w = norm(cell(r, C.work)); if (!w) continue;
      const seen = new Set(PART_OP.filter(([re]) => re.test(w)).map(([, op]) => op));
      ops.forEach((op, i) => { if (stems[i].length && stems[i].every(st => w.includes(st))) seen.add(op); });
      for (const op of seen) m.set(op, (m.get(op) || 0) + 1);
    }
    S.opPop[fam] = { n: S.rows.length, rev:S.tipRevision, m };
    return m;
  }
  // ── работы под неисправность (v87, 25.10.2026) ───────────────────────────────────────────
  // Владелец: «когда вписываю неисправность — чтобы при выборе „Работа из прайса“ сначала выходили предлагаемые варианты,
  // которые соответствуют неисправности». Слова поля «Неисправность» → работы прайса. Что написано раньше, то и выше:
  // главную жалобу обычно пишут первой. Не узнали ни слова — прежний порядок (частые у этой техники сверху, v76).
  // Границы слова для кириллицы — руками: \b в JS без флага u видит только латиницу.
  const NW = "(?:^|[^а-яёa-z0-9])";
  const ISSUE_OPS = [
    [/задн[а-яё]* (крышк|стекл|панел)|крышк[а-яё]* (задн|разбит)|корпус|погнут|рамк/, ["замена заднего стекла", "замена задней крышки", "замена корпуса"]],
    [/стекл[а-яё]* камер|камер[а-яё]* стекл|линз/, ["замена стекла камеры", "замена камеры"]],
    [/камер|не фокус|размыт/, ["замена камеры", "замена стекла камеры"]],
    [/экран|диспле|матриц|изображ|полос|сенсор|тачскрин|мерца|пятн|подсветк|не реагир|разбит(?![а-яё]*(?: [а-яё]+){0,2} (?:задн|крышк|камер))|трещин|скол/,
      ["замена дисплея", "переклейка стекла дисплея", "замена стекла", "замена сенсора", "замена матрицы без крышки", "полировка стекла"]],
    [/акб|аккумул|батаре|разряжа|держит заряд|вздул|[её]мкост|износ/, ["замена аккумулятора"]],
    [/заряж|заряд|разъ[её]м|lightning|type ?-?c|порт|usb/, ["замена нижнего шлейфа", "замена разъёма зарядки"]],
    [/слыш|динамик|звук|тих|хрип|микрофон|собеседник/, ["замена динамика", "замена нижнего шлейфа"]],
    [/кнопк|громкост|вибро|фонарик|вспышк|шлейф/, ["замена шлейфа"]],
    [/клавиатур|клавиш|топкейс/, ["замена клавиатуры"]],
    [/тачпад|трекпад/, ["замена тачпада"]],
    [/влаг|зали|вод[аыуой]|утоп|окисл|корроз/, ["ремонт после залития", "диагностика", "ремонт платы"]],
    [/не включ|не запуск|перезагр|выключа|грее|нагрев|завис|петл|на яблок|не грузит|плат[аеуы]|не видит сим|нет сети|wi-?fi|bluetooth|блютуз/, ["диагностика", "ремонт платы", "замена материнской платы"]],
    [new RegExp(`прошив|обнов|${NW}по(?:[^а-яёa-z0-9]|$)|ios|пароль|забыл|icloud|айклауд|apple ?id|сброс|ошибк|переустанов|установк|${NW}ос(?:[^а-яёa-z0-9]|$)|windows|винд|macos`), ["установка ПО"]],
    [/перен[оеё]с|перенест|данных|бэкап|резервн/, ["перенос данных"]],
    [/чистк|профилакт|термопаст|шум|пыл|медленн|тормоз|апгрейд|ssd|hdd|диск|памят|озу|оперативн/,
      ["профилактика", "апгрейд: диск, память, профилактика", "апгрейд: увеличение оперативной памяти", "замена накопителя (ssd)", "замена диска на ssd с установкой по"]],
    [/диагност/, ["диагностика"]],
  ];
  // Работа → место в выдаче (0 — первая), только для узнанных; null — неисправность пуста или слова не узнаны.
  function issueRank(text,device='') {
    const t = norm(text); if (!t) return null;
    const hits = ISSUE_OPS.map(([re, ops], i) => ({ at: t.search(re), i, ops })).filter(h => h.at >= 0).sort((a, b) => a.at - b.at || a.i - b.i);
    if (!hits.length) return null;
    const rank = new Map();
    if(flexRelevant(device,text))for(const op of MAC_FLEX_WORKS)rank.set(norm(op),rank.size);
    for (const h of hits) for (const op of h.ops) if (!rank.has(norm(op))) rank.set(norm(op), rank.size);
    return rank;
  }
  function ppGroups(dev, query, issue) {
    const q=norm(query||''), words=q.split(/\s+/).filter(Boolean), groups=new Map();
    for(const [i,x] of (S.svc?.list||[]).entries()) {
      if(dev?x.device!==dev:q.length<2)continue;
      const text=norm(x.operation+' '+(x.variant||'')+' '+(dev?'':x.device));
      if(words.length&&!words.every(w=>(PP_SYN.find(([re])=>re.test(w))?.[1]||[w,w.length>=5?w.slice(0,-1):w]).some(t=>text.includes(t))))continue;
      const id=x.device+'|'+x.operation;if(!groups.has(id))groups.set(id,{id,device:x.device,operation:x.operation,indices:[]});groups.get(id).indices.push(i);
    }
    const rk=issueRank(issue,dev),pop=opPopularity(familyOf(dev)),rank=o=>rk?.get(norm(o))??Infinity;
    const sorted=[...groups.values()].sort((a,b)=>(rank(a.operation)-rank(b.operation))||(pop.get(b.operation)||0)-(pop.get(a.operation)||0));
    // v158 (29.12.2026, владелец): матрица и дисплей — снова отдельные работы (объединение v157
    // отменено), но в списке они рядом и всегда первыми: сначала «Замена матрицы без крышки»,
    // затем «Замена дисплея» — на всех устройствах, где есть обе работы, независимо от неисправности.
    if(dev){
      const mi=sorted.findIndex(g=>g.operation==='замена матрицы без крышки'),di=sorted.findIndex(g=>g.operation==='замена дисплея');
      if(mi>=0&&di>=0)return [sorted[mi],sorted[di],...sorted.filter((_,i)=>i!==mi&&i!==di)];
    }
    return sorted;
  }
  function ppChoices(key, r, group) {
    const {device:dev,operation:op,enter:want}=group, hasParts=!!OP_PART[norm(op)], rows=[];
    // Склад с колонкой J=0 (Liberti, Скаймоби прямо написали «нет») уже отсечён в
    // loadSupplierPrices и сюда не попадает. `stock` (J=1) у нас есть только у Liberti, Скаймоби и
    // MacSuper; у MOS-LCD и Витали прайс остатка не передаёт вовсе. CRM141 требовала `o.stock`, и
    // из-за этого детали MOS-LCD и Витали исчезали из панели, а вместе с ними — вся строка прайса
    // ниже «если!offer continue» (найдено 09.12.2026: на iPhone 12 Pro «замена аккумулятора»
    // выходила пустой, хотя 9 предложений в индексе есть). Теперь неопределённый остаток показан
    // с честной пометкой, а отсутствует — по-прежнему скрыт (просьба владельца 05.12).
    const offers=hasParts?suppList(dev,op).filter(o=>!o.absent&&enterFit(want,o.f||o.t)):[];
    const used=new Set();
    const same=(o,x,source)=>!used.has(o)&&o.c===x.part_cost&&ppSource(o.s)===source;
    for(const [index,x] of ppServices(group)){
      const laborOnly=!hasParts||x.work_only||x.part_cost==null||Number.isFinite(x.work)&&x.work===x.price;
      const title=x.variant||cap(op);
      if(laborOnly){
        const quote=hasParts?{...x,part_cost:undefined,part_price:undefined,part_source:undefined,part_item:undefined,work_only:false,opt:true}:x;
        rows.push({kind:'service',index,title,source:'Работа без запчасти',price:x.price,work:x.work,service:x,quote});
        continue;
      }
      const source=ppSource(x.part_source);
      // Живое предложение той же складской цены. Сначала точное (по полному наименованию или
      // названию варианта), затем — просто та же закупка у того же склада: прайс ремонта и индекс
      // цен собраны из одного снимка, поэтому цена общая, а названия у MOS-LCD и Витали расходятся
      // («BOX» в прайсе против «АКБ на iP 12/12 Pro» в индексе). Без второй пары одна деталь
      // показалась бы дважды.
      const offer=offers.find(o=>same(o,x,source)&&(x.part_item?norm(o.f||o.t).includes(norm(x.part_item).slice(0,160)):norm(o.t)===norm(title)))||
        offers.find(o=>same(o,x,source));
      if(offer){
        used.add(offer);
        rows.push({...ppSupplierRow(offer),kind:'service',index,source,title,price:x.price,work:x.work,service:x,quote:x});
        continue;
      }
      // Предложения нет ни у одного склада: строку прайса не выбрасываем (CRM146, 09.12.2026). До
      // CRM141 она была в списке всегда — так владелец берёт утверждённую работу с запчастью прайса,
      // когда подтверждённого наличия нет.
      rows.push({kind:'service',index,title,source,cost:x.part_cost,where:cmpWhere(x.part_source||'',x.part_item||'').a,
        price:x.price,work:x.work,service:x,quote:x});
    }
    if(!hasParts)return rows;
    for(const offer of offers)if(!used.has(offer))rows.push(ppSupplierRow(offer));
    const context=curDevText(),nodes=OP_STOCK[norm(op)],models=skModelsFor(context&&matchDevice(context)===dev?context:dev,dev),taken=new Map();
    for(const p of partsOf(key,r))if(p.stock&&!p.stockRestored&&(!S.pp?.replacement||p.svcId!==S.pp.replacement.id))taken.set(p.stock,(taken.get(p.stock)||0)+1);
    if(nodes&&S.stock?.rows?.length){
      const reserved=skReserve(key);
      for(const x of S.stock.rows){
        const free=x.qty-(taken.get(x.key)||0)-(reserved.get(String(x.key).trim())||0);
        if(free>0&&x.cost!=null&&models.includes(x.model)&&nodes.includes(norm(x.node))&&!skMacMismatch(dev,op,x)&&enterFit(want,x.variant))
          rows.push({kind:'stock',source:x.src||'Наша полка',title:skShort(x),cost:x.cost,where:'На нашей полке · '+free+' шт',stock:x.key,free});
      }
    }
    return rows;
  }
  const ppSource = source => (SRC_NAME.find(([re])=>re.test(source||''))||[,source||''])[1];
  function ppSupplierRow(offer){
    const location=cmpWhere(offer.s,offer.t);
    // Наличие подтверждено колонкой J — говорим «в наличии»; у MOS-LCD и Витали остатка в прайсе
    // нет, и выдумывать его нечем: «остаток уточняется» (CRM146, 09.12.2026).
    return {kind:'supplier',source:ppSource(offer.s),title:offer.f||offer.t,cost:offer.c,when:offer.when,
      where:offer.stock?(location.here?location.a:'В наличии у поставщика'):location.a,offer};
  }
  function ppServices(group){
    return (S.svc?.list||[]).map((x,i)=>[i,x]).filter(([,x])=>x.device===group.device&&x.operation===group.operation&&enterFit(group.enter||'',x.variant));
  }
  function ppTariff(group, selected) {
    const list=ppServices(group).filter(([,x])=>Number.isFinite(x.work));
    if(selected!==''&&selected!=null)return list.find(([i])=>i===+selected)?.[1]||null;
    return new Set(list.map(([,x])=>x.work)).size===1?list[0]?.[1]:null;
  }
  function ppQuote(row, tariff, group) {
    if(row.kind==='service')return row.quote||row.service;
    if(!tariff)return null;
    const part_price=/^MacBook/.test(group.device)&&group.operation==='замена аккумулятора'?Math.ceil(row.cost/500)*500:row.cost;
    const price=part_price!==row.cost?tariff.work+part_price:Math.ceil((tariff.work+row.cost)/100)*100;
    return {device:group.device,operation:group.operation,variant:ppShort(row.title,group.device),work:tariff.work,part_cost:row.cost,part_price,
      price,price_free:price===0,warranty_days:tariff.warranty_days};
  }
  const ppOfferKey = o => [o.kind,o.source,o.cost,o.title,o.stock||'',o.index??'',o.offer?.a||'',o.offer?.u||''].join('|');
  function ppOfferTariff(row, group, selected) {
    const chosen=ppTariff(group,selected);if(chosen||selected!==''&&selected!=null)return chosen;
    if(row.kind==='service')return row.service;
    const quality=t=>{const s=norm(t).replace(/[^a-zа-я0-9]/g,'');return /softoled/.test(s)?'soft':/hardoled/.test(s)?'hard':/incell|tft|ltps/.test(s)?'incell':/original|оригинал|origlcd/.test(s)?'original':'';};
    const kind=quality(row.title),matches=(S.svc?.list||[]).filter(x=>x.device===group.device&&x.operation===group.operation&&Number.isFinite(x.work)&&enterFit(group.enter||'',x.variant)&&x.part_cost===row.cost&&norm(x.part_source).replace(/[^a-zа-я0-9]/g,'')===norm(row.source).replace(/[^a-zа-я0-9]/g,'')&&(!kind||!quality(x.variant)||kind===quality(x.variant)));
    return matches.length&&new Set(matches.map(x=>x.work)).size===1?matches[0]:null;
  }
  function ppPendingHtml(P, group) {
    const row=P.pending;if(!row)return '';
    const options=ppServices(group).filter(([,x])=>Number.isFinite(x.work));
    return `<div class="pp__pending" data-pppending><b>Выбрана запчасть: ${esc(row.source)} · ${esc(row.title)}</b><p>Закупка ${money(row.cost)}. Выберите стоимость работы — после нажатия запчасть добавится в заказ.</p><div class="pp__rates">${options.map(([i,x])=>{const quote=ppQuote(row,x,group);return `<button type="button" class="btn btn--ghost btn--sm" data-act="ppratepick" data-rate="${i}">${esc(x.variant||cap(x.operation))} · работа ${money(x.work)} · итог ${money(quote.price)}</button>`;}).join('')}</div>${options.length?'':'<p class="note">В прайсе нет отдельной ставки работы. Укажите её для этой запчасти или повторите загрузку прайса.</p><label class="field"><span>Стоимость работы, ₽</span><input data-ppwork inputmode="decimal" placeholder="Укажите сумму, можно 0" autocomplete="off"></label><button type="button" class="btn btn--sm" data-act="ppmanualwork">Добавить с указанной работой</button><button type="button" class="linkbtn" data-act="ppretry">Повторить загрузку</button>'}<button type="button" class="linkbtn" data-act="pppendingcancel">Отменить выбор запчасти</button></div>`;
  }
  function choosePriceOffer(key,r,i) {
    const P=S.pp,row=P?.choices?.[i];if(!P?.group||!row)return;
    const x=ppQuote(row,ppOfferTariff(row,P.group,P.tariff),P.group);
    if(!x){P.pending=row;rerenderKeep();document.querySelector('[data-pppending]')?.scrollIntoView({block:'nearest',behavior:'smooth'});return;}
    finishPriceOffer(key,r,row,x);
  }
  function finishPriceOffer(key,r,row,x) {
    const P=S.pp;if(!P?.group||P.key!==key)return;
    if(row.kind==='service'&&!(S.svc?.list||[]).includes(row.service))return toast('Предложение обновилось. Выберите запчасть заново',null,true);
    // Предложение протухло, если его больше нет в индексе или склад перевёл его в «нет» (J=0).
    // `stock:false` само по себе больше не причина отказать: у MOS-LCD и Витали признак наличия
    // отсутствует всегда (CRM146, 09.12.2026 — раньше клик по такой детали давал «Предложение обновилось»).
    if(row.offer&&(row.offer.absent||!suppList(P.group.device,P.group.operation).includes(row.offer)))return toast('Предложение обновилось. Выберите запчасть заново',null,true);
    if(row.kind==='stock'&&!ppChoices(key,r,P.group).some(y=>y.stock===row.stock))return toast('Этой позиции уже нет в свободном остатке',null,true);
    P.pending=null;
    if(P.replacement){const old=P.replacement;P.replacement=null;removeService(key,r,old);}
    const part=row.offer||row.stock?{src:row.source,cost:row.cost,stock:row.stock||null,item:row.offer?.f||row.title}:null;
    addServiceObj(key,r,x,part);
  }
  function choosePendingTariff(key,r,rate) {
    const P=S.pp;if(!P?.pending||!P.group||!ppTariff(P.group,String(rate)))return;
    const wanted=ppOfferKey(P.pending),row=ppChoices(key,r,P.group).find(x=>ppOfferKey(x)===wanted);
    if(!row){P.pending=null;rerenderKeep();return toast('Предложение изменилось — выберите запчасть заново',null,true);}
    P.tariff=String(rate);P.choices=[row];choosePriceOffer(key,r,0);
  }
  function choosePendingWork(key,r,raw) {
    const P=S.pp,work=skCostValue(raw);if(!P?.pending||!P.group||P.key!==key)return;
    if(work==null||!Number.isFinite(work))return toast('Укажите стоимость работы числом не меньше 0',null,true);
    const wanted=ppOfferKey(P.pending),row=ppChoices(key,r,P.group).find(x=>ppOfferKey(x)===wanted);
    if(!row){P.pending=null;rerenderKeep();return toast('Предложение изменилось — выберите запчасть заново',null,true);}
    finishPriceOffer(key,r,row,ppQuote(row,{work},P.group));
  }
  function beginPartReplacement(key,r,i,source) {
    const p=partsOf(key,r)[i],svc=p?.svcId&&(S.svcLog?.[key]||[]).find(s=>s.id===p.svcId);
    if(!svc||!p.dev||!p.op)return false;
    S.pp={key,open:true,dev:p.dev,group:{device:p.dev,operation:p.op},q:source||'',tariff:'',replacement:svc};S.cmp=null;
    rerenderKeep();document.querySelector('.pp')?.scrollIntoView({block:'center',behavior:'smooth'});return true;
  }
  function serviceActionsHtml(key, open) {
    const expanded=!!S.svcInfoOpen?.has(key);
    return `<div class="svc-actions"><button type="button" class="btn btn--ghost btn--sm" data-act="${open?'ppclose':'ppopen'}" aria-expanded="${!!open}">📋 Работа из прайса</button><button type="button" class="btn btn--ghost btn--sm" data-act="svchelp" aria-expanded="${expanded}" aria-controls="svc-help-${esc(key)}">ⓘ Как изменить услугу</button></div><p class="note svc-note" id="svc-help-${esc(key)}" ${expanded?'':'hidden'}>Итог услуги вместе с запчастью можно поменять — сумма заказа пересчитается; «✕» убирает работу из работ, итога и запчастей.</p>`;
  }
  // ── порядок качеств и складов в «Работе из прайса» (CRM146, 09.12.2026) ──────────────
  // Владелец: «после выбора работы показывать только то, что есть; первым — оригинал, все склады
  // подряд (сначала наша полка, если есть, потом Liberti, MOS-LCD, Скаймоби; нет у склада такого
  // качества — просто не показываем), дальше soft OLED, затем FOG/Orig LCD, потом остальные копии.
  // По АКБ — оригинал снятый или сервисный, затем оригинальный чип/BOX, затем копия под привязку
  // повышенной ёмкости, привязка как б/у, затем как новый. По остальным запчастям — примерно так же».
  // Лестницы разведены по типу работы: слово «оригинал» у дисплея и у АКБ значит разное, а у АКБ
  // важны разделы прайса MOS-LCD («АКБ оригинал контроллер», «IC SMART (под привязку, статус Б/У)»,
  // «АКБ под привязку статус "Подлинный"») — они попадают в полное наименование позиции.
  const PP_Q_DISPLAY = [
    // «OR» и «(orig)» у Скаймоби и Liberti — снятый оригинал; «Orig» в связке с LCD к ним не
    // относится, для него есть отдельный класс ниже (FOG / Orig LCD).
    ["Оригинал / 100% Original", /100\s*%\s*(?:original|оригинал)|(?:original|оригинал)\s*100\s*%|сервисн\S*\s+оригинал|service\s*pack|\(orig(?![-.\s]*(?:lcd|лсд))|\bor\b(?![-.\s]*(?:lcd|лсд))/],
    ["Оригинал · переклей", /перекле|change\s*glass|refurb/],
    ["Soft OLED", /soft[-\s]*oled/],
    ["Orig LCD / FOG", /\bfog\b|\borig(?:inal)?[.\s-]*lcd\b|ориг(?:инал)?[.\s-]*лсд/],
    ["Hard OLED", /hard[-\s]*oled/],
    ["In-Cell", /in[-\s]*cell/],
    ["TFT / LTPS", /\b(?:tft|ltps)\b/],
    ["OLED / AMOLED", /\b(?:oled|amoled)\b/],
    ["LCD", /\blcd\b/],
    ["Копия", /копи[яий]|аналог|aftermarket/],
  ];
  const PP_Q_AKB = [
    // Порядок показа — как просил владелец 09.12.2026: сначала оригинал (снятый/сервисный), затем
    // оригинальный чип BOX, потом копия под привязку с повышенной ёмкостью, привязка как б/у,
    // «как новый» (статус «Подлинный»), остальные копии.
    ["Оригинал · снятый или сервисный", /сервисн\S*\s+оригинал|service\s*pack|б\/?у[\s-]*оригинал|genuine|\boem\b|\(orig\b|\borig\b(?![а-яёa-z])|оригинал/],
    ["Оригинальный чип · BOX", /ориг\w*\s+контроллер|ориг\w*\s*chip|\bbox\b/],
    ["Повышенная ёмкость", /повышенн\S*\s+(?:емкост|ёмкост)|увеличенн\S*\s+(?:емкост|ёмкост)|усиленн|extended/],
    ["Под привязку · статус Б/У", /ic\s*smart|привязк[^·]*б\/?у/],
    ["Под привязку · статус «Подлинный»", /подлинн/],
    ["Копия · без привязки", /ic\s*standard|аналог|копи[яий]|aftermarket|без\s+привязк/],
  ];
  // Порядок РАЗБОРА отдельно от порядка ПОКАЗА: раздел MOS-LCD «АКБ оригинал контроллер» (позиция
  // BOX) содержит слово «оригинал», поэтому его чип-класс надо снимать раньше оригинала, а показать
  // его владелец просил вторым. Здесь — имена классов, которые проверяются первыми.
  const PP_Q_MATCH_FIRST = { "замена аккумулятора": ["Оригинальный чип · BOX"] };
  const PP_Q_OTHER = [
    ["Оригинал / 100% Original", /100\s*%\s*(?:original|оригинал)|(?:original|оригинал)\s*100\s*%|сервисн\S*\s+оригинал|service\s*pack|genuine|\boem\b/],
    ["Оригинал · переклей", /перекле|change\s*glass|refurb/],
    ["Копия · аналог", /копи[яий]|аналог|aftermarket|премиум|premium/],
  ];
  const PP_Q_BY_OP = {
    "замена дисплея": PP_Q_DISPLAY, "замена матрицы без крышки": PP_Q_DISPLAY, "замена стекла": PP_Q_DISPLAY,
    "замена стекла дисплея": PP_Q_DISPLAY, "переклейка стекла дисплея": PP_Q_DISPLAY, "замена сенсора": PP_Q_DISPLAY,
    "замена аккумулятора": PP_Q_AKB,
  };
  const ppQualities = op => PP_Q_BY_OP[norm(op)] || PP_Q_OTHER;
  const ppMatchQualities = op => {
    const ladder=ppQualities(op), first=PP_Q_MATCH_FIRST[norm(op)]||[];
    return [...first.map(name=>ladder.find(([n])=>n===name)).filter(Boolean), ...ladder.filter(([n])=>!first.includes(n))];
  };
  const PP_OTHER_QUALITY = "Качество не указано";
  // Склады внутри качества — порядок владельца от 09.12.2026: сначала то, что лежит у нас, затем
  // Liberti, MOS-LCD, Скаймоби; остальные источники — за ними.
  const PP_SHOPS = ["Наша полка","Liberti","MosLCD","Скаймоби","Виталя Ростов","FOG","WePro","MacSuper","DetaliApple","PartsLog"];
  const ppShop = row => row.kind==='stock'?'Наша полка':row.source;
  const ppHasPart = row => row.kind==='stock'||!!row.offer||(row.kind==='service'&&row.cost!=null);
  // Строка без подтверждения наличия (MOS-LCD, Виталя, и строка прайса, у которой живого
  // предложения нет) — «остаток уточняется»; своя полка подтверждена самим остатком.
  const ppConfirmed = row => row.kind==='stock'||!!row.offer?.stock;
  function ppQuality(row, op){
    // У Liberti «LCD дисплей» есть и в карточках OLED; это префикс каталога.
    const text=norm(row.title+' '+(row.offer?.f||row.offer?.t||'')).replace(/\blcd\s+диспле[йя]/g,'дисплей');
    const ladder=ppQualities(op??row.op);
    const special=ppMatchQualities(op??row.op).find(([,pattern])=>pattern.test(text));
    if(special)return special[0];
    if(/оригинал|\boriginal\b|\borig\b/.test(text))return ladder[0][0];
    return PP_OTHER_QUALITY;
  }
  function ppOrderNames(values, order){
    const rank=new Map(order.map((name,i)=>[name,i]));
    return [...new Set(values)].sort((a,b)=>(rank.get(a)??order.length)-(rank.get(b)??order.length)||a.localeCompare(b,'ru'));
  }
  function ppFilterHtml(P, type, title, names){
    if(!names.length)return '';
    const off=P.filters?.[type];
    return `<fieldset class="pp__filter"><legend>${title}</legend><div class="pp__checks">${names.map(name=>
      `<label class="pp__check"><input type="checkbox" data-act="ppfilter" data-filter="${type}" value="${esc(name)}" ${off?.has(name)?'':'checked'}><span>${esc(name)}</span></label>`
    ).join('')}</div></fieldset>`;
  }
  function ppOfferHtml(P,g,row,i){
    const x=ppQuote(row,ppOfferTariff(row,g,P.tariff),g),total=x?.price;
    const heading=ppHasPart(row)?`<strong>${esc(ppShop(row))}${row.kind==='stock'&&row.source!==ppShop(row)?' · '+esc(row.source):''}</strong> · `:'';
    const note=row.where||(OP_PART[norm(g.operation)]?'Стоимость работы без запчасти':'');
    return `<button type="button" class="pp__item${row.kind==='stock'?' is-stock':''}${P.pending&&ppOfferKey(P.pending)===ppOfferKey(row)?' is-selected':''}" data-act="ppquote" data-i="${i}"><b>${heading}${esc(row.title)}</b>${note?`<span class="note">${esc(note)}${row.when?' · прайс от '+esc(row.when):''}</span>`:''}<span>${row.cost!=null?'Закупка '+money(row.cost)+' · ':''}${x?.work!=null&&ppHasPart(row)?'Работа '+money(x.work)+' · ':''}<strong>${total?'Итого клиенту '+money(total):x?.price_free?'Бесплатно':x?'Цена по диагностике':'Выбрать запчасть и указать работу'}</strong></span><i>${P.replacement?'↻':'＋'}</i></button>`;
  }
  function ppOfferListHtml(P,g,all){
    const words=norm(P.q||'').split(/\s+/).filter(Boolean);
    const matches=row=>words.every(w=>norm([row.source,row.title,row.offer?.f,row.offer?.t,row.offer?.a,row.cost,row.where,ppShop(row),row.quality].join(' ')).includes(w));
    const parts=all.filter(ppHasPart).map(row=>({...row,quality:ppQuality(row,g.operation)}));
    const qualities=ppOrderNames(parts.map(row=>row.quality),ppQualities(g.operation).map(([name])=>name));
    const shops=ppOrderNames(parts.map(ppShop),PP_SHOPS);
    const byQuality=new Map();
    for(const row of parts){
      if(P.filters?.shop?.has(ppShop(row))||P.filters?.quality?.has(row.quality)||!matches(row))continue;
      if(!byQuality.has(row.quality))byQuality.set(row.quality,[]);
      byQuality.get(row.quality).push(row);
    }
    const shopOrder=new Map(shops.map((name,i)=>[name,i]));
    const labor=all.filter(row=>!ppHasPart(row)&&matches(row));
    const ordered=qualities.flatMap(quality=>(byQuality.get(quality)||[]).sort((a,b)=>shopOrder.get(ppShop(a))-shopOrder.get(ppShop(b))||a.cost-b.cost));
    P.choices=[...ordered,...labor];
    const limit=P.limit||60, blocks=new Map();
    ordered.slice(0,limit).forEach((row,i)=>{
      if(!blocks.has(row.quality))blocks.set(row.quality,[]);
      blocks.get(row.quality).push(ppOfferHtml(P,g,row,i));
    });
    const filters=parts.length?`<div class="pp__filters">${ppFilterHtml(P,'shop','Магазины и склады',shops)}${ppFilterHtml(P,'quality','Качество',qualities)}${P.filters?.shop?.size||P.filters?.quality?.size?'<button type="button" class="linkbtn" data-act="ppfilterreset">Сбросить фильтры</button>':''}</div>`:'';
    const availabilityReady=!S.supp?.loading&&!S.supp?.error&&!S.stock?.wait&&!S.stock?.error;
    const unclear=ordered.filter(row=>!ppConfirmed(row)).length;
    const results=ordered.length?`<div class="pp__list pp__offers">${[...blocks].map(([quality,rows])=>`<section class="pp__quality"><h4>${esc(quality)}</h4>${rows.join('')}</section>`).join('')}</div><p class="note" role="status">Показано ${Math.min(ordered.length,limit)} из ${ordered.length} предложений: ${ordered.length-unclear} подтверждены складом${unclear?`, ${unclear} — остаток нужно уточнить (у MOS-LCD и Витали прайс остатка не передаёт)`:''}</p>${ordered.length>limit?'<button type="button" class="linkbtn" data-act="ppmore">Показать ещё 60 предложений</button>':''}`:OP_PART[norm(g.operation)]&&(parts.length||availabilityReady)?`<p class="note" role="status">${parts.length?'По выбранным фильтрам деталей нет — сними галочку или нажми «Сбросить фильтры».':'Для этой работы в индексе цен нет ни одного предложения поставщика — добавь запчасть вручную или возьми работу без запчасти ниже.'}</p>`:'';
    return `${filters}${ppPendingHtml(P,g)}${results}${labor.length?`<section class="pp__labor">${OP_PART[norm(g.operation)]?'<h4>Только работа</h4>':''}<div class="pp__list">${labor.map((row,i)=>ppOfferHtml(P,g,row,ordered.length+i)).join('')}</div></section>`:''}`;
  }
  function pricePickHtml(key, deviceText, issueText) {
    const P=S.pp?.key===key?S.pp:null;
    if(!P?.open)return serviceActionsHtml(key,false)+svcLogHtml(key);
    if(!S.svc?.list)return serviceActionsHtml(key,true)+`<div class="pp"><p class="note">${S.svc?.error?'Прайс не загрузился: '+esc(S.svc.error):'Загружаю прайс…'}</p>${S.svc?.error?'<button type="button" class="linkbtn" data-act="ppretry">Повторить загрузку</button>':''}</div>`;
    const dev=P.dev??matchDevice(deviceText),r=key==='new'?null:S.rows.find(x=>x.row===key);
    if(P.group&&dev&&P.group.device!==dev){P.pending=null;P.group=null;P.replacement=null;P.tariff='';P.q='';P.filters=null;P.limit=60;}
    const head=`${dev==='Смартфон Android'?`<p class="note">Подбор деталей для <b>${esc(deviceText)}</b></p>`:''}<div class="pp__head">${selHtml('data-act="ppdev"',dev||'',[{v:'',t:'— модель из прайса —'},...S.svc.devices],'— модель из прайса —')}<button type="button" class="linkbtn" data-act="ppclose">закрыть</button></div>`;
    const search=`<input class="pp__q" data-act="ppq" value="${esc(P.q||'')}" placeholder="${P.group?'Фильтр запчастей: качество, поставщик, артикул…':'Найти работу: дисплей, АКБ, перенос данных…'}" autocomplete="off">`;
    const status=`${S.stock?.error?`<p class="note">Полка не загрузилась: ${esc(S.stock.error)}. <button type="button" class="linkbtn" data-act="ppretry">Повторить загрузку</button></p>`:''}${S.svc.costError?`<p class="note">Разбивка цены не загрузилась: ${esc(S.svc.costError)}. Готовые цены из прайса доступны.</p>`:''}${S.supp?.error?`<p class="note">Цены поставщиков не загрузились: ${esc(S.supp.error)}. <button type="button" class="linkbtn" data-act="ppretry">Повторить загрузку</button></p>`:S.supp?.loading?'<p class="note">Загружаю цены поставщиков…</p>':''}`;
    let body;
    if(!P.group){
      const groups=P.groups=ppGroups(dev,P.q,issueText),limit=P.limit||60;
      body=`<p class="pp__step"><b>1. Выберите работу</b> → 2. Выберите запчасть и источник</p>${search}<div class="pp__list">${groups.slice(0,limit).map((g,i)=>`<button type="button" class="pp__item" data-act="ppgroup" data-i="${i}"><b>${esc(cap(g.operation))}${dev?'':' · '+esc(g.device)}</b><span>${g.indices.length} вариант(ов) в прайсе</span><i>→</i></button>`).join('')}</div><p class="note">${groups.length?'Показано '+Math.min(groups.length,limit)+' из '+groups.length+' работ.':dev?'Для этой модели по запросу работ не найдено. Измените запрос.':norm(P.q||'').length>=2?'По запросу работ не найдено.':'Выберите модель или введите хотя бы два символа для поиска по всем устройствам.'}</p>${groups.length>limit?'<button type="button" class="linkbtn" data-act="ppmore">Показать ещё 60 работ</button>':''}`;
    }else{
      const g=P.group,all=ppChoices(key,r,g),hasParts=!!OP_PART[norm(g.operation)],tariff=ppTariff(g,P.tariff);
      const labor=ppServices(g).filter(([,x])=>Number.isFinite(x.work));
      const rateOptions=[{v:'',t:tariff&&P.tariff===''?'Единый тариф · '+money(tariff.work):'Автоматически по варианту'},...labor.map(([i,x])=>({v:String(i),t:(x.variant||cap(x.operation))+' · работа '+money(x.work)}))];
      body=`<p class="pp__step"><button type="button" class="linkbtn" data-act="ppback">← К работам</button><b>2. ${esc(cap(g.operation))} · ${esc(g.device)}</b></p>${all.some(o=>o.service?.year_from||o.service?.year_to)?'<p class="note">Тариф зависит от года выпуска устройства. Выберите подходящий вариант ниже.</p>':''}${P.replacement?`<p class="note">Выбор заменит добавленную услугу «${esc(P.replacement.work)}» вместе с её запчастью и пересчитает итог.</p>`:""}${/клавиатур|топкейс/i.test(g.operation)?`<label class="field"><span>Клавиатура: форма Enter</span>${selHtml('data-act="ppenter"',g.enter||'',[{v:'',t:'Любой — выбрать по названию'},{v:'h',t:'Горизонтальный (US)'},{v:'v',t:'Вертикальный (UK / EU)'}])}</label><p class="note">У вариантов без пометки Enter раскладку нужно уточнить.</p>`:''}${search}${ppOfferListHtml(P,g,all)}${hasParts&&labor.length?`<details class="pp__tariff"><summary>Указать тариф работы вручную</summary><label class="field"><span>Стоимость работы для других запчастей</span>${selHtml('data-act="pptariff"',P.tariff||'',rateOptions)}</label></details>`:''}`;
    }
    return serviceActionsHtml(key,true)+`<div class="pp">${head}${body}${status}</div>${svcLogHtml(key)}`;
  }
  // ── «Работа из прайса» — и наш склад, и другие поставщики (v37, 02.10.2026) ─────────────
  // Владелец: «пока не выдаёт работы с запчастями от других поставщиков, кроме мосов». Прайс ремонта
  // по iPhone собран из MOS-LCD, поэтому в списке были только его детали (в v36 Виталя и Liberti
  // появлялись лишь чипами под запчастью ПОСЛЕ добавления работы). Теперь под работами прайса —
  // те же работы с деталью с нашей полки (📦, только что лежит) и от поставщиков из индекса цен,
  // кроме MOS (он уже в прайсе). Цена = работа этой модели из прайса + закупка, вверх до 100 ₽.
  // Работа — самая частая у этой модели и работы (у дисплеев 5000 у четырёх вариантов из пяти).
  const OP_STOCK = { "замена дисплея": ["дисплей"], "замена аккумулятора": ["акб"], "замена заднего стекла": ["заднее стекло"],
    "замена стекла камеры": ["стекло камеры"], "замена камеры": ["камера", "фронтальная камера"], "замена корпуса": ["корпус"],
    "замена нижнего шлейфа": ["нижний шлейф"], "замена разъёма зарядки": ["нижний шлейф"], "замена шлейфа": ["шлейф кнопок", "шлейф датчика приближения", "шлейф вспышки"],
    "замена динамика": ["слуховой динамик", "полифонический динамик"],
    // v60 — Mac: «быстрый поиск запчасти на складе, когда добавляешь работу из прайса».
    "замена матрицы без крышки": ["матрица", "дисплей"], "замена задней крышки": ["задняя крышка", "заднее стекло"], "замена сенсора": ["тачскрин", "сенсор"], "замена клавиатуры": ["клавиатура", "топкейс"], "замена тачпада": ["тачпад"], "замена накопителя (ssd)": ["ssd"] };
  for (const [op,nodes] of Object.entries(OP_STOCK)) OP_STOCK[norm(op)] = nodes;
  function ppWorkOf(dev, op) {
    const list = S.svc.list.filter(x => x.device === dev && x.operation === op && x.work);
    if (!list.length) return null;
    // АКБ широких Mac-линеек выбираются точным вариантом: общий подбор
    // поставщика не определяет год/тип батареи и тариф этого варианта.
    if (((/^MacBook/.test(dev) && op === "замена аккумулятора") || op === "замена заднего стекла") && list.length > 1) return null;
    const cnt = new Map(); for (const x of list) cnt.set(x.work, (cnt.get(x.work) || 0) + 1);
    const work = [...cnt].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
    return { work, warranty_days: list.find(x => x.work === work)?.warranty_days || null };
  }
  // Название детали поставщика без «для Apple iPhone 13 (черный)» и хвоста наличия — его увидит
  // клиент в «Выполненных работах» и «Запчастях», поэтому коротко и без поставщика.
  function ppShort(t, dev) {
    let s = String(t || "").replace(/\s*·\s*(в Сочи|под заказ).*$/, "");
    if (s.includes(" · ")) s = s.split(" · ").slice(1).join(" · "); // Виталя: «Аккумуляторы · Оригинал (без привязки)»
    const at = dev ? s.toLowerCase().indexOf(dev.toLowerCase()) : -1;
    if (at >= 0) s = s.slice(at + dev.length).replace(/^(\/[^\s/]+(\s(pro|max|plus|mini))*)+/i, "").replace(/^\s*\([^)]*\)/, "");
    s = s.replace(/^[\s,.-]+/, "").trim();
    return (s || String(t || "")).slice(0, 60);
  }
  // У MOS в индексе «АКБ на iP 13» без класса — класс в разделе прайса (H: «…, раздел «IC SMART (Под привязку, статус Б/У)»»).
  const mosLabel = o => { const sec = String(o.f || "").match(/раздел «(.+)»$/)?.[1] || ""; return sec ? (/^акб на|на ip|^дисплей/i.test(o.t) ? sec : `${o.t} · ${sec}`) : o.t; };
  function ppExtras(dev) {
    const ops = [...new Set(S.svc.list.filter(x => x.device === dev && OP_PART[norm(x.operation)]).map(x => x.operation))];
    const out = [];
    for (const op of ops) {
      const w = ppWorkOf(dev, op); if (!w) continue;
      const nodes = OP_STOCK[norm(op)], models = S.stock?.rows ? skModelsFor(dev) : [];
      if (nodes && models.length) for (const x of S.stock.rows)
        if (x.qty > 0 && x.cost != null && models.includes(x.model) && nodes.includes(norm(x.node)) && !skMacMismatch(dev, op, x))
          out.push({ kind: "stock", operation: op, variant: x.variant + (x.color ? ", " + skColor(x.color) : ""), src: x.src, cost: x.cost, stock: x.key, qty: x.qty, ...w });
      // MOS обычно уже в прайсе, но не всегда: вариант прайса берётся у склада, где дешевле (Liberti, полка Витали), и тогда
      // деталь MOS этого варианта пропадала из списка совсем. v86 (25.10.2026), владелец: «почему не видит в оболочке АКБ BOX
      // ориг чип от мосов» — BOX на iPhone 13 был от Liberti. Теперь MOS показывается, если его закупки нет среди строк прайса.
      const inPrice = new Set(S.svc.list.filter(x => x.device === dev && x.operation === op && /mos/i.test(x.part_source || "")).map(x => x.part_cost));
      for (const o of suppList(dev, op)) if (norm(o.s) !== "moslcd" || !inPrice.has(o.c))
        out.push({ kind: "supp", operation: op, variant: norm(o.s) === "moslcd" ? mosLabel(o) : ppShort(o.t, dev), title: o.t, src: o.s, cost: o.c, here: suppHere(o.t), ...w });
    }
    for (const x of out) {
      x.device = dev;
      if (/^MacBook/.test(dev) && x.operation === "замена аккумулятора") { x.part_price = Math.ceil(x.cost / 500) * 500; x.price = x.work + x.part_price; }
      else x.price = Math.ceil((x.work + x.cost) / 100) * 100;
    }
    const rank = x => x.kind === "stock" ? 0 : x.here ? 1 : 2;
    return out.sort((a, b) => ops.indexOf(a.operation) - ops.indexOf(b.operation) || rank(a) - rank(b) || a.cost - b.cost);
  }
  function addExtra(key, r, j) {
    const x = S.pp?.extra?.[j]; if (!x) return;
    addServiceObj(key, r, { device: x.device, operation: x.operation, variant: x.variant, price: x.price, warranty_days: x.warranty_days },
      { src: x.src, cost: x.cost, stock: x.stock || null });
  }
  function addService(key, r, i) {
    const x = S.svc?.list?.[i]; if (x) addServiceObj(key, r, x, null);
  }
  function addServiceObj(key, r, x, part) {
    const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
    const work = cap(x.operation) + (x.variant ? ` (${x.variant})` : "");
    // Что добавили — запомнить (v79): «✕» убирает работу из «Выполненных работ», её цену из итога и запчасть разом.
    const svc = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), work, base: x.price || 0, unpriced:x.price==null&&!x.price_free, beforeWarranty:val(C.warranty) };
    ((S.svcLog ||= {})[key] ||= []).push(svc);
    setDirty(key, C.work, addPhrase(val(C.work), work));
    if (Number.isFinite(x.price)) {
      const d = parseDiscount(val(C.discount)), pay = val(C.payment), q = toNum(val(C.total)), base = (q == null ? 0 : baseOf(q, d, pay)) + x.price;
      setDirty(key, C.total, String(finalOf(base, d, pay)));
    }
    const partBase = OP_PART[norm(x.operation)];
    // «Только работа» (запчасть по модели, напр. задняя крышка Android, v80) — строка запчасти без цены: под ней
    // варианты поставщиков именно для этой модели, выбор добавит цену детали к итогу (applySupplier).
    // Вариант услуги (v83, x.opt: «оригинал», «без гарантии») — не вариант запчасти: строку детали без закупки не ставим.
    if (partBase && (part || x.part_cost || (x.variant && !x.opt) || x.work_only)) {
      const src = part ? part.src : (SRC_NAME.find(([re]) => re.test(x.part_source || "")) || [, ""])[1];
      const cost = part ? part.cost : x.part_cost;
      const list = partsOf(key, r).filter(p => p.name || p.src || p.cost);
      const row = { name: partBase + (x.variant ? ` (${x.variant})` : ""), src, cost: cost != null ? String(cost) : "", dev: x.device, op: x.operation, var: x.variant || "", fromSvc: true, svcId: svc.id };
      if (part?.item) row.item = part.item;
      if (part?.stock) {
        row.stock = part.stock; // с нашей полки — спишется при сохранении, как кнопка «взять со склада»
        const own = skOwnSrc(S.stock?.byKey?.get(part.stock)); if (own) row.src = own;
      }
      list.push(row);
      S.parts.set(key, list); syncParts(key);
    }
    const days = x.warranty_days, had = toNum(String(val(C.warranty)).match(/\d+/)?.[0]);
    if (days && (had == null || days > had)) { svc.warrantySet = days + " дней"; setDirty(key, C.warranty, svc.warrantySet); }
    if(key==='quote'&&S.pp)S.pp.open=false;
    const y = window.scrollY; render(); window.scrollTo(0, y);
    toast(`Добавлено: ${work}${x.price ? " — " + (x.price_is_from ? "от " : "") + money(x.price) + ". Итого " + money(val(C.total)) : ""}`, null, true);
  }

  // ── снять работу из прайса целиком (v79, 24.10.2026) ─────────────────────────────────────
  // Владелец: «выбираешь работы из прайса, потом удаляешь оттуда же крестиком — они остаются в заполненном поле и в
  // сумме; если хочется что-то переделать, приходится удалять в двух местах. Можно, чтобы при удалении запчасти или работы
  // из прайса они убирались и с других мест и из расчёта?». Теперь «✕» у такой работы убирает: фразу из «Выполненных
  // работ», её цену из «Итого» (с учётом скидки и оплаты, как при добавлении) и её запчасть из списка (с закупкой).
  // В этой же сессии всё известно точно (S.svcLog: фраза и сумма, у запчасти — svcId). У запчасти, записанной раньше,
  // работа узнаётся по названию «Деталь (вариант)» ↔ «Замена … (вариант)», цена — из прайса этой модели; тогда сначала
  // вопрос, что именно уберётся (цену могли поменять руками).
  const valOf = (key, r) => c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
  function minusTotal(key, r, base) {
    const val = valOf(key, r), d = parseDiscount(val(C.discount)), pay = val(C.payment), q = toNum(val(C.total));
    if (!base || q == null) return;
    const left = Math.max(0, baseOf(q, d, pay) - base);
    setDirty(key, C.total, left ? String(finalOf(left, d, pay)) : ""); // убрали всё — пусто, а не «0» (0 — это «бесплатно»)
  }
  function removeService(key, r, svc) {
    const val = valOf(key, r);
    if(svc.base==null){toast("Сначала укажите сумму услуги, чтобы убрать её из итога",null,true);return;}
    if (hasServiceText(val(C.work), svc.work)) setDirty(key, C.work, removeServiceText(val(C.work), svc.work));
    const list = partsOf(key, r), mine = svc.id ? list.filter(p => p.svcId === svc.id) : [];
    // Деталь могли сменить у поставщика после добавления — эта разница попала в итог (applySupplier: svcAdded), её тоже
    // вычитаем. Цена, вписанная в строку руками, итог не меняла — её не трогаем.
    const delta = mine.reduce((a, p) => a + (p.svcAdded || 0), 0);
    minusTotal(key, r, (svc.base || 0) + delta);
    if(svc.warrantySet&&val(C.warranty)===svc.warrantySet&&(S.svcLog?.[key]||[]).length===1)setDirty(key,C.warranty,svc.beforeWarranty||"");
    const left = list.filter(p => !svc.id || p.svcId !== svc.id);
    if (left.length !== list.length) { S.parts.set(key, left.length ? left : [{ name: "", src: "", cost: "" }]); syncParts(key); }
    if (S.svcLog?.[key]) S.svcLog[key] = S.svcLog[key].filter(x => x.id !== svc.id);
    toast(`Убрано: ${svc.work}${svc.base + delta ? ` (−${money(svc.base + delta)})` : ""} — из работ, итога и запчастей. Итого ${money(val(C.total)) || "—"}`, null, true);
  }
  // Запчасть, записанная раньше: «Дисплейный модуль (In-Cell TFT Full HD)» → работа «Замена дисплея (In-Cell TFT Full HD)».
  function serviceOfPart(key, r, p) {
    const m = String(p.name || "").match(/^(.+?)\s*\((.+)\)\s*$/), base = (m ? m[1] : String(p.name || "")).trim(), variant = m ? m[2].trim() : "";
    const op = p.op || Object.keys(OP_PART).find(o => norm(OP_PART[o]) === norm(base)); if (!op) return null;
    const work = cap(op) + (variant ? ` (${variant})` : "");
    if (!hasPhrase(valOf(key, r)(C.work), work)) return null;
    const dev = p.dev || (S.svc?.devices ? matchDevice(valOf(key, r)(C.device)) : "");
    const hit = (S.svc?.list || []).find(x => x.device === dev && norm(x.operation) === norm(op) && norm(x.variant || "") === norm(variant));
    return { work, base: hit?.price || 0, guess: true };
  }
  function serviceTextPattern(work) {
    const phrase=String(work||'').replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+');
    return new RegExp('(^|[.;\\n]\\s*)'+phrase+'(?=$|[.;\\n])','i');
  }
  const hasServiceText=(text,work)=>serviceTextPattern(work).test(String(text||''));
  const removeServiceText=(text,work)=>String(text||'').replace(serviceTextPattern(work),'').replace(/^[.;\s]+|[.;\s]+$/g,'');
  function serviceValues(key,r) {
    return c=>S.dirty.has(key+':'+c)?S.dirty.get(key+':'+c):(r?cell(r,c):'');
  }
  function serviceBasis(key,r) {
    const v=serviceValues(key,r),text=x=>String(x??'').replace(/\r\n/g,'\n').trim();
    const identity=norm(String(v(C.name)||'').split('\n')[0])+'|'+(phones(v(C.phone))[0]?.d||String(v(C.phone)||'').replace(/\D/g,'')),stamp=seed=>{let n=seed;for(const ch of identity)n=Math.imul(n^ch.charCodeAt(0),16777619);return (n>>>0).toString(36);};
    return {work:text(v(C.work)),parts:text(v(C.parts)),from:text(v(C.partFrom)),cost:toNum(v(C.partCost)),client:stamp(2166136261)+'-'+stamp(2246822519)};
  }
  function storedServices(key,r) {
    if(!['repair','other','internal'].includes(dealKey(serviceValues(key,r)(C.type))))return null;
    try{const m=JSON.parse(serviceValues(key,r)(C.serviceMeta)||'null');return m?.v===1&&Array.isArray(m.services)&&Array.isArray(m.parts)&&m.basis&&m.basis.client===serviceBasis(key,r).client?m:null;}catch{return null;}
  }
  function servicesOf(key,r) {
    S.svcLog ||= {};if(Object.prototype.hasOwnProperty.call(S.svcLog,key))return S.svcLog[key];
    const v=serviceValues(key,r),basis=serviceBasis(key,r),m=storedServices(key,r);
    if(m&&m.basis.work===basis.work&&m.services.every(s=>s&&typeof s.id==='string'&&typeof s.work==='string'&&(s.base===null||Number.isFinite(s.base)&&s.base>=0))){
      return S.svcLog[key]=m.services.map(s=>({...s}));
    }
    if(!r)return S.svcLog[key]=[];
    const phrases=String(v(C.work)||'').split(/[;\n]+|(?<!\d)\.|\.(?!\d)/).map(s=>s.trim()).filter(Boolean),total=dealKey(v(C.type))==='internal'?null:baseOf(toNum(v(C.total)),parseDiscount(v(C.discount)),v(C.payment));
    return S.svcLog[key]=phrases.map((work,i)=>({id:'legacy-'+r.row+'-'+i,work,base:phrases.length===1?total:null,legacy:true}));
  }
  function stageServiceMeta(key,r) {
    const v=serviceValues(key,r);if(!['repair','other','internal'].includes(dealKey(v(C.type))))return;
    const services=servicesOf(key,r).filter(s=>hasServiceText(v(C.work),s.work));
    if(!services.length&&!v(C.serviceMeta)&&!partsOf(key,r).some(p=>p.stock))return;
    const data={v:1,basis:serviceBasis(key,r),services,parts:partsOf(key,r).map(({stockRestored,...p})=>p)};
    setDirty(key,C.serviceMeta,JSON.stringify(data));
  }
  function serviceAmount(key,r,svc) {
    if(svc.base==null)return null;
    return svc.base+partsOf(key,r).filter(p=>p.svcId===svc.id).reduce((n,p)=>n+(p.svcAdded||0),0);
  }
  function svcLogHtml(key) {
    const r=key==="new"?null:S.rows.find(x=>x.row===key),log=servicesOf(key,r); if (!log.length) return "";
    // Цена — полем (v80): владелец — «после выбора этой работы из прайса я смог изменить цену этой работы».
    return `<div class="svc-log">${log.map(x => `<span class="chip svc-chip">${esc(x.work)} · <input class="svc-price" data-svcprice="${esc(x.id)}" value="${esc(x.unpriced?"":serviceAmount(key,r,x) ?? "")}" inputmode="numeric" autocomplete="off" title="Итог услуги вместе с выбранной запчастью — итог заказа пересчитается"> ₽<button type="button" class="linkbtn" data-act="svcrm" data-id="${esc(x.id)}" title="Убрать из работ, итога и запчастей">✕</button></span>`).join("")}</div>${log.some(s=>s.base==null||s.unpriced)?`<p class="note">Общий итог сохранён. Укажите суммы всех услуг, чтобы пересчитать его по этой разбивке.</p>`:""}`;
  }

  // Новая цена работы из прайса: итог −старая +новая (через baseOf/finalOf — скидка и наценка за оплату учтены).
  function repriceService(key, r, svc, price) {
    const val = valOf(key, r), d = parseDiscount(val(C.discount)), pay = val(C.payment), q = toNum(val(C.total));
    const log=servicesOf(key,r);
    if(log.some(s=>s.base==null)){
      svc.base=price;delete svc.unpriced;
      if(log.every(s=>s.base!=null&&!s.unpriced))setDirty(key,C.total,String(finalOf(log.reduce((n,s)=>n+(serviceAmount(key,r,s)||0),0),d,pay)));
      stageServiceMeta(key,r);refreshSaveBar(key);return;
    }
    const base = Math.max(0, (q == null ? 0 : baseOf(q, d, pay)) - serviceAmount(key,r,svc) + price);
    setDirty(key, C.total, base ? String(finalOf(base, d, pay)) : "");
    toast(`${svc.work}: ${money(svc.base || 0)} → ${money(price)} · итог ${money(val(C.total)) || "—"}`);
    svc.base = price;delete svc.unpriced;
    for(const p of partsOf(key,r))if(p.svcId===svc.id)p.svcAdded=0;
    syncParts(key);stageServiceMeta(key,r);
  }
  document.addEventListener("change", e => {
    const id = e.target.dataset?.svcprice; if (id == null) return;
    const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), svc = servicesOf(key,r).find(x => x.id === id);
    const price = toNum(e.target.value);
    if (!svc || price == null || price < 0) { if (svc) e.target.value = svc.base || ""; return; }
    if (svc.unpriced || price !== serviceAmount(key,r,svc)) { repriceService(key, r, svc, price); if (key === "new") saveDraft(); refreshSaveBar(key); rerenderKeep(); }
  });

  // ── запчасти списком: название · откуда · закупка (v18) ─────────────────────
  // В таблице по-прежнему три колонки: O «Запчасти» (уходит клиенту в отчёте — только
  // названия), U «Откуда» и S «Стоимость (запчасть)». Одна запчасть пишется как раньше:
  // O — название, U — источник, S — закупка. Несколько: O — названия через запятую,
  // U — по строке на запчасть «название: источник, цена ₽», S — сумма закупок.
  // Так видно, какая запчасть откуда, и клиент источников и закупки не видит.
  function splitList(s) {
    const out = []; let depth = 0, cur = "";
    for (const ch of String(s ?? "")) {
      if (ch === "(" || ch === "[") depth++;
      if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
      if ((ch === "," || ch === "\n" || ch === ";") && !depth) { if (cur.trim()) out.push(cur.trim()); cur = ""; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function parseParts(O, U, Sv) {
    const lines = String(U ?? "").split("\n").map(s => s.trim()).filter(Boolean);
    const mapped = lines.map(l => l.match(/^(.+?):\s*(.*?)(?:,\s*([\d\s ]+)\s*₽)?$/));
    if (lines.length > 1 && mapped.every(Boolean)) return mapped.map(m => ({ name: m[1].trim(), src: m[2].trim() === "?" ? "" : m[2].trim(), cost: m[3] ? String(toNum(m[3])) : "" }));
    const names = splitList(O), srcs = splitList(U);
    const rows = names.map((name, i) => ({ name, src: names.length === 1 ? String(U ?? "").trim() : srcs.length === names.length ? srcs[i] : srcs.length === 1 ? srcs[0] : "", cost: "" }));
    if (!rows.length && (String(U ?? "").trim() || toNum(Sv) != null)) rows.push({ name: "", src: String(U ?? "").trim(), cost: "" });
    if (rows.length === 1 && toNum(Sv) != null) rows[0].cost = String(toNum(Sv));
    return rows;
  }
  function composeParts(list) {
    const L = list.filter(p => String(p.name).trim() || String(p.src).trim() || toNum(p.cost) != null);
    const O = L.map(p => String(p.name).trim()).filter(Boolean).join(", ");
    const costs = L.map(p => toNum(p.cost)).filter(x => x != null);
    let U;
    if (L.length <= 1) U = String(L[0]?.src ?? "").trim();
    else if (!costs.length && L.every(p => String(p.src).trim() === String(L[0].src).trim())) U = String(L[0].src).trim();
    else U = L.map(p => `${String(p.name).trim() || "?"}: ${String(p.src).trim() || "?"}${toNum(p.cost) != null ? ", " + toNum(p.cost) + " ₽" : ""}`).join("\n");
    return { O, U, S: costs.length ? String(costs.reduce((a, b) => a + b, 0)) : null };
  }
  function partsOf(key, r) {
    if (!S.parts.has(key)) {
      const v = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
      const basis=serviceBasis(key,r),m=storedServices(key,r);
      const same=m&&m.basis.parts===basis.parts&&m.basis.from===basis.from&&m.basis.cost===basis.cost;
      const list=same?m.parts.map(p=>({...p,...(p.stock?{stockRestored:true}:{})})):parseParts(v(C.parts),v(C.partFrom),v(C.partCost));
      const log=r?servicesOf(key,r):(S.svcLog?.[key]||[]),ids=new Set(log.map(s=>s.id));
      for(const p of list)if(p.svcId&&!ids.has(p.svcId)){delete p.svcId;delete p.fromSvc;delete p.svcAdded;}
      if(log.length===1)for(const p of list){p.svcId=log[0].id;p.fromSvc=true;}
      S.parts.set(key, list.length ? list : [{ name: "", src: "", cost: "" }]);
      // S взята из списка (одна запчасть с ценой = S) — при очистке списка её надо очищать (v78, syncParts).
      const comp = composeParts(list).S;
      if (comp != null && toNum(comp) === toNum(v(C.partCost))) (S.partsSum ||= {})[key] = comp; else if (S.partsSum) delete S.partsSum[key];
    }
    return S.parts.get(key);
  }
  // S (закупка) — сумма цен из списка. *Исправлено 24.10.2026 (v78):* раньше при списке БЕЗ цен S не трогалась вовсе,
  // и стёртая цена или удалённая последняя запчасть оставляли закупку в таблице: №7847 — запчасти и «Откуда» пустые,
  // а S = 6000, и «Чистая работа» ушла в −2000 (10000 − 6000 закупка − 6000 сторонний мастер), убрать было нечем.
  // Теперь S очищается, если список опустел или S была взята из списка (у старых заказов с суммой «без разбивки» на
  // несколько запчастей S по-прежнему не трогается — там её не из чего пересчитать).
  function syncParts(key) {
    const { O, U, S: sum } = composeParts(S.parts.get(key) || []);
    setDirty(key, C.parts, O); setDirty(key, C.partFrom, U);
    if (sum != null) { setDirty(key, C.partCost, sum); (S.partsSum ||= {})[key] = sum; return; }
    if ((!O && !U) || S.partsSum?.[key] != null) { setDirty(key, C.partCost, ""); if (S.partsSum) delete S.partsSum[key]; }
  }
  // ── «Продажа запчастей» (v62, 09.10.2026) ──────────────────────────────────────────
  // Новый тип сделки. Запчасть берётся поиском по всему складу: встаёт в список запчастей с поставщиком и
  // закупкой (S), цена продажи с полки прибавляется к итогу (с учётом скидки и оплаты), «что продаём» (E)
  // заполняется само; при сохранении позиция списывается со склада — тем же путём, что в ремонте.
  function spPickHtml(key, r) {
    if (!S.stock?.rows) { if (!S.stock?.wait) loadStock().then(() => rerenderKeep()); return `<div class="note">Загружаю склад…</div>`; }
    const q = S.spq || "", words = skWords(q).split(" ").filter(Boolean).map(w => SK_SYN[w] || w), taken = new Map();
    for (const p of partsOf(key, r)) if (p.stock) taken.set(p.stock, (taken.get(p.stock) || 0) + 1);
    const free = x => x.qty - (taken.get(x.key) || 0);
    const found = words.length ? S.stock.rows.filter(x => free(x) > 0 && words.every(w => skWords(`${x.node} ${x.model} ${x.variant} ${x.color} ${x.own ? x.src + " " + x.note : ""}`).includes(w)))
      .sort((a, b) => skNodeRank(a.node) - skNodeRank(b.node)).slice(0, 20) : [];
    // Каталог поставщиков (v66): то, чего нет на полке, — из индекса цен (те же позиции, что в «Сравнить склады»).
    const supp = words.length ? spSuppFind(words) : [];
    S.spSuppList = supp;
    const sel = S.spSel, sold = sel ? spSuppName(sel) : "";
    return `<div class="sp"><input class="search sp__q" type="search" data-act="spq" value="${esc(q)}" placeholder="📦 Найти на складе или у поставщиков — например «13 про акб»" autocomplete="off">
      ${sel ? `<div class="sp-add"><div><b>${esc(sold)}</b><small>${esc(sel.s)} · закупка ${money(sel.c)}${sel.u ? ` · <a href="${esc(sel.u)}" target="_blank" rel="noopener">на сайте ↗</a>` : ""}</small></div>
        <label class="sp-add__price">Цена продажи, ₽<input data-spprice inputmode="numeric" autocomplete="off" placeholder="сколько с клиента"></label>
        <div class="row"><button type="button" class="btn btn--sm" data-act="spsuppadd">＋ Добавить</button><button type="button" class="linkbtn" data-act="spsuppcancel">✕ отмена</button></div></div>` : ""}
      ${words.length ? (found.length ? `<div class="sp__h">📦 На складе</div><div class="sk-ba__list">${found.map(x => `<button type="button" class="sk-ba__item" data-act="sppick" data-k="${esc(x.key)}"><span>${esc(cap(x.node) + " · " + x.model)} · <b>${esc(x.variant)}</b>${x.color ? " · " + esc(x.color) : ""}${esc(skFrom(x))}</span><small>${x.price != null ? money(x.price) : "без цены"} · на полке ${free(x)}</small></button>`).join("")}</div>` : "")
        + (supp.length ? `<div class="sp__h">🏪 У поставщиков — под заказ</div><div class="sk-ba__list">${supp.map((o, i) => `<button type="button" class="sk-ba__item${sel === o ? " is-on" : ""}" data-act="spsupp" data-i="${i}"><span><b>${esc(o.s)}</b> · ${esc(o.dev)}${spClean(o.f || o.t) ? " · " + esc(spClean(o.f || o.t)) : ""}</span><small>закупка ${money(o.c)}${suppHere(o.t) ? " · в Сочи" : ""}</small></button>`).join("")}</div>` : "")
        + (found.length || supp.length ? "" : `<p class="note">Ни на складе, ни у поставщиков не нашлось. Впишите строкой ниже («＋ Запчасть»).</p>`)
        : `<p class="note">Со склада — встанет в список с закупкой, цена продажи прибавится к итогу, при сохранении спишется со склада. От поставщика — укажите цену продажи, закупка и поставщик встанут сами.</p>`}</div>`;
  }
  // «Продажа запчастей» из каталога поставщиков (v66, 12.10.2026). Владелец: «добавь возможность добавлять
  // запчасти из каталога поставщиков в режиме сделки „продажа запчастей“». Каталог — индекс цен (лист «CRM —
  // цены поставщиков»: MOS-LCD, Виталя, Liberti, PartsLog, магазины Mac). Правила цены продажи для чужих позиций
  // нет (автоцена есть только у склада Витали), поэтому цену вписывает человек; без неё позиция встаёт с
  // закупкой, а итог не меняется. Позиция помнит строку прайса (item, dev, op) — по ней «Попросить отложить»
  // найдёт полное наименование и ссылку.
  const spClean = t => String(t || "").replace(/\s*·\s*(в Сочи|под заказ).*$/, "").trim();
  const spSuppName = o => {
    const f = String(o.f || "").replace(/,\s*раздел «[^»]*»$/, "").trim();
    return f || `${OP_PART[norm(o.op)] || cap(String(o.op).replace(/^замена\s+/, ""))} ${o.dev}${spClean(o.t) ? " (" + spClean(o.t) + ")" : ""}`;
  };
  function spSuppFind(words) {
    if (!S.supp?.map) { if (!S.supp?.loading) loadSupplierPrices().then(() => rerenderKeep()); return []; }
    if (!S.supp.flat) {
      const flat = [];
      for (const [k, offers] of S.supp.map) { const [dev, op] = k.split("|"); for (const o of offers) flat.push({ ...o, dev, op, w: skWords(`${dev} ${op} ${OP_PART[norm(op)] || ""} ${o.s} ${o.f || o.t}`) }); }
      S.supp.flat = flat;
    }
    // Одна позиция Liberti подходит нескольким моделям («iPhone 8/SE 2020») — в выдаче один раз.
    const seen = new Set();
    return S.supp.flat.filter(o => words.every(w => o.w.includes(w))).sort((a, b) => a.c - b.c)
      .filter(o => { const k = o.s + "|" + (o.f || o.t) + "|" + o.c; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 20);
  }
  function spSuppAdd(key, r, o, sale) {
    const val = c => { const kk = key + ":" + c; return S.dirty.has(kk) ? S.dirty.get(kk) : (r ? cell(r, c) : ""); };
    const list = partsOf(key, r).filter(p => p.name || p.src || p.cost), name = spSuppName(o);
    list.push({ name, src: o.s, cost: String(o.c), item: spClean(o.t), dev: o.dev, op: o.op, sale: sale || null, spSupp: true });
    S.parts.set(key, list); syncParts(key);
    if (sale) { const d = parseDiscount(val(C.discount)), pay = val(C.payment), q = toNum(val(C.total)); setDirty(key, C.total, String(finalOf((q == null ? 0 : baseOf(q, d, pay)) + sale, d, pay))); }
    spAutoDevice(key, r, list, val);
    S.spq = ""; S.spSel = null;
    rerenderKeep();
    toast(`🏪 ${name} — ${o.s}, закупка ${money(o.c)}${sale ? " · продажа " + money(sale) : " · цену продажи впишите в «Итого»"} · итог ${money(val(C.total)) || "—"}`, null, true);
  }
  // «Что продаём» — из выбранного (склад и поставщики), пока его не правили руками.
  function spAutoDevice(key, r, list, val) {
    const names = list.filter(p => p.stock || p.spSupp).map(p => p.name).join("; "), cur = String(val(C.device) || "").trim();
    if (!cur || cur === (S.spAuto?.[key] || "")) { setDirty(key, C.device, names); (S.spAuto ||= {})[key] = names; }
  }
  function spAdd(key, r, k) {
    const x = S.stock?.byKey?.get(k); if (!x) return;
    const val = c => { const kk = key + ":" + c; return S.dirty.has(kk) ? S.dirty.get(kk) : (r ? cell(r, c) : ""); };
    const list = partsOf(key, r).filter(p => p.name || p.src || p.cost);
    const name = `${cap(x.node)} ${x.model}${x.variant ? " (" + x.variant + ")" : ""}`.replace(/\s+/g, " ").trim();
    list.push({ name, src: skOwnSrc(x) || x.src, cost: x.cost != null ? String(x.cost) : "", stock: k, sale: x.price ?? null });
    S.parts.set(key, list); syncParts(key);
    if (x.price) { const d = parseDiscount(val(C.discount)), pay = val(C.payment), q = toNum(val(C.total)); setDirty(key, C.total, String(finalOf((q == null ? 0 : baseOf(q, d, pay)) + x.price, d, pay))); }
    spAutoDevice(key, r, list, val);
    S.spq = ""; S.spSel = null;
    rerenderKeep();
    toast(`📦 ${name}${x.price ? " — " + money(x.price) : " — впишите цену"} · итог ${money(val(C.total))}`, null, true);
  }
  function partsHtml(key, r) {
    const list = partsOf(key, r);
    const again = () => { if (location.hash === "#/new" || /^#\/\d+/.test(location.hash)) { const y = window.scrollY; render(); window.scrollTo(0, y); } };
    if (!S.supp && !S.suppTried) { S.suppTried = true; Promise.all([loadServices(), loadSupplierPrices(), loadStock(), refreshSupplierPrices()]).then(again); }
    // Склад держим свежим (его правят и другие), но перерисовку не вклиниваем в набор текста.
    else if (!S.stock || skStale()) loadStock(true).then(() => { const a = document.activeElement; if (!(a && $app.contains(a) && /INPUT|TEXTAREA/.test(a.tagName))) again(); });
    const lock = !editable(C.parts, r) && key !== "new";
    const dl = (c, id) => S.opts[c]?.length ? `<datalist id="${id}">${S.opts[c].map(o => `<option value="${esc(o)}">`).join("")}</datalist>` : "";
    const { S: sum } = composeParts(list);
    const tableS = r ? toNum(cell(r, C.partCost)) : null;
    const note = sum == null && tableS != null && list.filter(p => p.name).length > 1 ? `Закупка всего в таблице: ${money(tableS)}, без разбивки — впишите по строкам, и сумма пересчитается.` : sum != null ? `Закупка всего: <b>${money(sum)}</b>` : "";
    return `<div class="parts${lock ? " is-lock" : ""}"><div class="parts__head"><span>Запчасть</span><span>Откуда</span><span>Закупка, ₽</span><span></span></div>
      ${list.map((p, i) => `<div class="parts__row">
        <input data-part="${i}" data-pf="name" value="${esc(p.name)}" data-list="dl-pname" placeholder="Например, АКБ" spellcheck="true" lang="ru"${lock ? " disabled" : ""}>
        <input data-part="${i}" data-pf="src" value="${esc(p.src)}" data-list="dl-psrc" placeholder="Откуда"${lock ? " disabled" : ""}>
        <input data-part="${i}" data-pf="cost" value="${esc(p.cost)}" inputmode="decimal" placeholder="0"${lock ? " disabled" : ""}>
        <button type="button" class="linkbtn" data-act="rmpart" data-i="${i}" title="Убрать"${lock ? " disabled" : ""}>✕</button></div>${lock ? "" : enterChipsHtml(i, p) + supplierChipsHtml(key, r, p, i) + stockPartHtml(key, r, p, i) + compareHtml(key, r, p, i)}`).join("")}
      <div class="parts__foot"><button type="button" class="btn btn--ghost btn--sm" data-act="addpart"${lock ? " disabled" : ""}>＋ Запчасть</button><span class="note" data-parts-note>${note}</span></div>
      ${holdHtml(key, r, list)}
      ${stockOrderHtml(r, lock)}
      ${dl(C.parts, "dl-pname")}${dl(C.partFrom, "dl-psrc")}</div>`;
  }


  // ── «Попросить отложить» на складе (v56, 06.10.2026, план 93 §11.49) ─────────────────
  // Владелец: «сообщение в WhatsApp и Telegram с рабочего номера на склад, откуда берём запчасть, с
  // просьбой отложить; лучше кнопку после добавления запчастей, чтобы нажимал сам. MOS-LCD и Либерти,
  // другие пока не надо». У запчастей этих складов в блоке — «📦 Попросить отложить»: готовый текст (можно
  // поправить) и кнопки контактов; отправка — дверь `crm-hold` (SupplierHold.js) с рабочих Telegram
  // @ironsochi и WhatsApp. Номера складов — только в двери: этот код публичный.
  // v65 (10.10.2026), владелец: «когда просим отложить, у Либерти и PartsLog прикрепляй ссылку с их сайта и
  // пиши цену, а у мосов давай полное наименование с ценой». До v65 в тексте было только название из прайса —
  // у MOS-LCD это лишь вариант качества («In-Cell TFT Full HD — 1 шт»), без узла, модели и цены. Ссылку,
  // полное наименование и артикул даёт индекс цен (колонки G–I листа «CRM — цены поставщиков»), цена — закупка
  // из строки запчасти. PartsLog добавлен по той же просьбе (контакт — из Контактов владельца).
  const HOLD_SUPPLIERS = [
    { key: "moslcd", label: "MosLCD", re: /mos-?lcd|мос ?лсд/i, contacts: [["store", "MosLCD Сочи"], ["vladimir", "Владимир"], ["veronika", "Вероника"]] },
    { key: "liberti", label: "Либерти", re: /libert|либерт/i, contacts: [["atrium", "Либерти Атриум"]] },
    // v82 (24.10.2026), владелец: «для партслога сообщение должно просить отправить курьером, а мы переведём им на
    // карту» — PartsLog не забираем сами, как у MOS-LCD и Либерти, поэтому вместо «когда можно забрать» — курьер и оплата.
    { key: "partslog", label: "PartsLog", re: /parts ?log|партс ?лог/i, contacts: [["main", "PartsLog"]],
      tail: "Отправьте, пожалуйста, курьером к нам: Сочи, ул. Московская, 5. Оплату переведём вам на карту — пришлите сумму с доставкой и номер карты. Спасибо!" },
    // v93 (28.10.2026): Скаймоби — склад в Сочи (Воровского, 60; Адлер; Донская), забираем сами, как у Либерти.
    { key: "skymoby", label: "Скаймоби", re: /skymob|скай ?моби/i, contacts: [["main", "Скаймоби"]] },
  ];
  // Позиция индекса цен, из которой взята запчасть: тот же поставщик и та же строка прайса (p.item), при
  // равных — та же закупка; без p.item (поставщика вписали руками) — единственная позиция с такой закупкой.
  function holdOffer(H, p, key, r) {
    const { dev, op } = partMeta(p, key, r), cost = toNum(p.cost);
    const same = ((dev && op && suppList(dev, op)) || []).filter(o => H.re.test(o.s));
    const clean = t => String(t || "").replace(/\s*·\s*(в Сочи|под заказ).*$/, "").trim();
    const byItem = p.item ? same.filter(o => clean(o.t) === p.item) : [];
    const byCost = (byItem.length ? byItem : same).filter(o => o.c === cost);
    return byCost.length === 1 || (byItem.length && byCost.length) ? byCost[0] : byItem[0] || null;
  }
  const holdParts = (H, list) => list.filter(p => String(p.name).trim() && H.re.test(p.src || ""));
  function holdText(key, r, parts) {
    const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
    const raw = String(val(C.device) || "").split("\n")[0].trim(), lines = new Map();
    const H = HOLD_SUPPLIERS.find(h => parts[0] && h.re.test(parts[0].src || ""));
    for (const p of parts) {
      const dev = partMeta(p, key, r).dev || raw, o = H && holdOffer(H, p, key, r);
      const base = p.name.trim() + (dev && !norm(p.name).includes(norm(dev)) ? " для " + dev : "");
      // MOS-LCD: в p.item только вариант («In-Cell TFT Full HD») — без строки индекса дописываем его к названию запчасти.
      const name = o?.f || (p.item && H?.key === "moslcd" && !norm(p.item).includes(norm(dev || "-")) ? `${base} (${p.item})` : p.item || base);
      const price = toNum(p.cost), id = [name, price, o?.u || ""].join("|");
      const l = lines.get(id) || { name, price, art: o?.a || "", url: o?.u || "", q: 0 }; l.q++; lines.set(id, l);
    }
    const many = lines.size > 1;
    return ["Здравствуйте! Это IRON SERVICE.", `Отложите, пожалуйста, для нас${many ? " запчасти" : ""}:`,
      ...[...lines.values()].map((l, i) => `${many ? i + 1 + ". " : ""}${l.name} — ${l.q} шт${l.price ? ` × ${money(l.price)}` : ""}${l.art ? `, арт. ${l.art}` : ""}${l.url ? "\n" + l.url : ""}`),
      H?.tail || "Подскажите, когда можно забрать. Спасибо!"].join("\n");
  }
  function holdHtml(key, r, list) {
    return HOLD_SUPPLIERS.map(H => {
      const parts = holdParts(H, list); if (!parts.length) return "";
      const st = (S.hold ||= {})[key + "|" + H.key] || {}, sent = st.sent || {};
      const done = Object.entries(sent).map(([c, t]) => `${esc(H.contacts.find(x => x[0] === c)?.[1] || c)} ${esc(t)}`).join(", ");
      return `<div class="hold"><div class="hold__row"><span>📦 ${esc(H.label)}: <b>${parts.length}</b> поз.${done ? ` · ✓ попросили: ${done}` : ""}</span>
        <button type="button" class="btn btn--ghost btn--sm" data-act="holdopen" data-h="${H.key}">${st.open ? "Свернуть" : "Попросить отложить"}</button></div>
        ${st.open ? `<textarea class="hold__text" data-holdtext="${H.key}" rows="${Math.min(10, String(st.text || "").split("\n").length + 1)}">${esc(st.text || "")}</textarea>
        <div class="row hold__to"><span class="note">Кому:</span>${H.contacts.map(([c, name]) => `<button type="button" class="btn btn--sm" data-act="holdsend" data-h="${H.key}" data-c="${c}"${S.holdBusy === key + H.key + c ? " disabled" : ""}>${sent[c] ? "✓ " : ""}${esc(name)}</button>`).join("")}</div>
        <p class="note">Уйдёт с рабочих Telegram @ironsochi и WhatsApp. Текст можно поправить перед отправкой.</p>` : ""}</div>`;
    }).join("");
  }
  async function holdSend(t) {
    const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2));
    const H = HOLD_SUPPLIERS.find(x => x.key === t.dataset.h), c = t.dataset.c, name = H?.contacts.find(x => x[0] === c)?.[1] || c;
    const st = S.hold?.[key + "|" + H?.key]; if (!H || !st) return;
    const text = String($app.querySelector(`[data-holdtext="${H.key}"]`)?.value ?? st.text ?? "").trim();
    if (!text) return toast("Пустой текст — нечего отправлять");
    st.text = text;
    const call = again => DEMO ? Promise.resolve({ ok: true, at: mskStamp().slice(11, 16), telegram: "ok", whatsapp: "ok" })
      : doorPost(CFG.doors[0], "crm-hold", JSON.stringify({ token: S.token, supplier: H.key, contact: c, text, again })).then(({ text: x }) => { try { return JSON.parse(x); } catch { return { ok: false, error: "дверь ответила не JSON" }; } });
    S.holdBusy = key + H.key + c; rerenderKeep();
    try {
      let j = await call(false);
      if (!j.ok && j.already && confirm(`${name} уже получил этот запрос в ${j.already}. Отправить ещё раз?`)) j = await call(true);
      if (!j.ok) { if (!j.already) toast("Не ушло: " + (j.error || "дверь не ответила"), null, true); return; }
      (st.sent ||= {})[c] = j.at;
      const ch = [j.telegram === "ok" && "Telegram", j.whatsapp === "ok" && "WhatsApp"].filter(Boolean).join(" и ");
      const miss = [j.telegram !== "ok" && `Telegram: ${j.telegram}`, j.whatsapp !== "ok" && `WhatsApp: ${j.whatsapp}`].filter(Boolean).join("; ");
      toast(`📦 ${name}: попросили отложить — ушло в ${ch}${miss ? ` (${miss})` : ""}`, null, true);
    } catch (e) { toast("Не ушло: " + e.message, null, true); }
    finally { S.holdBusy = null; rerenderKeep(); }
  }

  // ── скидка (v26, 28.09.2026) ─────────────────────────────────────────────────
  // В таблице — W «Скидка»: «500 ₽» или «10%». Q «Итого» остаётся суммой, которую платит
  // клиент, уже со скидкой — поэтому маржа (R = Q − S − T), статистика и отчёты считают как
  // раньше. Сумма без скидки не хранится: она выводится из Q и скидки.
  function parseDiscount(v) {
    const t = String(v ?? "").trim().replace(",", "."); let m;
    if ((m = t.match(/^(\d+(?:\.\d+)?)\s*%$/))) return +m[1] > 0 && +m[1] < 100 ? { pct: +m[1] } : null;
    if ((m = t.match(/^(\d+(?:\.\d+)?)\s*(?:₽|р\.?|руб\.?)?$/i))) return +m[1] > 0 ? { rub: +m[1] } : null;
    return null;
  }
  const discText = d => !d ? "" : d.pct != null ? `${d.pct}%` : `${d.rub} ₽`;
  const discRub = (d, base) => !d ? 0 : d.pct != null ? Math.round(base * d.pct / 100) : d.rub;
  // ── оплата (v62, 09.10.2026) ────────────────────────────────────────────────────────
  // Владелец: «во все сделки добавь типы оплаты: наличные, перевод, по карте или QR-кодом, по счёту на организацию;
  // для всех, кроме наличных и перевода, — автоматическое увеличение цены на 10%». AJ «Оплата»; Q «Итого» —
  // по-прежнему сколько платит клиент, уже с +10%. Итог = (сумма без скидки − скидка) × (1 + 10%), обратно —
  // так же; поэтому работа из прайса, скидка и смена поставщика пересчитывают итог с учётом оплаты. В выкупе
  // платим мы — там оплата только отмечается, без наценки.
  const PAY_TYPES = ["Наличные", "Перевод", "Карта или QR", "Счёт на организацию"];
  const payUp = p => /карт|qr|сч[её]т/i.test(String(p || "")) ? 0.1 : 0;
  // Сумма без скидки (и без наценки за оплату) из итога: 10% скидки от 5000 → итог 4500 → без скидки 5000.
  // credit — зачёт трейд-ина (v68): клиент доплачивает «итог − зачёт», и +10% за карту/счёт берутся только с доплаты:
  // итог = x + 10% × (x − зачёт), где x — сумма со скидкой. Без зачёта формулы прежние.
  const baseOf = (q, d, pay, credit = 0) => { if (q == null) return null; const u = payUp(pay);
    const pre = !u ? q : q <= credit ? q : Math.round((q + u * credit) / (1 + u));
    return !d ? pre : d.pct != null ? Math.round(pre / (1 - d.pct / 100)) : pre + d.rub; };
  const finalOf = (base, d, pay, credit = 0) => { const x = base - discRub(d, base); return Math.max(0, Math.round(x + payUp(pay) * Math.max(0, x - credit))); };
  // ── Трейд-ин внутри продажи (v68–v71, 17.10.2026) ───────────────────────────────────
  // Владелец: «неудобно заполнять трейд-ин: нет „подгрузить заказ из бота“ и непонятно устроены поля. Объедини
  // продажу нового и трейд-ин: в продаже галочка „трейд-ин“, и в трейд-ин можно добавить несколько устройств».
  // v71 — всё в одном заказе. Владелец: «сданные прошли двумя новыми заказами — неудобно; нужно, чтобы всё было в
  // одном заказе продажи с трейд-ином и оболочка сама считала, сколько клиент доплачивает за новое устройство».
  // Сданные — списком в AK этой же строки (по строке на устройство: «модель · IMEI … · состояние · зачёт N ₽»),
  // сумма зачёта — в AE. Q — полная цена (со скидкой), клиент доплачивает Q − AE; +10% за карту/счёт — только с
  // доплаты. *Изменено 17.10.2026, в v68–v70 было:* каждое сданное — отдельный заказ «Trade-in» в группе продажи;
  // так записан один заказ (№7827 + №7828–7829), он собран обратно. Работает и у записанной продажи: правка —
  // как любого поля, кнопкой «Сохранить». Галочка — у «Продажи нового» и «Продажи б/у» (v69).
  // ── Залог (v73, 22.10.2026) ──────────────────────────────────────────────────────────
  // Владелец: «добавь тип сделки „залог“, предусмотри всё, что нужно» — «деньги под устройство»: клиент оставляет
  // устройство, мы выдаём деньги (AE), до срока (AL) он выкупает его дороже (Q); не выкупил — устройство наше, и
  // «🛍 Продать как б/у» заводит продажу со ссылкой на залог (себестоимость = выданное). Клиенту пишем при «В залоге»
  // и «Залог выкуплен»; «Залог не выкуплен» — молча. Напоминание о выкупе — только кнопкой (дверь crm-pawn-remind).
  const ruDate = v => { const m = String(v ?? "").match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null; };
  const ruFmt = d => `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
  // Сколько дней осталось до выкупа (отрицательное — просрочен); null — срока нет или залог закрыт.
  function pawnLeft(r, get) {
    const g = get || (c => cell(r, c));
    if (!norm(g(C.status)).startsWith("в залоге")) return null;
    const d = ruDate(g(C.pawnUntil)); if (!d) return null;
    const t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((d - t) / 864e5);
  }
  const pawnDue = n => n == null ? "" : n < 0 ? `⚠️ просрочен на ${-n} дн.` : n === 0 ? "⏰ выкуп сегодня" : `⏰ осталось ${n} дн.`;
  // Быстрые кнопки: сумма выкупа от выданного и срок от даты залога.
  function pawnChipsHtml(key, r, val) {
    if (key !== "new" && !editable(C.total, r)) return "";
    // Кнопки не выключаем по пустому «Выдали»: поле правят без перерисовки формы — проверка при нажатии.
    return `<div class="tchips pawn-chips"><span class="note">Выкуп:</span>${[10, 15, 20, 30].map(p => `<button type="button" class="tchip" data-act="pawnpct" data-p="${p}" title="Сумма выкупа = выдали + ${p}%">+${p}%</button>`).join("")}
      <span class="note">Срок:</span>${[7, 14, 30].map(d => `<button type="button" class="tchip" data-act="pawndays" data-d="${d}">${d} дн.</button>`).join("")}</div>`;
  }
  function pawnActionsHtml(r) {
    const st = norm(cell(r, C.status)), left = pawnLeft(r);
    if (st.startsWith("в залоге")) return `<div class="row pawn-acts">${left != null ? `<span class="chip${left < 0 ? " chip--bad" : ""}">${esc(pawnDue(left))}</span>` : ""}<button type="button" class="btn btn--ghost btn--sm" data-act="pawnremind"${S.pawnBusy ? " disabled" : ""}>📨 Напомнить о выкупе</button></div>
      <p class="note">Клиенту уйдёт: что в залоге, до какого числа и за сколько выкупить. Само не пишет — только этой кнопкой.</p>`;
    if (st.startsWith("залог не выкуплен") && canCreate()) return `<div class="row pawn-acts"><button type="button" class="btn btn--sm" data-act="pawnsell">🛍 Продать как б/у</button></div>
      <p class="note">Откроется новая «Продажа б/у»: устройство и IMEI отсюда, ссылка на залог №${esc(cell(r, C.num))}, себестоимость — выданные ${money(cell(r, C.buyback)) || "—"}.</p>`;
    return "";
  }
  function startSaleFromPawn(r) {
    for (const k of [...S.dirty.keys()]) if (k.startsWith("new:")) S.dirty.delete(k);
    S.multi = false; S.extra = []; delete S.tins.new; S.newStatusTouched = false; S.imp = null; S.parts.delete("new"); if (S.svcLog) delete S.svcLog.new; S.pp = null;
    S.draft = true; S.newClient = null;
    const set = (c, v) => { if (String(v ?? "").trim() !== "") S.dirty.set("new:" + c, String(v)); };
    const type = typeOptions().find(o => dealKey(o) === "sale_used") || "Продажа б/у";
    set(C.type, type); set(C.status, TYPE_UI.sale_used.start); set(C.date, today());
    set(C.device, cell(r, C.device)); set(C.imei, cell(r, C.imei)); set(C.linked, cell(r, C.num)); set(C.partCost, toNum(cell(r, C.buyback)) ?? "");
    location.hash = "#/new";
    toast(`Продажа б/у из залога №${cell(r, C.num)}: устройство и себестоимость подставлены — впишите покупателя и цену`, null, true);
  }
  async function pawnRemind(t) {
    const r = S.byNum.get(location.hash.slice(2)); if (!r) return;
    const num = String(cell(r, C.num)).trim();
    const call = again => DEMO ? Promise.resolve({ ok: true, at: mskStamp().slice(11, 16), channel: "Telegram" })
      : doorPost(CFG.doors[0], "crm-pawn-remind", JSON.stringify({ token: S.token, row: r.row, num, again })).then(({ text: x }) => { try { return JSON.parse(x); } catch { return { ok: false, error: "дверь ответила не JSON" }; } });
    S.pawnBusy = true; rerenderKeep();
    try {
      let j = await call(false);
      if (!j.ok && j.already && confirm(`Напоминание по №${num} уже уходило в ${j.already}. Отправить ещё раз?`)) j = await call(true);
      if (!j.ok) { if (!j.already) toast("Не ушло: " + (j.error || "дверь не ответила"), null, true); return; }
      toast(`📨 Напоминание о выкупе №${num} ушло в ${j.channel}${DEMO ? " (демо)" : ""}`, null, true);
    } catch (e) { toast(e.message, null, true); }
    finally { S.pawnBusy = false; rerenderKeep(); }
  }

  const TIN_TYPES = ["sale_new", "sale_used"];
  const tinVal = (key, r, c) => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
  const tinParse = text => String(text || "").split("\n").map(l => l.trim()).filter(Boolean).map(l => {
    const parts = l.split(" · "), it = { device: String(parts.shift() || "").trim() }, rest = [];
    for (const x of parts.map(p => p.trim())) {
      if (/^IMEI\s/i.test(x)) it.imei = x.replace(/^IMEI\s+/i, "");
      else if (/^зач[её]т\s/i.test(x)) it.buyback = x.replace(/[^\d]/g, "");
      else rest.push(x);
    }
    if (rest.length) it.issue = rest.join(", ");
    return it;
  });
  const tinFilled = x => ["device", "imei", "issue", "buyback"].some(k => String(x[k] ?? "").trim());
  const tinText = items => items.filter(tinFilled).map(x => [String(x.device ?? "").trim() || "устройство",
    String(x.imei ?? "").trim() && "IMEI " + String(x.imei).trim(), String(x.issue ?? "").replace(/\s*\n\s*/g, ", ").replace(/ · /g, ", ").trim(),
    toNum(x.buyback) != null && "зачёт " + toNum(x.buyback).toLocaleString("ru-RU") + " ₽"].filter(Boolean).join(" · ")).join("\n");
  // Список на правку: пока его правят — в S.tins[key] (там и пустые строки), иначе — разбор AK.
  const tinItems = (key, r) => S.tins[key] || tinParse(tinVal(key, r, C.tradein));
  const tinActive = (key, r) => !!(S.tins[key]?.length || String(tinVal(key, r, C.tradein)).trim());
  // Зачёт, который уменьшает доплату: AE строки продажи (в т. ч. вписанный до v68 руками, как у №7827).
  function creditOf(key, r) { return TIN_TYPES.includes(dealKey(tinVal(key, r, C.type))) ? (toNum(tinVal(key, r, C.buyback)) || 0) : 0; }
  // Список → AK и AE; при +10% за оплату итог пересчитывается: наценка — с новой доплаты.
  function tinSync(key, r) {
    const items = S.tins[key] || [], was = creditOf(key, r);
    const cr = items.filter(tinFilled).reduce((a, x) => a + (toNum(x.buyback) || 0), 0);
    setDirty(key, C.tradein, tinText(items));
    setDirty(key, C.buyback, cr ? String(cr) : "");
    const pay = tinVal(key, r, C.payment), q = toNum(tinVal(key, r, C.total)), d = parseDiscount(tinVal(key, r, C.discount));
    if (payUp(pay) && q != null && cr !== was) {
      setDirty(key, C.total, String(finalOf(baseOf(q, d, pay, was), d, pay, cr)));
      const inp = $app.querySelector(`[data-edit="${C.total}"]`); if (inp) inp.value = tinVal(key, r, C.total);
    }
  }
  // Сумма всего заказа (группа устройств): «клиент доплачивает» при трейд-ине
  // считается по всем устройствам, а не по первой строке (владелец 26.11.2026: при двух
  // новых устройствах и двух сданных в зачёт показывалось «доплачивает» от одного устройства).
  function tinGroupQ(key, r) {
    if (key === "new") {
      const base = toNum(tinVal(key, r, C.total));
      if (!S.multi) return base;
      return (base || 0) + S.extra.reduce((a, x) => a + (toNum(x[C.total]) || 0), 0);
    }
    const gr = groupOf(r);
    if (gr) { let s = 0, any = false; for (const x of gr.rows) { const v = toNum(x === r ? tinVal(key, r, C.total) : cell(x, C.total)); if (v != null) { s += v; any = true; } } return any ? s : null; }
    return toNum(tinVal(key, r, C.total));
  }
  function tinHtml(key, r) {
    if (!tinActive(key, r)) return "";
    const items = tinItems(key, r), many = items.length > 1, can = key === "new" || editable(C.buyback, r);
    const cr = creditOf(key, r), q = tinGroupQ(key, r);
    const sum = `<div class="tin__sum">Зачёт: <b>${money(cr) || "0 ₽"}</b>${q != null ? ` · клиент доплачивает <b>${money(Math.max(0, q - cr)) || "0 ₽"}</b>` : ""}</div>`;
    if (!can) return `<section class="block tin"><h3>🔄 Сдал в зачёт (трейд-ин)</h3>${items.map(x => `<div class="tin__ro"><b>${esc(x.device || "устройство")}</b>${x.imei ? " · IMEI " + esc(x.imei) : ""}${x.issue ? " · " + esc(x.issue) : ""} — ${money(x.buyback) || "—"}</div>`).join("")}${sum}</section>`;
    const f = (i, k, label, kind) => { const v = items[i][k] ?? "", a = `data-tin="${i}" data-tf="${k}"`;
      return `<label class="field"><span>${esc(label)}</span>${kind === "area" ? `<textarea ${a} rows="2" spellcheck="true" lang="ru">${esc(v)}</textarea>` : `<input ${a} value="${esc(v)}"${kind === "num" ? ' inputmode="decimal"' : ' spellcheck="false"'} autocomplete="off">`}</label>`; };
    return `<section class="block tin"><h3>🔄 Сдаёт в зачёт (трейд-ин)</h3>
      ${items.map((x, i) => `<div class="tin__item">${many ? `<div class="h3-row"><b>Устройство в зачёт ${i + 1}</b><button type="button" class="linkbtn" data-act="tinrm" data-i="${i}">убрать</button></div>` : ""}
        <div class="grid2">${f(i, "device", "Что сдаёт (модель, память, цвет)")}${f(i, "imei", "IMEI / S\\N")}</div>
        <div class="grid2">${f(i, "issue", "Состояние и комплект", "area")}${f(i, "buyback", "Зачёт, ₽", "num")}</div></div>`).join("")}
      <button type="button" class="more" data-act="tinadd">＋ Ещё устройство в зачёт</button>${sum}
      <p class="note">Всё в этом заказе: сданные — в колонке AK «Трейд-ин», зачёт — в AE. Перед приёмом: iCloud и «Найти iPhone» отключены, IMEI не в розыске. Пароли, iCloud и паспортные данные в таблицу не пишем — только в бумажный договор.</p></section>`;
  }
  const tinBox = (key, r) => `<label class="check multi"><input type="checkbox" data-act="tin" ${tinActive(key, r) ? "checked" : ""}><b>🔄 Трейд-ин — клиент сдаёт устройство в зачёт</b></label>`;
  const DISC_TYPES = ["repair", "other", "sale_used", "sale_new", "sale_parts"];
  function payHtml(key, r, val, dk) {
    if(dk==='internal')return "";
    const cur = String(val(C.payment) || ""), up = !["buyback", "parts", "pawn"].includes(dk), dirty = S.dirty.has(key + ":" + C.payment);
    return `<div class="field field--pay${dirty ? " is-dirty" : ""}"><span>Оплата${up ? "" : " <small class=\"note\">(платим мы — без наценки)</small>"}</span><div class="pay">${PAY_TYPES.map(p =>
      `<button type="button" class="pay__b" data-act="pay" data-v="${esc(p)}" aria-pressed="${norm(cur) === norm(p)}">${esc(p)}${up && payUp(p) ? " <small>+10%</small>" : ""}</button>`).join("")}</div></div>`;
  }
  // Сменили способ оплаты: итог пересчитывается от суммы без наценки (и у остальных устройств нового заказа).
  function applyPayment(key, r, pay, dk) {
    const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
    const old = val(C.payment), d = parseDiscount(val(C.discount)), q = toNum(val(C.total));
    setDirty(key, C.payment, pay);
    if (["buyback", "parts", "pawn"].includes(dk) || payUp(old) === payUp(pay)) return null;
    const cr = creditOf(key, r);
    if (q != null) setDirty(key, C.total, String(finalOf(baseOf(q, d, old, cr), d, pay, cr)));
    if (key === "new" && S.multi) for (const x of S.extra) { const t = toNum(x[C.total]); if (t != null) x[C.total] = String(Math.round(Math.round(t / (1 + payUp(old))) * (1 + payUp(pay)))); }
    return toNum(val(C.total));
  }
  // ── предоплата (v77, 24.10.2026) ──────────────────────────────────────────────────
  // Владелец: «добавь в заказ поле предоплата с пометкой частичная или полная». AM — сумма, AN — «Частичная» /
  // «Полная». Сумма не меньше итога — сама становится «Полная», меньше — «Частичная»; кнопка «Полная» ставит сумму
  // = итог. Ниже — сколько клиент доплатит при выдаче. Где платим мы (выкуп, залог) — поля нет. В заказе из
  // нескольких устройств предоплата пишется только в первую строку (как трейд-ин), иначе посчиталась бы N раз.
  function prepayHtml(key, r, val, dk) {
    if(dk==='internal')return "";
    if (["buyback", "parts", "pawn"].includes(dk)) return "";
    const amt = toNum(val(C.prepay)), kind = String(val(C.prepayKind) || ""), q = toNum(val(C.total));
    const rest = q != null && amt ? Math.max(0, q - amt) : null;
    if (key !== "new" && !editable(C.prepay, r)) return amt ? `<div class="note">💵 Предоплата ${money(amt)}${kind ? " (" + esc(kind.toLowerCase()) + ")" : ""}${rest != null ? ` · к оплате при выдаче ${money(rest)}` : ""}</div>` : "";
    const dirty = S.dirty.has(key + ":" + C.prepay) || S.dirty.has(key + ":" + C.prepayKind);
    return `<div class="field field--prepay${dirty ? " is-dirty" : ""}"><span>Предоплата</span><div class="prepay">
      <input data-edit="${C.prepay}" value="${esc(amt ?? "")}" inputmode="decimal" placeholder="0" autocomplete="off">
      <div class="seg">${["Частичная", "Полная"].map(k => `<button type="button" data-act="prepkind" data-v="${k}" aria-pressed="${norm(kind) === norm(k)}">${k}</button>`).join("")}</div></div>
      <small class="note" data-prepay-rest>${prepayRestText(amt, q)}</small></div>`;
  }
  const prepayRestText = (amt, q) => !amt ? "Не вносили" : q == null ? "" : q - amt > 0 ? `К оплате при выдаче: <b>${money(q - amt)}</b>` : "Оплачено полностью";
  // Сумма вписана — вид ставится сам: не меньше итога — «Полная», меньше — «Частичная», пусто — пусто.
  function prepayAuto(key, r) {
    const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
    const amt = toNum(val(C.prepay)), q = toNum(val(C.total));
    setDirty(key, C.prepayKind, !amt ? "" : q != null && amt >= q ? "Полная" : "Частичная");
    const box = $app.querySelector(".field--prepay");
    if (box) {
      box.querySelectorAll('[data-act="prepkind"]').forEach(b => b.setAttribute("aria-pressed", String(norm(b.dataset.v) === norm(val(C.prepayKind)))));
      const t = box.querySelector("[data-prepay-rest]"); if (t) t.innerHTML = prepayRestText(amt, q);
    }
  }
  function discountHtml(key, r, val) {
    const d = parseDiscount(val(C.discount)), unit = S.discUnit?.[key] || (d?.pct != null ? "pct" : "rub");
    const num = d ? (d.pct ?? d.rub) : "";
    const dirty = S.dirty.has(key + ":" + C.discount);
    return `<div class="field${dirty ? " is-dirty" : ""}"><span>Скидка</span><div class="disc">
      <input data-disc value="${esc(num)}" inputmode="decimal" placeholder="0">
      <div class="seg"><button type="button" data-act="discunit" data-u="rub" aria-pressed="${unit === "rub"}">₽</button><button type="button" data-act="discunit" data-u="pct" aria-pressed="${unit === "pct"}">%</button></div></div></div>`;
  }
  // Новая скидка → новый итог: итог = (сумма без скидки) − скидка.
  function applyDiscount(key, r, raw, unit) {
    const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
    const cr = creditOf(key, r), pay = val(C.payment), q = toNum(val(C.total)), base = baseOf(q, parseDiscount(val(C.discount)), pay, cr);
    const n = toNum(raw), d = n > 0 ? (unit === "pct" ? (n < 100 ? { pct: n } : null) : { rub: n }) : null;
    setDirty(key, C.discount, d ? (d.pct != null ? d.pct + "%" : d.rub + " ₽") : "");
    if (base != null) setDirty(key, C.total, String(finalOf(base, d, pay, cr)));
    return base;
  }


  // ── цены поставщиков на запчасть (v30, 01.10.2026) ─────────────────────────────
  // Владелец: «автоматическое заполнение цен на работу и на запчасть при выборе ремонта
  // из бота, если модель известна и поставлен поставщик». Индекс «модель × работа ×
  // поставщик → закупка» собирает scripts/crm_supplier_prices.py из тех же прайсов, что
  // и прайс ремонта (MOS-LCD, Виталя, wepro, macsuper, detaliapple, partslog, liberti),
  // и кладёт на скрытый лист «CRM — цены поставщиков» книги БАЗА — оболочка читает его
  // входом пользователя; на сайт закупочные цены не выкладываются.
  // Под запчастью — цена у каждого поставщика кнопкой; выбор (или ввод имени поставщика)
  // подставляет закупку. Если запчасть пришла из «Работы из прайса», меняется и «Итого»:
  // цена клиенту = закупка + работа, поэтому разница закупок переходит в итог.
  const SUPP_SHEET = "CRM — цены поставщиков";
  const PART_OP = [[/матриц/, "замена матрицы без крышки"], [/диспле|экран|матриц/, "замена дисплея"], [/акб|аккумул|батаре/, "замена аккумулятора"], [/стекло камер/, "замена стекла камеры"],
    [/задн|крышк/, "замена заднего стекла"], [/камер/, "замена камеры"], [/нижн.*шлейф/, "замена нижнего шлейфа"], [/шлейф/, "замена шлейфа"],
    [/корпус/, "замена корпуса"], [/тачскрин|сенсор/, "замена сенсора"], [/клавиатур|топкейс/, "замена клавиатуры"], [/тачпад|трекпад/, "замена тачпада"],
    [/ssd|накопител/, "замена накопителя (SSD)"], [/динамик/, "замена динамика"], [/разъ[её]м|зарядк/, "замена разъёма зарядки"], [/материнск|плата/, "замена материнской платы"]];
  const opOfPart = name => (PART_OP.find(([re]) => re.test(norm(name))) || [])[1] || "";
  async function loadSupplierPrices(force=false) {
    if (!force && S.supp?.map && !S.supp.error || S.supp?.loading) return;
    const previous=S.supp; S.supp = { ...previous, loading: true };
    try {
      let revision="";
      const map = new Map(), put = (d, o, x) => { const k = d + "|" + o; if (!map.has(k)) map.set(k, []); map.get(k).push(x); };
      if (DEMO) {
        // Прайс могли начать грузить параллельно (partsHtml зовёт оба сразу) — тогда loadServices вернётся
        // сразу, ещё без списка, и демо-цены поставщиков выходили пустыми (найдено 09.10.2026, v60).
        // С v74 закупка в демо — выдуманная (loadServices): настоящей в файле сайта больше нет.
        await loadServices();
        while (S.svc?.loading && !S.svc?.list) await new Promise(res => setTimeout(res, 100));
        for (const x of S.svc?.list || []) if (x.part_cost) put(x.device, x.operation, { s: ppSource(x.part_source)||"MosLCD", t: x.variant || "", c: x.part_cost, stock: true });
      } else {
        const v=await api(`/values:batchGet?ranges=${encodeURIComponent(`'${SUPP_SHEET}'!A2:J`)}&ranges=${encodeURIComponent(`'${SUPP_SHEET}'!K1`)}`);
        revision=v.valueRanges?.[1]?.values?.[0]?.[0]||'';
        for(const [d,o,sp,t,c,when,u,f,a,stock] of v.valueRanges?.[0]?.values||[])
          // `stock` — наличие подтверждено колонкой J=1; `absent` — склад прямо сказал «нет» (J=0).
          // Пустая J (MOS-LCD и внешний прайс Витали остаток не передают) — остаток неизвестен:
          // такие позиции показываем с пометкой «остаток уточняется», а J=0 скрываем (CRM146, 09.12.2026).
          if(toNum(c)&&(!stockOnlySupplier(sp)||String(stock)==='1'))put(d,o,{s:sp,t,c:toNum(c),when,u:u||'',f:f||'',a:a||'',stock:String(stock)==='1',absent:String(stock)==='0'});
      }
      S.supp = {map,revision};
      return true;
    } catch(e) { S.supp={...previous,loading:false,error:e.message};return false; }
  }
  const stockSupplierKey = name => /^(?:liberti(?:\.ru)?)$/i.test(String(name||'').trim())?'liberti':/^(?:скаймоби|skymoby(?:\.ru)?)$/i.test(String(name||'').trim())?'skymoby':'';
  const stockOnlySupplier = name => !!stockSupplierKey(name);
  function serviceOfferVisible(x) {
    if(!stockOnlySupplier(x.part_source)||!x.part_cost)return true;
    // This is only a filter for new offers. Keep the original catalog for old
    // order restoration and for approved labor rates after a part disappears.
    if(!x.part_item)return false;
    return suppList(x.device,x.operation).some(o=>stockSupplierKey(o.s)===stockSupplierKey(x.part_source)&&o.c===x.part_cost&&norm(o.f||o.t).includes(norm(x.part_item).slice(0,160)));
  }
  let supplierRefreshBusy=false;
  async function refreshSupplierPrices() {
    if(DEMO||!S.token||!S.supp?.map||S.supp.loading||S.svc?.loading||supplierRefreshBusy)return;
    supplierRefreshBusy=true;
    try {
      const v=await api(`/values/${encodeURIComponent(`'${SUPP_SHEET}'!K1`)}`),revision=v.values?.[0]?.[0];
      if(!revision||revision===S.supp.revision&&!S.svc?.error&&!S.svc?.costError&&!S.supp.error)return;
      if(!await loadSupplierPrices(true))return;
      await loadServices(true);
      if(S.pp){S.pp.tariff='';S.pp.pending=null;}
      S.supplierViewDirty=true; refreshSupplierView();
    }catch{}finally{supplierRefreshBusy=false;}
  }

  function refreshSupplierView() {
    if(!S.supplierViewDirty||document.activeElement?.matches?.('input,textarea,select'))return;
    S.supplierViewDirty=false;
    if(location.hash==='#/new'||/^#\/\d+/.test(location.hash))rerenderKeep();
  }
  document.addEventListener('focusout',()=>{if(S.supplierViewDirty)setTimeout(refreshSupplierView,0);});

  // Лучшая позиция у каждого поставщика: совпадение слов варианта; при равном — та, что лежит
  // в Сочи (Liberti пишет в названии «· в Сочи N шт» / «· под заказ», v36), иначе самая дешёвая.
  const suppHere = t => /· в Сочи (\d+ шт|есть)/.test(String(t || ""));
  // Группы прайса без моделей («Смартфон Android», v80, 24.10.2026): у поставщика позиции на сотни моделей — оставляем те,
  // в названии которых есть все слова модели из поля «Устройство» («Samsung S8 Plus» → крышки S8 Plus, не S8 и не S9).
  // Бренды и слова по-русски («самсунг», «редми», «плюс») переводятся; «galaxy», «смартфон» не обязательны.
  const DEV_RU = { "самсунг": "samsung", "сяоми": "xiaomi", "ксиоми": "xiaomi", "редми": "redmi", "хонор": "honor", "хуавей": "huawei", "хуавэй": "huawei",
    "реалми": "realme", "поко": "poco", "техно": "tecno", "инфиникс": "infinix", "нокиа": "nokia", "мото": "moto", "оппо": "oppo", "виво": "vivo",
    "нот": "note", "ноут": "note", "плюс": "plus", "про": "pro", "ультра": "ultra", "лайт": "lite", "макс": "max", "мини": "mini" };
  const DEV_SOFT = ["смартфон", "телефон", "android", "андроид", "galaxy", "галакси"];
  const devTokens = t => norm(t).replace(/\+/g, " plus ").split(/[^a-zа-я0-9]+/).filter(Boolean).map(w => DEV_RU[w] || w).filter(w => w.length >= 2 && !DEV_SOFT.includes(w));
  const ANDROID_BRANDS = new Set(['samsung','xiaomi','redmi','poco','honor','huawei','realme','tecno','infinix','oppo','vivo','oneplus','pixel','google','nokia','meizu','zte','sony','lenovo','asus','alcatel','motorola','moto','blackview','doogee','oukitel','ulefone','itel','tcl','htc','philips','nothing','cmf','lg','fly','bq','explay','micromax','wileyfox','tele2','mts','lumia','microsoft','megafon','dns','amoi']);
  function androidSpec(raw) {
    let t=norm(raw).replace(/[()]/g,' ');
    for(const [ru,en] of Object.entries(DEV_RU))t=t.replace(new RegExp(ru+'(?=$|[^а-я])','g'),en+' ');
    t=t.replace(new RegExp('\\b('+[...ANDROID_BRANDS].join('|')+')(?=\\d|[a-z]+\\d)','g'),'$1 ')
      .replace(/\b(note|mate|nova|pova|spark|hot|find|view|reno|mi|edge|phone|zenfone|xperia)\s*(\d)/g,'$1 $2')
      .replace(/(\d[a-z]?)(pro|plus|ultra|lite|max|mini|fe)\b/g,'$1 $2');
    t=t.replace(/\bxiaomi(?=\s+(?:redmi|poco)\b)/g,'').replace(/\bhuawei(?=\s+honor\b)/g,'');
    t=t.replace(/\bmotorola\s+(?:moto\s+)?/g,'moto ');
    t=t.replace(/\bexplay(fresh|vega|tornado|rio|onyx)\b/g,'explay $1').replace(/\btele\s*2\s*(mini|midi|maxi)/g,'tele2 $1').replace(/\bwileyfox(swift|spark)/g,'wileyfox $1');
    const codes=[];
    t=t.replace(/\b(?:sm[ -]?[a-z]\d{3}[a-z0-9]*|rmx\d{4}|cph\d{4}|xt\d{3,4}(?:-\d{1,2})?|m\d{4,}[a-z0-9]{2,}|v\d{4}[a-z]{0,2}|[a-z]{3}-[a-z]{1,3}\d[a-z0-9]*)\b/g,c=>{codes.push(c.replace(/^sm[ -]?/,'').replace(/^(xt\d{3,4})-\d{1,2}$/,'$1').replace(/[^a-z0-9]/g,'').replace(/^([a-z]\d{3})[a-z]{1,3}$/,'$1'));return ' ';});
    t=t.replace(/\b\d+\s*[/+]\s*\d+(?:\s*(?:gb|гб))?\b/g,' ').replace(/\b\d+\s*(?:gb|гб|tb|тб)\b/g,' ')
      .replace(/\b([a-z]{1,2})\s+(\d{1,3})(?!\d)/g,'$1$2').replace(/\b(\d{1,3})\s+([a-z]{1,2})\b/g,'$1$2');
    const tokens=t.replace(/\+/g,' plus ').split(/[^a-zа-я0-9]+/).filter(Boolean).filter(w=>!DEV_SOFT.includes(w)&&!['gb','гб','tb','тб','ram','озу','память','цвет','черный','чёрный','белый','синий','зеленый','зелёный','серый','black','white','blue','green','grey','gray'].includes(w));
    return {text:t,tokens,codes};
  }
  function androidPartFits(device, title) {
    const q=androidSpec(device),c=androidSpec(title),brands=q.tokens.filter(w=>ANDROID_BRANDS.has(w)),core=q.tokens.filter(w=>!ANDROID_BRANDS.has(w));
    const named=(brands.includes('explay')&&core.some(w=>['fresh','vega','tornado','rio','onyx'].includes(w)))||(brands.includes('tele2')&&core.some(w=>['mini','midi','maxi'].includes(w)))||(brands.includes('wileyfox')&&core.some(w=>['swift','spark'].includes(w)))||(brands.includes('honor')&&core.includes('play'))||(brands.includes('huawei')&&core.includes('smart')&&core.includes('z'))||(brands.includes('megafon')&&core.includes('login')&&core.includes('plus'));
    if(!core.some(w=>/\d/.test(w))&&!q.codes.length&&!named)return false;
    if(q.codes.some(code=>c.codes.includes(code)))return true;
    if(brands.some(w=>!c.tokens.includes(w)))return false;
    if(q.codes.length&&c.codes.length&&!q.codes.some(code=>c.codes.includes(code)))return false;
    if(!core.length)return q.codes.some(code=>c.codes.includes(code));
    const modifiers=['pro','plus','max','ultra','lite','mini','fe','play'];
    // Check one compatibility branch, so a shared battery for 9X/9X Pro still fits 9X.
    return c.text.split(/[\/;|]/).some(branch=>{const tokens=androidSpec(branch).tokens,ws=new Set(tokens);if(named&&!core.some(w=>/\d/.test(w))){const next=tokens[tokens.lastIndexOf(core[core.length-1])+1];if(next&&/^\d{1,3}$/.test(next))return false;}return core.every(w=>ws.has(w))&&!modifiers.some(w=>ws.has(w)&&!q.tokens.includes(w));});
  }
  function curDevText() {
    const key = curKey(); if (key == null) return "";
    const r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), k = key + ":" + C.device;
    return String(S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, C.device) : "")).split("\n")[0];
  }
  function suppList(dev, op) {
    const mac=/^Mac|мак/i.test(dev),aliases=[op];
    if(mac&&op==='замена матрицы без крышки')aliases.push('замена дисплея');
    if(op==='замена разъёма зарядки')aliases.push('замена нижнего шлейфа');
    const seen=new Set(),list=[];
    for(const operation of aliases)for(const x of S.supp?.map?.get(dev+'|'+operation)||[]){
      const matrix=/матриц/i.test(x.f||x.t);
      if(mac&&op==='замена матрицы без крышки'&&!matrix)continue;
      if(mac&&op==='замена дисплея'&&matrix)continue;
      const id=[x.s,x.a,x.u,x.f||x.t,x.c].join('|');if(!seen.has(id)){seen.add(id);list.push(x);}
    }
    if (!CANON_SKIP.includes(dev)) return list;
    if(dev === 'Смартфон Android')return list.filter(x=>androidPartFits(curDevText(),x.f||x.t));
    const ws = devTokens(curDevText()); if (!ws.length) return [];
    // «Note 12 4G» не должна подхватывать «Note 12 Pro 4G»: слово-модификатор, которого нет в запросе, исключает позицию.
    const MOD = ["pro", "plus", "max", "ultra", "lite", "mini", "fe"], wset = new Set(ws);
    return list.filter(x => { const tt = new Set(devTokens(x.f || x.t)); return ws.every(w => tt.has(w)) && !MOD.some(m => tt.has(m) && !wset.has(m)); });
  }
  // Клавиатура: какой Enter (v81, 24.10.2026). Владелец: «в клавиатуре нужно сделать заранее выбор — какой энтр,
  // вертикальный или горизонтальный, — и с учётом этого искать у поставщика». Как пишут поставщики: вертикальный —
  // «Г-образный вертикальный», «верт. Enter», «UK», «EU»; горизонтальный — «Прямоугольный горизонтальный», «Прямой
  // Enter», «гор. Enter», «US». Выбор пишется в название запчасти («Клавиатура (Enter вертикальный)») — виден в заказе
  // и переживает перезагрузку; позиции без пометки Enter в названии не отсекаются (по ним не скажешь).
  const enterOf = t => { const v = norm(t); return /вертик|верт\.|г-образ|г образ|\buk\b|\beu\b/.test(v) ? "v" : /горизонт|гор\.|прямоуг|прямой|\bus\b|\busa\b/.test(v) ? "h" : ""; };
  const isKbd = p => /клавиатур|топкейс/i.test(String(p?.name || "")) || /клавиатур/i.test(String(p?.op || ""));
  const enterFit = (want, t) => !want || !enterOf(t) || enterOf(t) === want;
  function enterChipsHtml(i, p) {
    if (!isKbd(p)) return "";
    const want = enterOf(p.name);
    return `<div class="tchips kb-enter"><span class="note">Enter:</span>${[["h", "горизонтальный (US)"], ["v", "вертикальный «Г» (UK/EU)"]].map(([v, t]) =>
      `<button type="button" class="tchip" data-act="kbenter" data-i="${i}" data-v="${v}" aria-pressed="${want === v}">${t}</button>`).join("")}${want ? "" : `<span class="note">— выберите, поставщики подберутся под него</span>`}</div>`;
  }
  function supplierOffers(dev, op, variant, want = "") {
    const list = suppList(dev, op).filter(x => enterFit(want, x.f || x.t));
    const words = norm(variant).split(/[^a-zа-я0-9%]+/).filter(w => w.length > 1);
    const score = t => words.filter(w => norm(t).includes(w)).length;
    const best = new Map();
    for (const x of list) {
      const b = best.get(x.s), sc = score(x.t), here = suppHere(x.t);
      if (!b || sc > b.sc || (sc === b.sc && (here > b.here || (here === b.here && x.c < b.x.c)))) best.set(x.s, { x, sc, here });
    }
    return [...best.values()].map(b => b.x).sort((a, b) => a.c - b.c);
  }
  function partMeta(p, key, r) {
    const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
    const dev = p.dev || (S.svc?.devices ? matchDevice(val(C.device)) : "");
    let op = p.op || opOfPart(p.name);
    if (dev === "Смартфон Android" && op === "замена заднего стекла") op = "замена задней крышки"; // у Android — крышка (v80)
    // Mac (v60): «Матрица» — это «замена матрицы без крышки», а не «замена дисплея» (у Mac это разные работы в
    // прайсе). Если такой работы у модели нет — ищем работу модели, чья деталь (OP_PART) названа в запчасти.
    if (dev && op && !p.op && S.svc?.list && !S.svc.list.some(x => x.device === dev && x.operation === op)) {
      const alt = [...new Set(S.svc.list.filter(x => x.device === dev).map(x => x.operation))]
        .find(o => OP_PART[norm(o)] && norm(p.name).includes(norm(OP_PART[norm(o)]).split(" ")[0].slice(0, 6)));
      // У телефона «матрицы без крышки» нет — матрица у него и есть дисплей.
      op = alt || (op === "замена матрицы без крышки" ? "замена дисплея" : op);
    }
    // Номер модели Mac из заказа («A1708») — в подбор: у поставщиков он есть в названии позиции
    // («Аккумулятор A1713 для MacBook Pro 13" A1708»), и подходящая встаёт первой (v59).
    const am = /mac/i.test(String(val(C.device))) ? (String(val(C.device)).match(/(?:^|[^a-zа-я])[aа]\s?-?(\d{4})\b/i) || [])[1] : "";
    const variant = (p.var || (String(p.name).match(/\(([^)]+)\)/) || [])[1] || p.name) + (am ? " a" + am : "");
    return { dev, op, variant };
  }
  function supplierChipsHtml(key, r, p, i) {
    const {dev,op}=partMeta(p,key,r),all=dev&&op?suppList(dev,op).filter(x=>enterFit(isKbd(p)?enterOf(p.name):'',x.f||x.t)):[];
    const groups=new Map();for(const x of all){if(!groups.has(x.s))groups.set(x.s,[]);groups.get(x.s).push(x);}
    return groups.size?`<div class="psup"><span class="note">Предложения поставщиков:</span>${[...groups].map(([name,list])=>`<button type="button" class="psup__c" data-act="cmp" data-i="${i}" data-filter="${esc(name)}">${esc(name)} · от ${money(Math.min(...list.map(x=>x.c)))} <span class="note">(${list.length} вариант.)</span></button>`).join('')}</div>`:'';
  }
  // ── «Сравнить склады» по одной запчасти (v38, 02.10.2026) ──────────────────────────
  // Владелец: «ещё бы хорошо иметь кнопку „сравнить склады“ по определённой запчасти». Чипы
  // показывают у каждого поставщика одну, лучшую позицию; здесь — ВСЕ варианты этой детали для
  // этой модели: наша полка (любой поставщик, только что лежит), MOS, Виталя, Liberti, магазины
  // макбуков — с закупкой и наличием, дешевле выше, с фильтром по словам («soft», «оригинал»).
  // Нажатие строки — как чип: поставщик и закупка в строку запчасти (у запчасти из прайса итог
  // пересчитывается), позиция с полки привязывается и спишется при сохранении.
  const cmpWhere = (s, t) => {
    const m = String(t || "").match(/в Сочи (\d+ шт|есть)/);
    if (m) return { a: m[0], here: true };
    if (/под заказ/.test(t)) return { a: "под заказ", here: false };
    if (isVitalya(s)) return { a: "Под заказ из Ростова · остаток уточняется", here: false };
    return { a: "Остаток уточняется", here: false };
  };
  function compareHtml(key, r, p, i) {
    const open = S.cmp?.key === key && S.cmp.i === i;
    const { dev, op, variant } = partMeta(p, key, r);
    const stock = skCandidates(key, r, p, true) || [];
    const want = isKbd(p) ? enterOf(p.name) : "";
    const supp = ((dev && op && suppList(dev, op)) || []).filter(x => enterFit(want, x.f || x.t)); // Enter клавиатуры (v81)
    if (!open) return String(p.name).trim() ? `<div class="cmp-open"><button type="button" class="linkbtn" data-act="cmp" data-i="${i}">⚖️ Сравнить склады${dev ? "" : ""} <span class="note">(${stock.length + supp.length})</span></button></div>` : "";
    const words = norm(S.cmp.q || "").split(/\s+/).filter(Boolean);
    const vw = norm(variant).split(/[^a-zа-я0-9%]+/).filter(w => w.length > 1);
    const rows = [
      ...stock.map(x => ({ k: x.key, s: "📦 Наш склад" + (isVitalya(x.src) ? " · Виталя" : isDonor(x.src) ? " · донор" : x.src ? " · " + x.src : ""), src: x.src, t: skShort(x), c: x.cost, a: `на полке ${x.free} шт`, here: true, stock: true })),
      ...supp.map(o => { const w = cmpWhere(o.s, o.t); return { s: o.s, src: o.s, t: String(o.t).replace(/\s*·\s*(в Сочи|под заказ).*$/, ""), c: o.c, a: w.a, here: w.here, when: o.when }; }),
    ].filter(x => !words.length || words.every(w => norm(x.s + " " + x.t).includes(w)))
      .sort((a, b) => (a.c ?? 1e9) - (b.c ?? 1e9));
    // Строка полки узнаётся по привязке, а не по имени поставщика: в заказе теперь подпись «Наш склад — …».
    const cur = x => String(x.c) === String(toNum(p.cost)) && (x.stock ? p.stock === x.k : norm(x.src) === norm(p.src));
    const like = x => vw.length && vw.filter(w => norm(x.t).includes(w)).length >= Math.min(2, vw.length);
    const shops = new Set(rows.map(x => x.stock ? "склад" : x.s)).size;
    return `<div class="cmp"><div class="cmp__head"><b>⚖️ ${esc(dev || "модель не узнана")}${op ? " · " + esc(op) : ""}</b>
      <input class="cmp__q" data-act="cmpq" data-i="${i}" value="${esc(S.cmp.q || "")}" placeholder="Фильтр: soft, оригинал, 3750…" autocomplete="off">
      <button type="button" class="linkbtn" data-act="cmp" data-i="${i}">закрыть</button></div>
      ${rows.length ? `<div class="cmp__list">${rows.slice(0, S.cmp.limit || 150).map(x => `<button type="button" class="cmp__row${x.here ? " is-here" : ""}${cur(x) ? " is-on" : ""}${like(x) ? " is-like" : ""}" data-act="cmppick" data-i="${i}" data-s="${esc(x.src || "")}" data-c="${x.c ?? ""}" data-t="${esc(x.t || "")}"${x.stock ? ` data-k="${esc(x.k)}"` : ""} title="${esc(x.t)}${x.when ? " · прайс от " + esc(x.when) : ""}">
        <span class="cmp__s">${esc(x.s)}</span><span class="cmp__t">${esc(x.t)}</span><span class="cmp__a">${esc(x.a)}</span><b>${x.c != null ? money(x.c) : "—"}</b></button>`).join("")}</div>
      <p class="note">Показано ${Math.min(rows.length,S.cmp.limit||150)} из ${rows.length} вариант(ов) у ${shops} источник(ов) · дешевле всего: <b>${esc(rows[0].s)}</b> ${rows[0].c != null ? money(rows[0].c) : ""}${vw.length ? " · подходящие по названию варианта подсвечены" : ""}</p>`
      : `<div class="note">${S.supp?.error ? "Не загрузились цены поставщиков: " + esc(S.supp.error) : S.supp?.loading ? "Цены поставщиков ещё загружаются…" : words.length ? "По фильтру ничего не нашлось." : dev ? "Для этой детали предложений нет." : "Не узнал модель по полю «Устройство»."}</div>`}${rows.length>(S.cmp.limit||150)?`<button type="button" class="linkbtn" data-act="cmpmore">Показать ещё 150 вариантов</button>`:""}${S.supp?.error?`<button type="button" class="linkbtn" data-act="supplierretry">Повторить загрузку цен</button>`:""}</div>`;
  }

  // Поставщик выбран: закупка — из индекса; у запчасти из прайса — и итог на разницу.
  function applySupplier(key, r, i, supplier, cost, item) {
    const list = partsOf(key, r), p = list[i]; if (!p) return false;
    if(stockOnlySupplier(supplier)){
      const {dev,op}=partMeta(p,key,r),clean=t=>norm(String(t||'').replace(/\s*·\s*(в Сочи|под заказ).*$/,''));
      if(!suppList(dev,op).some(o=>stockSupplierKey(o.s)===stockSupplierKey(supplier)&&o.c===cost&&(!item||clean(o.t)===clean(item)||clean(o.f)===clean(item)))){
        toast('Предложение обновилось. Выберите запчасть заново',null,true);return false;
      }
    }
    const old = toNum(p.cost) ?? 0;
    p.src = supplier; p.cost = String(cost);
    // Название позиции в прайсе склада — для «Попросить отложить» (v56): складу понятнее его же строка.
    if (item) p.item = String(item).replace(/\s*·\s*(в Сочи|под заказ).*$/, "").trim(); else delete p.item;
    if (p.stock) delete p.stock; delete p.stockRestored; // сменили поставщика — эта позиция склада уже не подходит
    if (p.fromSvc) {
      const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
      const d = parseDiscount(val(C.discount)), q = toNum(val(C.total));
      const pay = val(C.payment);
      if (q != null) { const base = baseOf(q, d, pay) + (cost - old); setDirty(key, C.total, String(finalOf(base, d, pay))); p.svcAdded = (p.svcAdded || 0) + (cost - old); }
    }
    syncParts(key);
  }

  // ── склад запчастей (v31–v33, 02.10.2026; план 66 §15, план 67 задача A) ───────────
  // Владелец: «где проставить остатки запчастей от Витали… когда в заказе выставляю виталину
  // запчасть — чтобы количество списывалось», «встрой ввод остатков в оболочку, по группам и с
  // фильтрами», и следом (v33): «добавь возможность вписать свой вариант запчасти… и самое важное —
  // ставить на склад запчасти не от Витали: откуда закуплена, по какой цене или снята с донора,
  // цена закупки и продажи; Витале в таблицу остатков их не отдаём, держим у себя на отдельном листе».
  //
  // Склад — два листа книги БАЗА:
  //  • «Запчасти Витали» — прайс Витали, его каждую ночь пересобирает vitalya_sheet.mjs; остаток —
  //    колонка I, ночная пересборка переносит её по ключу (Q). Свои строки сюда класть нельзя —
  //    пересборка их стёрла бы.
  //  • «Склад — свои позиции» — всё, что добавлено руками: и свои варианты для Витали (поставщик
  //    «Виталя …»), и запчасти от других поставщиков и с доноров. Колонки повторяют лист Витали там,
  //    где смысл тот же (A–D, F закупка, H продажа, I остаток). Публичная таблица для Витали
  //    (scripts/vitalya_public_stock.mjs) берёт отсюда ТОЛЬКО строки с поставщиком «Виталя».
  // Каждое изменение остатка — строкой в «Запчасти — движение» (K — поставщик). Строку позиции ищем
  // по ключу заново перед каждой записью: ночная пересборка переставляет строки листа Витали.
  // def — «Брак, шт» (v43, 03.10.2026): R у листа Витали, M у своих позиций. Брак — неисправные
  // запчасти у нас, ждут возврата или замены; на полке (I) их нет, Витале уходят отдельной колонкой.
  // markup — G «Наценка ₽» по тиру, own — S «Своя цена ₽» (v52): заполнена — цена продажи H = она.
  // note — O «Заметка», paid — T «Оплачено, шт» (v58): оплаченные Витале в его таблице остатков не видны.
  const SK = { node: 0, model: 1, variant: 2, color: 3, cost: 5, markup: 6, price: 7, qty: 8, note: 14, tier: 15, key: 16, def: 17, own: 18, paid: 19, ownCost: 20 };
  const SK_STEP = 50; // округление цены продажи в листе Витали (scripts/vitalya_markup.json → округление_руб)
  const SKO = { node: 0, model: 1, variant: 2, color: 3, src: 4, cost: 5, note: 6, price: 7, qty: 8, added: 9, who: 10, key: 11, def: 12, paid: 13 };
  const SKO_HEAD = ["Узел", "Модель", "Вариант (качество)", "Цвет", "Поставщик", "Закупка ₽", "Заметка (донор, откуда)", "Цена продажи ₽", "В наличии, шт", "Добавлено", "Кто добавил", "Ключ", "Брак, шт", "Оплачено, шт"];
  const SK_PAIDCOL = { vit: "T", own: "N" };
  const SK_DEFCOL = { vit: "R", own: "M" };
  const isVitalya = s => norm(s).includes("витал");
  const isDonor = s => norm(s).includes("донор");
  const skSrcKind = s => isVitalya(s) ? "vit" : isDonor(s) ? "donor" : "other";
  // Подходит ли позиция склада к «Откуда» строки запчасти: пусто — любая; Виталя — Виталины
  // (и из прайса, и свои варианты); донор — с донора; иначе — тот же поставщик по имени.
  function skSrcMatch(src, x) {
    if (!x) return false;
    const s = norm(src); if (!s) return true;
    const k = skSrcKind(src); if (k !== "other") return k === skSrcKind(x.src);
    const xs = norm(x.src);
    return skSrcKind(x.src) === "other" && !!xs && (xs === s || xs.includes(s) || s.includes(xs));
  }
  const skNewKey = () => "свой | " + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const skStr = v => String(v ?? "").trim();
  const skQty = v => Math.max(0, Math.round(toNum(v) ?? 0));
  function skCostValue(raw) {
    const t = String(raw ?? "").replace(/[\s₽]/g, "").replace(",", ".");
    if (!t) return null;
    const n = Number(t);
    return /^\d+(?:\.\d{1,2})?$/.test(t) && Number.isFinite(n) && n <= Number.MAX_SAFE_INTEGER ? n : NaN;
  }
  function skLedgerRow(v) {
    return { ts: String(v[0] ?? ""), key: skStr(v[1]), node: String(v[2] ?? ""), model: String(v[3] ?? ""), variant: String(v[4] ?? ""),
      color: String(v[5] ?? ""), d: toNum(v[6]) ?? 0, order: String(v[7] ?? "").trim(), who: String(v[8] ?? ""), note: String(v[9] ?? ""), src: String(v[10] ?? ""), dd: toNum(v[11]) ?? 0 };
  }
  function loadStock(force) {
    if (!force && (S.stock?.rows || S.stock?.wait)) return S.stock.wait || Promise.resolve();
    const wait = (async () => {
      try {
        let rows, own = [], ledger = [];
        if (DEMO) {
          // Демо: позиции с витрины сайта, остатки выдуманы — у части АКБ и задних стёкол.
          const keep = (S.stock?.rows || []).filter(x => x.own); // свои позиции демо живут до перезагрузки страницы
          ledger = S.stock?.ledger || [];
          const j = await fetch("/data/parts.json", { cache: "no-cache" }).then(r => r.json());
          rows = (j.позиции || []).map((x, i) => {
            const h = parseInt(x.id.slice(0, 4), 16);
            const qty = ["АКБ", "заднее стекло"].includes(x.узел) && /iPhone 1[1-5]/.test(x.модель) && h % 4 === 0 ? 1 + h % 3 : 0;
            return { row: i + 2, sheet: CFG.stock.sheet, node: x.узел, model: x.модель, variant: x.вариант, color: x.цвет || "", src: CFG.stock.supplier,
              cost: Math.round(x.цена / 1.25 / 50) * 50, markup: x.цена - Math.round(x.цена / 1.25 / 50) * 50, price: x.цена, auto: x.цена, ownPrice: null, qty, def: 0, had: qty > 0, tier: x.вариант, key: x.id };
          });
          own = keep;
        } else {
          const ranges = [`'${CFG.stock.sheet}'!A2:U`, `'${CFG.stock.ledger}'!A2:L`, `'${CFG.stock.own}'!A2:N`];
          const get = list => api(`/values:batchGet?${list.map(x => "ranges=" + encodeURIComponent(x)).join("&")}&valueRenderOption=UNFORMATTED_VALUE`);
          let g;
          try { g = await get(ranges); S.ownMissing = false; }
          catch (e) { if (!/400/.test(e.message)) throw e; g = await get(ranges.slice(0, 2)); S.ownMissing = true; } // листа своих позиций ещё нет — заведём при первом добавлении
          rows = (g.valueRanges?.[0]?.values || []).map((v, i) => ({ row: i + 2, sheet: CFG.stock.sheet, node: skStr(v[SK.node]), model: skStr(v[SK.model]),
            variant: skStr(v[SK.variant]), color: skStr(v[SK.color]), src: CFG.stock.supplier, cost: toNum(v[SK.cost]), price: toNum(v[SK.price]), qty: skQty(v[SK.qty]),
            def: skQty(v[SK.def]), had: String(v[SK.qty] ?? "") !== "", tier: skStr(v[SK.tier]), key: skStr(v[SK.key]),
            ownCost: toNum(v[SK.ownCost]), markup: toNum(v[SK.markup]), ownPrice: toNum(v[SK.own]) > 0 ? toNum(v[SK.own]) : null, auto: skAuto(toNum(v[SK.cost]), toNum(v[SK.markup])),
            note: skStr(v[SK.note]), paid: skQty(v[SK.paid]) })).filter(x => x.key && x.model);
          ledger = (g.valueRanges?.[1]?.values || []).map(skLedgerRow).filter(x => x.key);
          own = (g.valueRanges?.[2]?.values || []).map((v, i) => ({ row: i + 2, sheet: CFG.stock.own, own: true, node: skStr(v[SKO.node]), model: skStr(v[SKO.model]),
            variant: skStr(v[SKO.variant]), color: skStr(v[SKO.color]), src: skStr(v[SKO.src]), cost: toNum(v[SKO.cost]), note: skStr(v[SKO.note]),
            price: toNum(v[SKO.price]), qty: skQty(v[SKO.qty]), def: skQty(v[SKO.def]), paid: skQty(v[SKO.paid]), had: String(v[SKO.qty] ?? "") !== "", tier: skStr(v[SKO.variant]), key: skStr(v[SKO.key]) })).filter(x => x.node && x.model);
          // Строку вписали в лист руками, без ключа — даём ключ здесь, иначе её не найти при записи.
          const nokey = own.filter(x => !x.key);
          for (const x of nokey) x.key = skNewKey();
          if (nokey.length) await api("/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "RAW",
            data: nokey.map(x => ({ range: `'${CFG.stock.own}'!L${x.row}`, values: [[x.key]] })) }) }).catch(() => {});
        }
        rows = rows.concat(own);
        S.stock = { rows, ledger, byKey: new Map(rows.map(x => [x.key, x])), at: Date.now() };
      } catch (e) { S.stock = { error: e.message }; }
    })();
    S.stock = { ...(S.stock || {}), wait };
    return wait;
  }
  const skStale = () => S.stock?.at && !S.stock.wait && Date.now() - S.stock.at > 300e3;

  // Модель склада по полю «Устройство»: самая длинная, все слова которой есть в тексте
  // («iPhone 13 Pro Max», а не «iPhone 13»), плюс «iPhone 13 серия» — общие детали линейки.
  const skWords = s => norm(s).replace(/айфон/g, "iphone").replace(/[^a-zа-я0-9]+/g, " ").trim();
  // У Mac матрица и дисплей в сборе — разные детали и разные работы прайса, а у Витали Mac-матрицы лежат
  // узлом «дисплей» (v61): матрицу не предлагаем под «замену дисплея» и наоборот. what — работа или имя запчасти.
  function skMacMismatch(dev, what, x) {
    if (!/mac|мак/i.test(String(dev || "")) || norm(x.node) !== "дисплей") return false;
    return /матриц/.test(norm(what)) !== /матриц/.test(norm(x.model + " " + x.variant));
  }
  function skModelsFor(text, hint) {
    if (!S.stock?.rows) return [];
    const models = [...new Set(S.stock.rows.map(x => x.model))];
    // Mac (v60): модель склада и устройство заказа сводятся к одной строке прайса — по номеру модели, чипу,
    // диагонали, году (macDevice). У Витали Mac-позиции названы как «LCD Матрица Macbook Alr 13 A2337» —
    // по словам их не сопоставить, по номеру A2337 — да. Так же и название прайса («MacBook Pro 13" Intel
    // (2016–2020)») сводится само к себе.
    const md = /mac|мак/i.test(String(text || "")) ? macDevice(hint && /mac|мак/i.test(hint) ? hint : text) : "";
    if (md) return models.filter(m => /mac|мак/i.test(m) && macModelsOf(m).has(md));
    let best = hint && models.includes(hint) ? hint : null;
    if (!best) {
      const s = " " + skWords(text) + " "; let len = 0;
      for (const m of models) {
        // Объединённая позиция («iPhone 12 / 12 Pro» — деталь подходит и к 12, и к 12 Pro,
        // владелец 10.12.2026) находится по любой из своих моделей: заказ «iPhone 12» не
        // содержит слово «pro», поэтому проверяем каждую часть отдельно.
        for (const part of String(m).split("/").map(x => x.trim()).filter(Boolean)) {
          const w = skWords(part); if (!w || / серия$/.test(w)) continue;
          if (w.split(" ").every(x => s.includes(" " + x + " ")) && w.length > len) { best = m; len = w.length; }
        }
      }
    }
    if (!best) return [];
    const ser = skWords(best).match(/^iphone (\d{1,2})\b/), all = ser && models.find(m => skWords(m) === `iphone ${ser[1]} серия`);
    return all ? [best, all] : [best];
  }
  // Узел склада по названию запчасти в заказе. Не узнали — подходят все узлы модели.
  // v60: детали ноутбуков — матрица (у Витали Mac-матрицы лежат узлом «дисплей»), клавиатура/топкейс, тачпад, SSD.
  const SK_NODE = [[/акб|аккум|батаре/, ["АКБ"]], [/стекл\S* камер/, ["стекло камеры"]], [/фронт/, ["фронтальная камера"]], [/камер/, ["камера", "фронтальная камера"]],
    [/матриц/, ["матрица", "дисплей"]], [/клавиатур|топкейс/, ["клавиатура", "топкейс"]], [/тачпад|трекпад/, ["тачпад"]], [/ssd|накопител/, ["SSD"]],
    [/диспле|экран|модул/, ["дисплей"]], [/задн|крышк/, ["заднее стекло", "корпус"]], [/корпус/, ["корпус"]], [/проклей/, ["проклейка"]],
    [/нижн|разъ[её]м|зарядк/, ["нижний шлейф"]], [/шлейф/, ["шлейф кнопок", "шлейф датчика приближения", "шлейф вспышки", "нижний шлейф"]],
    [/динамик/, ["слуховой динамик", "полифонический динамик"]], [/антенн/, ["антенна"]], [/плат/, ["материнская плата"]], [/magsafe|магнит/, ["магнит MagSafe"]]];
  const skNodesOf = name => ((SK_NODE.find(([re]) => re.test(norm(name))) || [])[1] || null)?.map(norm) || null;
  const skColor = c => String(c || "").split(" · ").pop();
  const skShort = x => `${cap(x.node)} ${x.variant}${x.color ? ", " + skColor(x.color) : ""}`;
  const skFrom = x => isVitalya(x.src) ? "" : ` · ${isDonor(x.src) ? "донор" : x.src}`;
  // Подпись нашей полки в заказе (владелец 26.12.2026): в базе видно, что деталь наша, а поставщик —
  // источник закупки. Пустой поставщик не подписываем: пустое «Откуда» в skSrcMatch разрешает любую
  // позицию, а «Наш склад» без поставщика сузил бы совпадение и сломал списание.
  const skOwnSrc = x => {
    const s = String(x?.src || "").trim();
    if (!s) return "";
    if (isDonor(s)) return "Наш склад — донор";
    return "Наш склад — поставщик " + (isVitalya(s) ? "Виталий Ростов" : s);
  };

  // Что лежит на полке для этой строки запчасти: та же модель, тот же узел, тот же поставщик (если
  // он вписан), с учётом того, что уже выбрано другими строками этой карточки. null — модель не узнали.
  // anySrc (v36) — не смотреть на «Откуда» строки: показать всё, что лежит на полке для этой модели и узла.
  function skCandidates(key, r, p, anySrc) {
    if (!S.stock?.rows) return null;
    const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
    const models = skModelsFor(val(C.device), p.dev);
    if (!models.length) return null;
    const nodes = skNodesOf(p.name), taken = new Map();
    for (const q of partsOf(key, r)) if (q !== p && q.stock && !q.stockRestored) taken.set(q.stock, (taken.get(q.stock) || 0) + 1);
    return S.stock.rows.filter(x => models.includes(x.model) && (!nodes || nodes.includes(norm(x.node))) && !skMacMismatch(val(C.device), p.name, x) && (anySrc || skSrcMatch(p.src, x)))
      .map(x => ({ ...x, free: x.qty - (taken.get(x.key) || 0) })).filter(x => x.free > 0);
  }
  function skBind(key, r, i, k) {
    const p = partsOf(key, r)[i], x = S.stock?.byKey?.get(k); if (!p || !x) return null;
    const sameSaved=p.stock===k&&p.stockRestored;
    if (!String(p.name).trim()) p.name = skShort(x);
    if (x.cost != null) applySupplier(key, r, i, x.src, x.cost); else { p.src = x.src; syncParts(key); }
    p.stock = k; if(sameSaved)p.stockRestored=true;else delete p.stockRestored;
    const own = skOwnSrc(x); if (own) p.src = own;
    syncParts(key);
    return x;
  }
  // Выбрали поставщика: на полке ровно одна подходящая позиция от него — берём её сразу
  // (владелец: «автоматически списывалась»), несколько — выбирают кнопкой. Если поставщика
  // выбрали кнопкой с качеством, берём только то же качество: иначе под «Сервисный оригинал»
  // молча списался бы TFT, который лежит на полке.
  function skTryBind(key, r, i, hint) {
    const p = partsOf(key, r)[i]; if (!p || p.stock || !norm(p.src)) return null;
    let c = skCandidates(key, r, p); if (!c?.length) return null;
    // Подпись в индексе — «Аккумуляторы · Оригинал (без привязки)», бывает и с хвостом «· SIM/eSIM».
    if (hint) c = c.filter(x => x.tier && String(hint).split(" · ").some(seg => norm(seg) === norm(x.tier)));
    if (c.length !== 1) return null;
    if (r && skWrittenOff(cell(r, C.num)).some(w => w.key === c[0].key)) return null; // уже списывали в этот заказ — пусть решат кнопкой
    return skBind(key, r, i, c[0].key);
  }
  // Резерв (владелец 26.11.2026): запчасть, привязанная «со склада» в незакрытом заказе,
  // ещё не списана — она зарезервирована под этот заказ. Списание происходит только когда
  // заказ закрывают («Выполнен», «Продан» и т.п.), а не в момент сохранения.
  function skReserve(excludeKey) {
    const cache = excludeKey == null ? "resv" : "ppResv";
    const ck = (S.tipRevision || 0) + ":" + S.dirty.size + ":" + (S.loadedAt || 0) + ":" + (excludeKey ?? "");
    if (S[cache]?.ck === ck) return S[cache].map;
    const map = new Map();
    try {
      for (const r of S.rows) {
        if (r.row === excludeKey) continue;
        const st = norm(String(cell(r, C.status) || ""));
        if (/выполнен/.test(st) || DEAL_FINAL.some(n => st.startsWith(n))) continue;
        const wo = new Set(skWrittenOff(cell(r, C.num)).map(w => String(w.key).trim()));
        for (const p of partsOf(r.row, r)) if (p.stock && !p.stockRestored && !wo.has(String(p.stock).trim())) map.set(String(p.stock).trim(), (map.get(String(p.stock).trim()) || 0) + 1);
      }
    } catch (e) { console.warn("резервы:", e); }
    S[cache] = { ck, map };
    return map;
  }
  const skPending = key => (S.parts.get(key) || []).filter(p => p.stock && !p.stockRestored && skSrcMatch(p.src, S.stock?.byKey?.get(p.stock))).map(p => ({ key: p.stock, name: String(p.name).trim() }));
  // Сколько каждой позиции списано в заказ: сумма движения по номеру заказа.
  function skWrittenOff(num) {
    const n = String(num ?? "").trim(), net = new Map();
    if (!n || !S.stock?.ledger) return [];
    for (const x of S.stock.ledger) if (x.order === n) net.set(x.key, (net.get(x.key) || 0) + x.d);
    return [...net].filter(([, d]) => d < 0).map(([key, d]) => ({ key, n: -d, x: S.stock.byKey?.get(key) || S.stock.ledger.find(l => l.key === key) }));
  }

  // Ключ позиции везде сравнивается ОБРЕЗАННЫМ: у позиций Витали без цвета ключ кончается
  // пробелом («дисплей | … | »). В v33 при записи ключ из листа обрезался, а в загруженном списке —
  // нет, и −/+ по таким позициям отвечал «позиции нет в листе» (исправлено 02.10.2026, v35).
  // Запись остатков. ops: { key, d } — сдвиг (списание −1, возврат +1) или { key, set, base } —
  // число со склада, base — что было при загрузке. Если в листе уже не base (кто-то успел
  // списать), число не пишем, а просим проверить. В минус остаток не уходит: списали, а в листе
  // уже 0 — движение пишется с пометкой, остаток остаётся 0.
  // dd (v43) — сдвиг брака: «с полки в брак» = { d: −1, dd: +1 }, «брак не с полки» = { dd: +1 },
  // «отдал Витале» = { dd: −1 }. Брак тоже не уходит в минус. В журнале — колонка L «± Брак».
  async function stockApply(ops) {
    const done = [], skipped = [];
    if (!ops.length) return { done, skipped };
    const ts = mskStamp().slice(0, 16), who = S.email || "";
    let at;
    if (DEMO) at = new Map(S.stock.rows.map(x => [x.key, { sheet: x.sheet, row: x.row, qty: x.qty, def: x.def || 0, paid: x.paid || 0, dc: x.own ? SK_DEFCOL.own : SK_DEFCOL.vit, pc: x.own ? SK_PAIDCOL.own : SK_PAIDCOL.vit }]));
    else {
      const R = [[CFG.stock.sheet, "Q2:Q", SK_DEFCOL.vit, SK_PAIDCOL.vit], ...(S.ownMissing ? [] : [[CFG.stock.own, "L2:L", SK_DEFCOL.own, SK_PAIDCOL.own]])];
      const q = R.flatMap(([sh, k, dc, pc]) => [k, "I2:I", `${dc}2:${dc}`, `${pc}2:${pc}`].map(x => "ranges=" + encodeURIComponent(`'${sh}'!${x}`))).join("&");
      const g = await api(`/values:batchGet?${q}&valueRenderOption=UNFORMATTED_VALUE`);
      at = new Map();
      R.forEach(([sh, , dc, pc], j) => {
        const vr = n => g.valueRanges?.[4 * j + n]?.values || [];
        const keys = vr(0), qs = vr(1), ds = vr(2), ps = vr(3);
        keys.forEach((v, i) => { const k = String(v?.[0] ?? "").trim(); if (k && !at.has(k)) at.set(k, { sheet: sh, row: i + 2, qty: skQty(qs[i]?.[0]), def: skQty(ds[i]?.[0]), paid: skQty(ps[i]?.[0]), dc, pc }); });
      });
    }
    const cells = new Map(), log = [];
    for (const op of ops) {
      const cur = at.get(op.key), m = S.stock?.byKey?.get(op.key) || {};
      if (!cur) { skipped.push({ op, why: "позиции нет в листе — прайс Витали пересобран или строку удалили, обновите склад" }); continue; }
      if (op.set != null && op.base != null && cur.qty !== op.base) { skipped.push({ op, why: `пока правили, в листе стало ${cur.qty} шт` }); continue; }
      const from = cur.qty, to = Math.max(0, op.set != null ? op.set : from + (op.d || 0)), d = op.set != null ? to - from : (op.d || 0);
      const dFrom = cur.def, dTo = Math.max(0, dFrom + (op.dd || 0)), dd = dTo - dFrom;
      if (!d && !dd) { if (op.dd < 0) skipped.push({ op, why: "брака по этой позиции в листе уже нет" }); continue; }
      if (op.d < 0 && op.dd > 0 && from < -op.d) { skipped.push({ op, why: from === 0 ? "на полке 0 — нечего переносить в брак (если пришло бракованным — «＋ брак не с полки»)" : `на полке только ${from} шт` }); continue; }
      if (d) { cur.qty = to; cells.set(cur.sheet + "!I" + cur.row, { range: `'${cur.sheet}'!I${cur.row}`, v: to }); }
      // Оплаченных не больше, чем на полке (v58): расходуются сначала неоплаченные, Витале видно остаток минус оплаченное.
      let paidNote = "";
      if (cur.paid > cur.qty) { paidNote = `, оплачено ${cur.paid} → ${cur.qty}`; cur.paid = cur.qty; cells.set(cur.sheet + "!" + cur.pc + cur.row, { range: `'${cur.sheet}'!${cur.pc}${cur.row}`, v: cur.qty || "" }); }
      if (dd) { cur.def = dTo; cells.set(cur.sheet + "!" + cur.dc + cur.row, { range: `'${cur.sheet}'!${cur.dc}${cur.row}`, v: dTo || "" }); }
      const note = (op.note || `${d > 0 ? "Приход" : "Правка остатка"} (склад в CRM)`) +
        (d ? `: было ${from} → стало ${to}` : "") + (dd ? `${d ? "," : ":"} брак ${dFrom} → ${dTo}` : "") + paidNote + (d < 0 && from === 0 ? " · в листе было 0 — проверьте полку" : "");
      log.push([ts, op.key, m.node || "", m.model || "", m.variant || "", m.color || "", d, op.order || "", who, note, m.src || "", dd || ""]);
      done.push({ op, from, to, d, dTo, dd, paid: cur.paid });
    }
    if (!DEMO && cells.size) await api("/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "RAW",
      data: [...cells.values()].map(c => ({ range: c.range, values: [[c.v]] })) }) });
    if (!DEMO && log.length) await skLog(log);
    for (const x of done) { const s = S.stock?.byKey?.get(x.op.key); if (s) { s.qty = x.to; s.def = x.dTo; s.paid = x.paid; s.had = true; } }
    if (S.stock?.ledger) S.stock.ledger.push(...log.map(skLedgerRow));
    return { done, skipped };
  }
  const skLog = log => api(`/values/${encodeURIComponent(`'${CFG.stock.ledger}'!A:L`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    { method: "POST", body: JSON.stringify({ values: log }) });
  // Списание при сохранении заказа — по строке движения на каждую запчасть со склада. Не вышло —
  // в карточке остаётся «⚠️ не списано» с «Повторить»: заказ уже записан, а молча потерять
  // списание нельзя (остаток на сайте и у Витали врал бы).
  async function skWriteOff(num, ops) {
    num = String(num).trim();
    try {
      const res = await stockApply(ops.map(o => ({ key: o.key, d: -1, order: num, note: `Заказ №${num}` + (o.name ? ` (${o.name})` : "") })));
      const left = res.skipped.map(s => ops.find(o => o.key === s.op.key)).filter(Boolean);
      S.skFailed = left.length ? { num, ops: left, why: res.skipped[0].why } : null;
      return (res.done.length ? ` · 📦 со склада списано: ${res.done.length}` : "") + (left.length ? " · ⚠️ не всё списано — см. карточку" : "");
    } catch (e) {
      S.skFailed = { num, ops, why: e.message };
      return " · ⚠️ со склада НЕ списано — см. карточку";
    }
  }

  // ── свои позиции: добавить и поправить (v33) ───────────────────────────────────
  async function skEnsureOwn() {
    if (DEMO || !S.ownMissing) return;
    await api(":batchUpdate", { method: "POST", body: JSON.stringify({ requests: [{ addSheet: { properties: { title: CFG.stock.own, gridProperties: { frozenRowCount: 1 } } } }] }) });
    await api(`/values/${encodeURIComponent(`'${CFG.stock.own}'!A1`)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values: [SKO_HEAD] }) });
    S.ownMissing = false;
  }
  // f: { node, model, variant, color, src, cost, price, qty, note }. Остаток пишется сразу в строку,
  // приход — строкой в журнал движения.
  async function skAddOwn(f) {
    await skEnsureOwn();
    const key = skNewKey(), ts = mskStamp().slice(0, 16), who = S.email || "";
    const cells = [f.node, f.model, f.variant, f.color, f.src, f.cost ?? "", f.note, f.price ?? "", f.qty, ts, who, key];
    let row = Math.max(1, ...S.stock.rows.filter(x => x.own).map(x => x.row)) + 1;
    const log = f.qty ? [[ts, key, f.node, f.model, f.variant, f.color, f.qty, "", who, `Новая позиция (склад в CRM): было 0 → стало ${f.qty}`, f.src]] : [];
    if (!DEMO) {
      const res = await api(`/values/${encodeURIComponent(`'${CFG.stock.own}'!A:L`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        { method: "POST", body: JSON.stringify({ values: [cells] }) });
      row = +(String(res.updates?.updatedRange || "").match(/![A-Z]+(\d+)/)?.[1] || row);
      if (log.length) await skLog(log);
    }
    const x = { row, sheet: CFG.stock.own, own: true, node: f.node, model: f.model, variant: f.variant, color: f.color, src: f.src, cost: f.cost, note: f.note,
      price: f.price, qty: f.qty, had: true, tier: f.variant, key };
    S.stock.rows.push(x); S.stock.byKey.set(key, x); S.stock.ledger.push(...log.map(skLedgerRow));
    return x;
  }
  // Правка своей позиции: качество, цвет, поставщик, закупка, заметка, продажа (C–H). Остаток —
  // кнопками −/+ в списке, через журнал, как у всех.
  async function skEditOwn(k, f) {
    const x = S.stock.byKey.get(k); if (!x) throw new Error("позиция не найдена — обновите склад");
    let row = x.row;
    if (!DEMO) {
      const g = await api(`/values/${encodeURIComponent(`'${CFG.stock.own}'!L2:L`)}`);
      const i = (g.values || []).findIndex(v => String(v?.[0] ?? "").trim() === k);
      if (i < 0) throw new Error("строки позиции больше нет в листе — обновите склад");
      row = i + 2;
      await api(`/values/${encodeURIComponent(`'${CFG.stock.own}'!C${row}:H${row}`)}?valueInputOption=RAW`,
        { method: "PUT", body: JSON.stringify({ values: [[f.variant, f.color, f.src, f.cost ?? "", f.note, f.price ?? ""]] }) });
    }
    Object.assign(x, { row, variant: f.variant, tier: f.variant, color: f.color, src: f.src, cost: f.cost, note: f.note, price: f.price });
    return x;
  }
  // Поставщики для формы: Виталя и донор первыми, дальше — список колонки «Откуда» базы.
  function skSuppliers() {
    const out = [CFG.stock.supplier, "Донор", "MosLCD", "Liberti", "Скай Моби", "OZON", "AliExpress"];
    for (const s of S.opts[C.partFrom] || []) if (!out.some(o => norm(o) === norm(s))) out.push(s);
    return out;
  }
  // Форма добавления/правки. Название позиции — общее, из узла и раздела-модели, где нажали
  // кнопку; качество, поставщика, цены и количество человек проставляет сам.
  function skAddHtml() {
    const a = S.skAdd, f = a.f, dk = skSrcKind(f.src), sup = skSuppliers();
    const nodes = [...new Set([...S.stock.rows.map(x => x.node), ...SK_GROUPS.flatMap(g => g[1])])], models = [...new Set(S.stock.rows.map(x => x.model))];
    const tiers = [...new Set(S.stock.rows.filter(x => !f.node || norm(x.node) === norm(f.node)).map(x => x.variant))].slice(0, 60);
    const colors = [...new Set(S.stock.rows.filter(x => x.model === f.model && x.color).map(x => x.color))];
    const inp = (k, label, extra = "") => `<label class="field"><span>${label}</span><input data-skf="${k}" value="${esc(f[k] ?? "")}"${extra}></label>`;
    const title = a.lockModel ? `<b>${esc(cap(f.node))} · ${esc(f.model)}</b>` : "своя позиция";
    return `<div class="sk-add" id="sk-add">
      <div class="sk-add__title">${a.edit ? "✎ Правка" : "＋ Новая запчасть"}: ${title}</div>
      ${a.lockModel ? "" : `<div class="grid2">${inp("node", "Деталь (узел)", ` data-list="dl-sknode" placeholder="например, АКБ"`)}${inp("model", "Модель", ` data-list="dl-skmodel" placeholder="например, iPhone 13 Pro"`)}</div>`}
      <div class="field"><span>Откуда</span><div class="tchips sk-src">${sup.slice(0, 7).map(s => `<button type="button" class="tchip" data-act="sksrc" data-v="${esc(s)}" aria-pressed="${norm(s) === norm(f.src)}">${esc(isDonor(s) ? "🔧 Снята с донора" : s)}</button>`).join("")}</div>
        <input data-skf="src" value="${esc(f.src)}" data-list="dl-sksrc" placeholder="или впишите поставщика"></div>
      <div class="grid2">${inp("variant", "Качество (вариант)", ` data-list="dl-sktier" placeholder="например, Оригинал (без привязки)"`)}${inp("color", "Цвет <small class=\"note\">(если важен)</small>", ` data-list="dl-skcolor"`)}</div>
      <div class="grid3">${inp("cost", dk === "donor" ? "Себестоимость, ₽ <small class=\"note\">(можно 0)</small>" : "Закупка, ₽", ` inputmode="decimal" placeholder="0"`)}${inp("price", dk === "vit" ? "Цена продажи, ₽ <small class=\"note\">(можно пусто)</small>" : "Цена продажи, ₽", ` inputmode="decimal" placeholder="0"`)}${a.edit ? "" : inp("qty", "Количество, шт", ` inputmode="numeric" placeholder="1"`)}</div>
      ${inp("note", dk === "donor" ? "С какого устройства снята <small class=\"note\">(модель, заказ №)</small>" : "Заметка", ` placeholder="${dk === "donor" ? "например, iPhone 13 Pro, заказ №7790" : ""}"`)}
      <div class="row"><button type="button" class="btn btn--red btn--sm" data-act="skaddsave">${a.edit ? "Сохранить позицию" : "Добавить на склад"}</button><button type="button" class="btn btn--ghost btn--sm" data-act="skaddcancel">Отмена</button></div>
      <p class="note">${dk === "vit" ? "Поставщик — Виталя: позиция попадёт и в его таблицу остатков." : "Не от Витали: в его таблицу остатков не попадает, хранится только у нас на листе «" + esc(CFG.stock.own) + "»."}</p>
      <datalist id="dl-sksrc">${sup.map(s => `<option value="${esc(s)}">`).join("")}</datalist>
      <datalist id="dl-sktier">${tiers.map(s => `<option value="${esc(s)}">`).join("")}</datalist>
      <datalist id="dl-skcolor">${colors.map(s => `<option value="${esc(s)}">`).join("")}</datalist>
      <datalist id="dl-sknode">${nodes.map(s => `<option value="${esc(s)}">`).join("")}</datalist>
      <datalist id="dl-skmodel">${models.map(s => `<option value="${esc(s)}">`).join("")}</datalist>
    </div>`;
  }
  async function skAddSave(btn) {
    const a = S.skAdd, f = a.f;
    const g = { node: skStr(f.node), model: skStr(f.model), variant: skStr(f.variant), color: skStr(f.color), src: skStr(f.src), note: skStr(f.note),
      cost: skCostValue(f.cost), price: toNum(f.price), qty: String(f.qty ?? "").trim() === "" ? 1 : Math.round(toNum(f.qty) ?? NaN) };
    const miss = !g.node ? "деталь (узел)" : !g.model ? "модель" : !g.src ? "откуда (поставщик или донор)" : !g.variant ? "качество" : !a.edit && !(g.qty >= 0) ? "количество" : "";
    if (miss) return toast("Заполните: " + miss);
    if (g.cost != null && !Number.isFinite(g.cost)) return toast("Закупка — числом не меньше 0, например 1 250,50");
    if (!a.edit && S.stock.rows.some(x => x.own && x.model === g.model && norm(x.node) === norm(g.node) && norm(x.variant) === norm(g.variant) && norm(x.color) === norm(g.color) && norm(x.src) === norm(g.src)))
      return toast("Такая позиция уже есть — поправьте её остаток кнопками −/+");
    btn.disabled = true; btn.textContent = "Сохраняю…";
    const y = window.scrollY;
    try {
      const x = a.edit ? await skEditOwn(a.edit, g) : await skAddOwn(g);
      S.skAdd = null;
      const hid = skReveal(x);
      toast((DEMO ? "Сохранено (демо — в таблицу не пишется)" : `${a.edit ? "Позиция поправлена" : "Добавлено на склад"} ✓ ${skShort(x)}${skFrom(x)}${a.edit ? "" : ` — ${x.qty} шт`}`)
        + (hid.length ? ` · сняты фильтры, которые её прятали: ${hid.join(", ")}` : ""), null, true);
      renderStock();
      const el = $app.querySelector(`[data-skrow="${CSS.escape(x.key)}"]`);
      if (el) { el.scrollIntoView({ block: "center" }); el.classList.add("is-new"); return; }
    } catch (e) { toast(e.message, null, true); }
    renderStock(); window.scrollTo(0, y);
  }

  // Владелец 02.10.2026: «добавлял АКБ 13 Pro снятый оригинал — сохранилось, но на складе не
  // отображается». Позиция легла в лист, а на экране её прятали фильтры, оставшиеся с прошлого
  // раза («Оригинал»: «снятый» — это класс «б/у»). Теперь после добавления снимаются ровно те
  // фильтры, что прячут новую позицию, и об этом говорится в сообщении.
  function skReveal(x) {
    const f = S.sk, hid = [];
    if (f.grp && skGroup(x.node) !== f.grp) { hid.push(f.grp); f.grp = ""; f.node = ""; }
    if (f.node && x.node !== f.node) { hid.push(cap(f.node)); f.node = ""; }
    if (f.cls && skClass(x.tier) !== f.cls) { hid.push(SK_CLASSES.find(c => c[0] === f.cls)?.[1] || f.cls); f.cls = ""; }
    if (f.tier && x.tier !== f.tier) { hid.push(f.tier); f.tier = ""; }
    if (f.src && skSrcKind(x.src) !== f.src) { hid.push(SK_SRC.find(c => c[0] === f.src)?.[1] || f.src); f.src = ""; }
    if (f.ser && skSeries(x.model) !== f.ser) { hid.push(f.ser); f.ser = ""; f.mac = ""; } // v160: поколение живёт только внутри линейки
    if (f.mac && !macModelsOf(x.model).has(f.mac)) { hid.push(skMacLabel(f.mac)); f.mac = ""; }
    if (f.q) { const t = skWords(`${x.node} ${x.model} ${x.variant} ${x.color} ${x.src} ${x.note}`); if (!skWords(f.q).split(" ").filter(Boolean).map(w => SK_SYN[w] || w).every(w => t.includes(w))) { hid.push("поиск"); f.q = ""; } }
    if (skOnly() && !(x.qty > 0)) { hid.push("только в наличии"); f.only = false; }
    f.limit = Math.max(f.limit, 150);
    store.set("crm.sk", { grp: f.grp, node: f.node, ser: f.ser, cls: f.cls, tier: f.tier, src: f.src, mac: f.mac, only: f.only });
    return hid;
  }
  // Строка запчасти в заказе: со склада она или можно взять со склада.
  function stockPartHtml(key, r, p, i) {
    if (!S.stock?.rows) return "";
    const bound = p.stock && S.stock.byKey.get(p.stock);
    if (bound && skSrcMatch(p.src, bound))
      return `<div class="psk is-on">📦 Со склада: <b>${esc(skShort(bound) + skFrom(bound))}</b> — ${p.stockRestored?(r&&skWrittenOff(cell(r,C.num)).some(w=>w.key===p.stock)?"уже списана со склада":"сохранённая привязка; списание проверьте по журналу"):"спишется при выполнении заказа"}<button type="button" class="linkbtn" data-act="skunbind" data-i="${i}">${p.stockRestored?"убрать привязку":"не со склада"}</button></div>`;
    if (!norm(p.src) && !String(p.name).trim()) return ""; // пустая строка — не подсказываем
    if (skCovered(key, r).has(i)) return `<div class="psk is-on"><span>📦 уже списана со склада</span></div>`;
    const c = skCandidates(key, r, p);
    if (c == null) return "";
    // Наше от других поставщиков (v36). Владелец 02.10.2026: «при добавлении работы предлагал запчасти
    // не только от мосов, но и наши в наличии». Запчасть из прайса приходит с поставщиком MosLCD, и
    // раньше полка показывалась только того же поставщика — Виталина или своя деталь на полке не была
    // видна. Кнопка берёт позицию со склада: поставщик и закупка строки меняются на её.
    const other = norm(p.src) ? skCandidates(key, r, p, true).filter(x => !c.some(y => y.key === x.key)) : [];
    const chips = list => list.map(x => `<button type="button" class="psup__c" data-act="skbind" data-i="${i}" data-k="${esc(x.key)}">${esc(skShort(x) + skFrom(x) + (isVitalya(x.src) && !isVitalya(p.src) ? " · Виталя" : ""))} <b>${x.free} шт</b>${x.cost != null ? ` · ${money(x.cost)}` : ""}</button>`).join("");
    let h = "";
    if (c.length) h += `<div class="psk"><span class="note">📦 ${norm(p.src) ? "Есть на складе, взять" : "На складе есть"}:</span>${chips(c)}</div>`;
    else if (isVitalya(p.src) && !other.length) h += `<div class="psk"><span class="note">📦 На складе такой нет — под заказ, списывать нечего</span></div>`;
    if (other.length) h += `<div class="psk"><span class="note">📦 У нас на складе (другой поставщик):</span>${chips(other)}</div>`;
    return h;
  }
  // Какие строки запчастей уже покрыты списанием в этот заказ (после сохранения привязка
  // к позиции склада не хранится — она в журнале): списанное раздаём строкам того же поставщика
  // по узлу, чтобы под ними не предлагать «взять со склада» второй раз.
  function skCovered(key, r) {
    const out = new Set(); if (!r) return out;
    const w = skWrittenOff(cell(r, C.num)).flatMap(x => Array(x.n).fill(x));
    partsOf(key, r).forEach((p, i) => {
      if (p.stock || !norm(p.src) || !w.length) return;
      const nodes = skNodesOf(p.name), j = w.findIndex(x => skSrcMatch(p.src, x.x) && (!nodes || nodes.includes(norm(x.x?.node))));
      if (j >= 0) { out.add(i); w.splice(j, 1); }
    });
    return out;
  }
  // Под запчастями: что уже списано в этот заказ (с возвратом) и что не удалось списать.
  function stockOrderHtml(r, lock) {
    const num = r ? String(cell(r, C.num)).trim() : "";
    if (!num || !S.stock?.rows) return "";
    const w = skWrittenOff(num), f = S.skFailed?.num === num ? S.skFailed : null;
    // Сколько из списанного в этот заказ уже ушло в брак (v43): «± Брак» по номеру заказа.
    const bad = new Map(); for (const l of S.stock.ledger || []) if (l.order === num && l.dd) bad.set(l.key, (bad.get(l.key) || 0) + l.dd);
    let h = "";
    if (w.length) h += `<div class="psk-done"><b>📦 Списано со склада в этот заказ:</b>${w.map(x => { const b = Math.max(0, bad.get(x.key) || 0);
      return `<span>${esc(x.x ? skShort(x.x) + skFrom(x.x) : x.key)}${x.n > 1 ? " ×" + x.n : ""}${b ? ` <em class="sk-bad">🚫 в браке ${b > 1 ? b + " шт" : ""}</em>` : ""}${lock ? "" : `<button type="button" class="linkbtn" data-act="skret" data-k="${esc(x.key)}">↩ вернуть на склад</button>${b < x.n ? `<button type="button" class="linkbtn" data-act="skretbad" data-k="${esc(x.key)}" title="Деталь оказалась неисправной: в брак (Витале видно в таблице), на полку не возвращается">🚫 в брак</button>` : ""}`}</span>`; }).join("")}</div>`;
    if (f) h += `<div class="psk-fail">⚠️ Со склада не списано (${esc(f.ops.map(o => o.name || o.key).join(", "))}): ${esc(f.why)}<button type="button" class="linkbtn" data-act="skretry">Повторить</button><button type="button" class="linkbtn" data-act="skforget">Не списывать</button></div>`;
    return h;
  }

  // ── экран «Склад»: остатки по группам и с фильтрами ─────────────────────────────
  // Группа → подгруппа (узел) → качество → поставщик → серия → модель; у MacBook серия — линейка
  // (Air/Pro), внутри — поколения кнопками (v159). 988 позиций не помещаются
  // одним списком, поэтому по умолчанию — «только в наличии» (если на полке что-то есть), а
  // остальное открывается фильтрами и поиском («13 про акб»). Правка — кнопками −/+ или числом,
  // запись одной кнопкой «Сохранить остатки», каждое изменение — строкой в журнал движения.
  // Под каждой моделью — «＋ Добавить запчасть» (своя позиция с узлом и моделью этого раздела).
  const SK_GROUPS = [
    ["АКБ", ["АКБ"]], ["Дисплеи", ["дисплей"]],
    ["Корпус и стёкла", ["заднее стекло", "корпус", "стекло камеры", "проклейка", "магнит MagSafe"]],
    ["Камеры", ["камера", "фронтальная камера"]],
    ["Шлейфы и динамики", ["нижний шлейф", "шлейф кнопок", "шлейф датчика приближения", "шлейф вспышки", "антенна", "слуховой динамик", "полифонический динамик"]],
    ["Платы", ["материнская плата"]],
    ["Ноутбуки", ["матрица", "клавиатура", "топкейс", "тачпад", "SSD"]],
    ["Аксессуары", ["защитное стекло", "зарядное устройство", "кабель", "переходник"]],
  ];
  const skGroup = node => (SK_GROUPS.find(([, ns]) => ns.some(n => norm(n) === norm(node))) || ["Прочее"])[0];
  const skGroupRank = g => { const i = SK_GROUPS.findIndex(x => x[0] === g); return i < 0 ? 99 : i; };
  const skNodeRank = node => { const g = SK_GROUPS.find(([, ns]) => ns.some(n => norm(n) === norm(node))); return g ? g[1].findIndex(n => norm(n) === norm(node)) : 99; };
  function skSeries(model) {
    const m = skWords(model); let x;
    // v159 (30.12.2026, владелец): категории вместо одной кучи. MacBook делится на Air/Pro,
    // внутри — поколения кнопками (фильтр mac); Watch — по сериям; iPad и аксессуары отдельно.
    if (m.includes("watch")) {
      if ((x = m.match(/watch s(\d+)/))) return "Apple Watch S" + x[1];
      if (/watch.*\bse\b/.test(m)) return "Apple Watch SE";
      if (/ultra/.test(m)) return "Apple Watch Ultra";
      return "Apple Watch, другие";
    }
    if (m.includes("macbook")) {
      if (/\bair\b|\balr\b|эйр|аир/.test(m)) return "MacBook Air"; // «Alr» — опечатка в прайсе Витали
      if (/\bpro\b|про/.test(m)) return "MacBook Pro";
      return "MacBook, другие";
    }
    if (m.includes("ipad")) return /\bair\b/.test(m) ? "iPad Air" : /\bpro\b/.test(m) ? "iPad Pro" : "iPad";
    if (/сзу|зарядн|кабель|переходник|защитное стекло|адаптер/.test(m)) return "Аксессуары";
    if (!m.includes("iphone")) return "Другие устройства";
    if ((x = m.match(/iphone (\d{1,2})(?:s|e)?\b/))) return "iPhone " + x[1];
    if (/iphone (x|xs|xr)\b/.test(m)) return "iPhone X / XS / XR";
    if (m.includes("iphone se")) return "iPhone SE";
    return "iPhone, другие";
  }
  const skSerRank = s => {
    const n = s.match(/^iPhone (\d+)$/); if (n) return -n[1];
    const w = s.match(/^Apple Watch S(\d+)$/); if (w) return 50 + +w[1];
    return { "iPhone X / XS / XR": -10.5, "iPhone SE": -7.5, "iPhone, другие": 0, "Apple Watch SE": 59, "Apple Watch Ultra": 59.5, "Apple Watch, другие": 59.7,
      "MacBook Air": 60, "MacBook Pro": 61, "MacBook, другие": 62, "iPad": 65, "iPad Air": 66, "iPad Pro": 67, "Аксессуары": 68, "Другие устройства": 70,
      // значения до v159 — для сохранённых на устройстве фильтров
      "MacBook": 60, "Apple Watch": 50, "Другие устройства и аксессуары": 70 }[s] ?? 80;
  };
  const SK_SYN = { "про": "pro", "макс": "max", "мини": "mini", "плюс": "plus", "эйр": "air", "аир": "air", "се": "se", "экран": "диспле", "дисплей": "диспле",
    "аккумулятор": "акб", "батарея": "акб", "крышка": "задн", "камера": "камер", "часы": "watch", "макбук": "macbook", "черный": "black", "белый": "white" };
  // Качество (v32, 02.10.2026, владелец: «добавь фильтр по типам качества»). У Витали 46 вариантов
  // качества («Тир», колонка P) — одним рядом не читается. Поэтому два уровня, как группа → узел:
  // класс (оригинал / копия-аналог / б/у и переклей), внутри — точные варианты. У камер, шлейфов,
  // динамиков класса нет — там вариант один на модель, и выбор класса их скрывает.
  const SK_CLASSES = [["orig", "Оригинал"], ["copy", "Копия / аналог"], ["bu", "Б/у и переклей"]];
  function skClass(tier) {
    const t = norm(tier);
    if (/б\/у|переклей|снят/.test(t)) return "bu";
    if (/оригинал|original|orig\b|service pack/.test(t)) return "orig";
    if (/tft|oled|копия|банка/.test(t)) return "copy";
    return "";
  }
  const skClassRank = t => { const i = SK_CLASSES.findIndex(c => c[0] === skClass(t)); return i < 0 ? 9 : i; };
  // Откуда (v33): Виталя (прайс и свои варианты) / другие поставщики / с донора.
  const SK_SRC = [["vit", "Виталя"], ["other", "Другие поставщики"], ["donor", "С донора"]];
  const skOnly = () => S.sk.only ?? S.stock.rows.some(x => x.qty > 0);
  function skFilter(skip = {}) {
    const f = S.sk, words = skWords(f.q).split(" ").filter(Boolean).map(w => SK_SYN[w] || w), only = skOnly();
    // Режим «Брак» (v49–v64): фильтры те же, что у склада, но свои — при входе обычные откладываются и
    // сбрасываются, при выходе возвращаются. v64 (10.10.2026), владелец: «сделай, чтобы было видно все
    // модели и фильтры, как в режиме склада, чтобы находить модель кнопками, а не писать название;
    // наличие не показывай, в брак добавляю и то, что есть, и чего нет». До v64 режим показывал только
    // позиции, где брак уже есть, — кнопок моделей почти не было, а новую позицию искали строкой
    // «＋ Добавить брак». Теперь виден весь склад, «Только брак» (badOnly) — переключатель (v49:
    // «показать весь брак»). «Только в наличии» здесь не действует.
    return S.stock.rows.filter(x => {
      if (f.bad && f.badOnly && !(x.def > 0)) return false;
      if (!skip.grp && f.grp && skGroup(x.node) !== f.grp) return false;
      if (!skip.node && f.node && x.node !== f.node) return false;
      if (!skip.ser && f.ser && skSeries(x.model) !== f.ser) return false;
      if (!skip.mac && f.mac && !macModelsOf(x.model).has(f.mac)) return false;
      if (!skip.cls && f.cls && skClass(x.tier) !== f.cls) return false;
      if (!skip.tier && f.tier && x.tier !== f.tier) return false;
      if (!skip.src && f.src && skSrcKind(x.src) !== f.src) return false;
      if (!f.bad && only && !(x.qty > 0 || x.def > 0 || S.skDirty.has(x.key))) return false;
      if (words.length) { const t = skWords(`${x.node} ${x.model} ${x.variant} ${x.color} ${x.own ? x.src + " " + x.note : ""}`); if (!words.every(w => t.includes(w))) return false; }
      return true;
    });
  }
  // Какие фильтры сейчас сужают список — одной строкой, со сбросом. Фильтры помнятся на устройстве,
  // и без этой строки легко забыть, что вчерашний «iPhone 13 · Оригинал» прячет всё остальное.
  function skActiveHtml(list) {
    // v160: категория/узел/модель/поколение показаны хлебными крошками выше; здесь — только
    // уточнения из «Ещё фильтров» и поиск, чтобы одно и то же не дублировалось.
    const f = S.sk, on = [f.cls && SK_CLASSES.find(c => c[0] === f.cls)?.[1], f.tier, f.src && SK_SRC.find(c => c[0] === f.src)?.[1], f.q && `«${f.q}»`].filter(Boolean);
    if (f.bad) return `<div class="sk-active">Режим «Брак»${f.badOnly ? " · только с браком" : ""}: ${on.length ? `фильтры <b>${on.map(esc).join(" · ")}</b> — <b>${list.length}</b> поз.<button type="button" class="linkbtn" data-act="skreset">✕ сбросить фильтры</button>` : f.badOnly ? "весь брак склада." : "весь склад — выберите модель кнопками и нажмите «± брак» у запчасти."}<button type="button" class="linkbtn" data-act="skbad">✕ выйти из брака</button></div>`;
    if (!on.length) return "";
    const inStock = S.stock.rows.filter(x => x.qty > 0).length, shownIn = list.filter(x => x.qty > 0).length;
    return `<div class="sk-active">Фильтры: <b>${on.map(esc).join(" · ")}</b>${inStock > shownIn ? ` — скрыто из наличия: <b>${inStock - shownIn}</b> поз.` : ""}<button type="button" class="linkbtn" data-act="skreset">✕ сбросить все</button></div>`;
  }
  function skRowHtml(x) {
    const d = S.skDirty.has(x.key), v = d ? S.skDirty.get(x.key) : x.qty || "";
    const from = x.own ? `<em class="sk-src sk-src--${skSrcKind(x.src)}">${esc(isDonor(x.src) ? "🔧 донор" : isVitalya(x.src) ? "свой вариант · Виталя" : x.src)}</em>` : "";
    const sub = [x.color, x.note].filter(Boolean).map(esc).join(" · ");
    const def = x.def > 0 ? `<em class="sk-bad" title="Неисправные, ждут возврата или замены">🚫 брак ${x.def} шт</em>` : "";
    // Режим «Брак» (v64): наличие и цены не показываем — владелец: «в режиме брака не показывай наличие».
    if (S.sk.bad) return `<div class="sk__row sk__row--bad${x.def > 0 ? " has-bad" : ""}" data-skrow="${esc(x.key)}">
      <div class="sk__name"><b>${esc(x.variant)}</b>${from}${def}${sub ? `<span>${sub}</span>` : ""}${skPickHtml(x)}</div>
      <button type="button" class="btn btn--sm sk-defedit" data-act="skdef" data-k="${esc(x.key)}" aria-expanded="${S.skDef === x.key}">± брак</button>
    </div>${S.skDef === x.key ? skDefHtml(x) : ""}`;
    const bad = def
      + (x.paid > 0 ? `<em class="sk-paid" title="Оплачено — в таблице остатков Витали эти штуки не видны">💳 оплачено ${x.paid} шт</em>` : "");
    return `<div class="sk__row${x.qty > 0 ? " is-in" : ""}${d ? " is-dirty" : ""}${x.own ? " is-own" : ""}${x.def > 0 ? " has-bad" : ""}" data-skrow="${esc(x.key)}">
      <div class="sk__name"><b>${esc(x.variant)}</b>${from}${bad}${x.own ? `<button type="button" class="linkbtn sk-edit" data-act="skedit" data-k="${esc(x.key)}" title="Поправить позицию">✎</button>` : `<button type="button" class="linkbtn sk-edit" data-act="skprice" data-k="${esc(x.key)}" title="Закупка, продажа, оплачено, комментарий">✎</button>`}${sub ? `<span>${sub}</span>` : ""}${skPickHtml(x)}</div>
      <div class="sk__cost"><button type="button" class="linkbtn sk-cost" data-act="skprice" data-focus="cost" data-k="${esc(x.key)}" title="Изменить закупочную цену" aria-expanded="${S.skPrice === x.key}">закуп. ${x.cost != null ? money(x.cost) : "—"} ✎</button><button type="button" class="linkbtn sk-price${x.ownPrice ? " is-own" : ""}" data-act="skprice" data-k="${esc(x.key)}" title="Своя цена продажи" aria-expanded="${S.skPrice === x.key}">прод. ${x.price != null ? money(x.price) : "—"}${x.ownPrice ? " · своя" : ""} ✎</button></div>
      <div class="sk__qty"><button type="button" data-act="skstep" data-d="-1" data-k="${esc(x.key)}" aria-label="Меньше">−</button><input data-skq="${esc(x.key)}" value="${esc(v)}" placeholder="0" inputmode="numeric" autocomplete="off" aria-label="Остаток, шт"><button type="button" data-act="skstep" data-d="1" data-k="${esc(x.key)}" aria-label="Больше">+</button></div>
    </div>${S.skPrice === x.key ? skPriceHtml(x) : ""}`;
  }
  // ── брак (v43, 03.10.2026) ─────────────────────────────────────────────────────────
  // Владелец: «добавь возможность завести брак, чтобы это также попадало в остатки для Витали».
  // Брак — отдельный счётчик позиции (R у листа Витали, M у своих), а не минус на полке: деталь
  // физически у нас, но продать её нельзя, и Виталя должен видеть, что её надо забрать или
  // заменить. Три действия — они покрывают все пути: сняли с полки неисправную; пришла
  // бракованной или вернулась из заказа (на полке её уже нет); отдали поставщику. Каждое — строка
  // в журнале движения с «± Брак». Брак Витали попадает в его таблицу остатков (колонка «Брак, шт»).
  function skDefHtml(x) {
    const vit = isVitalya(x.src), back = vit ? "↩ Отдал Витале" : isDonor(x.src) ? "🗑 Выбросил" : "↩ Вернул поставщику";
    return `<div class="sk-def" data-skdefbox="${esc(x.key)}">
      <div class="sk-def__top"><label class="sk-def__n">Сколько, шт<input data-skdefq value="1" inputmode="numeric" autocomplete="off"></label>
      <input class="sk-def__note" data-skdefnote placeholder="Неисправность: что не так (и № заказа, если вернули из заказа)" autocomplete="off"></div>
      <div class="row">
        <button type="button" class="btn btn--sm" data-act="skdefgo" data-m="shelf" data-k="${esc(x.key)}">🚫 С полки в брак</button>
        <button type="button" class="btn btn--ghost btn--sm" data-act="skdefgo" data-m="add" data-k="${esc(x.key)}">＋ Брак не с полки</button>
        <button type="button" class="btn btn--ghost btn--sm" data-act="skdefgo" data-m="back" data-k="${esc(x.key)}"${x.def > 0 ? "" : " disabled"}>${back}</button>
      </div>
      <p class="note">«С полки» — штуки снимаются с остатка. «Не с полки» — пришла бракованной или вернулась из заказа: остаток не меняется.${vit ? " Брак Витали виден ему в таблице остатков." : " Не от Витали — Витале не показывается."}</p>
    </div>`;
  }
  async function skDefApply(t) {
    const k = t.dataset.k, m = t.dataset.m, x = S.stock?.byKey?.get(k); if (!x) return;
    if (S.skDirty.has(k)) return toast("Сначала сохраните остаток этой позиции");
    const box = $app.querySelector(`[data-skdefbox="${CSS.escape(k)}"]`);
    const note = String(box?.querySelector("[data-skdefnote]")?.value || "").trim();
    // Сколько штук (v48): владелец — «вводить количество и описание неисправности».
    const n = Math.floor(+String(box?.querySelector("[data-skdefq]")?.value || "1").replace(",", ".")) || 0;
    if (n < 1) return toast("Сколько штук? Впишите число от 1");
    if (m === "shelf" && n > (x.qty || 0)) return toast(`${x.qty > 0 ? `На полке только ${x.qty} шт` : "На полке этой запчасти нет"} — если она не с полки, нажмите «＋ Брак не с полки»`, null, true);
    if (m === "back" && n > (x.def || 0)) return toast(`В браке только ${x.def || 0} шт`);
    const num = (note.match(/(?:№|#|заказ\S*\s*)(\d{3,6})/i) || note.match(/^(\d{4,6})$/) || [])[1] || "";
    const vit = isVitalya(x.src);
    const op = m === "shelf" ? { key: k, d: -n, dd: n, note: "🚫 Брак с полки" + (note ? ` (${note})` : "") }
      // Номер заказа пишем в колонку «Заказ №» только когда остаток не трогаем: иначе −1 на полке
      // посчиталось бы списанием в этот заказ (skWrittenOff).
      : m === "add" ? { key: k, dd: n, order: num, note: "🚫 Брак не с полки" + (note ? ` (${note})` : "") }
      : { key: k, dd: -n, note: (vit ? "↩ Брак отдан Витале" : isDonor(x.src) ? "🗑 Брак выброшен" : "↩ Брак возвращён поставщику") + (note ? ` (${note})` : "") };
    t.disabled = true;
    try {
      const res = await stockApply([op]);
      if (res.done.length) { S.skDef = null; toast(m === "back" ? `${vit ? "Отдано Витале" : "Списано из брака"} ✓ Брак: ${res.done[0].dTo} шт` : `🚫 В браке: ${res.done[0].dTo} шт${m === "shelf" ? " · снято с полки" : ""}${vit ? " · Витале видно в таблице в течение 10 минут" : ""}`, null, true); }
      else toast("Не записано: " + (res.skipped[0]?.why || "нечего менять"), null, true);
    } catch (e) { toast(e.message, null, true); }
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }
  // ── своя цена продажи (v52, 05.10.2026) ─────────────────────────────────────────────
  // Владелец: «кроме автоцены дай мне возможность проставить в оболочке свою цену продажи». У позиций
  // Витали цена продажи — формула (закупка + наценка тира, округление до 50). Своя цена пишется в S
  // «Своя цена ₽»: формула H берёт её вместо авто, «Итого клиенту» и витрина сайта/бота — от H (на сайте —
  // после ночного обновления витрины). Пустая S — снова авто. У своих позиций цена и так ручная — H их листа.
  function skAuto(cost, markup) { return cost != null && markup != null && markup !== "" ? Math.ceil((cost + Number(markup)) / SK_STEP) * SK_STEP : null; }
  // Панель позиции (v52 цена → v58 + «Оплачено» и комментарий). Владелец, 09.10.2026: «комментарии для склада
  // запчастей: если запчасти от Витали уже оплачены — сколько оплачено, и тогда Виталя не видит их на
  // остатках; и другие комментарии». Оплачено: T листа Витали / N своих позиций (только у Виталиных);
  // комментарий: O «Заметка» / G своих — Витале не уходит.
  const skPaidable = x => !x.own || isVitalya(x.src);
  function skPriceHtml(x) {
    const vit = !x.own, cur = vit ? x.ownPrice : x.price, pay = skPaidable(x);
    return `<div class="sk-def sk-pr" data-skprbox="${esc(x.key)}">
      <div class="sk-def__top"><label class="sk-def__n">Закупочная цена, ₽<input data-skcost value="${esc(x.cost ?? "")}" placeholder="Можно 0" inputmode="decimal" autocomplete="off"></label><label class="sk-def__n">Цена продажи, ₽<input data-skpr value="${esc(cur ?? "")}" placeholder="${esc(x.auto ?? "")}" inputmode="numeric" autocomplete="off"></label>
      ${pay ? `<label class="sk-def__n">Оплачено, шт<input data-skpaid value="${x.paid || ""}" placeholder="0" inputmode="numeric" autocomplete="off"></label>` : ""}</div>
      <input class="sk-def__note" data-sknote value="${esc(x.note || "")}" placeholder="Комментарий к позиции (Витале не виден)" autocomplete="off">
      <div class="row"><button type="button" class="btn btn--sm" data-act="skprgo" data-k="${esc(x.key)}">Сохранить</button>${vit && x.ownPrice ? `<button type="button" class="btn btn--ghost btn--sm" data-act="skprauto" data-k="${esc(x.key)}">Вернуть авто-цену${x.auto != null ? " — " + money(x.auto) : ""}</button>` : ""}<button type="button" class="linkbtn" data-act="skprclose">отмена</button></div>
      <p class="note">${vit ? `Изменение закупки пересчитывает авто-цену; своя цена продажи остаётся прежней. Ручная закупка сохраняется при обновлении прайса. Авто-цена — закупка ${x.cost != null ? money(x.cost) : "?"} + наценка тира${x.auto != null ? ` = <b>${money(x.auto)}</b>` : " (не задана)"}; своя заменяет её в таблице сразу, на сайте и в боте — после ночного обновления витрины.` : "Своя позиция: цена продажи — из листа «Склад — свои позиции»."}${pay ? ` Оплачено: сколько из ${x.qty || 0} шт на полке уже оплачено Витале — в его таблице остатков будет ${Math.max(0, (x.qty || 0) - (x.paid || 0))} шт; при списании в заказ первыми уходят неоплаченные.` : ""}</p>
    </div>`;
  }
  async function skPriceApply(t, reset) {
    const k = t.dataset.k, x = S.stock?.byKey?.get(k); if (!x) return;
    const box = $app.querySelector(`[data-skprbox="${CSS.escape(k)}"]`), inp = sel => box?.querySelector(sel);
    const cost = skCostValue(inp("[data-skcost]")?.value ?? x.cost);
    if (cost != null && !Number.isFinite(cost) || cost == null && x.cost != null) return toast("Закупка — числом не меньше 0, например 1 250,50");
    const costCh = cost !== (x.cost ?? null), oldCost = x.cost;
    const raw = String(inp("[data-skpr]")?.value || "").replace(/[\s₽]/g, "").replace(",", ".");
    const n = reset || raw === "" ? null : Math.round(+raw);
    if (n != null && !(Number.isFinite(n) && n > 0)) return toast("Цена — числом, например 9500");
    const priceNow = x.own ? x.price ?? null : x.ownPrice ?? null, priceCh = (n ?? null) !== priceNow;
    if (priceCh && n == null && x.own) return toast("У своей позиции авто-цены нет — впишите цену");
    const paidEl = inp("[data-skpaid]"), paid = paidEl ? Math.max(0, Math.floor(+String(paidEl.value || "0").replace(",", ".")) || 0) : x.paid || 0;
    if (paid > (x.qty || 0)) return toast(`Оплачено не больше, чем на полке: ${x.qty || 0} шт`);
    const note = String(inp("[data-sknote]")?.value ?? x.note ?? "").trim();
    const paidCh = paid !== (x.paid || 0), noteCh = note !== (x.note || "");
    if (!costCh && !priceCh && !paidCh && !noteCh) { S.skPrice = null; const y = window.scrollY; render(); window.scrollTo(0, y); return; }
    if (priceCh && n != null && cost != null && n < cost && !confirm(`Цена ${money(n)} ниже закупки ${money(cost)}. Сохранить?`)) return;
    t.disabled = true;
    let warning = "";
    try {
      let live = null;
      if (!DEMO) {
        // Resolve the stable key again; nightly import can reorder rows.
        const [sh, kc, pc, paidc, notec] = x.own ? [CFG.stock.own, "L", "H", SK_PAIDCOL.own, "G"] : [CFG.stock.sheet, "Q", "S", SK_PAIDCOL.vit, "O"];
        const g = await api(`/values/${encodeURIComponent(`'${sh}'!${kc}2:${kc}`)}?valueRenderOption=UNFORMATTED_VALUE`);
        const i = (g.values || []).findIndex(v => String(v?.[0] ?? "").trim() === k);
        if (i < 0) throw new Error("позиции нет в листе — обновите склад");
        const row = i + 2, data = [];
        if (costCh) {
          data.push({ range: `'${sh}'!F${row}`, values: [[cost]] });
          if (!x.own) data.push({ range: `'${sh}'!U${row}`, values: [[cost]] });
        }
        if (priceCh) data.push({ range: `'${sh}'!${pc}${row}`, values: [[n ?? ""]] });
        if (paidCh) data.push({ range: `'${sh}'!${paidc}${row}`, values: [[paid || ""]] });
        if (noteCh) data.push({ range: `'${sh}'!${notec}${row}`, values: [[note]] });
        await api("/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data }) });
        if (!x.own && costCh) {
          try {
            const reread = await api(`/values/${encodeURIComponent(`'${sh}'!F${row}:H${row}`)}?valueRenderOption=UNFORMATTED_VALUE`);
            const v = reread.values?.[0];
            if (toNum(v?.[0]) !== cost) throw new Error("закупка уже изменилась");
            live = { cost, markup: toNum(v[1]), price: toNum(v[2]) };
          } catch { warning = "Цена сохранена; обновите склад для проверки авто-цены"; }
        }
        const logs = [];
        if (costCh) logs.push([mskStamp().slice(0, 16), k, x.node, x.model, x.variant, x.color || "", "", "", S.email || "", `Закупка: ${oldCost == null ? "не задана" : oldCost} → ${cost} ₽`, x.src || "", ""]);
        if (paidCh) logs.push([mskStamp().slice(0, 16), k, x.node, x.model, x.variant, x.color || "", "", "", S.email || "", `💳 Оплачено${isVitalya(x.src) ? " Витале" : ""}: ${x.paid || 0} → ${paid} шт`, x.src || "", ""]);
        if (logs.length) try { await skLog(logs); S.stock.ledger.push(...logs.map(skLedgerRow)); }
        catch { warning += (warning ? " · " : "") + "Изменения сохранены, но запись истории не удалась"; }
      }
      if (costCh) {
        x.cost = cost;
        if (!x.own) {
          x.ownCost = cost;
          x.markup = live ? live.markup : DEMO ? x.markup : null;
          x.auto = skAuto(cost, x.markup);
          x.price = live ? live.price : x.ownPrice ?? x.auto;
        }
      }
      if (priceCh) { if (x.own) x.price = n; else { x.ownPrice = n; x.price = n ?? x.auto; } }
      if (paidCh) x.paid = paid;
      if (noteCh) x.note = note;
      S.skPrice = null;
      toast([costCh && `закупка ${money(cost)}`, priceCh && (n == null ? `цена снова авто: ${x.auto != null ? money(x.auto) : "по наценке"}` : `своя цена ${money(n)}`),
        paidCh && `оплачено ${paid} шт — Витале видно ${Math.max(0, (x.qty || 0) - paid)} шт (обновится в течение 10 минут)`, noteCh && (note ? "комментарий сохранён" : "комментарий убран"), warning]
        .filter(Boolean).join(" · ").replace(/^./, c => c.toUpperCase()), null, true);
    } catch (e) { toast("Не записано: " + e.message, null, true); }
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }
  // ── брак на возврат поставщику (v48, 05.10.2026) ────────────────────────────────────
  // Владелец: «выделять позиции и нажимать „отправить поставщику“; после отправки брак с места
  // списывается со склада, но остаётся в истории». В режиме «🚫 Брак» у позиций с браком — галочка
  // и сколько штук отдаём; кнопка пишет «− брак» строкой журнала на каждую позицию (журнал и есть
  // история — блок «История брака» внизу) и собирает текст для поставщика: что и с какой
  // неисправностью. Сам текст никому не уходит — его копируют и отправляют поставщику руками.
  function skPickHtml(x) {
    if (!S.sk.bad || !(x.def > 0)) return "";
    const on = S.skSend.has(x.key), q = on ? S.skSend.get(x.key) : x.def;
    return `<label class="sk-pick"><input type="checkbox" data-act="skbsel" data-k="${esc(x.key)}"${on ? " checked" : ""}> на возврат</label>${on && x.def > 1 ? `<label class="sk-pick__n"><input data-skbq="${esc(x.key)}" value="${q}" inputmode="numeric" autocomplete="off"> из ${x.def} шт</label>` : ""}`;
  }
  // Неисправности позиции — из журнала: описания в скобках у последних записей «+ брак».
  function skDefects(key) {
    const out = [];
    for (const l of [...(S.stock?.ledger || [])].reverse()) {
      if (l.key !== key || !(l.dd > 0)) continue;
      const d = (l.note.match(/^🚫[^(]*\((.*)\)(?=:|$)/) || [])[1];
      if (d && !out.includes(d.trim())) out.push(d.trim());
      if (out.length >= 3) break;
    }
    return out;
  }
  const skSendSel = () => [...S.skSend].map(([k, n]) => ({ x: S.stock?.byKey?.get(k), n })).filter(o => o.x && o.x.def > 0).map(o => ({ x: o.x, n: Math.min(o.n, o.x.def) }));
  const skSendWord = sel => `${sel.length} поз. · ${sel.reduce((a, o) => a + o.n, 0)} шт`;
  function skSendLabel() { const b = $app.querySelector('[data-act="sksend"]'), sel = skSendSel(); if (b) b.textContent = `📦 Отправить поставщику${sel.length ? ` (${skSendWord(sel)})` : ""}`; }
  function skSendHtml() {
    if (S.skSent) return `<section class="block sk-send"><h3>✓ Брак списан — текст для поставщика</h3>
      <textarea class="sk-send__text" data-sksenttext readonly rows="${Math.min(14, S.skSent.split("\n").length + 1)}">${esc(S.skSent)}</textarea>
      <div class="row"><button type="button" class="btn btn--sm" data-act="skcopy">📋 Скопировать</button><button type="button" class="btn btn--ghost btn--sm" data-act="sksentclose">Готово</button></div></section>`;
    const all = S.stock.rows.filter(x => x.def > 0), sel = skSendSel();
    if (!all.length) return "";
    return `<section class="block sk-send"><h3>Брак на возврат поставщику</h3>
      <p class="note">Отметьте позиции галочкой «на возврат», при необходимости поправьте количество и нажмите «Отправить поставщику». Брак спишется со склада, запись останется в истории ниже и в листе «${esc(CFG.stock.ledger)}».</p>
      <div class="row"><button type="button" class="btn btn--ghost btn--sm" data-act="skball">${all.every(x => S.skSend.has(x.key)) ? "Снять все" : `Отметить все (${all.length})`}</button><button type="button" class="btn btn--sm" data-act="sksend"${sel.length ? "" : " disabled"}>📦 Отправить поставщику${sel.length ? ` (${skSendWord(sel)})` : ""}</button></div></section>`;
  }
  async function skSendApply(t) {
    const sel = skSendSel(); if (!sel.length) return toast("Отметьте позиции галочкой «на возврат»");
    const who = o => isVitalya(o.x.src) ? "Виталя" : isDonor(o.x.src) ? "донор" : (o.x.src || "поставщик");
    const groups = new Map(); for (const o of sel) { const g = who(o); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(o); }
    const list = [...groups].map(([g, os]) => `${g}:\n` + os.map(o => `  • ${skShort(o.x)} · ${o.x.model} — ${o.n} шт`).join("\n")).join("\n");
    if (!confirm(`Списать брак как отправленный поставщику?\n\n${list}\n\nЗапись останется в истории.`)) return;
    const ops = sel.map(o => { const def = skDefects(o.x.key).join("; ");
      return { key: o.x.key, dd: -o.n, note: (isVitalya(o.x.src) ? "📦 Брак отправлен Витале" : isDonor(o.x.src) ? "🗑 Брак с донора выброшен" : `📦 Брак отправлен поставщику (${o.x.src || "?"})`) + (def ? ` — ${def}` : "") }; });
    t.disabled = true;
    try {
      const res = await stockApply(ops);
      const ok = new Set(res.done.map(d => d.op.key)), sent = sel.filter(o => ok.has(o.x.key));
      for (const o of sent) S.skSend.delete(o.x.key);
      if (sent.length) {
        const day = mskStamp().slice(0, 10), lines = [];
        for (const [g, os] of groups) {
          const mine = os.filter(o => ok.has(o.x.key)); if (!mine.length || g === "донор") continue;
          lines.push(`Брак на возврат — IRON SERVICE, ${day}${groups.size > 1 ? ` (${g})` : ""}`);
          mine.forEach((o, i) => { const def = skDefects(o.x.key); lines.push(`${i + 1}. ${cap(o.x.node)} ${o.x.model} ${o.x.variant}${o.x.color ? ", " + o.x.color : ""} — ${o.n} шт${def.length ? `. Неисправность: ${def.join("; ")}` : ""}`); });
          lines.push(`Итого: ${mine.reduce((a, o) => a + o.n, 0)} шт`, "");
        }
        S.skSent = lines.join("\n").trim() || null;
      }
      toast(`📦 Списано из брака: ${sent.length} поз.${res.skipped.length ? ` · не записано: ${res.skipped.length} — ${res.skipped[0].why}` : ""}${sent.some(o => isVitalya(o.x.src)) ? " · у Витали в таблице — в течение 10 минут" : ""}`, null, true);
    } catch (e) { toast(e.message, null, true); }
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }
  // История брака — строки журнала с «± Брак», новые сверху.
  function skHistHtml() {
    const rows = (S.stock?.ledger || []).filter(l => l.dd).slice(-40).reverse();
    if (!rows.length) return "";
    return `<section class="block sk-hist"><h3>История брака</h3>${rows.map(l => { const x = S.stock.byKey?.get(l.key) || l;
      return `<div class="sk-hist__row"><span class="sk-hist__ts">${esc(l.ts.slice(0, 16))}</span><b class="${l.dd > 0 ? "is-plus" : "is-minus"}">${l.dd > 0 ? "+" : "−"}${Math.abs(l.dd)}</b><span class="sk-hist__what">${esc(cap(x.node) + " " + x.model + " " + x.variant)}${l.order ? ` · №${esc(l.order)}` : ""}<small>${esc(l.note)}</small></span></div>`; }).join("")}</section>`;
  }
  // Кнопка «＋ Добавить запчасть» под разделом модели — или сама форма, если нажата здесь.
  const skAt = (node, model) => node + "|" + model;
  const skAddSlot = (node, model) => S.skAdd?.at === skAt(node, model) ? skAddHtml()
    : `<button type="button" class="sk-addbtn" data-act="skadd" data-node="${esc(node)}" data-model="${esc(model)}">＋ Добавить запчасть: ${esc(cap(node))} · ${esc(model)}</button>`;
  function renderStock() {
    if (!S.stock?.rows && !S.stock?.error && !S.stock?.wait) loadStock().then(() => { if (location.hash === "#/sklad") renderStock(); });
    const sheetUrl = gid => `https://docs.google.com/spreadsheets/d/${CFG.sheetId}/edit#gid=${gid}`;
    const head = `<div class="card-head" style="margin-top:12px"><a class="iconbtn" href="#" aria-label="Назад">←</a><h1>Склад</h1><span class="head-meta">Виталя и свои запчасти</span>
      <span class="sk-links">${CFG.stock.publicUrl ? `<a class="btn btn--ghost btn--sm" href="${esc(CFG.stock.publicUrl)}" target="_blank" rel="noopener">Таблица для Витали ↗</a>` : ""}${DEMO ? "" : `<a class="btn btn--ghost btn--sm" href="${sheetUrl(CFG.stock.gid)}" target="_blank" rel="noopener">Лист Витали ↗</a>${CFG.stock.ownGid != null ? `<a class="btn btn--ghost btn--sm" href="${sheetUrl(CFG.stock.ownGid)}" target="_blank" rel="noopener">Свои позиции ↗</a>` : ""}`}</span></div>`;
    if (!S.stock?.rows) {
      renderShell(head + (S.stock?.error ? `<div class="empty">Склад не загрузился: ${esc(S.stock.error)}<div class="row" style="justify-content:center"><button class="btn" data-act="skreload">Попробовать ещё раз</button></div></div>` : `<div class="spinner">Загружаю склад…</div>`), { search: false });
      return;
    }
    const f = S.sk, all = S.stock.rows, inStock = all.filter(x => x.qty > 0);
    const pcs = inStock.reduce((a, x) => a + x.qty, 0), sum = inStock.reduce((a, x) => a + x.qty * (x.cost || 0), 0);
    const ownN = inStock.filter(x => !isVitalya(x.src)).length, badN = all.reduce((a, x) => a + (x.def || 0), 0), paidN = all.reduce((a, x) => a + (x.paid || 0), 0);
    const by = (rows, fn) => { const m = new Map(); for (const x of rows) { const k = fn(x); m.set(k, (m.get(k) || 0) + 1); } return m; };
    const gC = by(skFilter({ grp: 1, node: 1 }), x => skGroup(x.node));
    // Вкладки и узлы — по всему складу; в режиме «Брак» с «Только брак» — только где брак есть.
    const pool = f.bad && f.badOnly ? all.filter(x => x.def > 0) : all;
    const groups = [...new Set([...SK_GROUPS.map(g => g[0]), ...pool.map(x => skGroup(x.node))])].filter(g => pool.some(x => skGroup(x.node) === g));
    let body = `<div class="sk-sum">${f.bad ? `🚫 В браке: <b>${badN}</b> шт${badN ? ` · <b>${all.filter(x => x.def > 0).length}</b> поз.` : ""}` : `На полке: <b>${inStock.length}</b> поз. · <b>${pcs}</b> шт${sum ? ` · закупка на <b>${money(sum)}</b>` : ""}${ownN ? ` · не от Витали: <b>${ownN}</b> поз.` : ""}${paidN ? ` · 💳 оплачено: <b>${paidN}</b> шт` : ""}${badN ? ` · <button type="button" class="linkbtn sk-sumbad" data-act="skbad" data-only="1">🚫 брак: <b>${badN}</b> шт</button>` : ""}`}</div>
      <input class="search sk-q" type="search" data-act="sksearch" value="${esc(f.q)}" placeholder="Модель, деталь, качество, цвет — например «13 про акб»" autocomplete="off">
      <nav class="tabs"><button class="tab" data-act="skgrp" data-v="" aria-pressed="${!f.grp}">Все</button>${groups.map(g => `<button class="tab" data-act="skgrp" data-v="${esc(g)}" aria-pressed="${f.grp === g}">${esc(g)}<small>${gC.get(g) || 0}</small></button>`).join("")}</nav>`;
    // v160 (30.12.2026, владелец): «удобнее выбирать категорию и в ней подкатегорию, а то сразу
    // глаза разбегаются». Видна только следующая ступень выбора; пройденный путь — хлебные крошки
    // со сбросом каждого шага. Качество/вариант/поставщик — под кнопкой «Ещё фильтры».
    const path = [];
    if (f.grp) path.push(`<button type="button" class="sk-path__chip" data-act="skgrp" data-v="" title="Сбросить категорию">${esc(f.grp)}<span>✕</span></button>`);
    if (f.node) path.push(`<button type="button" class="sk-path__chip" data-act="sknode" data-v="" title="Сбросить узел">${esc(cap(f.node))}<span>✕</span></button>`);
    if (f.ser) path.push(`<button type="button" class="sk-path__chip" data-act="skser" data-v="" title="Сбросить модель">${esc(f.ser)}<span>✕</span></button>`);
    if (f.mac) path.push(`<button type="button" class="sk-path__chip" data-act="skmac" data-v="" title="Сбросить поколение">${esc(skMacLabel(f.mac))}<span>✕</span></button>`);
    if (path.length) body += `<div class="sk-path">${path.join('<span class="sk-path__sep">›</span>')}<button type="button" class="linkbtn sk-path__reset" data-act="skreset">✕ сбросить</button></div>`;
    const grpNodes = f.grp ? [...new Set(pool.filter(x => skGroup(x.node) === f.grp).map(x => x.node))].sort((a, b) => skNodeRank(a) - skNodeRank(b)) : [];
    const sC = by(skFilter({ ser: 1, mac: 1 }), x => skSeries(x.model));
    const series = [...sC.keys()].concat(f.ser && !sC.has(f.ser) ? [f.ser] : []).sort((a, b) => skSerRank(a) - skSerRank(b));
    if (f.grp && grpNodes.length > 1 && !f.node) {
      const nC = by(skFilter({ node: 1 }), x => x.node);
      body += `<div class="tchips sk-chips"><span class="sk-chips__label">Узел</span>${grpNodes.map(n => `<button type="button" class="tchip" data-act="sknode" data-v="${esc(n)}">${esc(cap(n))} <small>${nC.get(n) || 0}</small></button>`).join("")}</div>`;
    } else if (!f.ser && series.length > 1) {
      body += `<div class="tchips sk-chips"><span class="sk-chips__label">Модель</span>${series.map(s => `<button type="button" class="tchip" data-act="skser" data-v="${esc(s)}">${esc(s)} <small>${sC.get(s) || 0}</small></button>`).join("")}</div>`;
    } else if (/^MacBook/.test(f.ser) && !f.mac) {
      // Поколения MacBook — внутри линейки (v159). Позиция с несколькими номерами попадает
      // в каждую подходящую кнопку: «A2681 / A3113 / A3240» видна и под M2, и под M3, и под M4.
      const mC = new Map();
      for (const x of skFilter({ mac: 1 })) for (const mm of macModelsOf(x.model)) mC.set(mm, (mC.get(mm) || 0) + 1);
      const macs = [...mC.keys()].sort((a, b) => skMacRank(a) - skMacRank(b));
      if (macs.length) body += `<div class="tchips sk-chips"><span class="sk-chips__label">Поколение</span>${macs.map(mm => `<button type="button" class="tchip" data-act="skmac" data-v="${esc(mm)}">${esc(skMacLabel(mm))} <small>${mC.get(mm) || 0}</small></button>`).join("")}</div>`;
    }
    const list0 = skFilter();
    const moreOn = [f.cls, f.tier, f.src].filter(Boolean).length;
    body += `${skActiveHtml(list0)}
      <div class="row sk-opts">${f.bad ? `<button type="button" class="btn btn--toggle btn--sm sk-badmode" data-act="skbadonly" aria-pressed="${!!f.badOnly}">${f.badOnly ? "✓ " : ""}Только брак${badN ? ` (${badN} шт)` : ""}</button>` : `<button type="button" class="btn btn--toggle btn--sm" data-act="skonly" aria-pressed="${skOnly()}">${skOnly() ? "✓ " : ""}Только в наличии</button>`}<button type="button" class="btn btn--toggle btn--sm sk-badmode" data-act="skbad" aria-pressed="${!!f.bad}">${f.bad ? "✓ " : ""}🚫 Брак${badN ? ` (${badN} шт)` : ""}</button><button type="button" class="btn btn--toggle btn--sm" data-act="skmore" aria-pressed="${!!f.more}">${f.more ? "▴" : "▾"} Ещё фильтры${moreOn ? ` · ${moreOn}` : ""}</button><button type="button" class="btn btn--ghost btn--sm" data-act="skadd" data-node="${esc(f.node || "")}" data-model="">＋ Своя запчасть (другая модель)</button>${S.skDirty.size ? `<span class="note">Изменено: <b>${S.skDirty.size}</b> — не забудьте сохранить</span>` : ""}</div>`;
    if (f.more) {
      const cC = by(skFilter({ cls: 1, tier: 1 }), x => skClass(x.tier));
      if (SK_CLASSES.filter(([k]) => cC.get(k)).length > 1 || f.cls)
        body += `<div class="tchips sk-chips"><span class="sk-chips__label">Качество</span><button type="button" class="tchip" data-act="skcls" data-v="" aria-pressed="${!f.cls}">Любое качество</button>${SK_CLASSES.map(([k, t]) => `<button type="button" class="tchip" data-act="skcls" data-v="${k}" aria-pressed="${f.cls === k}">${esc(t)} <small>${cC.get(k) || 0}</small></button>`).join("")}</div>`;
      if (f.grp || f.cls || f.tier) {
        const tC = by(skFilter({ tier: 1 }), x => x.tier);
        const tiers = [...tC.keys()].concat(f.tier && !tC.has(f.tier) ? [f.tier] : []).filter(Boolean).sort((a, b) => skClassRank(a) - skClassRank(b) || (tC.get(b) || 0) - (tC.get(a) || 0));
        if (tiers.length > 1 || f.tier) body += `<div class="tchips sk-chips"><span class="sk-chips__label">Вариант</span><button type="button" class="tchip" data-act="sktier" data-v="" aria-pressed="${!f.tier}">Все варианты</button>${tiers.map(t => `<button type="button" class="tchip" data-act="sktier" data-v="${esc(t)}" aria-pressed="${f.tier === t}">${esc(t)} <small>${tC.get(t) || 0}</small></button>`).join("")}</div>`;
      }
      const oC = by(skFilter({ src: 1 }), x => skSrcKind(x.src));
      if (SK_SRC.filter(([k]) => oC.get(k)).length > 1 || f.src)
        body += `<div class="tchips sk-chips"><span class="sk-chips__label">Поставщик</span><button type="button" class="tchip" data-act="skfrom" data-v="" aria-pressed="${!f.src}">Любой поставщик</button>${SK_SRC.map(([k, t]) => `<button type="button" class="tchip" data-act="skfrom" data-v="${k}" aria-pressed="${f.src === k}">${esc(t)} <small>${oC.get(k) || 0}</small></button>`).join("")}</div>`;
    }
    if (S.skAdd?.at === "top") body += `<section class="block">${skAddHtml()}</section>`;
    if (f.bad) body += skSendHtml();
    // Порядок моделей — как в прайсе Витали; своя позиция встаёт в конец раздела своей модели,
    // а модель, которой у Витали нет, — после его моделей той же серии.
    const ord = x => (x.own ? 1e6 : 0) + x.row, mFirst = new Map();
    for (const x of all) { const k = x.node + "|" + x.model; if (!mFirst.has(k) || ord(x) < mFirst.get(k)) mFirst.set(k, ord(x)); }
    const list = skFilter().sort((a, b) => skGroupRank(skGroup(a.node)) - skGroupRank(skGroup(b.node)) || skNodeRank(a.node) - skNodeRank(b.node) || a.node.localeCompare(b.node)
      || skSerRank(skSeries(a.model)) - skSerRank(skSeries(b.model)) || mFirst.get(a.node + "|" + a.model) - mFirst.get(b.node + "|" + b.model) || ord(a) - ord(b));
    if (!list.length) body += `<div class="empty">${f.bad ? (!f.badOnly ? "Ничего не нашлось" : f.q || f.grp || f.cls || f.tier || f.src || f.ser ? "По этим фильтрам брака нет — «✕ сбросить фильтры» выше." : "Брака нет. Снимите «Только брак», найдите запчасть кнопками и нажмите «± брак».") : skOnly() && !inStock.length ? "На полке пока ничего не отмечено. Снимите «Только в наличии», найдите деталь и поставьте количество — или добавьте свою кнопкой «＋ Своя запчасть»." : skOnly() ? "В наличии ничего не нашлось — снимите «Только в наличии»." : "Ничего не нашлось"}</div>`;
    const shown = list.slice(0, f.limit);
    // Свои позиции модели держатся рядом с Виталиными той же модели: сортировка выше ставит их в конец раздела.
    let node = null, model = null, open = false;
    const close = () => { if (open) body += skAddSlot(node, model) + `</section>`; open = false; };
    for (const x of shown) {
      if (x.node !== node) {
        close();
        const nodeRows = list.filter(y => y.node === x.node), q = nodeRows.reduce((a, y) => a + (f.bad ? y.def || 0 : y.qty), 0);
        body += `<div class="section"><h2>${esc(cap(x.node))}</h2><span>${nodeRows.length} поз.${q ? ` · ${f.bad ? "брак" : "на полке"} ${q} шт` : ""}</span></div>`;
        node = x.node; model = null;
      }
      if (x.model !== model) {
        close();
        const q = list.filter(y => y.node === x.node && y.model === x.model).reduce((a, y) => a + (f.bad ? y.def || 0 : y.qty), 0);
        body += `<section class="block sk-model"><h3 class="h3-row"><span>${esc(x.model)}</span>${q ? `<small class="sk-have${f.bad ? " sk-have--bad" : ""}">${f.bad ? "брак" : "на полке"} ${q} шт</small>` : ""}</h3>`;
        model = x.model; open = true;
      }
      body += skRowHtml(x);
    }
    close();
    if (list.length > shown.length) body += `<button class="more" data-act="skmore">Показать ещё (${list.length - shown.length})</button>`;
    if (f.bad) body += skHistHtml();
    body += `<p class="note">Нажмите «закуп.», чтобы изменить закупочную цену, «прод.» — цену продажи. Ручная закупка сохраняется при обновлении прайса. Изменения остатков пишутся в лист «${esc(CFG.stock.ledger)}». Свои позиции хранятся на листе «${esc(CFG.stock.own)}»; Витале в таблицу уходят только позиции с поставщиком «Виталя», в течение 10 минут. На сайте и в боте остатки Витали обновляются ночью.</p>`;
    renderShell(head + body, { search: false });
    skSaveBar();
  }
  function skSaveBar() {
    const n = S.skDirty.size;
    $app.querySelector(".savebar")?.remove();
    if (S.sk.bad && !n) return; // в режиме «Брак» остатков нет — и полоса «Сохранить остатки» не нужна (v64)
    $app.insertAdjacentHTML("beforeend", `<div class="savebar"><div class="savebar__in">
      <button class="btn btn--ghost" data-act="skdiscard" ${n ? "" : "disabled"}>Отмена</button>
      <button class="btn btn--red" data-act="sksave" ${n ? "" : "disabled"}>${n ? `Сохранить остатки (${n})` : "Изменений нет"}</button></div></div>`);
  }
  function skSet(k, raw, input) {
    const x = S.stock?.byKey?.get(k); if (!x) return;
    const n = String(raw).trim() === "" ? 0 : Math.round(toNum(raw) ?? NaN);
    if (!Number.isFinite(n) || n < 0) return;
    if (n === x.qty) S.skDirty.delete(k); else S.skDirty.set(k, n);
    if (input) input.value = S.skDirty.has(k) ? String(n) : String(x.qty || "");
    $app.querySelector(`[data-skrow="${CSS.escape(k)}"]`)?.classList.toggle("is-dirty", S.skDirty.has(k));
    skSaveBar();
  }
  async function skSave(btn) {
    const ops = [...S.skDirty].map(([key, set]) => ({ key, set, base: S.stock.byKey.get(key)?.qty })).filter(o => o.base != null);
    if (!ops.length) return;
    // v159 (30.12.2026): приход A2337 (+2, 28.12 10:28) был обнулён правкой остатка через 4 минуты
    // (−2, 10:32) — случайное «−/−» или очищенное поле не должны молча снимать всё с полки.
    const zero = ops.filter(o => o.set === 0 && o.base > 0);
    if (zero.length && !confirm(`Обнулить остаток — снять с полки все штуки?\n\n${zero.map(o => { const x = S.stock.byKey.get(o.key); return `• ${x.model} · ${x.variant}: ${o.base} → 0`; }).join("\n")}\n\nЕсли это случайность — нажмите «Отмена».`)) return;
    btn.disabled = true; btn.textContent = "Сохраняю…";
    const y = window.scrollY;
    try {
      const res = await stockApply(ops);
      for (const o of ops) if (!res.skipped.some(s => s.op === o)) S.skDirty.delete(o.key);
      if (res.skipped.length) {
        await loadStock(true);
        toast(`Записано ${res.done.length}, не записано ${res.skipped.length}: ${res.skipped[0].why}. Проверьте и сохраните ещё раз.`, null, true);
      } else toast(DEMO ? "Сохранено (демо — в таблицу не пишется)" : `Остатки сохранены ✓ ${res.done.length} поз.`, null, true);
    } catch (e) { toast(e.message, null, true); }
    renderStock(); window.scrollTo(0, y);
  }
  // Клики склада: и на экране «Склад», и в карточке заказа. true — клик обработан.
  async function stockClick(act, t) {
    const rerender = () => { const y = window.scrollY; render(); window.scrollTo(0, y); };
    // Фильтры режима «Брак» не запоминаются на устройстве — там остаются фильтры обычного склада.
    const prefs = () => { if (!S.sk.bad) store.set("crm.sk", { grp: S.sk.grp, node: S.sk.node, ser: S.sk.ser, cls: S.sk.cls, tier: S.sk.tier, src: S.sk.src, mac: S.sk.mac, only: S.sk.only }); };
    const SK_FKEYS = ["grp", "node", "ser", "cls", "tier", "src", "mac", "q"];
    if (act === "skgrp") { S.sk.grp = t.dataset.v; S.sk.node = ""; S.sk.tier = ""; S.sk.mac = ""; S.sk.ser = ""; S.sk.limit = 150; prefs(); rerender(); }
    else if (act === "sknode") { S.sk.node = t.dataset.v; S.sk.tier = ""; S.sk.mac = ""; S.sk.ser = ""; S.sk.limit = 150; prefs(); rerender(); }
    else if (act === "skcls") { S.sk.cls = t.dataset.v; S.sk.tier = ""; S.sk.limit = 150; prefs(); rerender(); }
    else if (act === "sktier") { S.sk.tier = t.dataset.v; S.sk.limit = 150; prefs(); rerender(); }
    else if (act === "skfrom") { S.sk.src = t.dataset.v; S.sk.limit = 150; prefs(); rerender(); }
    else if (act === "skser") { S.sk.ser = t.dataset.v; S.sk.mac = ""; S.sk.limit = 150; prefs(); rerender(); }
    else if (act === "skmac") { S.sk.mac = t.dataset.v; S.sk.limit = 150; prefs(); rerender(); }
    else if (act === "skmore") { S.sk.more = !S.sk.more; rerender(); }
    else if (act === "skonly") { S.sk.only = !skOnly(); S.sk.limit = 150; prefs(); rerender(); }
    else if (act === "skbad") {
      // Вход из сводки «🚫 брак: N шт» (data-only) — сразу «Только брак», кнопкой режима — весь склад.
      if (!S.sk.bad) { S.skNormalF = Object.fromEntries(SK_FKEYS.map(k => [k, S.sk[k]])); for (const k of SK_FKEYS) S.sk[k] = ""; S.sk.bad = true; S.sk.badOnly = !!t.dataset.only; }
      else { S.sk.bad = false; Object.assign(S.sk, S.skNormalF || {}); S.skNormalF = null; }
      S.sk.limit = 150; S.skDef = null; rerender();
    }
    else if (act === "skbadonly") { S.sk.badOnly = !S.sk.badOnly; S.sk.limit = 150; S.skDef = null; rerender(); }
    else if (act === "skdef") { S.skDef = S.skDef === t.dataset.k ? null : t.dataset.k; rerender(); $app.querySelector("[data-skdefnote]")?.focus({ preventScroll: true }); }
    else if (act === "skdefgo") skDefApply(t);
    else if (act === "skprice") { S.skPrice = S.skPrice === t.dataset.k ? null : t.dataset.k; rerender(); const i = $app.querySelector(t.dataset.focus === "cost" ? "[data-skcost]" : "[data-skpr]"); if (i) { i.focus({ preventScroll: true }); i.select(); } }
    else if (act === "skprgo" || act === "skprauto") skPriceApply(t, act === "skprauto");
    else if (act === "skprclose") { S.skPrice = null; rerender(); }
    else if (act === "skbsel") { const x = S.stock?.byKey?.get(t.dataset.k); if (S.skSend.has(t.dataset.k)) S.skSend.delete(t.dataset.k); else if (x?.def > 0) S.skSend.set(t.dataset.k, x.def); rerender(); }
    else if (act === "skball") { const all = S.stock.rows.filter(x => x.def > 0); if (all.every(x => S.skSend.has(x.key))) S.skSend.clear(); else for (const x of all) if (!S.skSend.has(x.key)) S.skSend.set(x.key, x.def); rerender(); }
    else if (act === "sksend") skSendApply(t);
    else if (act === "skcopy") { const ta = $app.querySelector("[data-sksenttext]"); try { await navigator.clipboard.writeText(ta.value); toast("Скопировано ✓"); } catch { ta.select(); document.execCommand("copy"); toast("Скопировано ✓"); } }
    else if (act === "sksentclose") { S.skSent = null; rerender(); }
    else if (act === "skmore") { S.sk.limit += 150; rerender(); }
    else if (act === "skreset") { Object.assign(S.sk, { grp: "", node: "", ser: "", cls: "", tier: "", src: "", mac: "", q: "", more: false, limit: 150 }); prefs(); rerender(); }
    else if (act === "skreload") { await loadStock(true); rerender(); }
    else if (act === "skstep") {
      const k = t.dataset.k, x = S.stock?.byKey?.get(k); if (!x) return true;
      const cur = S.skDirty.has(k) ? S.skDirty.get(k) : x.qty;
      skSet(k, Math.max(0, cur + +t.dataset.d), $app.querySelector(`[data-skq="${CSS.escape(k)}"]`));
    }
    else if (act === "sksave") skSave(t);
    else if (act === "skdiscard") { S.skDirty.clear(); rerender(); }
    else if (act === "skadd" || act === "skedit") {
      // Форма открывается на месте нажатия: под разделом модели или сверху («другая модель»).
      if (act === "skedit") {
        const x = S.stock?.byKey?.get(t.dataset.k); if (!x) return true;
        S.skAdd = { at: skAt(x.node, x.model), edit: x.key, lockModel: true, f: { node: x.node, model: x.model, variant: x.variant, color: x.color, src: x.src, cost: x.cost ?? "", price: x.price ?? "", note: x.note || "" } };
      } else {
        const model = t.dataset.model || "", node = t.dataset.node || "";
        // «Свой вариант для Витали» под его разделом, но поставщика человек меняет сам.
        S.skAdd = { at: model ? skAt(node, model) : "top", lockModel: !!model, f: { node, model, variant: "", color: "", src: model ? CFG.stock.supplier : "", cost: "", price: "", qty: "1", note: "" } };
      }
      rerender();
      document.getElementById("sk-add")?.scrollIntoView({ block: "nearest" });
      $app.querySelector('#sk-add [data-skf="' + (S.skAdd.lockModel ? "variant" : "node") + '"]')?.focus({ preventScroll: true });
    }
    else if (act === "sksrc") { if (S.skAdd) { S.skAdd.f.src = t.dataset.v; rerender(); } }
    else if (act === "skaddcancel") { S.skAdd = null; rerender(); }
    else if (act === "skaddsave") skAddSave(t);
    else if (act === "skbind" || act === "skunbind") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), i = +t.dataset.i;
      if (act === "skbind") { const x = skBind(key, r, i, t.dataset.k); if (x) toast(`📦 Со склада: ${skShort(x)}${skFrom(x)} — спишется при сохранении`); }
      else { const p = partsOf(key, r)[i]; if (p) delete p.stock; }
      rerender();
    }
    else if (act === "skretbad") {
      // Деталь из заказа оказалась неисправной: брак +1, полка не меняется, номер заказа — в журнал.
      const r = S.byNum.get(location.hash.slice(2)), num = r ? String(cell(r, C.num)).trim() : ""; if (!num) return true;
      t.disabled = true;
      try {
        const res = await stockApply([{ key: t.dataset.k, dd: 1, order: num, note: `🚫 Брак из заказа №${num}` }]);
        const x = S.stock?.byKey?.get(t.dataset.k);
        toast(res.done.length ? `🚫 В брак ✓ (всего брака по позиции: ${res.done[0].dTo} шт)${x && isVitalya(x.src) ? " — Витале видно в таблице" : ""}` : "Не записано: " + (res.skipped[0]?.why || "—"), null, true);
      } catch (e) { toast(e.message, null, true); }
      rerender();
    }
    else if (act === "skret" || act === "skretry" || act === "skforget") {
      const r = S.byNum.get(location.hash.slice(2)), num = r ? String(cell(r, C.num)).trim() : ""; if (!num) return true;
      if (act === "skforget") { S.skFailed = null; rerender(); return true; }
      t.disabled = true;
      try {
        if (act === "skretry") { await skWriteOff(num, S.skFailed?.ops || []); toast(S.skFailed ? "Опять не списалось: " + S.skFailed.why : "📦 Списано со склада ✓", null, true); }
        else {
          const res = await stockApply([{ key: t.dataset.k, d: 1, order: num, note: `Возврат из заказа №${num}` }]);
          toast(res.done.length ? "↩ Возвращено на склад ✓" : "Не вернулось: " + (res.skipped[0]?.why || "нечего возвращать"), null, true);
        }
      } catch (e) { toast(e.message, null, true); }
      rerender();
    }
    else return false;
    return true;
  }

  // ── без суммы заказ не закрыть (владелец, 28.09.2026) ────────────────────────
  // «Выполнен» и закрытие продажи/выкупа/обмена — только с суммой. Без суммы можно:
  // отказ от ремонта, ремонт невозможен, без ремонта (в т. ч. «оставили на запчасти»).
  // 0 — это сумма (гарантийный ремонт), пусто — нет. То же правило стоит в таблице
  // (OrderAutofill.js, orderCloseBlocked_): там статус без суммы откатывается.
  const CLOSING = ["выполнен", "продан", "обмен оформлен", "выкуплен", "разобран", "залог выкуплен", "залог не выкуплен"];
  function sumColFor(status, dk) {
    const s = norm(status);
    if (dk === "reminder" || dk === "internal") return null;
    // Залог (v73): «в залоге» — без суммы выдачи нечего сообщать клиенту; «не выкуплен» закрывается выданным (AE),
    // «выкуплен» — суммой выкупа (Q). Так же решает таблица (OrderAutofill.js, orderCloseBlocked_).
    if (dk === "pawn") return s.startsWith("в залоге") || s.startsWith("залог не выкуплен") ? C.buyback : s.startsWith("залог выкуплен") ? C.total : null;
    if (!CLOSING.some(x => s.startsWith(x))) return null;
    return ["buyback", "parts", "tradein"].includes(dk) ? C.buyback : C.total;
  }
  function needSum(status, dk, get) {
    const col = sumColFor(status, dk);
    return col != null && toNum(get(col)) == null ? col : null;
  }
  const NO_SUM_OK = ["отказ от ремонта", "ремонт невозможен", "без ремонта"];
  // Итоговый отчёт — с суммой, кроме отказа и «без ремонта» (там отчёт о том, что ремонта не было).
  function reportNeedsSum(r, get) {
    if (NO_SUM_OK.some(x => norm(get(C.status)).startsWith(x))) return null;
    const dk = dealKey(get(C.type)), col = ["buyback", "parts", "tradein"].includes(dk) ? C.buyback : C.total;
    return toNum(get(col)) == null ? col : null;
  }
  // Подсказать, какую сумму вписать: сообщение и подсветка поля. soft — только подсказка.
  function askSum(col, why, soft) {
    const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), k = key + ":" + C.type;
    const name = labelFor(col, dealKey(S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, C.type) : "")));
    toast(`${why}: впишите «${name}»${soft ? " перед сохранением" : ""}`, null, true);
    const inp = $app.querySelector(`[data-edit="${col}"]`); if (!inp) return;
    inp.closest(".field")?.classList.add("is-need");
    if (!soft) { inp.scrollIntoView({ block: "center", behavior: "smooth" }); inp.focus({ preventScroll: true }); }
  }

  // Просьбы — отдельные заказы; AO хранит бюджет и происхождение, Q/AE всегда остаются деньгами сделки.
  const REM_RULES = globalThis.IRON_REMINDER_RULES;
  const REM_STAGES = ["Ищем / ждём поступления", "Есть вариант", "Сообщили клиенту", "Ждём ответа", "Неактуально / отказ"];
  function remMeta(r) { try { const m = JSON.parse(cell(r, C.reminder) || "null"); return m && typeof m === "object" && !Array.isArray(m) ? m : {}; } catch { return {}; } }
  function remDraft(key, r) { const raw = S.dirty.get(key + ":" + C.reminder); return raw ? remMeta({ cells: { [C.reminder]: raw } }) : r ? remMeta(r) : {}; }
  const blankReminder = () => ({ v: 1, id: crypto.randomUUID(), subject: "", requirements: "", budgetMin: "", budgetMax: "", nextDate: "", owner: S.email || "", targetType: "", parent: "", watch: REM_RULES.watch() });
  function reminderInvalid(m, name, phone) {
    if (!String(name || "").trim() || !phones(phone).length) return "Для напоминания нужны имя и телефон клиента";
    if (!REM_RULES.hasCriteria(m)) return "Выберите нужный товар или опишите пожелания клиента";
    const invalid = REM_RULES.invalid(REM_RULES.watch(m.watch)); if (invalid) return invalid;
    for (const k of ["budgetMin", "budgetMax"]) if (m[k] && !/^\d+(?:[.,]\d{1,2})?$/.test(String(m[k]).trim())) return "Бюджет — положительное число";
    if (m.budgetMin && m.budgetMax && toNum(m.budgetMin) > toNum(m.budgetMax)) return "Бюджет от больше бюджета до";
    return "";
  }
  function reminderOverdue(r) {
    const m = remMeta(r);
    return dealKey(cell(r, C.type)) === "reminder" && !isFinal(cell(r, C.status)) && m.nextDate && m.nextDate < dayISO(0);
  }
  function reminderState(r) {
    const st = norm(cell(r, C.status));
    if (isFinal(st)) return /неактуально|отказ|невозмож|без ремонта|закрыт|не выкуплен/.test(st) ? "closed" : "done";
    if (dealKey(cell(r, C.type)) !== "reminder") return "deal";
    if (reminderOverdue(r)) return "overdue";
    return REM_STAGES.slice(1, 4).some(x => norm(x) === st) ? "wait" : "search";
  }
  function reminderFields(m, follow = false) {
    const field = (k, title, type = "text", area = false) => `<label class="field"><span>${title}</span>${area ? `<textarea data-rem-edit="${k}" ${follow ? 'data-follow="1"' : ""} rows="3">${esc(m[k] || "")}</textarea>` : `<input data-rem-edit="${k}" ${follow ? 'data-follow="1"' : ""} type="${type}" value="${esc(m[k] || "")}" ${k.startsWith("budget") ? 'inputmode="decimal"' : ""}>`}</label>`;
    return reminderClassifiers(m, follow) + field("requirements", "Пожелания клиента: задачи, требования, состояние, модель", "text", true) +
      `<p class="note">Можно оставить пустым, если всё уже задано списками. Предложения получит клиент из этого заказа.</p>` +
      `<details ${m.subject ? 'open' : ''}><summary>Своё название просьбы — необязательно</summary>${field("subject", "Краткое название для списка заказов")}<p class="note">Без названия подпись сформируется автоматически. В сообщение клиенту оно не входит.</p></details>` +
      `<div class="grid2">${field("budgetMin", "Бюджет от, ₽")}${field("budgetMax", "Бюджет до, ₽")}${field("nextDate", "Следующая проверка / контакт", "date")}${field("owner", "Кто ведёт")}</div>` +
      `<label class="field"><span>Предполагаемый тип сделки — можно выбрать позже</span>${selHtml(`data-rem-edit="targetType" ${follow ? 'data-follow="1"' : ""}`, m.targetType || "", ["", ...typeOptions().filter(x => x !== "Напоминание" && !/trade|трейд/i.test(x))])}</label>`;
  }
  function watchPreview(w) {
    const issue=REM_RULES.invalid(w);
    return `<p class="note"><b>Выбранные условия:</b> ${esc(REM_RULES.describe(w))}</p>${issue?`<p class="rem--overdue">${esc(issue)}</p>`:''}`;
  }
  function reminderClassifiers(m, follow) {
    const w = REM_RULES.watch(m.watch), attrs = k => `data-watch-edit="${k}" ${follow ? 'data-follow="1"' : ''}`;
    const sel = (k,label) => `<label class="field"><span>${label}</span>${selHtml(attrs(k), w[k], REM_RULES.options[k].map(([v,t])=>({v,t})))}</label>`;
    const inp = (k,label,type='text',placeholder='') => `<label class="field"><span>${label}</span><input ${attrs(k)} type="${type}" value="${esc(w[k])}"${placeholder?` placeholder="${esc(placeholder)}"`:''}${type==='number'?' min="4" max="99" step="1"':''}></label>`;
    const detail = ['repair','part'].includes(w.kind), manual = ['contact','manual'].includes(w.kind), retail=REM_RULES.retailKind(w.kind), used=REM_RULES.usedBot(w);
    const iphone=retail&&w.category==='iphone',selected=new Set(REM_RULES.versionCodes(w.iphoneVariants));
    const r=!follow&&curKey()!=='new'?S.byNum.get(location.hash.slice(2)):null;
    const stop=r&&(isTrue(S.dirty.get(r.row+':'+C.reminderStop)??cell(r,C.reminderStop))||REM_RULES.stoppedStatus(cell(r,C.status)));
    if (manual) return sel('kind','Что отслеживаем') + '<p class="note">Это обычная просьба без складского поиска и автоматических сообщений. Используйте дату следующего контакта.</p>';
    const source=used?`<p class="note"><b>Источник б/у:</b> раздел «Б/у техника» в боте. Ищем подходящие опубликованные там объявления — отдельно выбирать склад не нужно.</p>`:
      `<div class="grid2">${sel('supply',retail?'Где искать новые товары':'Где искать деталь')}${inp('maxDays',retail?'Максимальный срок поставки новых, дней':'Максимальный срок поставки, дней')}</div>${retail&&w.condition==='any'?'<p class="note">Выбор складов относится к новым товарам. Б/у всегда ищем в разделе бота.</p>':''}`;
    const phones=iphone?`<div class="grid2">${inp('iphoneFrom','Поколение iPhone от','number','14')}${inp('iphoneTo','Поколение iPhone до','number','16')}</div>
      <div class="field"><span>Версии iPhone — можно несколько</span><div class="row" role="group" aria-label="Версии iPhone">${REM_RULES.options.iphoneVersion.map(([v,t])=>`<label class="check"><input type="checkbox" data-watch-edit="iphoneVariants" data-watch-version="${v}" ${follow?'data-follow="1"':''} ${selected.has(v)?'checked':''}><b>${esc(t)}</b></label>`).join('')}</div><small class="note">Например, Plus и Pro Max. Если ничего не отмечено — подойдёт любая версия.</small></div>`:'';
    return `<label class="check"><input type="checkbox" ${attrs('enabled')} ${w.enabled && !stop ? 'checked' : ''}><b>Автоматически искать и сообщать клиенту</b></label>
      <div class="grid2">${sel('kind','Что отслеживаем')}${sel('category','Категория')}${sel('condition',detail?'Состояние детали':'Состояние товара')}</div>${source}${phones}
      ${!iphone?inp('model',detail?'Точная модель / модификация; несколько — через ;':'Модель или серия — необязательно'):''}
      ${detail?`<div class="grid2">${sel('part','Какая деталь')}${sel('quality','Качество детали')}${inp('sku','Артикул / part number — если важен')}</div><p class="note">Бюджет для «с установкой» включает деталь и работу. Совместимость и класс качества обязательны.</p>`:''}
      <details><summary>Дополнительные ограничения и правила уведомления</summary><div class="grid2">${iphone?inp('model','Точные модели — только если диапазона недостаточно','text','Например: iPhone 15 Plus'):''}${sel('event','Когда сообщать')}${sel('policy','Повторные предложения')}${inp('expires','Актуально до','date')}${inp('ramMin','Оперативная память от, ГБ')}${inp('storageMin','Накопитель от, ГБ')}${inp('batteryMin','Состояние аккумулятора от, %')}${inp('chip','Точный чип, например M1 Pro')}${inp('colors','Допустимые цвета через запятую')}${inp('sim','SIM / регион — обязательное условие')}${inp('exclude','Не предлагать (исключения)','text','Например: Intel; розовый')}</div></details>
      <div data-watch-summary="${follow?'follow':'main'}">${watchPreview(w)}</div>
      <p class="note">В пожеланиях можно уточнить условия своими словами. Списки и текст учитываются вместе.</p>`;
  }
  function reminderRuntime(r) {
    if (!r) return '';
    if(isTrue(cell(r,C.reminderStop))||REM_RULES.stoppedStatus(cell(r,C.status)))return '<section class="block"><h3>Автоподбор остановлен</h3><p class="note">Галочка «Стоп» в таблице либо передача этой просьбы в работу запрещают новые уведомления.</p></section>';
    let a; try { a = JSON.parse(cell(r,C.reminderRun)||'null'); } catch { return ''; }
    if (!a) return `<p class="note">Автоподбор: после сохранения запрос попадёт в ближайшую фоновую проверку.</p>`;
    const status = {parsed:'Условия разобраны — ждём подходящий вариант',review:'Нужно уточнить условия',sent:'Клиент уведомлён',paused:'Автоподбор на паузе',error:'Проверка временно недоступна',unknown:'Результат отправки нужно проверить вручную',sending:'Отправка зарегистрирована — ожидается результат'}[a.status] || a.status || 'Ожидает проверки';
    return `<section class="block"><h3>Как система поняла просьбу</h3><b>${esc(status)}</b>${S.dirty.has(r.row+':'+C.reminder)?'<p class="note">После сохранения изменённых условий будет новый разбор.</p>':''}
      ${a.summary?`<p class="rem-text">${esc(a.summary)}</p>`:''}${(a.issues||[]).length?`<p class="rem--overdue">${a.issues.map(esc).join('<br>')}</p>`:''}
      ${a.offer?`<p>${esc(a.offer.name)} · ${esc(money(a.offer.price))}</p>`:''}${a.checkedAt?`<p class="note">Проверено: ${esc(new Date(a.checkedAt).toLocaleString('ru-RU'))}</p>`:''}</section>`;
  }
  function reminderOrigin(r) {
    const m = remDraft(r.row,r); if (!m.id) return "";
    const parent = m.parent && S.byNum.has(m.parent);
    const budget = m.budgetMin && m.budgetMax ? `от ${money(m.budgetMin)} до ${money(m.budgetMax)}` : m.budgetMax ? `до ${money(m.budgetMax)}` : m.budgetMin ? `от ${money(m.budgetMin)}` : "не указан";
    return `<section class="block reminder-origin"><h3>Исходная просьба клиента${m.convertedAt ? " — сохранена" : ""}</h3>
      ${m.parent ? parent ? `<a href="#/${esc(m.parent)}">Из заказа №${esc(m.parent)}</a>` : `<span class="note">Исходный заказ №${esc(m.parent)} удалён или недоступен</span>` : `<span class="note">Без исходного заказа</span>`}
      ${m.convertedAt ? `<p><b>${esc(REM_RULES.title(m))}</b></p>${m.requirements ? `<p class="rem-text">${esc(m.requirements)}</p>` : ""}<p class="note">Бюджет: ${esc(budget)} · согласовано ${esc(ru(parseDate(m.convertedAt)))}</p>` : ""}</section>`;
  }
  function reminderLinks(key, r, isNew) {
    const kids = r ? S.rows.filter(x => remMeta(x).parent === String(cell(r, C.num)).trim()) : [];
    const checked = kids.length || isNew && S.followup;
    return `<section class="block"><h3>🔔 Просьбы клиента</h3>
      ${kids.map(x => `<a class="rem-link rem--${reminderState(x)}" href="#/${esc(cell(x, C.num))}"><span aria-hidden="true">☑</span><span><b>№${esc(cell(x, C.num))} · ${esc(REM_RULES.title(remMeta(x)))}</b><small>${esc(cell(x, C.status))}${reminderOverdue(x) ? ` · просрочен контакт ${esc(remMeta(x).nextDate)}` : ""}</small></span></a>`).join("")}
      ${kids.length ? `<p class="note">Связь сохранена · активных ${kids.filter(x => !isFinal(cell(x,C.status))).length} / всего ${kids.length}</p><button type="button" class="btn btn--ghost btn--sm" data-act="remnew">＋ Ещё напоминание</button>` : `<label class="check"><input type="checkbox" data-act="remnew" ${checked ? "checked" : ""}><b>Создать напоминание</b></label>`}
      ${isNew && S.followup ? reminderFields(S.followup, true) + `<p class="note">Создастся отдельный заказ после сохранения этого. Бюджет не входит в стоимость заказа.</p>` : ""}
    </section>`;
  }
  function reminderCard(key, r, isNew, val, fh) {
    let m = remDraft(key, r);
    if (!m.id) { m = blankReminder(); S.dirty.set(key + ":" + C.reminder, JSON.stringify(m)); }
    return `<div class="card-grid"><div class="col"><section class="block"><h3>Тип сделки</h3><b>🔔 Напоминание</b>${isNew ? `<button type="button" class="btn btn--ghost btn--sm" data-choice="${C.type}" data-value="Ремонт">Выбрать другой тип</button>` : ""}</section>
      <section class="block"><h3>Клиент ${countryFlag(phones(val(C.phone))[0]?.d)}</h3><div class="grid2"><div>${fh(C.name)}${isNew||editable(C.name,r)?`<div class="ac" id="ac-${C.name}"></div>`:""}</div><div>${fh(C.phone)}${isNew||editable(C.phone,r)?`<div class="ac" id="ac-${C.phone}"></div>`:""}</div></div>${r ? msgHtml(r) : ""}</section>
      <section class="block"><h3>Этап напоминания</h3>${r && reminderOverdue(r) ? `<p class="rem--overdue">Просрочен контакт: ${esc(remMeta(r).nextDate)}</p>` : ""}${isNew ? `<b>${esc(REM_STAGES[0])}</b>` : ddHtml(key, C.status, val(C.status) || REM_STAGES[0], REM_STAGES, { allowEmpty: false })}<p class="note">Ручная смена этапа сама по себе не отправляет сообщение. Автоподбор поставит «Сообщили клиенту» после подтверждённой отправки; вручную отмечайте только после связи.</p></section>
      ${!isNew && S.remConverting === key ? `<section class="block"><h3>Клиент согласен — какой тип сделки?</h3>${choiceButtons(key, C.type, "Напоминание", typeOptions().filter(x => x !== "Напоминание" && !/trade|трейд/i.test(x)), () => "type")}<p class="note">Трейд-ин — через галочку в продаже. После выбора заполните конкретное устройство, цену и остальные поля; затем сохраните.</p></section>` : !isNew && !isFinal(val(C.status)) ? `<button type="button" class="btn btn--red" data-act="remconvert">Клиент согласен — оформить сделку</button>` : ""}
      ${r ? `<section class="block">${histHtml(r)}${deleteBox(r)}</section>` : ""}</div><div class="col"><section class="block"><h3>Просьба клиента</h3>${reminderFields(m)}<p class="note">Бюджет — жёсткий предел подбора; для замены включает деталь и работу. Цена сделки записывается отдельно после согласования.</p></section>${reminderRuntime(r)}</div></div>`;
  }
  async function reminderApi(payload) {
    payload = { ...payload, request: { ...payload.request, label: REM_RULES.title(payload.request) } };
    if (DEMO) {
      const hit = S.rows.find(r => remMeta(r).id === payload.request.id); if (hit) return hit;
      const cells = []; cells[C.num] = String(Math.max(0, ...S.rows.map(r => +cell(r,C.num) || 0)) + 1); cells[C.name] = payload.name; cells[C.phone] = payload.phone;
      cells[C.device] = payload.request.label; cells[C.type] = "Напоминание"; cells[C.date] = today(); cells[C.status] = REM_STAGES[0]; cells[C.reminder] = JSON.stringify({ ...payload.request, createdAt: new Date().toISOString() });
      const r = { row: Math.max(1, ...S.rows.map(r => r.row)) + 1, cells }; index(r); S.rows.push(r); S.byNum.set(cells[C.num],r); return r;
    }
    const j = await fetch(CFG.doors[0] + "?action=crm-reminder", { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ token: S.token, ...payload }), signal: AbortSignal.timeout(60000) }).then(r => r.json());
    if (!j.ok) throw new Error(j.error || "дверь не ответила");
    const r = { row: j.row, cells: j.cells }; index(r);
    const old = S.byNum.get(j.num); if (old) S.rows.splice(S.rows.indexOf(old), 1);
    S.rows.push(r); S.byNum.set(j.num, r); S.clients = null;
    if (!j.existing) journal([[j.num, j.row, "Напоминание создано", "", payload.request.label + (payload.request.parent ? " · из заказа №" + payload.request.parent : "")]]);
    return r;
  }
  async function createReminder() {
    if (S.creating) return;
    normalizeCustomerFields("new",null);
    const payload = { request: remDraft("new", null), name: S.dirty.get("new:" + C.name), phone: S.dirty.get("new:" + C.phone) };
    const why = reminderInvalid(payload.request, payload.name, payload.phone); if (why) return toast(why, null, true);
    busy(true); S.creating = true;
    try {
      const r = await reminderApi(payload);
      for (const k of [...S.dirty.keys()]) if (k.startsWith("new:")) S.dirty.delete(k);
      store.del("crm.draft"); S.draft = null; S.followup = null;
      location.hash = "#/" + cell(r, C.num); toast("Напоминание создано ✓");
    } catch (e) { busy(false); toast("Не создано: " + e.message + ". Можно повторить — ключ сохранён в черновике.", null, true); }
    finally { S.creating = false; }
  }
  async function retryReminder() {
    if (S.remRetry) return;
    const p = store.get("crm.pendingReminder"); if (!p) return;
    S.remRetry = true;
    try { await reminderApi(p); store.del("crm.pendingReminder"); render(); toast("Связанное напоминание создано ✓"); }
    catch (e) { render(); toast("Заказ сохранён, напоминание ещё не создано: " + e.message, { label: "Повторить", run: retryReminder }, true); }
    finally { S.remRetry = false; }
  }
  function prepareReminderConversion(key, r, type) {
    const m = remDraft(key,r);
    if (!m.convertedAt) { m.convertedAt = new Date().toISOString(); setDirty(key,C.device,""); setDirty(key,C.date,today()); }
    m.convertedType = type; setDirty(key,C.reminder,JSON.stringify(m));
    setDirty(key,C.status, dealKey(type) === "repair" ? CFG.newStatus : dealKey(type) === "pawn" ? "В залоге" : "На согласовании");
  }
  function startReminder(r) {
    if (S.creating) return toast("Дождитесь завершения сохранения заказа", null, true);
    if ([...S.dirty.keys()].some(k => !k.startsWith("new:"))) return toast("Сначала сохраните изменения заказа", null, true);
    if (store.get("crm.draft") && !confirm("Есть незаконченный новый заказ. Начать напоминание вместо него?")) return;
    startNewFrom(r, false);
    S.dirty.set("new:" + C.type, "Напоминание"); S.dirty.set("new:" + C.status, REM_STAGES[0]);
    S.dirty.set("new:" + C.reminder, JSON.stringify({ ...blankReminder(), parent: String(cell(r, C.num)).trim() }));
    saveDraft(); render();
  }

  function internalOf(key,r) {try{const j=JSON.parse(serviceValues(key,r)(C.internalMeta)||'{}');return j&&j.v===1?j:{v:1,purpose:'sale'};}catch{return {v:1,purpose:'sale'};}}
  function internalEstimate(key,r) {
    const log=servicesOf(key,r);return log.length&&log.every(x=>x.base!=null)?log.reduce((n,x)=>n+(serviceAmount(key,r,x)||0),0):internalOf(key,r).estimate??null;
  }
  function stageInternal(key,r) {
    const val=serviceValues(key,r);if(dealKey(val(C.type))!=='internal')return;
    const meta={...internalOf(key,r),v:1,estimate:internalEstimate(key,r)};
    setDirty(key,C.internalMeta,JSON.stringify(meta));
    for(const [c,value] of [[C.name,'IRON SERVICE'],[C.phone,''],[C.contactName,''],[C.contactPhone,''],[C.total,'0'],[C.report,''],[C.review,''],[C.group,''],[C.gcontact,''],[C.payment,''],[C.discount,''],[C.prepay,''],[C.prepayKind,''],[C.buyback,''],[C.tradein,''],[C.source,''],[C.notify,JSON.stringify({v:1,status:[],report:[]})]])setDirty(key,c,value);
  }
  function internalDeviceHtml(key,r) {
    const meta=internalOf(key,r),G=S.goods||{},q=norm(S.internalQ||''),items=(G.used||[]).map((x,i)=>({x,i})).filter(({x})=>!x.sold&&(!q||norm(x.name+' '+imeiOf(x)).includes(q)));
    return `<section class="block"><h3>Устройство сервиса</h3><p class="note">Телефон клиента не нужен. Запчасти списываются при сохранении, выручка по заказу — 0 ₽.</p><div class="tchips">${[['sale','Под продажу'],['parts','На запчасти']].map(([v,t])=>`<button class="tchip" data-act="internalpurpose" data-v="${v}" aria-pressed="${meta.purpose===v}">${t}</button>`).join('')}</div>${meta.product?`<p class="quote-selected">Товар бота: <b>${esc(meta.product.name)}</b><br><small>ID ${esc(meta.product.id)}${meta.product.imei?' · '+esc(meta.product.imei):''}</small></p>`:''}<button class="btn btn--ghost btn--sm" data-act="internalgoods">Выбрать б/у устройство из бота</button>${S.internalGoodsOpen?`<div class="internal-goods"><input class="search" data-act="internalq" value="${esc(S.internalQ||'')}" placeholder="Модель или IMEI своей техники">${G.loading?'<p class="note">Загружаю устройства…</p>':G.error?`<p class="note">${esc(G.error)}</p>`:`<div class="quote-devices">${items.slice(0,40).map(({x,i})=>`<button class="btn btn--ghost btn--sm" data-act="internalpick" data-i="${i}">${esc(x.name)}${imeiOf(x)?' · '+esc(imeiOf(x)):''}</button>`).join('')||'<p class="note">Доступных б/у устройств не найдено. Модель можно вписать вручную.</p>'}</div>`}</div>`:''}</section>`;
  }
  function internalPick(i) {
    const key=curKey(),r=key==='new'?null:S.rows.find(x=>x.row===key),x=S.goods?.used?.[i];if(!x||x.sold||dealKey(serviceValues(key,r)(C.type))!=='internal')return;
    const meta=internalOf(key,r);meta.product={id:x.id,name:x.name,imei:imeiOf(x)};
    setDirty(key,C.internalMeta,JSON.stringify(meta));setDirty(key,C.device,x.name);if(imeiOf(x))setDirty(key,C.imei,imeiOf(x));
    if(x.condition&&!String(serviceValues(key,r)(C.issue)||'').trim())setDirty(key,C.issue,x.condition);S.internalGoodsOpen=false;if(key==='new')saveDraft();render();
  }

  function cardBody(key, r, isNew) {
    const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
    const dk = dealKey(val(C.type));
    const hidden = c => (HIDE[dk] || []).includes(c) && (dk==='internal'||!String(r ? cell(r, c) : "").trim()); // уже заполненное не прячем
    const fh = (c, extra = {}) => hidden(c) ? "" : fieldHtml(key, c, r ? cell(r, c) : "", { row: r?.row, r, force: isNew, label: labelFor(c, dk), ...extra });
    if (dk === "reminder") return reminderCard(key, r, isNew, val, fh);
    const st = r ? cell(r, C.status) : CFG.newStatus;
    const tel = phones(val(C.phone));
    const typeNow = val(C.type) || "Ремонт";

    const box = (order, inner) => `<div class="cg-item" style="order:${order}">${inner}</div>`;
    let html = `<section class="block"><h3>Тип сделки</h3>${
      editable(C.type, r) || isNew ? choiceButtons(key, C.type, typeNow, isNew ? typeOptions().filter(o => !/trade|трейд/i.test(o) || o === typeNow) : typeOptions().filter(o => o !== "Напоминание" && (!remMeta(r).id || !/trade|трейд/i.test(o))), () => "type") : `<div class="big">${esc(typeNow)}</div>`}
      ${["buyback", "parts", "tradein", "pawn"].includes(dk) ? `<p class="note">${dk === "tradein" ? "Сданное устройство" : dk === "pawn" ? "Перед залогом" : "Перед выкупом"}: iCloud и «Найти iPhone» отключены, IMEI не в розыске, проверены АКБ и экран. Паспортные данные — только в бумажный договор, в таблицу не писать.</p>` : ""}
    </section>`;
    let left = box(1, html), right = ""; html = "";

    if (isNew && dk !== "repair" && dk !== "other") {
      html += `<section class="block"><h3>Статус</h3>${ddHtml(key, C.status, val(C.status), statusesFor(dk), { allowEmpty: false })}
        <p class="note">${dk==='internal'?'Статус внутреннего ремонта сохраняется без клиентских сообщений.':'Клиенту уйдёт одно сообщение — по этому статусу. Итоговый отчёт — кнопкой в карточке после создания.'}</p></section>`;
    }
    if (!isNew) {
      const reportRequested = isTrue(cell(r, C.report));
      const statusBlock = editable(C.status, r)
        ? `${ddHtml(key, C.status, S.dirty.has(key + ":" + C.status) ? S.dirty.get(key + ":" + C.status) : st, statusesFor(dk), { allowEmpty: false })}<p class="note">${dk==='internal'?'Внутренний ремонт: статус сохранится без клиентских уведомлений.':'Выберите статус и нажмите «Сохранить» внизу — клиенту уйдёт уведомление, как из таблицы.'}${groupOf(r)?.shared ? " <b>Статус поменяется у всех устройств группы.</b>" : ""}</p>
          ${isSilent(st) ? "" : `<button type="button" class="btn btn--ghost btn--sm btn--silent" data-choice="${C.status}" data-value="${SILENT}" aria-pressed="${norm(S.dirty.get(key + ":" + C.status)) === norm(SILENT)}">🔕 Закрыть без уведомления</button>`}
          ${dk==='internal'?'':resendBtn(r,st)}`
        : `<div class="big">${esc(stLabel(st) || "без статуса")}</div><div class="row"><a class="btn btn--red" href="${sheetLink(r.row, C.status)}" target="_blank" rel="noopener">Сменить статус в таблице ↗</a></div>`;
      const reportBtn = editable(C.report, r)
        ? `<button type="button" class="btn ${reportRequested ? "btn--ghost" : ""}" data-act="report">${reportRequested ? "Отправить отчёт ещё раз" : groupOf(r)?.shared ? "📨 Отправить общий отчёт" : "📨 Отправить итоговый отчёт клиенту"}</button>`
        : `<a class="btn" href="${sheetLink(r.row, C.report)}" target="_blank" rel="noopener">Отчёт клиенту (Ok) ↗</a>`;
      html += `<section class="block"><h3>Статус</h3>${statusBlock}
        <div class="row row--report">${dk==='internal'?'':reportBtn+reviewBtn(key,r)}</div>
        ${dk==='internal'||DEMO?'':`<button type="button" class="btn btn--ghost btn--sm" data-act="wa-delivery">Проверить WhatsApp</button><p class="note" data-wa-delivery hidden aria-live="polite"></p>`}</section>`;
    }
    // v85 (25.10.2026), владелец: «блок статус и клиент поменять местами» — клиент сразу под типом сделки, статус после
    // него (и после «Что продаём» у новой продажи). order — для телефона, где колонки сливаются в одну ленту.
    const statusBox = html ? box(3, html) : ""; html = "";

    if(dk!=='internal')html += `<section class="block"><h3>Клиент ${countryFlag(tel[0]?.d)}</h3><div class="grid2"><div>${fh(C.name)}${isNew || editable(C.name,r) ? `<div class="ac" id="ac-${C.name}"></div>` : ""}</div><div>${fh(C.phone)}${isNew || editable(C.phone,r) ? `<div class="ac" id="ac-${C.phone}"></div>` : ""}</div></div>
      ${isNew ? `<div id="pre-contact" class="note pre-contact">${preNoteText()}</div><div id="client-devs">${clientDevicesHtml(currentNewClient())}</div>` : ""}
      ${tel.length ? `<div class="row">${tel.map(p => `<a class="btn" href="tel:+${p.d}">📞 ${esc(p.text)}</a><a class="btn btn--ghost" href="https://wa.me/${p.d}" target="_blank" rel="noopener">WhatsApp</a><a class="btn btn--ghost" href="https://t.me/+${p.d}" target="_blank" rel="noopener">Telegram</a>${countryChip(p.d)}`).join("")}</div>` : ""}
      ${proxyHtml(key, r, isNew, val, fh)}<div data-notify-host>${recipientHtml(key,r)}</div>
      ${!isNew && canCreate() ? msgHtml(r) : ""}
      ${!isNew && canCreate() ? clientActions(r, dk) : ""}
    </section>`;
    left += box(2, html) + (dk==='internal'?'':box(2,reminderLinks(key,r,isNew))); html = "";
    if (isNew && (dk === "sale_used" || dk === "sale_new")) left += box(2, goodsBlock(dk) + importBlock());
    if(dk==='internal')left += box(2,internalDeviceHtml(key,r));
    left += statusBox;

    const multiBox = isNew && dk!=='internal' ? `<label class="check multi"><input type="checkbox" data-act="multi" ${S.multi ? "checked" : ""}><b>${esc(TYPE_UI[dk].multi)}</b></label>` : "";
    if (isNew && S.multi) {
      const cols = PER_DEVICE[dk].filter(c => !hidden(c));
      right += box(4, `<section class="block"><h3>Устройство 1</h3>${multiBox}${TIN_TYPES.includes(dk) ? tinBox(key, r) : ""}${deviceGrid(cols, c => fh(c))}</section>`);
      right += box(5, extraDevicesHtml(dk) + (TIN_TYPES.includes(dk) ? tinHtml(key, r) : ""));
      right += box(6, `<section class="block"><h3>Общее для всех устройств</h3><div class="grid2 grid2--wide">${fh(C.comment)}${fh(C.extra)}${TIN_TYPES.includes(dk) ? fh(C.pass, { area: true }) : ""}${DISC_TYPES.includes(dk) && (isNew || editable(C.total, r)) ? discountHtml(key, r, val) : ""}${prepayHtml(key, r, val, dk)}</div>
        ${payHtml(key, r, val, dk)}
        <div class="margin">${groupMoneySummary(dk)}</div></section>`);
    } else {
    const rep = ["repair","other","internal"].includes(dk), fam = familyOf(val(C.device)), spp = dk === "sale_parts";
    const tips = (kind, c) => rep && (isNew || editable(c, r)) ? typicalHtml(kind, c, fam, val(c), val(C.device)) : "";
    html += `<section class="block"><h3>${rep ? "Ремонт" : spp ? "Запчасти" : "Устройство"}</h3>
      ${multiBox}${TIN_TYPES.includes(dk) && (isNew || editable(C.buyback, r)) ? tinBox(key, r) : ""}
      <div class="grid2"><div>${fh(C.device)}${isNew || editable(C.device, r) ? `<div class="ac" id="ac-dev"></div>` : ""}</div>${fh(C.imei)}</div>
      <div class="wide-area">${fh(C.issue)}${tips("issue", C.issue)}</div>
      <div class="wide-area">${fh(C.work)}${tips("work", C.work)}${rep && (isNew || editable(C.work, r)) ? pricePickHtml(key, val(C.device), val(C.issue)) : ""}</div>
      ${spp ? `<div class="field field--parts"><span>Что продаём — со склада или от поставщика</span>${(isNew || editable(C.parts, r)) ? spPickHtml(key, r) : ""}${partsHtml(key, r)}</div><div class="grid3">${fh(C.warranty)}</div>`
        : rep ? `<div class="field field--parts">${partsHtml(key, r)}</div><div class="grid3">${fh(C.warranty)}</div>`
        : `<div class="grid3">${fh(C.parts)}${fh(C.partFrom)}${fh(C.warranty)}</div>`}
      ${dk === "sale_used" || String(val(C.linked)).trim() ? fh(C.linked) : ""}
      ${dk === "pawn" && !isNew ? pawnActionsHtml(r) : ""}
      ${fh(C.master)}
      <div class="grid2 grid2--wide">${fh(C.comment)}${fh(C.pass, TIN_TYPES.includes(dk) ? { area: true } : {})}</div>
      ${passBtnHtml(key, r)}
    </section>`;
    right += box(4, html); html = "";
    if (TIN_TYPES.includes(dk)) right += box(5, tinHtml(key, r));

    const moneyFields = dk==='internal' ? ['parts',C.extra] : (dk === "buyback" || dk === "parts") ? [C.buyback, C.extra]
      // «Чистая работа» (R) отсюда убрана (v63, 10.10.2026). Владелец: «не понимаю, что за поля; почему чистая работа
      // пустая, хотя „остаётся нам“ — по сути то же самое, и оно заполнено». R — формула таблицы (Q − S − T): в
      // карточке было её значение на момент загрузки — 0 у нового заказа и старое после правки итога, — а «Остаётся
      // нам» оболочка считает на лету по той же формуле. Теперь одно живое число — строка под полями.
      : dk === "pawn" ? [C.buyback, C.total, C.pawnUntil]
      : dk === "tradein" ? [C.total, C.buyback, C.partCost, C.extra] : rep ? [C.total, "parts", C.extra] : spp ? [C.total, "parts", C.extra] : [C.total, C.partCost, C.extra];
    const partsRo = `<div class="field"><span>Запчасти (закуп), ₽ <small class="note">— сумма из списка запчастей</small></span><div class="ro" data-parts-sum>${esc(money(val(C.partCost)) || "—")}</div></div>`;
    const discBox = DISC_TYPES.includes(dk) && (isNew || editable(C.total, r)) ? discountHtml(key, r, val) : "";
    html += `<section class="block"><h3>${dk==='internal'?'Расходы сервиса':'Деньги'}</h3>${dk==='internal'?`<p class="note">Оценка работ по клиентскому прайсу: ${internalEstimate(key,r)==null?'не задана':money(internalEstimate(key,r))}. Это справочная оценка, она не попадает в выручку.</p>`:''}<div class="grid4">${moneyFields.map(c => c === "parts" ? partsRo : fh(c)).join("")}${discBox}${prepayHtml(key, r, val, dk)}</div>
      ${dk === "pawn" ? pawnChipsHtml(key, r, val) : ""}
      ${isNew || editable(C.total, r) || editable(C.buyback, r) ? payHtml(key, r, val, dk) : ""}
      <div class="margin">${moneySummary(dk, val, r)}</div></section>`;
    right += box(6, html); html = "";
    }

    html += `<section class="block"><h3>Прочее</h3><div class="grid3">${fh(C.date)}${isNew ? "" : fh(C.issued)}${fh(C.source)}</div>
      ${!isNew && !DEMO ? `<div class="row"><a class="btn btn--ghost" href="${sheetLink(r.row, C.num)}" target="_blank" rel="noopener">Открыть строку в таблице ↗</a></div>` : ""}
      ${!isNew ? `<div class="row">${histHtml(r)}</div><div class="row">${deleteBox(r)}</div>` : ""}</section>`;
    left += box(7, html);
    return `<div class="card-grid"><div class="col">${left}</div><div class="col">${right}</div></div>`;
  }

  // ── «На связи другой человек» (03.10.2026, план 93 §11.38) ──────────────────────────
  // Владелец: «человек сдаёт в ремонт свой единственный телефон и остаётся без связи —
  // оставляет контакт того, кто на связи». AH/AI: имя и телефон этого человека. Пока телефон
  // вписан, ВСЕ уведомления по заказу уходят ему (ContactPerson.js в таблице), в каждом —
  // «👤 Владелец: … — ваш номер оставили для связи». Заказ, Google-контакт, книга клиентов,
  // история — по-прежнему за C/D. Очистил телефон — сообщения снова идут клиенту.
  function notificationData(key,r) {
    const v=serviceValues(key,r);
    return {name:v(C.name),phone:v(C.phone),contact:{name:v(C.contactName),phone:v(C.contactPhone)},notify:v(C.notify),type:v(C.type)};
  }
  function recipientHtml(key,r) {
    const d=notificationData(key,r),all=Customer.candidates(d);if(!all.length||Customer.internal(d))return '';
    const selected=phase=>new Set(Customer.targets(d,phase).map(x=>x.d)),statuses=selected('status'),reports=selected('report');
    return `<details class="notify-box" ${all.length>1?'open':''}><summary>Получатели уведомлений</summary><p class="note">Статусы и итоговый отчёт можно отправлять на разные номера.</p><div class="notify-head"><span>Номер</span><span>Статусы</span><span>Отчёт</span></div>${all.map(p=>`<div class="notify-row"><span><b>${esc(p.text)}</b><small>${p.kind==='client'?'Клиент':'На связи'}${p.name?' · '+esc(p.name):''}</small></span>${['status','report'].map(phase=>`<label><input type="checkbox" data-notifyphase="${phase}" data-phone="${esc(p.d)}" ${selected(phase).has(p.d)?'checked':''} aria-label="${phase==='status'?'Статусы':'Отчёт'}: ${esc(p.text)}"></label>`).join('')}</div>`).join('')}${!statuses.size?'<p class="note">Статусы не отправляются: получателей нет.</p>':''}${!reports.size?'<p class="note">Итоговый отчёт не отправляется: получателей нет.</p>':''}</details>`;
  }
  function proxyHtml(key, r, isNew, val, fh) {
    const has = String(val(C.contactPhone) ?? "").trim() || String(val(C.contactName) ?? "").trim();
    if (!isNew && !editable(C.contactPhone, r)) {
      return has ? `<div class="proxy"><div class="proxy__head">📲 На связи: ${esc(val(C.contactName))} ${esc(val(C.contactPhone))}</div></div>` : "";
    }
    if (!has && S.proxyOpen !== key) {
      return `<div class="row row--proxy"><button type="button" class="btn btn--ghost btn--sm" data-act="proxyon">📲 На связи другой человек</button><small class="note">если телефон клиента остаётся у нас в ремонте</small></div>`;
    }
    const ctel = phones(val(C.contactPhone));
    return `<div class="proxy">
      <div class="proxy__head">📲 На связи другой человек</div>
      <div class="grid2"><div>${fh(C.contactName)}<div class="ac" id="ac-${C.contactName}"></div></div><div>${fh(C.contactPhone)}<div class="ac" id="ac-${C.contactPhone}"></div></div></div>
      <p class="note">По умолчанию статусы идут человеку на связи, а итоговый отчёт — основному номеру клиента. Получателей выбирайте галочками ниже. Заказ и история остаются за владельцем устройства.${isNew ? "" : " Уже идущему заказу — впишите номер и нажмите «Отправить статус ещё раз»."}</p>
      ${ctel.length ? `<div class="row">${ctel.map(p => `<a class="btn btn--sm" href="tel:+${p.d}">📞 ${esc(p.text)}</a><a class="btn btn--ghost btn--sm" href="https://wa.me/${p.d}" target="_blank" rel="noopener">WhatsApp</a><a class="btn btn--ghost btn--sm" href="https://t.me/+${p.d}" target="_blank" rel="noopener">Telegram</a>${countryChip(p.d)}`).join("")}</div>` : ""}
    </div>`;
  }
  // Повторная отправка текущего статуса (03.10.2026). Раньше для этого стирали статус и ставили
  // заново — лишняя запись в «Историю статусов» и ещё одно сообщение с пустым статусом не
  // уходило только потому, что пустой статус не шлётся. Теперь дверь получает тот же статус с
  // флагом force (в обход 10-минутной защиты от дублей); история не пишется (old = value).
  function resendBtn(r,st) {
    if(!r||!st||isSilent(st)||!editable(C.status,r))return '';
    const to=Customer.targets(notificationData(r.row,r),'status');if(!to.length)return '';
    return `<button type="button" class="btn btn--ghost btn--sm btn--resend" data-act="resend">↻ Отправить статус ещё раз${to.length>1?' ('+to.length+' номера)':''}</button>`;
  }
  function resendStatus(r) {
    if([...S.dirty.keys()].some(k=>k.startsWith(r.row+':')))return toast('Сначала сохраните изменения и выбранных получателей',null,true);
    const num=String(cell(r,C.num)).trim(),st=cell(r,C.status),to=Customer.targets(notificationData(r.row,r),'status');
    if(!to.length)return toast('Для статусов не выбраны получатели',null,true);
    toast(`№${num}: отправляю «${st}» выбранным получателям (${to.length})…`);
    return doorInBackground(r,num,[{c:C.status,v:st,old:st,force:true}]);
  }

  // Группа — заказы одного клиента, созданные одной формой (колонка AG = № первого заказа).
  function groupOf(r) {
    const g = String(cell(r, C.group) ?? "").trim();
    if (!g) return null;
    const rows = S.rows.filter(x => String(cell(x, C.group)).trim() === g).sort((a, b) => +cell(a, C.num) - +cell(b, C.num));
    if (rows.length < 2) return null;
    return { g, rows, head: rows.find(x => String(cell(x, C.num)).trim() === g) || rows[0], shared: dealKey(cell(r, C.type)) !== "repair" };
  }
  function groupBlock(r) {
    const gr = groupOf(r); if (!gr) return "";
    return `<section class="block block--group"><h3>Несколько устройств у клиента — ${gr.rows.length}</h3>
      <div class="group-list">${gr.rows.map(x => `<a class="group-item${x === r ? " is-cur" : ""}" href="#/${esc(cell(x, C.num))}"><b>№${esc(cell(x, C.num))}</b> ${esc(cell(x, C.device) || "—")}<span class="chip chip--${statusKind(cell(x, C.status))}">${esc(stLabel(cell(x, C.status)) || "—")}</span></a>`).join("")}</div>
      <p class="note">${gr.shared ? "Статус и итоговый отчёт — общие: меняются сразу у всех устройств, клиенту уходит одно сообщение со списком." : "Ремонт: статусы и отчёты по каждому устройству — отдельно. Приёмка ушла одним сообщением."}</p></section>`;
  }

  // Дополнительные устройства нового заказа. Каждое станет в таблице отдельным заказом со
  // своим номером. Поля — ровно те же, что у первого устройства (PER_DEVICE), значения —
  // по номеру колонки: S.extra[i][колонка].
  const blankDevice = () => ({});
  function extraField(i, c, dk) {
    const f = F[c], v = S.extra[i][c] ?? "", label = labelFor(c, dk);
    const spell = f.spell ? ' spellcheck="true" lang="ru" autocorrect="on" autocapitalize="sentences"' : ' spellcheck="false"';
    const attr = `data-extra="${i}" data-col="${c}"`;
    let el;
    if (c === C.master) el = selHtml(attr, v, [{ v: "", t: "как у первого" }, ...(S.opts[C.master] || [])], "как у первого");
    else if (AREAS.includes(c)) el = `<textarea ${attr} rows="2"${spell}>${esc(v)}</textarea>`;
    else if (S.opts[c]?.length && !f.free) el = selHtml(attr, v, [{ v: "", t: "—" }, ...S.opts[c]]);
    else el = `<input ${attr} value="${esc(v)}"${spell} ${f.num ? 'inputmode="decimal"' : ""}>`;
    return `<label class="field"><span>${esc(label)}</span>${el}</label>`;
  }
  function extraDevicesHtml(dk) {
    const cols = PER_DEVICE[dk].filter(c => !(HIDE[dk] || []).includes(c));
    return S.extra.map((x, i) => `<section class="block"><h3 class="h3-row">Устройство ${i + 2}<button type="button" class="linkbtn" data-act="rmdev" data-i="${i}">убрать</button></h3>
      ${deviceGrid(cols, c => extraField(i, c, dk))}</section>`).join("") + `<button type="button" class="more" data-act="adddev">＋ Добавить ещё устройство</button>`;
  }
  // Деньги по всему заказу из нескольких устройств.
  function groupMoneySummary(dk) {
    const get = c => [toNum(S.dirty.get("new:" + c)) ?? 0, ...S.extra.map(x => toNum(x[c]) ?? 0)].reduce((a, b) => a + b, 0);
    const extra = toNum(S.dirty.get("new:" + C.extra)) ?? 0, N = 1 + S.extra.length;
    const missing = [S.dirty.get("new:" + (dk === "buyback" || dk === "parts" ? C.buyback : C.total)), ...S.extra.map(x => x[dk === "buyback" || dk === "parts" ? C.buyback : C.total])]
      .filter(v => toNum(v) == null).length;
    const warn = missing ? `<div class="note" style="color:var(--wait)">⚠️ Без суммы: ${missing} из ${N} — впишите, иначе итог не сойдётся.</div>` : "";
    const f = n => n.toLocaleString("ru-RU") + " ₽";
    const d = parseDiscount(S.dirty.get("new:" + C.discount) || "");
    const dline = d && get(C.total) ? `<div class="note">Без скидки ${f(baseOf(get(C.total), d, S.dirty.get("new:" + C.payment) || ""))} · скидка ${discText(d)}</div>` : "";
    if (dk === "buyback" || dk === "parts") return `Итого отдаём клиенту за ${N} устр.: <b>${f(get(C.buyback))}</b>${warn}`;
    if (dk === "pawn") return `Залог ${N} устр.: выдали <b>${f(get(C.buyback))}</b> · вернёт <b>${f(get(C.total))}</b> · доход при выкупе <b>${f(get(C.total) - get(C.buyback))}</b>${warn}`;
    if (dk === "tradein") return `Доплата ${f(get(C.total))} + зачёт ${f(get(C.buyback))} − закупка ${f(get(C.partCost))} − расходы ${f(extra)} = остаётся нам: <b>${f(get(C.total) + get(C.buyback) - get(C.partCost) - extra)}</b>${warn}`;
    const cr = TIN_TYPES.includes(dk) ? (toNum(S.dirty.get("new:" + C.buyback)) || 0) : 0, tinLine = cr ? `<div class="note">🔄 Трейд-ин: зачёт ${f(cr)} → клиент доплачивает <b>${f(Math.max(0, get(C.total) - cr))}</b></div>` : "";
    if (dk.startsWith("sale")) return `Итого по ${N} устр.: <b>${f(get(C.total))}</b> · закупка ${f(get(C.partCost))} · остаётся нам: <b>${f(get(C.total) - get(C.partCost) - extra)}</b>${warn}${tinLine}${dline}`;
    return `Итого по ${N} устр.: <b>${f(get(C.total))}</b>${warn}${dline}`;
  }

  // «Напомнить об отзыве» — кнопкой-переключателем рядом с кнопкой отчёта (владелец,
  // 26.09.2026: флажок с подписью сверху смотрелся невпопад). Сохраняется кнопкой внизу.
  function reviewBtn(key, r) {
    if (!editable(C.review, r)) return `<a class="btn btn--ghost" href="${sheetLink(r.row, C.review)}" target="_blank" rel="noopener">Напомнить об отзыве ↗</a>`;
    const k = key + ":" + C.review, on = isTrue(S.dirty.has(k) ? S.dirty.get(k) : cell(r, C.review));
    return `<button type="button" class="btn btn--toggle" data-act="review" aria-pressed="${on}">${on ? "✓ Напомнить об отзыве" : "⭐ Напомнить об отзыве"}</button>`;
  }

  // Когда поставлен текущий статус: последняя запись «Истории статусов» по этой строке
  // (её ведёт onEditTrigger, в т. ч. через дверь). Для закрытых статусов, если записи нет, —
  // дата выдачи (I).
  function statusSince(r) {
    const h = S.since.get(r.row), st = cell(r, C.status);
    if (h && norm(h.st) === norm(st)) return h.ts.slice(0, 5);
    if (isFinal(st) && cell(r, C.issued)) return String(cell(r, C.issued)).slice(0, 5);
    return "";
  }
  async function loadHistory() {
    if (DEMO) return;
    const v = await api(`/values/${encodeURIComponent("'История статусов'!A2:D")}`);
    for (const [ts, where, old, st] of v.values || []) {
      const m = String(where || "").match(/(\d+)/); if (!m) continue;
      S.since.set(+m[1], { ts: String(ts || ""), st: String(st || "") });
      const h = S.hist.get(+m[1]) || []; h.push({ ts: String(ts || ""), k: jrKey(ts), a: String(old || ""), b: String(st || "") }); S.hist.set(+m[1], h); // v84 — для «🕘 Истории»
    }
    const n = location.hash.match(/^#\/(\d+)/)?.[1];
    if (n && ![...S.dirty.keys()].length) render();
  }

  // ── товар из бота в новую «Продажу» (v47, 05.10.2026) ─────────────────────────────
  // Владелец: «сделай возможным подтянуть из бота б/у товар для оформления продажи б/у; и новый товар в
  // сделку продажи нового — полный цикл без оформления в боте, прямо в оболочке». Раньше в продажу
  // можно было подгрузить только ГОТОВЫЙ заказ бота или сайта; продажу в салоне вписывали руками —
  // без закупки, с опечатками в названии. Теперь: б/у — список раздела «♻️ Б/у» бота (R2), новый —
  // поиск по каталогу бота (те же цены, закупка с доставкой у «под заказ», склад, гарантия). Выбор
  // заполняет устройство, цену, закупку, гарантию (у б/у — IMEI из характеристик и состояние);
  // второй товар — вторым устройством сделки. После «Создать заказ» б/у в боте помечается «Продано»
  // с номером сделки (/crm/used/sold) — чтобы его не купили второй раз.
  const warrantyShort = w => { const m = String(w || "").match(/(\d+\s*(?:год[а]?|лет|мес\S*|дн\S*|недел\S*))/i); return m ? m[1] : String(w || "").replace(/[🛡️]/gu, "").trim(); };
  const imeiOf = x => (x.specs || []).find(s => /imei|серийн|s\/?n/i.test(s.k))?.v || "";
  async function loadGoods(force) {
    if (S.goods?.items && !force) { S.goods.open = true; return rerenderKeep(); }
    S.goods = { ...(S.goods || {}), open: true, loading: true, error: "" }; rerenderKeep();
    try {
      let j;
      if (DEMO) j = { ok: true, items: [
          { name: "iPhone 17 128Gb Black", country: "🇺🇸 США", price: 61900, purchase: 57000, warranty: "🛡️ Гарантия 1 год включена", source: "S1", category: "iPhone", order: false, key: "Price-DA-All::11" },
          { name: "iPhone 17 256Gb Lavender", country: "🇪🇺 Европа", price: 80300, purchase: 76300, warranty: "", source: "S3", category: "iPhone", order: true, eta: "1–2 дня", key: "Price-Dr.Store-MSK::7" },
          { name: "AirPods Pro 3", country: "🇺🇸 США", price: 24990, purchase: 21000, warranty: "1 год", source: "S1", category: "AirPods", order: false, key: "Price-DA-All::40" }],
        used: [
          { id: "demo1", name: "iPhone 13 Pro 256Gb Graphite", price: 52000, warranty: "30 дней", condition: "отличное, АКБ 89%", kit: "коробка, кабель", description: "iPhone 13 Pro в отличном состоянии, АКБ 89%. Не роняли, в чехле и со стеклом с первого дня. Полный комплект: коробка, кабель. Не вскрывался, Face ID работает.", specs: [{ k: "IMEI", v: "356000000000001" }], sold: false, photo: "" },
          { id: "demo2", name: "iPad 9 64Gb", price: 18000, warranty: "", condition: "", kit: "", specs: [], sold: true, deal: "7790", photo: "" }] };
      else {
        const r = await fetch(CFG.botGoods, { headers: { Authorization: "Bearer " + S.token } });
        j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || "бот не ответил (" + r.status + ")");
      }
      Object.assign(S.goods, { items: j.items || [], used: j.used || [], at: Date.now() });
    } catch (e) { S.goods.error = "Не удалось загрузить товары: " + e.message; }
    S.goods.loading = false; rerenderKeep();
  }
  function rerenderKeep() { const y = window.scrollY, a = document.activeElement?.dataset?.act, pos = document.activeElement?.selectionStart; render(); window.scrollTo(0, y);
    if (a === "gq") { const q = $app.querySelector('[data-act="gq"]'); if (q) { q.focus({ preventScroll: true }); try { q.setSelectionRange(pos, pos); } catch {} } } }
  function goodsList(dk) {
    const G = S.goods, used = dk === "sale_used", words = norm(G["q_" + (used ? "used" : "new")] || "").split(/\s+/).filter(Boolean);
    const hit = t => words.every(w => norm(t).includes(w));
    if (used) {
      // 19.12.2026: в поиск и в карточку выбора добавлено полное описание товара из бота
      // (владелец: «почему не подтягивается всё описание?»). В списке — первые 140 символов,
      // целиком — в подсказке (title); в сделку (addGood) уходит весь текст.
      const list = (G.used || []).filter(x => hit(`${x.name} ${x.condition} ${x.description || ""} ${(x.specs || []).map(s => s.v).join(" ")}`))
        .sort((a, b) => (a.sold - b.sold) || String(b.created || "").localeCompare(String(a.created || "")));
      if (!list.length) return `<div class="note">${G.used?.length ? "Ничего не нашлось" : "В разделе «♻️ Б/у» бота пока пусто"}</div>`;
      return `<div class="imp-list">${list.map(x => { const i = G.used.indexOf(x), taken = (S.gpicks || []).some(p => p.id === x.id);
        const d = String(x.description || "").trim(), dShort = d.length > 140 ? d.slice(0, 140).replace(/\s+\S*$/, "") + "…" : d;
        return `<button type="button" class="imp-item g-item${x.sold ? " is-sold" : ""}" data-gpick="${i}" data-kind="used"${x.sold || taken ? " disabled" : ""}${d ? ` title="${esc(d)}"` : ""}>
          ${x.photo ? `<img src="${esc(x.photo)}" alt="" loading="lazy">` : ""}<b>${esc(x.name)}${x.price ? " — " + money(x.price) : " — цена не задана"}</b>
          <span>${esc([x.condition, x.kit && "комплект: " + x.kit, x.warranty && "гарантия " + x.warranty, imeiOf(x) && "IMEI " + imeiOf(x), dShort].filter(Boolean).join(" · ") || "—")}</span>
          <em>${x.sold ? `продано${x.deal ? " · сделка №" + esc(x.deal) : ""}` : taken ? "уже в этой сделке" : "в продаже · " + esc(x.id)}</em></button>`; }).join("")}</div>`;
    }
    if (!words.length) return `<div class="note">Начните вводить: модель, память, цвет — например «17 pro 256 синий». В каталоге ${(G.items || []).length} позиций.</div>`;
    const list = (G.items || []).filter(x => hit(`${x.name} ${x.country} ${x.category} ${x.sub} ${x.source}`)).slice(0, 40);
    if (!list.length) return `<div class="note">Ничего не нашлось</div>`;
    return `<div class="imp-list">${list.map(x => `<button type="button" class="imp-item g-item" data-gpick="${G.items.indexOf(x)}" data-kind="new">
        <b>${esc(x.name)}${x.country ? " " + esc(x.country) : ""} — ${money(x.price)}</b>
        <span>закупка ${x.purchase != null ? money(x.purchase) : "—"}${x.purchase != null ? ` · нам ${money(x.price - x.purchase)}` : ""}${x.warranty ? " · " + esc(warrantyShort(x.warranty)) : ""}</span>
        <em>${esc(x.source)} · ${x.order ? "под заказ" + (x.eta ? ", " + esc(x.eta) : "") : "в наличии"}</em></button>`).join("")}</div>`;
  }
  function goodsBlock(dk) {
    const used = dk === "sale_used", G = S.goods || {};
    const picks = (S.gpicks || []).filter(p => p.kind === (used ? "used" : "new"));
    const chips = (picks.length ? `<div class="g-picked">${picks.map(p => `<span class="chip">${esc(p.device)}<button type="button" class="linkbtn" data-act="gunpick" data-device="${esc(p.device)}" title="Убрать из сделки">✕</button></span>`).join("")}</div>` : "") + (used ? "" : supplierPanel(picks));
    if (!G.open) return `<section class="block"><h3>${used ? "♻️ Б/у из бота" : "🛍 Новый товар из каталога"}</h3>${chips}
      <button type="button" class="btn" data-act="gopen">${used ? "♻️ Выбрать б/у из бота" : "🛍 Выбрать из каталога"}</button>
      <p class="note">${used ? "Аппараты из раздела «♻️ Б/у» бота — цена, гарантия, IMEI, состояние. После оформления в боте он отметится «Продано»." : "Тот же каталог, что в боте и на сайте: цена, закупка (у «под заказ» — с доставкой), склад, гарантия. Можно добавить несколько товаров — каждый станет устройством сделки."}</p></section>`;
    return `<section class="block"><h3 class="h3-row">${used ? "♻️ Б/у из бота" : "🛍 Новый товар из каталога"}<button type="button" class="linkbtn" data-act="gclose">закрыть</button></h3>${chips}
      <div class="row" style="margin-top:0"><input class="search g-q" type="search" data-act="gq" data-kind="${used ? "used" : "new"}" value="${esc(G["q_" + (used ? "used" : "new")] || "")}" placeholder="${used ? "Поиск по б/у: модель, IMEI" : "Модель, память, цвет — например «17 pro 256»"}" autocomplete="off">
      <button type="button" class="btn btn--ghost btn--sm" data-act="greload" title="Перечитать из бота">⟳</button></div>
      ${G.loading ? `<div class="note">Загружаю…</div>` : G.error ? `<div class="note">${esc(G.error)}</div>` : goodsList(dk)}</section>`;
  }
  // ── запрос поставщику (v51, 05.10.2026) ──────────────────────────────────────────────
  // В боте под заявкой есть кнопки «спросить поставщика» (план 47); продажу, оформленную прямо
  // здесь (v47), спросить было нечем. Те же контакты и тот же текст: бот (/crm/supplier) берёт
  // позиции из своего каталога по ключу и шлёт с личного Telegram владельца через юзербот — только
  // владельцу. Перед отправкой — текст на подтверждение; отметка «📤 запрос …» ложится в комментарий.
  const SUP_GROUPS = [
    { g: "s1", label: "Склад 1 (Double Apple)", src: ["S1"], contacts: [["erol", "ЭРОЛ"], ["dima", "ДИМА"]] },
    { g: "s4", label: "Предзаказ Double Apple (5–8 дней)", src: ["S4"], contacts: [["da_preorder", "Double Apple"]] },
    { g: "dr", label: "Dr.Store (склады 2–3)", src: ["S2", "S3"], contacts: [["drstore", "Dr.Store"]] },
    // Склад 5 — OptSochiMobile (30.10.2026, план 129): Антон, запасной — Коля. Ключи — как SUPPLIER_CONTACTS бота.
    { g: "s5", label: "OptSochiMobile (склад 5)", src: ["S5"], contacts: [["anton", "АНТОН"], ["kolya", "КОЛЯ"]] },
  ];
  function supplierPanel(picks) {
    const rows = SUP_GROUPS.map(G => ({ ...G, items: picks.filter(p => p.key && G.src.includes(p.source)) })).filter(G => G.items.length);
    if (!rows.length) return "";
    const sent = S.supSent || {};
    return `<div class="sup">${rows.map(G => `<div class="sup__row"><span>📤 ${esc(G.label)}: <b>${G.items.length}</b> поз.${G.items.some(p => p.order) ? " · есть «под заказ»" : ""}</span>
      ${G.contacts.map(([c, name]) => `<button type="button" class="btn btn--ghost btn--sm" data-act="supreq" data-c="${c}" data-g="${G.g}" data-name="${esc(name)}"${S.supBusy === c ? " disabled" : ""}>${sent[c] ? `✓ ${esc(name)} ${esc(sent[c])}` : `Запросить: ${esc(name)}`}</button>`).join("")}</div>`).join("")}
      <p class="note">Уйдёт с вашего личного Telegram, как кнопка в боте: наличие и резерв, у «под заказ» — доступность; цена — закупочная поставщика, нашей нет. Перед отправкой покажу текст.</p></div>`;
  }
  async function supplierRequest(t) {
    const epoch = S.newEpoch || 0;
    const c = t.dataset.c, name = t.dataset.name, G = SUP_GROUPS.find(x => x.g === t.dataset.g);
    const keys = (S.gpicks || []).filter(p => p.kind === "new" && p.key && G.src.includes(p.source)).map(p => p.key);
    if (!keys.length) return;
    const call = body => DEMO ? Promise.resolve({ ok: true, text: "(демо) Привет! Проверьте, пожалуйста, наличие и поставьте в резерв:\n1. …", at: mskStamp().slice(11, 16), neighbours: [], already: "" })
      : fetch(CFG.botSupplier, { method: "POST", headers: { Authorization: "Bearer " + S.token, "Content-Type": "application/json" }, body: JSON.stringify({ keys, contact: c, ...body }) }).then(r => r.json().catch(() => ({ ok: false, error: "бот ответил " + r.status })));
    S.supBusy = c; rerenderKeep();
    try {
      const d = await call({ dry: true });
      if (epoch !== (S.newEpoch || 0)) return;
      if (!d.ok) throw new Error(d.error || "бот не ответил");
      const warn = [d.already && `⚠️ Этот же запрос ${name} уже ушёл в ${d.already}.`, d.neighbours?.length && `Уже ушло: ${d.neighbours.join(", ")}.`].filter(Boolean).join("\n");
      if (!confirm(`Отправить ${name} с вашего Telegram?\n${warn ? warn + "\n" : ""}\n${d.text}`)) return;
      const r = await call({ again: !!d.already });
      if (epoch !== (S.newEpoch || 0)) { if (r.ok) toast("Запрос поставщику отправлен; очищенный черновик не изменён", null, true); return; }
      if (!r.ok) throw new Error(r.error || "не ушло");
      (S.supSent ||= {})[c] = r.at;
      const com = String(S.dirty.get("new:" + C.comment) || "").trim(), note = `📤 запрос ${name} ${r.at}`;
      S.dirty.set("new:" + C.comment, com ? com + "; " + note : note); saveDraft();
      toast(`📤 Ушло ${name} в ${r.at}`, null, true);
    } catch (e) { toast("Запрос поставщику: " + e.message, null, true); }
    finally { S.supBusy = null; rerenderKeep(); }
  }
  // Выбранный товар → устройство сделки: первый — в основные поля, следующие — «ещё устройство».
  function addGood(kind, i) {
    const x = kind === "used" ? S.goods?.used?.[i] : S.goods?.items?.[i]; if (!x) return;
    const f = kind === "used"
      ? { [C.device]: x.name, [C.total]: x.price ?? "", [C.warranty]: x.warranty || "", [C.imei]: imeiOf(x),
          // 19.12.2026: полное описание товара из бота теперь тоже подтягивается (владелец: «почему не
          // подтягивается всё описание?»). Раньше в «Примечание» попадали только состояние и комплект.
          // Описание — последнее, через «; », чтобы не смешивать с короткими полями.
          [C.issue]: [x.condition && "состояние: " + x.condition, x.kit && "комплект: " + x.kit, x.description].filter(Boolean).join("; ") }
      : { [C.device]: x.name + (x.country ? " " + x.country : ""), [C.total]: x.price ?? "", [C.partCost]: x.purchase ?? "", [C.warranty]: warrantyShort(x.warranty) };
    const note = kind === "used" ? `♻️ б/у из бота ${x.id}` : `каталог ${x.source}${x.order ? ", под заказ" + (x.eta ? " " + x.eta : "") : ""}`;
    const mainEmpty = !String(S.dirty.get("new:" + C.device) || "").trim();
    if (mainEmpty) { for (const [c, v] of Object.entries(f)) if (String(v ?? "").trim() !== "") S.dirty.set("new:" + c, String(v)); else S.dirty.delete("new:" + c); }
    else { S.extra.push(Object.fromEntries(Object.entries(f).map(([c, v]) => [c, String(v ?? "")]))); S.multi = true; }
    const com = String(S.dirty.get("new:" + C.comment) || "").trim();
    S.dirty.set("new:" + C.comment, com ? com + "; " + note : note);
    (S.gpicks ||= []).push({ kind, id: x.id || "", key: x.key || "", source: x.source || "", order: !!x.order, device: f[C.device] });
    S.draft = true; saveDraft();
    rerenderKeep();
    toast(`${mainEmpty ? "В сделку" : "Ещё одним устройством"}: ${f[C.device]}${x.price ? " — " + money(x.price) : " — впишите цену"}`);
  }
  function unpickGood(device) {
    const p = (S.gpicks || []).find(q => q.device === device); if (!p) return;
    S.gpicks = S.gpicks.filter(q => q !== p);
    if (String(S.dirty.get("new:" + C.device) || "") === device) {
      // убрали основной товар: на его место — первое «ещё устройство», если есть
      const next = S.extra.shift();
      for (const c of [C.device, C.total, C.partCost, C.warranty, C.imei, C.issue]) { const v = next?.[c]; if (String(v ?? "").trim() !== "") S.dirty.set("new:" + c, String(v)); else S.dirty.delete("new:" + c); }
      if (!S.extra.length) S.multi = false;
    } else { S.extra = S.extra.filter(x => x[C.device] !== device); if (!S.extra.length) S.multi = false; }
    rerenderKeep();
  }
  // После создания продажи: б/у из бота → «Продано» с номером сделки. Не вышло — подсказка, а не ошибка.
  async function markUsedSold(made) {
    const picks = (S.gpicks || []).filter(p => p.kind === "used" && p.id); S.gpicks = []; S.supSent = {};
    if (!picks.length || DEMO) return picks.length ? " · в боте отмечено «Продано» (демо)" : "";
    const res = await Promise.all(picks.map(p => {
      const m = made.find(x => x.list.some(ch => ch.c === C.device && String(ch.v) === p.device)) || made[0];
      return fetch(CFG.botUsedSold, { method: "POST", headers: { Authorization: "Bearer " + S.token, "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id, deal: m.num }) })
        .then(r => r.json().catch(() => ({ ok: false }))).catch(e => ({ ok: false, error: e.message }));
    }));
    const bad = res.filter(r => !r.ok).length;
    return bad ? ` · ⚠️ в боте не отмечено «Продано» (${bad}) — отметьте кнопкой в боте` : ` · в боте отмечено «Продано»`;
  }

  // ── подгрузка заказа из бота и с сайта в новую «Продажу» ──────────────────
  // Бот: GET /crm/orders (Google-токен вошедшего; бот сам проверяет доступ к таблице).
  // Сайт: лист «заказы с сайта» той же книги (оплаченные заказы; имени и телефона там нет).
  const dayISO = off => { const d = new Date(Date.now() + 3 * 3600e3 - off * 864e5); return d.toISOString().slice(0, 10); };
  const isoToRu = iso => iso.split("-").reverse().join(".");
  function importBlock() {
    const I = S.imp || {};
    if (!I.open) return `<section class="block"><h3>Заказ из бота или с сайта</h3>
      <button type="button" class="btn" data-act="impopen">🤖 Подгрузить заказ</button>
      <p class="note">Заказы бота за сегодня и вчера (или за выбранную дату) и оплаченные заказы с сайта — одним нажатием в эту продажу.</p></section>`;
    const list = I.loading ? `<div class="note">Загружаю…</div>` : I.error ? `<div class="note">${esc(I.error)}</div>`
      : !I.orders?.length ? `<div class="note">Заказов за ${esc(I.label)} нет.</div>`
      : `<div class="imp-list">${I.orders.map((o, i) => `<button type="button" class="imp-item" data-imp="${i}">
          <b>${esc(o.when)} · ${esc(o.who || "без имени")}${o.phone ? " · " + esc(o.phone) : ""}</b>
          <span>${o.items.map(x => esc(x.name) + (x.price ? " — " + money(x.price) : " — цена не найдена")).join("<br>")}</span>
          <em>${esc(o.src)}${o.total ? " · итого " + money(o.total) : ""}${o.promo ? " · промокод −" + money(o.promo.amount) : ""}</em></button>`).join("")}</div>`;
    return `<section class="block"><h3 class="h3-row">Заказ из бота или с сайта<button type="button" class="linkbtn" data-act="impclose">закрыть</button></h3>
      <div class="row" style="margin-top:0"><button type="button" class="btn ${I.mode === "recent" ? "btn--toggle" : ""}" aria-pressed="${I.mode === "recent"}" data-act="imprecent">Сегодня и вчера</button>
      <label class="imp-date"><span>или дата</span><input type="date" data-act="impdate" value="${esc(I.date || "")}" max="${dayISO(0)}"></label></div>${list}</section>`;
  }
  async function loadImports(dates) {
    const epoch = S.newEpoch || 0;
    const loading = S.imp = { ...(S.imp || {}), open: true, loading: true, error: "", orders: [], label: dates.length > 1 ? "сегодня и вчера" : isoToRu(dates[0]) };
    render();
    const out = [];
    try {
      if (DEMO) out.push(
        { when: "26.09 12:40", who: "Анна Демо", user: "anna_demo", phone: "+7 000 000-11-22", src: "бот · мини-приложение сайта", ref: "заказ бота demo01",
          items: [{ name: "AirPods Pro 3 🇺🇸 США", price: 24990, purchase: 21000, warranty: "1 год" }, { name: "Чехол MagSafe", price: 4990, purchase: 2500 }], total: 26980, promo: { code: "BD-DEMO", amount: 3000 } },
        { when: "25.09 18:05", who: "", phone: "", src: "сайт · Альфа-Банк", ref: "заказ с сайта №A-1024", items: [{ name: "iPhone 17 128Gb Black (🇺🇸 США S1)", price: 61900 }], total: 61900, promo: null });
      if (!DEMO) {
        const r = await fetch(CFG.botOrders + "?dates=" + dates.join(","), { headers: { Authorization: "Bearer " + S.token } });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || "бот не ответил (" + r.status + ")");
        for (const o of j.orders) out.push({ at: o.createdAt, when: new Date(o.createdAt + 3 * 3600e3).toISOString().slice(5, 16).replace("T", " ").replace(/^(\d\d)-(\d\d)/, "$2.$1"),
          who: o.customer?.name || o.customer?.label || "", user: o.customer?.username || "", phone: o.customer?.phone || "",
          src: "бот" + (o.source && o.source !== "бот" ? " · " + o.source : "") + (o.backfilled === true ? " · цена по текущему прайсу, проверьте" : ""), ref: "заказ бота " + o.id,
          items: (o.items || []).filter(x => x.kind !== "service").map(x => ({ name: x.name, price: x.price, purchase: x.purchase, warranty: x.warranty })),
          total: o.total, promo: o.promo });
        // оплаченные заказы с сайта — из листа той же книги
        const v = await api(`/values/${encodeURIComponent(`'${CFG.siteOrdersSheet}'!A2:G`)}`).catch(() => ({ values: [] }));
        const ru = dates.map(isoToRu);
        for (const row of v.values || []) {
          const [when, num, , pay, items, sum, src] = row.map(x => String(x ?? ""));
          if (!ru.some(d => when.startsWith(d))) continue;
          out.push({ at: 0, when: when.slice(0, 5) + " " + when.slice(11, 16), who: "", phone: "", src: "сайт · " + (src || pay || "оплачен"), ref: "заказ с сайта №" + num,
            items: items.split(/;\s*/).filter(Boolean).map(t => { const m = t.match(/^(.*?)\s+—\s+([\d\s ]+)\s*₽/); return m ? { name: m[1].trim(), price: toNum(m[2]) } : { name: t.trim(), price: null }; }),
            total: toNum(sum), promo: null });
        }
      }
      if (epoch !== (S.newEpoch || 0) || S.imp !== loading) return;
      S.imp.orders = out.filter(o => o.items.length);
    } catch (e) {
      if (epoch !== (S.newEpoch || 0) || S.imp !== loading) return;
      S.imp.error = "Не удалось загрузить: " + e.message;
    }
    S.imp.loading = false; render();
  }
  // Выбранный заказ → поля новой продажи: клиент, по устройству на каждую позицию
  // (несколько позиций — «несколько устройств»), цены и закупка, промокод — в комментарий
  // и вычтен из первой позиции, чтобы сумма сделки совпала с заказом.
  function takeImport(i) {
    const o = S.imp.orders[i]; if (!o) return;
    const set = (c, v) => { if (v != null && String(v) !== "") S.dirty.set("new:" + c, String(v)); };
    set(C.name, o.who); set(C.phone, o.phone);
    const [first, ...rest] = o.items;
    const promo = o.promo ? Number(o.promo.amount) || 0 : 0;
    // Скидка бота бывает трёх видов: промокод, «за несколько товаров» (bundle) и акция
    // (offer). Бот считает её сам и отдаёт в o.pricing.discount, а цены позиций УЖЕ со
    // скидкой. Раньше в CRM доходил только промокод (и то молча вычитался из первой
    // позиции), а скидка за несколько товаров не виднела вовсе (владелец 26.11.2026).
    const hasPricing = Boolean(o.pricing);
    const disc = hasPricing && o.pricing.discount ? Number(o.pricing.discount.amount) || 0 : promo;
    const kindRu = { promo: "промокод", bundle: "за несколько товаров", offer: "акция" }[(hasPricing && o.pricing.discount?.kind) || (promo ? "promo" : "")] || "";
    const priced = o.items.filter(x => x.price != null), sumP = priced.reduce((a, x) => a + x.price, 0);
    let left = hasPricing ? 0 : Math.max(0, Math.min(promo, sumP)); const cut = new Map();
    if (!hasPricing) priced.forEach((x, i) => { const c = i === priced.length - 1 ? left : Math.round(promo * x.price / (sumP || 1)); cut.set(x, Math.max(0, Math.min(c, left))); left -= cut.get(x); });
    set(C.device, first.name); set(C.total, first.price != null ? String(Math.max(0, first.price - (cut.get(first) || 0))) : "");
    if (disc) set(C.discount, disc + " ₽");
    set(C.partCost, first.purchase || ""); set(C.warranty, first.warranty || "");
    const pre = o.items.filter(x => x.preorder).map(x => x.name);
    set(C.comment, [o.ref + (o.user ? " (@" + o.user + ")" : ""),
      disc ? `скидка ${disc.toLocaleString("ru-RU")} ₽${kindRu ? " (" + kindRu + ")" : ""}` + (hasPricing ? " — цены позиций уже со скидкой" : " — разложена по позициям") : "",
      pre.length ? "под заказ: " + pre.join(", ") : ""].filter(Boolean).join("; "));
    if (pre.length) set(C.status, "Заказ создан");
    S.extra = rest.map(x => ({ [C.device]: x.name, [C.total]: x.price != null ? String(Math.max(0, x.price - (cut.get(x) || 0))) : "", [C.partCost]: x.purchase ? String(x.purchase) : "", [C.warranty]: x.warranty || "" }));
    S.multi = S.extra.length > 0;
    S.imp = { open: false };
    render(); window.scrollTo(0, 0);
    const noPrice = o.items.filter(x => x.price == null).length;
    toast(`Подставлен ${o.ref}${noPrice ? ` — у ${noPrice} поз. нет цены, впишите` : ""}${o.phone ? "" : " · телефона нет, впишите"}`, null, true);
  }

  function renderCard(num) {
    const r = S.byNum.get(num);
    if (!r) return renderShell(`<div class="empty">Сделка №${esc(num)} не найдена<div class="row" style="justify-content:center"><a class="btn" href="#">К списку</a></div></div>`, { search: false });
    readRowLive(r); // строка из кэша — перечитать вживую до действий (v156)
    const st = cell(r, C.status), dk = dealKey(cell(r, C.type));
    // Шапка: номер, когда принят и сколько дней, тип (если не ремонт), статус с датой смены.
    const accepted = String(cell(r, C.date)).slice(0, 10), age = daysSince(cell(r, C.date)), since = statusSince(r);
    const head = `<div class="card-head" style="margin-top:12px"><a class="iconbtn" href="#" aria-label="Назад">←</a>
      <h1>№${esc(num)}</h1>
      ${accepted ? `<span class="head-meta">принят <b>${esc(accepted)}</b>${age != null ? ` · ${age === 0 ? "сегодня" : age + " дн."}` : ""}</span>` : ""}
      ${dk !== "repair" ? `<span class="chip">${esc(cell(r, C.type))}</span>` : ""}<span class="chip chip--big chip--${statusKind(st)}">${esc(stLabel(st) || "без статуса")}${since ? `<small>с ${esc(since)}</small>` : ""}</span>${dk==='repair'&&!isFinal(st)&&!isReady(st)?'<button class="btn btn--ghost btn--sm" data-act="approvalopen">Согласовать с клиентом</button><button class="btn btn--ghost btn--sm" data-act="passwordopen">Запросить пароль</button>':''}</div>`;
    // Согласование может быть недоступно, и короткого тоста на телефоне не видно:
    // причину держим строкой под шапкой, пока она не исчезнет сама (09.12).
    const canApprove = dk === 'repair' && !isFinal(st) && !isReady(st), approveNote = canApprove && !S.approval ? approvalGuardNote(r) : '';
    renderShell(head + (approveNote ? `<p class="approval-error">${esc(approveNote)}</p>` : '') + reminderOrigin(r) + groupBlock(r) + cardBody(r.row, r, false), { search: false });
    saveBar(r.row, `data-num="${esc(num)}"`);
    if(S.approval)renderApproval();
  }

  const approvalRules=()=>globalThis.IRON_APPROVAL_RULES;
  // Закрытые состояния, после которых прошлый запрос только мешает: панель открывалась на
  // нём, всё серое, «Отправить» недоступна (владелец 09.12: «не работает форма согласования»).
  const approvalRestart = new Set(["cancelled", "stale", "expired", "declined"]);
  const approvalClosedText = { cancelled: "запрос отменён", stale: "данные заказа изменились", expired: "срок запроса истёк", declined: "клиент отказался" };
  const approvalDate = v => { const d = new Date(v); return isNaN(d) ? "" : d.toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" }); };
  // Причина, по которой согласование сейчас недоступно. Одна и та же строка и для тоста,
  // и для постоянной подсказки в карточке: короткого тоста на телефоне не видно (09.12).
  function approvalGuardNote(r) {
    const dirty = [...S.dirty.keys()].some(k => k.startsWith(r.row + ":")), sk = skPending(r.row).length;
    if (dirty || sk) return "Есть несохранённые изменения заказа" + (sk ? " и запчасти склада, которые надо провести" : "") + " — сохраните заказ, и «Согласовать с клиентом» заработает.";
    if (!approvalOrder(r).phones.length) return "У заказа нет телефона клиента — впишите номер и сохраните заказ, тогда согласование станет доступно.";
    return "";
  }
  function approvalOrder(r){return {number:String(cell(r,C.num)),row:r.row,name:cell(r,C.name),device:cell(r,C.device),master:cell(r,C.master),status:cell(r,C.status),total:cell(r,C.total),type:cell(r,C.type),work:cell(r,C.work),issue:cell(r,C.issue),parts:cell(r,C.parts),serviceMeta:cell(r,C.serviceMeta),phones:[...new Set([...phones(cell(r,C.phone)),...phones(cell(r,C.contactPhone))].map(x=>x.d))]};}
  const approvalRange=r=>encodeURIComponent("'"+approvalRules().sheet+"'!"+r);
  async function approvalApi(path,opts){
    const write=!!opts?.method,key=write?'crm.approvals.writeAfter':'crm.approvals.readAfter';
    const paused=until=>Object.assign(Error('Google временно ограничил '+(write?'запись':'чтение')+
      ' таблицы. '+(write?'Повторите действие после ':'Проверим снова после ')+new Date(until).toLocaleTimeString('ru-RU')+'.'),{code:429,until});
    const until=Number(store.get(key));
    if(until>Date.now())throw paused(until);
    try{return await api(path,opts);}
    catch(e){
      if(e.code!==429)throw e;
      const delay=/^\d+$/.test(e.retryAfter||'')?Number(e.retryAfter)*1000:Date.parse(e.retryAfter)-Date.now();
      const retry=Date.now()+Math.max(60000,delay||0);
      store.set(key,retry);throw paused(retry);
    }
  }
  async function approvalRows(){const j=await approvalApi('/values/'+approvalRange('A2:F'));return (j.values||[]).map((v,i)=>{let command={},agent={};try{command=JSON.parse(v[3]||'{}');agent=JSON.parse(v[4]||'{}');}catch{}return {sheetRow:i+2,id:v[0],number:String(v[1]),created:v[2],command,agent};});}
  async function approvalCommand(A,command){
    if(DEMO){A.record.command=command;return;}
    const record=A.record;
    const list=await approvalRows();
    const latest=list.filter(x=>x.number===A.number&&(x.command?.kind||'repair')===A.kind).at(-1);
    if(S.approval!==A||latest?.id!==record.id||latest.sheetRow!==record.sheetRow||
        JSON.stringify(latest.command)!==JSON.stringify(record.command)||
        command.action==='send'&&!approvalCanSubmit({...A,record:latest})){
      throw Object.assign(Error('Запрос уже изменился. Сверяем состояние.'),{changed:true});
    }
    await approvalApi('/values/'+approvalRange('D'+record.sheetRow)+'?valueInputOption=RAW',{method:'PUT',body:JSON.stringify({values:[[JSON.stringify(command)]]})});
    record.command=command;
  }
  // «Сообщить мастеру, что согласовано» (09.12.2026, план93 §11.111). Владелец просит кнопку после
  // согласования с клиентом: когда согласие получено не ответом в переписке (позвонили, написали
  // в другой чат), мастер сидит без разрешения. Сообщение мастеру — ОТДЕЛЬНАЯ строка того же
  // служебного листа (kind «master»), а не правка согласования: редакция и состояние запроса должны
  // остаться прежними, иначе ответ клиента «да» после нажатия кнопки агент прочитал бы как отмену.
  const approvalNoticeOf=(list,record)=>list.filter(x=>x.command?.kind==='master'&&x.command.for===record?.id).at(-1)||null;
  const noticeText=n=>{const a=n?.agent||{};return {drafting:'Отправляем мастеру…',sending:'Отправляем мастеру…',sent:a.notice?.internal?'Мастер — вы, отдельное сообщение не отправляли':'Мастеру сообщено о согласовании',failed:'Мастеру не ушло: '+(a.error||'проверьте переписку мастера'),uncertain:'Отправку мастеру нужно проверить в переписке — агент её не повторяет',cancelled:'Отменено'}[a.state]||'';};
  async function notifyMaster(A=S.approval){
    if(!A||A.busy||A.replaced||!A.record)return;
    if(!A.order.master)return toast('Сначала назначьте мастера в заказе',null,true);
    A.busy=true;A.error='';renderApproval();
    try{
      const id=crypto.randomUUID(),created=new Date().toISOString(),command={v:1,kind:'master',action:'notify',revision:1,for:A.record.id,actor:S.email};
      const record={id,number:A.number,created,command,agent:{}};
      if(DEMO)record.agent={state:'sent',notice:{revision:1,at:created},updatedAt:created};
      else{const j=await approvalApi('/values/'+approvalRange('A:D')+':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',{method:'POST',body:JSON.stringify({values:[[id,A.number,created,JSON.stringify(command)]]})});record.sheetRow=+j.updates?.updatedRange?.match(/!A(\d+)/)?.[1];if(!record.sheetRow)throw Error('Не удалось определить строку сообщения мастеру');}
      A.notice=record;
      if(!DEMO){clearTimeout(A.poll);A.poll=setTimeout(()=>pollApproval(A),1500);}
    }catch(e){A.error=e.message;}
    finally{A.busy=false;if(S.approval===A)renderApproval();}
  }
  async function openApproval(kind='repair'){
    const r=S.byNum.get(location.hash.slice(2));if(!r||!approvalRules().active(approvalOrder(r)))return toast('Согласование доступно для незавершённого ремонта',null,true);
    const blockedBy=approvalGuardNote(r);if(blockedBy)return toast(blockedBy,null,true);
    const A=S.approval={kind,number:String(cell(r,C.num)),order:approvalOrder(r),r,form:{plan:'',total:'',note:'',autoStart:true,stage:'diagnosis',phone:Customer.targets(notificationData(r.row,r),'status')[0]?.d||approvalOrder(r).phones[0],address:''},touched:{},busy:true,error:''};renderApproval();
    try {
      if (!DEMO) {
        const list = await approvalRows();
        if (S.approval !== A) return;
        A.record = list.filter(x => x.number === A.number && (x.command.kind || 'repair') === kind).at(-1);
        A.notice = approvalNoticeOf(list, A.record);
      }
      if (!A.record) {
        await newApproval(A);
      } else if (approvalRestart.has(A.record.agent?.state)) {
        // Прошлый запрос закрыт (отменён, устарел, клиент отказал). Раньше панель открывалась
        // именно на нём: все поля серые, «Отправить клиенту» недоступна, а выход — маленькая
        // «Новый запрос» внизу; владелец 09.12 принял это за поломку формы. Теперь новый
        // черновик создаётся сразу, прежняя запись остаётся в листе и в истории заказа.
        const closed = A.record, when = approvalDate(closed.created), payload = closed.command?.payload || {};
        for (const key of ['plan', 'note', 'autoStart', 'stage']) if (payload[key] != null) A.form[key] = payload[key];
        if (payload.total != null) A.form.total = String(payload.total);
        if (A.order.phones.includes(closed.command?.phone)) A.form.phone = closed.command.phone;
        A.closedNote = `Прежний запрос${when ? ` от ${when}` : ""}: ${approvalClosedText[closed.agent.state]}. Создан новый черновик — ${kind==='password'?'проверьте получателя и текст.':'проверьте план и сумму.'}`;
        await newApproval(A);
      } else {
        // A ready draft can arrive before the first poll. Restore its form even
        // when all subsequent polls return the exact same row.
        if (A.order.phones.includes(A.record.command.phone)) A.form.phone = A.record.command.phone;
        applyApprovalProposal(A);
        const payload = A.record.command.payload;
        if (payload) {
          for (const key of Object.keys(A.form)) {
            if (payload[key] != null) A.form[key] = key === 'total' ? String(payload[key]) : payload[key];
          }
        }
        A.poll=setTimeout(()=>pollApproval(A),3000);
      }
    } catch (e) {
      A.error = e.message;
    } finally {
      A.busy = false;
      if (S.approval === A) renderApproval();
    }
  }
  async function newApproval(A=S.approval){
    if(!A)return;clearTimeout(A.poll);A.busy=true;A.error='';renderApproval();
    try{
      if(!DEMO){const j=await approvalApi('/values/'+encodeURIComponent(`'${CFG.sheet}'!A${A.r.row}:${CFG.lastCol}${A.r.row}`)+'?valueRenderOption=FORMATTED_VALUE');if(String(j.values?.[0]?.[0])!==A.number)throw Error('Строка заказа изменилась. Обновите базу.');A.r.cells=j.values[0];index(A.r);A.order=approvalOrder(A.r);if(!A.order.phones.includes(A.form.phone))A.form.phone=A.order.phones[0]||'';if(!approvalRules().active(A.order))throw Error('Заказ уже завершён или не является ремонтом.');}
      if(A.record&&!['accepted','accepted_manual','cancelled','declined','stale','expired'].includes(A.record.agent?.state))await approvalCommand(A,{...A.record.command,action:'cancel',revision:(A.record.command.revision||0)+1});
      const id=crypto.randomUUID(),created=new Date().toISOString(),command={v:1,kind:A.kind,action:'draft',revision:1,expected:approvalRules().snapshot(A.order),phone:A.form.phone,stage:A.form.stage,actor:S.email};
      const record={id,number:A.number,created,command,agent:{state:'drafting'}};
      if(DEMO)record.agent={state:'ready',revision:1,expected:command.expected,proposal:{plan:A.kind==='password'?'':cell(A.r,C.work)||'Диагностика и ремонт устройства по согласованному плану',total:A.kind==='password'?null:toNum(cell(A.r,C.total)),source:['Демонстрационные данные. Реальным клиентам сообщения не отправляются.'],targets:[{address:'tg:demo',label:'Telegram'},{address:'wa:demo',label:'WhatsApp'}]}};
      else{const j=await approvalApi('/values/'+approvalRange('A:D')+':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',{method:'POST',body:JSON.stringify({values:[[id,A.number,created,JSON.stringify(command)]]})});record.sheetRow=+j.updates?.updatedRange?.match(/!A(\d+)/)?.[1];if(!record.sheetRow)throw Error('Не удалось определить строку согласования');}
      A.record=record;A.notice=null;A.verifying=false;A.replaced=false;A.delayed=false;applyApprovalProposal(A);if(!DEMO)A.poll=setTimeout(()=>pollApproval(A),3000);
    }catch(e){A.error=e.message;}finally{A.busy=false;if(S.approval===A)renderApproval();}
  }
  function approvalTargets(A){
    const phone=A.form.phone,proposal=A.record?.agent?.proposal,rules=approvalRules();
    if(!A.record||!A.order.phones.includes(phone))return [];
    const known=proposal?.targetsByPhone?.[phone]??(phone===A.record.command.phone?proposal?.targets:undefined);
    const direct=rules.phoneTargets(phone);
    if(A.kind==='password'&&!proposal&&!approvalCanSubmit(A)&&!A.record.command.manual)return [];
    const targets=known?.length?[...known]:[...direct];
    // Позднее предложение не переключает выбранный владельцем способ доставки.
    const picked=direct.find(x=>x.address===A.form.address);
    if(picked&&(A.touched.address||A.record.command.payload)&&!targets.some(x=>x.address===picked.address))targets.push(picked);
    if(A.kind==='repair'&&rules.deliveryAddresses(targets,rules.bothChannels).length)targets.push({address:rules.bothChannels,label:'Telegram и WhatsApp'});
    return targets;
  }
  function applyApprovalProposal(A){
    const p=A.record?.agent?.proposal;
    if(A.record?.command?.action==='draft'){
      for(const key of ['plan','total'])if(!A.touched[key]&&p?.[key]!=null)A.form[key]=String(p[key]);
    }
    const targets=approvalTargets(A);
    if(!targets.some(x=>x.address===A.form.address))A.form.address=targets[0]?.address||'';
  }
  function approvalCanSubmit(A){
    const command=A.record?.command,agent=A.record?.agent||{};
    if(A.verifying||A.replaced||command?.action!=='draft')return false;
    if(agent.state==='ready')return agent.revision===command.revision;
    return command.kind===A.kind&&command.v===1&&command.revision===1&&
      (!agent.state||agent.state==='drafting')&&(agent.revision==null||agent.revision===1)&&
      !!command.expected&&!agent.sendIntentAt&&!agent.offer&&!agent.sentText&&!agent.receipt&&!agent.deliveries?.length;
  }
  function approvalDelayed(A){
    const c=A.record?.command;
    return c?.action==='send'&&Date.now()-Date.parse(c.queuedAt||A.record.created)>60000;
  }
  async function pollApproval(A,once=false){
    clearTimeout(A.poll);
    if(S.approval!==A||A.polling||A.busy)return;
    if(!A.record||A.replaced)return openApproval(A.kind);
    if(document.visibilityState==='hidden'){A.poll=setTimeout(()=>pollApproval(A),30000);return;}
    A.polling=true;
    const recordAtStart=A.record,revision=recordAtStart.command.revision;
    let delay=0;
    try{
      const list=await approvalRows();
      if(S.approval!==A||A.busy||A.record!==recordAtStart||A.record.command.revision!==revision)return;
      const record=list.find(x=>x.id===recordAtStart.id&&x.number===A.number);
      const latest=list.filter(x=>x.number===A.number&&(x.command?.kind||'repair')===A.kind).at(-1);
      if(!record||latest?.id!==recordAtStart.id){
        A.replaced=true;A.error='В другой вкладке изменили запрос. Нажмите «Обновить состояние», чтобы открыть актуальный.';renderApproval();return;
      }
      if(record.command.revision<revision)return;
      const notice=approvalNoticeOf(list,record),wasVerifying=A.verifying;
      const changed=JSON.stringify(record)!==JSON.stringify(recordAtStart);
      const refresh=changed||wasVerifying||A.pollError||JSON.stringify(notice)!==JSON.stringify(A.notice||null)||A.delayed!==approvalDelayed(A);
      A.notice=notice;A.verifying=false;A.delayed=approvalDelayed(A);
      if(A.pollError||wasVerifying||changed)A.error='';
      A.pollError=false;
      if(changed){
        A.record=record;
        if(record.command.action==='send'&&record.command.payload){
          Object.assign(A.form,record.command.payload,{total:String(record.command.payload.total??'')});
        }
        applyApprovalProposal(A);
      }
      if(wasVerifying&&record.command.action==='draft')A.error='Команда отправки не записана. Проверьте текст и нажмите «Отправить» ещё раз.';
      const state=record.agent?.state;
      if(['accepted','accepted_manual','password_received'].includes(state)&&A.syncedAt!==record.agent.updatedAt&&
          ![...S.dirty.keys()].some(k=>k.startsWith(A.r.row+':'))){
        const j=await approvalApi('/values/'+encodeURIComponent("'"+CFG.sheet+"'!A"+A.r.row+':'+CFG.lastCol+A.r.row)+'?valueRenderOption=FORMATTED_VALUE');
        if(String(j.values?.[0]?.[0])===A.number&&S.approval===A){
          A.r.cells=j.values[0];index(A.r);A.order=approvalOrder(A.r);A.syncedAt=record.agent.updatedAt;renderCard(A.number);
        }
      }
      if(refresh&&S.approval===A)renderApproval();
    }catch(e){
      if(S.approval!==A||A.record!==recordAtStart||A.busy)return;
      A.pollError=true;A.error=e.message;delay=(e.until||0)-Date.now();renderApproval();
    }finally{
      A.polling=false;
      if(!once&&S.approval===A&&!A.replaced&&!A.busy){
        const noticePending=!!A.notice&&!['sent','failed','uncertain','cancelled'].includes(A.notice.agent?.state||'');
        const pending=A.record.command.action==='send'&&['drafting','ready','sending'].includes(A.record.agent?.state||'drafting');
        clearTimeout(A.poll);
        A.poll=setTimeout(()=>pollApproval(A),Math.max(delay,noticePending||pending||A.verifying?3000:10000));
      }
    }
  }
  async function sendApproval(){
    const A=S.approval;if(!A||A.busy||!approvalCanSubmit(A))return;
    const f=A.form,total=approvalRules().amount(f.total),password=A.kind==='password';
    if(!A.order.master||!A.order.phones.includes(f.phone)||!approvalTargets(A).some(x=>x.address===f.address))return toast('Проверьте мастера, номер и канал отправки');
    if(!password&&(!f.plan.trim()||total==null))return toast('Проверьте работы и стоимость для клиента');
    clearTimeout(A.poll);A.busy=true;A.sending=true;A.error='';renderApproval();
    try{
      const draft=A.record.command;
      const command={...draft,action:'send',basedOn:draft.revision,revision:draft.revision+1,payload:{...f,total},actor:S.email,queuedAt:new Date().toISOString()};
      command.phone=f.phone;
      if(A.record.agent?.state!=='ready')command.manual=true;
      await approvalCommand(A,command);
      if(DEMO)A.record.agent={...A.record.agent,state:'awaiting',offer:{...f,total,addresses:[f.address]},sentAt:new Date().toISOString(),sentText:password?passwordPreview(A):approvalRules().message({id:A.record.id,number:A.number,device:A.order.device,...f,total})};
    }catch(e){
      A.verifying=e.code!==429;
      A.error=A.verifying?(e.changed?e.message:'Не удалось подтвердить запись команды. Сверяем состояние.'):e.message+' Команда не записана.';
    }finally{
      A.busy=false;A.sending=false;
      if(S.approval===A){renderApproval();if(!DEMO)A.poll=setTimeout(()=>pollApproval(A),1500);}
    }
  }
  function passwordPreview(A){const proxy=phones(cell(A.r,C.contactPhone)).some(x=>x.d===A.form.phone)&&!phones(cell(A.r,C.phone)).some(x=>x.d===A.form.phone);return approvalRules().passwordMessage({number:A.number,device:A.order.device,firstName:Customer.personName(cell(A.r,proxy?C.contactName:C.name)),note:A.form.note});}
  function renderApproval(){
    const A=S.approval;if(!A)return;
    const old=$app.querySelector('.approval-overlay'),focus=document.activeElement,field=focus?.dataset?.approvalField,pos=focus?.selectionStart,scroll=old?.querySelector('.approval-panel')?.scrollTop||0;
    old?.remove();
    const password=A.kind==='password',f=A.form,agent=A.record?.agent||{},action=A.record?.command?.action;
    const phase=agent.state||'drafting',queued=action==='send'&&['drafting','ready'].includes(phase);
    const pendingSend=A.sending||queued||A.verifying,ready=approvalCanSubmit(A);
    const terminal=['accepted','accepted_manual','declined','cancelled','stale','expired','error','send_uncertain','master_uncertain','password_received','password_personal','password_uncertain'].includes(phase);
    const names={drafting:'Агент готовит предложение по заказу и переписке мастера…',ready:'Предложение готово — проверьте и отредактируйте',sending:'Отправляем клиенту…',awaiting:'Сообщение отправлено. Ждём решения клиента',accepting:'Фиксируем согласие и передаём мастеру…',accepted:'Клиент согласовал. Заказ в работе, мастер уведомлён',accepted_manual:'Клиент согласовал. Дальнейший запуск оставлен вам',declined:'Клиент отказался от предложенных работ',cancelled:'Запрос отменён',stale:'Данные изменились — нужен новый запрос',expired:'Срок запроса истёк',send_uncertain:'Доставку клиенту нужно проверить в переписке',master_uncertain:'Согласие получено — проверьте передачу мастеру',error:'Не удалось завершить действие',password_processing:'Записываем код в заказ и передаём мастеру…',password_received:'Код записан в заказ и передан мастеру',password_personal:'Клиент не передаёт код — предложен личный ввод',password_uncertain:'Запись кода или передачу мастеру нужно проверить'};
    if(password){names.drafting='Готовим запрос кода устройства…';names.ready='Запрос готов — проверьте получателя и текст';names.sending='Отправляем запрос…';names.awaiting='Запрос отправлен';if(agent.passwordReceipt?.internal)names.password_received='Код записан в заказ';}
    let stateText=names[phase]||phase;
    if(!A.record)stateText=A.busy?'Открываем запрос…':'Не удалось открыть запрос. Нажмите «Обновить состояние».';
    else if(A.replaced)stateText='Открыт прежний запрос';
    else if(A.verifying)stateText='Проверяем, записалась ли команда отправки…';
    else if(action==='cancel'&&!terminal)stateText='Отменяем запрос…';
    else if(A.sending)stateText='Сохраняем запрос на отправку…';
    else if(queued)stateText=approvalDelayed(A)?'Отправка задерживается. Запрос уже в очереди, повторно отправлять не нужно.':
      'Запрос в очереди. Перед отправкой агент проверит заказ и получателя.';
    else if(password&&phase==='drafting'&&ready)stateText='Проверьте получателя, канал и сообщение.';
    else if(!password&&phase==='drafting'&&ready){
      stateText=f.plan.trim()&&approvalRules().amount(f.total)!=null
        ?'Проверьте получателя, работы и сумму. Ждать подсказки агента не нужно.'
        :'Укажите работы и цену. Отправить можно сразу, пока агент готовит подсказку.';
    }
    else if(!password&&phase==='drafting')stateText='Не удалось подтвердить черновик. Обновите состояние запроса.';
    const total=approvalRules().amount(f.total),preview=password?passwordPreview(A):total!=null&&f.plan.trim()?approvalRules().message({id:A.record?.id||'preview',number:A.number,device:A.order.device,...f,total}):'Заполните план работ и клиентскую стоимость.';
    const recipients=A.order.phones.map(p=>({v:p,t:Customer.format(p)+(phones(cell(A.r,C.contactPhone)).some(x=>x.d===p)?' · контакт для связи':' · клиент')}));
    const targets=approvalTargets(A);
    const controls=!A.record||A.replaced||action==='cancel'||terminal||['sending','awaiting','accepting','password_processing'].includes(phase)||pendingSend||A.busy;
    const priceChoices=agent.proposal?.prices||[],invalidTotal=!password&&f.total.trim()!==''&&total==null;
    // Почему «Отправить» серая — вслух, а не догадками (владелец 09.12: «форма не работает»).
    const blocking=[];
    if(!ready&&!controls)blocking.push('обновите состояние черновика');
    if(!A.order.master)blocking.push('в заказе не назначен мастер');
    if(!A.order.phones.includes(f.phone))blocking.push('получатель не относится к этому заказу');
    if(!targets.some(x=>x.address===f.address))blocking.push('не выбран канал отправки');
    if(!password&&(!f.plan.trim()||total==null))blocking.push('нужны перечисленные работы и стоимость для клиента');
    const blockedLine=blocking.length&&!controls?`<p class="approval-error">Отправка недоступна: ${esc(blocking.join('; '))}.</p>`:'';
    // Кнопка «Сообщить мастеру, что согласовано»: доступна, когда клиенту уже уходило предложение.
    const canNotifyMaster=!password&&!A.replaced&&!!agent.offer&&['awaiting','accepted','accepted_manual','master_uncertain'].includes(phase)&&A.record?.command?.action==='send';
    const noticeState=A.notice?.agent?.state||'';
    const noticeLine=canNotifyMaster&&noticeState?`<p class="note">${esc(noticeText(A.notice))}${noticeState==='sent'&&A.notice.agent.notice?.confirmedByClient===false?' — подтверждение владельца, не ответ клиента':''}</p>`:'';
    const masterButton=canNotifyMaster?`<button class="btn btn--ghost" data-act="approvalmaster" ${['drafting','sending'].includes(noticeState)?'disabled':''}>${noticeState==='sent'?'Сообщить мастеру ещё раз':'Сообщить мастеру, что согласовано'}</button>`:'';
    const sentTo=(agent.offer?.addresses||[]).map(address=>{
      const channel={tg:'Telegram',wa:'WhatsApp',max:'MAX'}[approvalRules().recipientChannel(address)]||'Канал';
      const d=agent.deliveries?.find(item=>item.address===address);
      const time=Number.isFinite(Date.parse(d?.at))?' в '+new Date(d.at).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК':'';
      const result=d?.receipt?.ok?'отправлено'+time:
        d?.receipt?.причина==='WhatsApp не подключён'?'нет подключения, сообщение не отправлено':
        phase==='sending'&&!d?'отправляем…':'отправка не подтверждена';
      return {channel,ok:!!d?.receipt?.ok,result};
    });
    const successful=sentTo.filter(x=>x.ok);
    if(phase==='awaiting'&&sentTo.length>1&&successful.length===1){
      stateText='Сообщение отправлено только в '+successful[0].channel+'. Ждём решения клиента.';
    }
    const delivery=agent.deliveries?.length&&sentTo.length
      ? '<p class="note">'+sentTo.map(x=>esc(x.channel+' — '+x.result)).join('<br>')+'</p>':'';
    const sendLabel=A.verifying?'Проверяем отправку…':A.sending?'Сохраняем…':queued?'В очереди':
      phase==='sending'?'Отправляем…':phase==='awaiting'?'Ждём ответа':password?'Отправить запрос':'Отправить клиенту';
    const sendTitle=controls?stateText:blocking.length?'Отправка недоступна: '+blocking.join('; '):'Отправить это сообщение клиенту';
    const planFields=password?'':`<label class="field"><span>Что предложить клиенту</span><textarea data-approval-field="plan" ${controls?'disabled':''} maxlength="2000" placeholder="Перечислите предстоящие работы и запчасти">${esc(f.plan)}</textarea></label>${priceChoices.length?`<label class="field"><span>Варианты из прайса</span>${selHtml('data-approval-field="pricePreset"','',[{v:'',t:'Выбрать вариант и стоимость'},...priceChoices.map((p,i)=>({v:String(i),t:p.label+' · '+money(p.value)}))],'Выбрать вариант и стоимость',controls)}</label>`:''}<div class="grid2"><label class="field"><span>Стоимость для клиента, ₽</span><input inputmode="decimal" data-approval-field="total" value="${esc(f.total)}" ${controls?'disabled':''} ${invalidTotal?'aria-invalid="true" aria-describedby="approval-total-help"':''} placeholder="Например, 12 000 ₽">${invalidTotal?'<small id="approval-total-help" class="approval-error">Введите одну сумму в рублях, например 12 000 ₽.</small>':''}</label><label class="field"><span>Этап</span>${selHtml('data-approval-field="stage"',f.stage,[{v:'diagnosis',t:'После диагностики'},{v:'preliminary',t:'Предварительный план'}],'Этап',controls)}</label></div><label class="approval-check"><input type="checkbox" data-approval-field="autoStart" ${f.autoStart?'checked':''} ${controls?'disabled':''}> После согласия — поставить «В работе» и сообщить мастеру</label>`;
    const source=password?'':`<details><summary>На чём основано предложение</summary>${agent.proposal?.diagnosis?`<p>${esc(agent.proposal.diagnosis)}</p>`:''}<div class="approval-source">${(agent.proposal?.source||[]).map(x=>`<p>${esc(x)}</p>`).join('')||'<p class="note">Ожидаем информацию по заказу.</p>'}</div></details>`;
    $app.insertAdjacentHTML('beforeend',`<div class="approval-overlay" role="dialog" aria-modal="true" aria-label="${password?'Запрос пароля':'Согласование с клиентом'}"><section class="approval-panel"><div class="row"><h2>${password?'Запросить пароль':'Согласовать ремонт'} №${esc(A.number)}</h2><button class="btn btn--ghost btn--sm" data-act="approvalclose">Закрыть</button></div><p><b>${esc(A.order.device)}</b> · мастер ${esc(A.order.master||'не назначен')}</p><p class="approval-state">${esc(stateText)}${agent.passwordReceipt?.count?' · вариантов: '+agent.passwordReceipt.count:''}</p>${A.error||agent.error?`<p class="approval-error">${esc(A.error||agent.error)}</p>`:''}${A.closedNote?`<p class="note">${esc(A.closedNote)}</p>`:''}${agent.proposal?.warning?`<p class="note">${esc(agent.proposal.warning)}</p>`:''}${delivery}
      <div class="grid2"><label class="field"><span>Получатель</span>${selHtml('data-approval-field="phone"',f.phone,recipients,'Выберите номер',controls)}</label><label class="field"><span>Куда отправить</span>${selHtml('data-approval-field="address"',f.address,targets.map(x=>({v:x.address,t:x.label})),targets.length?'Выберите канал':'Получаем каналы…',controls||!targets.length)}</label></div>${planFields}<details ${f.note?'open':''}><summary>Дополнение клиенту</summary><label class="field"><textarea data-approval-field="note" maxlength="700" ${controls?'disabled':''}>${esc(f.note)}</textarea></label></details>${source}<h3>Сообщение клиенту</h3><pre class="approval-preview">${esc(agent.sentText||preview)}</pre>${blockedLine}${noticeLine}<div class="row"><button class="btn btn--red" title="${esc(sendTitle)}" data-act="approvalsend" ${ready&&!controls&&!blocking.length?'':'disabled'}>${esc(sendLabel)}</button>${masterButton}${A.record&&!A.busy&&!A.replaced&&!A.verifying&&action!=='cancel'&&!['accepted','accepted_manual','declined','cancelled'].includes(phase)?'<button class="btn btn--ghost" data-act="approvalcancel">Отменить запрос</button>':''}${terminal?'<button class="btn" data-act="approvalnew">Новый запрос</button>':''}<button class="btn btn--ghost btn--sm" data-act="approvalrefresh">Обновить состояние</button></div></section></div>`);
    const panel=$app.querySelector('.approval-panel');if(panel)panel.scrollTop=scroll;
    if(field){const input=$app.querySelector('[data-approval-field="'+field+'"]');if(input){input.focus();try{input.setSelectionRange(pos,pos);}catch{}}}
  }

  function saveBar(key, attrs) {
    const ks = [...S.dirty.keys()].filter(k => k.startsWith(key + ":"));
    const n = ks.length + skPending(key).length, quietSt = isSilent(S.dirty.get(key + ":" + C.status) ?? "");
    const notify = dealKey(S.dirty.get(key + ":" + C.type) ?? (key === "new" ? "" : cell(S.byNum.get(location.hash.slice(2)) || {cells:[]}, C.type))) !== "reminder" && ks.some(k => F[+k.split(":")[1]]?.notify && !(quietSt && +k.split(":")[1] === C.status));
    const isNew = key === "new";
    if (isNew) saveDraft();
    $app.insertAdjacentHTML("beforeend", `<div class="savebar"><div class="savebar__in">
      <button class="btn btn--ghost" data-act="discard" ${n || isNew ? "" : "disabled"}>Отмена</button>
      <button class="btn btn--red" data-act="save" ${attrs} ${n ? "" : "disabled"}>${isNew ? newLabel() : n ? (notify ? `Сохранить и уведомить (${n})` : quietSt ? `Закрыть без уведомления (${n})` : `Сохранить (${n})`) : "Изменений нет"}</button>
    </div></div>`);
  }
  function newLabel() {
    if (dealKey(S.dirty.get("new:" + C.type)) === "reminder") return "Создать напоминание";
    const k = 1 + (S.multi ? S.extra.filter(x => String(x[C.device] ?? "").trim()).length : 0);
    return k > 1 ? `Создать ${k} ${k < 5 ? "заказа" : "заказов"}` : "Создать заказ";
  }
  function refreshSaveBar(key) { if(key==='quote')return; $app.querySelector(".savebar")?.remove(); saveBar(key, location.hash === "#/new" ? 'data-new="1"' : `data-num="${esc(location.hash.slice(2))}"`); }



  // IMEI и S\N, вписанные в «Устройство», — в свою колонку AD (28.09.2026, план 93 §11.22).
  // Тот же разбор, что в scripts/move_device_serials.mjs, которым перенесли 2646 старых номеров.
  var SER_LOOK = { "А": "A", "В": "B", "Е": "E", "К": "K", "М": "M", "Н": "H", "О": "O", "Р": "P", "С": "C", "Т": "T", "Х": "X", "У": "Y",
    "а": "A", "в": "B", "е": "E", "к": "K", "м": "M", "н": "H", "о": "O", "р": "P", "с": "C", "т": "T", "х": "X", "у": "Y" };
  var SER_NB = "(?<![a-zа-яё0-9])", SER_SEP = "[ \\t]*(?:№|#|:|\\.|-|—)?[ \\t]*";
  function serialLine_(e) {
    var found = [], touched = false;
    var rest = e.replace(new RegExp(SER_NB + "(?:imei\\s*[12]?|имей|имэй|ime(?![a-zа-я]))" + SER_SEP + "(\\d[\\d \\-]{9,22}\\d)?", "giu"), function (m, v) {
      if (v) { var d = v.replace(/\D/g, ""); if (d.length < 11) return m; found.push(d); }
      touched = true; return " ";
    });
    rest = rest.replace(new RegExp(SER_NB + "(?:s\\s*[\\\\/|]\\s*n|snid|sn|с\\s*/\\s*н|серийн(?:ый|ик)(?:\\s+номер)?)(?![a-zа-яё])" + SER_SEP + "([0-9A-Za-zА-Яа-яЁё][0-9A-Za-zА-Яа-яЁё\\-]{3,24})?", "giu"), function (m, v) {
      if (v) {
        var s = v.replace(/^[-—]+|[-—]+$/g, "").split("").map(function (ch) { return SER_LOOK[ch] || ch; }).join("").toUpperCase();
        if (!/^[0-9A-Z-]{5,25}$/.test(s) || !/\d/.test(s)) return m;
        found.push(s);
      }
      touched = true; return " ";
    });
    rest = rest.replace(/(?<![\d\p{L}_])(\d{15})(?![\d\p{L}_])/gu, function (m, d) { found.push(d); touched = true; return " "; });
    if (!touched) return { rest: e, found: found };
    return { rest: rest.replace(/[ \t]{2,}/g, " ").replace(/^[ \t,;:\-—]+|[ \t,;:\-—]+$/g, ""), found: found };
  }
  /** → { rest: устройство без номеров, ad: номера для AD } или null, если номеров и подписей нет. */
  function splitDeviceSerial_(e) {
    var lines = String(e == null ? "" : e).split("\n"), keep = [], pairs = [], dev = "", touched = false;
    lines.forEach(function (line) {
      var p = serialLine_(line); if (p.rest !== line) touched = true;
      var tidy = p.rest.replace(/[ \t]{2,}/g, " ").trim();
      if (tidy) { keep.push(tidy); dev = tidy; }
      p.found.forEach(function (f) { if (!pairs.some(function (x) { return x.v === f; })) pairs.push({ dev: dev, v: f }); });
    });
    if (!touched) return null;
    var devs = {}; pairs.forEach(function (x) { if (x.dev) devs[x.dev] = 1; });
    var many = Object.keys(devs).length > 1;
    var ad = pairs.map(function (x) { return (many && x.dev ? x.dev + ": " : "") + x.v; }).join("; ");
    var rest = keep.join("\n").trim();
    return { rest: rest || (pairs.length ? String(e).trim() : ""), ad: ad };
  }
  function mergeSerials_(old, add) {
    old = String(old == null ? "" : old).trim(); if (!add) return old; if (!old) return add;
    var missing = add.split("; ").filter(function (x) { return old.indexOf(x.split(": ").pop()) === -1; });
    return missing.length ? old + "; " + missing.join("; ") : old;
  }


  // ── автоисправление опечаток, как на клавиатуре телефона (v27, 29.09.2026) ──────
  // Владелец: подчёркивание есть, а правой кнопкой не исправляется. Подсказки правой кнопкой
  // даёт проверка орфографии самой macOS, оболочка на неё не влияет. Поэтому исправляем
  // сами через Яндекс.Спеллер (бесплатный, CORS открыт): дописал слово и поставил пробел
  // или знак — опечатка заменяется сразу, под полем «исправлено: … · вернуть». «Вернуть»
  // запоминает слово на этом устройстве. Уходит в Яндекс только само слово; при выходе из
  // «Неисправности» и «Работ» — текст поля целиком, оставшиеся ошибки — кнопками.
  // 29.09.2026 через спеллер прогнали 1003 частых слова базы: 77 помечены, почти все —
  // настоящие опечатки («необходма» ×76, «соглосовано» ×43, «профилкатика» ×34). Жаргон и
  // имена, которые он путает, — в SPELL_KEEP.
  const SPELL_URL = "https://speller.yandex.net/services/spellservice.json/checkText";
  const SPELL_COLS = [C.issue, C.work, C.comment, C.warranty];
  const SPELL_KEEP = new Set(["пробит", "оригчип", "скаймоби", "диспа", "дисп", "симкарту", "симкарта", "вайфай", "витали", "виталя", "тинькоф", "вотсапп", "ватсап",
    "вебкамеры", "вебкамера", "партслог", "либерти", "педант", "флорид", "тристар", "тайпси", "магсейф", "буткамп", "лвдс", "хдд", "ссд", "озу", "гпу", "юсб",
    "мульта", "матплаты", "матплата", "материнки", "материнка", "проца", "клава", "клавы", "видос", "видоса", "ноут", "комп", "биток", "тачбар", "айклауд",
    "ребол", "реболл", "аудиокодек", "аудиокодека", "подменный", "ремакс", "мосэлсиди"]);
  const spellMine = () => new Set(store.get("crm.spell.keep") || []);
  const spellCache = new Map(); // слово → исправление ("" — слово верное)
  const SPELL_SEP = /[\s.,;:!?)»"]/;
  async function spellWord(w) {
    const k = w.toLowerCase();
    if (spellCache.has(k)) return spellCache.get(k);
    const j = await fetch(SPELL_URL + "?lang=ru,en&options=518&text=" + encodeURIComponent(w)).then(r => r.json()).catch(() => null);
    const fix = j?.[0]?.s?.[0] || "";
    spellCache.set(k, fix);
    return fix;
  }
  function spellSkip(w) {
    const k = w.toLowerCase().replace(/ё/g, "е");
    return w.length < 4 || /\d/.test(w) || (w === w.toUpperCase() && /[A-ZА-ЯЁ]/.test(w)) || SPELL_KEEP.has(k) || spellMine().has(k);
  }
  // Заменить кусок текста в поле, не ломая Ctrl+Z: execCommand делает правку «как набранную».
  function spellReplace(el, start, end, text) {
    const caret = el.selectionStart, delta = text.length - (end - start);
    el.focus({ preventScroll: true }); el.setSelectionRange(start, end);
    if (!document.execCommand("insertText", false, text)) { el.setRangeText(text, start, end, "end"); el.dispatchEvent(new Event("input", { bubbles: true })); }
    const pos = caret >= end ? caret + delta : caret; el.setSelectionRange(pos, pos);
  }
  const matchCase = (orig, fix) => orig[0] === orig[0].toUpperCase() && orig[0] !== orig[0].toLowerCase() ? fix[0].toUpperCase() + fix.slice(1) : fix;
  function spellNote(el, html) {
    const host = el.closest(".field") || el.parentElement; if (!host) return;
    let n = host.querySelector(":scope > .spellnote");
    if (!html) { n?.remove(); return; }
    if (!n) { n = document.createElement("div"); n.className = "spellnote"; host.appendChild(n); }
    n.innerHTML = html;
  }
  const isSpellField = el => (el.tagName === "TEXTAREA" || el.tagName === "INPUT") && (SPELL_COLS.includes(+el.dataset.edit) || (el.dataset.extra != null && SPELL_COLS.includes(+el.dataset.col)) || el.dataset.pf === "name");
  document.addEventListener("input", async e => {
    const el = e.target;
    if (!isSpellField(el) || el.dataset.edit === undefined && el.dataset.extra === undefined && el.dataset.pf !== "name") return;
    if (!((e.inputType === "insertText" && e.data && SPELL_SEP.test(e.data.slice(-1))) || e.inputType === "insertLineBreak" || e.inputType === "insertParagraph")) return;
    const before = el.value.slice(0, el.selectionStart - 1);
    const m = before.match(/([A-Za-zА-Яа-яЁё]+(?:-[A-Za-zА-Яа-яЁё]+)?)$/); if (!m) return;
    const w = m[1], start = before.length - w.length, end = before.length;
    if (spellSkip(w)) return;
    const fix = await spellWord(w);
    if (!fix || fix.toLowerCase() === w.toLowerCase() || el.value.slice(start, end) !== w) return;
    const put = matchCase(w, fix);
    spellReplace(el, start, end, put);
    spellNote(el, `исправлено: <s>${esc(w)}</s> → <b>${esc(put)}</b> <button type="button" class="linkbtn" data-act="spellundo" data-w="${esc(w)}" data-fix="${esc(put)}" data-at="${start}">вернуть</button>`);
  });
  // Выход из поля: всё, что осталось с ошибками (вставленный текст, слово в конце строки),
  // — кнопками «исправить». Сами не меняем: текст может быть чужим и старым.
  document.addEventListener("focusout", async e => {
    const el = e.target;
    if (!(el.tagName === "TEXTAREA" && [C.issue, C.work].includes(+(el.dataset.edit ?? el.dataset.col)))) return;
    const text = el.value.trim(); if (text.length < 4) return spellNote(el, "");
    const j = await fetch(SPELL_URL, { method: "POST", body: new URLSearchParams({ lang: "ru,en", options: "518", text }) }).then(r => r.json()).catch(() => null);
    const errs = (j || []).filter(x => x.s?.[0] && !spellSkip(x.word)).slice(0, 8);
    if (!errs.length || !document.body.contains(el)) return;
    spellNote(el, `Возможно, опечатки: ${errs.map(x => `<button type="button" class="spellfix" data-act="spellfix" data-w="${esc(x.word)}" data-fix="${esc(matchCase(x.word, x.s[0]))}">${esc(x.word)} → ${esc(matchCase(x.word, x.s[0]))}</button>`).join(" ")}
      ${errs.length > 1 ? `<button type="button" class="linkbtn" data-act="spellfixall">исправить всё</button>` : ""}`);
  });
  function spellFieldOf(btn) { return btn.closest(".field")?.querySelector("textarea, input") || btn.closest(".spellnote")?.parentElement?.querySelector("textarea, input"); }
  function spellApply(el, w, fix) {
    const re = new RegExp("(^|[^A-Za-zА-Яа-яЁё])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-zА-Яа-яЁё])"), m = el.value.match(re);
    if (!m) return false;
    const start = m.index + m[1].length; spellReplace(el, start, start + w.length, fix); return true;
  }


  // ── удаление заказа (v28, 01.10.2026) ─────────────────────────────────────────
  // Строку из листа НЕ вырезаем: от номера строки зависят «История статусов» («Строка N»),
  // реестр назначений бота мастера и ссылки в оболочке — после вырезания все строки ниже
  // съехали бы. Поэтому поля строки очищаются (B–Q и S–AG), номер в A и формула в R
  // остаются. Если удалён последний заказ, следующий новый ляжет в эту же строку с тем же
  // номером. Полная копия строки (как в таблице, с формулами) уходит на лист «Удалённые
  // заказы» — с временем и почтой того, кто удалил; сразу после удаления есть «Вернуть».
  // Клиенту ничего не уходит: дверь не зовётся. В «Историю статусов» — строка «Удалён».
  const TRASH = "Удалённые заказы";
  async function ensureTrash() {
    if (S.trashOk) return;
    const meta = await api("?fields=sheets(properties(sheetId,title,gridProperties(columnCount)))");
    const trash = meta.sheets.find(x => x.properties.title === TRASH)?.properties;
    if (trash && trash.gridProperties.columnCount < C.serviceMeta + 4) await api(":batchUpdate", { method:"POST", body:JSON.stringify({requests:[{appendDimension:{sheetId:trash.sheetId,dimension:"COLUMNS",length:C.serviceMeta + 4 - trash.gridProperties.columnCount}}]}) });
    if (!trash) {
      await api(":batchUpdate", { method: "POST", body: JSON.stringify({ requests: [{ addSheet: { properties: { title: TRASH, gridProperties: { frozenRowCount: 1, columnCount: C.serviceMeta + 4 } } } }] }) });
      const head = (await api(`/values/${A1(0, 1, C.serviceMeta, 1)}`)).values?.[0] || [];
      await api(`/values/${encodeURIComponent(`'${TRASH}'!A1`)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values: [["Когда удалён", "Кто удалил", "Строка", ...head.map(String)]] }) });
    }
    S.trashOk = true;
  }
  function deleteBox(r) {
    if (!canCreate()) return "";
    if (S.delAsk !== r.row) return `<button type="button" class="btn btn--ghost btn--sm btn--danger" data-act="delask">🗑 Удалить заказ</button>`;
    return `<div class="delask"><b>Удалить заказ №${esc(cell(r, C.num))}?</b> Строка в таблице очистится, копия уйдёт на лист «${TRASH}», клиенту ничего не отправится.
      <div class="row"><button type="button" class="btn btn--red btn--sm" data-act="delyes">Да, удалить</button><button type="button" class="btn btn--ghost btn--sm" data-act="delno">Отмена</button></div></div>`;
  }
  async function deleteOrder(num) {
    const r = S.byNum.get(num); if (!r) return;
    try {
      // До последней колонки (v71). *Исправлено 17.10.2026:* раньше копия и очистка шли до AG, и «На связи» (AH–AI),
      // «Оплата» (AJ) оставались в строке — новый заказ, легший в неё, унаследовал бы чужой контакт «На связи».
      const LAST = C.serviceMeta; // последняя колонка листа (v77: AN «Предоплата: вид»)
      let raw = r.cells.slice(0, LAST + 1);
      if (!DEMO) {
        const chk = await api(`/values/${A1(0, r.row)}`);
        if (String(chk.values?.[0]?.[0] ?? "").trim() !== String(num)) throw new Error("Строка в таблице сдвинулась — обновите список (⟳) и повторите");
        raw = (await api(`/values/${A1(0, r.row, LAST, r.row)}?valueRenderOption=FORMULA`)).values?.[0] || [];
        await ensureTrash();
        await api(`/values/${encodeURIComponent(`'${TRASH}'!A:AU`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
          { method: "POST", body: JSON.stringify({ values: [[mskStamp(), S.email || "", r.row, ...raw.map(v => String(v ?? ""))]] }) });
        await api("/values:batchClear", { method: "POST", body: JSON.stringify({ ranges: [`'${CFG.sheet}'!B${r.row}:Q${r.row}`, `'${CFG.sheet}'!S${r.row}:${LETTER(LAST)}${r.row}`] }) });
        await logStatus([[r.row, cell(r, C.status), "Удалён"]]);
      }
      journal([[num, r.row, "Заказ удалён", cell(r, C.status), `копия на листе «${TRASH}»`]]);
      S.lastDeleted = { row: r.row, num, raw };
      for (const k of [...S.dirty.keys()]) if (k.startsWith(r.row + ":")) S.dirty.delete(k);
      S.rows = S.rows.filter(x => x !== r); S.byNum.delete(String(num)); S.clients = null; S.delAsk = null;
      location.hash = "";
      toast(`Заказ №${num} удалён${DEMO ? " (демо)" : ` — копия на листе «${TRASH}»`}`, DEMO ? null : { label: "Вернуть", run: restoreOrder }, true);
    } catch (e) { toast(e.message, null, true); }
  }
  // «Вернуть» сразу после удаления: строка пустая — пишем её обратно как была. Значения —
  // как есть (RAW: пароль «000000» не превратится в 0), формулы — отдельно, как формулы.
  async function restoreOrder() {
    const d = S.lastDeleted; if (!d) return;
    try {
      const now = (await api(`/values/${A1(1, d.row, C.reminderStop, d.row)}`)).values?.[0] || [];
      if (now.some(v => String(v).trim())) return toast(`Строка ${d.row} уже занята — верните заказ вручную с листа «${TRASH}»`, null, true);
      const plain = d.raw.map(v => typeof v === "string" && v.startsWith("=") ? null : v);
      await api(`/values/${A1(0, d.row, d.raw.length - 1, d.row)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values: [plain] }) });
      const f = d.raw.map((v, i) => typeof v === "string" && v.startsWith("=") ? { range: `'${CFG.sheet}'!${LETTER(i)}${d.row}`, values: [[v]] } : null).filter(Boolean);
      if (f.length) await api("/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "USER_ENTERED", data: f }) });
      await logStatus([[d.row, "Удалён", d.raw[C.status] || "Пусто"]]);
      journal([[d.num, d.row, "Заказ возвращён", "удалён", String(d.raw[C.status] || "")]]);
      S.lastDeleted = null; toast(`Заказ №${d.num} возвращён`); await load(); location.hash = "#/" + d.num;
    } catch (e) { toast("Не удалось вернуть: " + e.message, null, true); }
  }

  // ── из карточки: новый заказ этому клиенту и гарантийный ремонт (v19) ──────────
  // Как «Скопировать заказ» и «Гарантийный заказ» в RemOnline/RepairShopr: данные клиента
  // не вводятся заново, а гарантийный заказ связан с исходным (AF «Связанная сделка №»).
  function warrantyDays(v) { const m = String(v ?? "").match(/(\d+)\s*(дн|день|дня|мес|г)/i) || String(v ?? "").match(/^(\d+)$/); if (!m) return null; const n = +m[1]; return /мес/i.test(m[2] || "") ? n * 30 : /^г/i.test(m[2] || "") ? n * 365 : n; }
  function warrantyUntil(r) {
    const d = parseDate(cell(r, C.issued)), days = warrantyDays(cell(r, C.warranty));
    if (!d || days == null) return null;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
  }
  const ru = d => `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
  // ── «🔑 Отправить пароль мастеру» (v91, 28.10.2026, план 93; план 94 §22) ────────────────────
  // Владелец: «добавь в базе кнопку под паролем „отправить пароль мастеру“». Сам пароль уходит мастеру только в
  // уведомлении о назначении — если K заполнен ДО назначения мастера; пароль, пришедший позже, пересылали руками.
  // Пароль и мастера дверь `crm-pass` (Google Script/MasterPassword.js) берёт ИЗ ТАБЛИЦЫ, поэтому кнопка — только у
  // сохранённого заказа и не при несохранённой правке пароля или мастера. В журнал — строка без самого пароля.
  function passBtnHtml(key, r) {
    if (key === "new" || !r) return "";
    const pass = String(cell(r, C.pass) || "").trim(), master = String(cell(r, C.master) || "").trim();
    if (!pass || !master) return "";
    const dirty = S.dirty.has(key + ":" + C.pass) || S.dirty.has(key + ":" + C.master);
    const done = S.passSent?.[String(cell(r, C.num)).trim()];
    return `<div class="row"><button type="button" class="btn btn--ghost btn--sm" data-act="passmaster"${dirty || S.passBusy ? " disabled" : ""}>${S.passBusy ? "Отправляю…" : "🔑 Отправить пароль мастеру"}</button>${dirty ? `<span class="note">сначала сохраните</span>` : done ? `<span class="note">ушло ${esc(done)}</span>` : ""}</div>`;
  }
  async function passSend() {
    const r = S.byNum.get(location.hash.slice(2)); if (!r) return;
    const num = String(cell(r, C.num)).trim();
    const call = again => DEMO
      ? Promise.resolve({ ok: true, at: mskStamp().slice(11, 16), master: String(cell(r, C.master)) })
      : doorPost(CFG.doors[0], "crm-pass", JSON.stringify({ token: S.token, row: r.row, num, again }))
        .then(({ text: x }) => { try { return JSON.parse(x); } catch { return { ok: false, error: "дверь ответила не JSON" }; } });
    S.passBusy = true; rerenderKeep();
    try {
      let j = await call(false);
      if (!j.ok && j.already && confirm(`Этот пароль уже уходил мастеру в ${j.already}. Отправить ещё раз?`)) j = await call(true);
      if (!j.ok) { if (!j.already) toast("Не ушло: " + (j.error || "дверь не ответила"), null, true); return; }
      (S.passSent ||= {})[num] = `${j.master} в ${j.at}`;
      journal([[num, r.row, "Пароль отправлен мастеру", "", j.master]]);
      toast(`🔑 №${num}: пароль ушёл мастеру ${j.master}${j.reply ? " — ответом на его «Новый заказ»" : ""}`, null, true); // v94: ответом на уведомление о заказе
    } catch (e) { toast("Не ушло: " + e.message, null, true); }
    finally { S.passBusy = false; rerenderKeep(); }
  }

  // ── «✉️ Написать клиенту» (v90, 26.10.2026, план 93 §11.72) ─────────────────────────────────
  // Владелец: «добавь возможность написать клиенту прямо из оболочки — отдельная кнопка, которая открывает поле для ввода
  // сообщения; сообщение — во все возможные каналы, где есть клиент; обратно от него в оболочку не надо; если в заказе
  // несколько номеров — выбор, на какой или на несколько; если оставили для связи другого человека — чтобы можно было
  // выбрать только его». Получатели — галочками: номера клиента (D) и того, кто на связи (AI). По умолчанию — как у
  // уведомлений о статусе: на связи другой человек → только он, иначе все номера клиента. Отправка — дверь `crm-msg`
  // (ClientMessage.js): Telegram @ironsochi, WhatsApp, MAX — куда номер есть; номера дверь сверяет с заказом. Ответы
  // клиента в оболочку не приходят. Что ушло — строкой «Сообщение клиенту» в «Журнал изменений» (v84).
  function msgTargets(r) {
    const name = String(cell(r, C.name) || "").split("\n")[0].trim(), cname = String(cell(r, C.contactName) || "").trim();
    const same = cname && norm(cname) === norm(name); // в AH то же имя — «на связи» сам клиент, это его второй номер
    const out = [], seen = new Set();
    const add = (p, who, proxy) => { if (!seen.has(p.d)) { seen.add(p.d); out.push({ d: p.d, text: p.text, who, proxy }); } };
    for (const p of phones(cell(r, C.phone))) add(p, name || "клиент", false);
    for (const p of phones(cell(r, C.contactPhone))) add(p, same ? name || "клиент" : cname || "на связи", !same);
    return out;
  }
  const msgLine = x => [["Telegram", x.telegram], ["WhatsApp", x.whatsapp], ["MAX", x.max]]
    .map(([n, v]) => `${n} ${v === "ok" ? "✓" : "—"}`).join(" · ");
  function msgHtml(r) {
    const num = String(cell(r, C.num)).trim(), m = S.msg?.num === num ? S.msg : null;
    if (!m) return `<div class="row"><button type="button" class="btn btn--sm" data-act="msgopen">✉️ Написать клиенту</button></div>`;
    const list = msgTargets(r);
    return `<div class="cmsg"><div class="cmsg__head"><b>✉️ Сообщение клиенту</b><button type="button" class="linkbtn" data-act="msgclose">закрыть</button></div>
      ${list.length ? `<div class="cmsg__to"><span class="note">Кому:</span>${list.map(x => `<label class="check cmsg__who"><input type="checkbox" data-act="msgto" data-d="${x.d}" ${m.sel.has(x.d) ? "checked" : ""}>
        <span>${x.proxy ? "📲 " : ""}${esc(x.who)} <small>${esc(x.text)}</small></span></label>`).join("")}</div>`
        : `<p class="note">В заказе нет разборчивого номера — впишите телефон и сохраните.</p>`}
      <textarea class="cmsg__text" data-msgtext rows="4" placeholder="Текст сообщения" ${m.busy ? "disabled" : ""}>${esc(m.text || "")}</textarea>
      <div class="row cmsg__go"><button type="button" class="btn btn--red btn--sm" data-act="msgsend"${m.busy || !list.length ? " disabled" : ""}>${m.busy ? "Отправляю…" : "Отправить"}</button>
        <span class="note">Уйдёт в Telegram, WhatsApp и MAX — туда, где номер есть. Ответы клиента сюда не приходят.</span></div>
      ${m.done ? `<div class="cmsg__done">✓ Отправлено в ${esc(m.done.at)}:${m.done.results.map(x => `<div>${esc(list.find(y => y.d === digits(x.phone))?.text || x.phone)} — ${msgLine(x)}</div>`).join("")}</div>` : ""}</div>`;
  }
  async function msgSend() {
    const r = S.byNum.get(location.hash.slice(2)), m = S.msg; if (!r || !m) return;
    const text = String($app.querySelector("[data-msgtext]")?.value ?? m.text ?? "").trim(); m.text = text;
    const list = msgTargets(r).filter(x => m.sel.has(x.d));
    if (!list.length) return toast("Отметьте, на какой номер отправить");
    if (!text) return toast("Напишите текст сообщения");
    const num = String(cell(r, C.num)).trim();
    const call = again => DEMO
      ? Promise.resolve({ ok: true, at: mskStamp().slice(11, 16), results: list.map(x => ({ phone: "+" + x.d, telegram: "ok", whatsapp: "ok", max: "нет в MAX", ok: true })) })
      : doorPost(CFG.doors[0], "crm-msg", JSON.stringify({ token: S.token, row: r.row, num, phones: list.map(x => x.d), text, again }))
        .then(({ text: x }) => { try { return JSON.parse(x); } catch { return { ok: false, error: "дверь ответила не JSON" }; } });
    m.busy = true; m.done = null; rerenderKeep();
    try {
      let j = await call(false);
      if (!j.ok && j.already && confirm(`Это сообщение уже уходило в ${j.already}. Отправить ещё раз?`)) j = await call(true);
      if (!j.ok) { if (!j.already) toast("Не ушло: " + (j.error || "дверь не ответила"), null, true); return; }
      const res = j.results || [];
      m.done = { at: j.at, results: res }; m.text = "";
      journal([[num, r.row, "Сообщение клиенту", "", `${text.slice(0, 240)} → ${res.map(x => `${x.phone}: ${msgLine(x)}`).join("; ")}`]]);
      const miss = res.filter(x => !x.ok).map(x => x.phone);
      toast(`✉️ №${num}: сообщение ушло${miss.length ? ` (не дошло на ${miss.join(", ")})` : ""}`, null, true);
    } catch (e) { toast("Не ушло: " + e.message, null, true); }
    finally { m.busy = false; rerenderKeep(); }
  }
  function clientActions(r, dk) {
    let w = "";
    if ((dk === "repair" || dk === "other") && norm(cell(r, C.status)).startsWith("выполнен")) {
      const until = warrantyUntil(r), live = until && until >= new Date(new Date().toDateString());
      w = `<button type="button" class="btn btn--ghost btn--sm" data-act="warranty">🔁 Гарантийный ремонт${until ? ` <small class="note">${live ? "гарантия до " + ru(until) : "гарантия истекла " + ru(until)}</small>` : ""}</button>`;
    }
    return `<div class="row">${w}<button type="button" class="btn btn--ghost btn--sm" data-act="newfor">＋ Новый заказ этому клиенту</button></div>`;
  }
  // Весь несохранённый заказ — один черновик, включая данные скрытых блоков.
  // Не трогаем другие карточки и pendingReminder уже сохранённого заказа.
  function resetNewDraft() {
    S.newEpoch = (S.newEpoch || 0) + 1;
    for (const k of [...S.dirty.keys()]) if (k.startsWith("new:")) S.dirty.delete(k);
    S.parts.delete("new"); delete S.tins.new;
    if (S.svcLog) delete S.svcLog.new;
    S.svcInfoOpen?.delete("new");
    if(S.clientPick?.card==="new")S.clientPick=null;
    if (S.discUnit) delete S.discUnit.new;
    if (S.hold) for (const k of Object.keys(S.hold)) if (k.startsWith("new|")) delete S.hold[k];
    if (S.pp?.key === "new") S.pp = null;
    if (S.cmp?.key === "new") S.cmp = null;
    S.draft = null; S.followup = null; S.multi = false; S.extra = [];
    S.newStatusTouched = false; S.newClient = null; S.pre = null; S.imp = null;
    S.gpicks = []; S.supSent = {}; S.proxyOpen = null; S.ddOpen = null;
    S.spSel = null; S.spq = "";
    if (S.goods) S.goods = { ...S.goods, open: false, q_new: "", q_used: "" };
    for (const k of ["dev", "ac", "px", "pq", "cq", "gq", "sp", "t", "sk"]) clearTimeout(onEdit[k]);
    store.del("crm.draft");
  }
  function clearNewForm() {
    if (location.hash !== "#/new") return;
    if (S.creating) return toast("Дождитесь завершения сохранения заказа", null, true);
    resetNewDraft(); renderNew(); window.scrollTo(0, 0);
    $app.querySelector(`[data-edit="${C.name}"]`)?.focus({ preventScroll: true });
    toast("Форма очищена — можно создать новый заказ");
  }
  function startNewFrom(r, warranty) {
    if (S.creating) return toast("Дождитесь завершения сохранения заказа", null, true);
    resetNewDraft();
    S.draft = true; S.newClient = clientOfRow(r)?.key || null;
    const set = (c, v) => { if (String(v ?? "").trim() !== "") S.dirty.set("new:" + c, String(v)); };
    set(C.status, CFG.newStatus); set(C.date, today()); set(C.type, "Ремонт");
    set(C.name, cell(r, C.name)); set(C.phone, cell(r, C.phone)); set(C.source, "Постоянные");
    if (warranty) {
      const num = String(cell(r, C.num)).trim(), until = warrantyUntil(r);
      set(C.device, cell(r, C.device)); set(C.imei, cell(r, C.imei)); set(C.pass, cell(r, C.pass)); set(C.linked, num);
      set(C.total, "0");
      set(C.comment, `Гарантия по заказу №${num}: ${cell(r, C.work) || "—"}${cell(r, C.issued) ? `; выдан ${String(cell(r, C.issued)).slice(0, 10)}` : ""}${until ? `; гарантия до ${ru(until)}` : ""}`);
    }
    location.hash = "#/new";
    toast(warranty ? `Гарантийный заказ по №${cell(r, C.num)}: клиент и устройство подставлены, «Итого» — 0` : `Новый заказ: ${cell(r, C.name) || "клиент"} подставлен`, null, true);
  }

  // Черновик нового заказа — в браузере: перезагрузка страницы или случайно закрытая
  // вкладка не стирают набранное (так жалуются на Orderry и HelloClient).
  function saveDraft() {
    const dirty = [...S.dirty].filter(([k]) => k.startsWith("new:"));
    const meaningful = dirty.some(([k, v]) => ![C.status, C.date, C.type].includes(+k.split(":")[1]) && String(v ?? "").trim());
    if (!meaningful && !S.extra.length && !S.tins.new) { store.del("crm.draft"); return; }
    store.set("crm.draft", { at: Date.now(), dirty, multi: S.multi, extra: S.extra, tins: S.tins.new || null, parts: S.parts.get("new") || null, svc: S.svcLog?.new || null, followup: S.followup || null, touched: !!S.newStatusTouched });
  }
  function restoreDraft() {
    const d = store.get("crm.draft");
    if (!d || Date.now() - d.at > 3 * 864e5 || !d.dirty?.length) return false;
    for (const [k, v] of d.dirty) S.dirty.set(k, v);
    S.followup = d.followup || null; S.multi = !!d.multi; S.extra = d.extra || []; if (d.tins) S.tins.new = d.tins; S.newStatusTouched = !!d.touched;
    if (d.parts) S.parts.set("new", d.parts);
    if (d.svc) (S.svcLog ||= {}).new = d.svc; // что добавлено из прайса — чтобы «✕» и после перезагрузки снимал всё (v79)
    setTimeout(() => toast("Восстановлен незаконченный заказ. «Очистить всё» вверху — начать заново", null, true), 50);
    return true;
  }

  // ── новый заказ ─────────────────────────────────────────
  function quoteModel(value) {
    if(CANON_SKIP.some(d=>devKey(d)===devKey(String(value||'').split('\n')[0])))return null;
    let label=String(value||'').split('\n')[0].trim().replace(/^(?:смартфон|телефон|ноутбук|планшет|моноблок)\s+/i,'');
    if(label.length<3||label.length>140||CANON_SKIP.includes(label))return null;
    let key=devKey(label).replace(/^apple (?=iphone)/,'');
    // Only known metadata is removable. Never shorten Pro Max to Pro or lose SE's year.
    const metadata='(?:\\d+\\s*(?:gb|гб|tb|тб)|black|white|blue|green|red|gold|silver|черный|белый|синий|зеленый|красный|a\\s*\\d{4})';
    key=key.replace(new RegExp('(?:\\s+'+metadata+')+$'),'').trim();
    const ip=/^iphone (2 g|3 g|3 gs|4s?|5[cs]?|6s?|7|8|x[rs]?|11|12|13|14|15|16|17|se)(?: (pro max|pro|plus|mini|air))?(?: (20\d{2}))?$/.exec(key);
    if(ip)label='iPhone '+ip[1].toUpperCase()+(ip[2]?' '+({pro:'Pro','pro max':'Pro Max',plus:'Plus',mini:'mini',air:'Air'}[ip[2]]):'')+(ip[3]?' '+ip[3]:'');
    else label=canonByKey().get(key)||label;
    return {key,label};
  }
  function quoteAnnual(now=new Date()) {
    const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow'}).format(now),signature=[S.tipRevision,day,S.svc?.devices?.join('|'),S.quoteStats?.at].join(':');
    if(S.quoteAnnualCache?.signature===signature)return S.quoteAnnualCache.data;
    const data=globalThis.IRON_REPAIR_MODELS.annual(S.quoteStats?.rows?[...S.quoteStats.rows.values()]:S.rows,C,quoteModel,now);
    S.quoteAnnualCache={signature,data};return data;
  }
  function quoteBrand(device) {
    const t=norm(device);
    if(/iphone|ipad|macbook|imac|mac mini|mac studio|mac pro|apple|airpods/.test(t))return 'Apple';
    const brands=[['Samsung',/samsung|самсунг|galaxy|галакси/],['Xiaomi',/xiaomi|сяоми|ксиоми/],['Redmi',/redmi|редми/],['POCO',/poco|поко/],['Honor',/honor|хонор/],['Huawei',/huawei|хуав/],['realme',/realme|реалми/],['Google',/google|pixel/],['OPPO',/oppo|оппо/],['vivo',/vivo|виво/],['TECNO',/tecno|техно/],['Infinix',/infinix|инфиникс/],['ASUS',/asus/],['Acer',/acer/],['Lenovo',/lenovo/],['HP',/\bhp\b/],['Dell',/dell/],['MSI',/msi/],['Sony',/sony|playstation/],['Microsoft',/microsoft|xbox/],['Nintendo',/nintendo/],['OnePlus',/oneplus/],['Nokia',/nokia/],['Motorola',/motorola|\bmoto\b/]];
    return brands.find(([,re])=>re.test(t))?.[0]||'Другие';
  }
  function quoteMatches(device,query='') {
    const Q=S.quote||{},hay=devWords(device).join(' '),compact=hay.replace(/\s/g,'');
    return (!Q.family||familyOf(device)===Q.family)&&(!Q.brand||quoteBrand(device)===Q.brand)&&devWords(query).every(w=>hay.includes(w)||compact.includes(w));
  }
  function quoteCatalog() {
    const signature=[S.tipRevision,S.svc?.devices?.join('|'),S.quoteStats?.at,quoteAnnual().to].join(':');
    if(S.quoteCatalogCache?.signature===signature)return S.quoteCatalogCache.models;
    const models=new Map();
    for(const value of [...quoteAnnual().models.map(x=>x.device),...canonList(),...S.rows.map(r=>cell(r,C.device))]){const m=quoteModel(value);if(m&&!models.has(m.key))models.set(m.key,m.label);}
    const result=[...models.values()].sort((a,b)=>a.localeCompare(b,'ru',{numeric:true}));S.quoteCatalogCache={signature,models:result};return result;
  }
  function quoteDeviceChoices(query='') {return quoteAnnual().models.filter(x=>quoteMatches(x.device,query)).slice(0,8).map(x=>x.device);}
  function quoteModelResults() {
    const q=S.quote?.q||'',stats=quoteAnnual(),popular=stats.models.filter(x=>quoteMatches(x.device,q)).slice(0,8),catalog=quoteCatalog().filter(d=>quoteMatches(d,q));
    const stamp=v=>new Date(v).toLocaleDateString('ru-RU',{timeZone:'UTC'}),at=S.quoteStats?.at||S.loadedAt;
    return `<h4>Чаще ремонтировали за последние 12 месяцев</h4><p class="note">${stamp(stats.from)} — ${stamp(stats.to)} · только клиентские ремонты${at?' · данные на '+new Date(at).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})+' МСК':''}. Обновляется автоматически.</p>${S.quoteStats?.error?`<p class="note">Не удалось обновить статистику. Показаны последние загруженные данные.</p>`:''}<div class="quote-devices">${popular.map(x=>`<button class="btn btn--ghost btn--sm" data-act="quotedev" data-device="${esc(x.device)}">${esc(x.device)} <small>${x.count} ${ordersWord(x.count)}</small></button>`).join('')||'<p class="note">За этот период подходящих ремонтов нет. Выберите модель из каталога или введите свою.</p>'}</div><label class="field quote-catalog"><span>Каталог моделей · ${catalog.length}</span>${selHtml('data-quote-model="1"','',[{v:'',t:'Выберите модель из отфильтрованного списка'},...catalog],'Выберите модель')}</label>`;
  }
  async function refreshQuoteStats() {
    if(DEMO||!S.token||location.hash!=='#/quote'||document.visibilityState!=='visible')return;
    const Q=S.quoteStats||=( {at:S.loadedAt||0,rows:null,retryAt:+store.get('crm.quoteStatsRetry')||0,pending:null} );
    if(Q.pending||Date.now()<Q.retryAt||Date.now()-Q.at<600e3)return;
    Q.pending=true;
    try {
      const ranges=['A2:B','E2:E','AC2:AC'].map(r=>'ranges='+encodeURIComponent(`'${CFG.sheet}'!${r}`)).join('&');
      const data=await api('/values:batchGet?'+ranges+'&valueRenderOption=FORMATTED_VALUE');
      if(S.quoteStats!==Q)return;
      if(!Array.isArray(data.valueRanges)||data.valueRanges.length!==3)throw Error('Incomplete model statistics');
      const [dates,devices,types]=data.valueRanges.map(r=>r.values||[]),rows=new Map();
      for(let i=0;i<dates.length;i++){const cells={[C.num]:dates[i]?.[0],[C.date]:dates[i]?.[1],[C.device]:devices[i]?.[0],[C.type]:types[i]?.[0]};if(cells[C.num])rows.set(i+2,{row:i+2,cells});}
      for(const [key,row] of Q.localUpdates||[])rows.set(key,row);Q.localUpdates=null;
      Q.rows=rows;Q.at=Date.now();Q.error='';Q.retryAt=0;store.del('crm.quoteStatsRetry');S.quoteAnnualCache=null;
    }catch(e){Q.error=e.message;Q.retryAt=Date.now()+(e.code===429?3600e3:600e3);store.set('crm.quoteStatsRetry',Q.retryAt);}
    finally{Q.pending=false;if(S.quoteStats===Q&&location.hash==='#/quote'){const box=$app.querySelector('.quote-model-results');if(box)box.innerHTML=quoteModelResults();}}
  }
  function quoteSelectDevice(device) {
    const old=S.dirty.get('quote:'+C.device)||'';
    if(old!==device&&String(S.dirty.get('quote:'+C.work)||'').trim()&&!confirm('Сменить устройство и очистить выбранные работы и детали расчёта?'))return;
    if(old!==device){for(const k of [...S.dirty.keys()])if(k.startsWith('quote:'))S.dirty.delete(k);S.parts.delete('quote');if(S.svcLog)delete S.svcLog.quote;}
    setDirty('quote',C.device,device);setDirty('quote',C.type,'Ремонт');S.quote ||= {};S.quote.q=device;if(S.quote.brand&&quoteBrand(device)!==S.quote.brand)S.quote.brand='';S.pp={key:'quote',open:true,dev:matchDevice(device),tariff:'',q:''};render();
  }
  function renderQuote() {
    S.quote ||= {q:'',family:''};
    refreshQuoteStats();
    if(!S.quote.tried){S.quote.tried=true;Promise.all([loadServices(),loadSupplierPrices(),loadStock()]).then(()=>{if(location.hash==='#/quote')render();});}
    const device=S.dirty.get('quote:'+C.device)||'',total=toNum(S.dirty.get('quote:'+C.total)),work=S.dirty.get('quote:'+C.work)||'',q=S.quote.q||'';
    if(!S.pp||S.pp.key!=='quote')S.pp={key:'quote',open:true,tariff:'',q:''};
    const families=[['','Все устройства'],['phone','Телефоны'],['laptop','Ноутбуки'],['desktop','Компьютеры'],['tablet','Планшеты'],['watch','Часы'],['audio','Аудио'],['console','Консоли'],['other','Другие']];
    const brands=[...new Set(quoteCatalog().filter(d=>!S.quote.family||familyOf(d)===S.quote.family).map(quoteBrand))].sort();
    const manual=S.quote.manual||'';
    renderShell(`<div class="card-head" style="margin-top:14px"><a class="iconbtn" href="#" aria-label="Назад">←</a><h1>Рассчитать ремонт</h1><button class="btn btn--ghost btn--sm" data-act="quoteclear">Очистить расчёт</button></div>
      <section class="block"><h3>1. Устройство</h3><label class="field"><span>Введите модель вручную или найдите по названию</span><input type="search" data-act="quotedeviceq" value="${esc(q)}" placeholder="Например: iPhone 16 Pro, Honor 9X, Samsung A55" autocomplete="off"></label><button class="btn btn--ghost btn--sm" data-act="quotedeviceuse" ${q.trim()?'':'disabled'}>Использовать введённую модель</button><h4>Или выберите по фильтрам</h4><div class="tchips">${families.map(([v,t])=>`<button class="tchip" data-act="quotefamily" data-v="${v}" aria-pressed="${(S.quote.family||'')===v}">${t}</button>`).join('')}</div><label class="field quote-brand"><span>Марка</span>${selHtml('data-quote-filter="brand"',S.quote.brand||'',[{v:'',t:'Все марки'},...brands],'Все марки')}</label><div class="quote-model-results">${quoteModelResults()}</div>${device?`<p class="quote-selected">Выбрано: <b>${esc(device)}</b></p>`:'<p class="note">Можно выбрать модель из любого списка или использовать свой текст, даже если модели нет в прайсе.</p>'}</section>
      ${device?`<section class="block"><h3>2. Работа и запчасть</h3><p class="note">Выберите работу, затем качество и склад. Описание неисправности необязательно.</p>${pricePickHtml('quote',device,'')}<details class="quote-manual" ${manual?'open':''}><summary>Работа со своей ценой</summary>${/macbook|макбук/i.test(device)?`<div class="tchips">${MAC_FLEX_WORKS.map(w=>`<button class="tchip" data-act="quoteworkpreset" data-work="${esc(w)}">${esc(w)}</button>`).join('')}</div>`:''}<div class="grid2"><label class="field"><span>Название работы</span><input data-act="quotemanualname" value="${esc(manual)}" placeholder="Введите работу"></label><label class="field"><span>Цена работы, ₽</span><input inputmode="decimal" data-act="quotemanualprice" value="${esc(S.quote.manualPrice||'')}" placeholder="Укажите цену"></label></div><button class="btn btn--ghost btn--sm" data-act="quotemanualadd">Добавить работу</button></details></section>`:''}
      <section class="block quote-total"><span>Итого по расчёту</span><strong>${total==null?'—':money(total)}</strong><p class="note">${work?esc(work):'Выбранные работы появятся здесь.'}</p><button class="btn btn--red" data-act="quotetoorder" ${device&&work&&total!=null?'':'disabled'}>Клиент согласен — создать заказ</button></section>`,{search:false});
  }
  function quoteManualAdd() {
    const device=S.dirty.get('quote:'+C.device),name=String(S.quote?.manual||'').trim(),price=skCostValue(S.quote?.manualPrice);
    if(!device||!name||price==null)return toast('Укажите устройство, работу и её цену. Нулевая цена допустима',null,true);
    addServiceObj('quote',null,{device,operation:name,price,work:price,price_free:price===0},null);S.quote.manual='';S.quote.manualPrice='';render();
  }
  function quoteToOrder() {
    const val=serviceValues('quote',null);if(!val(C.device)||!val(C.work)||toNum(val(C.total))==null)return toast('Сначала выберите устройство и работы');
    if(store.get('crm.draft')&&!confirm('Есть незаконченный новый заказ. Заменить его этим расчётом?'))return;
    for(const k of [...S.dirty.keys()])if(k.startsWith('new:'))S.dirty.delete(k);
    for(const c of [C.device,C.issue,C.work,C.total,C.parts,C.partFrom,C.partCost,C.warranty])if(val(c)!=='')S.dirty.set('new:'+c,val(c));
    S.parts.set('new',partsOf('quote',null).map(p=>({...p})));(S.svcLog||={}).new=servicesOf('quote',null).map(x=>({...x}));
    S.dirty.set('new:'+C.type,'Ремонт');S.dirty.set('new:'+C.status,CFG.newStatus);S.dirty.set('new:'+C.date,today());
    for(const k of [...S.dirty.keys()])if(k.startsWith('quote:'))S.dirty.delete(k);S.parts.delete('quote');if(S.svcLog)delete S.svcLog.quote;S.quote={tried:true,q:'',family:''};
    S.multi=false;S.extra=[];S.followup=null;S.newClient=null;S.clientPick=null;S.gpicks=[];S.draft=true;S.pp=null;saveDraft();location.hash='#/new';render();toast('Расчёт перенесён. Укажите клиента и сохраните заказ');
  }

  function renderNew() {
    if (!canCreate()) { location.hash = ""; return; }
    if (!S.draft) {
      S.draft = true;
      if (restoreDraft()) return renderNew();
      S.dirty.set("new:" + C.status, CFG.newStatus);
      S.dirty.set("new:" + C.date, today());
      S.dirty.set("new:" + C.type, "Ремонт");
    }
    if (dealKey(S.dirty.get("new:" + C.type)) === "reminder" && !remDraft("new",null).id) S.dirty.set("new:" + C.reminder, JSON.stringify(blankReminder()));
    const head = `<div class="card-head" style="margin-top:14px"><a class="iconbtn" href="#" aria-label="Назад">←</a><h1>Новый заказ</h1><button type="button" class="btn btn--ghost btn--sm" data-act="clearnew" ${S.creating ? "disabled" : ""}>Очистить всё</button></div>`;
    renderShell(head + cardBody("new", null, true) +
      (["repair", "other"].includes(dealKey(S.dirty.get("new:" + C.type))) ? `<p class="note" style="margin:14px 4px 0">Статус — «${esc(CFG.newStatus)}». Номер присвоится следующий по порядку; клиенту уйдёт то же сообщение, что при записи в таблицу.</p>` : `<p class="note" style="margin:14px 4px 0">Номер присвоится следующий по порядку.</p>`), { search: false });
    saveBar("new", 'data-new="1"');
  }

  // ── запись ──────────────────────────────────────────────
  // Флажки J и L в таблице разные по строкам: где-то это галочка TRUE/FALSE, а где-то
  // галочка со своим значением «Ok» (так её ждут скрипты отчёта и отзыва). Поэтому
  // значение флажка берём из правила ИМЕННО этой строки, а не общее. Раньше (до
  // 25.09.2026) оболочка писала TRUE — и галочка в таблице вставала неправильно.
  async function boolValues(row, cols) {
    const need = cols.filter(c => !S.boolVals[row + ":" + c]);
    if (need.length && !DEMO) {
      const ranges = need.map(c => "ranges=" + A1(c, row)).join("&");
      const g = await api(`?${ranges}&fields=sheets(data(rowData(values(dataValidation))))`);
      (g.sheets?.[0]?.data || []).forEach((d, i) => {
        const cond = d.rowData?.[0]?.values?.[0]?.dataValidation?.condition;
        const vals = cond?.type === "BOOLEAN" ? (cond.values || []).map(x => x.userEnteredValue) : [];
        S.boolVals[row + ":" + need[i]] = vals.length ? { on: vals[0], off: vals[1] ?? "" } : { on: true, off: false };
      });
    }
    return c => S.boolVals[row + ":" + c] || { on: CFG.reportValue, off: "" };
  }
  async function writeCells(row, list) {
    const bools = list.filter(ch => S.bools.has(ch.c)).map(ch => ch.c);
    const bv = bools.length ? await boolValues(row, bools) : null;
    for (const ch of list) {
      const f = F[ch.c];
      if (S.bools.has(ch.c)) { const b = bv(ch.c); ch.w = isTrue(ch.v) ? b.on : b.off; }
      else if (ch.formula) ch.w = String(ch.v);
      else if (f?.num || ch.c === C.num) { const n = toNum(ch.v); ch.w = n == null ? String(ch.v ?? "") : n; } // номер — числом, как у всех строк
      else ch.w = F[ch.c]?.tel ? Customer.format(ch.v) : String(ch.v ?? "");
    }
    if (DEMO) return;
    if (list.some(ch => ch.c === C.reminder)) {
      const requests = list.map(ch => {
        let value = typeof ch.w === "boolean" ? {boolValue:ch.w} : typeof ch.w === "number" ? {numberValue:ch.w} : ch.formula ? {formulaValue:ch.w} : {stringValue:ch.w};
        const d = F[ch.c]?.entered && parseDate(ch.w);
        if (d) value = {numberValue:Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()) / 864e5 + 25569};
        return {updateCells:{range:{sheetId:S.gid,startRowIndex:row-1,endRowIndex:row,startColumnIndex:ch.c,endColumnIndex:ch.c+1},rows:[{values:[{userEnteredValue:value}]}],fields:"userEnteredValue"}};
      });
      await api(":batchUpdate",{method:"POST",body:JSON.stringify({requests})}); return;
    }
    const pack = arr => arr.map(ch => ({ range: `'${CFG.sheet}'!${LETTER(ch.c)}${row}`, values: [[ch.w]] }));
    const entered = list.filter(ch => F[ch.c]?.entered || ch.formula), raw = list.filter(ch => !F[ch.c]?.entered && !ch.formula);
    const calls = [];
    if (raw.length) calls.push(api("/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data: pack(raw) }) }));
    if (entered.length) calls.push(api("/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "USER_ENTERED", data: pack(entered) }) }));
    await Promise.all(calls);
  }
  // Строки в «Историю статусов» — в том же виде, что пишет onEditTrigger (Contact.js).
  function mskStamp() {
    const d = new Date(Date.now() + 3 * 3600e3), p = n => String(n).padStart(2, "0");
    return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
  }
  async function logStatus(items) {
    if (DEMO || !items.length) return;
    const ts = mskStamp();
    await api(`/values/${encodeURIComponent("'История статусов'!A:D")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { method: "POST", body: JSON.stringify({ values: items.map(([row, old, v]) => [ts, "Строка " + row, String(old || "Пусто"), String(v)]) }) });
  }
  // ── журнал изменений заказа (v84, 25.10.2026, план 93 §11.69) ───────────────────────────
  // Владелец выбрал из предложенного: «история изменений заказа — кто и когда менял сумму, статус, запчасти»
  // (случаи вроде №7847, где не понять, откуда в итоге взялись −2000, разбирались бы за минуту). Каждая сохранённая
  // правка поля — строка листа «Журнал изменений» книги БАЗА: когда (МСК), №, строка, кто (почта входа), поле, было,
  // стало, откуда. Правки отсюда пишет оболочка («оболочка»); правки руками в таблице — onEditTrigger (Contact.js,
  // «таблица»). Дверь зовёт тот же обработчик с triggerUid "crm-door", и он их пропускает — иначе по две строки на
  // правку. Запись — в фоне: сбой журнала сохранение не отменяет. Пароль (K) — только «•••», без самого пароля.
  // В карточке — «🕘 История изменений»: журнал и старая «История статусов» (до v84 — только статусы и без автора).
  const JOURNAL = "Журнал изменений", JOURNAL_HEAD = ["Когда", "№ заказа", "Строка", "Кто", "Поле", "Было", "Стало", "Откуда"];
  const JOURNAL_SKIP = [C.gcontact, C.labor]; // ID контакта пишет сама оболочка, R — формула таблицы
  const jrKey = ts => { const m = String(ts || "").match(/(\d{2})\.(\d{2})\.(\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/); return m ? `${m[3]}${m[2]}${m[1]}${(m[4] || "0").padStart(2, "0")}${m[5] || "00"}${m[6] || "00"}` : ""; };
  const jrMin = k => k ? Date.UTC(+k.slice(0, 4), +k.slice(4, 6) - 1, +k.slice(6, 8), +k.slice(8, 10), +k.slice(10, 12)) / 6e4 : 0;
  const jrParse = ([ts, num, row, who, field, a, b, from]) => ({ ts: String(ts || ""), k: jrKey(ts), num: String(num ?? "").trim(), row: +row || 0,
    who: String(who || ""), field: String(field || ""), a: String(a ?? ""), b: String(b ?? ""), from: String(from || "") });
  function jrVal(c, v) {
    if (S.bools.has(c)) return isTrue(v) ? "✓" : "—";
    if (c === C.pass) return String(v ?? "").trim() ? "•••" : "";
    if(c===C.serviceMeta){try{const m=JSON.parse(v);return (m.services||[]).map(s=>s.work+": "+(s.base==null?"сумма не указана":money(s.base))).join(" · ").slice(0,1000);}catch{return "";}}
    if (c === C.reminder) { const m = remMeta({cells:{[C.reminder]:v}}); return [REM_RULES.title(m),m.requirements,m.budgetMin && "от " + m.budgetMin,m.budgetMax && "до " + m.budgetMax,m.nextDate,m.owner,m.targetType,m.watch && [m.watch.enabled===false?"Автоподбор выключен":"Автоподбор включён",...Object.entries(REM_RULES.watch(m.watch)).filter(([k,v])=>k!=="enabled"&&v).map(([k,v])=>REM_RULES.options[k]?.find(x=>x[0]===v)?.[1]||v)].join(" · "),m.convertedType && "→ " + m.convertedType].filter(Boolean).join(" · ").slice(0,1000); }
    return String(v ?? "").slice(0, 300);
  }
  // Строки журнала из списка изменений save(): [№, строка, поле, было, стало]. ch.w — то, что реально ушло в клетку.
  const jrRows = (num, row, list) => list.filter(ch => !JOURNAL_SKIP.includes(ch.c) && !ch.formula && jrVal(ch.c, ch.old) !== jrVal(ch.c, ch.w ?? ch.v))
    .map(ch => [String(num), row, F[ch.c]?.label || LETTER(ch.c), jrVal(ch.c, ch.old), jrVal(ch.c, ch.w ?? ch.v)]);
  async function ensureJournal() {
    const meta = await api("?fields=sheets(properties(title))");
    if (meta.sheets.some(x => x.properties.title === JOURNAL)) return;
    await api(":batchUpdate", { method: "POST", body: JSON.stringify({ requests: [{ addSheet: { properties: { title: JOURNAL, gridProperties: { frozenRowCount: 1 } } } }] }) });
    await api(`/values/${encodeURIComponent(`'${JOURNAL}'!A1`)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values: [JOURNAL_HEAD] }) });
  }
  async function journal(items) {
    if (!items.length) return;
    const ts = mskStamp(), rows = items.map(([num, row, f, a, b]) => [ts, String(num), row, S.email || "", f, a, b, "оболочка"]);
    if (DEMO && !S.jr?.list) S.jr = { list: [] };
    if (S.jr?.list) S.jr.list.push(...rows.map(jrParse)); // открытая «История» видит правку сразу
    if (DEMO) return;
    const put = () => api(`/values/${encodeURIComponent(`'${JOURNAL}'!A:H`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: "POST", body: JSON.stringify({ values: rows }) });
    try { await put(); jrSelfTs = ts; }
    catch {
      try { await ensureJournal(); await put(); }
      catch (e) { console.warn("журнал изменений:", e); toast("Сохранено, но в «Журнал изменений» не записалось: " + e.message, null, true); }
    }
  }
  async function loadJournal() {
    if (S.jr?.list || S.jr?.loading) return;
    S.jr = { loading: true };
    try {
      const v = DEMO ? {} : await api(`/values/${encodeURIComponent(`'${JOURNAL}'!A2:H`)}`).catch(e => /parse range|not found/i.test(e.message) ? {} : Promise.reject(e));
      S.jr = { list: (v.values || []).map(jrParse) };
    } catch (e) { S.jr = { error: e.message }; }
  }
  const isStatusField = f => norm(f).startsWith("статус");
  function histHtml(r) {
    const num = String(cell(r, C.num)).trim();
    if (S.histOpen !== num) return `<button type="button" class="btn btn--ghost btn--sm" data-act="histopen">🕘 История изменений</button>`;
    requestAnimationFrame(() => { const l = $app.querySelector(".hist__list"); if (l) l.scrollTop = l.scrollHeight; }); // свежее внизу — список прокручен к нему
    const head = `<div class="hist__head"><b>🕘 История изменений</b><button type="button" class="linkbtn" data-act="histopen">свернуть</button></div>`;
    if (!S.jr?.list) return `<div class="hist">${head}<div class="note">${S.jr?.error ? "Журнал не прочитался: " + esc(S.jr.error) : "Читаю журнал…"}</div></div>`;
    const born = jrKey(cell(r, C.date)).slice(0, 8); // строку освободил удалённый заказ — его статусы не наши
    const jr = S.jr.list.filter(x => x.num === num);
    // «История статусов»: статусы, поставленные через дверь, уже есть в журнале — дубль узнаём по статусу и времени (±3 мин).
    const st = (S.hist.get(r.row) || []).filter(x => !born || x.k.slice(0, 8) >= born)
      .filter(x => !jr.some(y => isStatusField(y.field) && norm(y.b).startsWith(norm(x.b)) && Math.abs(jrMin(y.k) - jrMin(x.k)) <= 3))
      .map(x => ({ ...x, who: "", field: "Статус", from: "история статусов" }));
    // v85: по времени — старые сверху, новые снизу (владелец: «сортировку изменений сделать наоборот»; в v84 новые были сверху).
    const all = [...jr, ...st].sort((a, b) => a.k.localeCompare(b.k));
    if (!all.length) return `<div class="hist">${head}<div class="note">Пока пусто: журнал ведётся с 25.10.2026, статусы — с начала «Истории статусов».</div></div>`;
    const shown = S.histAll === num ? all : all.slice(-30); // длинная история — 30 последних, ранние по кнопке сверху
    const who = x => x.who ? esc(x.who.split("@")[0]) : "—";
    const val = v => v === "" ? `<i>пусто</i>` : esc(v);
    return `<div class="hist">${head}${shown.length < all.length ? `<button type="button" class="linkbtn" data-act="histall">показать ранние (${all.length - shown.length})</button>` : ""}<div class="hist__list">${shown.map(x => `<div class="hist__row">
        <span class="hist__when">${esc(x.ts.slice(0, 5))} ${esc(x.ts.slice(11, 16))}</span>
        <span class="hist__who" title="${esc(x.who || "автор не записан")}${x.from ? " · " + esc(x.from) : ""}">${who(x)}${x.from === "таблица" ? " · табл." : ""}</span>
        <span class="hist__f">${esc(x.field)}</span>
        <span class="hist__ch">${x.a !== "" || !/^(Заказ |Сообщение )/.test(x.field) ? `<s>${val(x.a)}</s> → ` : ""}<b>${val(x.b)}</b></span></div>`).join("")}</div></div>`;
  }
  // only — номера дверей, которые звать (кнопка «Повторить» зовёт только упавшие).
  // v39 (03.10.2026): двери идут независимо — раньше сбой первой обрывал цикл, и вторая (сообщения
  // клиенту) не звалась вовсе; обрыв сети («Failed to fetch») повторяется, как «дверь занята»; в
  // ошибке видно, какая дверь не ответила. Поводом стал №7760: личная дверь отдавала страницу
  // ошибки Google (у аккаунта отозвали разрешение script.external_request), без CORS-заголовка —
  // браузер видит это только как «Failed to fetch».
  const DOOR_NAME = i => ["рабочая дверь (ironsapple)", "личная дверь"][i] || "дверь " + (i + 1);
  // Порядок дверей (v44, 03.10.2026). Владелец: «зарегистрировал заказ — уведомление что-то долго».
  // Двери шли строго «рабочая → личная»: рабочая заводит Google-контакт, пушит имя в Telegram и
  // WhatsApp, пишет «Историю статусов» — ~45 с на новый заказ, и только потом личная слала
  // клиенту сообщение (№7795: статус в 16:11:31, сообщение — в 16:11:44–50, тост ещё позже). Сообщению
  // о статусе рабочая дверь не нужна. Нужна она только отчёту (L) и напоминанию об отзыве (J): в
  // отчёте «Дата выдачи», а её ставит рабочая дверь по закрывающему статусу. Поэтому личная — первой,
  // кроме сохранений с L или J. onDone — итог каждой двери сразу, не дожидаясь второй.
  const doorOrder = list => list.some(ch => [C.report, C.review, C.name, C.phone, C.contactName, C.contactPhone].includes(ch.c)) ? [0, 1] : [1, 0];
  // Google иногда отдаёт на исправную дверь свою страницу «Страница не найдена» (05.10.2026: у рабочей
  // двери 2 запроса из 20; в 15:19 из-за этого пришла тревога сторожа дверей). До скрипта такой запрос
  // не доходит, а оболочка считала его ошибкой двери и не повторяла — уведомление терялось. Теперь до
  // 4 попыток с паузой. Задвоения нет: то же значение дверь 10 минут считает «уже обработано».
  async function doorPost(url, action, body, keepalive) {
    for (let i = 0; ; i++) {
      const r = await fetch(url + "?action=" + action, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body, keepalive });
      const text = await r.text();
      // 09.10.2026: и HTTP 5xx от Google (503 «сервис недоступен» — та же временная беда, сторож дверей ловил её).
      // 16.10.2026: и ответ doGet — {"error":"missing_token"}. Google изредка доводит POST до скрипта как
      // GET без тела, и дверь отвечает чужой ручкой (персональное предложение). №7776: оболочка написала
      // «уведомления НЕ ушли — личная дверь: missing_token», хотя статус и отчёт клиенту ушли. Повтор
      // безопасен: то же значение дверь 10 минут считает «уже обработано».
      const viaGet = /"error"\s*:\s*"missing_token"/.test(text);
      const flaky = viaGet || (!text.trim().startsWith("{") && (r.status === 404 || r.status >= 500 || /Страница не найдена|Page Not Found/i.test(text)));
      if (!flaky || i >= 3) return { r, text, flaky };
      await new Promise(res => setTimeout(res, 1500 * (i + 1)));
    }
  }
  async function door(row, num, list, only, onDone, submission) {
    if (DEMO || !CFG.doors.length) return null;
    // force — «отправить ещё раз»: статус кнопкой resend и отчёт поверх уже отправленного (Ok → Ok).
    // Без него дверь пропустила бы то же значение как «уже обработано» в течение 10 минут.
    const force = list.filter(ch => ch.force || (ch.c === C.report && isTrue(ch.old) && isTrue(ch.v))).map(ch => ch.c + 1);

    const all = { ok: true, results: [], statusBackground: "", issued: null, failed: [] };
    for (const di of doorOrder(list)) {
      const url = CFG.doors[di]; if (!url) continue;
      const internal=dealKey(list.find(ch=>ch.c===C.type)?.v??cell(S.byNum.get(String(num))||{cells:{}},C.type))==='internal';
      if(internal&&di===1)continue;
      const outgoing=list.filter(ch=> (di===0 || ![C.contactName,C.contactPhone].includes(ch.c)) &&
        (!F[ch.c]?.tel||JSON.stringify(phones(ch.old).map(p=>p.d))!==JSON.stringify(phones(ch.w??ch.v).map(p=>p.d))));
      if(!outgoing.some(ch=>F[ch.c]?.door))continue;
      const body=JSON.stringify({token:S.token,row,num,force,submission,changes:outgoing.map(ch=>({col:ch.c+1,value:String(ch.w??ch.v??''),old:String(ch.old??'')}))});
      if (only && !only.includes(di)) continue;
      try {
      // «Дверь занята» — дверь держит один запрос за раз (замок на 25 с). Когда в оболочке
      // работают двое или идут уведомления по нескольким заказам, второй запрос получал
      // отказ, и сообщения клиенту молча терялись (01.10.2026: отчёты №7782 и №7785).
      // Теперь повторяем с растущей паузой — до ~1,5 минут. keepalive: запрос доживает,
      // даже если вкладку закроют.
      let j;
      for (let tries = 0; ; tries++) {
        let net = false;
        try {
          const { r, text, flaky } = await doorPost(url, "crm-door", body, body.length < 60000);
          try { j = JSON.parse(text); if (j.error === "missing_token") j = { ok: false, error: "Google 4 раза подряд довёл запрос до двери без данных — нажмите «Повторить»" }; }
          catch { j = { ok: false, error: flaky ? "Google 4 раза подряд ответил «Страница не найдена» — нажмите «Повторить»" : (text.match(/Exception:[^<]{0,160}/) || [])[0] || "ответила не JSON (" + r.status + ")" }; }
        } catch (e) { net = true; j = { ok: false, error: "не ответила — сеть или Google вернул ошибку (например, у аккаунта отозваны разрешения скрипта)" }; }
        if (j.ok || !(net || /занята/.test(j.error || "")) || tries >= (net ? 2 : 5)) break;
        await new Promise(res => setTimeout(res, 3000 * (tries + 1)));
      }
      if (!j.ok) throw new Error(j.error || "не ответила");
      all.results.push(...(j.results || []));
      // Цвет H ставит личная дверь (итог отправки клиенту); рабочая отдаёт его же, прочитав клетку.
      if (di === 1 || !all.statusBackground) all.statusBackground = j.statusBackground || all.statusBackground;
      if (j.issued != null) all.issued = j.issued;
      try { onDone?.(di, j); } catch { /* подсказка — не повод ронять дверь */ }
      } catch (e) { all.failed.push({ i: di, why: DOOR_NAME(di) + ": " + e.message }); }
    }
    if (all.failed.length) { const err = new Error(all.failed.map(f => f.why).join("; ")); err.failed = all.failed.map(f => f.i); err.partial = all; throw err; }
    return all;
  }
  function doorReport(j, list, r) {
    if (!j) return "";
    const px = r && phones(cell(r, C.contactPhone)).length;
    const errs = (j.results || []).flatMap(x => x.errors || []);
    if (errs.length) return "Записано, но обработчик споткнулся: " + errs[0];
    const outcomes = (j.results || []).filter(x => x.delivery);
    if (outcomes.length) return outcomes.map(x => {
      const label = x.col === C.report + 1 ? "Отчёт" : "Статус";
      const result = x.delivery;
      const pieces = [];
      if (result.confirmed.length) pieces.push("приняли " + result.confirmed.join(", "));
      if (result.pending.length) pieces.push("ждём подтверждение " + result.pending.join(", "));
      if (result.failed.length) pieces.push("не приняли " + result.failed.join(", "));
      return label + " — " + (pieces.join(". ") || "каналы недоступны");
    }).join(". ");
    if ((j.results || []).some(x => x.skipped === "результат требует проверки")) return "Записано. Результат отправки требует проверки";
    if (list.some(ch => ch.c === C.status)) {
      const bg = String(j.statusBackground || "").toLowerCase();
      if (bg === "#00bfff") return px ? "Отправлено человеку на связи ✓" : "Клиенту отправлено ✓";
      // Жёлтый с 05.10.2026 — «не ушло никуда» (WhatsApp и MAX теперь тоже считаются отправкой).
      if (bg === "#ffff00") return "Статус сохранён, но клиенту не ушёл: его номера нет ни в Telegram, ни в WhatsApp";
      if (bg === "#ff0000") return px ? "Отправка на номер для связи не удалась — проверьте номер" : "Статус сохранён, но отправка клиенту не удалась — проверьте номер";
    }
    if (list.some(ch => ch.c === C.report && isTrue(ch.v))) return "Отчёт запрошен. Подтверждение отправки отсутствует";
    return "Уведомления обработаны ✓";
  }
  async function checkWaDelivery(r, button) {
    const field = $app.querySelector('[data-wa-delivery]');
    if (!field || button.disabled) return;
    field.hidden = false;
    field.textContent = "Проверяем квитанции…";
    button.disabled = true;
    try {
      if (refreshing) await refreshing;
      const group = groupOf(r);
      const order = group?.shared ? group.head : r;
      const { text } = await doorPost(CFG.doors[1], "crm-wa-delivery", JSON.stringify({ token: S.token, row: order.row, num: cell(order, C.num) }));
      const data = JSON.parse(text);
      if (!data.ok) throw new Error(data.error || "журнал недоступен");
      const descriptions = {
        pending: "отправка пока не подтверждена", submitted: "ждём подтверждение", uncertain: "результат неизвестен",
        unavailable: "номер недоступен", rejected: "WhatsApp отклонил", accepted: "WhatsApp принял",
        delivered: "доставлено", read: "прочитано",
      };
      field.textContent = data.receipts.map(x => {
        const time = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }).format(new Date(x.at));
        return `${x.kind === 'report' ? 'Отчёт' : 'Статус'}, ${time} МСК — ${descriptions[x.state] || 'нет подтверждения'}`;
      }).join(". ") || "В журнале WhatsApp пока нет квитанций по этому заказу";
    } catch (error) {
      field.textContent = "Квитанции не прочитались. Нажмите «Проверить WhatsApp» ещё раз";
    } finally { button.disabled = false; }
  }
  // Уведомления — в фоне: человек видит «Сохранено» сразу после записи в таблицу (~1 с),
  // а не ждёт, пока обе двери разошлют сообщения (раньше это было ~5 с).
  function doorInBackground(r, num, list, only, submission) {
    if (dealKey(cell(r, C.type)) === "reminder") return;
    if (DEMO || !CFG.doors.length) return;
    const notify = list.some(ch => F[ch.c]?.door);
    if (!notify) return;
    submission ||= crypto.randomUUID();
    S.pendingDoors = (S.pendingDoors || 0) + 1;
    // Итог для клиента — как только ответила личная дверь (она шлёт сообщения), не дожидаясь рабочей.
    let told = false;
    const early = (di, j) => { if (di === 1 && doorOrder(list)[0] === 1) { told = true; toast(`№${num}: ${doorReport({ ...j, results: j.results || [] }, list, r)}`, null, true); } };
    return door(r.row, num, list, only, early, submission).finally(() => { S.pendingDoors--; }).then(j => {
      if (j?.issued != null && j.issued !== cell(r, C.issued)) {
        r.cells[C.issued] = j.issued;
        if (location.hash === "#/" + num && ![...S.dirty.keys()].some(k => k.startsWith(r.row + ":"))) renderCard(num);
      }
      const errs = (j?.results || []).flatMap(x => x.errors || []);
      const contactErrors = (j?.results || []).filter(x => x.errors?.length && [C.name,C.phone,C.contactName,C.contactPhone].includes(x.col - 1));
      if (contactErrors.length) {
        const contacts = list.filter(ch => contactErrors.some(result => result.col === ch.c + 1));
        toast(`№${num}: заказ сохранён, но Google Контакты не обновились`, { label: "Повторить", run: () => doorInBackground(r, num, contacts, [0]) }, 60000);
        return;
      }
      if (!told || errs.length) toast(`№${num}: ${doorReport(j, list, r)}`, null, true);
    }).catch(e => toast(`№${num}: записано в таблицу. Итог обработки требует проверки — ${e.message}`, { label: "Продолжить обработку", run: () => doorInBackground(r, num, list, e.failed, submission) }, 60000));
  }

  function normalizeCustomerFields(key,r) {
    const val=serviceValues(key,r);
    for(const c of [C.phone,C.contactPhone]){const raw=String(val(c)||''),formatted=Customer.format(raw);if(raw!==formatted)S.dirty.set(key+':'+c,formatted);}
  }
  async function save(num) {
    const r = S.byNum.get(num); if (!r) return;
    const key = r.row;
    normalizeCustomerFields(key,r);stageInternal(key,r);
    if(clientPhonePending(key,r))return toast("Выберите номер клиента из списка",null,true);
    stageServiceMeta(key,r);
    const list = [...S.dirty].filter(([k]) => k.startsWith(key + ":")).map(([k, v]) => { const c = +k.split(":")[1]; return { c, v, old: cell(r, c) }; });
    const dkNow = dealKey(S.dirty.get(key + ":" + C.type) ?? cell(r,C.type));
    if (dkNow === "reminder") { const why = reminderInvalid(remDraft(key,r), S.dirty.get(key + ":" + C.name) ?? cell(r,C.name), S.dirty.get(key + ":" + C.phone) ?? cell(r,C.phone)); if (why) return toast(why,null,true); }
    if (dealKey(cell(r,C.type)) === "reminder" && dkNow !== "reminder") {
      const get = c => S.dirty.get(key + ":" + c) ?? cell(r,c);
      if (!remDraft(key,r).convertedAt || !String(get(C.device)).trim()) return toast("Для сделки укажите конкретное устройство или товар",null,true);
      if (["sale_new","sale_used","sale_parts"].includes(dkNow) && toNum(get(C.total)) == null) return askSum(C.total,"Для согласованной продажи нужна цена");
      if (["buyback","parts","pawn"].includes(dkNow) && toNum(get(C.buyback)) == null) return askSum(C.buyback,"Для согласованной сделки нужна сумма выдачи клиенту");
      if (dkNow === "pawn" && (!get(C.pawnUntil) || toNum(get(C.total)) == null)) return toast("Для залога впишите сумму выкупа и срок",null,true);
    }
    const skOps = skPending(key); // запчасти со склада Витали — списать после записи заказа
    if (!list.length && !skOps.length) return;
    const finSt = v => /выполнен/i.test(String(v ?? "")) || DEAL_FINAL.some(n => norm(String(v ?? "")).startsWith(n));
    if (!list.length) { // в заказе ничего не поменялось, только выбрали запчасть со склада
      if (!finSt(cell(r, C.status))) { render(); toast(`№${num}: запчасть 📦 зарезервирована — спишется, когда заказ будет выполнен`, null, true); return; }
      busy(true);
      const msg = await skWriteOff(num, skOps);
      S.parts.delete(key); render(); toast(`№${num}:${msg.replace(/^ ·/, "")}`, null, true);
      return;
    }
    // Выкуп/trade-in/продажа группой: статус — сразу у всех устройств, отчёт — в первой строке.
    const others = new Map(); // строка → изменения
    const gr = groupOf(r);
    if (gr?.shared && dealKey(cell(r, C.type)) !== "reminder") {
      const st = list.find(ch => ch.c === C.status), rep = list.find(ch => ch.c === C.report);
      const add = (x, ch) => { if (!others.has(x)) others.set(x, []); others.get(x).push(ch); };
      if (st) for (const x of gr.rows) if (x !== r && cell(x, C.status) !== st.v) add(x, { c: C.status, v: st.v, old: cell(x, C.status) });
      if (rep && gr.head !== r) { list.splice(list.indexOf(rep), 1); S.dirty.delete(key + ":" + C.report); add(gr.head, { c: C.report, v: rep.v, old: cell(gr.head, C.report) }); }
    }
    // Без суммы не закрыть: этот заказ и (у выкупа/продажи группой) остальные устройства группы.
    const get = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : cell(r, c); };
    const stCh = list.find(ch => ch.c === C.status), repCh = list.find(ch => ch.c === C.report);
    const miss = (stCh ? needSum(stCh.v, dealKey(get(C.type)), get) : null) ?? (repCh && isTrue(repCh.v) ? reportNeedsSum(r, get) : null);
    if (miss != null) return askSum(miss, stCh && sumColFor(stCh.v, dealKey(get(C.type))) != null ? `Заказ №${num} не закрыть без суммы` : "Отчёт клиенту без суммы не отправить");
    const lack = [...others].filter(([x, l]) => { const s2 = l.find(ch => ch.c === C.status); return s2 && needSum(s2.v, dealKey(cell(x, C.type)), c => cell(x, c)) != null; }).map(([x]) => "№" + cell(x, C.num));
    if (lack.length) return toast(`Не закрыть группу: нет суммы у ${lack.join(", ")} — откройте эти заказы и впишите`, null, true);
    busy(true);
    try {
      const conflicts = [];
      const check = async x => {
        if (DEMO) return;
        // Compare the same formatted columns that were loaded into the card.
        // A single-cell A request has no status, price or other values to compare.
        const chk = await api(`/values/${A1(0, x.row, C.internalMeta, x.row)}?valueRenderOption=FORMATTED_VALUE`);
        if (String(chk.values?.[0]?.[0] ?? "").trim() !== String(cell(x, C.num)).trim()) throw new Error("Строка в таблице сдвинулась — обновите список (⟳) и повторите");
        // Вариант A (владелец 26.11): пока мы редактировали, коллега мог поменять те же клетки.
        const cur = chk.values?.[0] || [], chs = x === r ? list : (others.get(x) || []);
        for (const ch of chs) {
          const nowV = String(cur[ch.c] ?? "");
          if (nowV !== String(ch.old ?? "")) conflicts.push({ num: cell(x, C.num), field: F[ch.c]?.label || "колонка " + (ch.c + 1), was: ch.old, now: nowV });
        }
      };
      await Promise.all([r, ...others.keys()].map(check));
      if (conflicts.length && !confirm(`Коллега изменил клетки, которые вы правите:\n\n${conflicts.map(c => `№${c.num} · ${c.field}: когда вы открывали — «${c.was}», сейчас — «${c.now}»`).join("\n")}\n\nOK — записать ваше значение поверх; «Отмена» — не сохранять (правка останется в форме).`)) { busy(false); return; }
      await Promise.all([list.length ? writeCells(r.row, list) : null, ...[...others].map(([x, l]) => writeCells(x.row, l))]);
      journal([...jrRows(num, r.row, list), ...[...others].flatMap(([x, l]) => jrRows(cell(x, C.num), x.row, l))]); // v84, в фоне
      const closingNow = stCh && finSt(stCh.v), wasFinal = finSt(cell(r, C.status));
      const skMsg = skOps.length ? ((closingNow || wasFinal) ? await skWriteOff(num, skOps) : " · 📦 зарезервировано — спишется при выполнении заказа") : "";
      // Тихое закрытие: дверь не зовём (клиенту ничего), историю пишем сами.
      const quiet = [[r, list], ...others].filter(([x, l]) => l.some(ch => ch.c === C.status && (isSilent(ch.v) || dealKey(get(C.type)) === "reminder")));
      if (quiet.length) await logStatus(quiet.map(([x, l]) => { const ch = l.find(c => c.c === C.status); return [x.row, ch.old, ch.v]; }));
      for (const ch of list) { r.cells[ch.c] = String(ch.w ?? ""); S.dirty.delete(key + ":" + ch.c); }
      S.parts.delete(key); delete S.tins[key]; if (S.svcLog) delete S.svcLog[key]; if (S.pp?.key === key) S.pp = null;
      for (const [x, l] of others) { for (const ch of l) x.cells[ch.c] = String(ch.w ?? ""); index(x); }
      const stamp = today().slice(0, 5) + today().slice(5);
      for (const [x, l] of [[r, list], ...others]) { const st = l.find(ch => ch.c === C.status); if (st) S.since.set(x.row, { ts: stamp, st: String(st.v) }); }
      index(r); S.clients = null;
      render();
      for (const [, l] of quiet) { const i = l.findIndex(ch => ch.c === C.status); if (i >= 0) l.splice(i, 1); } // тихий статус — мимо двери
      const all = [...list, ...[...others.values()].flat()];
      toast((DEMO ? "Сохранено (демо — в таблицу не пишется)" : dkNow==='internal'?'Внутренний ремонт сохранён ✓ Клиентские уведомления отключены': dkNow === "reminder" ? "Напоминание сохранено ✓ Без автоматических сообщений" : quiet.length && !all.some(ch => F[ch.c]?.door) ? "Закрыт без уведомления ✓ Клиенту ничего не отправлено" : all.some(ch => F[ch.c]?.door) ? `Сохранено ✓${others.size ? ` (и у ${others.size} устр. группы)` : ""} Уведомления отправляются…` : "Сохранено ✓") + skMsg, null, true);
      // Вписали номер на связи в идущий заказ и статус не меняли — предложить отправить ему статус.
      const cp = list.find(ch => ch.c === C.contactPhone);
      if (cp && phones(cp.v).length && !stCh && !isSilent(cell(r, C.status)) && !all.some(ch => F[ch.c]?.door && ![C.contactName, C.contactPhone].includes(ch.c)))
        toast(`№${num}: номер на связи сохранён — дальше уведомления по заказу пойдут ему`, { label: "Отправить ему текущий статус", run: () => resendStatus(r) }, 20000);
      // Двери по очереди: сначала эта строка, потом остальные строки группы.
      [[r, list], ...others].reduce((p, [x, l]) => p.then(() => l.length ? doorInBackground(x, String(cell(x, C.num)).trim(), l) : null), Promise.resolve());
    } catch (e) { busy(false); toast(e.message, null, true); }
  }

  // Куда класть N новых строк (номер, строка, есть ли номер и формула R) — после последнего заполненного заказа.
  // Вынесено из create() в v70: тем же путём дописываются строки трейд-ина к уже записанной продаже.
  async function freeSlots(N) {
    let slots;
    const got = await api(`/values/${encodeURIComponent(`'${CFG.sheet}'!A2:${CFG.lastCol}`)}`);
    const vals = got.values || [];
    let lastData = -1;
    vals.forEach((r, i) => { if ([C.name, C.phone, C.device, C.issue, C.status, C.reminder].some(c => String(r[c] ?? "").trim())) lastData = i; });
    let maxNum = Math.max(0, ...vals.map(r => +String(r[0] ?? "").trim() || 0));
    slots = [];
    for (let i = 0; i < N; i++) {
      const idx = lastData + 1 + i, a = String(vals[idx]?.[0] ?? "").trim();
      const has = !!(a && +a);
      slots.push({ row: idx + 2, num: has ? a : String(++maxNum), hasNum: has });
    }
    const r0 = slots[0].row, r1 = slots[N - 1].row;
    const probe = await api(`/values/${A1(1, r0, C.serviceMeta, r1)}?valueRenderOption=FORMULA`)
      .catch(e => { throw /400/.test(e.message) ? new Error(`В листе закончились строки (нужна строка ${r1}) — добавьте строки внизу листа в таблице и повторите`) : e; });
    // Занята ли строка: формулы, снятые галочки и одинокая дата приёма (B) — не занятость.
    // 28.09.2026 в строке 7750 осталась только дата: заказ начали вводить в таблице и
    // стёрли, а дату (её ставит OrderAutofill) — нет; новый заказ не сохранялся вовсе.
    const busyCell = (v, i) => { const t = String(v ?? "").trim(); return i > 0 && t !== "" && !t.startsWith("=") && t.toUpperCase() !== "FALSE"; };
    const pv = probe.values || [];
    const busy = pv.flatMap((rw, k) => (rw || []).map((v, i) => busyCell(v, i) ? LETTER(i + 1) + (r0 + k) : null).filter(Boolean));
    if (busy.length) throw new Error(`Строка ${r0}${N > 1 ? "–" + r1 : ""} занята (${busy.slice(0, 4).join(", ")}) — проверьте её в таблице и повторите`);
    slots.forEach((s, i) => { s.hasMargin = String(pv[i]?.[C.labor - 1] ?? "").trim().startsWith("="); });
    return slots;
  }

  async function create() {
    if (S.creating) return;
    if (dealKey(S.dirty.get("new:" + C.type)) === "reminder") return createReminder();
    if (S.followup && store.get("crm.pendingReminder")) return toast("Сначала создайте ожидающее напоминание — кнопка вверху страницы",null,true);
    if (S.followup) { const why = reminderInvalid(S.followup, S.dirty.get("new:" + C.name), S.dirty.get("new:" + C.phone)); if (why) return toast(why, null, true); }
    const get = c => S.dirty.get("new:" + c) ?? "";
    if(dealKey(get(C.type))==='internal'&&!String(get(C.device)).trim())return toast('Укажите устройство сервиса или выберите б/у товар из бота',null,true);
    if(clientPhonePending("new",null))return toast("Выберите номер клиента из списка",null,true);
    normalizeCustomerFields("new",null);stageInternal("new",null);
    stageServiceMeta("new",null);
    const skOps = S.multi ? [] : skPending("new"); // запчасти со склада — списать в первый заказ после записи
    if (dealKey(get(C.type))!=='internal'&&!String(get(C.name)).trim() && !String(get(C.phone)).trim()) return toast("Нужно имя или телефон клиента");
    busy(true); S.creating = true;
    try {
      // Список полей на каждое устройство: первое — из основных полей формы, остальные —
      // общие поля клиента и сделки плюс свои поля устройства.
      const shared = [...S.dirty].filter(([k]) => k.startsWith("new:")).map(([k, v]) => ({ c: +k.split(":")[1], v, old: "" }));
      // Контакт, заведённый заранее (v45): ждём ответ до 8 с и пишем его ID в X.
      precontact();
      const px = preSig();
      if (S.pre && px && S.pre.sig === px.sig) {
        const j = await Promise.race([S.pre.promise, new Promise(res => setTimeout(() => res(null), 8000))]);
        if (j?.ok && j.id && !shared.some(ch => ch.c === C.gcontact)) shared.push({ c: C.gcontact, v: j.id, old: "" });
      }
      const devices = [shared];
      const perDev = PER_DEVICE[dealKey(S.dirty.get("new:" + C.type))];
      if (S.multi) for (const x of S.extra) {
        if (!String(x[C.device] || "").trim()) continue;
        const own = perDev.filter(c => String(x[c] ?? "").trim() !== "").map(c => ({ c, v: x[c], old: "" }));
        const ownCols = new Set(own.map(o => o.c));
        // общее — всё, что не поле устройства; мастер «как у первого», если свой не выбран
        const base = shared.filter(ch => (!perDev.includes(ch.c) || (ch.c === C.master && !ownCols.has(C.master))) && ![C.tradein, C.buyback, C.prepay, C.prepayKind,C.serviceMeta].includes(ch.c)); // трейд-ин и предоплата — только у первого
        devices.push([...base, ...own]);
      }
      let N = devices.length;
      const stNew = S.dirty.get("new:" + C.status) ?? CFG.newStatus, dkNew = dealKey(S.dirty.get("new:" + C.type));
      const noSum = devices.map((fields, i) => needSum(stNew, dkNew, c => fields.find(ch => ch.c === c)?.v ?? "") != null ? i + 1 : 0).filter(Boolean);
      if (noSum.length) {
        busy(false); refreshSaveBar("new");
        if (N === 1) return askSum(sumColFor(stNew, dkNew), `Со статусом «${stNew}» нужна сумма`);
        return toast(`Со статусом «${stNew}» нужна сумма у каждого устройства — нет у ${noSum.map(i => "№" + i).join(", ")}`, null, true);
      }
      // Трейд-ин (v71): сданные — в AK, зачёт — в AE первой строки продажи; без зачёта у сданного не пишем.
      if (TIN_TYPES.includes(dkNew) && (S.tins.new || []).some(x => tinFilled(x) && toNum(x.buyback) == null)) { busy(false); refreshSaveBar("new"); return toast("Трейд-ин: впишите зачёт у каждого сданного устройства", null, true); }
      let row0, num0;
      if (DEMO) {
        row0 = (S.rows.at(-1)?.row || 1) + 1; num0 = Math.max(0, ...S.rows.map(x => +cell(x, C.num) || 0)) + 1;
      }
      // Куда класть и какие номера. В таблице номера (A) и формула «Чистая работа» (R)
      // стоят ЗАРАНЕЕ — владелец протягивал их на сотни строк вперёд (26.09.2026: после
      // №7778 заготовки до №7996, формула до строки 7981). Заказ ложится в первую строку
      // ПОСЛЕ последнего заполненного заказа и берёт уже стоящий там номер; нет номера —
      // «наибольший в колонке + 1», как у onEdit в таблице (OrderAutofill.js).
      // Раньше (v3–v14) бралась строка после последнего номера — первый же заказ получил бы
      // №7997 за 218 заготовками. В v15 это исправили, но заготовка с формулой в R всё равно
      // считалась занятой строкой — первый живой заказ 26.09.2026 не сохранился
      // («Строки 7748–7749 не пустые»). Теперь формулы и снятые галочки строку не занимают.
      let slots;
      if (DEMO) {
        slots = devices.map((_, i) => ({ row: row0 + i, num: String(num0 + i), hasNum: false, hasMargin: true }));
      } else {
        slots = await freeSlots(N);
        num0 = +slots[0].num;
      }
      const head = slots[0].num;
      const made = devices.map((fields, i) => {
        const { num, row, hasNum, hasMargin } = slots[i];
        const list = [...(hasNum ? [] : [{ c: C.num, v: num }]), ...(N > 1 ? [{ c: C.group, v: head, old: "" }] : []), ...fields.filter(f => !F[f.c]?.calc).map(f => ({ ...f })),
          ...(hasMargin ? [] : [{ c: C.labor, v: `=Q${row}-S${row}-T${row}`, formula: true }])]
          .filter(ch => String(ch.v ?? "").trim() !== "" && !(S.bools.has(ch.c) && !isTrue(ch.v)));
        return { num, row, list };
      });
      await Promise.all(made.map(m => writeCells(m.row, m.list)));
      journal(made.map(m => { const v = c => String(m.list.find(ch => ch.c === c)?.w ?? "").trim(); // v84: одна строка на заказ, а не по полю
        return [m.num, m.row, "Заказ создан", "", [v(C.type) || "Ремонт", v(C.device), v(C.status) || CFG.newStatus, v(C.total) && "итого " + money(v(C.total))].filter(Boolean).join(" · ")]; }));
      const skMsg = skOps.length ? await skWriteOff(made[0].num, skOps) : "";
      if (S.followup) { store.set("crm.pendingReminder", { request: { ...S.followup, parent: made[0].num }, name: get(C.name), phone: get(C.phone) }); S.followup = null; }
      for (const m of made) {
        const cells = []; cells[C.num] = m.num; for (const ch of m.list) if (!ch.formula) cells[ch.c] = String(ch.w ?? "");
        m.rec = { row: m.row, cells }; index(m.rec); S.rows.push(m.rec); S.byNum.set(m.num, m.rec);
      }
      S.clients = null;
      for (const k of [...S.dirty.keys()]) if (k.startsWith("new:")) S.dirty.delete(k);
      S.draft = null; S.multi = false; S.extra = []; delete S.tins.new; S.newStatusTouched = false; S.imp = null; S.parts.delete("new"); if (S.svcLog) delete S.svcLog.new; S.pp = null; S.newClient = null; store.del("crm.draft");
      location.hash = "#/" + made[0].num;
      const nums = N > 1 ? `Заказы №${made[0].num}–${made[N - 1].num}` : `Заказ №${made[0].num}`;
      const soldMsg = dkNew==='internal'?'':await markUsedSold(made).catch(() => " · ⚠️ в боте не отмечено «Продано»");
      S.goods = S.goods ? { ...S.goods, open: false, items: null } : null; // б/у в боте поменялся — перечитать при следующем открытии
      toast((DEMO ? nums + (N > 1 ? " созданы" : " создан") + " (демо)" : `${nums} записан${N > 1 ? "ы" : ""} ✓ Уведомления отправляются…`) + skMsg + soldMsg, null, true);
      // Двери по очереди, заказ за заказом — как если бы строки заполняли в таблице одну за другой.
      made.reduce((p, m) => p.then(() => doorInBackground(m.rec, m.num, m.list.filter(ch => ch.c !== C.num && !ch.formula))), Promise.resolve());
      if (store.get("crm.pendingReminder")) await retryReminder();
    } catch (e) { busy(false); toast(e.message, null, true); }
    finally { S.creating = false; }
  }
  function busy(on) {
    const b = $app.querySelector('[data-act="save"]');
    if (b) { b.disabled = on; if (on) b.textContent = "Сохраняю…"; }
    if (location.hash === "#/new") $app.querySelectorAll('[data-act="clearnew"],[data-act="discard"]').forEach(x => { x.disabled = on; });
  }

  // ── события ─────────────────────────────────────────────
  const curKey = () => location.hash === "#/quote" ? "quote" : location.hash === "#/new" ? "new" : S.byNum.get(location.hash.slice(2))?.row;
  // A save can originate in the list, without any order in the URL.
  // Compare with the row being edited, including when another card is open.
  const curVal = (key, c) => {
    if (key === "new") return "";
    const r = S.rows.find(x => x.row === Number(key));
    return r ? cell(r, c) : "";
  };
  function setDirty(key, c, v) {
    if(F[c]?.tel)v=Customer.format(v);
    const orig = curVal(key, c);
    const same = S.bools.has(c) ? isTrue(v) === isTrue(orig) : F[c]?.num ? toNum(v) === toNum(orig) && String(v).trim() !== "" : F[c]?.tel ? String(v) === String(orig) : String(v) === String(orig);
    const keepNew = key === "new" && [C.status, C.date, C.type].includes(c);
    if (same && !keepNew) S.dirty.delete(key + ":" + c); else S.dirty.set(key + ":" + c, v);
  }

  // Продление входа (v46, 05.10.2026). Владелец: «после простоя просит войти — выбрать сохранённый
  // аккаунт; не страшно, но напрягает». Токен Google живёт час, а продлить его без нажатия Google
  // странице не даёт (нужно действие человека — иначе окно заблокирует браузер). Раньше: за 5 минут
  // до конца или после — продление с выбором аккаунта, а тот же клик тем временем ловил 401 и
  // выкидывал на экран входа. Теперь: за 10 минут до конца ИЛИ после простоя первый же клик
  // продлевает вход ТИХО (prompt "none" + login_hint: окно мелькнёт и закроется без выбора), а
  // запросы этого клика ждут новый токен (api() ждёт `refreshing`). Не вышло тихо — как раньше,
  // экран «Продолжить как …».
  document.addEventListener("click", () => {
    const t = store.get("crm.tok");
    if (DEMO || !S.token || refreshing || !t || t.exp - Date.now() > 10 * 60e3 || !lastEmail()) return;
    refreshing = (sidGet() ? sidRefresh() : signIn("none", lastEmail()).catch(() => {})).finally(() => { refreshing = null; });
  }, true);
  // С долгим входом (v51) нажатие не нужно: за 5 минут до конца часа токен обновляется сам, и
  // после сна вкладки — сразу при возврате на неё.
  const sidTick = () => {
    const t = store.get("crm.tok");
    if (DEMO || !S.token || refreshing || !sidGet() || (t && t.exp - Date.now() > 5 * 60e3)) return;
    refreshing = sidRefresh().finally(() => { refreshing = null; });
  };
  setInterval(sidTick, 60e3);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sidTick(); });
  // v92: сеть вернулась (сменили Wi-Fi, включили VPN, вышли из сна) — продлить сразу; на экране «нет связи» — войти самим.
  window.addEventListener("online", () => {
    if (S.token) return sidTick();
    if (!sidGet() || refreshing || DEMO) return;
    refreshing = sidRefresh().finally(() => { refreshing = null; });
    refreshing.then(ok => { if (ok) { S.error = ""; load(); } });
  });
  // Открытый список закрывается кликом мимо него и клавишей Escape.
  document.addEventListener("click", e => {
    if (S.ddOpen && !e.target.closest(".dd")) { S.ddOpen = null; const y = window.scrollY; render(); window.scrollTo(0, y); }
    if (S.lst && !e.target.closest(".lst")) { S.lst = null; const y = window.scrollY; render(); window.scrollTo(0, y); if (e.target.closest("[data-open]")) e.stopImmediatePropagation(); }
  }, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape" && (S.ddOpen || S.lst)) { S.ddOpen = null; S.lst = null; const y = window.scrollY; render(); window.scrollTo(0, y); } });
  // Элемент списка теперь <div role="button"> — Enter/пробел открывают заказ, как раньше у <button>.
  document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches?.("[data-spprice]")) { e.preventDefault(); $app.querySelector('[data-act="spsuppadd"]')?.click(); } });
  document.addEventListener("keydown", e => { const it = e.target.closest?.("[data-open][role=button]"); if (it && e.target === it && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); location.hash = "#/" + it.dataset.open; } });
  document.addEventListener("click", async e => {
    const t = e.target.closest("[data-act],[data-open],[data-tab],[data-choice],[data-q],[data-imp],[data-tip],[data-svc],[data-svx],[data-cdev],[data-psup],[data-gpick]"); if (!t) return;
    if (t.dataset.cdev != null) { pickDevice(+t.dataset.cdev); return; }
    if (t.dataset.gpick != null) { if (!t.disabled) addGood(t.dataset.kind, +t.dataset.gpick); return; }
    if (t.dataset.act === "cmp") {
      const key = curKey(), i = +t.dataset.i;
      S.cmp = S.cmp?.key === key && S.cmp.i === i && !t.dataset.filter ? null : { key, i, q: t.dataset.filter || "", limit:150 };
      if(S.cmp)Promise.all([loadServices(),loadSupplierPrices(),loadStock()]).then(()=>{if(S.cmp?.key===key)rerenderKeep();});
      const y = window.scrollY; render(); window.scrollTo(0, y); return;
    }
    if(t.dataset.act==='cmpmore'){if(S.cmp){S.cmp.limit=(S.cmp.limit||150)+150;rerenderKeep();}return;}
    if(t.dataset.act==='supplierretry'){S.supp=null;loadSupplierPrices().then(()=>rerenderKeep());return;}
    if (t.dataset.act === "cmppick") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), i = +t.dataset.i;
      if(beginPartReplacement(key,r,i,t.dataset.s))return;
      if (t.dataset.k) { const x = skBind(key, r, i, t.dataset.k); if (x) toast(`📦 Со склада: ${skShort(x)}${skFrom(x)} — спишется при сохранении`); }
      else if (t.dataset.c) { if(applySupplier(key, r, i, t.dataset.s, +t.dataset.c, t.dataset.t)===false){rerenderKeep();return;} toast(`${t.dataset.s}: закупка ${money(+t.dataset.c)}${partsOf(key, r)[i]?.fromSvc ? " · итог пересчитан" : ""}`); }
      S.cmp = null; const y = window.scrollY; render(); window.scrollTo(0, y); return;
    }
    if (t.dataset.psup != null) {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2));
      if(applySupplier(key, r, +t.dataset.psup, t.dataset.s, +t.dataset.c, t.dataset.t)===false){rerenderKeep();return;}
      const sk = skTryBind(key, r, +t.dataset.psup, t.dataset.t);
      const y = window.scrollY; render(); window.scrollTo(0, y);
      toast(sk ? `📦 Со склада: ${skShort(sk)}${skFrom(sk)} — спишется при сохранении` : `${t.dataset.s}: закупка ${money(+t.dataset.c)}${partsOf(key, r)[+t.dataset.psup]?.fromSvc ? " · итог пересчитан" : ""}`);
      return;
    }
    if (t.dataset.imp != null) { takeImport(+t.dataset.imp); return; }
    if (t.dataset.tip != null) {
      const key = curKey(), c = +t.dataset.tip, box = $app.querySelector(`[data-edit="${c}"]`); if (key == null || !box) return;
      const p = t.dataset.text, v = hasPhrase(box.value, p) ? removePhrase(box.value, p) : addPhrase(box.value, p);
      box.value = v; setDirty(key, c, v); box.closest(".field")?.classList.toggle("is-dirty", S.dirty.has(key + ":" + c));
      t.closest(".tchips").querySelectorAll("[data-tip]").forEach(b => b.setAttribute("aria-pressed", String(hasPhrase(v, b.dataset.text))));
      if(c===C.issue||c===C.work)refreshDeviceTips(key,key==='new'?null:S.rows.find(x=>x.row===key));
      refreshSaveBar(key); return;
    }
    if(t.dataset.act==='ppgroup'){const P=S.pp,g=P?.groups?.[+t.dataset.i];if(g){P.pending=null;P.group=g;P.q='';P.tariff='';P.filters=null;P.limit=60;rerenderKeep();}return;}
    if(t.dataset.act==='ppback'){if(S.pp){S.pp.pending=null;S.pp.group=null;S.pp.replacement=null;S.pp.q='';S.pp.limit=60;rerenderKeep();}return;}
    if(t.dataset.act==='ppfilterreset'){
      if(S.pp?.group){S.pp.filters=null;S.pp.limit=60;rerenderKeep();$app.querySelector('[data-act="ppfilter"]')?.focus({preventScroll:true});}
      return;
    }
    if(t.dataset.act==='ppmore'){if(S.pp){S.pp.limit=(S.pp.limit||60)+60;rerenderKeep();}return;}
    if(t.dataset.act==='ppmanualwork'){const key=curKey();choosePendingWork(key,key==='new'?null:S.byNum.get(location.hash.slice(2)),document.querySelector('[data-ppwork]')?.value);return;}
    if(t.dataset.act==='ppratepick'){const key=curKey();choosePendingTariff(key,key==='new'?null:S.byNum.get(location.hash.slice(2)),+t.dataset.rate);return;}
    if(t.dataset.act==='pppendingcancel'){if(S.pp){S.pp.pending=null;rerenderKeep();}return;}
    if(t.dataset.act==='ppquote'){const key=curKey();choosePriceOffer(key,key==='new'?null:S.byNum.get(location.hash.slice(2)),+t.dataset.i);return;}
    if(t.dataset.act==='ppretry'){S.svc=null;S.supp=null;if(S.pp)S.pp.tariff='';Promise.all([loadServices(),loadSupplierPrices(),loadStock(true)]).then(()=>rerenderKeep());rerenderKeep();return;}
    if (t.dataset.svc != null) { const key = curKey(); addService(key, key === "new" ? null : S.byNum.get(location.hash.slice(2)), +t.dataset.svc); return; }
    if (t.dataset.svx != null) { const key = curKey(); addExtra(key, key === "new" ? null : S.byNum.get(location.hash.slice(2)), +t.dataset.svx); return; }
    if (t.dataset.q != null) { S.q = t.dataset.q; S.limit = 60; renderList(); return; }
    if (t.dataset.open) { location.hash = "#/" + t.dataset.open; return; }
    if (t.dataset.tab) { S.tab = t.dataset.tab; S.limit = 60; renderList(); return; }
    if (t.dataset.choice != null) {
      const key = curKey(), c = +t.dataset.choice;
      // Пустой тип и «Ремонт» — одно и то же: не считаем это изменением.
      if(c===C.type&&key!=='new'&&(dealKey(t.dataset.value)==='internal'||dealKey(curVal(key,c))==='internal')&&dealKey(t.dataset.value)!==dealKey(curVal(key,c)))return toast('Для другого типа сделки создайте отдельный заказ. История внутреннего ремонта останется связана с устройством',null,true);
      const v = t.dataset.value, orig = key === "new" ? S.dirty.get(key + ":" + c) ?? "" : curVal(key, c);
      if (c === C.type && key !== "new" && v === "Напоминание" && dealKey(orig) !== "reminder") return toast("Создайте отдельное напоминание в блоке «Просьбы клиента»",null,true);
      if (c === C.type && key !== "new" && dealKey(orig) === "reminder" && v !== "Напоминание") {
        if (S.remConverting !== key) return toast("Сначала нажмите «Клиент согласен — оформить сделку»");
        prepareReminderConversion(key, S.byNum.get(location.hash.slice(2)), v);
      }
      if (c === C.type && key !== "new" && dealKey(v) === "repair" && dealKey(orig) === "repair") S.dirty.delete(key + ":" + c);
      else setDirty(key, c, v);
      if (c === C.status && key === "new") S.newStatusTouched = true;
      let miss = null;
      if (c === C.status) {
        const r = key === "new" ? null : S.byNum.get(location.hash.slice(2));
        const get = x => { const k = key + ":" + x; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, x) : ""); };
        miss = needSum(v, dealKey(get(C.type)), get);
        if (key === "new" && S.multi) miss = null;
      }
      if (t.closest(".dd") || t.classList.contains("btn--silent")) {
        S.ddOpen = null; const y = window.scrollY; render(); window.scrollTo(0, y);
        if (miss != null) askSum(miss, `Для «${v}» нужна сумма`, true);
        return;
      }
      if (miss != null) askSum(miss, `Для «${v}» нужна сумма`, true);
      if (c === C.type) {
        if(key==='new'&&dealKey(orig)==='internal'&&dealKey(v)!=='internal'){
          const estimate=internalEstimate(key,null);for(const c of [C.name,C.phone,C.contactName,C.contactPhone,C.internalMeta,C.notify])S.dirty.delete(key+':'+c);if(estimate!=null)setDirty(key,C.total,String(estimate));else S.dirty.delete(key+':'+C.total);
        }
        if(dealKey(v)==='internal'){S.multi=false;S.extra=[];S.followup=null;S.newClient=null;S.clientPick=null;S.gpicks=[];stageInternal(key,null);}
        if (key === "new" && dealKey(orig) === "reminder" && v !== "Напоминание") { S.dirty.delete("new:" + C.reminder); S.dirty.delete("new:" + C.device); S.newStatusTouched = false; }
        if (key === "new" && v === "Напоминание") {
          if (S.multi || S.extra.length || S.parts.get("new")?.some(p => p.name || p.cost || p.stock) || S.tins.new?.length) { setDirty(key,C.type,orig || "Ремонт"); return toast("Для отдельной просьбы используйте «Создать напоминание» внизу заказа"); }
          const keep = [C.name,C.phone,C.type,C.date,C.status,C.reminder];
          for (const k of [...S.dirty.keys()]) if (k.startsWith("new:") && !keep.includes(+k.split(":")[1])) S.dirty.delete(k);
          S.followup = null; S.newStatusTouched = false;
        }
        if (key === "new" && !S.newStatusTouched) S.dirty.set("new:" + C.status, TYPE_UI[dealKey(v)].start);
        const y = window.scrollY; render(); window.scrollTo(0, y); return; // подписи и поля меняются по типу
      }
      $app.querySelectorAll(`[data-choice="${c}"]`).forEach(b => b.setAttribute("aria-pressed", String(b === t)));
      refreshSaveBar(key); return;
    }
    const act = t.dataset.act;
    if(act==='approvalopen'){await openApproval();return;}
    if(act==='passwordopen'){await openApproval('password');return;}
    if(act==='approvalclose'){if(S.approval)clearTimeout(S.approval.poll);S.approval=null;$app.querySelector('.approval-overlay')?.remove();return;}
    if(act==='approvalsend'){await sendApproval();return;}
    if(act==='approvalnew'){if(S.approval&&!S.approval.busy&&!S.approval.replaced)await newApproval();return;}
    if(act==='approvalrefresh'){if(S.approval&&!DEMO)await pollApproval(S.approval);else renderApproval();return;}
    if(act==='approvalmaster'){await notifyMaster();return;}
    if(act==='approvalcancel'){const A=S.approval;if(!A||A.busy||A.replaced||A.verifying||!A.record)return;clearTimeout(A.poll);A.busy=true;try{await approvalCommand(A,{...A.record.command,action:'cancel',revision:(A.record.command.revision||0)+1});if(DEMO)A.record.agent.state='cancelled';}catch(e){A.error=e.message;}finally{A.busy=false;if(!DEMO)A.poll=setTimeout(()=>pollApproval(A),1000);renderApproval();}return;}
    if(act==='listfilterclear'){S.listFilters={master:'',device:''};S.limit=60;renderList();return;}
    if(act==='internalgoods'){S.internalGoodsOpen=!S.internalGoodsOpen;if(S.internalGoodsOpen)loadGoods();render();return;}
    if(act==='internalpick'){internalPick(+t.dataset.i);return;}
    if(act==='internalpurpose'){const key=curKey(),r=key==='new'?null:S.rows.find(x=>x.row===key);setDirty(key,C.internalMeta,JSON.stringify({...internalOf(key,r),purpose:t.dataset.v}));if(key==='new')saveDraft();render();return;}

    if(act==='quotefamily'){S.quote.family=t.dataset.v;S.quote.brand='';render();return;}
    if(act==='quotedev'||act==='quotedeviceuse'){quoteSelectDevice(act==='quotedev'?t.dataset.device:S.quote.q.trim());return;}
    if(act==='quoteworkpreset'){S.quote.manual=t.dataset.work;render();return;}
    if(act==='quotemanualadd'){quoteManualAdd();return;}
    if(act==='quotetoorder'){quoteToOrder();return;}
    if(act==='quoteclear'){for(const k of [...S.dirty.keys()])if(k.startsWith('quote:'))S.dirty.delete(k);S.parts.delete('quote');if(S.svcLog)delete S.svcLog.quote;S.quote={tried:true,q:'',family:''};S.pp=null;render();return;}

    if(act === "svchelp"){const key=curKey();S.svcInfoOpen ||= new Set();S.svcInfoOpen.has(key)?S.svcInfoOpen.delete(key):S.svcInfoOpen.add(key);rerenderKeep();return;}
    if (act === "clearnew") { clearNewForm(); return; }
    if (act === "remretry") { await retryReminder(); return; }
    if (act === "remconvert") { S.remConverting = curKey(); render(); return; }
    if (act === "remnew") {
      if (curKey() === "new") { S.followup = t.checked ? blankReminder() : null; render(); }
      else { const r = S.byNum.get(location.hash.slice(2)); if (r) startReminder(r); }
      return;
    }
    if (act?.startsWith("lst")) { await lstAct(act, t); return; }
    if (act?.startsWith("sk") && await stockClick(act, t)) return;
    if (act === "supreq") { await supplierRequest(t); return; }
    if (act === "pay") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2));
      const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
      const dk = dealKey(val(C.type)), pay = norm(val(C.payment)) === norm(t.dataset.v) ? "" : t.dataset.v;
      const q = applyPayment(key, r, pay, dk);
      rerenderKeep(); if (key !== "new") refreshSaveBar(key);
      toast(`Оплата: ${pay || "не указана"}${q != null && !["buyback", "parts"].includes(dk) ? ` · итог ${money(q)}${payUp(pay) ? " (+10%)" : ""}` : ""}`);
      return;
    }
    if (act === "kbenter") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)); if (key == null) return;
      const p = partsOf(key, r)[+t.dataset.i]; if (!p) return;
      const base = String(p.name || "").replace(/\s*\(Enter [^)]*\)\s*$/i, "").trim() || "Клавиатура";
      p.name = `${base} (Enter ${t.dataset.v === "v" ? "вертикальный" : "горизонтальный"})`;
      // Выбранная раньше позиция поставщика с другим Enter больше не подходит — её цена остаётся, но подсветим выбор заново.
      syncParts(key); refreshSaveBar(key); if (key === "new") saveDraft(); rerenderKeep(); return;
    }
    if (act === "prepkind") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)); if (key == null) return;
      const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
      setDirty(key, C.prepayKind, t.dataset.v);
      if (t.dataset.v === "Полная" && toNum(val(C.total)) != null) setDirty(key, C.prepay, String(toNum(val(C.total))));
      refreshSaveBar(key); if (key === "new") saveDraft(); rerenderKeep();
      if (t.dataset.v === "Частичная" && !toNum(val(C.prepay))) $app.querySelector(`[data-edit="${C.prepay}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (act === "pawnremind") { await pawnRemind(t); return; }
    if (act === "pawnsell") { const r = S.byNum.get(location.hash.slice(2)); if (r) startSaleFromPawn(r); return; }
    if (act === "pawnpct" || act === "pawndays") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)); if (key == null) return;
      const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
      if (act === "pawnpct") { const given = toNum(val(C.buyback)); if (!given) return toast("Сначала впишите, сколько выдали клиенту"); setDirty(key, C.total, String(Math.ceil(given * (1 + +t.dataset.p / 100) / 100) * 100)); }
      else { const from = ruDate(val(C.date)) || new Date(); from.setDate(from.getDate() + +t.dataset.d); setDirty(key, C.pawnUntil, ruFmt(from)); }
      if (key === "new") saveDraft(); rerenderKeep(); return;
    }
    if (act === "sppick") { const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)); spAdd(key, r, t.dataset.k); return; }
    if (act === "spsupp") { const o = S.spSuppList?.[+t.dataset.i]; S.spSel = S.spSel === o ? null : o || null; rerenderKeep(); $app.querySelector("[data-spprice]")?.focus({ preventScroll: true }); return; }
    if (act === "spsuppcancel") { S.spSel = null; rerenderKeep(); return; }
    if (act === "spsuppadd") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), o = S.spSel; if (!o) return;
      const raw = String($app.querySelector("[data-spprice]")?.value || "").trim(), sale = raw ? toNum(raw) : null;
      if (raw && !(sale > 0)) return toast("Цена продажи — число, например 2500");
      spSuppAdd(key, r, o, sale); return;
    }
    if (act === "holdopen") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), H = HOLD_SUPPLIERS.find(x => x.key === t.dataset.h);
      const st = (S.hold ||= {})[key + "|" + H.key] ||= {};
      if (!st.open && !S.supp?.map) await loadSupplierPrices(); // ссылки и полные наименования — из индекса цен (v65)
      st.open = !st.open; if (st.open) st.text = holdText(key, r, holdParts(H, partsOf(key, r)));
      rerenderKeep(); return;
    }
    if (act === "holdsend") { await holdSend(t); return; }
    if (act === "msgopen") { // v90: по умолчанию — как уведомления о статусе (на связи другой человек → только он)
      const r = S.byNum.get(location.hash.slice(2)); if (!r) return;
      const list = msgTargets(r), px = list.filter(x => x.proxy);
      S.msg = { num: String(cell(r, C.num)).trim(), sel: new Set((px.length ? px : list).map(x => x.d)), text: "" };
      rerenderKeep(); $app.querySelector("[data-msgtext]")?.focus(); return;
    }
    if (act === "msgclose") { S.msg = null; rerenderKeep(); return; }
    if (act === "msgsend") { await msgSend(); return; }
    if (act === "passmaster") { await passSend(); return; }
    if (act === "longlogin") { try { await codeSignIn(lastEmail()); toast("🔐 Вход запомнен на 30 дней — без окон Google", null, true); } catch (e) { toast(e.message, null, true); } render(); return; }
    if (act === "dd") { const k = curKey() + ":" + t.dataset.c; S.ddOpen = S.ddOpen === k ? null : k; const y = window.scrollY; render(); window.scrollTo(0, y); return; }
    if (act === "login") {
      // v92: сохранённый долгий вход цел — сначала он, без окон Google и без экрана согласия.
      if (sidGet() && t.dataset.hint && !t.dataset.hour) { // «Другой аккаунт» (без подсказки) — как раньше
        S.error = ""; S.loading = true; render();
        const ok = await sidRefresh(); S.loading = false;
        if (ok) { await load(); return; }
        if (sidLast === "net") { S.error = NET_MSG; render(); return; }
      }
      // С подсказкой — сначала тихо (без выбора аккаунта). Google попросил подтверждения — следующее
      // нажатие откроет обычное окно (новое окно после неудачи браузер бы заблокировал).
      if (S.authOn && !inApp() && !t.dataset.hour) {
        try { await codeSignIn(t.dataset.hint || ""); S.error = ""; await load(); }
        catch (err) { S.authOn = false; S.error = err.message + " — следующая попытка обычным входом"; render(); }
        return;
      }
      const quiet = t.dataset.hint && !S.loginLoud;
      try { await signIn(t.dataset.hint ? (quiet ? "none" : "") : "select_account", t.dataset.hint); S.error = ""; S.loginLoud = false; await load(); }
      catch (err) { if (quiet) { S.loginLoud = true; S.error = "Google просит подтвердить вход — нажмите «Продолжить» ещё раз"; } else S.error = err.message; render(); }
    } else if (act === "logout") signOut();
    else if (act === "relogin") { const sid = sidGet(); if (sid) authPost("logout", { sid }).catch(() => {}); store.del("crm.sid"); store.del("crm.tok"); store.del("crm.who"); S.token = null; S.error = ""; S.rows = []; render(); }
    else if (act === "reload") { if (!DEMO && !S.token) render(); else if (location.hash === "#/sklad") { await loadStock(true); render(); } else load(); }
    else if (act === "histopen") { const n = String(cell(S.byNum.get(location.hash.slice(2)) || { cells: [] }, C.num)).trim(); S.histOpen = S.histOpen === n ? null : n; rerenderKeep(); if (S.histOpen) loadJournal().then(() => rerenderKeep()); }
    else if (act === "histall") { S.histAll = S.histOpen; rerenderKeep(); }
    else if (act === "delask" || act === "delno") { S.delAsk = act === "delask" ? curKey() : null; const y = window.scrollY; render(); window.scrollTo(0, y); }
    else if (act === "delyes") { t.disabled = true; t.textContent = "Удаляю…"; deleteOrder(location.hash.slice(2)); }
    else if (act === "view") { S.view = t.dataset.v; store.set("crm.view", S.view); renderList(); }
    else if (act === "more") { S.limit += 100; renderList(); }
    else if (act === "impopen" || act === "imprecent") { S.imp = { open: true, mode: "recent" }; loadImports([dayISO(1), dayISO(0)]); }
    else if (act === "impclose") { S.imp = { open: false }; render(); }
    else if (act === "multi") { S.multi = t.checked; if (S.multi && !S.extra.length) S.extra.push(blankDevice()); if (!S.multi) S.extra = []; const y = window.scrollY; render(); window.scrollTo(0, y); }
    else if (act === "adddev") { S.extra.push(blankDevice()); const y = window.scrollY; render(); window.scrollTo(0, y); }
    else if (act === "tin" || act === "tinadd" || act === "tinrm") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)); if (key == null) return true;
      if (act === "tin") S.tins[key] = t.checked ? (tinItems(key, r).length ? tinItems(key, r) : [{}]) : [];
      else { const items = S.tins[key] = tinItems(key, r); if (act === "tinadd") items.push({}); else items.splice(+t.dataset.i, 1); }
      tinSync(key, r); if (!S.tins[key].length) delete S.tins[key]; // сняли галочку — AK и AE пустые, наценка пересчитана
      if (key === "new") saveDraft();
      const y = window.scrollY; render(); window.scrollTo(0, y);
      if (act !== "tinrm" && S.tins[key]) $app.querySelectorAll('[data-tf="device"]')[S.tins[key].length - 1]?.focus({ preventScroll: true });
    }
    else if (act === "rmdev") { S.extra.splice(+t.dataset.i, 1); if (!S.extra.length) S.multi = false; const y = window.scrollY; render(); window.scrollTo(0, y); }
    else if (act === "review") {
      const key = curKey(), r = S.byNum.get(location.hash.slice(2)), k = key + ":" + C.review;
      const on = !isTrue(S.dirty.has(k) ? S.dirty.get(k) : cell(r, C.review));
      setDirty(key, C.review, on);
      t.setAttribute("aria-pressed", String(on)); t.textContent = on ? "✓ Напомнить об отзыве" : "⭐ Напомнить об отзыве";
      refreshSaveBar(key);
    }
    else if (act === "teladd") {
      const c = +t.dataset.c, n = $app.querySelectorAll(`[data-edit="${c}"]`).length;
      t.insertAdjacentHTML("beforebegin", telRow(c, n, ""));
      t.textContent = "＋ ещё номер";
      t.previousElementSibling.querySelector("input")?.focus();
    }
    else if (act === "telrm") {
      const key = curKey(), c = +t.dataset.c; if (key == null) return;
      const field = t.closest(".field"); t.closest(".tel__row")?.remove();
      setDirty(key, c, telJoin(c)); field?.classList.toggle("is-dirty", S.dirty.has(key + ":" + c)); refreshSaveBar(key);
      if ($app.querySelectorAll(`[data-edit="${c}"]`).length < 2) { const a = field?.querySelector("[data-act=teladd]"); if (a) a.textContent = "＋ второй номер"; }
    }
    else if (act === "gopen") loadGoods();
    else if (act === "greload") loadGoods(true);
    else if (act === "gclose") { if (S.goods) S.goods.open = false; rerenderKeep(); }
    else if (act === "gunpick") unpickGood(t.dataset.device);
    else if (act === "proxyon") { S.proxyOpen = curKey(); const y = window.scrollY; render(); window.scrollTo(0, y); $app.querySelector(`[data-edit="${C.contactName}"]`)?.focus({ preventScroll: true }); }
    else if (act === "wa-delivery") {
      const r = S.byNum.get(location.hash.slice(2));
      if (r) checkWaDelivery(r, t);
    }
    else if (act === "resend") {
      const key = curKey(), r = S.byNum.get(location.hash.slice(2)); if (!r) return;
      if (S.dirty.has(key + ":" + C.status)) return toast("Статус изменён — он уйдёт при «Сохранить»");
      // Два нажатия: сообщение уходит клиенту, случайный тап ничего не должен отправить.
      if (!t.dataset.armed) { t.dataset.armed = "1"; t.textContent = "Точно отправить? Нажмите ещё раз"; setTimeout(() => { if (t.isConnected) { delete t.dataset.armed; t.outerHTML = resendBtn(r, cell(r, C.status)); } }, 5000); return; }
      t.disabled = true;
      // Несохранённые правки (обычно — только что вписанный номер на связи) — сначала в таблицу.
      if ([...S.dirty.keys()].some(k => k.startsWith(key + ":"))) {
        await save(String(cell(r, C.num)).trim());
        if ([...S.dirty.keys()].some(k => k.startsWith(key + ":"))) return; // не сохранилось — не шлём
      }
      resendStatus(r);
    }
    else if (act === "report") {
      const key = curKey(), r = S.byNum.get(location.hash.slice(2));
      const miss = reportNeedsSum(r, c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : cell(r, c); });
      if (miss != null) { askSum(miss, "Отчёт клиенту без суммы не отправить"); return; }
      S.dirty.set(key + ":" + C.report, CFG.reportValue); t.textContent = "Отчёт уйдёт после «Сохранить»"; t.disabled = true; refreshSaveBar(key);
    }
    else if (act === "ppopen") { S.pp = { key: curKey(), open: true }; const y = window.scrollY; render(); window.scrollTo(0, y); Promise.all([loadServices(), loadSupplierPrices(), loadStock(), refreshSupplierPrices()]).then(() => { if (S.pp?.open) { const y2 = window.scrollY; render(); window.scrollTo(0, y2); } }); }
    else if (act === "newfor" || act === "warranty") { const r = S.byNum.get(location.hash.slice(2)); if (r) startNewFrom(r, act === "warranty"); }
    else if (act === "discunit") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)); if (key == null) return;
      S.discUnit = { ...(S.discUnit || {}), [key]: t.dataset.u };
      const inp = $app.querySelector("[data-disc]"); if (inp && inp.value.trim()) applyDiscount(key, r, inp.value, t.dataset.u);
      const y = window.scrollY; render(); window.scrollTo(0, y);
    }
    else if (act === "spellundo") {
      const el = spellFieldOf(t); if (!el) return;
      const at = +t.dataset.at, fix = t.dataset.fix;
      if (el.value.slice(at, at + fix.length) === fix) spellReplace(el, at, at + fix.length, t.dataset.w); else spellApply(el, fix, t.dataset.w);
      const keep = spellMine(); keep.add(t.dataset.w.toLowerCase().replace(/ё/g, "е")); store.set("crm.spell.keep", [...keep]);
      spellNote(el, `«${esc(t.dataset.w)}» больше не исправляю`);
    }
    else if (act === "spellfix" || act === "spellfixall") {
      const el = spellFieldOf(t); if (!el) return;
      const btns = act === "spellfixall" ? [...t.closest(".spellnote").querySelectorAll("[data-act=spellfix]")] : [t];
      for (const b of btns) spellApply(el, b.dataset.w, b.dataset.fix);
      btns.forEach(b => b.remove());
      if (!el.closest(".field")?.querySelector("[data-act=spellfix]")) spellNote(el, "");
    }
    else if (act === "tmore") { const c = +t.dataset.c; S.tipsOpen ||= new Set(); S.tipsOpen.has(c) ? S.tipsOpen.delete(c) : S.tipsOpen.add(c); const y = window.scrollY; render(); window.scrollTo(0, y); }
    else if (act === "ppclose") { S.pp = curKey()==='quote'?{key:'quote',open:false}:null; const y = window.scrollY; render(); window.scrollTo(0, y); }
    else if (act === "addpart" || act === "rmpart") {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), list = partsOf(key, r);
      if (act === "addpart") list.push({ name: "", src: "", cost: "" });
      else {
        const p = list[+t.dataset.i];
        // Запчасть работы из прайса (v79): убрать и работу, и её цену из итога.
        const svc = (p?.svcId && (S.svcLog?.[key] || []).find(x => x.id === p.svcId)) || (p && !p.sale && !p.stock ? serviceOfPart(key, r, p) : null);
        if (svc && (!svc.guess || confirm(`Убрать вместе с запчастью и работу «${svc.work}» из «Выполненных работ»${svc.base ? ` и ${money(svc.base)} из итога (цена по прайсу)` : ""}?\n\nОтмена — убрать только запчасть.`))) {
          if (svc.guess) { list.splice(+t.dataset.i, 1); if (!list.length) list.push({ name: "", src: "", cost: "" }); syncParts(key); removeService(key, r, { ...svc, id: "" }); }
          else removeService(key, r, svc);
          const y = window.scrollY; render(); window.scrollTo(0, y); return true;
        }
        const [gone] = list.splice(+t.dataset.i, 1); if (!list.length) list.push({ name: "", src: "", cost: "" }); syncParts(key);
        // Продажа запчастей: убрали позицию со склада — её цена уходит из итога (v62).
        if (gone?.sale) { const val = c => { const k = key + ":" + c; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, c) : ""); };
          const d = parseDiscount(val(C.discount)), pay = val(C.payment), q = toNum(val(C.total));
          if (q != null) setDirty(key, C.total, String(finalOf(Math.max(0, baseOf(q, d, pay) - gone.sale), d, pay))); }
      }
      const y = window.scrollY; render(); window.scrollTo(0, y);
      if (act === "addpart") $app.querySelector(`[data-part="${list.length - 1}"][data-pf="name"]`)?.focus();
    }
    else if (act === "svcrm") { const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)); const svc = (S.svcLog?.[key] || []).find(x => x.id === t.dataset.id); if (svc) { removeService(key, r, svc); const y = window.scrollY; render(); window.scrollTo(0, y); } }
    else if (act === "save") t.dataset.new ? create() : save(t.dataset.num);
    else if (act === "discard") {
      const key = curKey();
      if (key === "new") {
        if (S.creating) return toast("Дождитесь завершения сохранения заказа", null, true);
        resetNewDraft(); location.hash = "";
      } else {
        S.followup = null; S.remConverting = null; S.parts.delete(key); delete S.tins[key];
        if (S.svcLog) delete S.svcLog[key]; S.pp = null;
        for (const k of [...S.dirty.keys()]) if (k.startsWith(key + ":")) S.dirty.delete(k);
        render();
      }
    }
  });
  function onEdit(e) {
    if(e.target.dataset.approvalField){const A=S.approval;if(!A||A.busy||A.verifying||A.replaced||A.record?.command?.action!=='draft')return;const key=e.target.dataset.approvalField,previous=A.form[key];if(key==='pricePreset'){const p=A.record?.agent?.proposal?.prices?.[+e.target.value];if(e.target.value!==''&&p){A.form.total=String(p.value);A.touched.total=true;if(p.variant&&!A.form.plan.includes(p.variant)){A.form.plan+='\nВариант детали: '+p.variant;A.touched.plan=true;}}renderApproval();return;}A.form[key]=e.target.type==='checkbox'?e.target.checked:e.target.value;A.touched[key]=true;if(key==='phone'){
      if(previous===A.form.phone)return;
      delete A.touched.address;
      A.form.address='';
      applyApprovalProposal(A);
    }renderApproval();return;}
    if(e.target.dataset.listMaster){S.listFilters.master=e.target.value;S.limit=60;renderList();return;}
    if(e.target.dataset.act==='listdevice'){
      const value=e.target.value,pos=e.target.selectionStart;S.listFilters.device=value;S.limit=60;clearTimeout(onEdit.listDevice);
      onEdit.listDevice=setTimeout(()=>{renderList();const input=$app.querySelector('[data-act="listdevice"]');if(input){input.focus();try{input.setSelectionRange(pos,pos);}catch{}}},120);return;
    }
    if(e.target.dataset.quoteFilter){S.quote ||= {};S.quote.brand=e.target.value;render();return;}
    if(e.target.dataset.quoteModel){if(e.target.value)quoteSelectDevice(e.target.value);return;}
    if(e.target.dataset.act==='internalq'){S.internalQ=e.target.value;clearTimeout(onEdit.internalSearch);onEdit.internalSearch=setTimeout(()=>render(),250);return;}
    if(['quotedeviceq','quotemanualname','quotemanualprice'].includes(e.target.dataset.act)){
      const a=e.target.dataset.act;S.quote ||= {};S.quote[a==='quotedeviceq'?'q':a==='quotemanualname'?'manual':'manualPrice']=e.target.value;
      if(a==='quotedeviceq'){const box=$app.querySelector('.quote-model-results');if(box)box.innerHTML=quoteModelResults();const use=$app.querySelector('[data-act="quotedeviceuse"]');if(use)use.disabled=!e.target.value.trim();}return;
    }
    if(e.target.dataset.notifyphase){
      const t=e.target,key=curKey(),r=key==='new'?null:S.rows.find(x=>x.row===key),d=notificationData(key,r);
      const p=Customer.policy(d.notify)||{v:1,status:Customer.targets(d,'status').map(x=>x.d),report:Customer.targets(d,'report').map(x=>x.d)};
      const phase=t.dataset.notifyphase,ids=new Set(p[phase]);t.checked?ids.add(t.dataset.phone):ids.delete(t.dataset.phone);
      p[phase]=[...ids];setDirty(key,C.notify,JSON.stringify({v:1,status:p.status,report:p.report}));refreshSaveBar(key);if(key==='new')saveDraft();rerenderKeep();return;
    }
    const t = e.target;
    if (t.dataset.watchEdit != null) {
      const key=curKey(),r=key==='new'?null:S.byNum.get(location.hash.slice(2)),m=t.dataset.follow?S.followup:remDraft(key,r); if(!m)return;
      const w=REM_RULES.watch(m.watch),field=t.dataset.watchEdit;
      if(t.dataset.watchVersion){const versions=new Set(REM_RULES.versionCodes(w.iphoneVariants));t.checked?versions.add(t.dataset.watchVersion):versions.delete(t.dataset.watchVersion);w.iphoneVariants=[...versions].join(',');}
      else {const before=w[field];w[field]=t.type==='checkbox'?t.checked:t.value;if(field==='condition'&&REM_RULES.retailKind(w.kind)&&(before==='used'||w.condition==='used')){w.supply='any';w.maxDays='';}}
      m.watch=w; m.label=REM_RULES.title(m);
      const preview=$app.querySelector(`[data-watch-summary="${t.dataset.follow?'follow':'main'}"]`);if(preview)preview.innerHTML=watchPreview(w);
      if(!t.dataset.follow){setDirty(key,C.reminder,JSON.stringify(m));setDirty(key,C.device,m.label);if(t.dataset.watchEdit==='enabled')setDirty(key,C.reminderStop,!t.checked);}
      refreshSaveBar(key);if(key==='new')saveDraft();
      if(['kind','condition','category'].includes(t.dataset.watchEdit)&&e.type==='change')rerenderKeep();return;
    }
    if (t.dataset.remEdit != null) {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2));
      const m = t.dataset.follow ? S.followup : remDraft(key,r); if (!m) return;
      m[t.dataset.remEdit] = t.value;
      m.label=REM_RULES.title(m);
      if (!t.dataset.follow) { setDirty(key,C.reminder,JSON.stringify(m)); setDirty(key,C.device,m.label); }
      refreshSaveBar(key); if (key === "new") saveDraft(); return;
    }
    if (t.dataset.skq != null) { skSet(t.dataset.skq, t.value); return; }
    if (t.dataset.act === "skbsel") return; // галочка «на возврат» — обработана кликом
    if (t.dataset.holdtext != null) { const st = S.hold?.[curKey() + "|" + t.dataset.holdtext]; if (st) st.text = t.value; return; }
    if (t.dataset.msgtext != null) { if (S.msg) S.msg.text = t.value; return; }
    if (t.dataset.act === "msgto") { if (S.msg) { t.checked ? S.msg.sel.add(t.dataset.d) : S.msg.sel.delete(t.dataset.d); } return; }
    if (t.dataset.act === "spq") { clearTimeout(onEdit.sp); onEdit.sp = setTimeout(() => { S.spq = t.value; const pos = t.selectionStart; rerenderKeep(); const q = $app.querySelector(".sp__q"); if (q) { q.focus({ preventScroll: true }); q.setSelectionRange(pos, pos); } }, 150); return; }
    if (t.dataset.skbq != null) { const x = S.stock?.byKey?.get(t.dataset.skbq), n = Math.floor(+t.value.replace(",", ".")) || 0; if (x && S.skSend.has(x.key)) { S.skSend.set(x.key, Math.max(1, Math.min(x.def, n || 1))); skSendLabel(); } return; }
    if (t.dataset.skf != null) { if (S.skAdd) S.skAdd.f[t.dataset.skf] = t.value; return; }
    if (t.dataset.act === "gq") { clearTimeout(onEdit.gq); onEdit.gq = setTimeout(() => { if (S.goods) { S.goods["q_" + t.dataset.kind] = t.value; rerenderKeep(); } }, 150); return; }
    if (t.dataset.act === "sksearch") {
      clearTimeout(onEdit.sk);
      onEdit.sk = setTimeout(() => { S.sk.q = t.value; S.sk.limit = 150; const pos = t.selectionStart; renderStock(); const s = $app.querySelector(".sk-q"); if (s) { s.focus(); s.setSelectionRange(pos, pos); } }, 150);
      return;
    }
    if (t.dataset.act === "impdate") { if (t.value && e.type === "change") { S.imp = { open: true, mode: "date", date: t.value }; loadImports([t.value]); } return; }
    if (t.dataset.act === "search") {
      clearTimeout(onEdit.t);
      onEdit.t = setTimeout(() => { S.q = t.value; S.limit = 60; const pos = t.selectionStart; renderList(); const s = $app.querySelector(".search"); s.focus(); s.setSelectionRange(pos, pos); }, 120);
      return;
    }
    if (t.dataset.disc != null) {
      const key = curKey(); if (key == null) return;
      const r = key === "new" ? null : S.byNum.get(location.hash.slice(2));
      const cur = S.dirty.has(key + ":" + C.discount) ? S.dirty.get(key + ":" + C.discount) : curVal(key, C.discount);
      const unit = S.discUnit?.[key] || (parseDiscount(cur)?.pct != null ? "pct" : "rub");
      applyDiscount(key, r, t.value, unit);
      const q = $app.querySelector(`[data-edit="${C.total}"]`), qk = key + ":" + C.total;
      if (q) { const orig = curVal(key, C.total); q.value = S.dirty.has(qk) ? S.dirty.get(qk) : String(toNum(orig) ?? orig); q.closest(".field")?.classList.toggle("is-dirty", S.dirty.has(qk)); }
      t.closest(".field")?.classList.toggle("is-dirty", S.dirty.has(key + ":" + C.discount));
      const val = x => { const k = key + ":" + x; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, x) : ""); };
      const box = $app.querySelector(".margin"); if (box && !S.multi) box.innerHTML = moneySummary(dealKey(val(C.type)), val, r);
      refreshSaveBar(key); return;
    }
    if (t.dataset.act === "cmpq") {
      if (!S.cmp) return; S.cmp.q = t.value; S.cmp.limit=150; const pos = t.selectionStart, y = window.scrollY;
      clearTimeout(onEdit.cq); onEdit.cq = setTimeout(() => { render(); window.scrollTo(0, y); const q = $app.querySelector(".cmp__q"); if (q) { q.focus({ preventScroll: true }); q.setSelectionRange(pos, pos); } }, 150);
      return;
    }
    if (t.dataset.act === "ppq") {
      if (!S.pp) return; S.pp.q = t.value; S.pp.limit=60; const pos = t.selectionStart, y = window.scrollY;
      clearTimeout(onEdit.pq); onEdit.pq = setTimeout(() => { render(); window.scrollTo(0, y); const q = $app.querySelector(".pp__q"); if (q) { q.focus({ preventScroll: true }); q.setSelectionRange(pos, pos); } }, 150);
      return;
    }
    if(t.dataset.act==="ppfilter"){
      if(e.type==="change"&&S.pp?.group){
        const {filter}=t.dataset,value=t.value,filters=S.pp.filters||={};
        const off=filters[filter]||=new Set();
        if(t.checked)off.delete(value);else off.add(value);
        S.pp.limit=60;
        const y=window.scrollY;
        render();
        window.scrollTo(0,y);
        [...$app.querySelectorAll('[data-act="ppfilter"]')].find(input=>input.dataset.filter===filter&&input.value===value)?.focus({preventScroll:true});
      }
      return;
    }
    if(t.dataset.act==="ppenter"){if(e.type==="change"&&S.pp?.group){S.pp.pending=null;S.pp.group.enter=t.value;S.pp.limit=60;rerenderKeep();}return;}
    if (t.dataset.act === "pptariff") { if(e.type==="change"&&S.pp){S.pp.tariff=t.value;rerenderKeep();}return;}
    if (t.dataset.act === "ppdev") { if (e.type === "change" && S.pp) { S.pp.dev = t.value; S.pp.group=null; S.pp.replacement=null; S.pp.tariff=""; S.pp.q=""; S.pp.filters=null; S.pp.limit=60; const y = window.scrollY; render(); window.scrollTo(0, y); } return; }
    if (t.dataset.part != null) {
      const key = curKey(); if (key == null) return;
      const r = key === "new" ? null : S.byNum.get(location.hash.slice(2));
      // Вписали «клавиатура» руками — после выхода из поля сразу кнопки Enter (v81).
      if (e.type === "change") { if (t.dataset.pf === "name" && isKbd({ name: t.value })) rerenderKeep(); return; }
      partsOf(key, r)[+t.dataset.part][t.dataset.pf] = t.value;
      if (t.dataset.pf === "src") { const pp = partsOf(key, r)[+t.dataset.part]; if (pp.stock && !skSrcMatch(t.value, S.stock?.byKey?.get(pp.stock))) delete pp.stock; }
      syncParts(key);
      const { S: sum } = composeParts(S.parts.get(key));
      const note = $app.querySelector("[data-parts-note]"); if (note && sum != null) note.innerHTML = `Закупка всего: <b>${money(sum)}</b>`;
      const val = x => { const k = key + ":" + x; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, x) : ""); };
      const ro = $app.querySelector("[data-parts-sum]"); if (ro) ro.textContent = money(val(C.partCost)) || "—"; // и когда закупку очистили (v78)
      const box = $app.querySelector(".margin"); if (box && !S.multi) box.innerHTML = moneySummary(dealKey(val(C.type)), val, r);
      refreshSaveBar(key); return;
    }
    if (e.type === "change" && (t.dataset.edit === String(C.device) || (t.dataset.extra != null && t.dataset.col === String(C.device)))) {
      // Вся строка — модель, записанная по-своему («iphone xr», «айфон 13 про макс») → стандартное название (v77).
      const std = canonByKey().get(devKey(t.value));
      if (std && std !== t.value.trim()) {
        const was = t.value.trim(); t.value = std;
        if (t.dataset.extra != null) S.extra[+t.dataset.extra][C.device] = std; else setDirty(curKey(), C.device, std);
        toast(`Модель записана стандартно: «${std}» (было «${was}»)`);
      }
      const sp = splitDeviceSerial_(t.value);
      if (sp && sp.rest !== t.value) {
        t.value = sp.rest;
        if (t.dataset.extra != null) { const x = S.extra[+t.dataset.extra]; x[C.device] = sp.rest; if (sp.ad) x[C.imei] = mergeSerials_(x[C.imei], sp.ad); }
        else {
          const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), k = key + ":" + C.imei;
          setDirty(key, C.device, sp.rest);
          if (sp.ad) setDirty(key, C.imei, mergeSerials_(S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, C.imei) : ""), sp.ad));
        }
        const y = window.scrollY; render(); window.scrollTo(0, y);
        if (sp.ad) toast("IMEI / S\\N перенесён в своё поле: " + sp.ad, null, true);
        return;
      }
    }
    if (t.dataset.tin != null) {
      const key = curKey(), r = key === "new" ? null : S.byNum.get(location.hash.slice(2)); if (key == null) return;
      const items = S.tins[key] = tinItems(key, r); if (!items[+t.dataset.tin]) return;
      items[+t.dataset.tin][t.dataset.tf] = t.value;
      tinSync(key, r); refreshSaveBar(key); if (key === "new") saveDraft();
      const val = c => tinVal(key, r, c), dk = dealKey(val(C.type)), box = $app.querySelector(".margin");
      if (box) box.innerHTML = key === "new" && S.multi ? groupMoneySummary(dk) : moneySummary(dk, val, r);
      const sum = $app.querySelector(".tin__sum"), cr = creditOf(key, r), q = tinGroupQ(key, r);
      if (sum) sum.innerHTML = `Зачёт: <b>${money(cr) || "0 ₽"}</b>${q != null ? ` · клиент доплачивает <b>${money(Math.max(0, q - cr)) || "0 ₽"}</b>` : ""}`;
      return;
    }
    if (t.dataset.extra != null) {
      S.extra[+t.dataset.extra][+t.dataset.col] = t.value;
      refreshSaveBar("new");
      const box = $app.querySelector(".margin"); if (box && S.multi) box.innerHTML = groupMoneySummary(dealKey(S.dirty.get("new:" + C.type)));
      return;
    }
    if (t.dataset.edit == null) return;
    const key = curKey(); if (key == null) return;
    const c = +t.dataset.edit;
    if(F[c]?.tel && phones(t.value).length<=1 && (e.type==='change'||(/^7\d{10}$/.test(phones(t.value)[0]?.d||'') && (t.selectionStart==null||t.selectionStart===t.value.length))))t.value=Customer.format(t.value);
    const v = t.type === "checkbox" ? t.checked : F[c]?.tel ? telJoin(c) : t.value;
    setDirty(key, c, v);
    if([C.device,C.issue,C.work].includes(c)){if(c===C.device&&e.type==='input'){clearTimeout(onEdit.tipRefresh);onEdit.tipRefresh=setTimeout(()=>{if(curKey()===key)refreshDeviceTips(key,key==='new'?null:S.rows.find(x=>x.row===key));},160);}else refreshDeviceTips(key,key==='new'?null:S.rows.find(x=>x.row===key));}
    if([C.phone,C.name,C.contactPhone,C.contactName].includes(c)){const host=$app.querySelector('[data-notify-host]');if(host)host.innerHTML=recipientHtml(key,key==='new'?null:S.rows.find(x=>x.row===key));}
    t.closest(".field")?.classList.toggle("is-dirty", S.dirty.has(key + ":" + c));
    t.closest(".field")?.classList.remove("is-need");
    if (c === C.issue || c === C.work) t.closest(".field")?.parentElement?.querySelectorAll(".tchips [data-tip]").forEach(b => b.setAttribute("aria-pressed", String(hasPhrase(v, b.dataset.text))));
    if (t.type === "checkbox") t.nextElementSibling.textContent = t.checked ? "Да" : "Нет";
    refreshSaveBar(key);
    if (c === C.prepay || c === C.total) prepayAuto(key, key === "new" ? null : S.byNum.get(location.hash.slice(2)));
    if (c === C.device && e.type === "input") { clearTimeout(onEdit.dev); onEdit.dev = setTimeout(() => suggestDevice(t.value), 120); }
    if (c === C.name || c === C.phone) {
      clearTimeout(onEdit.ac); onEdit.ac = setTimeout(() => suggest(c,t.value,key), 120);
      if (key === "new" && c === C.phone && S.newClient) { const cl = clients().find(x => x.key === S.newClient), ds = phones(t.value).map(p => p.d);
        if (cl && ds.length && !ds.some(d => cl.phones.has(d))) { S.newClient = null; const b = document.getElementById("client-devs"); if (b) b.innerHTML = clientDevicesHtml(currentNewClient()); } }
    }
    if (c === C.contactName || c === C.contactPhone) { clearTimeout(onEdit.px); onEdit.px = setTimeout(() => suggestProxy(key, c, t.value), 120); }
    if (key === "new" && S.multi && F[c]?.num) { const box = $app.querySelector(".margin"); if (box) box.innerHTML = groupMoneySummary(dealKey(S.dirty.get("new:" + C.type))); }
    else if (F[c]?.num || c === C.linked) {
      const r = key === "new" ? null : S.byNum.get(location.hash.slice(2));
      const val = x => { const k = key + ":" + x; return S.dirty.has(k) ? S.dirty.get(k) : (r ? cell(r, x) : ""); };
      const box = $app.querySelector(".margin"); if (box) box.innerHTML = moneySummary(dealKey(val(C.type)), val, r);
    }
  }
  // ── Google-контакт заранее (v45, 03.10.2026) ───────────────────────────────────────
  // Владелец: «новый заказ — в WhatsApp у меня „Неизвестный пользователь“: синхронизация Google с
  // айфоном не успела. Раньше через таблицу контакт успевал создаться до отправки статуса». С v44
  // сообщение уходило первым. Запускаем запись в Google, как только в новом заказе есть имя и номер,
  // и повторно проверяем запуск при сохранении. iPhone синхронизирует контакты отдельно.
  // Дверь — только рабочая (CrmDoor.js, crm-contact).
  // При сохранении его ID ложится в X, и onEditTrigger обновляет этот контакт, а не ищет его заново.
  function preSig() {
    const name = String(S.dirty.get("new:" + C.name) || "").split("\n")[0].trim(), ph = phones(S.dirty.get("new:" + C.phone));
    if (!/[a-zа-яё]/i.test(name) || !ph.length || ph.some(p => p.d.length < 11)) return null;
    return { sig: norm(name) + "|" + ph.map(p => p.d).join(","), name, phone: ph.map(p => p.text).join("\n") };
  }
  function precontact() {
    if (DEMO || !CFG.doors[0] || !S.token || location.hash !== "#/new" || ["reminder","internal"].includes(dealKey(S.dirty.get("new:" + C.type)))) return;
    const x = preSig(); if (!x || S.pre?.sig === x.sig) return;
    const pre = S.pre = { sig: x.sig, state: "wait" };
    pre.promise = doorPost(CFG.doors[0], "crm-contact", JSON.stringify({ token: S.token, name: x.name, phone: x.phone }))
      .then(({ text: t }) => { try { return JSON.parse(t); } catch { return { ok: false, error: (t.match(/Exception:[^<]{0,120}/) || [])[0] || "дверь ответила не JSON" }; } })
      .catch(e => ({ ok: false, error: e.message }))
      .then(j => { Object.assign(pre, { state: j.ok ? "ok" : "err", id: j.id || "", existed: !!j.existed, err: j.error || "" }); if (S.pre === pre) preNote(); return j; });
    preNote();
  }
  function preNoteText() {
    const p = S.pre, x = preSig();
    if (!p || !x || p.sig !== x.sig) return "";
    return p.state === "wait" ? "📇 Заводим контакт в Google…" : p.state === "ok"
      ? (p.existed ? "📇 Контакт с этим номером уже есть в Google" : "📇 Контакт сохранён в Google. Телефон обновляет контакты отдельно")
      : `📇 Контакт заранее не завёлся (${esc(p.err)}) — заведётся при сохранении`;
  }
  function preNote() { const el = document.getElementById("pre-contact"); if (el) el.innerHTML = preNoteText(); }
  // Ушли из поля имени или телефона нового заказа — пора заводить контакт.
  document.addEventListener("change", e => {
    const c = +e.target.dataset?.edit;
    if ((c === C.name || c === C.phone) && curKey() === "new") precontact();
  });

  // ── подсказки клиента в новом заказе ─────────────────────
  // Набрал 3+ буквы имени или фамилии (или 4+ цифры телефона) — список клиентов из базы.
  // Выбрал клиента: один телефон — подставился сам; несколько — выбираешь номер вторым шагом.
  // ── подсказки модели в поле «Устройство» (v76, 23.10.2026) ─────────────────────────────
  // Владелец: «когда вводишь устройство, чтобы автоматом предлагались варианты после ввода определённого количества
  // символов». С 2 символов: сначала модели из прайса (как их узнаёт «Работа из прайса»), по частоте в заказах, потом —
  // как модель записывали в заказах раньше (то, чего в прайсе нет: Samsung, Dyson…). Слова ищутся в любом порядке,
  // «13 про макс» = iPhone 13 Pro Max, «эйр м1» = MacBook Air M1. Выбор подставляет строку целиком.
  // Модели вне прайса (v77): владелец — «стандартизировать все известные модели из базы и не только». В прайсе только
  // те, что ремонтируем сейчас; старые iPhone, Watch по сериям, AirPods по поколениям — здесь, в том же написании.
  const CANON_EXTRA = ["iPhone 2G", "iPhone 3G", "iPhone 3GS", "iPhone 4", "iPhone 4S", "iPhone 5", "iPhone 5C", "iPhone 5S", "iPhone SE", "iPhone 6", "iPhone 6 Plus",
    "iPhone 6S", "iPhone 6S Plus", "iPhone 17 Air", "Apple Watch SE", "Apple Watch Ultra 2", ...[3, 4, 5, 6, 7, 8, 9, 10, 11].map(n => "Apple Watch Series " + n),
    "AirPods 2", "AirPods 3", "AirPods 4", "AirPods Pro", "AirPods Pro 2", "AirPods Pro 3", "AirPods Max", "iPad Pro", "iPad Air", "iPad mini"];
  const CANON_SKIP = ["Ноутбуки на Windows", "ПК / системный блок", "Смартфон Android"]; // группы прайса, а не модели
  // Ключ сравнения написаний: «iPhone Xr», «iphone xr», «айфон хр» → «iphone xr»; «IPhone5s» → «iphone 5s»; «13 ProMax» → «13 pro max».
  function devKey(v) {
    let t = norm(v).replace(/айфон|aйфон/g, "iphone").replace(/айпад/g, "ipad").replace(/эпп?л/g, "apple").replace(/(\d)с(?![а-я])/g, "$1s");
    for (const [a, b] of [["про", "pro"], ["макс", "max"], ["мини", "mini"], ["плюс", "plus"], ["эйр", "air"], ["се", "se"], ["хр", "xr"], ["хс", "xs"], ["икс", "x"], ["вотч", "watch"], ["часы", "watch"]])
      t = t.replace(new RegExp(`(?<![a-zа-я])${a}(?![a-zа-я])`, "g"), b);
    return t.replace(/promax/g, "pro max").replace(/(\d)([a-z])/g, "$1 $2").replace(/([a-z])(\d)/g, "$1 $2").replace(/[^a-z0-9а-я+ ]+/g, " ")
      .replace(/\b(\d) s\b/g, "$1s").replace(/\s+/g, " ").trim();
  }
  const canonList = () => [...(S.svc?.devices || []).filter(d => !CANON_SKIP.includes(d)), ...CANON_EXTRA.filter(d => !(S.svc?.devices || []).includes(d))];
  function canonByKey() {
    if (S.canonKey?.svc === !!S.svc?.devices) return S.canonKey.m;
    const m = new Map(); for (const d of canonList()) if (!m.has(devKey(d))) m.set(devKey(d), d);
    S.canonKey = { svc: !!S.svc?.devices, m }; return m;
  }
  const DEV_SYN = { "хр": "xr", "хс": "xs", "икс": "x", "про": "pro", "макс": "max", "мини": "mini", "плюс": "plus", "эйр": "air", "аир": "air", "се": "se", "макбук": "macbook",
    "айпад": "ipad", "аймак": "imac", "часы": "watch", "вотч": "watch", "эпл": "apple", "аирподс": "airpods", "эйрподс": "airpods", "ультра": "ultra", "м1": "m1", "м2": "m2", "м3": "m3", "м4": "m4" };
  const devWords = q => skWords(String(q).replace(/(\d)с(?![а-я])/gi, "$1s").replace(/pro ?max/gi, "pro max").replace(/про ?макс/gi, "pro max")).split(" ").filter(Boolean).map(w => DEV_SYN[w] || w);
  function devIndex() {
    const ix = S.devIx;
    if (ix && ix.n === S.rows.length && ix.svc === !!S.svc?.devices) return ix;
    // v77: написания одной модели («iPhone Xr», «iphone xr») сливаются в стандартное название (canonByKey) — в подсказках
    // одна строка с общим числом заказов; «как записывали в заказах» — только то, что ни к одной модели не сводится.
    const raw = new Map(), canon = new Map(), ck = canonByKey();
    for (const r of S.rows) {
      const d = String(cell(r, C.device) || "").split("\n")[0].trim(); if (d.length < 3) continue;
      const std = ck.get(devKey(d));
      if (std) { canon.set(std, (canon.get(std) || 0) + 1); continue; }
      const k = devKey(d), e = raw.get(k) || { text: d, n: 0 }; e.n++; raw.set(k, e);
    }
    if (S.svc?.devices) for (const e of raw.values()) { const m = matchDevice(e.text); if (m && !CANON_SKIP.includes(m)) canon.set(m, (canon.get(m) || 0) + e.n); }
    return S.devIx = { n: S.rows.length, svc: !!S.svc?.devices, raw, canon };
  }
  function suggestDevice(value) {
    const box = document.getElementById("ac-dev"); if (!box) return;
    const q = String(value || "").trim();
    if (q.length < 2) { box.innerHTML = ""; return; }
    if (!S.svc?.list && !S.svc?.loading) loadServices().then(() => suggestDevice($app.querySelector(`[data-edit="${C.device}"]`)?.value));
    const ws = devWords(q), ok = t => { const h = skWords(t); return ws.every(w => h.includes(w)); }, ix = devIndex();
    if (canonList().some(d => d === q)) { box.innerHTML = ""; return; } // уже стандартное название
    const priceSet = new Set(S.svc?.devices || []);
    const fromPrice = canonList().filter(ok).map(d => ({ text: d, n: ix.canon.get(d) || 0, price: priceSet.has(d), std: true })).sort((a, b) => b.n - a.n).slice(0, 6);
    const fromOrders = [...ix.raw.values()].filter(e => ok(e.text) && e.n > 1).sort((a, b) => b.n - a.n).slice(0, fromPrice.length ? 3 : 8);
    const all = [...fromPrice, ...fromOrders];
    box.innerHTML = all.map(x => `<button type="button" class="ac-item ac-item--dev" data-devpick="${esc(x.text)}"><b>${esc(x.text)}</b><span>${x.price ? "📋 модель из прайса" : x.std ? "📱 стандартное название" : "как записывали в заказах"}${x.n ? ` · ${x.n} ${ordersWord(x.n)}` : ""}</span></button>`).join("");
  }
  function suggest(c, value, key = curKey()) {
    if(key==null||curKey()!==key)return;
    const box = document.getElementById("ac-" + c); if (!box) return;
    const list = findClients(value,8,c===C.name||/^\s*[№#]/.test(value));
    box.innerHTML = list.map(cl => {
      const p = phonesOf(cl);
      return `<button type="button" class="ac-item" data-client="${esc(cl.key)}" data-from="${c}" data-card="${esc(key)}" data-query="${esc(value)}"><b>${esc(cl.name)}${cl.aka.length ? ` <small>(также: ${esc(cl.aka.slice(0, 2).join(", "))}${cl.aka.length > 2 ? "…" : ""})</small>` : ""}</b>
        <span>${cl.count} ${ordersWord(cl.count)} · ${p.length > 1 ? p.length + " телефона" : esc(p[0]?.text || "без телефона")} · №${esc(cell(cl.last,C.num))} · последний: ${esc(cell(cl.last, C.device) || "—")}, ${esc(String(cell(cl.last, C.date)).slice(0, 10))}</span></button>`;
    }).join("");
  }
  function fillField(c, v, key = curKey()) {
    if(key==null)return;
    if (F[c]?.tel) telSet(c, v);
    const inp = $app.querySelector(`[data-edit="${c}"]`); if (inp) inp.value = v;
    setDirty(key, c, v); inp?.closest('.field')?.classList.toggle('is-dirty',S.dirty.has(key+':'+c));
  }
  function clientPhonePending(key,r) {
    return S.clientPick?.card===key&&S.clientPick.pending&&!phones(serviceValues(key,r)(C.phone)).length;
  }
  function pickClientPhone(value, expected = curKey(), redraw = true) {
    const key=curKey();if(key==null||String(expected)!==String(key))return;
    const cl=clients().find(x=>x.key===S.clientPick?.client),d=phones(value)[0]?.d;
    fillField(C.phone,value,key);
    const source=cl&&[...cl.rows].reverse().find(r=>cell(r,C.gcontact)&&phones(cell(r,C.phone)).some(p=>p.d===d));
    fillField(C.gcontact,source?cell(source,C.gcontact):'',key);
    if(S.clientPick?.card===key)S.clientPick.pending=false;
    if(redraw)rerenderKeep();refreshSaveBar(key);if(key==='new')precontact();
  }
  function pickClient(clientKey, fromPhone, expected = curKey(), query = null) {
    const key=curKey();if(key==null||String(expected)!==String(key))return;
    const r=key==='new'?null:S.byNum.get(location.hash.slice(2)),cl=clients().find(x=>x.key===clientKey);if(!cl)return;
    if(r&&(!editable(C.name,r)||!editable(C.phone,r)))return;
    if(r&&['repair','other','internal'].includes(dealKey(cell(r,C.type)))){servicesOf(key,r);partsOf(key,r);}
    const typed=normDigits(digits(query??$app.querySelector(`[data-edit="${C.phone}"]`)?.value??serviceValues(key,r)(C.phone))),ps=phonesOf(cl);
    const matches=fromPhone&&typed.length>=4&&!(query&&/^\s*[№#]/.test(query))?ps.filter(p=>p.d.includes(typed)):[];
    S.clientPick={card:key,client:cl.key,pending:false};if(key==='new')S.newClient=cl.key;
    fillField(C.name,cl.name,key);fillField(C.gcontact,'',key);
    if(matches.length===1||ps.length===1)pickClientPhone((matches.length===1?matches[0]:ps[0]).text,key,false);
    else{fillField(C.phone,'',key);S.clientPick.pending=ps.length>1;}
    rerenderKeep();
    const nameBox=document.getElementById('ac-'+C.name),phoneBox=document.getElementById('ac-'+C.phone);if(nameBox)nameBox.innerHTML='';
    if(phoneBox)phoneBox.innerHTML=S.clientPick.pending?`<div class="ac-info">У клиента ${ps.length} телефона — выберите:</div>`+ps.map(p=>`<button type="button" class="ac-item" data-phone="${esc(p.text)}" data-card="${esc(key)}"><b>📞 ${esc(p.text)}</b><span>последний раз ${esc(String(p.date).slice(0,10))}</span></button>`).join(''):'';
    if(key==='new'){const box=document.getElementById('client-devs');if(box)box.innerHTML=clientDevicesHtml(cl);precontact();}
    refreshSaveBar(key);
  }
  // ── подсказки «на связи» (v41, 03.10.2026) ─────────────────────────────────────────
  // Владелец: «пытаюсь добавить человека для связи в готовом заказе — не выдаёт список поиска».
  // В v40 подсказки были только у имени и телефона клиента в НОВОМ заказе. Теперь у обоих полей
  // «на связи» в любом заказе: клиенты из базы (та же книга, что у нового заказа) и люди, которые
  // уже бывали «на связи» в других заказах (они могут и не быть клиентами). Самого владельца
  // заказа не предлагаем. Выбор заполняет и имя, и телефон; у клиента несколько номеров — вторым шагом.
  function pastContacts(q) {
    const isD = isDigitQuery(q), d = normDigits(digits(q)), tokens = norm(q).split(" ").filter(Boolean);
    if (isD ? d.length < 4 : tokens.join("").length < 3) return [];
    const seen = new Map();
    for (let i = S.rows.length - 1; i >= 0; i--) {
      const r = S.rows[i], ps = phones(cell(r, C.contactPhone)); if (!ps.length) continue;
      const name = String(cell(r, C.contactName)).trim(), words = norm(name).split(" ");
      const hit = isD ? ps.some(p => p.d.includes(d)) : tokens.every(t => words.some(w => w.startsWith(t)));
      if (hit && !seen.has(ps[0].d)) seen.set(ps[0].d, { name, phone: ps[0].text, d: ps[0].d, num: cell(r, C.num), owner: String(cell(r, C.name)).split("\n")[0] });
    }
    return [...seen.values()].slice(0, 5);
  }
  function suggestProxy(key, c, value) {
    const box = document.getElementById("ac-" + c); if (!box) return;
    const r = key === "new" ? null : S.byNum.get(location.hash.slice(2));
    const own = new Set(phones(r ? cell(r, C.phone) : S.dirty.get("new:" + C.phone)).map(p => p.d));
    const cls = findClients(value).filter(cl => ![...cl.phones.keys()].some(d => own.has(d)));
    const known = new Set(cls.flatMap(cl => [...cl.phones.keys()]));
    const past = pastContacts(value).filter(x => !known.has(x.d) && !own.has(x.d));
    box.innerHTML = cls.map(cl => {
      const p = phonesOf(cl);
      return `<button type="button" class="ac-item" data-pxclient="${esc(cl.key)}" data-from="${c}"><b>${esc(cl.name)}</b>
        <span>клиент · ${cl.count} ${ordersWord(cl.count)} · ${p.length > 1 ? p.length + " телефона" : esc(p[0]?.text || "без телефона")}</span></button>`;
    }).join("") + past.map(x => `<button type="button" class="ac-item" data-pxname="${esc(x.name)}" data-pxphone="${esc(x.phone)}"><b>${esc(x.name || x.phone)}</b>
        <span>был на связи в №${esc(x.num)}${x.owner ? " (за " + esc(x.owner) + ")" : ""} · ${esc(x.phone)}</span></button>`).join("");
  }
  function fillFor(key, c, v) {
    if (F[c]?.tel) telSet(c, v);
    const inp = $app.querySelector(`[data-edit="${c}"]`); if (inp) inp.value = v;
    setDirty(key, c, v); inp?.closest(".field")?.classList.toggle("is-dirty", S.dirty.has(key + ":" + c));
  }
  function pickProxy(it) {
    const key = curKey(); if (key == null) return;
    const clear = () => [C.contactName, C.contactPhone].forEach(c => { const b = document.getElementById("ac-" + c); if (b) b.innerHTML = ""; });
    if (it.dataset.pxclient) {
      const cl = clients().find(x => x.key === it.dataset.pxclient); if (!cl) return;
      fillFor(key, C.contactName, cl.name);
      const ps = phonesOf(cl), typed = normDigits(digits($app.querySelector(`[data-edit="${C.contactPhone}"]`)?.value || ""));
      const byTyped = it.dataset.from === String(C.contactPhone) && typed.length >= 4 ? ps.find(p => p.d.includes(typed)) : null;
      clear();
      if (byTyped || ps.length === 1) fillFor(key, C.contactPhone, (byTyped || ps[0]).text);
      else if (ps.length > 1) document.getElementById("ac-" + C.contactPhone).innerHTML = `<div class="ac-info">У ${esc(cl.name)} ${ps.length} телефона — выберите:</div>` +
        ps.map(p => `<button type="button" class="ac-item" data-pxphone="${esc(p.text)}"><b>📞 ${esc(p.text)}</b><span>последний раз ${esc(String(p.date).slice(0, 10))}</span></button>`).join("");
    } else {
      if (it.dataset.pxname != null && it.dataset.pxname !== "") fillFor(key, C.contactName, it.dataset.pxname);
      fillFor(key, C.contactPhone, it.dataset.pxphone);
      clear();
    }
    refreshSaveBar(key);
  }
  // ── свои выпадающие списки и подсказки (v77) ──────────────────────────────────────────
  // <select> → selHtml (кнопка + список); <datalist> → поле с data-list, подсказки — плавающим списком того же вида.
  // У datalist без атрибута list браузер свой список не показывает, а <option> внутри остаются источником вариантов.
  document.addEventListener("click", e => {
    const open = document.querySelector(".sel.is-open"), b = e.target.closest?.("[data-sel-btn]");
    if (b) { const w = b.closest(".sel"), was = w === open; open?.classList.remove("is-open"); if (!was) { w.classList.add("is-open"); w.querySelector('.sel__opt[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" }); } return; }
    const o = e.target.closest?.("[data-sel-v]");
    if (o) {
      const w = o.closest(".sel"), inp = w.querySelector("[data-sel]");
      inp.value = o.dataset.selV; w.classList.remove("is-open");
      w.querySelector("[data-sel-btn]").innerHTML = (o.dataset.selV ? esc(o.textContent) : `<span class="dd__ph">${esc(o.textContent)}</span>`) + "<i>▾</i>";
      w.querySelectorAll("[data-sel-v]").forEach(x => x.setAttribute("aria-pressed", String(x === o)));
      inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    if (open && !e.target.closest(".sel")) open.classList.remove("is-open");
  });
  var suggFor = null, suggMute = false; // var: render() может позвать hideSugg до этой строки
  function hideSugg() { const p = document.getElementById("sugg-pop"); if (p) p.style.display = "none"; suggFor = null; }
  function showSugg(inp) {
    const dl = document.getElementById(inp.dataset.list); if (!dl || suggMute) return hideSugg();
    const q = norm(inp.value), all = [...new Set([...dl.options].map(o => o.value).filter(Boolean))];
    const list = (q ? all.filter(v => norm(v).includes(q) && norm(v) !== q) : all).slice(0, 40);
    if (!list.length) return hideSugg();
    let pop = document.getElementById("sugg-pop");
    if (!pop) { pop = document.createElement("div"); pop.id = "sugg-pop"; pop.className = "dd__list sugg-pop"; document.body.appendChild(pop); }
    const rc = inp.getBoundingClientRect();
    Object.assign(pop.style, { position: "fixed", left: rc.left + "px", top: rc.bottom + 4 + "px", right: "auto", width: Math.max(rc.width, 220) + "px", maxHeight: Math.max(160, Math.min(320, innerHeight - rc.bottom - 12)) + "px", display: "grid" });
    pop.innerHTML = list.map(v => `<button type="button" class="dd__opt sel__opt" data-sugg-v="${esc(v)}">${esc(v)}</button>`).join("");
    suggFor = inp;
  }
  document.addEventListener('focusin',e=>{const c=Number(e.target.dataset?.edit);if(c===C.name||c===C.phone){const key=curKey();clearTimeout(onEdit.ac);onEdit.ac=setTimeout(()=>suggest(c,e.target.value,key),120);}});
  document.addEventListener("focusin", e => { if (e.target.matches?.("input[data-list]")) showSugg(e.target); });
  document.addEventListener("input", e => { if (e.target.matches?.("input[data-list]")) showSugg(e.target); });
  document.addEventListener("focusout", e => { if (e.target === suggFor) setTimeout(() => { if (document.activeElement !== suggFor) hideSugg(); }, 150); });
  document.addEventListener("pointerdown", e => {
    const o = e.target.closest?.("[data-sugg-v]"); if (!o) return;
    e.preventDefault(); const inp = suggFor; if (!inp) return hideSugg();
    inp.value = o.dataset.suggV; hideSugg(); suggMute = true;
    inp.dispatchEvent(new Event("input", { bubbles: true })); inp.dispatchEvent(new Event("change", { bubbles: true })); suggMute = false;
  });
  window.addEventListener("scroll", hideSugg, { passive: true });
  // pointerdown, а не click: иначе поле теряет фокус раньше, чем выбор успевает сработать.
  document.addEventListener("pointerdown", e => {
    const it = e.target.closest(".ac-item"); if (!it) return;
    e.preventDefault();
    if (it.dataset.pxclient || it.dataset.pxphone) return pickProxy(it);
    if (it.dataset.devpick != null) { // подсказка модели (v76)
      const key = curKey(); if (key == null) return;
      setDirty(key, C.device, it.dataset.devpick);
      const inp = $app.querySelector(`[data-edit="${C.device}"]`); if (inp) inp.value = it.dataset.devpick;
      document.getElementById("ac-dev").innerHTML = ""; refreshSaveBar(key);
      const y = window.scrollY; render(); window.scrollTo(0, y); return; // семейство техники поменялось — чипы и прайс тоже
    }
    if (it.dataset.client) pickClient(it.dataset.client, it.dataset.from === String(C.phone),it.dataset.card??curKey(),it.dataset.query??null);
    else if (it.dataset.phone) pickClientPhone(it.dataset.phone,it.dataset.card??curKey());
  });
  // Автоформат телефона прямо во время ввода (v126, 26.11.2026): как только в
  // поле собрался завершённый номер — 10 цифр без префикса (9xx мобильный, 3xx/4xx
  // регион) или 11 с 8/7 — сразу приводим к канону: российские 8-xxx, Абхазия/ЮО
  // (940/941/943) — +7-xxx. Отдельный слушатель, чтобы не зависеть от порядка и
  // ранних return в onEdit; каретка обязана быть в конце — в середине поля номер
  // не переставляем.
  document.addEventListener("input", e => {
    const t = e.target;
    if (t.dataset?.edit == null || t.dataset.act != null) return;
    const c = +t.dataset.edit;
    if (!F[c]?.tel) return;
    const p = Customer.parse(t.value);
    if (p.length === 1 && /^7\d{10}$/.test(p[0].d) && (t.selectionStart == null || t.selectionStart === t.value.length)) {
      const f = Customer.format(t.value);
      if (f !== t.value) t.value = f;
    }
    const blk = t.closest(".block"), cflagSlot = blk && blk.querySelector(".cflag");
    if (cflagSlot) paintCflag(cflagSlot, t.value);
  });
  document.addEventListener("input", onEdit);
  // Форма своей позиции: поставщика вписали руками — перерисовать подписи (донор → «с какого
  // устройства», Виталя → «попадёт в его таблицу») и подсветку кнопок.
  document.addEventListener("change", e => {
    if (e.target.dataset.skf !== "src" || !S.skAdd) return;
    setTimeout(() => { const y = window.scrollY; const a = document.activeElement?.dataset?.skf; render(); window.scrollTo(0, y); if (a) $app.querySelector(`#sk-add [data-skf="${a}"]`)?.focus({ preventScroll: true }); }, 0);
  });
  // Поставщика вписали руками (или выбрали из подсказок) и ушли из поля: если это Виталя —
  // показать, что есть на складе, а единственную подходящую позицию взять сразу.
  document.addEventListener("change", e => {
    const t = e.target; if (t.dataset.pf !== "src" || t.dataset.part == null || !S.stock?.rows) return;
    const key = curKey(); if (key == null) return;
    const r = key === "new" ? null : S.byNum.get(location.hash.slice(2)), i = +t.dataset.part, p = partsOf(key, r)[i];
    if (!p || !norm(p.src)) return;
    const x = p.stock ? null : skTryBind(key, r, i, null);
    // Перерисовка — после того, как фокус ушёл в следующее поле, и с возвратом фокуса туда.
    setTimeout(() => {
      const a = document.activeElement, d = a?.dataset || {};
      const sel = d.part != null ? `[data-part="${d.part}"][data-pf="${d.pf}"]` : d.edit != null ? `[data-edit="${d.edit}"]` : null;
      const y = window.scrollY; render(); window.scrollTo(0, y);
      if (sel) $app.querySelector(sel)?.focus({ preventScroll: true });
      if (x) toast(`📦 Со склада: ${skShort(x)}${skFrom(x)} — спишется при сохранении`);
    }, 0);
  });
  document.addEventListener("change", e => { if ((e.target.tagName === "SELECT" || e.target.dataset.sel != null || e.target.dataset.watchEdit != null || e.target.dataset.notifyphase != null || e.target.dataset.pf === "name" || e.target.type === "checkbox" || e.target.dataset.act === "impdate" || e.target.dataset.edit === String(C.device) || (e.target.dataset.extra != null && e.target.dataset.col === String(C.device)) || (e.target.dataset.edit != null && F[+e.target.dataset.edit]?.tel)) && e.target.dataset.act !== "multi") onEdit(e); });
  window.addEventListener("hashchange", () => { window.scrollTo(0, 0); render(); });
  window.addEventListener("beforeunload", e => { if (S.pendingDoors > 0 || S.skDirty.size || [...S.dirty.keys()].some(k => !k.startsWith("new:"))) { e.preventDefault(); e.returnValue = ""; } });
  // Новая версия на сайте. GitHub Pages отдаёт страницу с кэшем на 10 минут, и 28.09.2026
  // владелец полчаса смотрел прошлую версию, решив, что правка не работает. Раз в 10 минут
  // (и при возврате на вкладку) сверяем номер версии в свежей странице с нашим.
  const VERSION = +(document.querySelector('script[src*="crm.js"]')?.src.match(/v=(\d+)/)?.[1] || 0);
  async function checkUpdate() {
    if (!VERSION) return;
    try {
      const html = await fetch(location.pathname + "?nocache=" + Date.now(), { cache: "no-store" }).then(r => r.text());
      const v = +(html.match(/crm\.js\?v=(\d+)/)?.[1] || 0);
      if (v > VERSION && !(S.pendingDoors > 0)) toast(`Вышла новая версия оболочки (v${v})`, { label: "Обновить", run: () => S.pendingDoors > 0 ? toast("Подождите — ещё отправляются уведомления клиенту") : location.reload() });
    } catch {}
  }
  setInterval(checkUpdate, 600e3); setTimeout(checkUpdate, 5000);
  // Вариант A (владелец 26.11.2026): работа с разных устройств. Раз в минуту читаем хвост
  // «Журнала изменений»; если появились строки свежее нашего последнего среза — плашка
  // «Коллега обновил базу … Обновить». Свои строки не считаем (jrSelfTs). Автоперезагрузку
  // не делаем — у пользователя может быть несохранённая форма.
  let jrSeen = null, jrSelfTs = "";
  async function checkJournal() {
    if (DEMO || !S.token || S.loading) return;
    try {
      const meta = await api("?fields=sheets(properties(title,gridProperties(rowCount)))");
      const sh = (meta.sheets || []).find(s => s.properties.title === JOURNAL); if (!sh) return;
      const last = sh.properties.gridProperties.rowCount; if (last < 2) return;
      const v = await api(`/values/${encodeURIComponent(`'${JOURNAL}'!A${Math.max(2, last - 5)}:H${last}`)}`);
      const rows = (v.values || []).map(r => ({ when: String(r[0] || ""), num: String(r[1] || ""), who: String(r[3] || ""), field: String(r[4] || "") })).filter(r => r.when);
      if (!rows.length) return;
      const top = rows[rows.length - 1];
      if (!jrSeen) { jrSeen = top; return; }
      if (top.when === jrSeen.when && top.num === jrSeen.num && top.field === jrSeen.field) return;
      const fresh = rows.filter(r => r.when !== jrSeen.when || r.num !== jrSeen.num || r.field !== jrSeen.field);
      jrSeen = top;
      if (fresh.every(r => r.when === jrSelfTs)) return; // только что свои строки
      const nums = [...new Set(fresh.map(r => r.num).filter(Boolean))].join(", №");
      const who = (fresh[fresh.length - 1]?.who || "").split("@")[0] || "кто-то";
      toast(`Коллега обновил базу: ${fresh.length} правк${fresh.length === 1 ? "а" : "и"}${nums ? ` (№${nums})` : ""}, последняя — ${who} в ${top.when.slice(-5)}`, { label: "Обновить", run: () => S.dirty.size ? toast("У вас есть несохранённые правки — сохраните их, потом нажмите ⟳", null, true) : load() }, 30000);
    } catch {}
  }
  setInterval(checkJournal, 60e3); setTimeout(checkJournal, 15e3);
  setInterval(() => { if(document.visibilityState === "visible") refreshSupplierPrices(); }, 60e3);
  setInterval(refreshQuoteStats,60e3); // One Sheets batch-read per 10 minutes, visible quote only.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { checkUpdate(); refreshSupplierPrices(); refreshQuoteStats(); }
    if (document.visibilityState === "visible" && S.rows.length && Date.now() - S.loadedAt > 120e3 && !S.dirty.size && !location.hash.startsWith("#/")) load();
  });

  // ── старт ───────────────────────────────────────────────
  S.view = store.get("crm.view") || "cards"; // вид списка помнится на устройстве
  Object.assign(S.sk, store.get("crm.sk") || {}); // фильтры склада — тоже
  // v159: общие серии до v159 («MacBook», «Apple Watch», «Другие устройства и аксессуары») заменены
  // категориями — сохранённый фильтр сбрасываем, чтобы он не прятал позиции без видимой кнопки.
  if (["MacBook", "Apple Watch", "Другие устройства и аксессуары"].includes(S.sk.ser)) S.sk.ser = "";
  if (typeof S.sk.mac !== "string") S.sk.mac = "";
  const t = saved();
  if (t) S.token = t.t;
  // Долгий вход: включён ли в боте (секрет OAuth-клиента задан). Запоминается, чтобы кнопка входа
  // знала сразу; ответ бота поправляет.
  S.authOn = !!store.get("crm.lg");
  if (!DEMO) fetch(`${CFG.botAuth}/status`).then(r => r.json()).then(x => { const on = !!x.enabled; store.set("crm.lg", on); if (on !== S.authOn) { S.authOn = on; if (!location.hash.startsWith("#/n")) render(); } }).catch(() => {});
  if (DEMO || S.token) load();
  else if (sidGet()) { S.loading = true; render(); sidRefresh().then(ok => { S.loading = false; if (ok) return load(); if (sidLast === "net") S.error = NET_MSG; render(); }); }
  else render();
})();
