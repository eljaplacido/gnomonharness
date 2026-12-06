def slugify(text, max_len=32):
    """Convert `text` to a lowercase ASCII kebab-case slug.

    - First normalise with Unicode NFKD and drop every non-ASCII character, so
      accented letters keep their base letter ('Cafe' from 'Café') and
      compatibility forms decompose (the ligature 'ﬁ' becomes 'fi').
    - Lowercase. Every run of characters other than a-z and 0-9 becomes a
      single '-'. Strip leading and trailing '-'.
    - If the slug is longer than `max_len`, cut it to `max_len` characters and
      then strip any trailing '-'.
    - Raise TypeError if `text` is not a str.
    - Raise ValueError if `max_len` is not an int >= 1 (bool is not an int
      here), or if the resulting slug is empty.
    """
    raise NotImplementedError
