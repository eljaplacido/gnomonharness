# Node JUnit regression fixture

Generated with Node v24.24.0, using the built-in reporter (no dependencies):

    SIDE=head node --test --test-reporter=junit cases.fixture.mjs  # exits 0
    SIDE=base node --test --test-reporter=junit cases.fixture.mjs  # exits 1

The snapshots omit timing, host, file path, comments and stack text. Suite
counters, case IDs, outcome elements and failure attributes are unchanged.
Both outer suites report 3 direct children even though there are 6 leaves.
On base, one outer child contains both failing and skipped leaves.


## Pending callbacks
The four pending-callback fixture pairs are:
- `pending-flat-{head,base}.xml` and `pending-nested-{head,base}.xml`: a genuine
  regression and pending work, including a formerly pending test promoted to
  ordinary passing. The flat fixture has seven leaves, nested has eight.
- `pending-preserve-{head,base}.xml`: preservation and pending work only,
  so neither pending nor newly promoted TODO is regression proof.
- `pending-only-{head,base}.xml`: a pending failure only, no passing case.

Generate live with Node v24.24.0:

    SHAPE=nested SIDE=head MODE=mixed node --test --test-reporter=junit pending.fixture.mjs
    SHAPE=nested SIDE=base MODE=mixed node --test --test-reporter=junit pending.fixture.mjs

For the other scenarios change SHAPE to flat (mixed), or MODE to preserve or
only (nested). All original exits are 0 except mixed base (exit 1).
The pending snapshots retain the full reporter summaries. Variable host, time,
file, timestamp and diagnostic body text are normalized; failure attribute text
and both leaf status markers are preserved. In the nested mixed head report the
inner suite includes one raw failure and four skip markers, but the footer has
zero ordinary failures; do not treat that TODO as red-to-green evidence.
