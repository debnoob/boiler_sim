"""Local expert-review CLI for AI Analyst correction rules."""

import argparse
import json
import os
import sys


ENGINE_DIR = os.path.dirname(os.path.abspath(__file__))
if ENGINE_DIR not in sys.path:
    sys.path.insert(0, ENGINE_DIR)

from ai_analyst import AI_LEARNING_DB_PATH, LearningMemory


def _json_text(value):
    try:
        parsed = json.loads(value or "{}")
    except (TypeError, json.JSONDecodeError):
        return str(value or "")
    return json.dumps(parsed, indent=2, ensure_ascii=False)


def _print_rule(row):
    print(f"Rule #{row['id']} [{row['status']}] version {row['version']}")
    print(f"Created: {row['created_at']}")
    print(f"Type: {row['feedback_type']} | Topic: {row['topic']} | Route: {row['route'] or 'LLM'}")
    print(f"Reports: {row['hit_count']} | Source: {row['source']} | Severity: {row['severity'] or 'medium'}")
    print(f"Evaluation: {row['evaluation_status']} ({row['evaluation_reason'] or 'no reason'})")
    print(f"Activation: {row['activation_reason'] or 'not activated'}")
    print(f"Applications: {row['application_count']} | Last applied: {row['last_applied_at'] or 'never'}")
    print("\nOriginal question:\n" + row["question"])
    print("\nChallenged answer:\n" + row["challenged_answer"])
    print("\nOperator note:\n" + (row["operator_note"] or "(none)"))
    print("\nProposed correction:\n" + row["correction_rule"])
    print("\nScope:\n" + _json_text(row["scope_json"]))
    print("\nTelemetry context:\n" + _json_text(row["context_json"]))
    print("\nUnsupported claims:\n" + _json_text(row["unsupported_claims"]))
    if row["reviewed_at"]:
        print(
            f"\nReview: {row['reviewed_by']} at {row['reviewed_at']}\n"
            f"Reason: {row['review_reason'] or '(none)'}"
        )


def _build_parser():
    parser = argparse.ArgumentParser(description="Review AI Analyst learned correction rules")
    parser.add_argument("--db", default=AI_LEARNING_DB_PATH, help="learning-memory SQLite path")
    subparsers = parser.add_subparsers(dest="command", required=True)

    list_parser = subparsers.add_parser("list", help="list correction rules")
    list_parser.add_argument(
        "--status", choices=("candidate", "active", "rejected", "all"), default="candidate"
    )
    list_parser.add_argument("--limit", type=int, default=100)

    show_parser = subparsers.add_parser("show", help="show rule evidence")
    show_parser.add_argument("rule_id", type=int)

    for decision in ("approve", "reject"):
        review_parser = subparsers.add_parser(decision, help=f"{decision} a correction rule")
        review_parser.add_argument("rule_id", type=int)
        review_parser.add_argument("--reviewer", required=True)
        review_parser.add_argument("--reason", required=True)

    return parser


def main(argv=None):
    args = _build_parser().parse_args(argv)
    memory = LearningMemory(args.db)
    try:
        if args.command == "list":
            rows = memory.list_rules(args.status, args.limit)
            if not rows:
                print(f"No {args.status} correction rules.")
                return 0
            for row in rows:
                compact_rule = " ".join(row["correction_rule"].split())[:80]
                print(
                    f"#{row['id']:<4} {row['status']:<9} {row['feedback_type']:<16} "
                    f"{row['topic']:<12} reports={row['hit_count']:<3} {compact_rule}"
                )
            return 0

        if args.command == "show":
            row = memory.get_rule(args.rule_id)
            if row is None:
                raise ValueError(f"rule #{args.rule_id} does not exist")
            _print_rule(row)
            return 0

        row = memory.review_rule(
            args.rule_id, args.command, args.reviewer, args.reason
        )
        print(
            f"Rule #{row['id']} is now {row['status']} "
            f"(reviewed by {row['reviewed_by']})."
        )
        return 0
    except ValueError as exc:
        print(f"Review failed: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
