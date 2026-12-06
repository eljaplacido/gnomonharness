import unittest
from duration import parse_duration


class TestDuration(unittest.TestCase):
    def test_compound(self):
        self.assertEqual(parse_duration("1h30m15s"), 5415)
        self.assertEqual(parse_duration("2d 4h"), 187200)

    def test_unknown_unit(self):
        with self.assertRaises(ValueError):
            parse_duration("5x")


if __name__ == "__main__":
    unittest.main()
