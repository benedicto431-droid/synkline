from __future__ import annotations

import io
import base64
from flask import send_file
from markupsafe import escape
import gzip
import hashlib
import hmac
import json
import os
import re
import sqlite3
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from functools import wraps
from pathlib import Path
from typing import Any, Callable

import requests
from flask import Flask, jsonify, render_template, request, send_from_directory, session
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash
from werkzeug.utils import secure_filename

from guides_seed import MORE_GUIDES, SEED_GUIDES
from seo import create_seo_blueprint
from visitors import create_visitor_blueprint, init_visitor_columns
from extras import create_extras_blueprint, init_extras
from admin_routes import (
    create_admin_blueprint, delivery_rates, device_name, get_site, init_admin_tables, log_activity, record_problem,
)


ROOT = Path(__file__).resolve().parent
# On Render, point DATA_DIR at a persistent disk (e.g. /var/data) or data is lost on redeploy.
_CUSTOM_DATA_DIR = os.environ.get("DATA_DIR", "").strip()
DATA_DIR = Path(_CUSTOM_DATA_DIR) if _CUSTOM_DATA_DIR else ROOT / ".data"
DATABASE_PATH = DATA_DIR / "synkline.sqlite3"
UPLOAD_DIR = DATA_DIR / "uploads" if _CUSTOM_DATA_DIR else ROOT / "artifacts" / "synkline-stores" / "public" / "uploads"
PRODUCT_IMAGE_DIR = ROOT / "artifacts" / "synkline-stores" / "public" / "images"
STATIC_DIR = ROOT / "static"
TEMPLATE_DIR = ROOT / "templates"
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
MAX_UPLOAD_BYTES = 8 * 1024 * 1024

app = Flask(__name__, static_folder=str(STATIC_DIR), template_folder=str(TEMPLATE_DIR))


import cloud_db


def _load_secret_key() -> str:
    """SESSION_SECRET if set, otherwise a random key saved next to the database."""
    if os.environ.get("SESSION_SECRET"):
        return os.environ["SESSION_SECRET"]
    if cloud_db.ENABLED:
        return cloud_db.secret_key()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    key_file = DATA_DIR / "secret_key"
    if not key_file.exists():
        # Write fully to a temporary file first so parallel workers never read a half-written key.
        temp = DATA_DIR / f"secret_key.{uuid.uuid4().hex}"
        temp.write_text(os.urandom(32).hex())
        try:
            os.link(temp, key_file)
        except FileExistsError:
            pass
        finally:
            temp.unlink()
    return key_file.read_text().strip()


app.secret_key = _load_secret_key()

ADMIN_USERNAME = os.environ.get("ADMIN_USERNAME", "Synkline")
# Hash of the initial password, so the password itself is not stored in the code.
DEFAULT_ADMIN_HASH = "scrypt:32768:8:1$wDmwKLPQQmBH8No6$60901a8ddbcb38b9c3846303019b805eebf0801295aff542ba96cf03f42a35fadf1ae5072f6832305a296ff6d374be2939b2461517ca7b3dd023e4cf0787f58a"
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "1") != "0",
    SESSION_COOKIE_SAMESITE="Lax",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=8),
)
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
LOGIN_ATTEMPTS: dict[str, deque[float]] = defaultdict(deque)
PAYMENT_ATTEMPTS: dict[str, deque[float]] = defaultdict(deque)


SEED_PRODUCTS = [
    {
        "id": "synkline-air-14",
        "name": "Air 14 — Everyday Ultrabook",
        "brand": "Synkline Select",
        "category": "Everyday",
        "price": 124999,
        "description": "A light, capable everyday laptop with a vivid display and all-day battery life.",
        "images": ["/images/laptop-silver.jpg", "/images/store-hero.jpg"],
        "specs": {
            "Screen": "14 inch",
            "Processor": "Intel Core Ultra 5",
            "Memory": "16 GB",
            "Storage": "512 GB SSD",
            "Weight": "1.38 kg",
            "Battery": "Up to 14 hours",
        },
        "stock": 8,
        "featured": True,
    },
    {
        "id": "synkline-pro-16",
        "name": "Pro 16 — Creator Edition",
        "brand": "Synkline Select",
        "category": "Creator",
        "price": 219999,
        "description": "A spacious, color-rich display and dedicated graphics for editing, design, and demanding work.",
        "images": ["/images/laptop-graphite.jpg", "/images/store-hero.jpg"],
        "specs": {
            "Screen": "16 inch",
            "Processor": "Intel Core Ultra 7",
            "Memory": "32 GB",
            "Storage": "1 TB SSD",
            "Graphics": "NVIDIA RTX 4060",
            "Weight": "2.05 kg",
        },
        "stock": 4,
        "featured": True,
    },
    {
        "id": "synkline-flex-14",
        "name": "Flex 14 — 2-in-1 Touch",
        "brand": "Synkline Select",
        "category": "2-in-1",
        "price": 149999,
        "description": "A flexible touchscreen laptop that moves easily between focused work, reading, and sketching.",
        "images": ["/images/laptop-navy.jpg", "/images/laptop-silver.jpg"],
        "specs": {
            "Screen": "14 inch touchscreen",
            "Processor": "AMD Ryzen 7",
            "Memory": "16 GB",
            "Storage": "512 GB SSD",
            "Hinge": "360-degree",
            "Weight": "1.52 kg",
        },
        "stock": 6,
        "featured": False,
    },
    {
        "id": "synkline-core-15",
        "name": "Core 15 — Performance",
        "brand": "Synkline Select",
        "category": "Performance",
        "price": 179999,
        "description": "A balanced performance laptop with room for larger projects and comfortable multitasking.",
        "images": ["/images/laptop-graphite.jpg", "/images/laptop-navy.jpg"],
        "specs": {
            "Screen": "15.6 inch",
            "Processor": "AMD Ryzen 7",
            "Memory": "16 GB",
            "Storage": "1 TB SSD",
            "Graphics": "AMD Radeon",
            "Weight": "1.86 kg",
        },
        "stock": 5,
        "featured": False,
    },
]

DEFAULT_BRANDS = ["Samsung", "HP", "Dell", "Lenovo", "Apple", "Asus", "Acer", "MSI"]


def get_db() -> sqlite3.Connection:
    if cloud_db.ENABLED:
        return cloud_db.Connection()  # type: ignore[return-value]
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize_database() -> None:
    with get_db() as db:
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS products (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                brand TEXT NOT NULL,
                category TEXT NOT NULL,
                price REAL NOT NULL,
                description TEXT NOT NULL,
                images_json TEXT NOT NULL,
                specs_json TEXT NOT NULL,
                stock INTEGER NOT NULL DEFAULT 0,
                featured INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        have = {row["name"] for row in db.execute("PRAGMA table_info(products)").fetchall()}
        for column, kind in (("old_price", "REAL NOT NULL DEFAULT 0"), ("badge", "TEXT NOT NULL DEFAULT ''")):
            if column not in have:
                db.execute(f"ALTER TABLE products ADD COLUMN {column} {kind}")
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS orders (
                id TEXT PRIMARY KEY,
                reference TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                email TEXT NOT NULL,
                phone TEXT NOT NULL,
                delivery_address TEXT NOT NULL,
                items_json TEXT NOT NULL,
                total REAL NOT NULL,
                status TEXT NOT NULL,
                payment_status TEXT NOT NULL,
                payment_method TEXT NOT NULL DEFAULT 'mpesa',
                created_at TEXT NOT NULL,
                checkout_request_id TEXT,
                merchant_request_id TEXT,
                mpesa_receipt TEXT,
                payment_updated_at TEXT
            )
            """
        )
        order_columns = {
            row["name"] for row in db.execute("PRAGMA table_info(orders)").fetchall()
        }
        for column, column_type in (
            ("checkout_request_id", "TEXT"),
            ("merchant_request_id", "TEXT"),
            ("mpesa_receipt", "TEXT"),
            ("payment_updated_at", "TEXT"),
            ("payment_method", "TEXT NOT NULL DEFAULT 'mpesa'"),
            ("tracking_phone", "TEXT NOT NULL DEFAULT ''"),
        ):
            if column not in order_columns:
                db.execute(f"ALTER TABLE orders ADD COLUMN {column} {column_type}")
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS store_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS page_visits (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                visitor_hash TEXT NOT NULL,
                path TEXT NOT NULL,
                visited_at TEXT NOT NULL
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS brands (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                slug TEXT NOT NULL UNIQUE,
                sort_order INTEGER NOT NULL DEFAULT 0,
                active INTEGER NOT NULL DEFAULT 1
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS impersonation_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                admin_session TEXT NOT NULL,
                visitor_id TEXT NOT NULL,
                started_at TEXT NOT NULL,
                ended_at TEXT
            )
            """
        )
        db.execute(
            "INSERT OR IGNORE INTO store_settings (key, value) VALUES ('accentColor', '#0b7a55')"
        )
        existing = db.execute("SELECT COUNT(*) AS count FROM products").fetchone()["count"]
        if existing == 0:
            for product in SEED_PRODUCTS:
                _insert_product(db, product)
        brand_count = db.execute("SELECT COUNT(*) AS count FROM brands").fetchone()["count"]
        if brand_count == 0:
            for idx, name in enumerate(DEFAULT_BRANDS):
                slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
                db.execute(
                    "INSERT OR IGNORE INTO brands (name, slug, sort_order, active) VALUES (?, ?, ?, 1)",
                    (name, slug, idx),
                )
        init_admin_tables(db)
        init_extras(db)
        init_visitor_columns(db)
        if db.execute("SELECT 1 FROM store_settings WHERE key = 'design2'").fetchone() is None:
            # First run of the new design: swap the old default blue for the new green, and add guides.
            db.execute("UPDATE store_settings SET value = '#0b7a55' WHERE key = 'accentColor' AND value = '#2469c9'")
            stamp = datetime.now(timezone.utc).isoformat()
            for slug, title, summary, body in SEED_GUIDES:
                db.execute("INSERT OR IGNORE INTO guides (slug,title,summary,body,published,updated_at) "
                           "VALUES (?,?,?,?,1,?)", (slug, title, summary, body, stamp))
            db.execute("INSERT INTO store_settings (key, value) VALUES ('design2', '1')")
        if db.execute("SELECT 1 FROM store_settings WHERE key = 'guides2'").fetchone() is None:
            stamp = datetime.now(timezone.utc).isoformat()
            for slug, title, summary, body in MORE_GUIDES:
                db.execute("INSERT OR IGNORE INTO guides (slug,title,summary,body,published,updated_at) "
                           "VALUES (?,?,?,?,1,?)", (slug, title, summary, body, stamp))
            db.execute("INSERT INTO store_settings (key, value) VALUES ('guides2', '1')")
        if os.environ.get("RESET_ADMIN_PASSWORD") == "1":
            db.execute("DELETE FROM store_settings WHERE key = 'adminPasswordHash'")


