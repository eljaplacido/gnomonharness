import unittest
from csvline import parse_csv_line


class TestCsvLine(unittest.TestCase):
    def test_plain(self):
        self.assertEqual(parse_csv_line("a,b,c"), ["a", "b", "c"])

    def test_quoted(self):
        self.assertEqual(parse_csv_line('"a,b",c'), ["a,b", "c"])
        self.assertEqual(parse_csv_line('x,"he said ""hi""",y'), ["x", 'he said "hi"', "y"])


if __name__ == "__main__":
    unittest.main()
