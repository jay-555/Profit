#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
p() { psql -X -v ON_ERROR_STOP=1 "$@"; }
[[ "$(p -Atc "SELECT current_setting('hospitalityos.disposable',true)='YES' AND to_regclass('public.dining_sessions') IS NULL")" == t ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# All DDL and fixture records are rolled back even on successful assertions.
p -c 'BEGIN' -f supabase/pending/dining_outlet_integrity.sql -f supabase/pending/live_dining_foundation.sql -f supabase/tests/populated_dining_upgrade_fixture.sql -f supabase/pending/dining_session_table_assignments.sql -f supabase/pending/dining_assignment_cutover.sql -f supabase/tests/populated_dining_upgrade_gate.sql -c 'ROLLBACK'
# A missing active assignment must stop the cutover, not silently drop the old index.
if p -1 -f supabase/pending/dining_outlet_integrity.sql -f supabase/pending/live_dining_foundation.sql -f supabase/tests/populated_dining_upgrade_fixture.sql -f supabase/pending/dining_session_table_assignments.sql -c 'DELETE FROM public.dining_session_table_assignments WHERE released_at IS NULL' -f supabase/pending/dining_assignment_cutover.sql > "$tmp/rejected.log" 2>&1; then
 echo 'Unsafe populated cutover accepted'; exit 1
fi
grep -q 'Assignment lifecycle preflight failed' "$tmp/rejected.log"
[[ "$(p -Atc "SELECT to_regclass('public.dining_sessions') IS NULL AND to_regclass('public.dining_session_table_assignments') IS NULL AND NOT EXISTS(SELECT 1 FROM public.outlets WHERE name='Historical upgrade fixture')")" == t ]]
echo 'Populated dining backfill, cutover and rejection rollback passed'
