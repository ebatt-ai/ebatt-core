/**
 * Term normalization engine — resolves natural language battery terms
 * to canonical search parameters. O(1) alias lookups via pre-built index.
 * EBATT-006D Sprint 1, extended EBATT-006E Sprint 1.
 */
import {
  BATTERY_TAXONOMY,
  TAXONOMY_CATEGORIES,
  type TaxonomyCategory,
  type TaxonomyTerm,
} from "./taxonomy";

/** Result of normalizing a single term. */
export interface NormalizationResult {
  /** Whether a match was found. */
  matched: boolean;
  /** The canonical term name (empty string if no match). */
  canonical: string;
  /** Category of the matched term. */
  category: TaxonomyCategory | "";
  /** 1.0 = exact alias/canonical, 0.8 = substring fuzzy match. */
  confidence: number;
  /** How the match was found. */
  matchType: "exact" | "alias" | "fuzzy" | "none";
  /** Search parameter mapping (if available). */
  mapTo?: { field: string; value: string };
  /** Other possible matches when fuzzy or no match. */
  alternatives?: TaxonomyTerm[];
}

/**
 * Build alias index: Map<lowercase_alias, TaxonomyTerm>.
 * Built once at module load — all alias lookups are O(1).
 */
function buildAliasIndex(): Map<string, TaxonomyTerm> {
  const index = new Map<string, TaxonomyTerm>();
  for (const term of BATTERY_TAXONOMY) {
    // Index the canonical name (lowercase)
    index.set(term.canonical.toLowerCase(), term);
    // Index all aliases
    for (const alias of term.aliases) {
      const key = alias.toLowerCase();
      // First-write wins — log collision if it happens
      if (!index.has(key)) {
        index.set(key, term);
      }
    }
  }
  return index;
}

/** Pre-built alias index — O(1) lookups. */
const ALIAS_INDEX = buildAliasIndex();

/**
 * Normalize a single term to its canonical form.
 * Matching strategy: exact alias → canonical match → substring fuzzy → no match.
 */
export function normalizeTerm(rawTerm: string): NormalizationResult {
  const input = rawTerm.trim().toLowerCase();
  if (!input) {
    return { matched: false, canonical: "", category: "", confidence: 0, matchType: "none" };
  }

  // 1. Exact alias/canonical match (O(1))
  const exact = ALIAS_INDEX.get(input);
  if (exact) {
    return {
      matched: true,
      canonical: exact.canonical,
      category: exact.category,
      confidence: 1.0,
      matchType: exact.canonical.toLowerCase() === input ? "exact" : "alias",
      mapTo: exact.mapTo,
    };
  }

  // 2. Substring fuzzy match — input is a substring of an alias or vice versa
  const fuzzyMatches: TaxonomyTerm[] = [];
  for (const term of BATTERY_TAXONOMY) {
    const canonicalLower = term.canonical.toLowerCase();
    if (canonicalLower.includes(input) || input.includes(canonicalLower)) {
      fuzzyMatches.push(term);
      continue;
    }
    for (const alias of term.aliases) {
      if (alias.includes(input) || input.includes(alias)) {
        fuzzyMatches.push(term);
        break;
      }
    }
  }

  if (fuzzyMatches.length === 1) {
    const match = fuzzyMatches[0];
    return {
      matched: true,
      canonical: match.canonical,
      category: match.category,
      confidence: 0.8,
      matchType: "fuzzy",
      mapTo: match.mapTo,
    };
  }

  if (fuzzyMatches.length > 1) {
    // Multiple fuzzy matches — return the first as primary, rest as alternatives
    const primary = fuzzyMatches[0];
    return {
      matched: true,
      canonical: primary.canonical,
      category: primary.category,
      confidence: 0.8,
      matchType: "fuzzy",
      mapTo: primary.mapTo,
      alternatives: fuzzyMatches.slice(1, 4),
    };
  }

  // 3. No match
  return {
    matched: false,
    canonical: "",
    category: "",
    confidence: 0,
    matchType: "none",
    alternatives: BATTERY_TAXONOMY.slice(0, 3),
  };
}

/**
 * Get all terms in a specific category.
 */
export function findTermsByCategory(category: TaxonomyCategory): TaxonomyTerm[] {
  return BATTERY_TAXONOMY.filter((t) => t.category === category);
}

