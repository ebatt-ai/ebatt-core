/**
 * EBATT-452 Sprint 1 (P23b1) — the route-side construction-class resolution,
 * shipped INERT. No importer of this module exists in this repo yet; P23b3
 * is the item that wires a real model identity into it.
 *
 * DP-37 is unchanged: `inferConstructionClass` (./construction-class) still
 * throws on no-match by design. This module never modifies that throw
 * semantics — it is the degrade layer wrapped around it.
 *
 * Why the degrade lives here and not in the engine: the IEEE 485 engine is a
 * pure function with no error channel. An uncatalogued model family reaching
 * it would surface as an HTTP 500 on a paid calculator. Catching at the
 * layer that has somewhere to report it is what makes the coverage gap
 * disclosable rather than buried.
 *
 * Why `ResolvedClass` is declared from `ConstructionClass` here rather than
 * imported from the per-class envelope resolver: `ResolvedClass` is
 * structurally identical to the type the per-class envelope resolver
 * (`resolveClassEnvelopeKt`) declares for the same concept, but it is
 * derived from `ConstructionClass` here DELIBERATELY. Importing that
 * resolver's type would pull its module specifier into this file, and a
 * static inertness guard censuses every file under `src/lib/` for that
 * specifier against a short allowlist this module is not on — see
 * SPEC.md §11 D1. Referring to the resolver by SYMBOL rather than by module
 * path is what keeps that guard green with no allowlist widening. Do not
 * reintroduce the module path here, in code or in prose. P23a solved the
 * mirror-image problem the same way.
 *
 * Client-safety: deliberately free of `import 'server-only'` and of Node
 * builtins, mirroring `construction-class.ts:12-14` — this module stays
 * importable from a plain `tsx` process exactly like the module it wraps.
 */

import {
  inferConstructionClass,
  type ConstructionClass,
} from "./construction-class";

export type ResolvedClass = ConstructionClass | "unknown";

/** `degraded-no-match` is the disclosable case: a model name was present but matched no rule. */
export type ClassResolutionBasis =
  | "inferred"
  | "degraded-no-match"
  | "no-model";

export interface ClassResolution {
  cls: ResolvedClass;
  basis: ClassResolutionBasis;
}

export function resolveConstructionClass(
  modelName: string | null | undefined,
): ClassResolution {
  if (modelName === null || modelName === undefined || modelName.trim() === "") {
    return { cls: "unknown", basis: "no-model" };
  }
  try {
    return { cls: inferConstructionClass(modelName), basis: "inferred" };
  } catch {
    // DP-37: the throw is deliberate and stays. It is caught HERE, at the
    // layer that has somewhere to report it, not inside the engine — burying
    // a data-coverage gap in a pure function leaves nothing able to disclose it.
    return { cls: "unknown", basis: "degraded-no-match" };
  }
}
