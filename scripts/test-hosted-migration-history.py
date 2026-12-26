import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("compare_history", Path(__file__).with_name("compare-hosted-migration-history.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class HistoryTests(unittest.TestCase):
    def test_drift(self):
        a = [{"version":"20261203000001","name":"base"},{"version":"20261203000002","name":"local"},{"version":"20261203000003","name":"expected"}]
        b = [{"version":"20261203000001","name":"base"},{"version":"20261203000003","name":"different"},{"version":"20261203000004","name":"legacy"}]
        r = module.compare(a,b)
        for key in ("matching_unverified","repository_only","hosted_only","name_conflicts"):
            self.assertEqual(len(r[key]),1)
        self.assertEqual(r["decision"],"BLOCKED_UNVERIFIED_PROVENANCE")
    def test_exact_match_not_approval(self):
        a = [{"version":"20261203000001","name":"base"}]
        self.assertEqual(module.compare(a,a)["decision"],"BLOCKED_UNVERIFIED_PROVENANCE")
    def test_duplicate(self):
        row = {"version":"20261203000001","name":"base"}
        with self.assertRaises(ValueError):
            module.compare([row],[row,row])
    def test_malformed(self):
        with self.assertRaises(ValueError):
            module.compare([], [{"version":"bad","name":"base"}])
    def test_empty_history(self):
        a = [{"version":"20261203000001","name":"base"}]
        self.assertEqual(module.compare(a,[])["repository_only"],a)

if __name__ == "__main__":
    unittest.main()