def _product_from_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "brand": row["brand"],
        "category": row["category"],
        "price": row["price"],
        "description": row["description"],
        "images": json.loads(row["images_json"]),
        "specs": json.loads(row["specs_json"]),
        "stock": row["stock"],
        "featured": bool(row["featured"]),
        "oldPrice": row["old_price"],
        "badge": row["badge"],
        **({"condition": row["item_condition"], "warranty": row["warranty"], "conditionNote": row["condition_note"]}
           if "item_condition" in row.keys() else {}),
    }


def _brand_from_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "slug": row["slug"],
        "sortOrder": row["sort_order"],
        "active": bool(row["active"]),
    }


def _insert_product(db: sqlite3.Connection, product: dict[str, Any]) -> None:
    db.execute(
        """
        INSERT INTO products
        (id, name, brand, category, price, description, images_json, specs_json, stock, featured, old_price, badge)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            product["id"],
            product["name"],
            product["brand"],
            product["category"],
            product["price"],
            product["description"],
            json.dumps(product["images"]),
            json.dumps(product["specs"]),
            product["stock"],
            int(product["featured"]),
            product.get("oldPrice", 0),
            product.get("badge", ""),
        ),
    )
    if "condition" in product:
        db.execute("UPDATE products SET item_condition=?, warranty=?, condition_note=? WHERE id=?",
                   (product["condition"], product["warranty"], product["conditionNote"], product["id"]))


def _get_product(product_id: str) -> dict[str, Any] | None:
    with get_db() as db:
        row = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        return _product_from_row(row) if row else None


def _stored_password_hash() -> str | None:
    with get_db() as db:
        row = db.execute("SELECT value FROM store_settings WHERE key = 'adminPasswordHash'").fetchone()
    return row["value"] if row else None


def password_ok(password: str) -> bool:
    """Order of precedence: changed in admin panel, then ADMIN_PASSWORD, then the initial password."""
    stored = _stored_password_hash()
    if stored:
        return check_password_hash(stored, password)
    env_password = os.environ.get("ADMIN_PASSWORD", "")
    if env_password:
        return hmac.compare_digest(password.encode(), env_password.encode())
    return check_password_hash(DEFAULT_ADMIN_HASH, password)


def password_fingerprint() -> str:
    source = _stored_password_hash() or os.environ.get("ADMIN_PASSWORD", "") or DEFAULT_ADMIN_HASH
    return hmac.new(app.secret_key.encode(), source.encode(), hashlib.sha256).hexdigest()


def _signed_in() -> bool:
    return session.get("synkline_admin") is True and session.get("synkline_pw") == password_fingerprint()


def require_admin(handler: Callable[..., Any]) -> Callable[..., Any]:
    @wraps(handler)
    def wrapped(*args: Any, **kwargs: Any) -> Any:
        if _signed_in():
            return handler(*args, **kwargs)
        return jsonify({"error": "Sign in with the store administrator account to continue."}), 401

    return wrapped


def _login_bucket_key() -> str:
    source = request.remote_addr or "unknown"
    secret = app.secret_key or "unconfigured"
    return hashlib.sha256(f"{secret}:{source}".encode()).hexdigest()


def _trim_login_attempts(bucket: deque[float], now: float) -> None:
    while bucket and now - bucket[0] > 600:
        bucket.popleft()


@app.get("/admin")
def admin_page() -> Any:
    with get_db() as db:
        site = get_site(db)
    return render_template("admin.html", site=site)


@app.get("/images/<path:filename>")
def product_image(filename: str) -> Any:
    return send_from_directory(PRODUCT_IMAGE_DIR, filename)


@app.get("/favicon.svg")
def storefront_favicon() -> Any:
    svg_path = STATIC_DIR / "images" / "favicon.svg"
    if svg_path.exists():
        return send_from_directory(STATIC_DIR / "images", "favicon.svg")
    png_path = STATIC_DIR / "images" / "favicon-96.png"
    if png_path.exists():
        return send_from_directory(STATIC_DIR / "images", "favicon-96.png", mimetype="image/png")
    ico_path = STATIC_DIR / "images" / "favicon.ico"
    if ico_path.exists():
        return send_from_directory(STATIC_DIR / "images", "favicon.ico", mimetype="image/x-icon")
    return jsonify({"error": "Favicon not found."}), 404


@app.get("/favicon.ico")
def favicon_ico() -> Any:
    ico_path = STATIC_DIR / "images" / "favicon.ico"
    if ico_path.exists():
        return send_from_directory(STATIC_DIR / "images", "favicon.ico", mimetype="image/x-icon")
    png_path = STATIC_DIR / "images" / "favicon-96.png"
    if png_path.exists():
        return send_from_directory(STATIC_DIR / "images", "favicon-96.png", mimetype="image/png")
    return jsonify({"error": "Favicon not found."}), 404


@app.get("/apple-touch-icon.png")
@app.get("/apple-touch-icon-precomposed.png")
def apple_touch_icon() -> Any:
    path = STATIC_DIR / "images" / "apple-touch-icon.png"
    if path.exists():
        return send_from_directory(STATIC_DIR / "images", "apple-touch-icon.png", mimetype="image/png")
    return jsonify({"error": "Apple touch icon not found."}), 404


def _validate_product_payload(payload: Any) -> tuple[dict[str, Any] | None, str | None]:
    if not isinstance(payload, dict):
        return None, "Product data must be an object."
    required = ("name", "brand", "category", "price", "description", "images", "specs", "stock", "featured")
    if any(field not in payload for field in required):
        return None, "Please complete every product field."
    try:
        price = float(payload["price"])
        stock = int(payload["stock"])
    except (TypeError, ValueError):
        return None, "Price and stock must be valid numbers."
    try:
        old_price = float(payload.get("oldPrice") or 0)
    except (TypeError, ValueError):
        return None, "The old price must be a number."
    badge = str(payload.get("badge") or "")
    if badge not in ("", "New", "Hot"):
        return None, "Unknown badge."
    condition = str(payload.get("condition") or "")
    if condition not in ("", "New", "Ex-UK", "Refurbished", "Used"):
        return None, "Unknown condition."
    if old_price and old_price <= price:
        return None, "The old price must be higher than the selling price, or left empty."
    if price < 0 or stock < 0:
        return None, "Price and stock cannot be negative."
    images = payload["images"]
    specs = payload["specs"]
    if not isinstance(images, list) or not all(isinstance(item, str) for item in images):
        return None, "Product images must be a list of image URLs."
    if len(images) > 12:
        return None, "Add no more than 12 product images."
    if not isinstance(specs, dict) or not all(
        isinstance(key, str) and isinstance(value, str) for key, value in specs.items()
    ):
        return None, "Product specifications must be text labels and values."
    for image in images:
        if not (
            image.startswith("https://")
            or image.startswith("/images/")
            or image.startswith("/uploads/")
            or image.startswith("/static/")
        ):
            return None, "Images must use HTTPS or a Synkline upload path."
    clean = {
        "name": str(payload["name"]).strip()[:120],
        "brand": str(payload["brand"]).strip()[:80],
        "category": str(payload["category"]).strip()[:50],
        "price": price,
        "description": str(payload["description"]).strip()[:1200],
        "images": images,
        "specs": {str(key)[:60]: str(value)[:160] for key, value in specs.items()},
        "stock": stock,
        "featured": bool(payload["featured"]),
        "oldPrice": old_price,
        "badge": badge,
        "condition": condition,
        "warranty": str(payload.get("warranty") or "").strip()[:80],
        "conditionNote": str(payload.get("conditionNote") or "").strip()[:300],
    }
    if not clean["name"] or not clean["brand"]:
        return None, "Product name and brand are required."
    return clean, None


@app.get("/api/healthz")
def health_check() -> Any:
    return jsonify({"status": "ok"})


@app.get("/api/settings")
def get_store_settings() -> Any:
    with get_db() as db:
        row = db.execute("SELECT value FROM store_settings WHERE key = 'accentColor'").fetchone()
        site = get_site(db)
    return jsonify(
        {
            "site": site,
            "accentColor": row["value"] if row else "#0b7a55",
            "mpesaEnabled": bool(
                os.environ.get("TUMA_EMAIL", "").strip()
                and os.environ.get("TUMA_API_KEY", "").strip()
            ),
            "offlinePaymentEnabled": True,
            "publicBaseUrl": os.environ.get("PUBLIC_BASE_URL", "").strip()
                or request.url_root.rstrip("/"),
        }
    )


@app.post("/api/admin/login")
def admin_login() -> Any:
    now = time.monotonic()
    attempts = LOGIN_ATTEMPTS[_login_bucket_key()]
    _trim_login_attempts(attempts, now)
    if len(attempts) >= 5:
        return jsonify({"error": "Too many sign-in attempts. Wait ten minutes and try again."}), 429

    payload = request.get_json(silent=True) or {}
    username = str(payload.get("username", "")).strip()
    password = str(payload.get("password", ""))
    if not (password_ok(password) and username.lower() == ADMIN_USERNAME.lower()):
        attempts.append(now)
        record_problem(get_db, "security", "Failed admin sign-in attempt", "/admin")
        return jsonify({"error": "The username or password is incorrect."}), 401

    attempts.clear()
    session.clear()
    session.permanent = True
    session["synkline_admin"] = True
    session["synkline_pw"] = password_fingerprint()
    log_activity(get_db, "Signed in")
    return jsonify({"authenticated": True, "username": ADMIN_USERNAME})


@app.get("/api/admin/session")
def get_admin_session() -> Any:
    authenticated = _signed_in()
    # On Render without a disk or cloud database, files are erased at every redeploy.
    temporary = bool(os.environ.get("RENDER")) and not cloud_db.ENABLED and not _CUSTOM_DATA_DIR
    return jsonify({"authenticated": authenticated, "username": ADMIN_USERNAME if authenticated else None,
                    "temporaryStorage": authenticated and temporary})


@app.post("/api/admin/logout")
def admin_logout() -> Any:
    session.clear()
    return jsonify({"authenticated": False, "username": None})


# ============================================================
# IMPERSONATION ("View as customer")
# ============================================================

@app.post("/api/admin/impersonate/start")
@require_admin
def impersonation_start() -> Any:
    payload = request.get_json(silent=True) or {}
    visitor_id = str(payload.get("visitorId", "")).strip()
    if len(visitor_id) < 16 or len(visitor_id) > 80:
        return jsonify({"error": "Invalid visitor id."}), 400
    admin_fingerprint = hashlib.sha256(
        f"{app.secret_key or 'anon'}:{request.remote_addr or 'unknown'}".encode()
    ).hexdigest()[:16]
    session["synkline_impersonating"] = True
    session["synkline_impersonation_visitor"] = visitor_id
    started = datetime.now(timezone.utc).isoformat()
    with get_db() as db:
        db.execute(
            "INSERT INTO impersonation_log (admin_session, visitor_id, started_at) VALUES (?, ?, ?)",
            (admin_fingerprint, visitor_id, started),
        )
    return jsonify({"impersonating": True, "visitorId": visitor_id, "startedAt": started})


@app.post("/api/admin/impersonate/stop")
def impersonation_stop() -> Any:
    visitor_id = session.get("synkline_impersonation_visitor")
    if visitor_id:
        with get_db() as db:
            db.execute(
                "UPDATE impersonation_log SET ended_at = ? WHERE visitor_id = ? AND ended_at IS NULL",
                (datetime.now(timezone.utc).isoformat(), visitor_id),
            )
    session.pop("synkline_impersonating", None)
    session.pop("synkline_impersonation_visitor", None)
    return jsonify({"impersonating": False})


@app.get("/api/admin/impersonate/status")
def impersonation_status() -> Any:
    return jsonify(
        {
            "impersonating": bool(session.get("synkline_impersonating")),
            "visitorId": session.get("synkline_impersonation_visitor"),
        }
    )


# ============================================================
# BRANDS
# ============================================================

@app.get("/api/brands")
def list_brands() -> Any:
    with get_db() as db:
        rows = db.execute(
            "SELECT * FROM brands WHERE active = 1 ORDER BY sort_order ASC, name ASC"
        ).fetchall()
    return jsonify([_brand_from_row(r) for r in rows])


@app.get("/api/admin/brands")
@require_admin
def admin_list_brands() -> Any:
    with get_db() as db:
        rows = db.execute("SELECT * FROM brands ORDER BY sort_order ASC, name ASC").fetchall()
    return jsonify([_brand_from_row(r) for r in rows])


@app.post("/api/admin/brands")
@require_admin
def admin_create_brand() -> Any:
    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name", "")).strip()
    if not name or len(name) > 40:
        return jsonify({"error": "Brand name is required (max 40 chars)."}), 400
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    if not slug:
        return jsonify({"error": "Brand name must contain letters or numbers."}), 400
    sort_order = int(payload.get("sortOrder") or 0)
    active = 1 if payload.get("active", True) else 0
    with get_db() as db:
        exists = db.execute(
            "SELECT 1 FROM brands WHERE LOWER(name) = LOWER(?) OR slug = ?",
            (name, slug),
        ).fetchone()
        if exists:
            return jsonify({"error": "That brand already exists."}), 409
        db.execute(
            "INSERT INTO brands (name, slug, sort_order, active) VALUES (?, ?, ?, ?)",
            (name, slug, sort_order, active),
        )
        row = db.execute("SELECT * FROM brands WHERE slug = ?", (slug,)).fetchone()
    return jsonify(_brand_from_row(row)), 201


@app.patch("/api/admin/brands/<int:brand_id>")
@require_admin
def admin_update_brand(brand_id: int) -> Any:
    payload = request.get_json(silent=True) or {}
    with get_db() as db:
        row = db.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
        if not row:
            return jsonify({"error": "Brand not found."}), 404
        name = str(payload.get("name", row["name"])).strip()
        if not name or len(name) > 40:
            return jsonify({"error": "Brand name is required (max 40 chars)."}), 400
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        sort_order = int(payload.get("sortOrder", row["sort_order"]) or 0)
        active = 1 if payload.get("active", bool(row["active"])) else 0
        conflict = db.execute(
            "SELECT 1 FROM brands WHERE id != ? AND (LOWER(name) = LOWER(?) OR slug = ?)",
            (brand_id, name, slug),
        ).fetchone()
        if conflict:
            return jsonify({"error": "Another brand already uses that name."}), 409
        db.execute(
            "UPDATE brands SET name = ?, slug = ?, sort_order = ?, active = ? WHERE id = ?",
            (name, slug, sort_order, active, brand_id),
        )
        updated = db.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
    return jsonify(_brand_from_row(updated))


@app.delete("/api/admin/brands/<int:brand_id>")
@require_admin
def admin_delete_brand(brand_id: int) -> Any:
    with get_db() as db:
        row = db.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
        if not row:
            return jsonify({"error": "Brand not found."}), 404
        in_use = db.execute(
            "SELECT COUNT(*) AS count FROM products WHERE LOWER(brand) = LOWER(?)",
            (row["name"],),
        ).fetchone()["count"]
        if in_use > 0:
            return jsonify(
                {"error": f"Cannot delete: {in_use} product(s) use this brand."}
            ), 409
        db.execute("DELETE FROM brands WHERE id = ?", (brand_id,))
    return "", 204


@app.get("/api/products")
def list_products() -> Any:
    search = request.args.get("search", "").strip().lower()
    category = request.args.get("category", "").strip().lower()
    brand = request.args.get("brand", "").strip().lower()
    with get_db() as db:
        rows = db.execute("SELECT * FROM products ORDER BY featured DESC, name ASC").fetchall()
    products = [_product_from_row(row) for row in rows]
    if search:
        products = [
            product
            for product in products
            if search in " ".join(
                [
                    product["name"],
                    product["brand"],
                    product["category"],
                    product["description"],
                    *product["specs"].values(),
                ]
            ).lower()
        ]
    if category:
        products = [product for product in products if product["category"].lower() == category]
    if brand:
        products = [product for product in products if product["brand"].lower() == brand]
    return jsonify(products)


@app.get("/api/products/<product_id>")
def get_product(product_id: str) -> Any:
    product = _get_product(product_id)
    if not product:
        return jsonify({"error": "Laptop not found."}), 404
    return jsonify(product)


@app.get("/api/products/<product_id>/similar")
def similar_products(product_id: str) -> Any:
    selected = _get_product(product_id)
    if not selected:
        return jsonify({"error": "Laptop not found."}), 404
    with get_db() as db:
        rows = db.execute("SELECT * FROM products WHERE id != ?", (product_id,)).fetchall()
    candidates = [_product_from_row(row) for row in rows]

    def screen_size(product: dict[str, Any]) -> float:
        value = product["specs"].get("Screen", "")
        match = re.search(r"(\d+(?:\.\d+)?)", value)
        return float(match.group(1)) if match else 0

    def score(candidate: dict[str, Any]) -> float:
        price_delta = abs(candidate["price"] - selected["price"]) / max(selected["price"], 1)
        size_delta = abs(screen_size(candidate) - screen_size(selected))
        category_bonus = 0.35 if candidate["category"] == selected["category"] else 0
        return category_bonus - price_delta - (size_delta * 0.08)

    candidates.sort(key=score, reverse=True)
    return jsonify(candidates[:3])


@app.post("/api/assistant/compare")
def compare_products_with_ai() -> Any:
    payload = request.get_json(silent=True) or {}
    product_ids = payload.get("productIds")
    if not isinstance(product_ids, list) or len(product_ids) < 2:
        return jsonify({"error": "Select at least two laptops to compare."}), 400
    if len(product_ids) > 4:
        return jsonify({"error": "Compare up to four laptops at a time."}), 400

    products = []
    for pid in product_ids:
        product = _get_product(str(pid))
        if not product:
            return jsonify({"error": "One of the selected laptops is no longer available."}), 404
        products.append(product)

    api_key = os.environ.get("COHERE_API_KEY")
    if not api_key:
        return jsonify({"error": "Cohere chat is not connected yet. Add COHERE_API_KEY in project secrets to enable it."}), 503

    summary = []
    for p in products:
        summary.append(
            {
                "name": p["name"],
                "brand": p["brand"],
                "category": p["category"],
                "price": p["price"],
                "description": p["description"],
                "specs": p["specs"],
            }
        )

    system_message = (
        "You are Synkline Stores' laptop specialist. Compare the supplied laptops and recommend "
        "which one is best for different use cases (student, creator, business, gaming, everyday). "
        "Be concise and practical. Only use the supplied data. Do not invent specs or prices. "
        "Format the answer as short paragraphs or bullet points."
    )
    user_message = "Compare these laptops:\n" + json.dumps(summary, ensure_ascii=False, indent=2)

    try:
        response = requests.post(
            "https://api.cohere.com/v2/chat",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": "command-a-03-2025",
                "messages": [
                    {"role": "system", "content": system_message},
                    {"role": "user", "content": user_message},
                ],
            },
            timeout=45,
        )
        response.raise_for_status()
        result = response.json()
        content = result.get("message", {}).get("content", [])
        reply = " ".join(
            part.get("text", "")
            for part in content
            if isinstance(part, dict) and part.get("type") == "text"
        ).strip()
        if not reply:
            raise ValueError("Cohere returned no text")
        return jsonify({"reply": reply})
    except (requests.RequestException, ValueError):
        app.logger.exception("Cohere comparison request failed")
        return jsonify({"error": "The AI comparison could not be completed right now. Please try again."}), 502


@app.post("/api/orders")
def create_guest_order() -> Any:
    payload = request.get_json(silent=True) or {}
    name = str(payload.get("name", "")).strip()
    email = str(payload.get("email", "")).strip().lower()
    phone = str(payload.get("phone", "")).strip()
    address = str(payload.get("deliveryAddress", "")).strip()
    payment_method = str(payload.get("paymentMethod", "mpesa")).strip().lower()
    tracking_phone = str(payload.get("trackingPhone", "")).strip()[:20]
    items = payload.get("items")
    if tracking_phone and len(re.sub(r"\D", "", tracking_phone)) < 9:
        return jsonify({"error": "Check the tracking phone number, or leave it empty."}), 400
    if not name or not phone or not address or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        return jsonify({"error": "Enter a name, valid email, phone number, and delivery address."}), 400
    if payment_method not in {"mpesa", "offline", "cod"}:
        return jsonify({"error": "Choose how you want to pay."}), 400
    if payment_method == "cod":
        with get_db() as db:
            if get_site(db)["codEnabled"] == "no":
                return jsonify({"error": "Payment on delivery is not available. Choose another way to pay."}), 400
    if payment_method == "mpesa" and not (
        os.environ.get("TUMA_EMAIL", "").strip()
        and os.environ.get("TUMA_API_KEY", "").strip()
    ):
        return jsonify({"error": "M-Pesa is unavailable. Choose offline payment or contact the store."}), 503
    if not isinstance(items, list) or not items:
        return jsonify({"error": "Your cart is empty."}), 400

    county = str(payload.get("county", "")).strip()
    delivery_fee = 0
    with get_db() as db:
        rates = delivery_rates(get_site(db))
    if rates:
        match = next((r for r in rates if r["county"].lower() == county.lower()), None)
        if not match:
            return jsonify({"error": "Choose the county we are delivering to."}), 400
        county, delivery_fee = match["county"], match["fee"]
    else:
        county = ""

    order_items: list[dict[str, Any]] = []
    stock_updates: list[tuple[int, str]] = []
    total = 0.0
    order_id = str(uuid.uuid4())
    reference = f"SK-{uuid.uuid4().hex[:12].upper()}"
    with get_db() as db:
        try:
            db.execute("BEGIN IMMEDIATE")
            for item in items:
                product_id = str(item.get("productId", ""))
                try:
                    quantity = int(item.get("quantity", 0))
                except (TypeError, ValueError):
                    return jsonify({"error": "Product quantities must be whole numbers."}), 400
                row = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
                if not row or quantity < 1:
                    return jsonify({"error": "A cart item is no longer available."}), 400
                product = _product_from_row(row)
                if quantity > product["stock"]:
                    return jsonify({"error": f"Only {product['stock']} units of {product['name']} are available."}), 409
                order_items.append({"productId": product_id, "quantity": quantity, "name": product["name"],
                                    "brand": product["brand"], "unitPrice": product["price"]})
                stock_updates.append((quantity, product_id))
                total += product["price"] * quantity
            total += delivery_fee
            for quantity, product_id in stock_updates:
                db.execute("UPDATE products SET stock = stock - ? WHERE id = ?", (quantity, product_id))
            db.execute(
                """
                INSERT INTO orders
                (id, reference, name, email, phone, delivery_address, items_json, total, status, payment_status, payment_method, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    order_id,
                    reference,
                    name,
                    email,
                    phone,
                    address,
                    json.dumps(order_items),
                    round(total, 2),
                    "received",
                    "unpaid",
                    payment_method,
                    datetime.now(timezone.utc).isoformat(),
                ),
            )
            db.execute("UPDATE orders SET county=?, delivery_fee=?, tracking_phone=? WHERE id=?",
                       (county, delivery_fee, tracking_phone, order_id))
            db.commit()
        except sqlite3.Error:
            db.rollback()
            app.logger.exception("Unable to record guest order")
            return jsonify({"error": "The order could not be saved. Please try again."}), 500

    return (
        jsonify(
            {
                "id": order_id,
                "reference": reference,
                "name": name,
                "email": email,
                "phone": phone,
                "deliveryAddress": address,
                "items": order_items,
                "total": round(total, 2),
                "county": county,
                "deliveryFee": delivery_fee,
                "status": "received",
                "paymentStatus": "unpaid",
                "paymentMethod": payment_method,
                "trackingPhone": tracking_phone or phone,
            }
        ),
        201,
    )


