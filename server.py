#!/usr/bin/env python3
"""KhataFlow's dependency-free prototype API and static file server.

Amounts are integer paise. The API intentionally accepts a small, explicit
transaction schema; voice recognition and draft review happen in the browser.
"""
from datetime import date, datetime, timedelta, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import os
import sqlite3
import intelligence
import analytics
from urllib.parse import urlsplit, parse_qs

ROOT = Path(__file__).resolve().parent
# Load only the optional provider secret, without overriding deployment settings.
env_file = ROOT / '.env'
if env_file.is_file():
    for line in env_file.read_text().splitlines():
        if line.startswith('INCEPTION_API_KEY='):
            os.environ.setdefault('INCEPTION_API_KEY', line.split('=', 1)[1].strip())
DATA_DIR = Path(os.environ.get("DATA_DIR", str(ROOT / "data")))
DB_PATH = DATA_DIR / "ledger.sqlite3"
MAX_AMOUNT = 100_000_000_000  # 100 crore rupees in paise
MAX_BODY = 16_384
IST = timezone(timedelta(hours=5, minutes=30))


class InputError(ValueError):
    pass


class ClosingConnection(sqlite3.Connection):
    """Preserve SQLite transaction semantics and close on context exit."""
    def __exit__(self, exc_type, exc_value, traceback):
        try:
            return super().__exit__(exc_type, exc_value, traceback)
        finally:
            self.close()


