"""Offline inventory validation; never opens a database connection."""
import json
from pathlib import Path
import hashlib
import re

root = Path(__file__).resolve().parents[1]
supabase = root / "supabase"
inventory = json.loads((supabase / "migration-inventory.json").read_text())
def require(ok, message):
    if not ok:
        raise SystemExit(message)

require(inventory["format"] == 1 and inventory["status"] == "repository-inventory-only", "Invalid inventory format/status")
versions = sorted(p.name for p in (supabase / "migrations").glob("*.sql"))
require(versions == inventory["versioned"], "Versioned migration inventory drift")
require(all(re.fullmatch(r"[0-9]{14}_.+\.sql", v) for v in versions), "Invalid versioned filename")
require(len({v[:14] for v in versions}) == len(versions), "Duplicate migration version")
pending = sorted(p.name for p in (supabase / "pending").glob("*.sql"))
seen = {"versioned"}
classified = []
for stage in inventory["stages"]:
    require(stage["id"] not in seen, "Duplicate stage")
    require(set(stage["requires"]) <= seen, "Dependency ordering violation: " + stage["id"])
    seen.add(stage["id"])
    runner = (root / stage["runner"]).read_text()
    for filename in stage["files"]:
        require(filename in pending, "Unknown candidate: " + filename)
        classified.append(filename)
        sql = (supabase / "pending" / filename).read_text()
        require(not re.search(r"(?im)^\s*(BEGIN|COMMIT|ROLLBACK)\s*;", sql), "Unexpected transaction boundary: " + filename)
        if stage["id"] == "employee" and filename == "staff_invitations.sql":
            # Employee rehearsal applies a deterministic transaction package, not raw SQL.
            builder = "scripts/build-employee-migration-package.py"
            require("python3 " + builder in runner and 'p -f "$tmp/package.sql"' in runner,
                    "Employee migration package missing from rehearsal")
            builder_source = (root / builder).read_text()
            require('root / "pending" / "' + filename + '"' in builder_source
                    and "print(sql)" in builder_source,
                    "Candidate missing from employee migration package: " + filename)
        elif stage["id"] != "phase9":
            require("supabase/pending/" + filename in runner, "Candidate missing from rehearsal: " + filename)
phase9 = json.loads((supabase / "pending" / "phase-9-manifest.json").read_text())
require(phase9["status"] == "rehearsal-only", "Phase 9 must remain rehearsal-only")
require(inventory["stages"][0]["files"] == [e["file"] for e in phase9["migrations"]], "Phase 9 inventory order drift")
for entry in inventory["excluded"]:
    require(entry["disposition"] == "superseded-do-not-apply" and bool(entry["reason"]), "Unsafe excluded disposition")
    classified.append(entry["file"])
require(sorted(classified) == pending, "Unclassified or duplicate pending SQL")
workflow = (root / ".github/workflows/phase9-db-rehearsal.yml").read_text()
positions = [workflow.index("bash " + stage["runner"]) for stage in inventory["stages"]]
require(positions == sorted(positions), "Rehearsal workflow order drift")
for directory, filenames in [("migrations", versions), ("pending", pending)]:
    for filename in filenames:
        print(hashlib.sha256((supabase / directory / filename).read_bytes()).hexdigest(), directory + "/" + filename)
print(f"Validated {len(versions)} versioned migrations, {len(pending)} classified candidates; no hosted database inspected")
