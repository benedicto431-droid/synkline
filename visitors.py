"""Visitor tracking and the admin's view of each visitor's journey."""
from __future__ import annotations

import hashlib
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, Callable
from urllib.parse import urlparse

from flask import Blueprint, current_app, jsonify, request

from admin_routes import device_name, log_activity

KEEP_DAYS = 90
ACTIONS = {"search", "cart", "whatsapp", "order"}
BOTS = re.compile(r"bot\b|bot/|crawl|spider|slurp|facebookexternalhit|headlesschrome-lighthouse|preview", re.I)


def init_visitor_columns(db) -> None:
    columns = {r["name"] for r in db.execute("PRAGMA table_info(page_visits)").fetchall()}
    for column, default in (("kind", "view"), ("detail", ""), ("browser", ""), ("os", ""),
                            ("model", ""), ("screen", ""), ("language", ""), ("ip", "")):
        if column not in columns:
            db.execute(f"ALTER TABLE page_visits ADD COLUMN {column} TEXT NOT NULL DEFAULT '{default}'")
    db.execute("CREATE INDEX IF NOT EXISTS page_visits_visitor ON page_visits (visitor_hash)")


def parse_agent(ua: str) -> tuple[str, str, str]:
    """(browser, operating system, device model) as far as the browser tells us."""
    browser = "Other"
    for pattern, name in ((r"FBAN|FBAV", "Facebook app"), (r"Instagram", "Instagram app"),
                          (r"musical_ly|BytedanceWebview|TikTok", "TikTok app"), (r"WhatsApp", "WhatsApp"),
                          (r"Opera Mini", "Opera Mini"), (r"OPR/|Opera", "Opera"), (r"Edg(e|A|iOS)?/", "Edge"),
                          (r"SamsungBrowser", "Samsung Internet"), (r"Firefox|FxiOS", "Firefox"),
                          (r"Chrome|CriOS", "Chrome"), (r"Safari", "Safari")):
        if re.search(pattern, ua):
            browser = name
            break
    system, model = "Other", ""
    if m := re.search(r"(iPhone|iPad).*?OS (\d+)", ua):
        system, model = f"iOS {m[2]}", m[1]
    elif m := re.search(r"Android (\d+)(?:[\d.]*); ([^;)]+)", ua):
        system = f"Android {m[1]}"
        model = m[2].split(" Build")[0].strip()
        if model in ("K", "wv"):  # newer browsers hide the model
            model = ""
    elif "Android" in ua:
        system = "Android"
    elif "Windows" in ua:
        system = "Windows"
    elif "CrOS" in ua:
        system = "ChromeOS"
    elif "Mac OS X" in ua:
        system = "macOS"
    elif "Linux" in ua:
        system = "Linux"
    return browser, system, model


def mask_ip(ip: str) -> str:
    """Drop the end of the address so it no longer points to one connection."""
    if "." in ip and ":" not in ip:
        return ".".join(ip.split(".")[:3]) + ".x"
    return ":".join(ip.split(":")[:3]) + ":…" if ip else ""


def _source(referrer: str) -> str:
    host = urlparse(referrer).netloc if referrer else ""
    return host if host and host != request.host else ""


