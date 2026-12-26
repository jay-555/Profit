#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
[[ "$(psql -X -v ON_ERROR_STOP=1 -Atc "SELECT current_setting('hospitalityos.disposable',true)")" == YES ]] || exit 1
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# Never alter the checked-out production catalog or build artifacts.
git archive HEAD backend | tar -x -C "$tmp"
python3 - "$tmp/backend/src/HospitalityOS.Domain/Constants/Permissions.cs" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1])
s=p.read_text()
anchor="        TenantRead,\n        TenantManage,"
assert s.count(anchor)==1
p.write_text(s.replace(anchor,"        DiningOpenSession,\n        DiningCustomerAttach,\n        DiningCustomerRead,\n"+anchor))
PY
HOS_WTR_REHEARSAL=YES dotnet test "$tmp/backend/tests/HospitalityOS.Application.Tests/HospitalityOS.Application.Tests.csproj" --filter 'FullyQualifiedName~WaiterOpeningActivationRehearsalTests|FullyQualifiedName~ScopedCustomerLookupHttpRehearsal|FullyQualifiedName~ScopedSessionCustomerHttpRehearsal|FullyQualifiedName~AssignedWaiterPosDatabaseHttpRehearsal' --results-directory "$RUNNER_TEMP/wtr-results" --logger 'trx;LogFileName=wtr.trx'
python3 - "$RUNNER_TEMP/wtr-results/wtr.trx" <<'PY'
import sys,xml.etree.ElementTree as ET
rows=ET.parse(sys.argv[1]).getroot().findall(".//{*}UnitTestResult")
assert len(rows)==4 and {r.get("testName","").rsplit(".",1)[-1] for r in rows}=={"ScopedOpeningReplayConcurrencyRollbackAndIsolation","ScopedCustomerLookupHttpRehearsal","ScopedSessionCustomerHttpRehearsal","AssignedWaiterPosDatabaseHttpRehearsal"} and all(r.get("outcome")=="Passed" for r in rows), "WTR activation rehearsal missing or failed"
PY
