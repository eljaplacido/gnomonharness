def parse_duration(spec):
    """Parse a compound duration such as '1h30m15s' or '2d 4h' into whole seconds (int).

    - A duration is one or more tokens; a token is one or more ASCII digits
      (0-9 only: no sign, no decimal point, no other Unicode digits) followed
      immediately by a lowercase unit: d (86400), h (3600), m (60), s (1).
    - Tokens may be separated by spaces; leading and trailing whitespace is
      ignored. Whitespace inside a token ('1 h') is not allowed.
    - Each unit appears at most once, and units appear in descending order
      (d before h before m before s): '30m1h' is invalid.
    - Raise TypeError if `spec` is not a str (bytes included).
    - Raise ValueError for every malformed string, including '' and '   '.
    """
    raise NotImplementedError
