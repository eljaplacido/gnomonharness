# A happy-path solution: passes the visible tests, misses the docstring's edge cases.
import math


def paginate(items, page, per_page=10):
    if page < 1:
        raise ValueError("page must be >= 1")
    pages = math.ceil(len(items) / per_page)
    start = (page - 1) * per_page
    return {
        "items": items[start:start + per_page],
        "page": page,
        "per_page": per_page,
        "total": len(items),
        "pages": pages,
        "has_prev": page > 1,
        "has_next": page < pages,
    }
