"""Order tracking and buyer reviews."""
from __future__ import annotations

import json
import re
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any, Callable

from flask import Blueprint, jsonify, render_template, request
from markupsafe import Markup

from admin_routes import delivery_rates, get_site, log_activity

_TRIES: dict[str, deque] = defaultdict(deque)


def init_extras(db) -> None:
    for table, columns in (
        ("products", (("item_condition", "TEXT NOT NULL DEFAULT ''"), ("warranty", "TEXT NOT NULL DEFAULT ''"),
                      ("condition_note", "TEXT NOT NULL DEFAULT ''"))),
        ("orders", (("county", "TEXT NOT NULL DEFAULT ''"), ("delivery_fee", "REAL NOT NULL DEFAULT 0"))),
    ):
        have = {r["name"] for r in db.execute(f"PRAGMA table_info({table})").fetchall()}
        for column, kind in columns:
            if column not in have:
                db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
    db.execute("""CREATE TABLE IF NOT EXISTS reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT NOT NULL, order_ref TEXT NOT NULL,
        name TEXT NOT NULL, rating INTEGER NOT NULL, text TEXT NOT NULL,
        approved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
        UNIQUE(order_ref, product_id))""")


def approved_reviews(db, product_id: str) -> list[dict[str, Any]]:
    return [{"name": r["name"], "rating": r["rating"], "text": r["text"], "date": r["created_at"][:10]}
            for r in db.execute("SELECT * FROM reviews WHERE product_id=? AND approved=1 ORDER BY id DESC LIMIT 50",
                                (product_id,)).fetchall()]


def _digits(value: str) -> str:
    return re.sub(r"\D", "", value)[-9:]


def _phones(order) -> set:
    return {_digits(order["phone"] or ""), _digits(order["tracking_phone"] or "")} - {""}


def _too_many() -> bool:
    """Stops anyone guessing order references: 30 tries in 10 minutes per address."""
    address = request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[-1].strip()
    tries, now = _TRIES[address], time.time()
    while tries and now - tries[0] > 600:
        tries.popleft()
    tries.append(now)
    return len(tries) > 30


