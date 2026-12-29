"""Offline publication checks. Run python3 -m unittest discover -s scripts/search."""
from datetime import datetime
import json
from pathlib import Path
import tempfile
import unittest
import xml.etree.ElementTree as ET

from build import PUBLIC, guide, read, repair_catalog, article_links, sitemap_index
from cards import card_key, consolidate, ld, url
from guides import GUIDES, repair_list
from retail import add_product_snapshots, project, rows_html

NOW = datetime.fromisoformat("2026-12-29T15:00:00+03:00")
NEW = {"name": "Example 128GB", "country": "IN", "warehouse": "(S1)", "used": False,
       "stock": True, "price": 56900}
USED = {"name": "Example", "usedId": "ab12", "used": True, "price": 19500,
        "stock": True, "condition": "Не работает камера", "private": "do not expose"}
PATH = "hybrid-products/iphone/phone-s1-40000.html"
KEY = ("Example 128GB", "IN", "(S1)")


def snapshot(*rows):
    return project({"ok": True, "newOk": True, "usedOk": True, "rows": rows and list(rows) or []},
                   {KEY: PATH}, NOW)


def card(region="IN"):
    return ('<html><head><title>Example</title>\n  <link rel="canonical" href="old">\n'
            '  <link rel="alternate" hreflang="en" href="missing">\n'
            '<meta property="og:image" content="https://1iron.ru/assets/a.jpg"></head>'
            '<h1>Example 128GB</h1><p class="price-line"></p><button id="pickBtn" '
            f'data-name="Example 128GB" data-warehouse="(S1)" data-country="{region}"></button></html>')


