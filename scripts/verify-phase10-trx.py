"""Fail closed unless every required disposable integration fixture passed once."""
import sys
import xml.etree.ElementTree as ET
from collections import Counter

required = {
    "LifecycleConcurrencyAndIsolation",
    "LifecyclePricingIsolationAndRaces",
    "DatabaseBackedAuthenticatedHttpLifecycle",
    "DatabaseBackedConcurrentOrdersAndDiningNotifications",
    "DispatchRoutingSnapshotsAndConcurrentRetries",
}
root = ET.parse(sys.argv[1]).getroot()
rows = root.findall(".//{*}UnitTestResult")
names = Counter(row.get("testName", "").rsplit(".", 1)[-1] for row in rows)
if names != Counter(required) or any(row.get("outcome") != "Passed" for row in rows):
    raise SystemExit(f"Required integration fixtures missing, duplicated or unsuccessful: {[(r.get('testName'), r.get('outcome')) for r in rows]}")
print("All five named disposable integration fixtures passed exactly once.")
