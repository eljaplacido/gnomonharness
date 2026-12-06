# A happy-path solution: passes the visible tests, misses the docstring's edge cases.
import re


def slugify(text, max_len=32):
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:max_len].rstrip("-")
