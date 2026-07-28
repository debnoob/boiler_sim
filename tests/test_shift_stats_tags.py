"""Guard: SHIFT_STATS_TAGS must cover every tag the shift-stats path reads.

fetch_telemetry_window(tags=...) narrows the columns pulled from the historian,
which is what keeps an 8h shift query inside the InfluxDB plan quota. The failure
mode if a tag is missing is silent, not loud: consumers read tags with
`.get(name, default)`, so an omitted column falls back to its default and quietly
changes the OEE numbers rather than raising.

These tests parse the source of the two consumers and assert the projection is a
superset of what they actually read, so adding a `tags.get("new_tag")` to either
function without updating SHIFT_STATS_TAGS fails here instead of in a demo.
"""

import ast
import pathlib
import re

import ai_analyst


CONSUMERS = ("compute_shift_stats_from_rows", "_timeline_from_rows")


def _tags_read_by(func_name):
    """Every literal key passed to a `.get(...)` on a `tags`-ish mapping."""
    source = pathlib.Path(ai_analyst.__file__).read_text()
    tree = ast.parse(source)

    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef) and node.name == func_name:
            found = set()
            for call in ast.walk(node):
                if not isinstance(call, ast.Call):
                    continue
                fn = call.func
                if not isinstance(fn, ast.Attribute) or fn.attr != "get":
                    continue
                # receiver must look like a tag mapping (tags, row_tags, ...)
                recv = fn.value
                recv_name = getattr(recv, "id", None) or getattr(recv, "attr", None)
                if not recv_name or not re.search(r"tags?$", recv_name):
                    continue
                if call.args and isinstance(call.args[0], ast.Constant):
                    key = call.args[0].value
                    if isinstance(key, str):
                        found.add(key)
            return found
    raise AssertionError(f"{func_name} not found in ai_analyst.py")


def test_consumers_are_present_and_read_tags():
    """Sanity: if the parse silently finds nothing, the other tests are vacuous."""
    for name in CONSUMERS:
        assert _tags_read_by(name), f"{name} parsed but no tag reads found"


def test_shift_stats_tags_covers_every_tag_read():
    projected = set(ai_analyst.SHIFT_STATS_TAGS)
    for name in CONSUMERS:
        missing = _tags_read_by(name) - projected
        assert not missing, (
            f"{name} reads {sorted(missing)}, which SHIFT_STATS_TAGS does not "
            f"fetch. These would silently fall back to their .get() defaults and "
            f"corrupt the OEE numbers. Add them to SHIFT_STATS_TAGS."
        )


def test_shift_stats_tags_are_real_historian_columns():
    """A typo here would be dropped by fetch_telemetry_window's filter, leaving
    the column unfetched and the consumer silently on its default."""
    from historian_client import NUMERIC_TAGS

    unknown = set(ai_analyst.SHIFT_STATS_TAGS) - set(NUMERIC_TAGS)
    assert not unknown, f"not historian columns: {sorted(unknown)}"


def test_projection_is_actually_narrower():
    """The whole point is fetching less; if this ever equals NUMERIC_TAGS the
    quota win is gone and someone should notice."""
    from historian_client import NUMERIC_TAGS

    assert len(ai_analyst.SHIFT_STATS_TAGS) < len(NUMERIC_TAGS)