def _payment_rate_limited() -> bool:
    key = hashlib.sha256(
        f"{app.secret_key or 'synkline-payment'}:{request.remote_addr or 'unknown'}".encode()
    ).hexdigest()
    now = time.time()
    bucket = PAYMENT_ATTEMPTS[key]
    while bucket and now - bucket[0] > 60:
        bucket.popleft()
    if len(bucket) >= 5:
        return True
    bucket.append(now)
    return False


# ---------- Tuma helpers ----------

def _tuma_access_token() -> str | None:
    email = os.environ.get("TUMA_EMAIL", "").strip()
    api_key = os.environ.get("TUMA_API_KEY", "").strip()
    if not email or not api_key:
        return None
    try:
        r = requests.post(
            "https://api.tuma.co.ke/auth/token",
            json={"email": email, "api_key": api_key},
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            timeout=15,
        )
        r.raise_for_status()
        body = r.json()
        token = body.get("data", {}).get("token") if body.get("success") else None
        return token if isinstance(token, str) and token else None
    except (requests.RequestException, ValueError, AttributeError):
        app.logger.warning("Tuma auth failed.")
        return None


def _normalize_mpesa_phone(phone: str) -> str | None:
    digits = re.sub(r"\D", "", phone)
    if len(digits) == 10 and digits.startswith("0"):
        return "254" + digits[1:]
    if len(digits) == 9 and digits[0] in {"1", "7"}:
        return "254" + digits
    if len(digits) == 12 and digits.startswith("254"):
        return digits
    return None


