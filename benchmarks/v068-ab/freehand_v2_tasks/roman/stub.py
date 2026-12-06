def to_roman(n):
    """Return the canonical Roman numeral for `n`.

    - `n` must be an int from 1 to 3999 inclusive; bool is not accepted.
      Anything else raises ValueError.
    - Canonical form uses the subtractive pairs IV, IX, XL, XC, CD, CM and
      never repeats a symbol more than three times: 1994 -> 'MCMXCIV'.
    """
    raise NotImplementedError


def from_roman(s):
    """Return the int value of the canonical Roman numeral `s`.

    - Only canonical, uppercase numerals for 1..3999 are accepted: `s` is
      valid exactly when to_roman(value) == s. So 'IIII', 'VV', 'IC', 'XM',
      'MMMM', 'iv' and '' all raise ValueError.
    - Raise ValueError if `s` is not a str.
    """
    raise NotImplementedError
