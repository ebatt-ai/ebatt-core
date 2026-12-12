#!/usr/bin/env bash
# rebuild-arch-status.sh — regenerate the inline "## Architecture Status" section
# of CLAUDE.md from per-spec files under docs/architecture-status/.
#
# Each spec lives in its own file (docs/architecture-status/<SPEC-ID>.md) with
# YAML frontmatter containing `deployed: YYYY-MM-DD`. This script sorts entries
# by `deployed` descending and inlines the top N into CLAUDE.md between the
# markers <!-- ARCH-STATUS-START --> and <!-- ARCH-STATUS-END -->.
#
# WHY: Concurrent iwo-dbos specs each used to edit the same line of CLAUDE.md,
# which caused git merge conflicts. Per-spec files eliminate the shared edit
# point. This script's output is deterministic — running it twice produces
# byte-identical results, so two branches that both regenerate produce the
# same bytes and merge cleanly.
#
# The default is TOP_N=0 — index only, no entries inlined. Inlining N entries
# costs every `claude -p` dispatch the full prefix of those entries on every
# turn, which measured ~73 kB (~18k tokens) at the old default of 5. The
# per-spec files are the durable record and agents read them on demand.
#
# USAGE:
#   scripts/rebuild-arch-status.sh           # default: index pointer only
#   ARCH_STATUS_TOP_N=5 scripts/rebuild-arch-status.sh   # inline top 5
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Optional first arg: explicit path to the CLAUDE.md to rewrite. Defaults to
# the repo's CLAUDE.md. The git merge driver passes the temp $CURRENT path
# here so the rebuild operates on the merge result, not on the pre-merge file.
CLAUDE_MD="${1:-${REPO_ROOT}/CLAUDE.md}"
STATUS_DIR="${REPO_ROOT}/docs/architecture-status"
TOP_N="${ARCH_STATUS_TOP_N:-0}"
START_MARKER='<!-- ARCH-STATUS-START -->'
END_MARKER='<!-- ARCH-STATUS-END -->'

if [[ ! -f "$CLAUDE_MD" ]]; then
  echo "error: CLAUDE.md not found at $CLAUDE_MD" >&2
  exit 1
fi
if [[ ! -d "$STATUS_DIR" ]]; then
  echo "error: docs/architecture-status/ not found at $STATUS_DIR" >&2
  exit 1
fi
if ! grep -q "$START_MARKER" "$CLAUDE_MD"; then
  echo "error: $START_MARKER not found in CLAUDE.md — first-time install?" >&2
  echo "       run: scripts/rebuild-arch-status.sh --install" >&2
  exit 1
fi

# Render the rebuild via Python — bash struggles with multi-line YAML extraction.
python3 - "$STATUS_DIR" "$TOP_N" "$CLAUDE_MD" "$START_MARKER" "$END_MARKER" <<'PY'
import re
import sys
from pathlib import Path

status_dir = Path(sys.argv[1])
top_n = int(sys.argv[2])
claude_md = Path(sys.argv[3])
start_marker = sys.argv[4]
end_marker = sys.argv[5]

FRONT_RE = re.compile(r'^---\n(.*?)\n---\n', re.DOTALL)
KEY_RE = re.compile(r'^([a-z_]+):\s*(.*?)\s*$', re.MULTILINE)

entries = []
for path in sorted(status_dir.glob('*.md')):
    if path.name.startswith('_'):
        continue
    text = path.read_text()
    m = FRONT_RE.match(text)
    if not m:
        print(f'warning: {path.name} has no frontmatter — skipping', file=sys.stderr)
        continue
    fm = dict(KEY_RE.findall(m.group(1)))
    deployed = fm.get('deployed', '0000-00-00')
    body = text[m.end():].rstrip() + '\n'
    entries.append((deployed, path.stem, body))

# Sort: newest first, ties broken by spec ID descending (stable, deterministic)
entries.sort(key=lambda e: (e[0], e[1]), reverse=True)
total = len(entries)

rendered = [start_marker, '']
for deployed, spec_id, body in entries[:top_n]:
    rendered.append(body.rstrip())
    rendered.append('')
if top_n <= 0:
    rendered.append(
        '_Index only — per-spec as-built entries live in '
        '[`docs/architecture-status/`](docs/architecture-status/), one file per spec. '
        'Set `ARCH_STATUS_TOP_N` to inline the N most recent._'
    )
else:
    rendered.append(
        f'_Showing {min(top_n, total)} most recent of {total} entries. '
        f'Full history: [`docs/architecture-status/`](docs/architecture-status/)._'
    )
rendered.append(end_marker)
new_block = '\n'.join(rendered) + '\n'

src = claude_md.read_text()
pattern = re.compile(
    re.escape(start_marker) + r'.*?' + re.escape(end_marker) + r'\n?',
    re.DOTALL,
)
if not pattern.search(src):
    print(f'error: markers not found in CLAUDE.md', file=sys.stderr)
    sys.exit(1)
out = pattern.sub(new_block, src, count=1)
claude_md.write_text(out)
print(f'rebuilt CLAUDE.md ## Architecture Status: {min(top_n, total)} of {total} entries inlined')
PY
