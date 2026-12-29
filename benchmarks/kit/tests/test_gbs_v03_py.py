import unittest
import sys
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(KIT))

import gbs_quant_floor  # noqa: E402
import gbs_atif_parity  # noqa: E402


class TestGbsV03Suites(unittest.TestCase):
    def test_quant_floor_self_test_and_crossover(self):
        res = gbs_quant_floor.run_self_test()
        self.assertTrue(res["pass"])
        self.assertEqual(res["probe_passed"], "12/12")
        self.assertTrue(res["negative_control"]["caught_malformed_json"])
        self.assertTrue(res["negative_control"]["caught_duplicate_loop"])
        self.assertTrue(res["negative_control"]["caught_hallucinated_tool"])
        self.assertTrue(res["crossover_examples"]["qwen4_35b_nvfp4"]["beats_solo_cloud_on_cost_and_wall"])
        self.assertFalse(res["crossover_examples"]["qwen35_9b_q4"]["beats_solo_cloud_on_cost_and_wall"])

    def test_atif_parity_self_test_and_negative_control(self):
        res = gbs_atif_parity.run_self_test()
        self.assertTrue(res["pass"])
        self.assertTrue(res["valid_check"]["valid"])
        self.assertTrue(res["negative_control"]["caught_unpaired_tool_call"])


if __name__ == "__main__":
    unittest.main()
