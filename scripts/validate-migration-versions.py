from pathlib import Path
import re
import sys

directory = Path(__file__).resolve().parents[1] / "supabase" / "migrations"
seen = {}
errors = []
files = sorted(directory.glob("*.sql"))
if not files:
    errors.append("No migration files found")
for path in files:
    match = re.fullmatch(r"([0-9]+)_(.+)\.sql", path.name)
    if not match:
        errors.append(f"Invalid migration filename: {path.name}")
        continue
    version = match[1]
    if version in seen:
        errors.append(f"Duplicate migration version {version}: {seen[version]}, {path.name}")
    seen[version] = path.name
if errors:
    print("\n".join(errors), file=sys.stderr)
    sys.exit(1)
print(f"Validated {len(files)} unique migration versions")