class TestSearch(unittest.TestCase):
    def test_legacy_index_lists_only_available_maps(self):
        with tempfile.TemporaryDirectory() as tmp:
            web = Path(tmp)
            for name in ("sitemap.xml", "sitemap-products.xml"):
                (web / name).touch()
                sitemap_index(web)
                index = ET.parse(web / "sitemap_index.xml")
                self.assertEqual(index.getroot().tag, "{http://www.sitemaps.org/schemas/sitemap/0.9}sitemapindex")
                entries = [n.text for n in index.findall(".//{*}loc")]
                self.assertEqual(entries[0], url("sitemap.xml"))
                self.assertEqual(entries[-1], url(name))
                self.assertEqual(len(entries), 1 if name == "sitemap.xml" else 2)

    def test_exact_variant_and_price(self):
        items = snapshot(NEW, dict(NEW, price=55000), dict(NEW, country="HK"))["items"]
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["price"], 56900)
        self.assertEqual(items[0]["url"], url(PATH))
        self.assertIn("magazin.html?", items[1]["url"])

    def test_order_and_preorder_are_not_local_stock(self):
        rows = [dict(NEW, stock=False, warehouse=wh, eta=eta)
                for wh, eta in [("(S3)", "1–2 дня"), ("(S4)", "5–8 дней")]]
        result = snapshot(*rows, dict(NEW, warehouse="(S3)"), dict(NEW, price=0))["items"]
        self.assertEqual([x["availability"] for x in result], ["order", "preorder"])
        self.assertNotIn("В наличии", rows_html(result))

    def test_unavailable_partial_bad_data(self):
        for bad in (None, {}, [], {"ok": True, "newOk": True, "rows": "error"}):
            self.assertFalse(project(bad, {})["items"])
        result = project({"ok": True, "newOk": False, "usedOk": True, "rows": [NEW, USED]}, {})
        self.assertEqual([x["name"] for x in result["items"]], ["Example"])
        self.assertNotIn("do not expose", json.dumps(result))

    def test_used_without_price_and_sold(self):
        rows = snapshot(dict(USED, price=0), dict(USED, usedId="wrong?id"), dict(USED, stock=False, usedId="sold"))["items"]
        self.assertEqual(len(rows), 1)
        self.assertNotIn("price", rows[0])
        self.assertIn("Не работает камера", rows_html(rows))
        self.assertIn("Уточнить", rows_html(rows))
        self.assertIn("Заменено стекло", rows_html(snapshot(dict(USED, condition="", description="Заменено стекло"))["items"]))

    def test_html_in_public_fields(self):
        product = dict(NEW, name='phone</script><img src=x onerror=alert(1)> & "')
        self.assertNotIn("<img", rows_html(snapshot(product)["items"]))
        self.assertEqual(ld(product).count("</script>"), 1)

    def test_public_repairs(self):
        src = {"generated_at": "2026-12-29", "services": [{"device": "Example & Pro", "operation": "Замена",
               "price": 1234, "work_only": True, "price_with_part": 4567, "internal": "hidden",
               "options": [{"label": "Работа", "price": 1234, "other": "hidden"}]}]}
        data = repair_catalog(src)
        self.assertNotIn("hidden", json.dumps(data))
        entry = data["services"][0]
        self.assertIn("m=Example+%26+Pro", entry["url"])
        self.assertTrue(entry["work_only"])
        self.assertEqual(entry["price_with_part"], 4567)

    def test_service_examples_skip_ambiguous_prices(self):
        info = GUIDES["remont-iphone-sochi.html"]
        device, op, variant = info["examples"][0]
        s = dict(device=device, operation=op, variant=variant, family="iphone", price=1234)
        def examples(*items):
            return repair_list(info, {"generated_at": "2026-12-29", "services": items})
        self.assertEqual(examples(s)[1][0]["price"], 1234)
        self.assertFalse(examples(s, s)[1])
        for flag in ("price_on_request", "requires_diagnostics", "price_is_from", "work_only", "options", "price_free"):
            self.assertFalse(examples(dict(s, **{flag: True}))[1])
        html, offers = examples(dict(s, price_to=2222))
        self.assertIn("2 222", html)
        self.assertFalse(offers)

    def test_variants_keep_separate_urls(self):
        with tempfile.TemporaryDirectory() as tmp:
            web = Path(tmp)
            for path, region in [(PATH, "IN"), (PATH.replace("40000", "50000"), "IN"),
                                 (PATH.replace("40000", "60000"), "JP"), ("en/" + PATH, "IN")]:
                file = web / path
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(card(region))
            mapping = consolidate(web)
            self.assertEqual(len(mapping), 2)
            self.assertEqual(card_key(card()), KEY)
            self.assertIn(url(PATH), (web / PATH.replace("40000", "50000")).read_text())
            self.assertNotIn('hreflang="en"', (web / PATH.replace("40000", "60000")).read_text())
            self.assertIn('hreflang="en"', (web / PATH).read_text())
            add_product_snapshots(web, snapshot(NEW))
            html = (web / PATH).read_text()
            self.assertIn('"price":56900', html)
            self.assertIn("56 900", html)
            self.assertIn('"priceValidUntil":"2026-12-29"', html)
            self.assertNotIn('id="retail-offer"', (web / PATH.replace("40000", "60000")).read_text())

    def test_guides_are_readable_without_stock_or_js(self):
        base = (PUBLIC / "zapchasti.html").read_text()
        sitemap = (PUBLIC / "sitemap.xml").read_text()
        for path, info in GUIDES.items():
            body = guide(base, path, info, read(PUBLIC, "data/services.json"), project({}, {}))
            self.assertEqual(body.count("<h1>"), 1)
            self.assertIn(info["name"], body)
            self.assertIn(url(path), sitemap)
            self.assertIn(f'rel="canonical" href="{url(path)}"', body)
            self.assertIn("Московская, 5", body)
            self.assertIn('BreadcrumbList', body)
            self.assertNotIn("В наличии ·", body)
            self.assertTrue((PUBLIC / "assets/home" / (info["image"] + ".webp")).is_file())

    def test_bilingual_article_directory(self):
        posts = read(PUBLIC, "articles.json")
        for en in (True, False):
            rows = article_links(PUBLIC, posts, en)
            self.assertGreater(rows.count('href="'), 1)
            self.assertNotIn('href="/undefined"', rows)
            self.assertEqual('href="/en/articles/' in rows, en)
