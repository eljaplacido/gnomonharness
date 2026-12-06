def paginate(items, page, per_page=10):
    """Return one page of the sequence `items` as a dict.

    The dict has exactly these keys:
        "items":    the page's elements, always as a list
        "page":     page
        "per_page": per_page
        "total":    len(items)
        "pages":    the number of pages, ceil(total / per_page); 0 when items is empty
        "has_prev": True when page > 1
        "has_next": True when page < pages

    - Pages are numbered from 1. `page` and `per_page` must be ints (bool is
      not an int here); page >= 1 and 1 <= per_page <= 100, else ValueError.
    - Page 1 is always valid, even when items is empty (it is then an empty
      page). Any other page beyond `pages` raises ValueError.
    """
    raise NotImplementedError
