def merge_intervals(intervals):
    """Merge overlapping or adjacent closed integer intervals.

    `intervals` is an iterable of (start, end) pairs; each pair may be a tuple
    or a list, and both bounds are inclusive ints.

    - Two intervals merge when they overlap OR are adjacent: [1, 3] and [4, 6]
      are adjacent (no integer lies between them) and merge to (1, 6).
    - Return a NEW list of (start, end) tuples sorted by start. The input is
      never modified.
    - Empty input returns [].
    - Raise ValueError when a pair has start > end, when a bound is not an int
      (bool is NOT accepted as an int, and neither is float), or when an item
      is not a pair of exactly two values.
    """
    raise NotImplementedError
