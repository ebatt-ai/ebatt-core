import { describe, it, expect, afterEach, vi } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

vi.mock("server-only", () => ({}));

import {
  BASELINE_PATH,
  EXTENSION_TABLES,
  ORG_OWNED_TABLES,
  PLATFORM_ANNOTATION,
  evaluate,
  isScopedOccurrence,
  loadBaseline,
  loadExtensionBaseline,
  scanOrgScope,
  scanSource,
  type OrgScopeHit,
} from "../../../scripts/org-scope-guard";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const GUARD = path.join(REPO_ROOT, "scripts/org-scope-guard.ts");
const TSX = path.join(REPO_ROOT, "node_modules/.bin/tsx");

/** Shrink-only (A7): lower these when a file leaves the baseline; never raise them. */
const BASELINE_FILE_CAP = 50; // the committed `files` length at landing
const PLATFORM_ANNOTATION_CAP = 0; // `-- org-scope: platform` literals in scanned files

const tmpDirs: string[] = [];

function makeFixtureRoot(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "org-scope-guard-"));
  tmpDirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

function hitsFor(source: string): OrgScopeHit[] {
  return scanSource("fixture.ts", source);
}

afterEach(() => {
  while (tmpDirs.length) {
    const dir = tmpDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("org-scope-guard scanSource", () => {
  it("flags a statement on an org-owned table with no org predicate", () => {
    const hits = hitsFor(
      "const s = 'SELECT * FROM project_contexts WHERE id = ? AND user_id = ?';",
    );
    expect(hits).toHaveLength(1);
    expect(hits[0].table).toBe("project_contexts");
  });

  it("accepts a statement that interpolates the kernel's orgSql", () => {
    expect(
      hitsFor(
        "const s = `UPDATE project_contexts SET x = 1 WHERE id = ? AND ${write.orgSql}`;",
      ),
    ).toEqual([]);
  });

  it("D15: only <table|alias>.org_id scopes an occurrence, a bare org_id does not", () => {
    expect(
      hitsFor('const s = "SELECT id FROM doc_register WHERE doc_register.org_id = ? AND id = ?";'),
    ).toEqual([]);
    expect(hitsFor('const s = "SELECT id FROM doc_register d WHERE d.org_id = ?";')).toEqual(
      [],
    );
    const bare = hitsFor('const s = "SELECT id FROM doc_register WHERE org_id = ?";');
    expect(bare).toHaveLength(1);
    expect(bare[0].table).toBe("doc_register");
  });

  it("accepts the reviewed platform annotation", () => {
    expect(
      hitsFor(
        "const s = 'SELECT * FROM project_document_uploads WHERE id = ? -- org-scope: platform';",
      ),
    ).toEqual([]);
  });

  it("ignores INSERT (no predicate)", () => {
    expect(
      hitsFor("const s = 'INSERT INTO doc_register (id, tenant_id) VALUES (?, ?)';"),
    ).toEqual([]);
  });

  it("reports a multi-line statement at the literal's first line", () => {
    const hits = hitsFor(
      "const a = 1;\nconst s = `SELECT x\n  FROM\n  doc_register dr\n  WHERE dr.id = ?`;",
    );
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(2);
    expect(hits[0].table).toBe("doc_register");
  });

  it("ignores table names in comments", () => {
    expect(
      hitsFor(
        "/* FROM doc_register */\n// FROM doc_register\nconst s = 'SELECT 1'; // FROM doc_register\n",
      ),
    ).toEqual([]);
  });

  it("ignores tables outside ORG_OWNED_TABLES", () => {
    expect(hitsFor("const b = 'SELECT * FROM project_workflows WHERE id = ?';")).toEqual([]);
  });

  // Spec S5 tests 1–2 (EBATT-681 tables, regex derived from ORG_OWNED_TABLES).
  it("flags the EBATT-681 tables unless the same literal carries the org predicate", () => {
    expect(
      hitsFor("const s = 'SELECT * FROM quote_requests WHERE id = ? AND user_id = ?';"),
    ).toHaveLength(1);
    expect(
      hitsFor(
        "const s = \"SELECT qr.* FROM quote_requests qr WHERE qr.id = ? AND ${scope.orgSql}\";",
      ),
    ).toEqual([]);
    expect(hitsFor("const s = 'DELETE FROM hybrid_simulations WHERE id = ?';")).toHaveLength(1);
    expect(hitsFor("const s = 'SELECT * FROM user_batteries ub WHERE ub.org_id = ?';")).toEqual(
      [],
    );
  });

  // EBATT-688 Sprint 2 case 12: org_overlays joins the guarded set, and the overlay SQL is scoped.
  it("guards org_overlays and accepts the overlay statement's single literal (EBATT-688 case 12)", () => {
    expect(ORG_OWNED_TABLES as readonly string[]).toContain("org_overlays");
    expect(EXTENSION_TABLES as readonly string[]).not.toContain("org_overlays");

    const file = "src/lib/products/overlays.ts";
    expect(scanSource(file, fs.readFileSync(path.join(REPO_ROOT, file), "utf8"))).toEqual([]);

    const fixture = hitsFor(
      'const s = "SELECT * FROM org_overlays ov WHERE ov.product_id = ?";',
    );
    expect(fixture).toHaveLength(1);
    expect(fixture[0].table).toBe("org_overlays");
  });

  it("derives the statement regex from ORG_OWNED_TABLES and keeps EXTENSION_TABLES inside it", () => {
    for (const table of ORG_OWNED_TABLES) {
      const hits = scanSource("x.ts", `const s = 'SELECT 1 FROM ${table} WHERE id = ?';`);
      expect(hits.map((hit) => hit.table), table).toEqual([table]);
    }
    for (const table of EXTENSION_TABLES) {
      expect(ORG_OWNED_TABLES as readonly string[]).toContain(table);
    }
  });

  // EBATT-689 Sprint 2 (S-9): offers joins the guarded set and the real offer reads are scoped.
  it("guards offers and accepts both offer-queries literals (EBATT-689 S-9)", () => {
    expect(ORG_OWNED_TABLES as readonly string[]).toContain("offers");
    expect(EXTENSION_TABLES as readonly string[]).not.toContain("offers");

    const fixture = hitsFor("const s = 'SELECT * FROM offers o WHERE o.product_id = ?';");
    expect(fixture).toHaveLength(1);
    expect(fixture[0].table).toBe("offers");

    const file = "src/lib/products/offer-queries.ts";
    expect(scanSource(file, fs.readFileSync(path.join(REPO_ROOT, file), "utf8"))).toEqual([]);
  });

  it("emits one hit per table per literal (A6 per-table acknowledgement)", () => {
    const both = hitsFor(
      "const s = 'SELECT 1 FROM quote_requests qr JOIN project_contexts pc " +
        "ON pc.id = qr.project_id WHERE qr.id = ?';",
    );
    expect(both.map((hit) => hit.table).sort()).toEqual(["project_contexts", "quote_requests"]);

    const twice = hitsFor(
      "const s = 'SELECT 1 FROM quote_requests WHERE id = ? " +
        "UNION SELECT 1 FROM quote_requests WHERE id = ?';",
    );
    expect(twice).toHaveLength(1);
    expect(twice[0].table).toBe("quote_requests");
  });

  it("walks only production files under the roots, with posix relPaths", () => {
    const root = makeFixtureRoot({
      "src/a/__tests__/x.ts": "const s = 'SELECT * FROM project_contexts WHERE id = ?';",
      "src/a/x.test.ts": "const s = 'SELECT * FROM project_contexts WHERE id = ?';",
      "ee/y.spec.tsx": "const s = 'SELECT * FROM project_contexts WHERE id = ?';",
      "src/a/z.ts": "const s = 'SELECT * FROM project_contexts WHERE id = ?';",
      "ee/q/w.tsx": "const s = 'SELECT * FROM doc_register WHERE id = ?';",
    });
    expect(scanOrgScope(root).map((hit) => hit.file)).toEqual([
      "ee/q/w.tsx",
      "src/a/z.ts",
    ]);
  });

  it("flags only the unscoped occurrence in a statement joining two org-owned tables", () => {
    const mixed = hitsFor(
      "const s = 'SELECT pc.id, (SELECT 1 FROM doc_register dr WHERE dr.project_id = pc.id) " +
        "FROM project_contexts pc WHERE pc.org_id = ? AND pc.id = ?';",
    );
    expect(mixed).toHaveLength(1);
    expect(mixed[0].table).toBe("doc_register");

    expect(
      hitsFor(
        "const s = `SELECT pc.id, (SELECT 1 FROM doc_register dr WHERE dr.project_id = pc.id) " +
          "FROM project_contexts pc WHERE ${scope.orgSql}`;",
      ),
    ).toEqual([]);
  });

  it("does not treat an SQL keyword after the table as an alias", () => {
    expect(
      hitsFor("const s = 'UPDATE project_contexts SET a = 1 WHERE project_contexts.org_id = ?';"),
    ).toEqual([]);
    expect(hitsFor("const s = 'SELECT * FROM doc_register WHERE x.org_id = ?';")).toHaveLength(
      1,
    );
  });

  it("matches statements case-insensitively", () => {
    expect(hitsFor("const s = 'from project_contexts where id = ?';")).toHaveLength(1);
  });

  it("reports only occurrences named by table or alias", () => {
    expect(isScopedOccurrence("WHERE mp.org_id = ?", "project_contexts", "p")).toBe(false);
    expect(isScopedOccurrence("WHERE p.org_id = ?", "project_contexts", "p")).toBe(true);
    expect(
      isScopedOccurrence("WHERE project_contexts.org_id = ?", "project_contexts", null),
    ).toBe(true);
  });
});

// The pre-Sprint-4 ACCEPT_SQL, copied verbatim from `git show 5f5fddb69^:ee/quotes/acceptance.ts`.
// A7 (binding) requires the guard to flag it: its only org_id mentions are `m.org_id` and
// `buyer_org_id`, never `p.org_id` on project_contexts.
const PRE_SPRINT_4_ACCEPT_SQL = `UPDATE quotes
   SET status = 'accepted', updated_at = ?5
 WHERE id = ?1 AND buyer_org_id = ?2 AND status = 'issued'
   AND tax_resolved = 1
   AND valid_until IS NOT NULL AND valid_until >= date('now')
   AND NOT EXISTS (SELECT 1 FROM quote_lines l WHERE l.quote_id = ?1 AND l.confirmation <> 'confirmed')
   AND NOT EXISTS (SELECT 1 FROM quote_lines l WHERE l.quote_id = ?1 AND l.engine_check = 'fail')
   AND EXISTS (SELECT 1 FROM memberships m
                WHERE m.user_id = ?3 AND m.org_id = ?2 AND m.role IN ('owner', 'admin', 'member'))
   AND EXISTS (SELECT 1 FROM project_contexts p
                WHERE p.id = quotes.project_id AND p.tenant_id = ?4 AND p.user_id = ?3)`;

describe("org-scope-guard A7 regression", () => {
  it("flags the pre-Sprint-4 ACCEPT_SQL", () => {
    const hits = hitsFor(`const ACCEPT_SQL = \`${PRE_SPRINT_4_ACCEPT_SQL}\`;`);
    expect(hits).toHaveLength(1);
    expect(hits[0].table).toBe("project_contexts");
  });
});

describe("org-scope-guard evaluate", () => {
  const hit: OrgScopeHit = {
    file: "src/a.ts",
    line: 1,
    table: "project_contexts",
    text: "SELECT",
  };

  it("classifies hits by the baseline and reports stale entries", () => {
    expect(evaluate([hit], [])).toEqual({ blocking: [hit], acknowledged: [], stale: [] });
    expect(evaluate([hit], ["src/a.ts"])).toEqual({
      blocking: [],
      acknowledged: [hit],
      stale: [],
    });
    expect(evaluate([], ["src/gone.ts"]).stale).toEqual(["src/gone.ts"]);
  });

  // Spec S5 test 4 + A6: `files` no longer covers the three EBATT-681 tables.
  const extHit: OrgScopeHit = { file: "src/new.ts", line: 1, table: "quote_requests", text: "SELECT" };

  it("acknowledges an extension-table hit only through extensionFiles", () => {
    expect(evaluate([extHit], ["src/new.ts"])).toEqual({
      blocking: [extHit],
      acknowledged: [],
      stale: ["src/new.ts"],
    });
    expect(evaluate([extHit], [], { "src/new.ts": ["quote_requests"] })).toEqual({
      blocking: [],
      acknowledged: [extHit],
      stale: [],
    });
  });

  it("keeps core-table hits on the files list and reports an unused extension pair as stale", () => {
    expect(evaluate([hit], [], { "src/a.ts": ["quote_requests"] })).toEqual({
      blocking: [hit],
      acknowledged: [],
      stale: ["src/a.ts [quote_requests]"],
    });
  });
});

// loadBaseline, loadExtensionBaseline and the stale-entry branch are Sprint 6 (A10 sizing).

describe("org-scope-guard loadBaseline", () => {
  it("returns [] when the baseline file is absent", () => {
    expect(loadBaseline(makeFixtureRoot({}))).toEqual([]);
  });

  it("returns the files array of a present baseline", () => {
    const root = makeFixtureRoot({
      [BASELINE_PATH]: JSON.stringify({ files: ["a.ts"] }),
    });
    expect(loadBaseline(root)).toEqual(["a.ts"]);
  });

  it("throws when files is not an array of strings", () => {
    const notArray = makeFixtureRoot({ [BASELINE_PATH]: JSON.stringify({ files: "a.ts" }) });
    expect(() => loadBaseline(notArray)).toThrow(`${BASELINE_PATH}: "files" must be an array of strings`);
    const notStrings = makeFixtureRoot({ [BASELINE_PATH]: JSON.stringify({ files: [1] }) });
    expect(() => loadBaseline(notStrings)).toThrow(`${BASELINE_PATH}: "files" must be an array of strings`);
  });

  it("rethrows malformed JSON with the path in the message", () => {
    const root = makeFixtureRoot({ [BASELINE_PATH]: "{ not json" });
    expect(() => loadBaseline(root)).toThrow(BASELINE_PATH);
  });
});

describe("org-scope-guard loadExtensionBaseline", () => {
  const message = `${BASELINE_PATH}: "extensionFiles" must map files to EBATT-681 table names`;

  it("returns {} when the baseline or the key is absent", () => {
    expect(loadExtensionBaseline(makeFixtureRoot({}))).toEqual({});
    const noKey = makeFixtureRoot({ [BASELINE_PATH]: JSON.stringify({ files: [] }) });
    expect(loadExtensionBaseline(noKey)).toEqual({});
  });

  it("returns the extension map of a present baseline", () => {
    const root = makeFixtureRoot({
      [BASELINE_PATH]: JSON.stringify({
        files: [],
        extensionFiles: { "src/a.ts": ["quote_requests", "user_batteries"] },
      }),
    });
    expect(loadExtensionBaseline(root)).toEqual({
      "src/a.ts": ["quote_requests", "user_batteries"],
    });
  });

  it("throws for a non-array value and for a core table", () => {
    const notArray = makeFixtureRoot({
      [BASELINE_PATH]: JSON.stringify({ extensionFiles: { "src/a.ts": "quote_requests" } }),
    });
    expect(() => loadExtensionBaseline(notArray)).toThrow(message);
    const core = makeFixtureRoot({
      [BASELINE_PATH]: JSON.stringify({
        extensionFiles: { "src/lib/project-context/queries.ts": ["project_contexts"] },
      }),
    });
    expect(() => loadExtensionBaseline(core)).toThrow(message);
  });
});

describe("org-scope-guard committed baseline", () => {
  const baseline = loadBaseline(REPO_ROOT);
  const extension = loadExtensionBaseline(REPO_ROOT);

  it("real tree passes against the committed baseline (D23 b)", () => {
    const { blocking, stale } = evaluate(scanOrgScope(REPO_ROOT), baseline, extension);
    const detail = [
      ...blocking.map((hit) => `${hit.file}:${hit.line} [${hit.table}]`),
      ...stale.map((file) => `STALE: remove ${file}`),
    ].join("\n");
    expect(detail).toBe("");
    expect(blocking).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("is sorted, has no duplicates and holds only src/ or ee/ paths", () => {
    expect(baseline.length).toBeGreaterThan(0);
    expect([...baseline].sort()).toEqual(baseline);
    expect(new Set(baseline).size).toBe(baseline.length);
    for (const file of baseline) {
      expect(file.startsWith("src/") || file.startsWith("ee/"), file).toBe(true);
    }
  });

  // Spec S5 test 3 + A6: extensionFiles is the per-file, per-table list for the new tables only.
  it("keeps extensionFiles sorted, unique, src/|ee/-scoped and EBATT-681-only", () => {
    const files = Object.keys(extension);
    expect(files.length).toBeGreaterThan(0);
    expect([...files].sort()).toEqual(files);
    for (const file of files) {
      expect(file.startsWith("src/") || file.startsWith("ee/"), file).toBe(true);
      const tables = extension[file];
      expect(tables.length).toBeGreaterThan(0);
      expect([...tables].sort()).toEqual(tables);
      expect(new Set(tables).size).toBe(tables.length);
      for (const table of tables) {
        expect(EXTENSION_TABLES as readonly string[], table).toContain(table);
      }
    }
    expect(extension["src/lib/project-context/queries.ts"] ?? []).not.toContain("project_contexts");
  });

  it("keeps the kernel's findScopedRfq literal out of the hits", () => {
    const file = "src/lib/quotes/queries.ts";
    const hits = scanSource(file, fs.readFileSync(path.join(REPO_ROOT, file), "utf8"));
    expect(
      hits.some((hit) => hit.text.includes("SELECT qr.* FROM quote_requests qr WHERE qr.id = ?")),
    ).toBe(false);
  });

  it("keeps notTracked keys out of files, on disk, and hit-free", () => {
    const raw = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, BASELINE_PATH), "utf8")) as {
      notTracked?: Record<string, string>;
    };
    for (const key of Object.keys(raw.notTracked ?? {})) {
      expect(baseline, `${key} must not be in files`).not.toContain(key);
      const full = path.join(REPO_ROOT, key);
      expect(fs.existsSync(full), `${key} must exist`).toBe(true);
      expect(scanSource(key, fs.readFileSync(full, "utf8")), `${key} must have 0 hits`).toEqual([]);
    }
  });

  it("keeps the shrink-only counts at or below their pins (A7)", () => {
    expect(baseline.length).toBeLessThanOrEqual(BASELINE_FILE_CAP);

    let annotations = 0;
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (entry.name === "__tests__" || entry.name === "node_modules") continue;
          walk(path.join(dir, entry.name));
        } else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) {
          const text = fs.readFileSync(path.join(dir, entry.name), "utf8");
          annotations += (text.match(new RegExp(PLATFORM_ANNOTATION.source, "g")) ?? []).length;
        }
      }
    };
    for (const root of ["src", "ee"]) {
      const start = path.join(REPO_ROOT, root);
      if (fs.existsSync(start)) walk(start);
    }
    expect(annotations).toBeLessThanOrEqual(PLATFORM_ANNOTATION_CAP);
  });
});

