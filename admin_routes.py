"""Admin features: website content, categories, videos, sales, analytics,
customer problems, activity log, password and backups."""
from __future__ import annotations

import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import time
import uuid
from collections import Counter, defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

from flask import Blueprint, current_app, jsonify, request, send_file, session
from werkzeug.security import generate_password_hash

from mailer import mail_configured, send_mail

import cloud_db

EAT = timezone(timedelta(hours=3))  # Kenya time, used to group sales and visits by day
MAX_VIDEO_BYTES = 200 * 1024 * 1024
CLOUD_VIDEO_BYTES = 20 * 1024 * 1024
ORDER_STATUSES = ("received", "processing", "shipped", "delivered", "cancelled")
DEFAULT_CATEGORIES = ["Everyday", "Creator", "2-in-1", "Performance"]

DEFAULT_PRIVACY = """This policy explains what {store} collects when you use this website.

## What we collect
- Order details you give us: name, email, phone number and delivery address.
- Reviews you choose to post: the name you enter, your rating and your words.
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

## Your rights
Under Kenya's Data Protection Act, 2019, you may ask to see, correct or delete your personal data. Contact us at {email} or {phone}."""

DEFAULT_SITE: dict[str, Any] = {
    "storeName": "LaptopPlace Kenya",
    "tagline": "Shop Smart. Work Better.",
    "metaDescription": "Explore carefully selected laptops, compare real specifications, and order as a guest.",
    "logoUrl": "",
    "phone": "+254 799 095 244",
    "whatsapp": "254799095244",
    "email": "info@laptopplacekenya.co.ke",
    "location": "Nairobi, Kenya",
    "topbarText": "🚚 Free Countrywide Delivery on Any Laptop You Purchase",
    "announcement": "",
    "footerText": "Your trusted source for genuine laptops and accessories in Kenya.",
    "aboutTitle": "",
    "aboutText": "",
    "tiktokUrl": "https://www.tiktok.com/@laptoplace",
    "facebookUrl": "",
    "instagramUrl": "",
    "youtubeUrl": "",
    "termsText": "",
    "adsenseClient": "",
    "adsenseSlot": "",
    "seoTitle": "Laptops for Sale in Kenya | Online Laptop Shop – {store}",
    "categoryTitle": "Shop by category",
    "productsTitle": "Laptops for sale",
    "promoTitle": "Not sure which laptop to buy?",
    "promoText": "Tell us your budget and what you'll use it for.",
    "promoButton": "Ask on WhatsApp",
    "helpTitle": "We're Online! 🙋",
    "helpText": "Do you need help buying?",
    "introTitle": "Buying a laptop in Kenya",
    "introText": "{store} is an online laptop shop in {location}. Each listing shows the price in Kenya shillings, the specifications and whether it is in stock. You can filter by budget, compare up to four laptops side by side, and order without creating an account.\n\nThe right laptop depends on what you will do with it. Use the table below as a starting point, then read the specifications of the exact model before you pay.",
    "specsTitle": "Which laptop suits your work?",
    "specsTable": "What you do | Processor | Memory | Storage\nSchool work, browsing, documents, video calls | Core i3 or Ryzen 3 and up | 8 GB | 256 GB SSD\nOffice and business, many tabs and spreadsheets | Core i5 or Ryzen 5 | 8 to 16 GB | 256 to 512 GB SSD\nProgramming and data work | Core i5 or i7, Ryzen 5 or 7 | 16 GB or more | 512 GB SSD\nVideo, design and gaming | Core i7 or Ryzen 7, plus suitable graphics | 16 to 32 GB | 512 GB SSD or more",
    "budgetTitle": "Laptops by budget",
    "brandsTitle": "Popular brands and types",
    "checksTitle": "Before you pay: five checks",
    "checksText": "1. Is it new, refurbished or used? | Ask the seller and get the answer in writing on your receipt.\n2. Do the specifications match? | On Windows, open Settings, then System, then About to see the processor and memory.\n3. Is the screen clean and even? | Look at plain white and plain black backgrounds for marks, lines or bright patches.\n4. Does everything work? | Try the keyboard, touchpad, ports, Wi-Fi, camera, speakers and charger.\n5. What does the warranty cover? | Ask how long it lasts, what is excluded and where to take the laptop if something fails.",
    "guidesTitle": "Laptop buying guides",
    "faqTitle": "Common questions",
    "faqText": "Do I need an account to order a laptop? | No. Add a laptop to your cart and check out as a guest.\nHow can I pay? | With M-Pesa where it is enabled at checkout, on delivery where offered, or by bank transfer arranged with us.\nHow do I choose the right laptop? | Start with what you will use it for, set a budget, then compare processor, memory and storage.\nWhere are you and how do I reach you? | We are in {location}. Call {phone}, email {email} or message us on WhatsApp.",
    "contactText": "Questions about a laptop or an order? Reach us any of these ways.",
    "privacyText": DEFAULT_PRIVACY,
    "codEnabled": "yes",
    "codNote": "Pay when your laptop is delivered.",
    "deliveryRates": "",
    "openTime": "08:00",
    "closeTime": "18:00",
    "heroSlides": [
        {"image": "/static/images/laptop 1.jpg", "eyebrow": "New Arrivals", "title": "Shop Smart. Work Better.",
         "text": "Carefully selected laptops with real specs and honest pricing.", "cta": "Browse Laptops"},
        {"image": "/static/images/laptop 2.jpg", "eyebrow": "Creator Series", "title": "Built for Creators.",
         "text": "Color-rich displays and dedicated graphics for editing and design.", "cta": "Explore Creator"},
        {"image": "/static/images/laptop 3.jpg", "eyebrow": "2-in-1 Flex", "title": "Work Anywhere.",
         "text": "Touchscreen laptops that move between work, reading, and sketching.", "cta": "See 2-in-1"},
        {"image": "/static/images/laptop 4.jpg", "eyebrow": "Free Delivery", "title": "Countrywide Delivery.",
         "text": "Order as a guest — no account needed.", "cta": "Shop Now"},
    ],
    "features": [
        {"icon": "🚚", "title": "Free Countrywide Delivery", "text": "On every laptop you purchase."},
        {"icon": "🛡️", "title": "Genuine Products", "text": "Real specs, real stock, real warranty."},
        {"icon": "💬", "title": "Expert Support", "text": "Chat with us before you buy."},
        {"icon": "💳", "title": "Flexible Payment", "text": "M-Pesa or pay on delivery."},
    ],
}
URL_FIELDS = {"logoUrl", "tiktokUrl", "facebookUrl", "instagramUrl", "youtubeUrl"}
LONG_FIELDS = {"aboutText": 3000, "termsText": 5000, "metaDescription": 300, "footerText": 400,
               "introText": 3000, "specsTable": 3000, "checksText": 4000, "faqText": 6000,
               "contactText": 600, "deliveryRates": 4000, "privacyText": 8000, "promoText": 300}

