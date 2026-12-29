"""Only the existing public retail projection is allowed in the search snapshot."""
from datetime import datetime, timezone, timedelta
from html import escape
import json
import re
from urllib.parse import urlencode
import subprocess

from cards import ORIGIN, url

ENDPOINT = "https://order-bot.4489530.workers.dev/mini-catalog"


def clean(s, length=200):
    if not isinstance(s, str):
        return ""
    return " ".join(re.sub(r"<[^>]*>", " ", s).split())[:length]


def get_retail():
    try:
        # One bounded GET per deployment, no auth, no retries or background polling.
        raw = subprocess.check_output(["curl", "-q", "--fail", "--silent", "--show-error",
                                       "--max-time", "14", "--max-filesize", "4000000",
                                       "-H", f"Origin: {ORIGIN}", ENDPOINT], timeout=16)
        return json.loads(raw)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print("::warning::Public retail snapshot unavailable: " + type(exc).__name__)
        return {}


def project(data, cards, now=None):
    now = now or datetime.now(timezone(timedelta(hours=3)))
    ok = isinstance(data, dict) and data.get("ok") is True and isinstance(data.get("rows"), list)
    catalog = {"checkedAt": now.isoformat(timespec="minutes"), "currency": "RUB",
               "note": "Снимок на указанную дату. Перед покупкой проверьте цену, состояние и наличие в карточке.",
               "newOk": ok and data.get("newOk") is True, "usedOk": ok and data.get("usedOk") is True,
               "items": []}
    seen = {}
    for row in data["rows"] if ok else []:
        if not isinstance(row, dict) or type(row.get("used")) is not bool:
            continue
        used = row["used"]
        name = clean(row.get("name"))
        if not name or not catalog["usedOk" if used else "newOk"]:
            continue
        price = row.get("price")
        item = {"name": name, "condition": "used" if used else "new"}
        if type(price) is int and 0 < price < 10**9:
            item["price"] = price
        if used:
            uid = row.get("usedId")
            if not isinstance(uid, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", uid) or row.get("stock") is not True:
                continue
            state = clean(row.get("condition"), 300)
            if not state:
                # The public description can contain service history even when
                # the condition field is blank. Never turn a blank into "new".
                state = clean(row.get("description"), 600)
                if state.startswith(name):
                    state = state[len(name):].lstrip(" ·")
            item.update(url=url("used.html?id=" + uid), availability="in_stock",
                        state=state or "Уточните состояние в карточке")
            dedup = ("used", uid)
        else:
            if "price" not in item or type(row.get("stock")) is not bool:
                continue
            warehouse = clean(row.get("warehouse"))
            mode = {"(S1)": "in_stock", "(S2)": "in_stock", "(S5)": "in_stock",
                    "(S3)": "order", "(S4)": "preorder"}.get(warehouse)
            if not mode or (mode == "in_stock") != row["stock"]:
                continue
            country = clean(row.get("country"), 80)
            identity = (name, country, warehouse)
            card = cards.get(identity)
            # If a card has not been built yet, link to search. Never substitute
            # a different country, storage size, memory, colour or SIM type.
            item.update(availability=mode, url=url(card) if card else ORIGIN + "/magazin.html?" +
                        urlencode({"condition": "new", "q": name[:60]}) + "#tehnika")
            if not row["stock"] and clean(row.get("eta")):
                item["eta"] = clean(row["eta"], 40)
            if country:
                item["region"] = country
            dedup = identity
        # Same rule as findCatalogProduct in hybrid-cart.js. The detail page
        # resolves multiple exact matches to the higher retail price.
        if dedup not in seen or (not used and item["price"] > seen[dedup]["price"]):
            seen[dedup] = item
    catalog["items"] = list(seen.values())
    return catalog


def date_label(catalog):
    return datetime.fromisoformat(catalog["checkedAt"]).strftime("%d.%m.%Y в %H:%M МСК")


def rub(n):
    return f"{n:,}".replace(",", " ") + " ₽" if n else "Уточнить"


def rows_html(items):
    labels = {"in_stock": "В наличии", "order": "Под заказ", "preorder": "Предзаказ"}
    rows = []
    for item in items:
        note = item.get("state") or " · ".join(filter(None, (labels[item["availability"]], item.get("eta"), item.get("region"))))
        rows.append(f'<li><a href="{escape(item["url"])}">{escape(item["name"])}</a>'
                    f'<b>{rub(item.get("price"))}</b><small>{escape(note)}</small></li>')
    return '<ul class="guide-rows">' + "".join(rows) + "</ul>"


def shop_index(catalog):
    grouped = {}
    for item in catalog["items"]:
        if item["condition"] == "used":
            group = "Техника б/у"
        else:
            hit = re.match(r"(iPhone|MacBook|iPad|Apple Watch|AirPods|Samsung|Dyson|Xiaomi)\b", item["name"], re.I)
            group = hit[0] if hit else "Другие товары"
        grouped.setdefault(group, []).append(item)
    if not grouped:
        return ""
    chunks = [f'<details><summary>{escape(name)} · {len(items)}</summary>{rows_html(items)}</details>'
              for name, items in grouped.items()]
    return ('<div class="container guide-index"><details><summary>Каталог по группам товаров</summary>'
            f'<p>Цены за наличный расчёт на {date_label(catalog)}. Сумму и наличие проверьте в карточке перед заказом.</p>'
            + "".join(chunks) + '</details></div>')


def publish(web, catalog):
    (web / "data/shop-catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")))
    cards = sorted({item["url"] for item in catalog["items"] if item["url"].startswith(ORIGIN + "/hybrid-products/")})
    if cards:
        xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        xml += "".join(f"  <url><loc>{escape(link)}</loc></url>\n" for link in cards) + "</urlset>\n"
        (web / "sitemap-products.xml").write_text(xml)
        with (web / "robots.txt").open("a") as out:
            out.write(f"\nSitemap: {ORIGIN}/sitemap-products.xml\n")
    print(f"Retail rows: {len(catalog['items'])}, exact product URLs: {len(cards)}")


