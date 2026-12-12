/**
 * D1 term loader (EBATT-921, F04). Every name comes from operator data at call time; nothing is
 * hard-coded in the repository (OD-54 guard 2, OD-53 g). `redact` holds every redaction_terms row
 * plus the three name lists, because public_issues never holds unredacted text. `abuse` is the
 * classifier's hold subset.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { RedactionTermKind } from "./types";

export interface RedactionTermSet {
  /** Every term the redactor matches: redaction_terms plus tenant, organisation and manufacturer names. */
  redact: readonly string[];
  /** redaction_terms.kind = 'abuse' only; classify.ts holds an in-app title that matches one. */
  abuse: readonly string[];
}

interface TermRow {
  term: string;
  kind: string;
}

interface NameRow {
  name: string | null;
}

const TERMS_SQL = "SELECT term, kind FROM redaction_terms";
const TENANT_SQL = "SELECT display_name AS name FROM tenants";
const ORG_SQL = "SELECT name FROM organisations";
const MANUFACTURER_SQL = "SELECT DISTINCT name FROM manufacturers";

/** Trims, drops empty values and de-duplicates case-blind. */
function addAll(into: Map<string, string>, values: readonly (string | null)[]): void {
  for (const value of values) {
    const trimmed = value?.trim() ?? "";
    if (trimmed === "") continue;
    const key = trimmed.toLowerCase();
    if (!into.has(key)) into.set(key, trimmed);
  }
}

/** Reads the four operator-data sources in one D1 batch; never a name from code. */
export async function loadRedactionTerms(db: D1Database): Promise<RedactionTermSet> {
  const [termRes, tenantRes, orgRes, manufacturerRes] = await db.batch([
    db.prepare(TERMS_SQL),
    db.prepare(TENANT_SQL),
    db.prepare(ORG_SQL),
    db.prepare(MANUFACTURER_SQL),
  ]);
  const termRows = (termRes.results ?? []) as TermRow[];
  const names = new Map<string, string>();
  addAll(
    names,
    termRows.map((row) => row.term),
  );
  addAll(
    names,
    ((tenantRes.results ?? []) as NameRow[]).map((row) => row.name),
  );
  addAll(
    names,
    ((orgRes.results ?? []) as NameRow[]).map((row) => row.name),
  );
  addAll(
    names,
    ((manufacturerRes.results ?? []) as NameRow[]).map((row) => row.name),
  );
  const abuse = new Map<string, string>();
  addAll(
    abuse,
    termRows.filter((row) => (row.kind as RedactionTermKind) === "abuse").map((row) => row.term),
  );
  return { redact: [...names.values()], abuse: [...abuse.values()] };
}
