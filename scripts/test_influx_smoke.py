"""
One-off smoke test for the InfluxDB Cloud Serverless historian migration.

Writes one fake heartbeat + one fake alert event, then reads them back through
the same historian_client functions ai_analyst.py and historian_service.py
use. Run after filling in INFLUX_HOST/INFLUX_TOKEN/INFLUX_DATABASE in .env:

    python scripts/test_influx_smoke.py
"""

import os
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "engine"))

from dotenv import load_dotenv
load_dotenv()

import historian_client as hc  # noqa: E402


def main():
    now = datetime.now(timezone.utc)
    start = now - timedelta(minutes=5)
    end = now + timedelta(minutes=5)

    print(f"Target database: {hc.default_db_path()}")

    print("\n1) init_db() — connectivity check")
    hc.init_db()
    print("   OK — INFLUX_HOST/INFLUX_TOKEN accepted")

    print("\n2) insert_heartbeat() — write one fake telemetry sample")
    hc.insert_heartbeat({
        "timestamp": now.isoformat(),
        "unit": "BOILER-01",
        "mode": "NORMAL",
        "tick": 999999,
        "degradation_factor": 0.05,
        "tags": {tag: 42.0 for tag in hc.NUMERIC_TAGS},
        "control": {"autopilot": True},
    })
    print("   OK — write did not raise")

    print("\n3) insert_event() — write one fake alert")
    hc.insert_event("alert", {
        "timestamp": now.isoformat(),
        "severity": "WARNING",
        "tag": "steam_pressure",
        "score": 0.9,
        "message": "smoke-test alert, ignore",
    })
    print("   OK — write did not raise")

    print("\n4) latest() — read the most recent sample back")
    latest = hc.latest()
    print(f"   available={latest['available']}")
    print(f"   row={latest['row']}")

    print("\n5) fetch_telemetry_window() — read the fake sample back by time range")
    rows = hc.fetch_telemetry_window(start, end)
    print(f"   {len(rows)} row(s) in the last 5 minutes")
    if rows:
        print(f"   sample: {rows[-1]}")

    print("\n6) count_events_window() — read the fake alert back")
    events = hc.count_events_window(start, end)
    print(f"   {events}")

    print("\n7) window_stats() — aggregate over the window")
    stats = hc.window_stats(["steam_pressure", "efficiency"], start, end)
    print(f"   {stats['stats']}")

    print("\nAll steps completed without raising. Check the row/point values above")
    print("look sane (tick=999999, all tags=42.0) to confirm read/write round-trips.")


if __name__ == "__main__":
    main()
