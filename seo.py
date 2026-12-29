"""Everything search engines and AdSense need: page titles, structured data,
sitemap, robots.txt, ads.txt, information pages and buying guides."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any, Callable

from flask import Blueprint, Response, abort, render_template, request
from markupsafe import Markup, escape

from admin_routes import get_site


BUDGET_PAGES = (30000, 50000, 100000)


def slugify(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")


def base_url() -> str:
    return (os.environ.get("PUBLIC_BASE_URL", "").strip() or os.environ.get("RENDER_EXTERNAL_URL", "").strip()
            or request.url_root).rstrip("/")


def absolute(url: str) -> str:
    return url if url.startswith("https://") else base_url() + "/" + url.lstrip("/").replace(" ", "%20")


def rich_text(text: str) -> Markup:
    """Plain text to safe HTML: '## ' headings, '- ' bullet lines, blank line between paragraphs."""
    out: list[str] = []
    in_list = False
    for line in text.splitlines():
        line = line.strip()
        bullet = line.startswith("- ")
        if in_list and not bullet:
            out.append("</ul>")
            in_list = False
        if bullet:
            if not in_list:
                out.append("<ul>")
                in_list = True
            out.append(f"<li>{escape(line[2:])}</li>")
        elif line.startswith("## "):
            out.append(f"<h2>{escape(line[3:])}</h2>")
        elif line:
            out.append(f"<p>{escape(line)}</p>")
    if in_list:
        out.append("</ul>")
    return Markup("".join(out))


def asset_version() -> str:
    static = Path(__file__).resolve().parent / "static"
    return str(int(max((static / f).stat().st_mtime for f in ("css/storefront.css", "js/storefront.js"))))


def business_schema(site: dict[str, Any]) -> dict[str, Any]:
    return {
        "@context": "https://schema.org", "@type": "ElectronicsStore", "name": site["storeName"],
        "url": base_url() + "/", "image": absolute("/static/images/icon-512.png"),
        "telephone": site["phone"], "email": site["email"], "priceRange": "KES",
        "address": {"@type": "PostalAddress", "addressLocality": site["location"], "addressCountry": "KE"},
        "areaServed": "KE",
        "geo": {"@type": "GeoCoordinates", "latitude": -1.2921, "longitude": 36.8219},
        "openingHoursSpecification": {"@type": "OpeningHoursSpecification",
            "dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
            "opens": "08:00", "closes": "18:00"},
        "sameAs": [site[k] for k in ("tiktokUrl", "facebookUrl", "instagramUrl", "youtubeUrl") if site[k]],
    }


def crumbs(*items: tuple[str, str]) -> dict[str, Any]:
    return {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i, "name": name, "item": base_url() + path}
        for i, (name, path) in enumerate((("Home", "/"),) + items, 1)]}


def create_seo_blueprint(get_db: Callable, product_from_row: Callable) -> Blueprint:
    bp = Blueprint("seo", __name__)

    def data() -> tuple[dict, list, list, list, list]:
        with get_db() as db:
            site = get_site(db)
            products = [product_from_row(r) for r in
                        db.execute("SELECT * FROM products ORDER BY featured DESC, name").fetchall()]
            brands = db.execute("SELECT name, slug FROM brands WHERE active=1 ORDER BY sort_order, name").fetchall()
            cats = db.execute("SELECT name FROM categories WHERE active=1 ORDER BY sort_order, name").fetchall()
            guides = db.execute("SELECT * FROM guides WHERE published=1 ORDER BY id").fetchall()
        return site, products, brands, [c["name"] for c in cats], guides

    def faqs(site: dict) -> list[tuple[str, str]]:
        return [
            ("Do I need an account to order a laptop?", "No. Add a laptop to your cart and check out as a guest."),
            ("How can I pay?", "With M-Pesa where it is enabled at checkout, or by offline payment arranged with us."),
            ("How do I choose the right laptop?", "Start with what you will use it for, set a budget, then compare processor, memory and storage."),
            ("Where are you and how do I reach you?", f"We are in {site['location']}. Call {site['phone']}, email {site['email']} or message us on WhatsApp."),
        ]

    def shell(status: int = 200, **page: Any):
        site, products, brands, categories, guides = data()
        page.setdefault("robots", "index,follow")
        page.setdefault("schema", [])
        page.setdefault("products", [])
        return render_template(
            "storefront.html", site=site, page=page, base_url=base_url(), brands=brands, guides=guides,
            categories=categories, slugify=slugify, version=asset_version(), budgets=BUDGET_PAGES,
            faqs=faqs(site),
            google_verification=os.environ.get("GOOGLE_SITE_VERIFICATION", "")), status

    @bp.get("/")
    def home():
        site, products, *_ = data()
        questions = {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faqs(site)]}
        return shell(title=f"Laptops for Sale in Kenya | Online Laptop Shop – {site['storeName']}",
                     description=site["metaDescription"], path="/", heading="Laptops for sale in Kenya",
                     intro=site["footerText"], products=products, schema=[business_schema(site), questions])

    @bp.get("/laptops")
    def all_laptops():
        site, products, *_ = data()
        title = "All Laptops for Sale in Kenya"
        return shell(title=f"{title} – Prices & Specs | {site['storeName']}",
                     description=f"Every laptop at {site['storeName']} with its price in Kenya shillings and specifications.",
                     path="/laptops", heading=title, intro="Compare prices and specifications, then order online.",
                     products=products, schema=[crumbs((title, "/laptops"))])

    def under(amount: int):
        site, products, *_ = data()
        items = sorted((p for p in products if p["price"] <= amount), key=lambda p: p["price"])
        path, title = f"/laptops-under-{amount}", f"Laptops Under KES {amount:,} in Kenya"
        intro = (f"{len(items)} laptop{'s' if len(items) != 1 else ''} priced at KES {amount:,} or less, "
                 "cheapest first.") if items else f"We have no laptops under KES {amount:,} listed right now."
        return shell(title=f"{title} | {site['storeName']}", description=f"{title}. {intro}"[:160], path=path,
                     heading=title, intro=intro, products=items,
                     robots="index,follow" if items else "noindex,follow", schema=[crumbs((title, path))])

    for amount in BUDGET_PAGES:
        bp.add_url_rule(f"/laptops-under-{amount}", f"under_{amount}", lambda amount=amount: under(amount))

    @bp.get("/product/<product_id>")
    def product(product_id: str):
        site, products, *_ = data()
        p = next((x for x in products if x["id"] == product_id), None)
        if not p:
            return shell(404, title="Laptop not found", description=site["metaDescription"], path="/",
                         robots="noindex", heading="Laptop not found", intro="It may have been sold or removed.",
                         products=products[:8])
        path = f"/product/{p['id']}"
        schema = {
            "@context": "https://schema.org", "@type": "Product", "name": p["name"],
            "description": p["description"], "image": [absolute(i) for i in p["images"]],
            "brand": {"@type": "Brand", "name": p["brand"]}, "category": p["category"],
            "offers": {"@type": "Offer", "url": base_url() + path, "priceCurrency": "KES", "price": p["price"],
                       "availability": "https://schema.org/" + ("InStock" if p["stock"] > 0 else "OutOfStock")}}
        return shell(title=f"{p['name']} Price in Kenya | {site['storeName']}",
                     description=f"{p['name']}: KES {p['price']:,.0f}. {p['description']}"[:160], path=path,
                     heading=p["name"], intro=p["description"], product=p,
                     image=p["images"][0] if p["images"] else None,
                     schema=[schema, crumbs((p["name"], path))])

    def listing(kind: str, name: str, slug: str, items: list, site: dict):
        path = f"/{kind}/{slug}"
        title = f"{name} Laptops in Kenya"
        intro = (f"Browse {name} laptops from {site['storeName']} with prices in Kenya shillings and full "
                 "specifications.") if items else f"We have no {name} laptops listed right now. Contact us to ask."
        # Empty listings are thin pages, so keep them out of Google until they have stock.
        return shell(title=f"{title} – Prices & Specs | {site['storeName']}", description=intro[:160], path=path,
                     heading=title, intro=intro, products=items, robots="index,follow" if items else "noindex,follow",
                     schema=[crumbs((title, path))])

    @bp.get("/brand/<slug>")
    def brand(slug: str):
        site, products, brands, *_ = data()
        match = next((b for b in brands if b["slug"] == slug), None)
        if not match:
            abort(404)
        return listing("brand", match["name"], slug,
                       [p for p in products if p["brand"].lower() == match["name"].lower()], site)

    @bp.get("/category/<slug>")
    def category(slug: str):
        site, products, _, categories, _ = data()
        name = next((c for c in categories if slugify(c) == slug), None)
        if not name:
            abort(404)
        return listing("category", name, slug,
                       [p for p in products if p["category"].lower() == name.lower()], site)

    @bp.get("/checkout")
    @bp.get("/compare")
    def private_pages():
        site = data()[0]
        return shell(title=f"{request.path[1:].title()} | {site['storeName']}", description=site["metaDescription"],
                     path=request.path, robots="noindex", heading=request.path[1:].title(), intro="")

    def info(path: str, title: str, body: Markup, description: str, **extra: Any):
        site, _, brands, categories, guides = data()
        return render_template("page.html", site=site, path=path, title=title, body=body, description=description,
                               base_url=base_url(), guides=guides, brands=brands, version=asset_version(),
                               schema=extra.pop("schema", [crumbs((title, path))]), **extra)

    @bp.get("/about")
    def about():
        site = data()[0]
        text = site["aboutText"] or (
            f"{site['storeName']} sells laptops to customers in Kenya. {site['footerText']}\n\n"
            "## How ordering works\n- Browse or search, and compare up to four laptops side by side.\n"
            "- Add to your cart and check out as a guest. No account is needed.\n"
            "- Pay with M-Pesa where enabled, or arrange offline payment.")
        return info("/about", f"About {site['storeName']}", rich_text(text), text[:160])

    @bp.get("/contact")
    def contact():
        site = data()[0]
        body = Markup(
            f"<p>Questions about a laptop or an order? Reach us any of these ways.</p><ul>"
            f"<li>Phone: <a href='tel:{escape(re.sub(r'[^+0-9]', '', site['phone']))}'>{escape(site['phone'])}</a></li>"
            f"<li>WhatsApp: <a href='https://wa.me/{escape(site['whatsapp'])}'>Chat with us</a></li>"
            f"<li>Email: <a href='mailto:{escape(site['email'])}'>{escape(site['email'])}</a></li>"
            f"<li>Location: {escape(site['location'])}</li></ul>")
        return info("/contact", f"Contact {site['storeName']}", body,
                    f"Phone, WhatsApp and email for {site['storeName']}, {site['location']}.")

    @bp.get("/privacy")
    def privacy():
        site = data()[0]
        ads = ("\n## Advertising\nWe show ads from Google AdSense. Google and its partners use cookies to serve "
               "ads based on your visits to this and other websites. You can turn off personalised ads at "
               "https://adssettings.google.com. See https://policies.google.com/technologies/partner-sites for how "
               "Google uses data from sites that use its services.\n") if site["adsenseClient"] else ""
        text = f"""This policy explains what {site['storeName']} collects when you use this website.

