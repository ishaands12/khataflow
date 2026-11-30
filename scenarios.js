/* KhataFlow — transparent arithmetic scenarios and labelled-fixture checks.
 * No model or statistical prediction is involved. */
(function (root) {
  'use strict';

  const asPaise = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
  const validDate = date => { if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false; const d = new Date(date + 'T00:00:00Z'); return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === date; };
  const isoDay = date => date.toISOString().slice(0, 10);
  const dateInIndia = () => { const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()); const get = kind => parts.find(part => part.type === kind).value; return `${get('year')}-${get('month')}-${get('day')}`; };

  /**
   * Deterministic what-if; amounts are in integer paise. A date is assigned
   * only for a customer with precisely one visible sale and no other entries,
   * whose computed balance exactly equals the server's authoritative balance.
   * All others remain unallocated: payment-to-invoice allocation is not stored.
   * This is deliberately not a forecast or estimate of probability of payment.
   * @param {{customers:Array,transactions:Array}} state
   * @param {{today?: string, days?: number, excludedCustomerId?:number|string}} options
   */
  function cashScenario(state, options = {}) {
    const today = validDate(options.today) ? options.today : dateInIndia();
    const days = Number.isInteger(options.days) && options.days >= 0 && options.days <= 365 ? options.days : 14;
    const cutoffDate = new Date(today + 'T00:00:00Z');
    cutoffDate.setUTCDate(cutoffDate.getUTCDate() + days);
    const through = isoDay(cutoffDate);
    const customers = Array.isArray(state?.customers) ? state.customers : [];
    const transactions = Array.isArray(state?.transactions) ? state.transactions : [];
    const rows = customers.map(customer => {
      const balance = asPaise(customer.outstanding_paise);
      const entries = transactions.filter(entry => String(entry.customer_id) === String(customer.id));
      // The API caps history at 100; at that cap, earlier rows may be missing.
      const only = transactions.length < 100 && entries.length === 1 ? entries[0] : null;
      const remaining = only && only.type === 'sale' ? asPaise(only.sale_paise - only.paid_paise) : 0;
      const dueDate = only && validDate(only.due_date) && remaining === balance ? only.due_date : null;
      const excluded = options.excludedCustomerId != null && String(options.excludedCustomerId) === String(customer.id);
      return { customer_id: customer.id, customer_name: customer.name, outstanding_paise: balance, due_date: dueDate, excluded, bucket: !dueDate ? 'unallocated' : dueDate < today ? 'overdue' : dueDate <= through ? 'due_in_window' : 'later' };
    });
    const sum = (bucket, includeExcluded = false) => rows.filter(row => row.bucket === bucket && (includeExcluded || !row.excluded)).reduce((total, row) => total + row.outstanding_paise, 0);
    return {
      today, through, days, rows,
      overdue_paise: sum('overdue'), due_in_window_paise: sum('due_in_window'),
      later_paise: sum('later'), unallocated_paise: sum('unallocated'),
      excluded_paise: rows.filter(row => row.excluded).reduce((n, row) => n + row.outstanding_paise, 0),
      total_outstanding_paise: rows.reduce((n, row) => n + row.outstanding_paise, 0),
      assumptions: [
        'A scenario from recorded balances and dates, not a prediction that customers will pay.',
        'Dates are assigned only to a single unambiguous sale; other balances remain unallocated.',
        'Removing a customer is a what-if assumption; it does not change the ledger.',
        'The transaction feed may show only the latest 100 entries, so dated amounts can be incomplete.'
      ]
    };
  }

  /**
   * Scores labelled example fields supplied by the caller. Example:
   * scoreFixtures([{gold:{customer:'Ramesh',amount:5000}, predicted:{customer:'Ramesh',amount:5000}}]).
   * These are text/field fixtures, not recordings and not speech recognizer accuracy.
   */
  function scoreFixtures(fixtures, fields = ['customer', 'sale_paise', 'paid_paise', 'due_date']) {
    const results = {};
    for (const field of fields) {
      let correct = 0, total = 0;
      for (const fixture of Array.isArray(fixtures) ? fixtures : []) {
        if (!fixture?.gold || !Object.prototype.hasOwnProperty.call(fixture.gold, field)) continue;
        total++;
        if (fixture.predicted && fixture.predicted[field] === fixture.gold[field]) correct++;
      }
      results[field] = { correct, total, accuracy: total ? correct / total : null };
    }
    return { results, count: Array.isArray(fixtures) ? fixtures.length : 0, note: 'Scores compare supplied fixture labels only; they do not measure microphone or speech recognition performance.' };
  }

  root.KhataScenarios = Object.freeze({ cashScenario, scoreFixtures });
})(typeof window !== 'undefined' ? window : globalThis);