def _refresh_order_payment(reference: str) -> dict[str, Any] | None:
    with get_db() as db:
        order = db.execute(
            "SELECT reference, payment_status, payment_method, mpesa_receipt FROM orders WHERE reference = ?",
            (reference,),
        ).fetchone()
    if not order:
        return None
    return {
        "paymentStatus": str(order["payment_status"] or "unpaid").lower(),
        "receipt": order["mpesa_receipt"],
        "paymentMethod": order["payment_method"],
    }


@app.post("/api/payments/mpesa")
def initiate_mpesa_payment() -> Any:
    if _payment_rate_limited():
        return jsonify({"error": "Too many attempts. Wait a minute."}), 429

    payload = request.get_json(silent=True) or {}
    reference = str(payload.get("reference", "")).strip().upper()
    if not re.fullmatch(r"SK-[A-F0-9]{12}", reference):
        return jsonify({"error": "Invalid order reference."}), 400

    with get_db() as db:
        order = db.execute(
            "SELECT reference, phone, total, payment_status, payment_method, checkout_request_id, payment_updated_at FROM orders WHERE reference = ?",
            (reference,),
        ).fetchone()
    if not order:
        return jsonify({"error": "Order not found."}), 404
    if order["payment_method"] != "mpesa":
        return jsonify({"error": "This order is set up for offline payment."}), 409
    if str(order["payment_status"]).lower() == "paid":
        return jsonify({"paymentStatus": "paid", "message": "Already paid."})

    ps = str(order["payment_status"] or "unpaid").lower()
    if ps == "unknown":
        return jsonify({"error": "Previous request uncertain. Check your phone before retrying."}), 409
    if ps == "starting" and order["payment_updated_at"]:
        try:
            started = datetime.fromisoformat(order["payment_updated_at"])
            if datetime.now(timezone.utc) - started < timedelta(minutes=2):
                return jsonify({"paymentStatus": "starting", "message": "Prompt is being prepared. Wait a moment."})
            with get_db() as db:
                db.execute(
                    "UPDATE orders SET payment_status = 'unknown', payment_updated_at = ? WHERE reference = ? AND payment_status = 'starting'",
                    (datetime.now(timezone.utc).isoformat(), reference),
                )
            return jsonify({"error": "Previous request stopped before result was saved. Check your phone."}), 409
        except ValueError:
            pass

    if not os.environ.get("TUMA_EMAIL", "").strip() or not os.environ.get("TUMA_API_KEY", "").strip():
        return jsonify({"error": "M-Pesa not configured. Add TUMA_EMAIL and TUMA_API_KEY."}), 503

    phone = _normalize_mpesa_phone(str(order["phone"] or ""))
    if not phone:
        return jsonify({"error": "Invalid Kenyan M-Pesa number on this order."}), 400

    try:
        amount = int(round(float(order["total"])))
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid order total."}), 400
    if amount < 1:
        return jsonify({"error": "Total must be at least KES 1."}), 400

    # Tuma's sandbox rejects amounts above KES 100. Set TUMA_SANDBOX=1 only while testing;
    # otherwise customers are charged the full order total.
    if os.environ.get("TUMA_SANDBOX") == "1" and amount > 100:
        amount = 100

    now = datetime.now(timezone.utc).isoformat()
    with get_db() as db:
        claim = db.execute(
            "UPDATE orders SET payment_status = 'starting', checkout_request_id = NULL, merchant_request_id = NULL, payment_updated_at = ? WHERE reference = ? AND payment_status IN ('unpaid', 'failed')",
            (now, reference),
        )
    if claim.rowcount != 1:
        return jsonify({"error": "A payment is already being processed. Check status before retrying."}), 409

    token = _tuma_access_token()
    if not token:
        with get_db() as db:
            db.execute("UPDATE orders SET payment_status = 'failed', payment_updated_at = ? WHERE reference = ?", (datetime.now(timezone.utc).isoformat(), reference))
        return jsonify({"error": "M-Pesa could not be reached. Try again."}), 502

    callback_url = os.environ.get("TUMA_CALLBACK_URL", "").strip() or (request.url_root.rstrip("/") + "/api/tuma/callback")
    short_desc = re.sub(r"[^A-Za-z0-9]", "", reference)[:12]

    app.logger.info(
        "Tuma STK payload: amount=%s phone=%s callback=%s desc=%s",
        amount, phone, callback_url, short_desc,
    )

    try:
        r = requests.post(
            "https://api.tuma.co.ke/payment/stk-push",
            json={"amount": amount, "phone": phone, "callback_url": callback_url, "description": short_desc},
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "Accept": "application/json"},
            timeout=25,
        )
        if r.status_code >= 400:
            sc = int(r.status_code)
            app.logger.warning("Tuma STK HTTP %s body=%s", sc, r.text[:400])
            new_ps = "unknown" if sc == 408 or sc >= 500 else "failed"
            with get_db() as db:
                db.execute("UPDATE orders SET payment_status = ?, payment_updated_at = ? WHERE reference = ?", (new_ps, datetime.now(timezone.utc).isoformat(), reference))
            if new_ps == "failed":
                return jsonify({"error": "Tuma rejected the payment request. Retry."}), 502
            return jsonify({"error": "Tuma server error. Result uncertain — check your phone before retrying."}), 502

        r.raise_for_status()
        body = r.json()
        data = body.get("data", {}) if body.get("success") else {}
        checkout_id = data.get("checkout_request_id") if isinstance(data, dict) else None
        merchant_id = data.get("merchant_request_id") if isinstance(data, dict) else None

        if not checkout_id:
            with get_db() as db:
                db.execute("UPDATE orders SET payment_status = 'failed', payment_updated_at = ? WHERE reference = ?", (datetime.now(timezone.utc).isoformat(), reference))
            return jsonify({"error": "M-Pesa did not start. Try again."}), 502

    except requests.Timeout:
        with get_db() as db:
            db.execute("UPDATE orders SET payment_status = 'unknown', payment_updated_at = ? WHERE reference = ?", (datetime.now(timezone.utc).isoformat(), reference))
        return jsonify({"error": "Could not confirm if prompt was sent. Check your phone before retrying."}), 504
    except (requests.RequestException, ValueError, AttributeError):
        with get_db() as db:
            db.execute("UPDATE orders SET payment_status = 'unknown', payment_updated_at = ? WHERE reference = ?", (datetime.now(timezone.utc).isoformat(), reference))
        return jsonify({"error": "Could not confirm if prompt was sent. Check your phone before retrying."}), 502

    with get_db() as db:
        db.execute(
            "UPDATE orders SET payment_status = 'pending', checkout_request_id = ?, merchant_request_id = ?, payment_updated_at = ? WHERE reference = ?",
            (str(checkout_id), str(merchant_id or ""), datetime.now(timezone.utc).isoformat(), reference),
        )

    return jsonify({"paymentStatus": "pending", "message": "M-Pesa prompt sent. Approve on your phone."})


