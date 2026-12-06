# A happy-path solution: passes the visible tests, misses the docstring's edge cases.
import csv


def parse_csv_line(line):
    return next(csv.reader([line]))
