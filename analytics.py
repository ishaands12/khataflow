"""Deterministic analytics over captured ledger activity, never profit or predictions.

Dates use Asia/Kolkata (fixed UTC+05:30). A recorded sale is one ledger sale
entry, not necessarily an order; missing records and offline business are unknown.
"""
from datetime import date, datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


def _date(value, name):
    if isinstance(value, datetime):
        raise ValueError(f'{name} must be YYYY-MM-DD')
    if isinstance(value, date):
        return value
    try:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() != value:
            raise ValueError()
        return parsed
    except (ValueError, TypeError):
        raise ValueError(f'{name} must be YYYY-MM-DD') from None


def _comparison(current, previous):
    delta = current - previous
    return {'current': current, 'previous': previous, 'change': delta,
            'percent_change': round(delta * 100 / previous, 1) if previous else None,
            'baseline': 'available' if previous else ('both_zero' if not current else 'zero')}


def get_analytics(db, today=None, festival_start=None, festival_end=None, festival_label=None):
    """Return captured activity and equal-length comparisons.

    Festival range is user-supplied inclusive dates, compared with the immediately
    preceding equal-length period. Do not infer festival dates or causation.
    The latest date is today and weeks are rolling seven complete days.
    """
    today = _date(today, 'today') if today is not None else datetime.now(IST).date()
    supplied = (festival_start is not None, festival_end is not None, festival_label is not None)
    if any(supplied) and not all(supplied):
        raise ValueError('festival_start, festival_end and festival_label are all required')
    festival = None
    if all(supplied):
        start = _date(festival_start, 'festival_start')
        end = _date(festival_end, 'festival_end')
        if not isinstance(festival_label, str) or not festival_label.strip() or len(festival_label.strip()) > 80:
            raise ValueError('festival_label must contain 1 to 80 characters')
        if end < start or end > today or (end-start).days > 364:
            raise ValueError('festival dates must be ordered, not future, and span at most 365 days')
        days = (end - start).days + 1
        if (start - date.min).days < days:
            raise ValueError('festival dates are too early for a comparison period')
        festival = (start, end, festival_label.strip())

    # Business date is explicit for new entries; older records use their IST creation date.
    rows = db.execute("""SELECT COALESCE(occurred_on, date(created_at, '+05:30')) AS day,
      SUM(CASE WHEN type='sale' THEN sale_paise ELSE 0 END),
      SUM(paid_paise), SUM(CASE WHEN type='sale' THEN 1 ELSE 0 END), COUNT(*)
      FROM transactions WHERE COALESCE(occurred_on, date(created_at, '+05:30')) <= ?
      GROUP BY day ORDER BY day""", (today.isoformat(),)).fetchall()
    day_data = {row[0]: {'sales_paise': int(row[1] or 0), 'collections_paise': int(row[2] or 0),
                         'sale_count': int(row[3] or 0), 'entry_count': int(row[4] or 0)}
                for row in rows if row[0]}
    first_day = min(day_data) if day_data else None

    def period(start, end):
        selected = [v for k, v in day_data.items() if start.isoformat() <= k <= end.isoformat()]
        return {'start': start.isoformat(), 'end': end.isoformat(),
                'sales_paise': sum(x['sales_paise'] for x in selected),
                'collections_paise': sum(x['collections_paise'] for x in selected),
                'sale_count': sum(x['sale_count'] for x in selected),
                'entry_count': sum(x['entry_count'] for x in selected),
                'recorded_days': len(selected),
                'history_reaches_start': first_day is not None and first_day <= start.isoformat()}

    def compare(current, prior):
        result = {metric: _comparison(current[metric], prior[metric]) for metric in
                  ('sales_paise', 'collections_paise', 'sale_count')}
        if not current['entry_count'] or not prior['entry_count'] or not prior['history_reaches_start']:
            for value in result.values():
                value['percent_change'] = None
                value['baseline'] = 'insufficient_recorded_data'
        return result

    yesterday = today - timedelta(days=1)
    day_now, day_before = period(today, today), period(yesterday, yesterday)
    week_end = yesterday
    week = period(week_end - timedelta(days=6), week_end)
    prior = period(week_end - timedelta(days=13), week_end - timedelta(days=7))
    daily = []
    for offset in range(13, -1, -1):
        d = today - timedelta(days=offset)
        item = period(d, d)
        item.update({'date': d.isoformat(), 'weekday': d.strftime('%A'), 'is_today': d == today,
                     'has_entries': item['entry_count'] > 0})
        daily.append(item)

    # Average over recorded days only. Unrecorded days are missing, not zero.
    weekday = []
    start_window = today - timedelta(days=56)
    for index, name in enumerate(('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')):
        observed = [(date.fromisoformat(k), v) for k, v in day_data.items()
                    if start_window <= date.fromisoformat(k) < today and date.fromisoformat(k).weekday() == index]
        count = len(observed)
        weekday.append({'weekday': name, 'recorded_days': count,
                        'sales_paise': sum(v['sales_paise'] for _, v in observed),
                        'average_sales_paise': round(sum(v['sales_paise'] for _, v in observed) / count) if count else None})

    festival_result = None
    if festival:
        start, end, label = festival
        days = (end - start).days + 1
        current = period(start, end)
        previous = period(start - timedelta(days=days), start - timedelta(days=1))
        festival_result = {'label': label, 'current': current, 'previous': previous,
                           'comparison': compare(current, previous),
                           'notice': 'User-labelled dates; comparison does not establish that the festival caused a change.'}
    return {'timezone': 'Asia/Kolkata', 'today': today.isoformat(), 'first_recorded_date': first_day,
            'today_period': day_now, 'yesterday_period': day_before, 'day_comparison': compare(day_now, day_before),
            'last_complete_7_days': week, 'previous_7_days': prior, 'week_comparison': compare(week, prior),
            'daily': daily, 'weekday_recorded_averages': weekday, 'festival': festival_result,
            'limitations': ['Only transactions captured in this ledger are included; missing records are unknown.',
                'Today is partial; day comparison uses all of yesterday. Weeks are rolling seven complete days. Older records without a business date use their creation date in India.',
                'Sales are sale entries, collections are payments received, and neither is profit or unique orders.',
                'Seeded entries are demo data. No coverage completeness can be inferred from the first recorded date.']}
