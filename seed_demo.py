#!/usr/bin/env python3
"""Add reproducible synthetic data to a KhataFlow demo store; never deletes records."""
from datetime import datetime, timedelta, timezone
import json
import random
import sqlite3
import server

NAMES = ['Asha Demo Traders', 'Imran Demo Stores', 'Kavita Demo Mart', 'Mohan Demo Wholesale', 'Neha Demo Retail', 'Vikram Demo Supplies']

def main():
    server.initialize()
    today = datetime.now(server.IST).date()
    count = 0
    for offset in range(56, -1, -1):
        day = today - timedelta(days=offset)
        for slot in range(2):
            key = f'seed-history-{day.isoformat()}-{slot}'
            with server.connect() as db:
                if db.execute('SELECT 1 FROM transactions WHERE idempotency_key = ?', (key,)).fetchone():
                    continue
            randomizer = random.Random(day.toordinal() * 2 + slot + 78291)
            name = NAMES[(day.toordinal() * 2 + slot) % len(NAMES)]
            sale_rupees = randomizer.randrange(12, 95) * 100
            paid_rupees = sale_rupees * randomizer.choice([0, 25, 50, 75, 100]) // 100
            due = day + timedelta(days=14) if paid_rupees < sale_rupees else None
            payload = {'idempotency_key':key, 'type':'sale', 'customer_name':name,
                       'sale_paise':sale_rupees * 100, 'paid_paise':paid_rupees * 100,
                       'occurred_on':day.isoformat(), 'due_date':due.isoformat() if due else None,
                       'note':'Synthetic demo sale; not a real transaction.'}
            result = server.record_transaction(payload)
            count += not result['duplicate']
    stock = [('Demo Rice','bags',4,5,15),('Demo Sugar','kg',12,15,40),('Demo Tea','boxes',18,6,24),('Demo Oil','bottles',5,8,20)]
    with server.connect() as db:
        db.executemany('INSERT OR IGNORE INTO stock(name,unit,quantity,threshold,target,updated_at) VALUES(?,?,?,?,?,?)',
                       [(n,u,q,t,target,datetime.now(timezone.utc).isoformat()) for n,u,q,t,target in stock])
        db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('sample_history_complete','1')")
    print(f'Added {count} synthetic transactions; existing records were not replaced.')

if __name__ == '__main__':
    main()
