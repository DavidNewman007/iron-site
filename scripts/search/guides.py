"""Public copy and explicit price selectors. No prices or inventory in the copy."""
from html import escape as e
from datetime import date
from urllib.parse import urlencode

from cards import url
from retail import date_label, rows_html, rub

GUIDES = {
    "remont-iphone-sochi.html": {
        "name": "Ремонт iPhone в Сочи",
        "title": "Ремонт iPhone в Сочи — замена экрана и аккумулятора",
        "desc": "Цена ремонта айфона зависит от модели и детали. Сравните варианты дисплеев, замену аккумулятора и камеры. Мастерская на Московской, 5 в Сочи.",
        "image": "card-remont", "alt": "Мастер работает с платой телефона под лампой",
        "lead": "Уронили айфон, и по экрану пошла трещина? Если изображение и сенсор в порядке, спросите о замене стекла. Иногда родную матрицу можно сохранить.",
        "button": "Подобрать ремонт iPhone", "href": "/uslugi.html?g=iphone#repair-search",
        "family": "iphone",
        "examples": [
            ("iPhone 13", "замена аккумулятора", "BOX"),
            ("iPhone 14", "замена дисплея", "SOFT OLED 60 Hz"),
            ("iPhone 14", "замена дисплея", "In-Cell TFT Full HD"),
            ("iPhone 15", "замена камеры", "Камеры"),
        ],
        "advice": [
            ("Стекло или дисплей?", "Расскажите, видны ли пятна и полосы, реагирует ли экран на касания по краям. По симптомам мастер подберёт варианты. Решение о переклейке примем после осмотра."),
            ("Айфон быстро разряжается", "Назовите модель и опишите, когда падает заряд. Если телефон выключается на холоде или греется в покое, это тоже важно для диагностики. В прайсе у разных аккумуляторов свои цены и сроки гарантии."),
            ("Сколько займёт ремонт?", "Позвоните до поездки и уточните, есть ли нужная деталь в Сочи. Если телефон уже ремонтировали или внутрь попала жидкость, скажите об этом сразу. Срок и стоимость согласуем до начала работ."),
        ],
        "related": [("kupit-iphone-bu-sochi.html", "Сравнить с б/у iPhone"), ("zapchasti.html", "Запчасти без установки"), ("articles/telefon-v-remont.html", "Как подготовить телефон к ремонту")],
    },
    "remont-macbook-sochi.html": {
        "name": "Ремонт MacBook в Сочи",
        "title": "Ремонт MacBook в Сочи — цены для Air и Pro",
        "desc": "Ремонт Макбука Air и Pro на Московской, 5. Стоимость замены матрицы, дисплея и аккумулятора, профилактика и ремонт платы. Подбор по номеру модели.",
        "image": "how-remont", "alt": "Мастерская IRON SERVICE с ноутбуком на рабочем столе",
        "lead": "У MacBook Air треснул экран, а крышка цела? Сравните стоимость замены матрицы и дисплея в сборе. Для точного расчёта пришлите номер модели с нижней крышки.",
        "button": "Подобрать ремонт MacBook", "href": "/uslugi.html?g=mac#repair-search",
        "family": "mac",
        "examples": [
            ('MacBook Air 13" M2', "замена матрицы без крышки", "OEM"),
            ('MacBook Air 13" M2', "замена дисплея", "OEM в сборе"),
            ('MacBook Air 13" M1', "замена аккумулятора", "M1 · A2337"),
            ('MacBook Pro 14" M1–M5', "замена клавиатуры", ""),
            ('MacBook Air 13" M2', "профилактика", ""),
        ],
        "advice": [
            ("Как отличить две похожие модели?", "Укажите серию Air или Pro, диагональ и чип, если знаете. На нижней крышке ищите букву A и четыре цифры. Например, для MacBook Air 13″ на M2 в нашем прайсе указан A2681."),
            ("Можно ли заменить только матрицу?", "Мастер проверит крышку, петли и рамку. Если их можно сохранить, сравним стоимость отдельной матрицы с дисплеем в сборе. Когда есть вмятина у петли, приложите фото сбоку."),
            ("Макбук не включается после залития", "Отключите зарядку и не пытайтесь включать ноутбук повторно. Сообщите, что пролилось и когда. Если важны данные, предупредите мастера до начала диагностики. Стоимость восстановления платы зависит от повреждений."),
        ],
        "related": [("kupit-macbook-sochi.html", "Сравнить с покупкой MacBook"), ("uslugi.html#rx-water", "После залития"), ("garantiya.html", "Гарантия на ремонт")],
    },
    "kupit-iphone-sochi.html": {
        "name": "Купить новый iPhone в Сочи",
        "title": "Купить новый iPhone в Сочи — модели, цены и сроки",
        "desc": "Новые айфоны в Сочи. Сравните память, цвет и вариант SIM, проверьте наличие и срок заказа. Самовывоз на Московской, 5 или доставка.",
        "image": "card-kupit", "alt": "Проверка телефона перед покупкой",
        "lead": "Нужен новый айфон сегодня? Откройте каталог и выберите «В наличии». Сравнивая цены, проверьте объём памяти и тип SIM у каждой версии.",
        "button": "Выбрать новый iPhone", "href": "/magazin.html?condition=new&q=iPhone#tehnika",
        "line": "iPhone", "conditions": ["new"],
        "advice": [
            ("Что проверить в строке с ценой?", "У двух телефонов одного цвета могут различаться память и тип SIM. Если хотите переставить обычную сим-карту, ищите явное указание SIM + eSIM. Если в названии указан только регион, уточните исполнение перед оплатой."),
            ("Сколько памяти выбрать?", "Посмотрите, сколько места на старом телефоне занимают приложения, фото и видео. Например, если занято уже 120 ГБ, на модели 128 ГБ после переноса останется мало места. Сравните её с версией 256 ГБ."),
            ("Можно ли забрать сегодня?", "Проверьте наличие выбранного цвета и памяти, затем забронируйте устройство в Telegram или MAX. Дождитесь подтверждения самовывоза. Для товара под заказ смотрите срок именно его поставки."),
        ],
        "related": [("kupit-iphone-bu-sochi.html","Сравнить с б/у iPhone"), ("remont-iphone-sochi.html","Отремонтировать свой iPhone"), ("magazin.html#dostavka","Доставка")],
    },
    "kupit-iphone-bu-sochi.html": {
        "name": "Купить б/у iPhone в Сочи",
        "title": "Купить iPhone б/у в Сочи — фото, состояние и цены",
        "desc": "Подержанные айфоны в Сочи с фотографиями конкретных устройств. Сравните состояние, недостатки, комплект и цену. Проверка при выдаче на Московской, 5.",
        "image": "card-bu", "alt": "Осмотр корпуса подержанного телефона при передаче",
        "lead": "Даже у одинаковых айфонов могут отличаться экран, камеры и комплект. Откройте фото конкретного устройства и проверьте, какие особенности указаны в описании.",
        "button": "Смотреть б/у iPhone", "href": "/magazin.html?condition=used&q=iPhone#tehnika",
        "line": "iPhone", "conditions": ["used"],
        "advice": [
            ("Почему цены отличаются?", "У одного аппарата могут быть только следы на корпусе, у другого — неисправная камера или Face ID. Сначала сравните состояние и комплектацию, затем цену. Если чего-то нет в описании, уточните до брони."),
            ("Как проверить при получении?", "Сверьте память и внешний вид с карточкой. Попробуйте снять фото на обе камеры, проверьте звук при звонке, зарядку и разблокировку. Спросите, какие работы проводились с телефоном."),
            ("Что входит в покупку?", "Комплект и гарантия зависят от экземпляра. Проверьте соответствующие строки в карточке. Для оценки своего телефона по trade-in пришлите модель, объём памяти и фотографии корпуса."),
        ],
        "related": [("articles/bu-iphone-chto-proverit-pered-pokupkoy.html","Памятка перед покупкой"), ("kupit-iphone-sochi.html","Новые iPhone"), ("remont-iphone-sochi.html","Цены ремонта")],
    },
    "kupit-macbook-sochi.html": {
        "name": "Купить MacBook в Сочи",
        "title": "Купить MacBook в Сочи — Air и Pro, новые и б/у",
        "desc": "Подберите MacBook Air или Pro по чипу, памяти и экрану. Сравните новые и б/у ноутбуки, состояние и условия выдачи в Сочи на Московской, 5.",
        "image": "how-vitrina", "alt": "Витрина магазина IRON SERVICE в Сочи",
        "lead": "Выбираете между MacBook Air и Pro? Начните с программ, которыми пользуетесь каждый день. Уточните требования к чипу и памяти, а затем сравните нужные конфигурации.",
        "button": "Открыть все MacBook", "href": "/magazin.html?q=MacBook#tehnika",
        "line": "MacBook", "conditions": ["used", "new"],
        "advice": [
            ("Что означают 8/256 и 8/512?", "Первая цифра — объём оперативной памяти в гигабайтах, вторая — накопителя. Если у вас 300 ГБ рабочих файлов и всё нужно держать на ноутбуке, версия 256 ГБ их не вместит."),
            ("Что сравнить у Air и Pro?", "Запишите диагональ, чип и год выпуска. Если работаете с внешним монитором, назовите его модель и разъём. Так можно заранее подобрать подходящий макбук и понять, потребуется ли переходник."),
            ("Как проверить б/у MacBook?", "Посмотрите фото углов корпуса и крышки, уточните состояние аккумулятора и комплект зарядки. При осмотре откройте светлый фон, проверьте клавиши, трекпад и нужные порты."),
        ],
        "related": [("remont-macbook-sochi.html","Ремонт MacBook"), ("magazin.html#dostavka","Доставка и самовывоз"), ("kontakty.html","Как добраться")],
    },
}


