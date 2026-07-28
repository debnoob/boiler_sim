"""Guards for the SQL shift-stats pushdown.

historian_client.shift_stats_window computes in SQL what
ai_analyst.compute_shift_stats_from_rows computes in Python. Two things have to
stay true for that to keep being correct, and neither fails loudly on its own:

1. The OEE threshold constants are duplicated in both modules (ai_analyst imports
   historian_client inside a try/except, so importing back would be circular).
   Drift would silently change which samples count as "good steam".
2. The two functions must return the same dict SHAPE, or callers reading
   stats["oee"]["quality"] break only at runtime.

Numeric equivalence is verified separately against live data by
scripts/verify_shift_stats_pushdown.py, which needs InfluxDB credentials and so
cannot run here.
"""

import inspect

import ai_analyst as aa
import historian_client as hc


SHARED_CONSTANTS = [
    "OEE_RATED_STEAM_FLOW_KGHR",
    "OEE_MIN_PRESSURE_BAR",
    "OEE_MAX_PRESSURE_BAR",
    "OEE_MIN_STEAM_TEMP_C",
    "OEE_MAX_STEAM_TEMP_C",
    "OEE_MIN_DRUM_LEVEL_MM",
    "OEE_MAX_DRUM_LEVEL_MM",
]


def test_oee_constants_do_not_drift_between_modules():
    for name in SHARED_CONSTANTS:
        a = getattr(aa, name)
        h = getattr(hc, name)
        assert a == h, (
            f"{name} differs: ai_analyst={a} historian_client={h}. The SQL "
            f"pushdown would classify samples differently from the Python path."
        )


def test_rated_efficiency_matches():
    """ai_analyst derives this from BASELINES; the SQL wrapper reads BASELINES
    directly. Both must land on the same number."""
    assert aa.OEE_RATED_EFFICIENCY_PCT == hc.BASELINES["efficiency"]


def test_shift_stats_window_is_importable_from_ai_analyst():
    """The historian import in ai_analyst is guarded by try/except, so a rename
    would degrade to None silently and fall back to in-memory stats forever."""
    assert aa.shift_stats_window is not None
    assert aa.status_timeline_window is not None


def test_pushdown_returns_the_documented_shape():
    """Both implementations must agree on keys. Compare the literal dict each
    one returns by inspecting source, so this needs no database."""
    py_src = inspect.getsource(aa.compute_shift_stats_from_rows)
    sql_src = inspect.getsource(hc.shift_stats_window)

    top_level = [
        "shift_duration", "uptime_pct", "oee_samples", "oee",
        "anomaly_events", "alerts", "efficiency", "modes_seen",
    ]
    oee_keys = [
        "availability", "performance", "quality", "planned_seconds",
        "available_seconds", "avg_efficiency_pct", "rated_efficiency_pct",
        "load_utilization", "actual_steam_kg", "available_steam_kg",
        "rated_steam_kg", "good_steam_kg", "rated_steam_flow_kg_hr",
        "good_steam_limits",
    ]
    for key in top_level + oee_keys:
        assert f'"{key}"' in py_src, f"{key} missing from the Python original"
        assert f'"{key}"' in sql_src, f"{key} missing from the SQL pushdown"


def test_sql_inlines_constants_rather_than_hardcoding_numbers():
    """The SQL is built with .format() from the module constants. If someone
    hand-types a threshold into the query, changing the constant would silently
    stop affecting the SQL."""
    sql = hc._SHIFT_STATS_SQL
    for placeholder in ("{p_lo}", "{p_hi}", "{t_lo}", "{t_hi}",
                        "{d_lo}", "{d_hi}", "{rated_flow}"):
        assert placeholder in sql, f"{placeholder} not templated into the SQL"