/**
 * Suggest terms matching a partial input string (for autocomplete).
 * Returns up to `limit` matches, prioritizing canonical name matches.
 */
export function suggestTerms(partial: string, limit: number = 5): TaxonomyTerm[] {
  const input = partial.trim().toLowerCase();
  if (!input) return [];

  const results: TaxonomyTerm[] = [];
  const seen = new Set<string>();

  // Prioritize canonical name matches
  for (const term of BATTERY_TAXONOMY) {
    if (seen.has(term.canonical)) continue;
    if (term.canonical.toLowerCase().includes(input)) {
      results.push(term);
      seen.add(term.canonical);
    }
  }

  // Then alias matches
  for (const term of BATTERY_TAXONOMY) {
    if (seen.has(term.canonical)) continue;
    for (const alias of term.aliases) {
      if (alias.includes(input)) {
        results.push(term);
        seen.add(term.canonical);
        break;
      }
    }
  }

  return results.slice(0, limit);
}

/** Input fields that can be normalized from natural language to canonical values. */
export interface NormalizableSearchParams {
  chemistry?: string;
  applicationType?: string;
  systemVoltage?: string | number;
  formFactor?: string;
}

/** Output of normalizeSearchParams — same fields plus tracking of what was normalized. */
export interface NormalizedSearchParams {
  chemistry?: string;
  applicationType?: string;
  systemVoltage?: number;
  formFactor?: string;
  normalizedFrom?: Record<string, string>;
}

/**
 * Normalize search parameters — resolves string values to canonical forms.
 * Used to pre-process user input before calling selectBatteries.
 */
export function normalizeSearchParams(params: NormalizableSearchParams): NormalizedSearchParams {
  const normalizedFrom: Record<string, string> = {};
  const result: Omit<NormalizedSearchParams, "normalizedFrom"> = {};

  if (params.chemistry) {
    const norm = normalizeTerm(String(params.chemistry));
    if (norm.matched && norm.mapTo?.field === "chemistry") {
      result.chemistry = norm.mapTo.value;
      if (norm.mapTo.value !== params.chemistry) {
        normalizedFrom.chemistry = `${params.chemistry} → ${norm.mapTo.value}`;
      }
    } else {
      result.chemistry = String(params.chemistry);
    }
  }

  if (params.applicationType) {
    const norm = normalizeTerm(params.applicationType);
    if (norm.matched && norm.mapTo?.field === "applicationType") {
      result.applicationType = norm.mapTo.value;
      if (norm.mapTo.value !== params.applicationType) {
        normalizedFrom.applicationType = `${params.applicationType} → ${norm.mapTo.value}`;
      }
    } else {
      result.applicationType = params.applicationType;
    }
  }

  if (params.systemVoltage !== undefined) {
    const raw = params.systemVoltage;
    if (typeof raw === "number") {
      result.systemVoltage = raw;
    } else {
      const norm = normalizeTerm(raw);
      if (norm.matched && norm.mapTo?.field === "systemVoltage") {
        result.systemVoltage = Number(norm.mapTo.value);
        normalizedFrom.systemVoltage = `${raw} → ${norm.mapTo.value}V`;
      } else {
        // Try to extract numeric voltage from string (e.g., "48 volt" → 48)
        const numMatch = raw.match(/(\d+)/);
        if (numMatch) {
          result.systemVoltage = Number(numMatch[1]);
        } else {
          // Non-numeric string with no taxonomy match — drop with warning
          normalizedFrom.systemVoltage = `${raw} → (unresolved, dropped)`;
        }
      }
    }
  }

  if (params.formFactor) {
    const norm = normalizeTerm(params.formFactor);
    if (norm.matched && norm.mapTo?.field === "formFactor") {
      result.formFactor = norm.mapTo.value;
      if (norm.mapTo.value !== params.formFactor) {
        normalizedFrom.formFactor = `${params.formFactor} → ${norm.mapTo.value}`;
      }
    } else {
      result.formFactor = params.formFactor;
    }
  }

  return {
    ...result,
    normalizedFrom: Object.keys(normalizedFrom).length > 0 ? normalizedFrom : undefined,
  };
}

/** All taxonomy categories (re-exported for convenience). */
export { TAXONOMY_CATEGORIES };
