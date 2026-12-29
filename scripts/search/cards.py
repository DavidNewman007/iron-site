"""Consolidate only identical sellable variants in the disposable Pages tree."""
from collections import defaultdict
from html import escape, unescape
import json
import re
from urllib.parse import quote

ORIGIN = "https://1iron.ru"
BUSINESS = ORIGIN + "/#business"


def url(path):
    return ORIGIN + "/" + quote(path, safe="/?=&-_.~%")


def ld(data, element_id=""):
    text = json.dumps({"@context": "https://schema.org", **data}, ensure_ascii=False, separators=(",", ":"))
    attr = f' id="{element_id}"' if element_id else ""
    return f'<script type="application/ld+json"{attr}>' + text.replace("<", "\\u003c") + "</script>"


def key(row):
    # Country can distinguish SIM, keyboard and regional versions. Warehouse
    # distinguishes pickup, order and preorder. Never use fuzzy model matching.
    return tuple(row.get(field, "").strip() for field in ("name", "country", "warehouse"))


def card_key(source):
    marker = re.search(r'<button\b[^>]*\bid="pickBtn"[^>]*>', source)
    if marker:
        fields = {k: unescape(v) for k, v in re.findall(r'data-([a-z]+)="([^"]*)"', marker[0])}
        if fields.get("name") and fields.get("warehouse"):
            return key(fields)
    return None


def collect(web):
    groups = defaultdict(list)
    for lang, folder in (("ru", "hybrid-products"), ("en", "en/hybrid-products")):
        for path in (web / folder).glob("*/*.html"):
            source = path.read_text()
            identity = card_key(source)
            if identity:
                # A page with an image, a current cart and a complete head wins.
                score = ('id="mainImg"' not in source, 'hybrid-cart.js?v=2026-11' not in source,
                         'rel="canonical"' not in source, path.relative_to(web).as_posix())
                groups[(lang, identity)].append(score)
    return {k: [r[-1] for r in sorted(v)] for k, v in groups.items()}


def consolidate(web):
    groups = collect(web)
    aliases = 0
    for (lang, identity), paths in groups.items():
        dest = url(paths[0])
        links = f'<link rel="canonical" href="{escape(dest)}">'
        # Don't advertise translations that were never generated. The same
        # logical variant can have a different file name in the other language.
        if ("ru", identity) in groups and ("en", identity) in groups:
            for tag in ("ru", "en", "x-default"):
                link = url(groups[("en" if tag == "en" else "ru", identity)][0])
                links += f'\n  <link rel="alternate" hreflang="{tag}" href="{escape(link)}">'
        for i, relative in enumerate(paths):
            path = web / relative
            page = path.read_text()
            head, body = page.split("</head>", 1)
            head = re.sub(r'  <link rel="(?:canonical|alternate)"[^>]*>\s*\n', '', head)
            head = re.sub(r'<meta property="og:url"[^>]*>', f'<meta property="og:url" content="{escape(dest)}">', head)
            head += "  " + (links if not i else links.split("\n")[0]) + "\n"
            aliases += int(i > 0)
            if not i:
                title = re.search(r"<h1[^>]*>([^<]+)</h1>", body)
                name = escape(unescape(title[1])) if title else escape(identity[0])
                suffix = "in Sochi" if lang == "en" else "в Сочи"
                head = re.sub(r"<title>.*?</title>", lambda _: f"<title>{name} {suffix} | IRON SERVICE</title>", head)
                if 'name="description"' not in head:
                    head += f'  <meta name="description" content="{name} {suffix} · IRON SERVICE">\n'
            # Scripts in the stock card continue to read and display live prices.
            # Bind markup only to a successful exact match in that same lookup.
            body = re.sub(r'js/hybrid-cart\.js(?:\?v=[^"]*)?"', 'js/hybrid-cart.js?v=2912seo"', body)
            path.write_text(head + "</head>" + body)
    print(f"Product variants by language: {len(groups)}, duplicate URLs consolidated: {aliases}")
    return {identity: paths[0] for (lang, identity), paths in groups.items() if lang == "ru"}
