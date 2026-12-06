import unittest
from envsubst import expand_template


class TestEnvSubst(unittest.TestCase):
    def test_expand(self):
        self.assertEqual(expand_template("hi ${NAME}!", {"NAME": "gnomon"}), "hi gnomon!")

    def test_default(self):
        self.assertEqual(expand_template("${HOST:-localhost}:${PORT:-8080}", {"PORT": "9000"}), "localhost:9000")

    def test_missing(self):
        with self.assertRaises(ValueError):
            expand_template("${MISSING}", {})


if __name__ == "__main__":
    unittest.main()