describe("org-scope-guard main", () => {
  function runGuard(files: Record<string, string>) {
    const root = makeFixtureRoot(files);
    return spawnSync(TSX, [GUARD], { cwd: root, encoding: "utf-8", timeout: 30_000 });
  }

  const HIT = "const s = 'SELECT * FROM project_contexts WHERE id = ?';\n";

  it("exits 1 when an unscoped site has no baseline", () => {
    const r = runGuard({ "src/a.ts": HIT });
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain("src/a.ts:1 [project_contexts]");
  });

  it("exits 0 and prints KNOWN when the file is baselined", () => {
    const r = runGuard({
      "src/a.ts": HIT,
      [BASELINE_PATH]: JSON.stringify({ files: ["src/a.ts"] }),
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("KNOWN src/a.ts:1 [project_contexts]");
  });

  it("exits 1 when an extension-table hit has only a files entry (A6)", () => {
    const r = runGuard({
      "src/a.ts": "const s = 'SELECT * FROM quote_requests WHERE id = ?';\n",
      [BASELINE_PATH]: JSON.stringify({ files: ["src/a.ts"] }),
    });
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain("src/a.ts:1 [quote_requests]");
    expect(r.stderr).toContain(`STALE: remove src/a.ts from ${BASELINE_PATH}`);
  });

  it("exits 1 and reports STALE for a baseline entry with no hit", () => {
    const r = runGuard({
      "src/a.ts": HIT,
      [BASELINE_PATH]: JSON.stringify({ files: ["src/a.ts", "src/gone.ts"] }),
    });
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain(`STALE: remove src/gone.ts from ${BASELINE_PATH}`);
  });

  it("exits 2 when the baseline is malformed", () => {
    const r = runGuard({
      "src/a.ts": HIT,
      [BASELINE_PATH]: JSON.stringify({ files: "x" }),
    });
    expect(r.status, r.stderr).toBe(2);
    expect(r.stderr).toContain(`${BASELINE_PATH}: "files" must be an array of strings`);
  });
});

describe("org-scope-guard real tree", () => {
  it("finds no hit in the files the kernel already guards, and scans the tree cleanly", () => {
    const hits = scanOrgScope(process.cwd());
    const byFile = new Set(hits.map((hit) => hit.file));
    for (const file of [
      "src/lib/project-context/queries.ts",
      "src/lib/project-context/create.ts",
      "src/lib/doc-register/ownership.ts",
      "ee/quotes/acceptance.ts",
      "src/lib/data/project-scope.ts",
    ]) {
      expect(byFile.has(file), `${file} should have 0 hits`).toBe(false);
    }
  });

  it("does not run main() on import", () => {
    expect(typeof scanSource).toBe("function");
  });
});