@app.post("/api/tuma/callback")
def tuma_payment_callback() -> Any:
    """Tuma callback is the ONLY source of truth for payment success."""
    payload = request.get_json(silent=True) or {}
    checkout_id = str(payload.get("checkout_request_id") or "").strip()
    result_code = str(payload.get("result_code") or "").strip()
    status = str(payload.get("status") or "").lower().strip()
    receipt = str(payload.get("mpesa_receipt_number") or "").strip()

    if not checkout_id:
        return jsonify({"ResultCode": 0, "ResultDesc": "Success"})

    with get_db() as db:
        order = db.execute("SELECT reference FROM orders WHERE checkout_request_id = ?", (checkout_id,)).fetchone()
    if not order:
        return jsonify({"ResultCode": 0, "ResultDesc": "Success"})

    ref = order["reference"]
    is_success = result_code == "0" or status in ("completed", "success", "successful")

    with get_db() as db:
        if is_success:
            db.execute(
                "UPDATE orders SET payment_status = 'paid', mpesa_receipt = ?, payment_updated_at = ? WHERE reference = ?",
                (receipt, datetime.now(timezone.utc).isoformat(), ref),
            )
        else:
            db.execute(
                "UPDATE orders SET payment_status = 'failed', payment_updated_at = ? WHERE reference = ?",
                (datetime.now(timezone.utc).isoformat(), ref),
            )

    return jsonify({"ResultCode": 0, "ResultDesc": "Success"})