_REPORTS: dict[str, deque] = defaultdict(deque)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def safe_url(value: str) -> bool:
    return value == "" or value.startswith(("https://", "/static/", "/uploads/", "/images/"))


def get_site(db: sqlite3.Connection) -> dict[str, Any]:
    row = db.execute("SELECT value FROM store_settings WHERE key = 'site'").fetchone()
    saved = json.loads(row["value"]) if row else {}
    return {**DEFAULT_SITE, **saved}


def delivery_rates(site: dict[str, Any]) -> list[dict[str, Any]]:
    """'County | fee | time' lines from Admin > Website."""
    rates = []
    for line in site.get("deliveryRates", "").splitlines():
        cells = [c.strip() for c in line.split("|")] + ["", ""]
        fee = re.sub(r"[,\s]|KES|Ksh", "", cells[1], flags=re.I)
        if cells[0]:
            rates.append({"county": cells[0], "fee": int(fee) if fee.isdigit() else 0, "time": cells[2],
                          "valid": fee == "" or fee.isdigit() or fee.lower() == "free"})
    return rates


def init_admin_tables(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        sort_order INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)""")
    db.execute("""CREATE TABLE IF NOT EXISTS videos (
        id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL, product_id TEXT, published INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS problems (
        id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, message TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '', page TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '',
        device TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL DEFAULT 1,
        resolved INTEGER NOT NULL DEFAULT 0, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS activity_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, created_at TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS guides (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL)""")
    columns = {r["name"] for r in db.execute("PRAGMA table_info(page_visits)").fetchall()}
    for column in ("device", "referrer"):
        if column not in columns:
            db.execute(f"ALTER TABLE page_visits ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
    if db.execute("SELECT COUNT(*) AS c FROM categories").fetchone()["c"] == 0:
        used = [r["category"] for r in db.execute("SELECT DISTINCT category FROM products").fetchall()]
        names: list[str] = []
        for name in DEFAULT_CATEGORIES + used:
            if name and name.lower() not in [n.lower() for n in names]:
                names.append(name)
        for index, name in enumerate(names):
            db.execute("INSERT INTO categories (name, sort_order) VALUES (?, ?)", (name, index))


def device_name(user_agent: str) -> str:
    ua = user_agent.lower()
    if "ipad" in ua or "tablet" in ua:
        return "Tablet"
    if "mobi" in ua or "android" in ua or "iphone" in ua:
        return "Phone"
    return "Computer"


def record_problem(get_db: Callable, kind: str, message: str, page: str = "",
                   detail: str = "", contact: str = "") -> None:
    """Store a problem. Identical open problems are counted instead of repeated."""
    try:
        message, page = message.strip()[:500], page.strip()[:200]
        device = device_name(request.headers.get("User-Agent", "")) if request else ""
        with get_db() as db:
            row = None
            if not contact:
                row = db.execute(
                    "SELECT id FROM problems WHERE kind=? AND message=? AND page=? AND resolved=0",
                    (kind, message, page)).fetchone()
            if row:
                db.execute("UPDATE problems SET count=count+1, last_seen=? WHERE id=?", (now_iso(), row["id"]))
            else:
                db.execute(
                    "INSERT INTO problems (kind,message,detail,page,contact,device,first_seen,last_seen) "
                    "VALUES (?,?,?,?,?,?,?,?)",
                    (kind, message, detail[:2000], page, contact[:120], device, now_iso(), now_iso()))
            db.execute("DELETE FROM problems WHERE id NOT IN "
                       "(SELECT id FROM problems ORDER BY last_seen DESC LIMIT 1000)")
    except sqlite3.Error:
        current_app.logger.exception("Could not record problem")


def log_activity(get_db: Callable, action: str) -> None:
    with get_db() as db:
        db.execute("INSERT INTO activity_log (action, created_at) VALUES (?, ?)", (action[:200], now_iso()))


def _day(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone(EAT).strftime("%Y-%m-%d")


def _range_days() -> int:
    try:
        return max(1, min(365, int(request.args.get("days", 30))))
    except ValueError:
        return 30


def youtube_embed(link: str) -> str:
    """Turn any YouTube link into its player address; '' if it is not a YouTube link."""
    match = re.match(r"^(?:https?://)?(?:www\.|m\.)?(?:youtu\.be/|youtube\.com/(?:watch\?(?:[^#]*&)?v=|shorts/|embed/|live/))"
                     r"([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])", link.strip())
    return f"https://www.youtube-nocookie.com/embed/{match.group(1)}" if match else ""


def _video(row: sqlite3.Row) -> dict[str, Any]:
    return {"id": row["id"], "title": row["title"], "description": row["description"], "url": row["url"],
            "productId": row["product_id"], "published": bool(row["published"]), "createdAt": row["created_at"]}


def create_admin_blueprint(get_db: Callable, require_admin: Callable, upload_dir: Path,
                           data_dir: Path, password_ok: Callable, password_fingerprint: Callable) -> Blueprint:
    bp = Blueprint("admin_features", __name__)

    # ---------- public ----------
    @bp.get("/api/categories")
    def public_categories() -> Any:
        with get_db() as db:
            rows = db.execute("SELECT name FROM categories WHERE active=1 ORDER BY sort_order, name").fetchall()
        return jsonify([r["name"] for r in rows])

    @bp.get("/api/videos")
    def public_videos() -> Any:
        with get_db() as db:
            rows = db.execute("SELECT * FROM videos WHERE published=1 ORDER BY id DESC").fetchall()
        return jsonify([_video(r) for r in rows])

    @bp.post("/api/report")
    def report_problem() -> Any:
        """Called by the storefront for browser errors and customer reports."""
        bucket = _REPORTS[request.remote_addr or "unknown"]
        now = time.time()
        while bucket and now - bucket[0] > 60:
            bucket.popleft()
        if len(bucket) >= 10:
            return jsonify({"error": "Too many reports. Please try again shortly."}), 429
        bucket.append(now)
        payload = request.get_json(silent=True) or {}
        kind = str(payload.get("kind", "browser"))
        if kind not in {"browser", "customer", "search"}:
            kind = "browser"
        message = str(payload.get("message", "")).strip()
        if not message:
            return jsonify({"error": "Describe the problem."}), 400
        record_problem(get_db, kind, message, str(payload.get("page", "")),
                       str(payload.get("detail", "")), str(payload.get("contact", "")).strip())
        return jsonify({"ok": True}), 201

    # ---------- website content ----------
    @bp.get("/api/admin/site")
    @require_admin
    def read_site() -> Any:
        with get_db() as db:
            accent = db.execute("SELECT value FROM store_settings WHERE key='accentColor'").fetchone()
            return jsonify({**get_site(db), "accentColor": accent["value"] if accent else "#2469c9"})

    @bp.put("/api/admin/site")
    @require_admin
    def save_site() -> Any:
        payload = request.get_json(silent=True) or {}
        with get_db() as db:
            site = get_site(db)
        for key, default in DEFAULT_SITE.items():
            if key not in payload:
                continue
            value = payload[key]
            if isinstance(default, str):
                value = str(value).strip()[:LONG_FIELDS.get(key, 200)]
                if key in URL_FIELDS and not safe_url(value):
                    return jsonify({"error": f"{key}: use a link starting with https://"}), 400
            else:
                fields = default[0].keys()
                if not isinstance(value, list) or len(value) > 8 or not all(isinstance(i, dict) for i in value):
                    return jsonify({"error": f"{key}: add up to 8 items."}), 400
                value = [{f: str(item.get(f, "")).strip()[:300] for f in fields} for item in value]
                if any(not safe_url(item.get("image", "")) for item in value):
                    return jsonify({"error": "Slide images must be uploaded or use https://"}), 400
            site[key] = value
        if site["adsenseClient"] and not re.fullmatch(r"ca-pub-\d{10,20}", site["adsenseClient"]):
            return jsonify({"error": "The AdSense publisher ID looks like ca-pub-1234567890123456."}), 400
        if site["adsenseSlot"] and not site["adsenseSlot"].isdigit():
            return jsonify({"error": "The ad slot ID is a number."}), 400
        if not site["storeName"]:
            return jsonify({"error": "The store name is required."}), 400
        for key in ("openTime", "closeTime"):
            if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", site[key]):
                return jsonify({"error": "Write opening and closing times like 08:00 and 18:00."}), 400
        if not all(r["valid"] for r in delivery_rates(site)):
            return jsonify({"error": "Delivery fees must be numbers, like: Nairobi | 300 | Same day"}), 400
        site["whatsapp"] = re.sub(r"\D", "", site["whatsapp"])
        accent = str(payload.get("accentColor", "")).strip()
        if accent and not re.fullmatch(r"#[0-9A-Fa-f]{6}", accent):
            return jsonify({"error": "Choose a valid colour."}), 400
        with get_db() as db:
            for key, value in (("site", json.dumps(site, ensure_ascii=False)), ("accentColor", accent.lower())):
                if value:
                    db.execute("INSERT INTO store_settings (key,value) VALUES (?,?) "
                               "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))
        log_activity(get_db, "Updated website content")
        return jsonify({**site, "accentColor": accent.lower()})

    # ---------- categories ----------
    @bp.get("/api/admin/categories")
    @require_admin
    def list_categories() -> Any:
        with get_db() as db:
            rows = db.execute(
                "SELECT c.*, (SELECT COUNT(*) FROM products p WHERE LOWER(p.category)=LOWER(c.name)) AS products "
                "FROM categories c ORDER BY sort_order, name").fetchall()
        return jsonify([{"id": r["id"], "name": r["name"], "sortOrder": r["sort_order"],
                         "active": bool(r["active"]), "products": r["products"]} for r in rows])

    @bp.post("/api/admin/categories")
    @bp.patch("/api/admin/categories/<int:category_id>")
    @require_admin
    def save_category(category_id: int | None = None) -> Any:
        payload = request.get_json(silent=True) or {}
        name = str(payload.get("name", "")).strip()
        if not name or len(name) > 50:
            return jsonify({"error": "Category name is required (max 50 characters)."}), 400
        try:
            order = int(payload.get("sortOrder") or 0)
        except (TypeError, ValueError):
            return jsonify({"error": "Sort order must be a number."}), 400
        active = int(bool(payload.get("active", True)))
        try:
            with get_db() as db:
                if category_id is None:
                    db.execute("INSERT INTO categories (name,sort_order,active) VALUES (?,?,?)", (name, order, active))
                else:
                    old = db.execute("SELECT name FROM categories WHERE id=?", (category_id,)).fetchone()
                    if not old:
                        return jsonify({"error": "Category not found."}), 404
                    db.execute("UPDATE categories SET name=?, sort_order=?, active=? WHERE id=?",
                               (name, order, active, category_id))
                    db.execute("UPDATE products SET category=? WHERE LOWER(category)=LOWER(?)", (name, old["name"]))
        except sqlite3.IntegrityError:
            return jsonify({"error": "That category already exists."}), 409
        log_activity(get_db, f"Saved category “{name}”")
        return jsonify({"ok": True})

    @bp.delete("/api/admin/categories/<int:category_id>")
    @require_admin
    def delete_category(category_id: int) -> Any:
        with get_db() as db:
            row = db.execute("SELECT name FROM categories WHERE id=?", (category_id,)).fetchone()
            if not row:
                return jsonify({"error": "Category not found."}), 404
            used = db.execute("SELECT COUNT(*) AS c FROM products WHERE LOWER(category)=LOWER(?)",
                              (row["name"],)).fetchone()["c"]
            if used:
                return jsonify({"error": f"Cannot delete: {used} product(s) are in this category."}), 409
            db.execute("DELETE FROM categories WHERE id=?", (category_id,))
        log_activity(get_db, f"Deleted category “{row['name']}”")
        return "", 204

    # ---------- videos ----------
    @bp.get("/api/admin/videos")
    @require_admin
    def admin_videos() -> Any:
        with get_db() as db:
            rows = db.execute("SELECT * FROM videos ORDER BY id DESC").fetchall()
        return jsonify([_video(r) for r in rows])

    @bp.post("/api/admin/videos")
    @require_admin
    def upload_video() -> Any:
        request.max_content_length = MAX_VIDEO_BYTES  # larger limit for this route only
        video = request.files.get("video")
        title = request.form.get("title", "").strip()[:120]
        link = request.form.get("link", "").strip()
        has_file = bool(video and video.filename)
        if not title or not (has_file or link):
            return jsonify({"error": "Add a title, then choose a video file or paste a YouTube link."}), 400

        def add(url: str) -> Any:
            with get_db() as db:
                db.execute("INSERT INTO videos (title,description,url,product_id,published,created_at) "
                           "VALUES (?,?,?,?,1,?)",
                           (title, request.form.get("description", "").strip()[:600], url,
                            request.form.get("productId") or None, now_iso()))
            log_activity(get_db, f"Added video “{title}”")
            return jsonify({"ok": True}), 201

        if not has_file:
            embed = youtube_embed(link)
            if not embed:
                return jsonify({"error": "That is not a YouTube video link."}), 400
            return add(embed)
        extension = Path(video.filename).suffix.lower()
        head = video.stream.read(12)
        video.stream.seek(0)
        valid = ((extension == ".mp4" and head[4:8] == b"ftyp")
                 or (extension == ".webm" and head[:4] == b"\x1a\x45\xdf\xa3"))
        if not valid:
            return jsonify({"error": "Upload an MP4 or WebM video."}), 400
        saved = f"{uuid.uuid4().hex}{extension}"
        if cloud_db.ENABLED:
            data = video.stream.read(CLOUD_VIDEO_BYTES + 1)
            if len(data) > CLOUD_VIDEO_BYTES:
                return jsonify({"error": "Use a video under 20 MB. Longer videos can go on TikTok or YouTube."}), 400
            cloud_db.save_file(saved, data)
        else:
            upload_dir.mkdir(parents=True, exist_ok=True)
            video.save(upload_dir / saved)
        return add(f"/uploads/{saved}")

    @bp.patch("/api/admin/videos/<int:video_id>")
    @require_admin
    def update_video(video_id: int) -> Any:
        payload = request.get_json(silent=True) or {}
        with get_db() as db:
            row = db.execute("SELECT * FROM videos WHERE id=?", (video_id,)).fetchone()
            if not row:
                return jsonify({"error": "Video not found."}), 404
            db.execute("UPDATE videos SET title=?, description=?, product_id=?, published=? WHERE id=?",
                       (str(payload.get("title", row["title"])).strip()[:120] or row["title"],
                        str(payload.get("description", row["description"])).strip()[:600],
                        payload.get("productId", row["product_id"]) or None,
                        int(bool(payload.get("published", row["published"]))), video_id))
        log_activity(get_db, f"Updated video #{video_id}")
        return jsonify({"ok": True})

    @bp.delete("/api/admin/videos/<int:video_id>")
    @require_admin
    def delete_video(video_id: int) -> Any:
        with get_db() as db:
            row = db.execute("SELECT * FROM videos WHERE id=?", (video_id,)).fetchone()
            if not row:
                return jsonify({"error": "Video not found."}), 404
            db.execute("DELETE FROM videos WHERE id=?", (video_id,))
        (upload_dir / Path(row["url"]).name).unlink(missing_ok=True)
        if cloud_db.ENABLED:
            cloud_db.delete_file(Path(row["url"]).name)
        log_activity(get_db, f"Deleted video “{row['title']}”")
        return "", 204

    # ---------- orders, sales, customers ----------
    @bp.put("/api/admin/orders/<reference>/status")
    @require_admin
    def update_order_status(reference: str) -> Any:
        status = str((request.get_json(silent=True) or {}).get("status", "")).lower()
        if status not in ORDER_STATUSES:
            return jsonify({"error": "Unknown order status."}), 400
        with get_db() as db:
            db.execute("BEGIN IMMEDIATE")
            order = db.execute("SELECT status, items_json FROM orders WHERE reference=?", (reference,)).fetchone()
            if not order:
                return jsonify({"error": "Order not found."}), 404
            was, will = order["status"] == "cancelled", status == "cancelled"
            if was != will:  # return stock on cancel, take it again if un-cancelled
                for item in json.loads(order["items_json"]):
                    change = item["quantity"] if will else -item["quantity"]
                    db.execute("UPDATE products SET stock=MAX(0, stock+?) WHERE id=?", (change, item["productId"]))
            db.execute("UPDATE orders SET status=? WHERE reference=?", (status, reference))
        log_activity(get_db, f"Order {reference} marked {status}")
        return jsonify({"ok": True})

    @bp.delete("/api/admin/orders/<reference>")
    @require_admin
    def delete_order(reference: str) -> Any:
        restock = request.args.get("restock") == "1"
        with get_db() as db:
            db.execute("BEGIN IMMEDIATE")
            order = db.execute("SELECT * FROM orders WHERE reference=?", (reference,)).fetchone()
            if not order:
                return jsonify({"error": "Order not found."}), 404
            if order["payment_status"] == "pending" and order["payment_updated_at"]:
                asked = datetime.fromisoformat(order["payment_updated_at"])
                if datetime.now(timezone.utc) - asked < timedelta(minutes=15):
                    return jsonify({"error": "An M-Pesa payment is in progress. Try again in 15 minutes."}), 409
            if restock and order["status"] != "cancelled":  # cancelled orders already returned their stock
                for item in json.loads(order["items_json"]):
                    db.execute("UPDATE products SET stock=stock+? WHERE id=?", (item["quantity"], item["productId"]))
            db.execute("DELETE FROM orders WHERE reference=?", (reference,))
        paid = ", paid" if order["payment_status"] == "paid" else ""
        log_activity(get_db, f"Deleted order {reference} (KES {order['total']:,.0f}{paid})")
        return "", 204

    @bp.get("/api/admin/overview")
    @require_admin
    def overview() -> Any:
        days = _range_days()
        today = datetime.now(EAT).date()
        labels = [(today - timedelta(days=i)).isoformat() for i in range(days - 1, -1, -1)]
        since = labels[0]
        with get_db() as db:
            orders = db.execute("SELECT * FROM orders").fetchall()
            products = db.execute("SELECT id,name,brand,stock,price FROM products").fetchall()
            visits = db.execute("SELECT * FROM page_visits WHERE kind='view' ORDER BY id DESC").fetchall()
            open_problems = db.execute("SELECT COUNT(*) AS c FROM problems WHERE resolved=0").fetchone()["c"]
        names = {p["id"]: p["name"] for p in products}
        in_range = [o for o in orders if _day(o["created_at"]) >= since]
        paid = [o for o in in_range if o["payment_status"] == "paid" and o["status"] != "cancelled"]
        revenue_by_day: Counter = Counter()
        units: Counter = Counter()
        amounts: Counter = Counter()
        methods: Counter = Counter()
        for order in paid:
            revenue_by_day[_day(order["created_at"])] += order["total"]
            methods["M-Pesa" if order["payment_method"] == "mpesa" else "Offline"] += order["total"]
            for item in json.loads(order["items_json"]):
                name = item.get("name") or names.get(item["productId"], "Removed product")
                units[name] += item["quantity"]
                amounts[name] += item["quantity"] * item.get("unitPrice", 0)

        visits = [v for v in visits if _day(v["visited_at"]) >= since]
        by_day: dict[str, set] = defaultdict(set)
        views_by_day: Counter = Counter()
        pages: Counter = Counter()
        devices: dict[str, str] = {}
        referrers: Counter = Counter()
        for v in visits:
            day = _day(v["visited_at"])
            by_day[day].add(v["visitor_hash"])
            views_by_day[day] += 1
            pages[v["path"]] += 1
            devices[v["visitor_hash"]] = v["device"] or "Unknown"
            host = urlparse(v["referrer"]).netloc if v["referrer"] else ""
            if host and host != request.host:
                referrers[host] += 1
        viewed = [{"name": names[path.rsplit("/", 1)[-1]], "views": count}
                  for path, count in pages.most_common()
                  if path.startswith("/product/") and path.rsplit("/", 1)[-1] in names][:8]
        return jsonify({
            "labels": labels,
            "sales": {
                "revenue": sum(o["total"] for o in paid),
                "orders": len(in_range),
                "paidOrders": len(paid),
                "awaiting": sum(o["total"] for o in in_range
                                if o["payment_status"] != "paid" and o["status"] != "cancelled"),
                "averageOrder": sum(o["total"] for o in paid) / len(paid) if paid else 0,
                "byDay": [revenue_by_day[d] for d in labels],
                "topProducts": [{"name": n, "units": u, "revenue": amounts[n]} for n, u in units.most_common(8)],
                "byMethod": [{"name": n, "value": v} for n, v in methods.most_common()],
            },
            "traffic": {
                "views": len(visits),
                "visitors": len({v["visitor_hash"] for v in visits}),
                "viewsByDay": [views_by_day[d] for d in labels],
                "visitorsByDay": [len(by_day[d]) for d in labels],
                "topPages": [{"name": p, "value": c} for p, c in pages.most_common(10)],
                "topProducts": viewed,
                "devices": [{"name": n, "value": c} for n, c in Counter(devices.values()).most_common()],
                "referrers": [{"name": n, "value": c} for n, c in referrers.most_common(8)],
                "recent": [{"visitor": v["visitor_hash"][:8], "path": v["path"], "device": v["device"],
                            "at": v["visited_at"]} for v in visits[:30]],
            },
            "lowStock": [{"id": p["id"], "name": p["name"], "stock": p["stock"]}
                         for p in sorted(products, key=lambda p: p["stock"]) if p["stock"] <= 3],
            "productCount": len(products),
            "openProblems": open_problems,
            "newOrders": sum(1 for o in orders if o["status"] == "received"),
        })

    @bp.get("/api/admin/customers")
    @require_admin
    def customers() -> Any:
        with get_db() as db:
            rows = db.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()
        people: dict[str, dict[str, Any]] = {}
        for o in rows:
            person = people.setdefault(o["email"], {
                "name": o["name"], "email": o["email"], "phone": o["phone"],
                "address": o["delivery_address"], "orders": 0, "spent": 0, "lastOrder": o["created_at"]})
            person["orders"] += 1
            if o["payment_status"] == "paid" and o["status"] != "cancelled":
                person["spent"] += o["total"]
        return jsonify(list(people.values()))

    # ---------- problems ----------
    @bp.get("/api/admin/problems")
    @require_admin
    def problems() -> Any:
        with get_db() as db:
            rows = db.execute("SELECT * FROM problems ORDER BY resolved, last_seen DESC LIMIT 300").fetchall()
        return jsonify([dict(r) for r in rows])

    @bp.patch("/api/admin/problems/<int:problem_id>")
    @require_admin
    def resolve_problem(problem_id: int) -> Any:
        resolved = int(bool((request.get_json(silent=True) or {}).get("resolved", True)))
        with get_db() as db:
            db.execute("UPDATE problems SET resolved=? WHERE id=?", (resolved, problem_id))
        return jsonify({"ok": True})

    @bp.delete("/api/admin/problems")
    @require_admin
    def clear_resolved() -> Any:
        with get_db() as db:
            db.execute("DELETE FROM problems WHERE resolved=1")
        return "", 204

    # ---------- buying guides ----------
    @bp.get("/api/admin/guides")
    @require_admin
    def list_guides() -> Any:
        with get_db() as db:
            rows = db.execute("SELECT * FROM guides ORDER BY id DESC").fetchall()
        return jsonify([dict(r) for r in rows])

    @bp.post("/api/admin/guides")
    @bp.patch("/api/admin/guides/<int:guide_id>")
    @require_admin
    def save_guide(guide_id: int | None = None) -> Any:
        payload = request.get_json(silent=True) or {}
        title = str(payload.get("title", "")).strip()[:120]
        body = str(payload.get("body", "")).strip()[:20000]
        slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
        if not slug or not body:
            return jsonify({"error": "A guide needs a title and some text."}), 400
        values = [title, str(payload.get("summary", "")).strip()[:200], body,
                  int(bool(payload.get("published"))), now_iso()]
        try:
            with get_db() as db:
                if guide_id is None:
                    db.execute("INSERT INTO guides (title,summary,body,published,updated_at,slug) "
                               "VALUES (?,?,?,?,?,?)", (*values, slug))
                else:  # the address stays the same so Google keeps the page
                    db.execute("UPDATE guides SET title=?,summary=?,body=?,published=?,updated_at=? WHERE id=?",
                               (*values, guide_id))
        except sqlite3.IntegrityError:
            return jsonify({"error": "A guide with that title already exists."}), 409
        log_activity(get_db, f"Saved guide “{title}”")
        return jsonify({"ok": True})

    @bp.delete("/api/admin/guides/<int:guide_id>")
    @require_admin
    def delete_guide(guide_id: int) -> Any:
        with get_db() as db:
            db.execute("DELETE FROM guides WHERE id=?", (guide_id,))
        log_activity(get_db, f"Deleted guide #{guide_id}")
        return "", 204

    # ---------- password reset by email ----------
    def setting(key: str) -> str:
        with get_db() as db:
            row = db.execute("SELECT value FROM store_settings WHERE key=?", (key,)).fetchone()
        return row["value"] if row else ""

    def put_setting(db: sqlite3.Connection, key: str, value: str) -> None:
        db.execute("INSERT INTO store_settings (key,value) VALUES (?,?) "
                   "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))

    def recovery_email() -> str:
        return (setting("adminEmail") or os.environ.get("ADMIN_EMAIL", "")).strip().lower()

    @bp.get("/api/admin/recovery")
    @require_admin
    def read_recovery() -> Any:
        return jsonify({"email": recovery_email(), "mailReady": mail_configured()})

    @bp.put("/api/admin/recovery")
    @require_admin
    def save_recovery() -> Any:
        payload = request.get_json(silent=True) or {}
        email = str(payload.get("email", "")).strip().lower()
        if not password_ok(str(payload.get("current", ""))):
            return jsonify({"error": "Your current password is incorrect."}), 400
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            return jsonify({"error": "Enter a valid email address."}), 400
        with get_db() as db:
            put_setting(db, "adminEmail", email)
        log_activity(get_db, "Changed the recovery email")
        return jsonify({"ok": True})

    @bp.post("/api/admin/forgot")
    def forgot_password() -> Any:
        bucket = _REPORTS["forgot:" + (request.remote_addr or "unknown")]
        now = time.time()
        while bucket and now - bucket[0] > 900:
            bucket.popleft()
        if len(bucket) >= 3:
            return jsonify({"error": "Too many requests. Wait 15 minutes."}), 429
        bucket.append(now)
        # Never build the link from the request's Host header: an attacker can fake it.
        base = (os.environ.get("PUBLIC_BASE_URL") or os.environ.get("RENDER_EXTERNAL_URL") or "").rstrip("/")
        if not mail_configured() or not base:
            return jsonify({"error": "Email reset is not set up yet. See the README, or use RESET_ADMIN_PASSWORD."}), 503
        email = str((request.get_json(silent=True) or {}).get("email", "")).strip().lower()
        if email and email == recovery_email():
            token = secrets.token_urlsafe(32)
            with get_db() as db:
                put_setting(db, "passwordReset", json.dumps({
                    "hash": hashlib.sha256(token.encode()).hexdigest(), "expires": now + 1800,
                    "password": password_fingerprint()}))
            try:
                send_mail(email, "Reset your store admin password",
                          f"Open this link within 30 minutes to set a new password:\n\n{base}/admin#reset={token}\n\n"
                          "If you did not ask for this, ignore this email.")
            except Exception:
                current_app.logger.exception("Password reset email failed")
                record_problem(get_db, "security", "Password reset email could not be sent", "/admin")
        return jsonify({"message": "If that is the recovery email, a reset link is on its way."})

    @bp.post("/api/admin/reset")
    def reset_password() -> Any:
        payload = request.get_json(silent=True) or {}
        new = str(payload.get("next", ""))
        saved = json.loads(setting("passwordReset") or "{}")
        digest = hashlib.sha256(str(payload.get("token", "")).encode()).hexdigest()
        if (not saved or time.time() > saved["expires"] or not hmac.compare_digest(digest, saved["hash"])
                or saved["password"] != password_fingerprint()):
            return jsonify({"error": "This reset link is invalid or has expired."}), 400
        if len(new) < 12:
            return jsonify({"error": "Use at least 12 characters."}), 400
        with get_db() as db:
            used = db.execute("DELETE FROM store_settings WHERE key='passwordReset'").rowcount
            if not used:
                return jsonify({"error": "This reset link has already been used."}), 400
            put_setting(db, "adminPasswordHash", generate_password_hash(new))
        log_activity(get_db, "Reset the password by email")
        return jsonify({"ok": True})

    # ---------- account and data ----------
    @bp.post("/api/admin/password")
    @require_admin
    def change_password() -> Any:
        payload = request.get_json(silent=True) or {}
        if not password_ok(str(payload.get("current", ""))):
            return jsonify({"error": "Your current password is incorrect."}), 400
        new = str(payload.get("next", ""))
        if len(new) < 12:
            return jsonify({"error": "Use at least 12 characters."}), 400
        with get_db() as db:
            db.execute("INSERT INTO store_settings (key,value) VALUES ('adminPasswordHash',?) "
                       "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (generate_password_hash(new),))
        session["synkline_pw"] = password_fingerprint()  # keep this session, end all others
        log_activity(get_db, "Changed the admin password")
        return jsonify({"ok": True})

    @bp.get("/api/admin/activity")
    @require_admin
    def activity() -> Any:
        with get_db() as db:
            rows = db.execute("SELECT * FROM activity_log ORDER BY id DESC LIMIT 100").fetchall()
        return jsonify([{"action": r["action"], "at": r["created_at"]} for r in rows])

    @bp.get("/api/admin/backup")
    @require_admin
    def backup() -> Any:
        data_dir.mkdir(parents=True, exist_ok=True)
        temp = data_dir / f"backup-{uuid.uuid4().hex}.sqlite3"
        try:
            with get_db() as source:
                target = sqlite3.connect(temp)
                source.backup(target)
                target.close()
            payload = temp.read_bytes()
        finally:
            temp.unlink(missing_ok=True)
        log_activity(get_db, "Downloaded a database backup")
        return send_file(io.BytesIO(payload), as_attachment=True, mimetype="application/octet-stream",
                         download_name=f"store-backup-{datetime.now(EAT):%Y-%m-%d}.sqlite3")

    return bp
