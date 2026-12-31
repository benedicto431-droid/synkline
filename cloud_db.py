"""Keeps the data in a PostgreSQL database (such as free Neon), so redeploys no longer erase it.

It behaves like the small part of Python's sqlite3 that this site uses, so the rest of the code is unchanged.
Switched on by setting DATABASE_URL. Without it the local SQLite file is used as before.
Everything is kept in its own "store" schema, so other tables in the database are never touched.
"""
from __future__ import annotations

import contextlib
import os
import re
import sqlite3
import threading
import time
from typing import Any

URL = os.environ.get("DATABASE_URL", "").strip()
ENABLED = URL.startswith(("postgres://", "postgresql://"))
if URL and not ENABLED:
    # Stop here rather than quietly saving to a disk that gets erased.
    raise RuntimeError("DATABASE_URL must start with postgresql://")
if ENABLED:
    import psycopg
    # Neon's "-pooler" address forgets per-connection settings, so use the direct one.
    URL = re.sub(r"(@[^/?]+?)-pooler(\.)", r"\1\2", URL)

SCHEMA = "store"
_idle: list[tuple[Any, float]] = []
_guard = threading.Lock()


def _open() -> Any:
    raw = psycopg.connect(URL, autocommit=True, connect_timeout=20, prepare_threshold=None)
    if not raw.execute("SELECT 1 FROM pg_namespace WHERE nspname = 'store'").fetchall():
        raw.execute("CREATE SCHEMA IF NOT EXISTS store")
    raw.execute("SET search_path TO store")
    return raw


def _take() -> Any:
    while True:
        with _guard:
            if not _idle:
                break
            raw, since = _idle.pop()
        if time.time() - since < 30:
            return raw
        try:  # Neon sleeps when unused, which drops old connections
            raw.execute("SELECT 1")
            return raw
        except psycopg.Error:
            raw.close()
    return _open()


def _give(raw: Any) -> None:
    if raw.closed:
        return
    with _guard:
        if len(_idle) < 4:
            _idle.append((raw, time.time()))
            return
    raw.close()


def translate(sql: str) -> str:
    """Turn the SQLite wording used in this site into PostgreSQL wording."""
    table = re.match(r"\s*PRAGMA table_info\((\w+)\)", sql)
    if table:
        return ("SELECT column_name AS name FROM information_schema.columns "
                f"WHERE table_schema = 'store' AND table_name = '{table.group(1)}'")
    if re.match(r"\s*(CREATE|ALTER) TABLE", sql):
        sql = sql.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "SERIAL PRIMARY KEY")
        sql = re.sub(r"\bREAL\b", "DOUBLE PRECISION", sql)
        sql = re.sub(r"\bBLOB\b", "BYTEA", sql)
        sql = sql.replace(" COLLATE NOCASE", "")
    if re.match(r"\s*INSERT OR IGNORE", sql):
        sql = sql.replace("INSERT OR IGNORE", "INSERT", 1) + " ON CONFLICT DO NOTHING"
    sql = sql.replace("MAX(0, ", "GREATEST(0, ")
    return sql.replace("%", "%%").replace("?", "%s")


def _value(value: Any) -> Any:
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, str):
        return value.replace("\x00", "")  # PostgreSQL does not accept this character
    return value


class Row:
    def __init__(self, names: list[str], values: list[Any]) -> None:
        self._names, self._values = names, values

    def __getitem__(self, key: Any) -> Any:
        return self._values[key if isinstance(key, int) else self._names.index(key)]

    def keys(self) -> list[str]:
        return list(self._names)

    def __iter__(self):
        return iter(self._values)

    def __len__(self) -> int:
        return len(self._values)


class Cursor:
    def __init__(self, names: list[str] | None = None, rows: list | None = None, rowcount: int = -1) -> None:
        self._rows = [Row(names or [], [bytes(v) if isinstance(v, memoryview) else v for v in row])
                      for row in rows or []]
        self.rowcount = rowcount

    def fetchone(self) -> Row | None:
        return self._rows.pop(0) if self._rows else None

    def fetchall(self) -> list[Row]:
        rows, self._rows = self._rows, []
        return rows

    def __iter__(self):
        return iter(self.fetchall())


