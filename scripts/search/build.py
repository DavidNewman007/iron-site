"""Generate crawlable HTML after checkout/price sync, before uploading GitHub Pages.

The working copy stays untouched. For a local build pass --preview NEW_DIRECTORY.
"""
import argparse
from datetime import datetime
from html import escape as e, unescape
import json
import os
from pathlib import Path
import re
import shutil
from urllib.parse import unquote, urlencode, urlsplit
import xml.etree.ElementTree as ET

from cards import ORIGIN, BUSINESS, consolidate, ld, url
from guides import GUIDES, repair_list, selection
from retail import add_product_snapshots, get_retail, project, publish, rub, shop_index

PUBLIC = Path(__file__).resolve().parents[2] / "public"
SITE = ORIGIN + "/#website"
ORG = {"@id": BUSINESS, "@type": "LocalBusiness", "name": "IRON SERVICE",
       "url": ORIGIN + "/", "telephone": "+79288509404",
       "address": {"@type": "PostalAddress", "addressLocality": "Сочи", "streetAddress": "ул. Московская, 5", "addressCountry": "RU"}}


def read(web, name):
    return json.loads((web / name).read_text())


def put(html, marker, replacement):
    if html.count(marker) != 1:
        raise ValueError(f"Expected a single {marker} in source")
    return html.replace(marker, replacement)


def page_data(path, name, kind="WebPage", lang="ru", parent=None, entity=None):
    target = url(path)
    crumbs = [("Главная", "") if lang == "ru" else ("Home", "en/")]
    if parent:
        crumbs.append(parent)
    crumbs.append((name, path))
    trail = {"@type": "BreadcrumbList", "@id": target + "#breadcrumbs", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": label, "item": url(link)}
        for i, (label, link) in enumerate(crumbs)]}
    page = {"@type": kind, "@id": target + "#page", "url": target, "name": name, "inLanguage": lang,
            "isPartOf": {"@id": SITE}, "breadcrumb": {"@id": trail["@id"]}, "publisher": {"@id": BUSINESS}}
    if entity:
        page["mainEntity"] = entity
    return ld({"@graph": [page, trail, ORG]})


def section(text, tag):
    return text[text.index(f"<{tag} "):text.index(f"</{tag}>") + len(tag) + 3]


def guide(template, path, info, prices, catalog):
    name = info["name"]
    title = e(info["title"]) + " | IRON SERVICE"
    desc = e(info["desc"])
    image = "assets/home/" + info["image"] + ".webp"
    repair = "family" in info
    parent = ("Услуги", "uslugi.html") if repair else ("Магазин", "magazin.html")
    if repair:
        offers, specific = repair_list(info, prices)
        entity = {"@type": "Service", "@id": url(path) + "#repair", "name": name, "serviceType": name,
                  "areaServed": {"@type": "City", "name": "Сочи"}, "provider": {"@id": BUSINESS}, "url": url(path)}
        if specific:
            entity["offers"] = specific
        schema = page_data(path, name, parent=parent, entity=entity)
    else:
        offers = selection(info, catalog)
        schema = page_data(path, name, "CollectionPage", parent=parent)
    related = "".join(f'<a href="/{link}">{e(label)}</a>' for link, label in info["related"])
    advice = "".join(f'<article><h3>{e(q)}</h3><p>{e(a)}</p></article>' for q, a in info["advice"])
    header = section(template, "header").replace(' aria-current="page"', '').replace('href="index.html"', 'href="/"')
    footer = section(template, "footer").replace(' style="margin-top:1.5rem"', "")
    if not repair:
        footer = footer.replace("kontakty.html#zayavka", "magazin.html").replace("Записаться на ремонт", "В магазин")
    return f"""<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; base-uri 'self'; object-src 'none'; form-action 'self'; style-src 'self' https://fonts.bunny.net; font-src 'self' https://fonts.bunny.net; script-src 'self'; img-src 'self' data:; upgrade-insecure-requests">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <title>{title}</title>
  <meta name="description" content="{desc}">
  <link rel="canonical" href="{url(path)}">
  <meta property="og:url" content="{url(path)}">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="ru_RU">
  <meta property="og:title" content="{title}">
  <meta property="og:description" content="{desc}">
  <meta property="og:image" content="{url(image)}">
  <link rel="icon" href="/assets/logo-icon.png">
  <link rel="preconnect" href="https://fonts.bunny.net">
  <link rel="stylesheet" href="https://fonts.bunny.net/css?family=oswald:400,600,700|pt-sans-narrow:400,700">
  <link rel="stylesheet" href="/css/styles.css?v=2026-12-21-1">
  <link rel="stylesheet" href="/css/guide.css?v=2912a">
  {schema}
</head>
<body>
  {header}
  <main class="guide">
    <div class="container">
      <nav class="guide-trail" aria-label="Навигация по разделам"><a href="/">Главная</a> / <a href="/{parent[1]}">{parent[0]}</a> / {e(name)}</nav>
      <div class="guide-cover">
        <div>
          <p class="guide-address">Сочи · Московская, 5</p>
          <h1>{e(name)}</h1>
          <p>{e(info['lead'])}</p>
          <div class="guide-actions"><a class="btn btn-primary" href="{e(info['href'])}">{e(info['button'])}</a><a href="tel:+79288509404">+7 928 850-94-04</a></div>
        </div>
        <img src="/{image}" alt="{e(info['alt'])}" width="900" height="600" fetchpriority="high">
      </div>
      <div class="guide-layout">
        <section class="guide-prices">{offers}</section>
        <section class="guide-advice"><h2>{"До визита в мастерскую" if repair else "Как выбрать"}</h2>{advice}</section>
      </div>
      <section class="guide-visit">
        <h2>{"Куда привезти устройство" if repair else "Где забрать заказ"}</h2>
        <p>IRON SERVICE · Сочи, ул. Московская, 5. Вход со двора ул. Островского, цокольный этаж.
        <a href="/kontakty.html">Карта и часы работы</a></p>
        <div class="guide-actions"><a class="btn btn-secondary" href="https://t.me/ironsochi">Написать в Telegram</a>
        <a href="https://wa.me/79288509404">WhatsApp</a></div>
      </section>
      <nav class="guide-links" aria-label="Также по теме">{related}</nav>
    </div>
  </main>
  {footer}
  <script defer src="/js/main.js"></script>
</body>
</html>
"""


