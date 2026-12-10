"""Offline comparison only. No database connection or migration repair.
Input: JSON array of version/name pairs exported from an authorized audit.
Matching names are evidence of ledger identity, not proof of applied SQL.
"""
import argparse
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]

def index(rows):
    result = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Invalid migration row")
        version, name = row.get("version"), row.get("name")
        if not isinstance(version, str) or not re.fullmatch(r"[0-9]{14}", version):
            raise ValueError("Invalid migration version")
        if not isinstance(name, str) or not re.fullmatch(r"[a-zA-Z0-9_]+", name):
            raise ValueError("Invalid migration name")
        if version in result:
            raise ValueError("Duplicate migration version: " + version)
        result[version] = name
    return result

def compare(repository, hosted):
    local, remote = index(repository), index(hosted)
    result = {"matching_unverified": [], "repository_only": [], "hosted_only": [], "name_conflicts": []}
    for v in sorted(local.keys() | remote.keys()):
        if v not in remote:
            result["repository_only"].append({"version": v, "name": local[v]})
        elif v not in local:
            result["hosted_only"].append({"version": v, "name": remote[v]})
        elif local[v] != remote[v]:
            result["name_conflicts"].append({"version": v, "repository": local[v], "hosted": remote[v]})
        else:
            result["matching_unverified"].append({"version": v, "name": local[v]})
    result["decision"] = "BLOCKED_UNVERIFIED_PROVENANCE"
    return result

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("history", type=Path)
    args = parser.parse_args()
    try:
        inventory = json.loads((ROOT / "supabase/migration-inventory.json").read_text())
        local = [{"version": f.split("_", 1)[0], "name": f.split("_", 1)[1][:-4]} for f in inventory["versioned"]]
        hosted = json.loads(args.history.read_text())
        if not isinstance(hosted, list):
            raise ValueError("Expected JSON array")
        result = compare(local, hosted)
        print(json.dumps(result, indent=2))
        return 2  # intentionally fail closed: ledger names never authorize deployment
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(str(e), file=sys.stderr)
        return 1

if __name__ == "__main__":
    sys.exit(main())