def repair_list(info, prices):
    family = info["family"]
    source = [s for s in prices["services"] if s["family"] == family]
    examples = []
    offers = []
    for device, op, variant in info["examples"]:
        match = [s for s in source if s["device"] == device and s["operation"] == op
                 and s.get("variant", "") == variant]
        if len(match) != 1:
            continue
        s = match[0]
        if any(s.get(k) for k in ("price_on_request", "requires_diagnostics", "work_only", "options",
                                  "price_is_from", "price_note", "price_free")) or not s.get("price"):
            continue
        query = urlencode({"m": device, "op": op})
        href = "/uslugi.html?" + query + "#repair-search"
        cost = rub(s["price"])
        label = " · ".join(filter(None, (op.capitalize(), variant if variant != "Камеры" else "")))
        if s.get("price_to"):
            cost = rub(s["price"]) + " – " + rub(s["price_to"])
        else:
            offers.append({"@type": "Offer", "price": s["price"], "priceCurrency": "RUB",
                           "url": url(href[1:].split("#")[0]) + "#repair-search",
                           "itemOffered": {"@type": "Service", "name": device + " · " + label}})
        warranty = f' · гарантия на деталь {s["warranty_days"]} дн.' if s.get("warranty_days") else ""
        examples.append(f'<li><a href="{e(href)}">{e(device)}</a><b>{cost}</b><small>{e(label + warranty)}</small></li>')
    models = sorted({s["device"] for s in source})
    links = "".join(f'<a href="/uslugi.html?{urlencode({"m": m})}#repair-search">{e(m)}</a>' for m in models)
    stamp = date.fromisoformat(prices["generated_at"]).strftime("%d.%m.%Y")
    html = f'<h2>Сколько стоит ремонт</h2><p>Прайс на {stamp}. Выберите модель, чтобы сравнить варианты и условия.</p>'
    if examples:
        html += '<ul class="guide-rows">' + "".join(examples) + '</ul>'
    html += f'<details><summary>Все модели в прайсе</summary><div class="guide-links">{links}</div></details>'
    html += ('<p>Диагностика в большинстве случаев бесплатна. После залития цену согласуем отдельно. '
             '<a href="/garantiya.html">Гарантия на работу — 100 дней</a>. Срок для запчасти зависит от варианта.</p>')
    return html, offers