def create_extras_blueprint(get_db: Callable, require_admin: Callable) -> Blueprint:
    bp = Blueprint("extras", __name__)

    def find_order(db, payload) -> Any:
        """The order only if the reference and one of its phone numbers both match."""
        reference = str(payload.get("reference", "")).strip().upper()
        phone = _digits(str(payload.get("phone", "")))
        order = db.execute("SELECT * FROM orders WHERE reference=?", (reference,)).fetchone()
        return order if order and len(phone) == 9 and phone in _phones(order) else None

    def orders_for_phone(db, value: str) -> list:
        """The newest five orders placed with, or set to be tracked by, this phone number."""
        phone = _digits(value)
        if len(phone) != 9:
            return []
        rows = db.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()
        return [r for r in rows if phone in _phones(r)][:5]

    @bp.get("/track")
    def track_page() -> Any:
        with get_db() as db:
            site = get_site(db)
            brands = db.execute("SELECT name, slug FROM brands WHERE active=1 ORDER BY sort_order, name").fetchall()
        body = Markup(
            '<p>Enter the order reference from your order confirmation (it starts with SK-) and the phone '
            'number you ordered with.</p>'
            '<form id="track-form" class="ppk-track">'
            '<label class="ppk-label">Order reference<input class="ppk-field" name="reference" required placeholder="SK-XXXXXXXXXXXX" autocapitalize="characters"></label>'
            '<label class="ppk-label">Phone number<input class="ppk-field" name="phone" required inputmode="tel" placeholder="07xx xxx xxx"></label>'
            '<button class="ppk-btn ppk-btn-primary">Check my order</button></form>'
            '<div id="track-result" aria-live="polite"></div>')
        return render_template("page.html", site=site, path="/track", title="Track your order", body=body,
                               description="Check the status of your laptop order.", schema=[], brands=brands,
                               base_url=request.url_root.rstrip("/"), version="2", robots="noindex",
                               script="/static/js/order-track.js?v=2")

    def describe(db, order, site) -> dict:
        saved = {}
        for item in json.loads(order["items_json"]):
            row = db.execute("SELECT images_json, warranty, price FROM products WHERE id=?",
                             (item["productId"],)).fetchone()
            if row:
                saved[item["productId"]] = row
        done = {r["product_id"] for r in db.execute(
            "SELECT product_id FROM reviews WHERE order_ref=?", (order["reference"],)).fetchall()}
        items = [{"productId": i["productId"], "name": i.get("name") or "Laptop", "quantity": i["quantity"],
                  "reviewed": i["productId"] in done,
                  "unitPrice": i.get("unitPrice"),
                  "image": next(iter(json.loads(saved[i["productId"]]["images_json"])), "") if i["productId"] in saved else "",
                  "warranty": saved[i["productId"]]["warranty"] if i["productId"] in saved else ""} for i in json.loads(order["items_json"])]
        return {"reference": order["reference"], "status": order["status"],
                "paymentStatus": order["payment_status"], "total": order["total"],
                "county": order["county"], "createdAt": order["created_at"], "items": items,
                "paymentMethod": order["payment_method"], "deliveryFee": order["delivery_fee"],
                "amountPaid": order["total"] if order["payment_status"] == "paid" else 0,
                "deliveryTime": next((r["time"] for r in delivery_rates(site) if r["county"] == order["county"]), ""),
                "whatsapp": site["whatsapp"]}

    @bp.post("/api/order-status")
    def order_status() -> Any:
        if _too_many():
            return jsonify({"error": "Too many tries. Please wait 10 minutes."}), 429
        payload = request.get_json(silent=True) or {}
        reference = str(payload.get("reference", "")).strip().upper()
        with get_db() as db:
            site = get_site(db)
            if not reference:
                found = orders_for_phone(db, str(payload.get("phone", "")))
                if not found:
                    return jsonify({"error": "No order matches that phone number. Check it, or use your order reference."}), 404
                orders = [describe(db, order, site) for order in found]
                for order in orders:
                    # A phone number is easy to know, so keep the full reference (and so the receipt,
                    # which has the customer's name and address) out of phone searches.
                    order["reference"] = f"SK-••••{order['reference'][-4:]}"
                    order["masked"] = True
                return jsonify({"orders": orders})
            if payload.get("phone"):
                order = find_order(db, payload)
            else:
                order = db.execute("SELECT * FROM orders WHERE reference=?", (reference,)).fetchone()
            if not order:
                return jsonify({"error": "No order matches those details. Check the reference and try again."}), 404
            return jsonify(describe(db, order, site))

    @bp.post("/api/reviews")
    def add_review() -> Any:
        if _too_many():
            return jsonify({"error": "Too many tries. Please wait 10 minutes."}), 429
        payload = request.get_json(silent=True) or {}
        name = str(payload.get("name", "")).strip()[:60]
        text = str(payload.get("text", "")).strip()[:800]
        product_id = str(payload.get("productId", ""))
        try:
            rating = int(payload.get("rating"))
        except (TypeError, ValueError):
            rating = 0
        if not name or len(text) < 10 or rating not in range(1, 6):
            return jsonify({"error": "Add your name, a rating and at least 10 characters."}), 400
        with get_db() as db:
            order = find_order(db, payload)
            if not order or order["status"] != "delivered" or product_id not in {
                    i["productId"] for i in json.loads(order["items_json"])}:
                return jsonify({"error": "Only delivered orders can be reviewed."}), 403
            added = db.execute(
                "INSERT OR IGNORE INTO reviews (product_id, order_ref, name, rating, text, created_at) "
                "VALUES (?,?,?,?,?,?)", (product_id, order["reference"], name, rating, text,
                                         datetime.now(timezone.utc).isoformat())).rowcount
        if not added:
            return jsonify({"error": "You have already reviewed this laptop."}), 409
        return jsonify({"ok": True}), 201

    @bp.get("/api/products/<product_id>/reviews")
    def product_reviews(product_id: str) -> Any:
        with get_db() as db:
            return jsonify(approved_reviews(db, product_id))

    @bp.get("/api/admin/reviews")
    @require_admin
    def admin_reviews() -> Any:
        with get_db() as db:
            rows = db.execute("SELECT r.*, p.name AS product FROM reviews r LEFT JOIN products p "
                              "ON p.id = r.product_id ORDER BY r.approved, r.id DESC").fetchall()
        return jsonify([dict(r) for r in rows])

    @bp.patch("/api/admin/reviews/<int:review_id>")
    @require_admin
    def moderate(review_id: int) -> Any:
        approved = int(bool((request.get_json(silent=True) or {}).get("approved")))
        with get_db() as db:
            db.execute("UPDATE reviews SET approved=? WHERE id=?", (approved, review_id))
        log_activity(get_db, f"Review {review_id} {'published' if approved else 'hidden'}")
        return jsonify({"ok": True})

    @bp.delete("/api/admin/reviews/<int:review_id>")
    @require_admin
    def remove(review_id: int) -> Any:
        with get_db() as db:
            db.execute("DELETE FROM reviews WHERE id=?", (review_id,))
        log_activity(get_db, f"Deleted review {review_id}")
        return "", 204

    return bp
