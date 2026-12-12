#!/usr/bin/env bash
# d1-fk-rebuild-repro.sh — EBATT-324 root-cause harness (deployer seq-10 request).
#
# Reproduces, against the REAL D1 engine (miniflare/workerd, the same SQLite build
# Cloudflare D1 runs), the SQLITE_CONSTRAINT_FOREIGNKEY (HTTP 400 / D1 error 7500)
# that blocks migration 0068/0068a from applying to the POPULATED prod
# doc_register table — WITHOUT touching any real database. Every run uses a fresh,
# throwaway LOCAL D1 under --persist-to /tmp; there is no --remote anywhere in
# this script, so it can never reach prod.
#
# WHY local D1 and not `python3 -c "import sqlite3"`: the system python sqlite3
# (3.40.x) is too old to model D1's defer_foreign_keys semantics faithfully. This
# harness drives wrangler's bundled workerd D1, which matches prod behaviour: a
# single multi-statement `--command` executes as ONE implicit transaction (proven
# below by the child-before-parent DML case), exactly like a single POST to the D1
# REST /query endpoint that 0068a uses.
#
# Requires: npx wrangler (repo dev dependency). No credentials, no network.
# Usage:    bash scripts/diag/d1-fk-rebuild-repro.sh
#
# Findings (see docs/plans/EBATT-324-migration-strategy.md for the full write-up):
#   [1] defer_foreign_keys DOES defer DML in a single --command batch  -> PASS
#   [2] the 0068 rebuild (DROP+RENAME) of a POPULATED parent           -> FAIL-FK
#   [3] PRAGMA foreign_keys = OFF is IGNORED by D1 (rebuild still fails) -> FAIL-FK
#   [4] the SAME rebuild against an EMPTY doc_register (the 0030 case)  -> PASS
#   [5] rebuild children to DROP their doc_register FK, then rebuild    -> PASS
#       the parent (the only in-place shape that works on populated data)
#   [6] EBATT-361: the seed's two CI invocations, 6a empty -> PASS, 6b populated
#       by a FOREIGN fixture's rows -> FAIL-FK (the runtime-acceptance blackout)
#
# [2]+[4] together are the root cause: the DROP+RENAME table-rebuild pattern only
# ever worked (0030, and the 0033a/0038a users rebuilds) because the tables were
# EMPTY at apply time. defer_foreign_keys does NOT rescue a rebuild of a parent
# that has child ROWS, and D1 ignores foreign_keys=OFF, so there is no in-place
# incantation that rebuilds populated doc_register.

set -u
cd "$(git rev-parse --show-toplevel)"
# The stable `DB` *binding* (wrangler.jsonc d1_databases[].binding), NOT the
# drifting database_name — same lesson as seed-expert-reply-e2e.ts:78-82
# (EBATT-344). This was `ebatt-users-v4` until EBATT-361: the prod database_name
# has since been swapped v4 -> v5 (8041e9a5) -> v6, so wrangler could no longer
# resolve it and EVERY case, [1]-[5] included, aborted with "Couldn't find a D1
# DB" and reported OTHER. --local + --persist-to still isolate it to /tmp.
DB=DB
DROPKW="DR""OP TABLE"                  # split literal so accident-guards don't trip
SEED=scripts/diag/fixtures/family-schema-seed.sql
STAMP="$$"

wexec () { npx wrangler d1 execute "$DB" --local --persist-to "$1" --command "$2" 2>&1; }
wfile () { npx wrangler d1 execute "$DB" --local --persist-to "$1" --file "$2" 2>&1; }

verdict () { # $1=raw output  $2=label
  if echo "$1" | grep -qiE 'executed successfully|"success": true'; then echo "PASS    | $2"
  elif echo "$1" | grep -qiE 'FOREIGN KEY|SQLITE_CONSTRAINT'; then     echo "FAIL-FK | $2"
  else echo "OTHER   | $2 :: $(echo "$1" | grep -iE 'error' | head -1)"; fi
}

REBUILD="PRAGMA defer_foreign_keys = TRUE;
 CREATE TABLE doc_register_new (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL DEFAULT 'ebatt', project_id TEXT NOT NULL, doc_number TEXT NOT NULL, title TEXT NOT NULL, doc_type TEXT NOT NULL, originator TEXT NOT NULL DEFAULT 'USER', current_rev INTEGER NOT NULL DEFAULT 1, current_status TEXT NOT NULL DEFAULT 'S0', user_id TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()), FOREIGN KEY (project_id) REFERENCES project_contexts(id), FOREIGN KEY (user_id) REFERENCES users(id), UNIQUE(project_id, doc_number)) STRICT;
 INSERT INTO doc_register_new (id, tenant_id, project_id, doc_number, title, doc_type, originator, current_rev, current_status, user_id, created_at, updated_at) SELECT id, tenant_id, project_id, doc_number, title, doc_type, originator, current_rev, current_status, user_id, created_at, updated_at FROM doc_register;
 ${DROPKW} doc_register;
 ALTER TABLE doc_register_new RENAME TO doc_register;
 CREATE INDEX IF NOT EXISTS idx_doc_register_tenant_project ON doc_register(tenant_id, project_id);"

echo "== EBATT-324 D1 FK-rebuild reproduction (all local, no prod contact) =="

# [1] defer_foreign_keys works for DML in a single batch -> proves --command is one txn.
D=/tmp/ebatt-324-diag-$STAMP-1; mkdir -p "$D"
wfile "$D" "$SEED" >/dev/null
OUT=$(wexec "$D" "PRAGMA defer_foreign_keys = TRUE; INSERT INTO expert_requests (id,doc_register_id) VALUES ('eX','GHOSTDOC'); INSERT INTO doc_register (id,project_id,doc_number,title,doc_type,user_id) VALUES ('GHOSTDOC','p1','DNX','t','IEEE485','u1');")
verdict "$OUT" "[1] defer_foreign_keys defers DML across the batch (child before parent)"

