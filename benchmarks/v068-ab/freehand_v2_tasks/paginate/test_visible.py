import unittest
from paginate import paginate


class TestPaginate(unittest.TestCase):
    def test_last_page(self):
        r = paginate(list(range(25)), 3)
        self.assertEqual(r["items"], [20, 21, 22, 23, 24])
        self.assertEqual(r["pages"], 3)
        self.assertTrue(r["has_prev"])
        self.assertFalse(r["has_next"])

    def test_page_zero(self):
        with self.assertRaises(ValueError):
            paginate([1, 2, 3], 0)


if __name__ == "__main__":
    unittest.main()
