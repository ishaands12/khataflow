"""Vercel entry point: serves KhataFlow's /api/* routes from the same server code.

Vercel serves the static page (index.html, *.js, styles.css) directly; this function
handles the JSON API. Each function instance keeps its own demo ledger in /tmp,
seeded on cold start, so the live demo resets after periods of inactivity.
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault('DATA_DIR', '/tmp/khataflow')
os.environ.setdefault('DEMO_DATA', '1')

import server  # noqa: E402  (reads DATA_DIR at import)


def _prepare():
    server.initialize()
    with server.connect() as db:
        needs_samples = (not db.execute("SELECT 1 FROM settings WHERE key='sample_history_complete'").fetchone()
                         and not db.execute("SELECT 1 FROM transactions WHERE idempotency_key NOT LIKE 'seed-%' LIMIT 1").fetchone())
    if needs_samples:
        import seed_demo
        seed_demo.main()


_prepare()


class handler(server.Handler):
    """Vercel's Python runtime instantiates a BaseHTTPRequestHandler subclass named `handler`."""
