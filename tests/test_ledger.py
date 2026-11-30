"""Isolated accounting and transaction integrity checks."""
import os
import sys
import sqlite3
import tempfile
import unittest
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ['DEMO_DATA'] = '0'
import server


class LedgerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old_dir, self.old_path = server.DATA_DIR, server.DB_PATH
        server.DATA_DIR = Path(self.tmp.name)
        server.DB_PATH = server.DATA_DIR / 'ledger.sqlite3'
        server.initialize()

    def tearDown(self):
        server.DATA_DIR, server.DB_PATH = self.old_dir, self.old_path
        self.tmp.cleanup()

    def sale(self, **kw):
        p = {'idempotency_key': 'sale-1', 'type': 'sale', 'customer_name': 'Ramesh Sharma',
             'sale_paise': 1250000, 'paid_paise': 0, 'occurred_on': '2026-11-29'}
        p.update(kw)
        return p

    def payment(self, customer_id, **kw):
        p = {'idempotency_key': 'payment-1', 'type': 'payment', 'customer_id': customer_id,
             'paid_paise': 500000, 'sale_paise': 0, 'occurred_on': '2026-11-29'}
        p.update(kw)
        return p

    def test_connection_context_closes_and_rolls_back_on_error(self):
        with server.connect() as db:
            db.execute("INSERT INTO customers(name) VALUES ('Committed')")
        with self.assertRaises(sqlite3.ProgrammingError):
            db.execute('SELECT 1')
        with self.assertRaisesRegex(RuntimeError, 'abort'):
            with server.connect() as db2:
                db2.execute("INSERT INTO customers(name) VALUES ('Rolled back')")
                raise RuntimeError('abort')
        with self.assertRaises(sqlite3.ProgrammingError):
            db2.execute('SELECT 1')
        with server.connect() as db3:
            self.assertEqual([r['name'] for r in db3.execute('SELECT name FROM customers')], ['Committed'])

    def test_sale_payment_balance_persists_and_deduplicates(self):
        first = server.record_transaction(self.sale())
        customer = first['state']['customers'][0]
        self.assertEqual(customer['outstanding_paise'], 1250000)
        payment = self.payment(customer['id'])
        result = server.record_transaction(payment)
        self.assertEqual(result['state']['total_outstanding_paise'], 750000)
        self.assertTrue(server.record_transaction(payment)['duplicate'])
        self.assertEqual(len(server.record_transaction(payment)['state']['transactions']), 2)
        server.initialize()
        with server.connect() as db:
            self.assertEqual(server.state(db)['total_outstanding_paise'], 750000)
        with self.assertRaises(server.InputError):
            server.record_transaction(dict(payment, paid_paise=600000))

    def test_rejected_records_leave_no_partial_customer(self):
        for transaction in [self.sale(sale_paise=-1), self.sale(paid_paise=1250001),
                            self.sale(sale_paise=True), self.sale(occurred_on=''),
                            self.sale(occurred_on=False), self.sale(occurred_on='2026-02-30')]:
            with self.subTest(transaction=transaction), self.assertRaises(server.InputError):
                server.record_transaction(transaction)
        with server.connect() as db:
            self.assertEqual(server.state(db)['customers'], [])
        with self.assertRaises(server.InputError):
            server.record_transaction({'idempotency_key':'orphan','type':'payment','customer_name':'No One','paid_paise':1})

    def test_overpayment_and_unknown_customer_rejected(self):
        c = server.record_transaction(self.sale())['state']['customers'][0]
        for p in [self.payment(c['id'], paid_paise=1250001), self.payment(999),
                  self.payment(c['id'], paid_paise=0), self.payment(c['id'], due_date='2026-12-01')]:
            with self.subTest(payment=p), self.assertRaises(server.InputError):
                server.record_transaction(p)
        with server.connect() as db:
            self.assertEqual(len(server.state(db)['transactions']), 1)

    def test_omitted_date_retry_remains_idempotent_across_days(self):
        payload = self.sale()
        del payload['occurred_on']
        server.record_transaction(payload)
        original = server.parse_transaction
        def tomorrow(data):
            result = original(data)
            result['occurred_on'] = '2099-01-01'
            return result
        with patch.object(server, 'parse_transaction', side_effect=tomorrow):
            self.assertTrue(server.record_transaction(payload)['duplicate'])

    def test_itemised_sale_stock_is_atomic_and_idempotent(self):
        with server.connect() as db:
            stock_id = db.execute("INSERT INTO stock(name,unit,quantity,threshold,target,updated_at) VALUES('Rice','bags',10,3,20,'now')").lastrowid
        sale = self.sale(items=[{'stock_id': stock_id, 'quantity': 3}])
        server.record_transaction(sale)
        self.assertTrue(server.record_transaction(sale)['duplicate'])
        with server.connect() as db:
            self.assertEqual(db.execute('SELECT quantity FROM stock WHERE id=?',(stock_id,)).fetchone()[0],7)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM transaction_items').fetchone()[0],1)
        with self.assertRaises(server.InputError):
            server.record_transaction(self.sale(idempotency_key='too-many',items=[{'stock_id':stock_id,'quantity':8}]))
        with server.connect() as db:
            self.assertEqual(db.execute('SELECT quantity FROM stock WHERE id=?',(stock_id,)).fetchone()[0],7)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM transactions').fetchone()[0],1)
        with self.assertRaises(server.InputError):
            server.record_transaction(self.sale(idempotency_key='duplicate-lines',items=[{'stock_id':stock_id,'quantity':1},{'stock_id':stock_id,'quantity':1}]))

    def test_simultaneous_payments_cannot_overdraw(self):
        c = server.record_transaction(self.sale())['state']['customers'][0]
        def submit(i):
            try:
                server.record_transaction(self.payment(c['id'], idempotency_key=f'payment-{i}', paid_paise=800000))
                return 'saved'
            except server.InputError:
                return 'rejected'
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(list(pool.map(submit, range(2))), ['saved', 'rejected'])
        with server.connect() as db:
            self.assertEqual(server.state(db)['total_outstanding_paise'], 450000)


if __name__ == '__main__':
    unittest.main()