def connect():
    connection = sqlite3.connect(DB_PATH, timeout=10, factory=ClosingConnection)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with connect() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS customers (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL COLLATE NOCASE UNIQUE
        );
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS stock (
            id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
            unit TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity >= 0),
            threshold INTEGER NOT NULL CHECK(threshold >= 0),
            target INTEGER NOT NULL CHECK(target >= 0), updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY,
            idempotency_key TEXT NOT NULL UNIQUE,
            request_json TEXT NOT NULL,
            customer_id INTEGER NOT NULL REFERENCES customers(id),
            type TEXT NOT NULL CHECK(type IN ('sale', 'payment')),
            sale_paise INTEGER NOT NULL CHECK(sale_paise >= 0),
            paid_paise INTEGER NOT NULL CHECK(paid_paise >= 0),
            due_date TEXT,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS transaction_items (
            transaction_id INTEGER NOT NULL REFERENCES transactions(id),
            stock_id INTEGER NOT NULL REFERENCES stock(id),
            name TEXT NOT NULL, unit TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0),
            PRIMARY KEY(transaction_id, stock_id)
        );
        """)
        if 'occurred_on' not in [r['name'] for r in db.execute('PRAGMA table_info(transactions)')]:
            db.execute("ALTER TABLE transactions ADD COLUMN occurred_on TEXT")
        first_start = not db.execute("SELECT 1 FROM settings WHERE key='initialized'").fetchone()
        if first_start and os.environ.get('DEMO_DATA', '1') == '1' and db.execute("SELECT COUNT(*) FROM customers").fetchone()[0] == 0:
            db.executemany("INSERT INTO customers(name) VALUES (?)", [
                ("Ramesh Sharma",), ("Meena Gupta",), ("Suresh Kumar",)
            ])
            now = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
            yesterday = (datetime.now(IST).date() - timedelta(days=1)).isoformat()
            next_week = (datetime.now(IST).date() + timedelta(days=7)).isoformat()
            db.executemany("""INSERT INTO transactions
                (idempotency_key, request_json, customer_id, type, sale_paise,
                 paid_paise, due_date, note, created_at)
                VALUES (?, ?, ?, 'sale', ?, ?, ?, ?, ?)""", [
                ("seed-meena", "{}", 2, 950000, 200000, yesterday,
                 "Seed example: payment due", now),
                ("seed-suresh", "{}", 3, 600000, 150000, next_week,
                 "Seed example: wholesale order", now),
            ])
        if first_start:
            db.execute("INSERT INTO settings(key,value) VALUES('initialized','1')")


def state(db):
    customers = [dict(row) for row in db.execute("""
        SELECT c.id, c.name,
               COALESCE(SUM(t.sale_paise - t.paid_paise), 0) AS outstanding_paise
        FROM customers c LEFT JOIN transactions t ON t.customer_id = c.id
        GROUP BY c.id ORDER BY c.name COLLATE NOCASE
    """)]
    transactions = [dict(row) for row in db.execute("""
        SELECT t.id, t.customer_id, c.name AS customer_name, t.type,
               t.sale_paise, t.paid_paise, t.due_date, t.note, t.created_at, t.occurred_on
        FROM transactions t JOIN customers c ON c.id = t.customer_id
        ORDER BY t.id DESC LIMIT 100
    """)]
    # Calculate the merchant's day in India, regardless of container timezone.
    today = db.execute("""SELECT COALESCE(SUM(paid_paise), 0) FROM transactions
        WHERE COALESCE(occurred_on,date(created_at, '+05:30')) = date('now', '+05:30')""").fetchone()[0]
    demo_data = bool(db.execute("SELECT 1 FROM transactions WHERE idempotency_key LIKE 'seed-%' LIMIT 1").fetchone())
    return {"customers": customers, "transactions": transactions, "demo_data": demo_data,
            "total_outstanding_paise": sum(c["outstanding_paise"] for c in customers),
            "today_collections_paise": today}


def paise(value, field):
    if type(value) is not int or not 0 <= value <= MAX_AMOUNT:
        raise InputError(f"{field} must be a non-negative integer in paise, within the supported range.")
    return value


def parse_transaction(data):
    if not isinstance(data, dict):
        raise InputError("Request must be a JSON object.")
    allowed = {"idempotency_key", "type", "customer_id", "customer_name", "sale_paise", "paid_paise", "due_date", "note", "occurred_on", "items"}
    if set(data) - allowed:
        raise InputError("Unexpected fields: " + ", ".join(sorted(set(data) - allowed)))
    key = data.get("idempotency_key")
    if not isinstance(key, str) or not 1 <= len(key.strip()) <= 120:
        raise InputError("idempotency_key must be a non-empty string, up to 120 characters.")
    kind = data.get("type")
    if kind not in ("sale", "payment"):
        raise InputError("type must be sale or payment.")
    customer_id = data.get("customer_id")
    name = data.get("customer_name")
    if (customer_id is None) == (name is None):
        raise InputError("Provide either customer_id or customer_name.")
    if customer_id is not None and (type(customer_id) is not int or customer_id <= 0):
        raise InputError("customer_id must be a positive integer.")
    if name is not None:
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 100:
            raise InputError("customer_name must be a non-empty string, up to 100 characters.")
        name = " ".join(name.split())
    sale = paise(data.get("sale_paise", 0), "sale_paise")
    paid = paise(data.get("paid_paise", 0), "paid_paise")
    if kind == "sale" and sale <= 0:
        raise InputError("A sale must be greater than zero.")
    if kind == "sale" and paid > sale:
        raise InputError("The payment received on a sale cannot exceed that sale.")
    if kind == "payment" and (sale != 0 or paid <= 0):
        raise InputError("A payment needs a positive paid_paise and zero sale_paise.")
    due = data.get("due_date")
    if due is not None:
        if not isinstance(due, str):
            raise InputError("due_date must be YYYY-MM-DD or null.")
        try:
            if date.fromisoformat(due).isoformat() != due:
                raise ValueError()
        except ValueError:
            raise InputError("due_date must be a valid YYYY-MM-DD date.") from None
        if kind == "payment":
            raise InputError("A payment cannot have a due date.")
    occurred_on = data.get('occurred_on')
    if occurred_on is None:
        occurred_on = datetime.now(IST).date().isoformat()
    try:
        if not isinstance(occurred_on, str) or date.fromisoformat(occurred_on).isoformat() != occurred_on:
            raise ValueError()
    except ValueError:
        raise InputError('occurred_on must be a valid YYYY-MM-DD date.') from None
    note = data.get("note", "")
    if not isinstance(note, str) or len(note) > 500:
        raise InputError("note must be a string of at most 500 characters.")
    items = data.get('items', [])
    if not isinstance(items, list) or len(items) > 50:
        raise InputError('Items must be a list of up to 50 stock entries.')
    if items and kind != 'sale':
        raise InputError('Only sales can reduce stock.')
    seen = set()
    for entry in items:
        if not isinstance(entry, dict) or set(entry) != {'stock_id', 'quantity'}:
            raise InputError('Each item needs a stock ID and quantity.')
        stock_id, quantity = entry['stock_id'], entry['quantity']
        if type(stock_id) is not int or stock_id <= 0 or type(quantity) is not int or not 0 < quantity <= 1000000:
            raise InputError('Stock ID and quantity must be positive whole numbers.')
        if stock_id in seen:
            raise InputError('Combine quantities for duplicate stock items.')
        seen.add(stock_id)
    items = sorted(items, key=lambda x: x['stock_id'])
    return {"items": items, "idempotency_key": key.strip(), "type": kind, "customer_id": customer_id,
            "customer_name": name, "sale_paise": sale, "paid_paise": paid,
            "due_date": due, "occurred_on": occurred_on, "note": note.strip()}


def record_transaction(payload):
    item = parse_transaction(payload)
    # An omitted date is determined at first submission. Retrying the same
    # request after midnight must not become a different transaction.
    request_item = dict(item)
    if 'items' not in payload:
        request_item.pop('items')
    if payload.get('occurred_on') is None:
        request_item['occurred_on'] = None
    request_json = json.dumps(request_item, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    db = connect()
    try:
        db.execute("BEGIN IMMEDIATE")
        prior = db.execute("SELECT id, request_json FROM transactions WHERE idempotency_key = ?", (item["idempotency_key"],)).fetchone()
        if prior:
            if prior["request_json"] != request_json:
                raise InputError("This idempotency key has already been used for a different transaction.")
            db.commit()
            return {"transaction_id": prior["id"], "duplicate": True, "state": state(db)}
        customer_id = item["customer_id"]
        if customer_id is None:
            existing = db.execute("SELECT id FROM customers WHERE name = ? COLLATE NOCASE", (item["customer_name"],)).fetchone()
            if existing:
                customer_id = existing["id"]
            else:
                if item["type"] == "payment":
                    raise InputError("Cannot record a payment for an unknown customer.")
                customer_id = db.execute("INSERT INTO customers(name) VALUES (?)", (item["customer_name"],)).lastrowid
        elif not db.execute("SELECT 1 FROM customers WHERE id = ?", (customer_id,)).fetchone():
            raise InputError("Customer not found.")
        if item["type"] == "payment":
            outstanding = db.execute("SELECT COALESCE(SUM(sale_paise - paid_paise), 0) FROM transactions WHERE customer_id = ?", (customer_id,)).fetchone()[0]
            if item["paid_paise"] > outstanding:
                raise InputError("Payment exceeds this customer's outstanding balance.")
        cur = db.execute("""INSERT INTO transactions
            (idempotency_key, request_json, customer_id, type, sale_paise, paid_paise, due_date, note, created_at, occurred_on)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""", (item["idempotency_key"], request_json, customer_id,
            item["type"], item["sale_paise"], item["paid_paise"], item["due_date"], item["note"],
            datetime.now(timezone.utc).isoformat(), item["occurred_on"]))
        for line in item['items']:
            stock = db.execute('SELECT id, name, unit, quantity FROM stock WHERE id=?', (line['stock_id'],)).fetchone()
            if not stock:
                raise InputError('A selected stock item no longer exists.')
            if stock['quantity'] < line['quantity']:
                raise InputError(f"Not enough {stock['name']} in stock; check the quantity.")
            db.execute('UPDATE stock SET quantity=quantity-?, updated_at=? WHERE id=?',
                       (line['quantity'], datetime.now(timezone.utc).isoformat(), stock['id']))
            db.execute('INSERT INTO transaction_items(transaction_id,stock_id,name,unit,quantity) VALUES(?,?,?,?,?)',
                       (cur.lastrowid,stock['id'],stock['name'],stock['unit'],line['quantity']))
        db.commit()
        return {"transaction_id": cur.lastrowid, "duplicate": False, "state": state(db)}
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def json_response(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/capabilities":
            self.json_response(HTTPStatus.OK, {'mercury': bool(os.environ.get('INCEPTION_API_KEY', '').strip()), 'hosted_demo': bool(os.environ.get('VERCEL'))})
        elif self.path == "/api/state":
            with connect() as db:
                self.json_response(HTTPStatus.OK, state(db))
        elif self.path == '/api/stock':
            with connect() as db:
                self.json_response(HTTPStatus.OK, {'items': [dict(r) for r in db.execute('SELECT * FROM stock ORDER BY name COLLATE NOCASE')]})
        elif urlsplit(self.path).path == '/api/analytics':
            try:
                query = parse_qs(urlsplit(self.path).query)
                with connect() as db:
                    result = analytics.get_analytics(db, festival_start=query.get('start', [None])[0], festival_end=query.get('end', [None])[0], festival_label=query.get('label', [None])[0])
                self.json_response(HTTPStatus.OK, result)
            except ValueError as exc:
                self.json_response(HTTPStatus.BAD_REQUEST, {'error': str(exc)})
        elif self.path.startswith("/api/"):
            self.json_response(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found."})
        elif self.path.split("?", 1)[0] in ("/", "/index.html", "/app.js", "/parser.js", "/i18n.js", "/scenarios.js", "/styles.css", "/favicon.ico"):
            super().do_GET()
        else:
            self.send_error(HTTPStatus.NOT_FOUND)

    def do_HEAD(self):
        if self.path.split("?", 1)[0] in ("/", "/index.html", "/app.js", "/parser.js", "/i18n.js", "/scenarios.js", "/styles.css", "/favicon.ico"):
            super().do_HEAD()
        else:
            self.send_error(HTTPStatus.NOT_FOUND)

    def do_POST(self):
        if self.path not in ("/api/transactions", "/api/reconcile", "/api/resolve", "/api/interpret", "/api/stock"):
            self.json_response(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found."})
            return
        try:
            origin = self.headers.get('Origin')
            if origin and urlsplit(origin).netloc != self.headers.get('Host'):
                self.json_response(HTTPStatus.FORBIDDEN, {'error': 'Cross-origin requests are not permitted.'})
                return
            if self.headers.get_content_type() != 'application/json':
                self.json_response(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {'error': 'Use application/json.'})
                return
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BODY:
                raise InputError("Request body is empty or too large.")
            payload = json.loads(self.rfile.read(length))
            if self.path == '/api/stock':
                if not isinstance(payload, dict): raise InputError('Expected an object.')
                name, unit = payload.get('name'), payload.get('unit')
                if not isinstance(name,str) or not 1 <= len(name.strip()) <= 80: raise InputError('Enter an item name, up to 80 characters.')
                if not isinstance(unit,str) or not 1 <= len(unit.strip()) <= 20: raise InputError('Enter a unit, up to 20 characters.')
                values = [payload.get(k) for k in ('quantity','threshold','target')]
                if any(type(v) is not int or v < 0 or v > 1000000 for v in values): raise InputError('Stock values must be whole numbers from 0 to 1000000.')
                if values[2] < values[1]: raise InputError('Target stock must be at least the low-stock level.')
                with connect() as db:
                    db.execute('''INSERT INTO stock(name,unit,quantity,threshold,target,updated_at) VALUES(?,?,?,?,?,?)
                       ON CONFLICT(name) DO UPDATE SET unit=excluded.unit,quantity=excluded.quantity,threshold=excluded.threshold,target=excluded.target,updated_at=excluded.updated_at''',
                       (name.strip(),unit.strip(),*values,datetime.now(timezone.utc).isoformat()))
                self.json_response(HTTPStatus.OK, {'saved': True})
                return
            if self.path != "/api/transactions":
                text = payload.get("text") if isinstance(payload, dict) else None
                if not isinstance(text, str) or not 1 <= len(text.strip()) <= 4000:
                    raise InputError("Provide text between 1 and 4000 characters.")
                if self.path == "/api/interpret":
                    context = payload.get('last_customer')
                    if context is not None and (not isinstance(context, str) or len(context) > 100):
                        raise InputError('Invalid conversation context.')
                    result = intelligence.interpret_mercury(text, context)
                else:
                    with connect() as db:
                        snapshot = state(db)
                    result = (intelligence.reconcile_evidence(text, snapshot["transactions"], snapshot["customers"])
                              if self.path == "/api/reconcile" else intelligence.resolve_customers(text, snapshot["customers"]))
                self.json_response(HTTPStatus.OK, result)
                return
            result = record_transaction(payload)
            self.json_response(HTTPStatus.OK if result["duplicate"] else HTTPStatus.CREATED, result)
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            self.json_response(HTTPStatus.BAD_REQUEST, {"error": str(exc) or "Invalid JSON."})
        except sqlite3.Error:
            self.json_response(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Could not save to the ledger."})


def main():
    initialize()
    # Populate historical examples only for an untouched demo ledger; never
    # inject sample transactions into a merchant's existing non-demo records.
    with connect() as db:
        needs_samples = (os.environ.get('DEMO_DATA', '1') == '1'
                         and not db.execute("SELECT 1 FROM settings WHERE key='sample_history_complete'").fetchone()
                         and not db.execute("SELECT 1 FROM transactions WHERE idempotency_key NOT LIKE 'seed-%' LIMIT 1").fetchone())
    if needs_samples:
        import seed_demo
        seed_demo.main()
    port = int(os.environ.get("PORT", "8000"))
    host = os.environ.get("HOST", "127.0.0.1")
    with ThreadingHTTPServer((host, port), Handler) as server:
        print(f"KhataFlow listening on http://{host}:{port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