def add_product_snapshots(web, catalog):
    """Readable without JS. The cart replaces the snapshot on a live lookup."""
    from urllib.parse import unquote, urlsplit
    from cards import BUSINESS, ld
    check_date = catalog["checkedAt"][:10]
    count = 0
    for item in catalog["items"]:
        if not item["url"].startswith(ORIGIN + "/hybrid-products/"):
            continue
        path = web / unquote(urlsplit(item["url"]).path[1:])
        page = path.read_text()
        image = re.search(r'<meta property="og:image" content="(https://1iron.ru/assets/[^"]+)"', page)
        marker = '<p class="price-line">'
        if not image or marker not in page or "retail-snapshot" in page:
            continue
        status = {"in_stock": ("InStock", "в наличии"), "order": ("BackOrder", "под заказ"),
                  "preorder": ("PreOrder", "предзаказ")}[item["availability"]]
        offer = {"@type": "Offer", "url": item["url"], "price": item["price"], "priceCurrency": "RUB",
                 "priceValidUntil": check_date, "itemCondition": "https://schema.org/NewCondition",
                 "availability": "https://schema.org/" + status[0],
                 "seller": {"@type": "Organization", "@id": BUSINESS, "name": "IRON SERVICE"}}
        product = {"@type": "Product", "name": item["name"], "image": image[1], "url": item["url"], "offers": offer}
        text = (f'<p class="meta-note" id="retail-snapshot">По прайсу на {date_label(catalog)} — '
                f'{rub(item["price"])} наличными, {status[1]}. Уточните перед заказом.</p>')
        page = page.replace(marker, text + marker, 1)
        path.write_text(page.replace("</head>", "  " + ld(product, "retail-offer") + "\n</head>", 1))
        count += 1
    print(f"Dated product offers: {count}")