class Connection:
    def __init__(self) -> None:
        self._raw: Any = None  # held only while a transaction is open

    def _run(self, raw: Any, sql: str, params: Any) -> Cursor:
        result = raw.execute(sql, [_value(p) for p in params])
        if result.description is None:
            return Cursor(rowcount=result.rowcount)
        return Cursor([c.name for c in result.description], result.fetchall(), result.rowcount)

    def execute(self, sql: str, params: Any = ()) -> Cursor:
        if sql.lstrip().startswith("PRAGMA foreign_keys"):
            return Cursor()
        raw = self._raw
        try:
            if raw is None:
                raw = _take()
            if sql.lstrip().startswith("BEGIN"):
                raw.execute("BEGIN")
                self._raw = raw
                raw.execute("SELECT pg_advisory_xact_lock(1)")  # one order change at a time, as before
                return Cursor()
            cursor = self._run(raw, translate(sql), params)
            if "CREATE TABLE IF NOT EXISTS categories" in sql:
                raw.execute("CREATE UNIQUE INDEX IF NOT EXISTS categories_name ON categories (LOWER(name))")
            return cursor
        except psycopg.IntegrityError as exc:
            raise sqlite3.IntegrityError(str(exc)) from exc
        except psycopg.Error as exc:
            raise sqlite3.OperationalError(str(exc)) from exc
        finally:
            if self._raw is None and raw is not None:
                _give(raw)

    def _finish(self, verb: str) -> None:
        raw, self._raw = self._raw, None
        if raw is None:
            return
        try:
            raw.execute(verb)
        except psycopg.Error as exc:
            raw.close()
            raise sqlite3.OperationalError(str(exc)) from exc
        _give(raw)

    def commit(self) -> None:
        self._finish("COMMIT")

    def rollback(self) -> None:
        self._finish("ROLLBACK")

    def close(self) -> None:
        self.rollback()

    def backup(self, target: sqlite3.Connection) -> None:
        """Copy every table into a local SQLite file, for the admin's Download backup button."""
        tables = [r[0] for r in self.execute(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = 'store'").fetchall()]
        for table in tables:
            names = [r[0] for r in self.execute(
                "SELECT column_name FROM information_schema.columns WHERE table_schema = 'store' "
                "AND table_name = ? ORDER BY ordinal_position", (table,)).fetchall()]
            target.execute(f'CREATE TABLE "{table}" ({", ".join(f"{chr(34)}{n}{chr(34)}" for n in names)})')
            offset, size = 0, 4 if table == "stored_files" else 500  # photos are large, so a few at a time
            while True:
                rows = self.execute(f'SELECT * FROM "{table}" ORDER BY 1, 2 LIMIT ? OFFSET ?', (size, offset)).fetchall()
                for row in rows:
                    if table == "store_settings" and row["key"] == "secretKey":
                        continue
                    target.execute(f'INSERT INTO "{table}" VALUES ({",".join("?" * len(row))})', tuple(row))
                if len(rows) < size:
                    break
                offset += size
        target.commit()

    def __enter__(self) -> "Connection":
        return self

    def __exit__(self, kind: Any, *_: Any) -> None:
        if kind:
            self.rollback()
        else:
            self.commit()


@contextlib.contextmanager
def startup_lock():
    """Stops two server processes creating the same tables at the same moment."""
    if not ENABLED:
        yield
        return
    raw = psycopg.connect(URL, autocommit=True, connect_timeout=20)
    try:
        raw.execute("SELECT pg_advisory_lock(2)")
        yield
    finally:
        raw.close()


def secret_key() -> str:
    """A login and receipt key that survives restarts."""
    with startup_lock():
        db = Connection()
        db.execute("CREATE TABLE IF NOT EXISTS store_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        db.execute("INSERT OR IGNORE INTO store_settings (key, value) VALUES ('secretKey', ?)", (os.urandom(32).hex(),))
        return db.execute("SELECT value FROM store_settings WHERE key = 'secretKey'").fetchone()["value"]


# ---------- photos and videos ----------
CHUNK = 256 * 1024


def shrink_image(stream: Any) -> bytes:
    """Phone photos are several MB. Store a sharp 1600px copy instead."""
    import io

    from PIL import Image, ImageOps
    picture = ImageOps.exif_transpose(Image.open(stream))
    picture = picture.convert("RGBA" if picture.mode in ("RGBA", "LA", "P") else "RGB")
    picture.thumbnail((1600, 1600))
    out = io.BytesIO()
    picture.save(out, "WEBP", quality=82)
    return out.getvalue()


def save_file(name: str, data: bytes) -> None:
    db = Connection()
    db.execute("CREATE TABLE IF NOT EXISTS stored_files (name TEXT NOT NULL, part INTEGER NOT NULL, "
               "data BLOB NOT NULL, PRIMARY KEY (name, part))")
    try:
        for part, start in enumerate(range(0, len(data), CHUNK)):
            db.execute("INSERT INTO stored_files (name, part, data) VALUES (?,?,?)",
                       (name, part, data[start:start + CHUNK]))
    except sqlite3.Error:
        delete_file(name)  # never keep half a file
        raise


def load_file(name: str) -> bytes | None:
    db = Connection()
    try:
        parts = db.execute("SELECT COUNT(*) FROM stored_files WHERE name=?", (name,)).fetchone()[0]
        data = b"".join(db.execute("SELECT data FROM stored_files WHERE name=? AND part=?", (name, part))
                        .fetchone()[0] for part in range(parts))
    except sqlite3.OperationalError as exc:
        if "does not exist" in str(exc) or "no such table" in str(exc):
            return None
        raise
    return data or None


def delete_file(name: str) -> None:
    try:
        Connection().execute("DELETE FROM stored_files WHERE name=?", (name,))
    except sqlite3.OperationalError:
        pass