def selection(info, catalog):
    line = info["line"]
    sections = []
    for condition in info["conditions"]:
        used = condition == "used"
        heading = ("Б/у " if used else "Новые ") + line
        items = [i for i in catalog["items"] if i["condition"] == condition and i["name"].lower().startswith(line.lower() + " ")]
        target = f'/magazin.html?condition={condition}&amp;q={line}#tehnika'
        link = f'<a href="{target}">Проверить в магазине →</a>'
        chunk = f"<h2>{heading}</h2>"
        if not items:
            chunk += '<p>Уточните доступные конфигурации и сроки у нас. ' + link + '</p>'
        else:
            chunk += f'<p>Цены за наличный расчёт на {date_label(catalog)}. Перед поездкой уточните цену и наличие. {link}</p>'
            items.sort(key=lambda i: (i["availability"] != "in_stock", i.get("price", 10**9)))
            if used:
                chunk += rows_html(items)
            else:
                # Name the series without conflating Pro and Pro Max.
                groups = {}
                for item in items:
                    group = item["name"].split(" ", 2)[1]
                    groups.setdefault(group, []).append(item)
                for group, rows in groups.items():
                    chunk += (f'<details><summary>{line} {e(group)} · {len(rows)}</summary>'
                              + rows_html(rows) + '</details>')
        sections.append(chunk)
    return "".join(sections)
