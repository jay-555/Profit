"""Offline evidence completeness check. Never executes SQL or authorizes deployment."""
import argparse
import json
from pathlib import Path
import re
import sys

REQUIRED = ["green_ci","isolated_staging","verified_restore","migration_provenance","legacy_preservation","security_review","writer_freeze_plan","reviewed_versioned_package","explicit_execution_approval"]
def check(data):
    if not isinstance(data,dict) or data.get("format") != 1:
        raise ValueError("Invalid evidence format")
    gates = data.get("gates")
    if not isinstance(gates,dict) or set(gates) != set(REQUIRED):
        raise ValueError("Missing or unknown gate")
    blocked = []
    if data.get("target") != "isolated-staging":
        blocked.append("isolated staging target not established")
    commit = data.get("candidate_commit")
    if not isinstance(commit,str) or not re.fullmatch(r"[0-9a-f]{40}",commit):
        blocked.append("candidate commit not pinned")
    for key in REQUIRED:
        gate = gates[key]
        if not isinstance(gate,dict) or gate.get("verified") is not True or not isinstance(gate.get("evidence"),str) or not gate["evidence"].strip():
            blocked.append(key)
    return blocked

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence",type=Path)
    args=parser.parse_args()
    try:
        blocked=check(json.loads(args.evidence.read_text()))
        print(json.dumps({"status":"BLOCKED" if blocked else "MANUAL_REVIEW_REQUIRED","blockers":blocked,"execution_authorized":False},indent=2))
        return 2 if blocked else 0
    except (OSError,ValueError,TypeError) as e:
        print(str(e),file=sys.stderr)
        return 1

if __name__=="__main__":
    sys.exit(main())
