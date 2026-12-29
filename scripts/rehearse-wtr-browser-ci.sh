#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 54322 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS
[[ "$(psql -X -v ON_ERROR_STOP=1 -Atc "SELECT current_setting('hospitalityos.disposable',true)")" == YES ]] || exit 1
tmp="$(mktemp -d)"
api_pid=""
ui_pid=""
cleanup(){
  if [[ -n "$ui_pid" ]]; then kill "$ui_pid" 2>/dev/null || true; fi
  if [[ -n "$api_pid" ]]; then kill "$api_pid" 2>/dev/null || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
mkdir -p "$RUNNER_TEMP/wtr-browser-results"
git archive HEAD backend frontend | tar -x -C "$tmp"
python3 - "$tmp" <<'PY'
from pathlib import Path
import sys,json
import os
root=Path(sys.argv[1])
def replace(path,old,new):
    p=root/path
    s=p.read_text()
    assert s.count(old)==1,(path,old)
    p.write_text(s.replace(old,new))
replace('backend/src/HospitalityOS.Domain/Constants/Permissions.cs','        TenantRead,\n        TenantManage,','        DiningOpenSession,\n        DiningCustomerAttach,\n        DiningCustomerRead,\n        DiningPayableRead,\n        TenantRead,\n        TenantManage,')
replace('frontend/src/app/core/auth/waiter-workspace.guard.ts','WAITER_WORKSPACE_READY: boolean = false','WAITER_WORKSPACE_READY: boolean = true')
replace('frontend/src/app/features/waiter/waiter-session-opening.ts','SCOPED_OPEN_READY: boolean = false','SCOPED_OPEN_READY: boolean = true')
replace('frontend/src/app/features/live-tables/live-tables.component.ts','readonly waiterCustomerLookupReady=false','readonly waiterCustomerLookupReady=true')
if os.environ.get('WTR_BILLING_MODE') == 'session':
    replace('backend/src/HospitalityOS.Domain/Constants/Permissions.cs','        DiningPayableRead,\n        TenantRead,','        DiningPayableRead,\n        DiningBillRequest,\n        BillingSettle,\n        TenantRead,')
    replace('frontend/src/app/features/billing/invoice-history.component.ts','SESSION_DESK_READY:boolean=false','SESSION_DESK_READY:boolean=true')
# HTTP is loopback-only in this temporary test build. Production HTTPS middleware is unchanged.
replace('backend/src/HospitalityOS.Api/Program.cs','app.UseHttpsRedirection();','// Isolated loopback HTTP browser acceptance only.')
(root/'frontend/proxy.conf.json').write_text(json.dumps({"/api":{"target":"http://127.0.0.1:5001","secure":False,"changeOrigin":True},"/hubs":{"target":"http://127.0.0.1:5001","secure":False,"changeOrigin":True,"ws":True}}))
PY
psql -X -v ON_ERROR_STOP=1 -f scripts/wtr-browser-fixture.sql
if [[ "${WTR_BILLING_MODE:-legacy}" == session ]]; then
  psql -X -v ON_ERROR_STOP=1 -c "UPDATE public.tenant_roles SET permission_keys=array_append(permission_keys,'dining:bill_request') WHERE tenant_id='71000000-0000-0000-0000-000000000001' AND role_key='waiter'"
  psql -X -v ON_ERROR_STOP=1 -c "UPDATE public.tenant_roles SET permission_keys=array_append(permission_keys,'billing:settle') WHERE tenant_id='71000000-0000-0000-0000-000000000001' AND role_key='owner'"
  export Billing__SessionRequestsEnabled=true Billing__SessionCheckoutEnabled=true Billing__SessionSettlementEnabled=true
fi
export Supabase__Url=https://your_project_ref.supabase.co
export Supabase__Audience=authenticated
export Supabase__JwtSecret="$(python3 -c 'import secrets;print(secrets.token_hex(48))')"
export WaiterOpening__FingerprintKey="$(python3 -c 'import secrets,base64;print(base64.b64encode(secrets.token_bytes(32)).decode())')"
export ConnectionStrings__DefaultConnection='Host=127.0.0.1;Port=54322;Database=postgres;Username=postgres;Password=postgres;SSL Mode=Disable'
# The live app's limited login, switched on by rehearse-pos-security-ci.sh.
ConnectionStrings__DefaultConnection="${ConnectionStrings__DefaultConnection/Username=postgres/Username=hospitalityos_app}"
export Database__AutoMigrate=false Orders__Enabled=true Kot__Enabled=true OutletPricing__Enabled=true
export Billing__SessionEstimatesEnabled=true
export Billing__Enabled=true Billing__IssuanceEnabled=true Billing__PaymentsEnabled=true Billing__SettlementEnabled=true
# Scoped synthetic policy, never applied to hosted configuration.
python3 - "$tmp/api-policy.json" <<'PY'
import json,sys
policy={"Approved":True,"Receipt":{"Approved":True,"Series":"TEST","SellerLegalName":"Test seller","SellerAddress":"Test address","Gstin":"TESTGSTIN"},"Categories":{"food":{"Treatment":"IntraState","PriceMode":"Exclusive","CgstBps":250,"SgstBps":250,"IgstBps":0}}}
import os
policy["SessionOpeningEnabled"]=os.environ.get('WTR_BILLING_MODE')=='session'
json.dump({"Billing":{"Policies":{"71000000-0000-0000-0000-000000000001":{"74000000-0000-0000-0000-000000000001":policy}}}},open(sys.argv[1],"w"))
PY
export Realtime__LiveTablesEnabled=true Realtime__OrdersEnabled=true Realtime__KotEnabled=true
export ASPNETCORE_ENVIRONMENT=Testing ASPNETCORE_URLS=http://127.0.0.1:5001
dotnet build "$tmp/backend/src/HospitalityOS.Api/HospitalityOS.Api.csproj" -o "$tmp/api" > "$RUNNER_TEMP/wtr-browser-results/build.log" 2>&1
python3 - "$tmp/api/appsettings.Testing.json" "$tmp/api-policy.json" <<'PY'
import json,sys,pathlib
p=pathlib.Path(sys.argv[1]);d=json.loads(p.read_text()) if p.exists() else {};d.update(json.load(open(sys.argv[2])));p.write_text(json.dumps(d))
PY
(cd "$tmp/api" && exec dotnet HospitalityOS.Api.dll) > "$RUNNER_TEMP/wtr-browser-results/api.log" 2>&1 &
api_pid=$!
cd "$tmp/frontend"
npm ci
npm install --prefix e2e --no-save --package-lock=false @playwright/test@1.56.1
./e2e/node_modules/.bin/playwright install --with-deps chromium
npm start -- --configuration browserFixture --host 127.0.0.1 --port 4200 > "$RUNNER_TEMP/wtr-browser-results/angular.log" 2>&1 &
ui_pid=$!
for url in http://127.0.0.1:5001/api/tenants http://127.0.0.1:4200/login; do
  ready=false
  for attempt in $(seq 1 180); do
    status="$(curl -s -o /dev/null -w '%{http_code}' "$url" || true)"
    if [[ "$status" == 200 || "$status" == 401 ]]; then ready=true; break; fi
    sleep 1
  done
  [[ "$ready" == true ]] || exit 1
done
export WTR_BROWSER_REPORT="$RUNNER_TEMP/wtr-browser-results/browser.json"
./e2e/node_modules/.bin/playwright test --config=e2e/wtr-isolated.config.cjs
python3 - "$WTR_BROWSER_REPORT" <<'PY'
import json,sys
r=json.load(open(sys.argv[1]))
assert r['stats']['expected']==1 and r['stats']['unexpected']==0 and r['stats']['skipped']==0,r['stats']
PY
if [[ "${WTR_BILLING_MODE:-legacy}" == session ]]; then
  psql -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE visit uuid; invoice uuid;
BEGIN
 SELECT session_id INTO STRICT visit FROM public.waiter_opening_operations WHERE tenant_id='71000000-0000-0000-0000-000000000001';
 SELECT id INTO STRICT invoice FROM public.restaurant_bills WHERE session_id=visit AND status='paid' AND total_minor=62000;
 IF NOT public.session_ready_to_close(visit)
 OR (SELECT count(*) FROM public.restaurant_bill_orders WHERE bill_id=invoice)<>2
 OR (SELECT count(*) FROM public.restaurant_bill_payments WHERE bill_id=invoice)<>2
 OR (SELECT count(*) FROM public.session_bill_request_receipts WHERE session_id=visit)<>2
 OR NOT EXISTS(SELECT FROM public.dining_sessions WHERE id=visit AND billing_mode='session' AND closed_at IS NOT NULL)
 OR NOT EXISTS(SELECT FROM public.dining_session_table_assignments a JOIN public.live_dining_tables l USING(table_id)
               WHERE a.session_id=visit AND a.released_at IS NOT NULL AND l.status='available')
 THEN RAISE EXCEPTION 'Session checkout persistence mismatch'; END IF;
END $$;
SQL
  exit 0
fi
# Assert persistence independently of the HTTP responses.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE visit uuid;
BEGIN
 SELECT session_id INTO STRICT visit FROM public.waiter_opening_operations WHERE tenant_id='71000000-0000-0000-0000-000000000001';
 IF (SELECT count(*) FROM public.dining_session_customers WHERE session_id=visit)<>1 THEN RAISE EXCEPTION 'customer link missing'; END IF;
 IF (SELECT count(*) FROM public.restaurant_orders WHERE session_id=visit)<>51 THEN RAISE EXCEPTION 'order count mismatch'; END IF;
 IF (SELECT count(*) FROM public.restaurant_kot_tickets k JOIN public.restaurant_orders o ON o.id=k.order_id WHERE o.session_id=visit AND k.status='preparing')<>1 THEN RAISE EXCEPTION 'KOT status mismatch'; END IF;
 IF (SELECT count(*) FROM public.restaurant_kot_tickets k JOIN public.restaurant_orders o ON o.id=k.order_id WHERE o.session_id=visit AND k.status='served' AND k.created_by='72000000-0000-0000-0000-000000000001')<>2 THEN RAISE EXCEPTION 'waiter dispatch missing'; END IF;
 IF (SELECT count(*) FROM public.restaurant_kot_lines l JOIN public.restaurant_kot_tickets k ON k.id=l.ticket_id JOIN public.restaurant_orders o ON o.id=k.order_id WHERE o.session_id=visit AND k.station_name='Browser drinks' AND l.item_name='Browser Coffee' AND l.variant_name='Large' AND l.quantity=1 AND l.modifiers @> '[{"groupName":"Extras","optionName":"Extra milk"}]'::jsonb)<>1 THEN RAISE EXCEPTION 'coffee snapshot mismatch'; END IF;
 IF (SELECT count(*) FROM public.restaurant_kot_lines l JOIN public.restaurant_kot_tickets k ON k.id=l.ticket_id JOIN public.restaurant_orders o ON o.id=k.order_id WHERE o.session_id=visit AND k.status='served' AND k.station_name='Browser kitchen' AND l.item_name='Browser Tea' AND l.quantity=2 AND l.notes='Waiter browser note')<>1 THEN RAISE EXCEPTION 'tea snapshot mismatch'; END IF;
 IF (SELECT count(*) FROM public.restaurant_bills b JOIN public.restaurant_orders o ON o.id=b.order_id WHERE o.session_id=visit AND b.status='paid')<>1 THEN RAISE EXCEPTION 'paid bill missing'; END IF;
 IF (SELECT count(*) FROM public.restaurant_customers WHERE tenant_id='71000000-0000-0000-0000-000000000001' AND phone='+919876543210')<>1 THEN RAISE EXCEPTION 'customer missing or duplicated'; END IF;
END $$;
SQL
