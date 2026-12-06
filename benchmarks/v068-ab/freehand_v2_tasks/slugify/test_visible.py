import unittest
from slugify import slugify


class TestSlugify(unittest.TestCase):
    def test_basic(self):
        self.assertEqual(slugify("Hello, World!"), "hello-world")
        self.assertEqual(slugify("a---b___c"), "a-b-c")

    def test_truncate(self):
        self.assertEqual(slugify("alpha beta gamma", max_len=11), "alpha-beta")


if __name__ == "__main__":
    unittest.main()
