"""Check committed safe defaults; environment overrides need separate deployment review."""
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]/"backend/src/HospitalityOS.Api"
FLAGS={"Database":["AutoMigrate"],"Orders":["Enabled"],"Kot":["Enabled"],"Billing":["Enabled","IssuanceEnabled","PaymentsEnabled","SettlementEnabled"],"Realtime":["LiveTablesEnabled","OrdersEnabled","KotEnabled"],"EmployeeInvitations":["IntentEnabled","DeliveryEnabled","AcceptanceEnabled"]}
def check(base,override):
    errors=[]
    for section,keys in FLAGS.items():
        b=base.get(section,{})
        o=override.get(section,{})
        if not isinstance(b,dict) or not isinstance(o,dict):
            errors.append(section+" invalid section")
            continue
        for key in keys:
            if b.get(key) is not False or o.get(key,b.get(key)) is not False:
                errors.append(section+":"+key+" must be explicitly false in base and false in effective profile")
    return errors
def main():
    base=json.loads((ROOT/"appsettings.json").read_text())
    for path in [ROOT/"appsettings.json",*sorted(ROOT.glob("appsettings.*.json"))]:
        errors=check(base,json.loads(path.read_text()))
        if errors:
            raise SystemExit(path.name+": "+"; ".join(errors))
    print("Committed release defaults are disabled. Runtime overrides not verified.")
if __name__=="__main__":
    main()
