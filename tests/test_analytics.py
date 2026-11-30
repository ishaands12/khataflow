"""Analytics checks against a small isolated ledger, never the user's data."""
import sqlite3
import unittest
from datetime import date
import analytics

class AnalyticsTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.db.execute('CREATE TABLE transactions (type TEXT, sale_paise INTEGER, paid_paise INTEGER, occurred_on TEXT, created_at TEXT)')
        self.db.executemany('INSERT INTO transactions VALUES (?,?,?,?,?)', [
            ('sale',1000000,200000,'2026-11-14','2026-11-14T00:00:00Z'),
            ('payment',0,100000,'2026-11-22','2026-11-22T00:00:00Z'),
            ('sale',500000,50000,'2026-11-27','2026-11-27T00:00:00Z'),
            ('sale',200000,0,'2026-11-28','2026-11-28T00:00:00Z'),
            ('payment',0,150000,'2026-11-29','2026-11-29T00:00:00Z'),
            ('sale',9999999,0,'2026-11-30','2026-11-30T00:00:00Z'),
            ('sale',100000,25000,None,'2026-11-27T20:00:00Z'), # India: Nov 28
        ])
    def tearDown(self): self.db.close()
    def test_aggregates_and_rolling_windows(self):
        r=analytics.get_analytics(self.db,today='2026-11-29')
        self.assertEqual(r['today_period']['collections_paise'],150000)
        self.assertEqual(r['yesterday_period']['sales_paise'],300000)
        self.assertEqual(r['yesterday_period']['collections_paise'],25000)
        self.assertEqual(r['last_complete_7_days']['sales_paise'],800000)
        self.assertEqual(r['last_complete_7_days']['collections_paise'],175000)
        self.assertEqual(r['last_complete_7_days']['sale_count'],3)
        self.assertEqual(r['last_complete_7_days']['start'],'2026-11-22')
        self.assertEqual(r['last_complete_7_days']['end'],'2026-11-28')
        self.assertEqual(r['previous_7_days']['sales_paise'],0)
        self.assertIsNone(r['week_comparison']['sales_paise']['percent_change'])
        self.assertEqual(r['daily'][-1]['date'],'2026-11-29')
    def test_festival_is_equal_length_and_excludes_future(self):
        r=analytics.get_analytics(self.db,today='2026-11-29',festival_start='2026-11-27',festival_end='2026-11-28',festival_label='Festival')
        f=r['festival']
        self.assertEqual(f['current']['sales_paise'],800000)
        self.assertEqual((f['previous']['start'],f['previous']['end']),('2026-11-25','2026-11-26'))
        with self.assertRaises(ValueError): analytics.get_analytics(self.db,today='2026-11-29',festival_start='2026-11-28',festival_end='2026-11-30',festival_label='Festival')
    def test_empty_ledger_and_invalid_comparison(self):
        self.db.execute('DELETE FROM transactions')
        r=analytics.get_analytics(self.db,today='2026-11-29')
        self.assertIsNone(r['first_recorded_date'])
        self.assertIsNone(r['day_comparison']['sales_paise']['percent_change'])
        with self.assertRaises(ValueError): analytics.get_analytics(self.db,today='2026-11-29',festival_start='0001-01-01',festival_end='0001-01-01',festival_label='x')

if __name__ == '__main__': unittest.main()