@app.get("/api/orders/<reference>/payment")
def get_order_payment_status(reference: str) -> Any:
    reference = reference.strip().upper()
    if not re.fullmatch(r"SK-[A-F0-9]{12}", reference):
        return jsonify({"error": "Invalid reference."}), 400
    refreshed = _refresh_order_payment(reference)
    if not refreshed:
        return jsonify({"error": "Order not found."}), 404
    return jsonify(refreshed)
# ============================================================
# RECEIPT PDF + VERIFICATION
# ============================================================

def _receipt_verification_hash(order: dict[str, Any]) -> str:
    """Deterministic short hash used to verify a receipt publicly."""
    secret = app.secret_key or "synkline-receipt"
    raw = f"{order['reference']}|{order['total']}|{order['created_at']}|{secret}"
    return hashlib.sha256(raw.encode()).hexdigest()[:12].upper()


def _order_items_for_receipt(order: dict[str, Any]) -> list[dict[str, Any]]:
    enriched = []
    for item in json.loads(order["items_json"]):
        # Prices saved at purchase time; older orders fall back to the current product.
        product = None if "unitPrice" in item else _get_product(str(item.get("productId", "")))
        source = product or {}
        price = item.get("unitPrice", source.get("price", 0))
        quantity = int(item.get("quantity", 1))
        enriched.append(
            {
                "name": item.get("name", source.get("name", "Laptop")),
                "brand": item.get("brand", source.get("brand", "")),
                "quantity": quantity,
                "unitPrice": price,
                "lineTotal": price * quantity,
            }
        )
    return enriched


def _generate_receipt_pdf(order: dict[str, Any]) -> bytes:
    """Build a PDF receipt with logo, amount, date, verification URL and QR."""
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm, inch
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.platypus import (
        SimpleDocTemplate,
        Paragraph,
        Spacer,
        Table,
        TableStyle,
        Image as RLImage,
    )
    from reportlab.pdfgen import canvas as pdfcanvas
    import qrcode

    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "TitleStyle", parent=styles["Heading1"], alignment=1,
        textColor=colors.HexColor("#10233f"), fontSize=22, spaceAfter=8,
    )
    sub_style = ParagraphStyle(
        "SubStyle", parent=styles["Normal"], alignment=1,
        textColor=colors.HexColor("#6b7a90"), fontSize=10, spaceAfter=16,
    )
    heading_style = ParagraphStyle(
        "HeadingStyle", parent=styles["Heading2"], alignment=1,
        textColor=colors.HexColor("#ff8a3d"), fontSize=14, spaceAfter=10,
    )
    normal = styles["Normal"]
    normal.fontSize = 11

    story = []

    # Logo (from static/images/icon-192.png or laptop1.jpg fallback)
    logo_path = None
    for candidate in (
        STATIC_DIR / "images" / "icon-192.png",
        STATIC_DIR / "images" / "icon-512.png",
        STATIC_DIR / "images" / "laptop1.jpg",
        STATIC_DIR / "images" / "laptop 1.jpg",
    ):
        if candidate.exists():
            logo_path = candidate
            break

    if logo_path:
        try:
            logo = RLImage(str(logo_path), width=32 * mm, height=32 * mm)
            logo.hAlign = "CENTER"
            story.append(logo)
            story.append(Spacer(1, 6 * mm))
        except Exception:
            app.logger.warning("Could not embed logo in receipt PDF")

    with get_db() as db:
        site = get_site(db)
    store_name = str(escape(site["storeName"]))
    story.append(Paragraph(store_name, title_style))
    story.append(Paragraph(str(escape(site["tagline"])), sub_style))
    story.append(Paragraph("OFFICIAL PAYMENT RECEIPT", heading_style))
    story.append(Spacer(1, 6 * mm))

    # Order details table
    amount = float(order["total"])
    created = order["created_at"]
    try:
        created_dt = datetime.fromisoformat(created)
        date_str = created_dt.strftime("%d %b %Y, %H:%M UTC")
    except Exception:
        date_str = created

    paid_label = "PAID" if str(order["payment_status"]).lower() == "paid" else str(order["payment_status"]).upper()
    method_label = {"mpesa": "M-Pesa", "cod": "Payment on delivery"}.get(order["payment_method"], "Offline payment")
    receipt_no = order["mpesa_receipt"] or "—"
    verification = _receipt_verification_hash(order)

    details = [
        ["Receipt number", order["reference"]],
        ["Payment method", method_label],
        ["M-Pesa receipt", receipt_no],
        ["Amount paid", f"KES {amount:,.2f}"],
        ["Date", date_str],
        ["Status", paid_label],
        ["Customer", order["name"]],
        ["Email", order["email"]],
        ["Phone", order["phone"]],
    ]
    if order["county"]:
        fee = order["delivery_fee"]
        details.append(["Delivery", f"{order['county']}: {f'KES {fee:,.0f}' if fee else 'Free'}"])
    table = Table(details, colWidths=[50 * mm, 100 * mm])
    table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
        ("FONTNAME", (1, 0), (1, -1), "Helvetica"),
        ("FONTSIZE", (0, 0), (-1, -1), 11),
        ("TEXTCOLOR", (0, 0), (0, -1), colors.HexColor("#6b7a90")),
        ("TEXTCOLOR", (1, 0), (1, -1), colors.HexColor("#16233a")),
        ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#fff1e3")),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#ece3d7")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("PADDING", (0, 0), (-1, -1), 8),
    ]))
    story.append(table)
    story.append(Spacer(1, 8 * mm))

    # Items table
    items = _order_items_for_receipt(order)
    if items:
        story.append(Paragraph("Items", heading_style))
        item_rows = [["Item", "Qty", "Unit price", "Total"]]
        for item in items:
            item_rows.append([
                f"{item['name']}",
                str(item["quantity"]),
                f"KES {item['unitPrice']:,.0f}",
                f"KES {item['lineTotal']:,.0f}",
            ])
        item_table = Table(item_rows, colWidths=[80 * mm, 15 * mm, 30 * mm, 30 * mm])
        item_table.setStyle(TableStyle([
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 10),
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#10233f")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#ece3d7")),
            ("ALIGN", (1, 1), (-1, -1), "RIGHT"),
            ("PADDING", (0, 0), (-1, -1), 6),
        ]))
        story.append(item_table)
        story.append(Spacer(1, 8 * mm))

    # Verification URL + QR
    base_url = os.environ.get("PUBLIC_BASE_URL", "").strip() or request.url_root.rstrip("/")
    verification_url = f"{base_url}/verify/{verification}"

    qr = qrcode.QRCode(box_size=4, border=2)
    qr.add_data(verification_url)
    qr.make(fit=True)
    qr_img = qr.make_image(fill_color="#10233f", back_color="white")
    qr_buffer = io.BytesIO()
    qr_img.save(qr_buffer, format="PNG")
    qr_buffer.seek(0)
    qr_flowable = RLImage(qr_buffer, width=38 * mm, height=38 * mm)

    verify_style = ParagraphStyle(
        "VerifyStyle", parent=normal, fontSize=9, leading=12, alignment=0,
        textColor=colors.HexColor("#16233a"),
    )
    verify_para = Paragraph(
        f"<b>Verify this receipt</b><br/>Scan the QR code or visit:<br/>"
        f"<font color='#1d4e89'><u>{verification_url}</u></font><br/><br/>"
        f"Verification code: <b>{verification}</b>",
        verify_style,
    )
    qr_table = Table([[qr_flowable, verify_para]], colWidths=[45 * mm, 105 * mm])
    qr_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (1, 0), (1, 0), 10),
    ]))
    story.append(qr_table)
    story.append(Spacer(1, 10 * mm))

    footer_style = ParagraphStyle(
        "FooterStyle", parent=normal, fontSize=8, alignment=1,
        textColor=colors.HexColor("#6b7a90"),
    )
    story.append(Paragraph(
        f"This is an electronically generated receipt from {store_name}.<br/>"
        f"Contact: {escape(site['phone'])} · {escape(site['email'])}",
        footer_style,
    ))

    doc.build(story)
    buffer.seek(0)
    return buffer.getvalue()


