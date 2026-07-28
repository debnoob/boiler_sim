"""Guard: every service must agree on the heartbeat topic.

anomaly_detector subscribed to .../unit01/heartbeat while the engine published
.../unit01/system/heartbeat. Nothing errored — MQTT happily delivers zero
messages on a topic nobody publishes to — so the detector sat silent and every
shift report reported anomaly_events = 0 for as long as it was deployed.

A topic typo has no compile-time or runtime signal, so it needs a test.
"""

import re
import pathlib

import pytest


ENGINE = pathlib.Path(__file__).resolve().parents[1] / "engine"

CANONICAL_HEARTBEAT = "factory/pumphouse4/boiler/unit01/system/heartbeat"

# module -> constant that must resolve to the heartbeat topic
SUBSCRIBERS = {
    "anomaly_detector.py": "TOPIC_SUB",
    "ai_analyst.py": "TOPIC_HEARTBEAT",
    "forecasting_engine.py": "HEARTBEAT_TOPIC",
    "historian_service.py": "TOPIC_HEARTBEAT",
}


def _literal_assignment(path, name):
    """Resolve `NAME = "..."` or `NAME = f"{BASE}/..."` from source, without
    importing (these modules connect to MQTT and start work at import time).

    Both spellings are in use across the engine, so the guard has to understand
    each rather than force one style.
    """
    src = path.read_text()

    m = re.search(rf'^{name}\s*=\s*"([^"{{}}]+)"', src, re.M)
    if m:
        return m.group(1)

    # f-string built on a module-level base constant, e.g. f"{BASE_TOPIC}/x/y"
    m = re.search(rf'^{name}\s*=\s*f"\{{(\w+)\}}([^"]*)"', src, re.M)
    if not m:
        return None
    base_name, suffix = m.group(1), m.group(2)
    base = re.search(rf'^{base_name}\s*=\s*"([^"]+)"', src, re.M)
    return base.group(1) + suffix if base else None


def test_publisher_uses_the_canonical_topic():
    """boiler_engine builds it from an f-string, so match on the suffix."""
    src = (ENGINE / "boiler_engine.py").read_text()
    m = re.search(r'"heartbeat":\s*f["\']\{BASE\}(/[^"\']+)["\']', src)
    assert m, "could not find the heartbeat topic in boiler_engine.py"
    assert CANONICAL_HEARTBEAT.endswith(m.group(1)), (
        f"boiler_engine publishes {{BASE}}{m.group(1)}, which does not match "
        f"the canonical {CANONICAL_HEARTBEAT}"
    )


@pytest.mark.parametrize("module,const", sorted(SUBSCRIBERS.items()))
def test_subscribers_agree_with_publisher(module, const):
    path = ENGINE / module
    if not path.exists():
        pytest.skip(f"{module} not present")
    topic = _literal_assignment(path, const)
    assert topic is not None, f"{module}: could not read {const}"
    assert topic == CANONICAL_HEARTBEAT, (
        f"{module}:{const} subscribes to {topic!r} but the engine publishes "
        f"{CANONICAL_HEARTBEAT!r}. It would receive nothing, silently."
    )


def test_anomaly_publish_topic_matches_what_the_historian_stores():
    """The detector's output topic must be the one historian_service persists as
    'anomaly_score', or anomaly_events stays 0 for a different reason."""
    pub = _literal_assignment(ENGINE / "anomaly_detector.py", "TOPIC_PUB")
    hist = (ENGINE / "historian_service.py").read_text()
    m = re.search(r'TOPIC_ANOMALY\s*=\s*f["\']\{BASE_TOPIC\}(/[^"\']+)["\']', hist)
    assert m, "could not find TOPIC_ANOMALY in historian_service.py"
    assert pub.endswith(m.group(1)), (
        f"detector publishes {pub!r} but the historian listens on "
        f"{{BASE_TOPIC}}{m.group(1)!r}"
    )
