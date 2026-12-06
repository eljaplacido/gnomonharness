import unittest
from semver import compare_versions


class TestSemver(unittest.TestCase):
    def test_core(self):
        self.assertEqual(compare_versions("1.2.3", "1.2.10"), -1)
        self.assertEqual(compare_versions("2.0.0", "1.9.9"), 1)
        self.assertEqual(compare_versions("1.0.0", "1.0.0"), 0)

    def test_invalid(self):
        with self.assertRaises(ValueError):
            compare_versions("1.0", "1.0.0")


if __name__ == "__main__":
    unittest.main()