def create_visitor_blueprint(get_db: Callable, require_admin: Callable, signed_in: Callable) -> Blueprint:
    bp = Blueprint("visitors", __name__)

    @bp.post("/api/track")
    def track() -> Any:
        payload = request.get_json(silent=True) or {}
        visitor_id = str(payload.get("visitorId", "")).strip()
        path = str(payload.get("path", "")).split("?", 1)[0].strip()[:100]
        kind = str(payload.get("kind") or "view")
        if (not 16 <= len(visitor_id) <= 80 or not path.startswith("/") or path.startswith("//")
                or kind not in ACTIONS | {"view"}):
            return jsonify({"error": "Invalid anonymous visit data."}), 400
        ua = request.headers.get("User-Agent", "")[:400]
        if signed_in() or BOTS.search(ua):  # not the admin, not search engines
            return jsonify({"ok": True})
        visitor = hashlib.sha256(f"{current_app.secret_key}:{visitor_id}".encode()).hexdigest()
        detail = str(payload.get("detail", "")).strip()[:120]
        screen = str(payload.get("screen", ""))[:12]
        now = datetime.now(timezone.utc)
        browser, system, model = parse_agent(ua)
        with get_db() as db:
            db.execute("DELETE FROM page_visits WHERE visited_at < ?",
                       ((now - timedelta(days=KEEP_DAYS)).isoformat(),))
            if kind == "order":  # only link an order that was just placed, once
                recent = db.execute("SELECT 1 FROM orders WHERE reference=? AND created_at > ?",
                                    (detail, (now - timedelta(minutes=10)).isoformat())).fetchone()
                linked = db.execute("SELECT 1 FROM page_visits WHERE kind='order' AND detail=?", (detail,)).fetchone()
                if not recent or linked:
                    return jsonify({"ok": True})
            db.execute(
                "INSERT INTO page_visits (visitor_hash, path, visited_at, device, referrer, kind, detail, "
                "browser, os, model, screen, language, ip) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (visitor, path, now.isoformat(), device_name(ua), str(payload.get("referrer", ""))[:300],
                 kind, detail, browser, system, model,
                 screen if re.fullmatch(r"\d{2,5}x\d{2,5}", screen) else "",
                 str(payload.get("language", ""))[:12], mask_ip(request.remote_addr or "")))
        return jsonify({"ok": True})

    def summaries(db, rows) -> list[dict[str, Any]]:
        """rows must be oldest first."""
        customers = {r["reference"]: dict(r) for r in db.execute("SELECT reference,name,phone,email FROM orders")}
        people: dict[str, dict[str, Any]] = {}
        for r in rows:
            at = datetime.fromisoformat(r["visited_at"])
            p = people.get(r["visitor_hash"])
            if not p:
                p = people[r["visitor_hash"]] = {
                    "id": r["visitor_hash"], "firstSeen": r["visited_at"], "visits": 1, "views": 0,
                    "actions": 0, "source": "", "customer": None, "orders": [], "_last": at}
            elif at - p["_last"] > timedelta(minutes=30):
                p["visits"] += 1
            p["_last"] = at
            p["lastSeen"] = r["visited_at"]
            p["lastPage"] = r["path"]
            for key in ("device", "browser", "os", "model", "screen", "language", "ip"):
                p[key] = r[key] or p.get(key, "")
            p["source"] = p["source"] or _source(r["referrer"])
            p["views" if r["kind"] == "view" else "actions"] += 1
            if r["kind"] == "order" and r["detail"] in customers:
                p["customer"] = customers[r["detail"]]
                p["orders"].append(r["detail"])
        online = datetime.now(timezone.utc) - timedelta(minutes=5)
        result = sorted(people.values(), key=lambda p: p["_last"], reverse=True)
        for p in result:
            p["online"] = p.pop("_last") > online
        return result

    def names_for(db) -> dict[str, str]:
        return {r["id"]: r["name"] for r in db.execute("SELECT id,name FROM products")}

    def page_title(path: str, products: dict[str, str]) -> str:
        fixed = {"/": "Home page", "/checkout": "Checkout", "/compare": "Compare", "/about": "About",
                 "/contact": "Contact", "/privacy": "Privacy policy", "/terms": "Delivery and warranty",
                 "/guides": "Buying guides"}
        if path in fixed:
            return fixed[path]
        section, _, rest = path.lstrip("/").partition("/")
        if section == "product":
            return products.get(rest, "Removed product")
        label = {"brand": "Brand", "category": "Category", "guides": "Guide"}.get(section)
        return f"{label}: {rest.replace('-', ' ')}" if label and rest else path

    @bp.get("/api/admin/visitors")
    @require_admin
    def visitors() -> Any:
        try:
            days = max(1, min(int(request.args.get("days", 30)), KEEP_DAYS))
        except ValueError:
            days = 30
        since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        with get_db() as db:
            people = summaries(db, db.execute(
                "SELECT * FROM page_visits WHERE visited_at >= ? ORDER BY id", (since,)).fetchall())
            products = names_for(db)
            searches = db.execute(
                "SELECT lower(detail) AS name, COUNT(*) AS value FROM page_visits WHERE kind='search' "
                "AND visited_at >= ? GROUP BY lower(detail) ORDER BY value DESC LIMIT 10", (since,)).fetchall()
            clicks = db.execute(
                "SELECT kind, COUNT(*) AS c FROM page_visits WHERE visited_at >= ? GROUP BY kind", (since,)).fetchall()
        for p in people:
            p["lastPage"] = page_title(p["lastPage"], products)
        top = lambda key: [{"name": n, "value": c} for n, c in
                           Counter(p[key] or "Unknown" for p in people).most_common(8)]
        totals = {r["kind"]: r["c"] for r in clicks}
        return jsonify({
            "total": len(people), "online": sum(p["online"] for p in people),
            "returning": sum(p["visits"] > 1 for p in people),
            "cartAdds": totals.get("cart", 0), "whatsappClicks": totals.get("whatsapp", 0),
            "browsers": top("browser"), "systems": top("os"), "searches": [dict(r) for r in searches],
            "visitors": people[:300],
        })

    @bp.get("/api/admin/visitors/<visitor>")
    @require_admin
    def journey(visitor: str) -> Any:
        with get_db() as db:
            rows = db.execute("SELECT * FROM page_visits WHERE visitor_hash=? ORDER BY id", (visitor,)).fetchall()
            if not rows:
                return jsonify({"error": "Visitor not found."}), 404
            person = summaries(db, rows)[0]
            products = names_for(db)
        person["events"] = [{"at": r["visited_at"], "kind": r["kind"], "path": r["path"],
                             "page": page_title(r["path"], products), "detail": r["detail"]} for r in rows[-500:]]
        return jsonify(person)

    @bp.delete("/api/admin/visitors/<visitor>")
    @require_admin
    def forget(visitor: str) -> Any:
        with get_db() as db:
            db.execute("DELETE FROM page_visits WHERE visitor_hash=?", (visitor,))
        log_activity(get_db, f"Deleted the history of visitor {visitor[:8]}")
        return "", 204

    return bp
