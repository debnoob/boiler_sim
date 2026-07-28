"""
Prove the SQL shift-stats pushdown returns the same numbers as the Python original.

Runs both implementations over identical windows and diffs the result dicts
field by field. The NULL census showed zero NULLs in every column these two read,
so the NaN-vs-NULL divergence is theoretical on this data and the two MUST agree
exactly — any difference here is a real bug in the SQL, not an artifact.

Also reports the payload each path pulls, which is the point of the exercise.

    python scripts/verify_shift_stats_pushdown.py
"""

import math
import os
import sys
import time
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "engine"))
from dotenv import load_dotenv
load_dotenv()

import historian_client as hc          # noqa: E402
import ai_analyst as aa                # noqa: E402


def diff(old, new, path=""):
    """Recursive compare; returns list of human-readable differences."""
    out = []
    if isinstance(old, dict) and isinstance(new, dict):
        for k in sorted(set(old) | set(new)):
            if k not in old:
                out.append(f"{path}.{k}: MISSING from python, sql={new[k]!r}")
            elif k not in new:
                out.append(f"{path}.{k}: MISSING from sql, python={old[k]!r}")
            else:
                out += diff(old[k], new[k], f"{path}.{k}")
        return out
    if isinstance(old, (int, float)) and isinstance(new, (int, float)) \
            and not isinstance(old, bool) and not isinstance(new, bool):
        if isinstance(old, float) and math.isnan(old):
            out.append(f"{path}: python=NaN sql={new!r}  <- NaN artifact, see census")
            return out
        if abs(float(old) - float(new)) > 1e-9 + 1e-9 * abs(float(new)):
            out.append(f"{path}: python={old!r} sql={new!r}")
        return out
    if old != new:
        out.append(f"{path}: python={old!r} sql={new!r}")
    return out


def run_window(label, start, end):
    planned = (end - start).total_seconds()

    t0 = time.time()
    rows = hc.fetch_telemetry_window(start, end, tags=aa.SHIFT_STATS_TAGS)
    if not rows:
        print(f"\n{label}: no telemetry — python=None")
        sql_only = hc.shift_stats_window(start, end, planned)
        print(f"  sql returned: {sql_only!r} (expect None)")
        return sql_only is None
    ev = hc.count_events_window(start, end)
    old = aa.compute_shift_stats_from_rows(
        rows, planned, ev["alerts"], ev["anomaly_episodes"]
    )
    t_python = time.time() - t0

    t0 = time.time()
    new = hc.shift_stats_window(start, end, planned)
    t_sql = time.time() - t0

    # ~68 bytes/row at 7 projected columns vs one aggregate row
    mb_python = len(rows) * 68 / 1e6

    print(f"\n{label}")
    print(f"  python: {t_python:6.2f}s   {len(rows):6d} rows  ~{mb_python:6.2f} MB")
    print(f"  sql   : {t_sql:6.2f}s   {1:6d} row   ~{0.0002:6.4f} MB")

    if new is None:
        print("  MISMATCH: sql returned None but python produced stats")
        return False

    d = diff(old, new)
    if d:
        print(f"  MISMATCH ({len(d)}):")
        for line in d[:25]:
            print(f"    {line}")
        return False
    print(f"  MATCH — all {len(str(old))} chars of the stats dict agree")
    return True


def main():
    now = datetime.now().astimezone()
    ok = True

    # current shift so far
    s, e, label = aa.current_shift_window(now)
    ok &= run_window(f"current shift ({label})", s, min(now, e))

    # the two previous fixed shifts
    for back in (1, 2):
        prev = s - timedelta(hours=8 * back) + timedelta(minutes=1)
        ps, pe, plabel = aa.current_shift_window(prev)
        ok &= run_window(f"shift -{back} ({plabel})", ps, pe)

    # a full calendar day (the "yesterday report" shape)
    yday = (now - timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    ok &= run_window("yesterday full day", yday, yday + timedelta(days=1))

    # edge: empty window (well before any data)
    old_start = now - timedelta(days=400)
    ok &= run_window("empty window (400d ago)", old_start, old_start + timedelta(hours=8))

    # edge: single-sample window — exercises dt=1.0 seeding and LAG() = NULL
    latest = hc._query_rows("SELECT MAX(time) AS t FROM telemetry_raw")[0]["t"]
    latest = hc._row_time_to_dt(latest)
    ok &= run_window("~2 samples (LAG NULL / dt seed)",
                     latest - timedelta(seconds=1), latest + timedelta(seconds=1))

    print("\n" + ("ALL WINDOWS MATCH" if ok else "THERE ARE MISMATCHES — do not ship"))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
