"""Build rehearsal SQL to stdout. Never connects to a database."""
import hashlib
import json
from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parents[1] / "supabase"
pending = root / "pending"
manifest = json.loads((pending / "phase-9-manifest.json").read_text())
expected = [
    "dining_outlet_integrity", "live_dining_foundation",
    "dining_session_table_assignments", "dining_assignment_cutover",
    "restaurant_role_integration", "staff_outlet_assignments",
    "outlet_variant_overrides", "outlet_modifier_overrides", "order_foundation",
]
entries = manifest["migrations"]
if manifest["status"] != "rehearsal-only" or [
    (e["sequence"], e["file"]) for e in entries
] != list(enumerate([n + ".sql" for n in expected], 1)):
    raise SystemExit("Invalid candidate sequence")
parts = []
for entry in entries:
    data = (pending / entry["file"]).read_bytes()
    sql = data.decode("utf-8")
    if re.search(r"(?im)^\s*(BEGIN|COMMIT|ROLLBACK)\s*;", sql):
        raise SystemExit("Unexpected transaction boundary: " + entry["file"])
    parts.append("-- " + entry["file"] + " sha256=" + hashlib.sha256(data).hexdigest() + "\n" + sql)
# This guard is defense in depth, not a substitute for an isolated database.
print(r"""\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
    IF current_setting('hospitalityos.disposable', true) IS DISTINCT FROM 'YES'
    THEN RAISE EXCEPTION 'Dedicated disposable database required'; END IF;
END $$;
""")
print("\n".join(parts))
print("COMMIT;")
