"""
Probe which SQL features InfluxDB Cloud Serverless (DataFusion) actually supports.

The shift-stats pushdown is built on window functions. Guessing wrong about
availability would mean writing a query that fails only in production, so this
checks each construct standalone first.

Every probe is scoped to a tiny recent window and LIMITed, so the whole run costs
a negligible slice of the 300 MB / 5 min read budget.

    python scripts/probe_datafusion_features.py
"""

import os
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "engine"))
from dotenv import load_dotenv
load_dotenv()

import historian_client as hc  # noqa: E402


def probe(label, sql, load_bearing=False):
    try:
        rows = hc._query_rows(sql)
        sample = rows[0] if rows else {}
        # keep output short
        shown = {k: sample[k] for k in list(sample)[:2]}
        print(f"  OK    {label}")
        if shown:
            print(f"          -> {shown}")
        return True
    except Exception as e:
        msg = str(e)
        if "exceeded limited_query" in msg:
            print(f"  QUOTA {label} (read budget exhausted — rerun later)")
            raise SystemExit(1)
        # strip the very long gRPC context noise
        short = msg.split("gRPC client debug")[0].strip()[:130]
        flag = "  <-- LOAD-BEARING" if load_bearing else ""
        print(f"  FAIL  {label}{flag}\n          {short}")
        return False


def main():
    now = datetime.now(timezone.utc)
    lo = hc._ts_literal(now - timedelta(minutes=3))
    hi = hc._ts_literal(now)
    W = f"WHERE time >= {lo} AND time < {hi}"

    print("DataFusion feature probe against InfluxDB Cloud Serverless\n")
    results = {}

    results["LAG"] = probe(
        "LAG(time) OVER (ORDER BY time)",
        f"SELECT LAG(time) OVER (ORDER BY time) AS prev FROM telemetry_raw {W} LIMIT 3",
        load_bearing=True,
    )
    results["date_part_epoch"] = probe(
        "date_part('epoch', time)",
        f"SELECT date_part('epoch', time) AS ep FROM telemetry_raw {W} LIMIT 3",
        load_bearing=True,
    )
    results["min_over_empty"] = probe(
        "MIN(...) OVER ()  [empty frame]",
        f"SELECT MIN(CASE WHEN efficiency IS NOT NULL THEN time END) OVER () AS t0 "
        f"FROM telemetry_raw {W} LIMIT 3",
    )
    results["dt_expression"] = probe(
        "full dt CASE expression (the real one)",
        f"""SELECT CASE
              WHEN LAG(time) OVER (ORDER BY time) IS NULL THEN 1.0
              WHEN date_part('epoch', time) - date_part('epoch', LAG(time) OVER (ORDER BY time)) < 0.0 THEN 0.0
              WHEN date_part('epoch', time) - date_part('epoch', LAG(time) OVER (ORDER BY time)) > 5.0 THEN 5.0
              ELSE date_part('epoch', time) - date_part('epoch', LAG(time) OVER (ORDER BY time))
            END AS dt
            FROM telemetry_raw {W} LIMIT 5""",
        load_bearing=True,
    )
    results["agg_over_window_cte"] = probe(
        "aggregate over a CTE containing a window fn",
        f"""WITH w AS (
              SELECT steam_flow,
                CASE WHEN LAG(time) OVER (ORDER BY time) IS NULL THEN 1.0
                     ELSE date_part('epoch', time) - date_part('epoch', LAG(time) OVER (ORDER BY time))
                END AS dt
              FROM telemetry_raw {W}
            )
            SELECT SUM(CASE WHEN steam_flow > 0 THEN steam_flow * dt / 3600.0 ELSE 0.0 END) AS kg FROM w""",
        load_bearing=True,
    )
    results["array_agg_distinct"] = probe(
        "array_agg(DISTINCT mode)",
        f"SELECT array_agg(DISTINCT mode) AS modes FROM telemetry_raw {W}",
    )
    results["running_sum"] = probe(
        "SUM() OVER (ORDER BY .. ROWS UNBOUNDED PRECEDING)",
        f"""SELECT SUM(1) OVER (ORDER BY time ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS grp
            FROM telemetry_raw {W} LIMIT 3""",
    )
    results["least_greatest"] = probe(
        "LEAST / GREATEST (design avoids these)",
        "SELECT LEAST(1.0, 2.0) AS lo, GREATEST(1.0, 2.0) AS hi",
    )
    results["like_json"] = probe(
        "LIKE on payload_json (anomaly dedup)",
        "SELECT COUNT(*) AS n FROM historian_events "
        "WHERE event_type = 'anomaly_score' AND payload_json LIKE '%\"is_anomaly\":true%'",
    )
    results["distinct_mode"] = probe(
        "SELECT DISTINCT mode  [array_agg fallback]",
        f"SELECT DISTINCT mode FROM telemetry_raw {W}",
    )

    print("\n--- summary ---")
    for k, v in results.items():
        print(f"  {'OK  ' if v else 'FAIL'}  {k}")

    critical = ["LAG", "date_part_epoch", "dt_expression", "agg_over_window_cte"]
    if all(results.get(k) for k in critical):
        print("\nAll load-bearing features supported — pushdown is viable.")
    else:
        print("\nA load-bearing feature is missing — pushdown design needs rework.")


if __name__ == "__main__":
    main()