@app.get("/api/orders/<reference>/receipt")
def download_order_receipt(reference: str) -> Any:
    reference = reference.strip().upper()
    if not re.fullmatch(r"SK-[A-F0-9]{12}", reference):
        return jsonify({"error": "Invalid reference."}), 400
    with get_db() as db:
        order = db.execute("SELECT * FROM orders WHERE reference = ?", (reference,)).fetchone()
    if not order:
        return jsonify({"error": "Order not found."}), 404
    try:
        pdf_bytes = _generate_receipt_pdf(order)
    except Exception:
        app.logger.exception("Could not generate receipt PDF")
        return jsonify({"error": "Could not generate receipt."}), 500
    return send_file(
        io.BytesIO(pdf_bytes),
        mimetype="application/pdf",
        as_attachment=True,
        download_name=f"receipt-{reference}.pdf",
    )


@app.get("/api/orders/<reference>/receipt-data")
def order_receipt_data(reference: str) -> Any:
    """JSON payload used by the frontend to show the receipt preview."""
    reference = reference.strip().upper()
    if not re.fullmatch(r"SK-[A-F0-9]{12}", reference):
        return jsonify({"error": "Invalid reference."}), 400
    with get_db() as db:
        order = db.execute("SELECT * FROM orders WHERE reference = ?", (reference,)).fetchone()
    if not order:
        return jsonify({"error": "Order not found."}), 404
    verification = _receipt_verification_hash(order)
    base_url = os.environ.get("PUBLIC_BASE_URL", "").strip() or request.url_root.rstrip("/")
    return jsonify(
        {
            "reference": order["reference"],
            "name": order["name"],
            "email": order["email"],
            "phone": order["phone"],
            "total": order["total"],
            "paymentStatus": order["payment_status"],
            "paymentMethod": order["payment_method"],
            "mpesaReceipt": order["mpesa_receipt"],
            "createdAt": order["created_at"],
            "verificationCode": verification,
            "verificationUrl": f"{base_url}/verify/{verification}",
            "receiptUrl": f"{base_url}/api/orders/{order['reference']}/receipt",
            "items": _order_items_for_receipt(order),
        }
    )


@app.get("/verify/<code>")
def verify_receipt(code: str) -> Any:
    """Public verification page. Anyone with the code can check authenticity."""
    code = code.strip().upper()
    with get_db() as db:
        orders = db.execute("SELECT * FROM orders ORDER BY created_at DESC LIMIT 500").fetchall()
    match = None
    for order in orders:
        if _receipt_verification_hash(order) == code:
            match = order
            break
    if not match:
        return (
            f"""<!doctype html><html><head><meta charset="utf-8"/>
            <meta name="viewport" content="width=device-width,initial-scale=1"/>
            <title>Receipt not found</title>
            <style>body{{font-family:system-ui,sans-serif;background:#fff7ef;margin:0;padding:40px;text-align:center}}
            .card{{max-width:520px;margin:40px auto;background:#fff;border:1px solid #ece3d7;border-radius:16px;padding:32px}}
            h1{{color:#10233f}} p{{color:#6b7a90}}</style></head>
            <body><div class="card"><h1>❌ Receipt not found</h1>
            <p>The verification code <b>{escape(code)}</b> is invalid or has expired.</p></div></body></html>""",
            404,
        )

    amount = float(match["total"])
    paid = str(match["payment_status"]).lower() == "paid"
    status_label = "PAID" if paid else str(match["payment_status"]).upper()
    status_color = "#22c55e" if paid else "#f0455a"
    created = match["created_at"]
    try:
        date_str = datetime.fromisoformat(created).strftime("%d %b %Y, %H:%M UTC")
    except Exception:
        date_str = created

    with get_db() as db:
        site = get_site(db)
    store_name = escape(site["storeName"])

    return f"""<!doctype html><html><head><meta charset="utf-8"/>
    <meta name="viewport" content="width=device-width,initial-scale=1"/>
    <title>Receipt verified — {store_name}</title>
    <style>
    body{{font-family:system-ui,sans-serif;background:#fff7ef;margin:0;padding:40px 16px;color:#16233a}}
    .card{{max-width:560px;margin:0 auto;background:#fff;border:1px solid #ece3d7;border-radius:16px;padding:32px;box-shadow:0 10px 28px rgba(16,35,63,.08)}}
    .badge{{display:inline-block;padding:6px 14px;border-radius:999px;font-size:12px;font-weight:700;background:#e6faf1;color:{status_color};margin-bottom:12px}}
    h1{{color:#10233f;margin:0 0 6px;font-size:26px}}
    .sub{{color:#6b7a90;font-size:13px;margin-bottom:24px}}
    table{{width:100%;border-collapse:collapse;font-size:14px}}
    td{{padding:10px 0;border-bottom:1px solid #ece3d7}}
    td:first-child{{color:#6b7a90}}
    td:last-child{{text-align:right;font-weight:700}}
    .amount{{font-size:22px;color:#e06e1f}}
    .footer{{margin-top:24px;font-size:12px;color:#6b7a90;text-align:center}}
    </style></head><body>
    <div class="card">
      <div class="badge">✓ VERIFIED</div>
      <h1>Receipt Verification Successful</h1>
      <p class="sub">This receipt was issued by {store_name}.</p>
      <table>
        <tr><td>Receipt number</td><td>{match["reference"]}</td></tr>
        <tr><td>Amount</td><td class="amount">KES {amount:,.2f}</td></tr>
        <tr><td>Status</td><td>{status_label}</td></tr>
        <tr><td>Payment method</td><td>{"M-Pesa" if match["payment_method"] == "mpesa" else "Offline"}</td></tr>
        <tr><td>M-Pesa receipt</td><td>{escape(match["mpesa_receipt"] or "—")}</td></tr>
        <tr><td>Date</td><td>{date_str}</td></tr>
        <tr><td>Customer</td><td>{escape(match["name"])}</td></tr>
      </table>
      <div class="footer">{store_name} · {escape(site["phone"])}</div>
    </div></body></html>"""
    

@app.post("/api/assistant/chat")
def chat_about_product() -> Any:
    payload = request.get_json(silent=True) or {}
    product_id = str(payload.get("productId", ""))
    message = str(payload.get("message", "")).strip()
    if not message:
        return jsonify({"error": "Ask a question about this laptop."}), 400
    product = _get_product(product_id)
    if not product:
        return jsonify({"error": "Laptop not found."}), 404
    api_key = os.environ.get("COHERE_API_KEY")
    if not api_key:
        return jsonify({"error": "Cohere chat is not connected yet. Add COHERE_API_KEY in project secrets to enable it."}), 503

    system_message = (
        "You are Synkline Stores' laptop specialist. Answer questions about the selected laptop using only "
        "the product details supplied below. Be concise and practical. If the details do not answer a question, "
        "say so instead of guessing. Do not claim a price or stock status that differs from the supplied data. "
        f"Selected laptop: {product['name']} by {product['brand']}. Price: KES {product['price']:,.0f}. "
        f"Description: {product['description']}. Specifications: {json.dumps(product['specs'], ensure_ascii=False)}."
    )
    try:
        response = requests.post(
            "https://api.cohere.com/v2/chat",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": "command-a-03-2025",
                "messages": [
                    {"role": "system", "content": system_message},
                    {"role": "user", "content": message},
                ],
            },
            timeout=30,
        )
        response.raise_for_status()
        result = response.json()
        content = result.get("message", {}).get("content", [])
        reply = " ".join(
            part.get("text", "") for part in content if isinstance(part, dict) and part.get("type") == "text"
        ).strip()
        if not reply:
            raise ValueError("Cohere returned no text")
        return jsonify({"reply": reply})
    except (requests.RequestException, ValueError):
        app.logger.exception("Cohere product chat request failed")
        return jsonify({"error": "Cohere could not answer right now. Please try again."}), 502