def repair_catalog(prices):
    # The source contains editorial notes and a quality dictionary. Expose
    # only customer-facing fields, with a precise link for every repair.
    allowed = ("device", "operation", "models", "year_from", "year_to", "variant", "price",
               "price_is_from", "price_free", "price_to", "price_on_request", "requires_diagnostics",
               "work_only", "price_with_part", "price_note", "note", "warranty_days")
    services = []
    for row in prices["services"]:
        entry = {k: row[k] for k in allowed if k in row}
        if row.get("options"):
            entry["options"] = [{k: opt[k] for k in ("label", "price", "warranty", "free", "from", "on_request") if k in opt}
                                for opt in row["options"]]
        query = urlencode({"m": row["device"], "op": row["operation"]})
        entry["url"] = ORIGIN + "/uslugi.html?" + query + "#repair-search"
        services.append(entry)
    return {"generated_at": prices["generated_at"], "currency": "RUB", "services": services}


def parts_index(parts):
    when = datetime.fromisoformat(parts["обновлено"].replace("Z", "+00:00")).strftime("%d.%m.%Y")
    groups = {}
    for part in parts["позиции"]:
        groups.setdefault(part["узел"], []).append(part)
    out = []
    for label, rows in groups.items():
        # Keep the exact variant, colour, warranty and model together. The
        # separate live shelf is authoritative for stock, not this daily file.
        choices = []
        seen = set()
        for row in rows:
            model = row["модель"]
            if model in seen or len(choices) >= 5 or not row.get("цена"):
                continue
            seen.add(model)
            query = urlencode({"q": model + " " + label})
            note = " · ".join(filter(None, (row.get("вариант"), row.get("цвет"), row.get("гарантия"))))
            choices.append(f'<li><a href="/zapchasti.html?{query}#parts-board">{e(model)} · {e(label)}</a>'
                           f'<b>{rub(row["цена"])}</b><small>{e(note)}</small></li>')
        if choices:
            out.append(f'<details><summary>{e(label.capitalize())}</summary><ul class="guide-rows">'
                       + "".join(choices) + '</ul></details>')
    return ('<div class="guide-index"><details><summary>Примеры цен по видам запчастей</summary>'
            f'<p>На {when}, без установки. <a href="/zapchasti-prays.html">Проверить склад в Сочи</a> · '
            '<a href="/remont-iphone-sochi.html">Ремонт iPhone с установкой</a></p>'
            + "".join(out) + '</details></div>')


def article_links(web, data, en):
    suffix = "_en" if en else ""
    rows = []
    for item in data:
        link = item.get("url" + suffix)
        title = item.get("title" + suffix)
        if not title or not link or not re.fullmatch(r"(en/)?articles/[^/]+\.html", link) or not (web / link).is_file():
            continue
        rows.append(f'<a class="card article-card" href="/{e(link)}"><h3>{e(title)}</h3></a>')
    return "".join(rows)


