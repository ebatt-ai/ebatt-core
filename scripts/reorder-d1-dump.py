#!/usr/bin/env python3
"""
Reorder a wrangler d1 export dump so parent tables precede children,
bypassing D1's CREATE-TABLE-time FK existence check.

Input  (stdin/argv[1]): ebatt-users-backup.sql
Output (argv[2]):       ebatt-users-backup.reordered.sql

Forward-ref fixes:
  - datasheet_extractions moved before batteries
  - quote_responses moved before quote_requests
  - project_contexts moved before quote_requests
"""
import re
import sys

SRC = sys.argv[1]
DST = sys.argv[2]

with open(SRC, "r") as f:
    lines = f.read().splitlines(keepends=True)

CREATE_TABLE_RE = re.compile(r'^CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)"?')
INDEX_OR_TRIGGER_RE = re.compile(
    r"^CREATE\s+(?:UNIQUE\s+)?(?:INDEX|TRIGGER|VIEW)", re.IGNORECASE
)

# Scan: (line_idx_0based, table_name)
table_starts = [
    (i, m.group(1))
    for i, ln in enumerate(lines)
    for m in [CREATE_TABLE_RE.match(ln)]
    if m
]

# Find first INDEX/TRIGGER/VIEW line → end of the table-block region.
post_start = next(
    (i for i, ln in enumerate(lines) if INDEX_OR_TRIGGER_RE.match(ln)), len(lines)
)

# Preamble = everything before first CREATE TABLE.
first_table_line = table_starts[0][0]
preamble = lines[:first_table_line]
postamble = lines[post_start:]

# Build name → (start, end_exclusive). End = start of next table OR post_start.
blocks = {}
for idx, (start, name) in enumerate(table_starts):
    end = table_starts[idx + 1][0] if idx + 1 < len(table_starts) else post_start
    assert name not in blocks, f"duplicate table name in dump: {name}"
    blocks[name] = (start, end)

# Ordered list of table names in original file order.
ordered_names = [name for _, name in table_starts]

# Moves: table → target (insert immediately BEFORE target).
moves = {
    "datasheet_extractions": "batteries",
    "quote_responses": "quote_requests",
    "project_contexts": "quote_requests",
}

# Validate all referenced names exist.
for src, dst in moves.items():
    assert src in blocks, f"missing source block: {src}"
    assert dst in blocks, f"missing target block: {dst}"

# Build new ordering: walk ordered_names, skip tables being moved, and when we
# hit the target, emit the moved tables first (in a stable order).
moves_by_target = {}
for src, dst in moves.items():
    moves_by_target.setdefault(dst, []).append(src)

new_order = []
to_move = set(moves.keys())
for name in ordered_names:
    if name in to_move:
        continue  # will be emitted at its new home
    if name in moves_by_target:
        for moved in moves_by_target[name]:
            new_order.append(moved)
    new_order.append(name)

# Sanity: same set of names, same count, no dupes.
assert set(new_order) == set(ordered_names), "reordering dropped or duplicated tables"
assert len(new_order) == len(ordered_names), "reordering changed count"

# Emit.
out = []
out.extend(preamble)
for name in new_order:
    start, end = blocks[name]
    out.extend(lines[start:end])
out.extend(postamble)

with open(DST, "w") as f:
    f.writelines(out)

# Report.
print(f"[reorder] input  : {SRC} ({len(lines)} lines)")
print(f"[reorder] output : {DST} ({len(out)} lines)")
print(f"[reorder] tables : {len(ordered_names)} blocks")
print(f"[reorder] moves  : {moves}")
for name in ["datasheet_extractions", "batteries", "quote_responses", "project_contexts", "quote_requests"]:
    print(f"[reorder] new position of {name}: index {new_order.index(name)}")
