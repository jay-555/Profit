import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location("readiness",Path(__file__).with_name("check-pos-staging-readiness.py"))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class GateTests(unittest.TestCase):
    def complete(self):
        return {"format":1,"target":"isolated-staging","candidate_commit":"a"*40,"gates":{k:{"verified":True,"evidence":"review reference"} for k in m.REQUIRED}}
    def test_each_missing_evidence(self):
        for key in m.REQUIRED:
            d=self.complete()
            d["gates"][key]["evidence"]=" "
            self.assertIn(key,m.check(d))
    def test_false_gate(self):
        d=self.complete()
        d["gates"]["green_ci"]["verified"]=False
        self.assertIn("green_ci",m.check(d))
    def test_unverified_target(self):
        d=self.complete()
        d["target"]="production"
        self.assertTrue(m.check(d))
    def test_missing_gate(self):
        d=self.complete()
        del d["gates"]["verified_restore"]
        with self.assertRaises(ValueError):
            m.check(d)
    def test_complete_evidence(self):
        self.assertEqual(m.check(self.complete()),[])
if __name__=="__main__":
    unittest.main()