def enrich(web, catalog, parts):
    articles = read(web, "articles.json")
    for path in ["index.html", "uslugi.html", "magazin.html", "zapchasti.html", "zapchasti-prays.html",
                 "kontakty.html", "garantiya.html", "articles.html", "en/articles.html",
                 "en/services.html", "en/shop.html", "en/contacts.html", "en/warranty.html"]:
        file = web / path
        html = file.read_text()
        en = path.startswith("en/")
        title = unescape(re.search(r"<title>(.*?)</title>", html)[1])
        if path == "index.html":
            schema = ld({"@type": "WebSite", "@id": SITE, "name": "IRON SERVICE", "url": ORIGIN + "/",
                         "inLanguage": ["ru", "en"], "publisher": {"@id": BUSINESS}})
        else:
            contact = path in ("kontakty.html", "en/contacts.html")
            kind = "ContactPage" if contact else ("WebPage" if path in ("garantiya.html", "en/warranty.html") else "CollectionPage")
            schema = page_data(path, title, kind, "en" if en else "ru", entity={"@id": BUSINESS} if contact else None)
        if path == "magazin.html":
            html = put(html, "<!-- shop-directory -->", shop_index(catalog))
        elif path == "zapchasti.html":
            html = put(html, "<!-- parts-directory -->", parts_index(parts))
        elif path.endswith("articles.html"):
            grid = '<div id="articles-grid" class="cards">'
            html = put(html, grid + "</div>", grid + article_links(web, articles, en) + "</div>")
        file.write_text(put(html, "</head>", "  " + schema + "\n</head>"))


def sitemap_index(web):
    # The historic URL is still registered in Webmaster. Keep it valid even
    # when the retail API is down and there is no product sitemap this time.
    root = ET.Element("sitemapindex", xmlns="http://www.sitemaps.org/schemas/sitemap/0.9")
    for path in ("sitemap.xml", "sitemap-products.xml"):
        if (web / path).is_file():
            ET.SubElement(ET.SubElement(root, "sitemap"), "loc").text = url(path)
    ET.ElementTree(root).write(web / "sitemap_index.xml", encoding="utf-8", xml_declaration=True)


def verify(web):
    urls = set()
    maps = ET.parse(web / "sitemap_index.xml").findall(".//{*}loc")
    if not maps or maps[0].text != url("sitemap.xml"):
        raise ValueError("Missing primary sitemap")
    for entry in maps:
        path = web / urlsplit(entry.text).path[1:]
        for n in ET.parse(path).findall(".//{*}loc"):
            target = n.text
            u = urlsplit(target)
            if not target.startswith(ORIGIN + "/") or target in urls or u.query or u.fragment:
                raise ValueError("Invalid sitemap URL: " + target)
            urls.add(target)
            source = (web / unquote(u.path[1:]) / "index.html" if u.path.endswith("/") else web / unquote(u.path[1:])).read_text()
            canonical = re.findall(r'<link rel="canonical" href="([^"]+)"', source)
            if len(canonical) != 1 or unquote(unescape(canonical[0])) != unquote(target) or re.search('name="robots"[^>]+noindex', source):
                raise ValueError("Invalid canonical in sitemap: " + target)
            for block in re.findall(r'<script type="application/ld\+json"[^>]*>(.*?)</script>', source, re.S):
                json.loads(block)
    if not {url(k) for k in GUIDES} <= urls:
        raise ValueError("Missing guide in sitemap")
    print(f"Verified {len(urls)} unique sitemap URLs.")


def build(web, data=None):
    template = (web / "zapchasti.html").read_text()
    prices = read(web, "data/services.json")
    parts = read(web, "data/parts.json")
    (web / "data/repair-catalog.json").write_text(json.dumps(repair_catalog(prices), ensure_ascii=False, separators=(",", ":")))
    cards = consolidate(web)
    catalog = project(get_retail() if data is None else data, cards)
    publish(web, catalog)
    sitemap_index(web)
    add_product_snapshots(web, catalog)
    for path, info in GUIDES.items():
        (web / path).write_text(guide(template, path, info, prices, catalog))
    enrich(web, catalog, parts)
    verify(web)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--preview", type=Path, help="Build a new, disposable directory outside public")
    mode.add_argument("--pages", action="store_true", help="Only in a disposable Actions checkout")
    args = parser.parse_args()
    if args.pages:
        if os.environ.get("GITHUB_ACTIONS") != "true":
            parser.error("Use --preview locally. Do not rewrite tracked files.")
        web = PUBLIC
    else:
        web = args.preview.resolve()
        if web == PUBLIC or PUBLIC in web.parents:
            parser.error("Preview must be outside public")
        shutil.copytree(PUBLIC, web, ignore=shutil.ignore_patterns(".DS_Store"))
        shutil.copyfile(PUBLIC / "js/config.example.js", web / "js/config.js")
    build(web)