## What we collect
- Order details you give us: name, email, phone number and delivery address.
- Messages you send through the problem report form, and any contact you add.
- Questions you type to the AI assistant.
- Visit records: pages viewed, searches, items added to the cart and WhatsApp button clicks, with dates and times.
- About your device: its type, operating system, browser, screen size, language, a shortened network (IP) address, the site that referred you and a random identifier. Visit records are deleted after 90 days as the site is used.
- If you place an order, we can connect your visit records to that order.
- Technical errors that happen while you use the site.

## How we use it
- To process, deliver and support your order.
- To fix problems and improve the store.

## Who receives it
- Payment providers, to process M-Pesa payments (your phone number and the amount).
- Our AI provider (Cohere), which receives the questions you ask the assistant.
- Our hosting and email providers, which run the website.
We do not sell your personal details.

## Cookies and browser storage
Your cart, comparison list and visitor identifier are saved in your browser. A sign-in cookie is used by the store administrator.
{ads}
## Your rights
Under Kenya's Data Protection Act, 2019, you may ask to see, correct or delete your personal data. Contact us at {site['email']} or {site['phone']}."""
        return info("/privacy", "Privacy policy", rich_text(text), f"How {site['storeName']} handles your data.")

    @bp.get("/terms")
    def terms():
        site = data()[0]
        if not site["termsText"]:
            abort(404)
        return info("/terms", "Delivery, warranty and returns", rich_text(site["termsText"]),
                    site["termsText"][:160])

    @bp.get("/guides")
    def guide_list():
        site, *_, guides = data()
        body = Markup("").join(
            Markup('<a class="ppk-guide" href="/guides/{}"><h2>{}</h2><p>{}</p><span>Read guide →</span></a>')
            .format(g["slug"], g["title"], g["summary"]) for g in guides) or Markup("<p>Guides are coming soon.</p>")
        return info("/guides", "Laptop buying guides for Kenya", body,
                    f"Practical laptop buying advice from {site['storeName']}.")

    @bp.get("/guides/<slug>")
    def guide(slug: str):
        site, *_, guides = data()
        g = next((x for x in guides if x["slug"] == slug), None)
        if not g:
            abort(404)
        path = f"/guides/{slug}"
        article = {"@context": "https://schema.org", "@type": "Article", "headline": g["title"],
                   "description": g["summary"], "dateModified": g["updated_at"],
                   "author": {"@type": "Organization", "name": site["storeName"]}}
        return info(path, g["title"], rich_text(g["body"]), g["summary"], article=True,
                    schema=[article, crumbs(("Guides", "/guides"), (g["title"], path))])

    @bp.get("/robots.txt")
    def robots():
        return Response(f"User-agent: *\nDisallow: /admin\nDisallow: /api/admin\nDisallow: /api/orders\n"
                        f"Disallow: /verify/\n\nSitemap: {base_url()}/sitemap.xml\n", mimetype="text/plain")

    @bp.get("/sitemap.xml")
    def sitemap():
        site, products, brands, categories, guides = data()
        stocked_brands = {p["brand"].lower() for p in products}
        stocked_cats = {p["category"].lower() for p in products}
        paths = ["/", "/about", "/contact", "/privacy", "/guides"]
        paths += ["/terms"] if site["termsText"] else []
        paths += ["/laptops"] if products else []
        paths += [f"/laptops-under-{a}" for a in BUDGET_PAGES if any(p["price"] <= a for p in products)]
        paths += [f"/product/{p['id']}" for p in products]
        paths += [f"/brand/{b['slug']}" for b in brands if b["name"].lower() in stocked_brands]
        paths += [f"/category/{slugify(c)}" for c in categories if c.lower() in stocked_cats]
        paths += [f"/guides/{g['slug']}" for g in guides]
        urls = "".join(f"<url><loc>{escape(base_url() + p)}</loc></url>" for p in paths)
        return Response('<?xml version="1.0" encoding="UTF-8"?>'
                        f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>',
                        mimetype="application/xml")

    @bp.get("/ads.txt")
    def ads_txt():
        client = data()[0]["adsenseClient"]
        if not client:
            abort(404)
        return Response(f"google.com, {client.removeprefix('ca-')}, DIRECT, f08c47fec0942fa0\n",
                        mimetype="text/plain")

    return bp
