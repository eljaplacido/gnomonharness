def parse_csv_line(line):
    if not isinstance(line, str):
        raise TypeError("line must be a str")
    fields = []
    i, n = 0, len(line)
    while True:
        if i < n and line[i] == '"':
            i += 1
            buf = []
            while True:
                if i >= n:
                    raise ValueError("unterminated quoted field")
                if line[i] == '"':
                    if i + 1 < n and line[i + 1] == '"':
                        buf.append('"')
                        i += 2
                        continue
                    i += 1
                    break
                buf.append(line[i])
                i += 1
            if i < n and line[i] != ",":
                raise ValueError("text after closing quote")
            fields.append("".join(buf))
        else:
            j = line.find(",", i)
            end = n if j < 0 else j
            field = line[i:end]
            if '"' in field:
                raise ValueError("quote inside unquoted field")
            fields.append(field)
            i = end
        if i >= n:
            return fields
        i += 1  # skip the comma; a field always follows it