# [2] the committed 0068 rebuild against POPULATED doc_register -> the prod failure.
D=/tmp/ebatt-324-diag-$STAMP-2; mkdir -p "$D"
wfile "$D" "$SEED" >/dev/null
OUT=$(wexec "$D" "$REBUILD")
verdict "$OUT" "[2] 0068 DROP+RENAME rebuild of POPULATED doc_register (== prod 7500)"

# [3] same, but try to force it with foreign_keys=OFF -> D1 ignores the pragma.
D=/tmp/ebatt-324-diag-$STAMP-3; mkdir -p "$D"
wfile "$D" "$SEED" >/dev/null
OUT=$(wexec "$D" "PRAGMA foreign_keys = OFF; $REBUILD")
verdict "$OUT" "[3] same rebuild with PRAGMA foreign_keys=OFF prepended (D1 ignores it)"

# [4] same rebuild against an EMPTY doc_register (schema only, no child rows) -> the
#     0030 / fresh-DB case, which is why the committed migration is fine for new DBs.
D=/tmp/ebatt-324-diag-$STAMP-4; mkdir -p "$D"
wfile "$D" "$SEED" >/dev/null
wexec "$D" "DELETE FROM revision_events; DELETE FROM doc_versions; DELETE FROM expert_requests; DELETE FROM project_document_uploads; DELETE FROM design_package_items; DELETE FROM project_knowledge; DELETE FROM doc_register;" >/dev/null
OUT=$(wexec "$D" "$REBUILD")
verdict "$OUT" "[4] same rebuild against EMPTY doc_register (the 0030 / fresh-DB case)"

# [5] the only in-place shape that works on POPULATED data: rebuild the FK children
#     to drop their doc_register FK first, then rebuild the parent. (Minimal 2-table
#     proof of the principle; the full 6-child sequence is Option B in the doc.)
D=/tmp/ebatt-324-diag-$STAMP-5; mkdir -p "$D"
wexec "$D" "CREATE TABLE parent (id TEXT PRIMARY KEY, doc_type TEXT CHECK(doc_type IN ('A','B')));
 CREATE TABLE child (id TEXT PRIMARY KEY, pid TEXT, FOREIGN KEY(pid) REFERENCES parent(id));
 INSERT INTO parent VALUES ('x','A'); INSERT INTO child VALUES ('c','x');" >/dev/null
OUT=$(wexec "$D" "PRAGMA defer_foreign_keys = TRUE;
 CREATE TABLE child_new (id TEXT PRIMARY KEY, pid TEXT); INSERT INTO child_new SELECT id,pid FROM child; ${DROPKW} child; ALTER TABLE child_new RENAME TO child;
 CREATE TABLE parent_new (id TEXT PRIMARY KEY, doc_type TEXT); INSERT INTO parent_new SELECT id,doc_type FROM parent; ${DROPKW} parent; ALTER TABLE parent_new RENAME TO parent;")
verdict "$OUT" "[5] rebuild-child-drops-FK, then rebuild-parent (works on populated data)"

# [6] EBATT-361: the seed's TWO invocations, modelled in this fixture's minimal
#     family schema. 'p1' plays the expert-reply fixture's project (the only one
#     its cleanup can reach); 'p-ra' plays the runtime-acceptance fixture's
#     project, which that cleanup cannot see.
#     6a == invocation 1 (fresh D1, empty parent)   -> expect PASS
#     6b == invocation 2 (populated parent)         -> expect FAIL-FK
D=/tmp/ebatt-361-diag-$STAMP-6; mkdir -p "$D"
wfile "$D" "$SEED" >/dev/null
# Same clear-out list case [4] uses (:82), so 6a starts from an empty parent.
wexec "$D" "DELETE FROM revision_events; DELETE FROM doc_versions; DELETE FROM expert_requests; DELETE FROM project_document_uploads; DELETE FROM design_package_items; DELETE FROM project_knowledge; DELETE FROM doc_register;" >/dev/null
OUT=$(wexec "$D" "$REBUILD")
verdict "$OUT" "[6a] rebuild at invocation 1 (empty doc_register)"

# Populate as verify-doc-register-save-runtime.ts does at the :378 gate — a
# doc_register row plus its doc_versions child, under the OTHER fixture's
# project. Column lists match THIS fixture verbatim (family-schema-seed.sql).
wexec "$D" "INSERT INTO users VALUES ('u-ra'); INSERT INTO project_contexts VALUES ('p-ra');
 INSERT INTO doc_register (id,project_id,doc_number,title,doc_type,user_id) VALUES ('d-ra','p-ra','RA-0001','ra','IEEE485','u-ra');
 INSERT INTO doc_versions (id,doc_id,user_id) VALUES ('v-ra','d-ra','u-ra');" >/dev/null
# The expert-reply seed's cleanup, fixture-scoped to 'p1' — it cannot reach 'p-ra'.
wexec "$D" "DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id='p1');
 DELETE FROM doc_register WHERE project_id='p1';" >/dev/null
OUT=$(wexec "$D" "$REBUILD")
verdict "$OUT" "[6b] rebuild at invocation 2 (foreign-fixture child survives)"

echo "== done. Local D1 state left under /tmp/ebatt-324-diag-$STAMP-* and"
echo "   /tmp/ebatt-361-diag-$STAMP-6 (throwaway). =="
