import unittest
from interval import merge_intervals


class TestInterval(unittest.TestCase):
    def test_overlapping(self):
        self.assertEqual(merge_intervals([(6, 8), (1, 3), (2, 4)]), [(1, 4), (6, 8)])

    def test_empty(self):
        self.assertEqual(merge_intervals([]), [])

    def test_reversed_bounds(self):
        with self.assertRaises(ValueError):
            merge_intervals([(5, 2)])


if __name__ == "__main__":
    unittest.main()
