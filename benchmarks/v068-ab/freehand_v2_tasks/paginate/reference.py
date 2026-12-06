def _is_int(x):
    return isinstance(x, int) and not isinstance(x, bool)


def paginate(items, page, per_page=10):
    if not _is_int(page) or page < 1:
        raise ValueError("page must be an int >= 1")
    if not _is_int(per_page) or not 1 <= per_page <= 100:
        raise ValueError("per_page must be an int from 1 to 100")
    total = len(items)
    pages = -(-total // per_page)
    if page != 1 and page > pages:
        raise ValueError("page out of range")
    start = (page - 1) * per_page
    return {
        "items": list(items[start:start + per_page]),
        "page": page,
        "per_page": per_page,
        "total": total,
        "pages": pages,
        "has_prev": page > 1,
        "has_next": page < pages,
    }
