def parse_csv_line(line):
    """Parse one CSV record (RFC 4180 rules, no line breaks) into a list of str fields.

    - Fields are separated by ','. The empty line is one empty field: [''].
      A trailing ',' ends with an empty field: 'a,' -> ['a', ''].
    - A field may be enclosed in double quotes. Inside quotes a ',' is literal
      and '""' is one literal '"'. The quotes themselves are not part of the value.
    - A closing quote must be followed immediately by ',' or the end of the
      line; anything else ('"a"b') raises ValueError.
    - A '"' inside an unquoted field ('a"b') raises ValueError.
    - An unterminated quoted field raises ValueError.
    - Whitespace is data: it is never stripped.
    - Raise TypeError if `line` is not a str.
    """
    raise NotImplementedError
