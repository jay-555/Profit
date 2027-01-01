import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location("defaults",Path(__file__).with_name("check-release-defaults.py"))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
class DefaultsTests(unittest.TestCase):
    def base(self):
        return {s:{k:False for k in keys} for s,keys in m.FLAGS.items()}
    def test_inherited_safe(self):
        self.assertEqual(m.check(self.base(),{}),[])
    def test_each_enabled(self):
        for s,keys in m.FLAGS.items():
            for k in keys:
                self.assertTrue(m.check(self.base(),{s:{k:True}}))
    def test_missing_and_string(self):
        b=self.base()
        del b["Billing"]["Enabled"]
        self.assertTrue(m.check(b,{}))
        self.assertTrue(m.check(self.base(),{"Database":{"AutoMigrate":"false"}}))
    def test_invalid_section(self):
        self.assertTrue(m.check(self.base(),{"Billing":None}))
if __name__=="__main__":
    unittest.main()