@app.get("/api/admin/products")
@require_admin
def admin_list_products() -> Any:
    with get_db() as db:
        rows = db.execute("SELECT * FROM products ORDER BY name").fetchall()
    return jsonify([_product_from_row(row) for row in rows])


@app.post("/api/admin/products")
@require_admin
def admin_create_product() -> Any:
    product, error = _validate_product_payload(request.get_json(silent=True))
    if error or product is None:
        return jsonify({"error": error or "Invalid product data."}), 400
    product["id"] = str(uuid.uuid4())
    with get_db() as db:
        _insert_product(db, product)
    log_activity(get_db, f"Added product “{product['name']}”")
    return jsonify(product), 201


@app.patch("/api/admin/products/<product_id>")
@require_admin
def admin_update_product(product_id: str) -> Any:
    product, error = _validate_product_payload(request.get_json(silent=True))
    if error or product is None:
        return jsonify({"error": error or "Invalid product data."}), 400
    with get_db() as db:
        exists = db.execute("SELECT 1 FROM products WHERE id = ?", (product_id,)).fetchone()
        if not exists:
            return jsonify({"error": "Laptop not found."}), 404
        product["id"] = product_id
        db.execute(
            """
            UPDATE products SET name=?, brand=?, category=?, price=?, description=?,
              images_json=?, specs_json=?, stock=?, featured=?, old_price=?, badge=?,
              item_condition=?, warranty=?, condition_note=? WHERE id=?
            """,
            (
                product["name"],
                product["brand"],
                product["category"],
                product["price"],
                product["description"],
                json.dumps(product["images"]),
                json.dumps(product["specs"]),
                product["stock"],
                int(product["featured"]),
                product["oldPrice"],
                product["badge"],
                product["condition"],
                product["warranty"],
                product["conditionNote"],
                product_id,
            ),
        )
    log_activity(get_db, f"Updated product “{product['name']}”")
    return jsonify(product)


@app.delete("/api/admin/products/<product_id>")
@require_admin
def admin_delete_product(product_id: str) -> Any:
    with get_db() as db:
        result = db.execute("DELETE FROM products WHERE id = ?", (product_id,))
        if result.rowcount == 0:
            return jsonify({"error": "Laptop not found."}), 404
    log_activity(get_db, f"Deleted product {product_id}")
    return "", 204


@app.get("/api/admin/orders")
@require_admin
def admin_list_orders() -> Any:
    with get_db() as db:
        rows = db.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()
    return jsonify(
        [
            {
                "id": row["id"],
                "reference": row["reference"],
                "name": row["name"],
                "email": row["email"],
                "phone": row["phone"],
                "trackingPhone": row["tracking_phone"],
                "deliveryAddress": row["delivery_address"],
                "items": json.loads(row["items_json"]),
                "total": row["total"],
                "county": row["county"],
                "deliveryFee": row["delivery_fee"],
                "status": row["status"],
                "paymentStatus": row["payment_status"],
                "paymentMethod": row["payment_method"],
                "mpesaReceipt": row["mpesa_receipt"],
                "createdAt": row["created_at"],
            }
            for row in rows
        ]
    )


@app.put("/api/admin/orders/<reference>/payment")
@require_admin
def admin_update_offline_payment(reference: str) -> Any:
    reference = reference.strip().upper()
    if not re.fullmatch(r"SK-[A-F0-9]{12}", reference):
        return jsonify({"error": "Enter a valid order reference."}), 400
    payload = request.get_json(silent=True) or {}
    payment_status = str(payload.get("paymentStatus", "")).strip().lower()
    if payment_status not in {"paid", "unpaid"}:
        return jsonify({"error": "Payment status must be paid or unpaid."}), 400
    with get_db() as db:
        order = db.execute(
            "SELECT payment_method FROM orders WHERE reference = ?",
            (reference,),
        ).fetchone()
        if not order:
            return jsonify({"error": "Order not found."}), 404
        if order["payment_method"] not in ("offline", "cod"):
            return jsonify({"error": "Only offline and pay-on-delivery orders can be updated manually."}), 409
        db.execute(
            """
            UPDATE orders
            SET payment_status = ?, payment_updated_at = ?
            WHERE reference = ? AND payment_method IN ('offline', 'cod')
            """,
            (payment_status, datetime.now(timezone.utc).isoformat(), reference),
        )
    log_activity(get_db, f"Order {reference} payment marked {payment_status}")
    return jsonify({"reference": reference, "paymentMethod": order["payment_method"], "paymentStatus": payment_status})


@app.post("/api/admin/images")
@require_admin
def admin_upload_image() -> Any:
    image = request.files.get("image")
    if not image or not image.filename:
        return jsonify({"error": "Choose an image to upload."}), 400
    filename = secure_filename(image.filename)
    extension = Path(filename).suffix.lower()
    if extension not in ALLOWED_IMAGE_EXTENSIONS:
        return jsonify({"error": "Upload a JPG, PNG, or WebP image."}), 400
    if image.mimetype not in {"image/jpeg", "image/png", "image/webp"}:
        return jsonify({"error": "The selected file is not a supported image."}), 400
    head = image.stream.read(12)
    image.stream.seek(0)
    if not (head.startswith(b"\xff\xd8\xff") or head.startswith(b"\x89PNG") or head[8:12] == b"WEBP"):
        return jsonify({"error": "The selected file is not a supported image."}), 400
    if cloud_db.ENABLED:
        saved_name = f"{uuid.uuid4().hex}.webp"
        try:
            data = cloud_db.shrink_image(image.stream)
        except (OSError, ValueError):
            return jsonify({"error": "That image could not be read."}), 400
        cloud_db.save_file(saved_name, data)
    else:
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        saved_name = f"{uuid.uuid4().hex}{extension}"
        image.save(UPLOAD_DIR / saved_name)
    return jsonify({"url": f"/uploads/{saved_name}"}), 201


@app.get("/uploads/<path:filename>")
def uploaded_image(filename: str) -> Any:
    name = secure_filename(filename)
    if cloud_db.ENABLED and name == filename and not (UPLOAD_DIR / name).exists():
        data = cloud_db.load_file(name)  # fetched once, then served from the local copy
        if data:
            UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
            temp = UPLOAD_DIR / f"{name}.{uuid.uuid4().hex}.part"
            temp.write_bytes(data)
            temp.replace(UPLOAD_DIR / name)
    return send_from_directory(UPLOAD_DIR, filename, max_age=31536000)


app.register_blueprint(create_visitor_blueprint(get_db, require_admin, _signed_in))
app.register_blueprint(create_admin_blueprint(
    get_db, require_admin, UPLOAD_DIR, DATA_DIR, password_ok, password_fingerprint))


app.register_blueprint(create_extras_blueprint(get_db, require_admin))
app.register_blueprint(create_seo_blueprint(get_db, _product_from_row))


@app.after_request
def log_customer_problems(response: Any) -> Any:
    """Every failed checkout, payment or server error shows up in Admin > Problems."""
    path = request.path
    if path.startswith("/api/") and not path.startswith(("/api/admin", "/api/report")):
        money = path.startswith(("/api/orders", "/api/payments"))
        if response.status_code >= 500 or (money and response.status_code >= 400):
            body = response.get_json(silent=True) if response.is_json else None
            kind = "payment" if path.startswith("/api/payments") else "checkout" if money else "server"
            record_problem(get_db, kind, (body or {}).get("error") or f"Error {response.status_code}",
                           path, f"HTTP {response.status_code}")
    return response


@app.after_request
def speed_and_safety(response: Any) -> Any:
    """Compress text, let browsers keep versioned files, and set safe defaults."""
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    if request.path.startswith("/static/") and request.args.get("v") and response.status_code == 200:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    kind = response.mimetype or ""
    if (response.status_code == 200 and "gzip" in request.headers.get("Accept-Encoding", "")
            and (kind.startswith("text/") or kind in ("application/json", "application/javascript", "application/xml"))
            and "Content-Encoding" not in response.headers and "Content-Range" not in response.headers
            and (response.content_length or 0) < 3_000_000):
        response.direct_passthrough = False
        data = response.get_data()
        if len(data) > 1000:
            response.set_data(gzip.compress(data, 6))
            response.headers["Content-Encoding"] = "gzip"
            response.headers.add("Vary", "Accept-Encoding")
            response.headers.pop("ETag", None)
    return response


with cloud_db.startup_lock():
    initialize_database()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5001"))
    app.run(host="0.0.0.0", port=port, debug=False)
