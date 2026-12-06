import re

_UNITS = {"d": 86400, "h": 3600, "m": 60, "s": 1}
_ORDER = "dhms"
_TOKEN = re.compile(r"([0-9]+)([dhms])")


def parse_duration(spec):
    if not isinstance(spec, str):
        raise TypeError("spec must be a str")
    body = spec.strip()
    if not body:
        raise ValueError("empty duration")
    total = 0
    last = -1
    pos = 0
    while pos < len(body):
        if pos > 0:
            while pos < len(body) and body[pos] == " ":
                pos += 1
        m = _TOKEN.match(body, pos)
        if not m:
            raise ValueError(f"malformed duration: {spec!r}")
        unit = m.group(2)
        rank = _ORDER.index(unit)
        if rank <= last:
            raise ValueError(f"unit {unit!r} repeated or out of order")
        last = rank
        total += int(m.group(1)) * _UNITS[unit]
        pos = m.end()
    return total
