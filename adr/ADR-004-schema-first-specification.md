# ADR-004: Schema-First Specification Development

**Status:** Accepted

## Context

The 55 specifications (38 eBatt + 17 Shared) contain duplicated TypeScript interfaces, inconsistent type definitions, and inline type declarations that drift out of sync. The type inventory audit revealed 405 types in Shared specs and 403 in eBatt specs with significant overlap and inconsistency.

From project analysis:

- Type inventory shows duplicate interface definitions across specs
- Config inventory identified 819 hardcoded values needing centralization
- No single source of truth for shared types

## Decision

Adopt a schema-first development methodology where JSON Schema serves as the single source of truth:

**Workflow:**

1. **Define Schema** → `schema/definitions.json` contains all shared types
2. **Generate Types** → `json-schema-to-typescript` produces `generated/types.d.ts`
3. **Reference in Specs** → Specifications import from generated types, never redefine
4. **Validate** → Spectral linting ensures OpenAPI/schema compliance

**Directory Structure:**

```
schema/
  definitions.json    # Single source of truth
  api-contract.yaml   # OpenAPI 3.1 referencing definitions
generated/
  types.d.ts          # Auto-generated TypeScript
specs/
  *.md                # Reference generated types only
```

**Enforcement Rules:**

- Specs must import types: `import type { X } from '../generated/types'`
- No inline interface definitions for shared types
- Schema changes require version bump in `schema/config.json`
- CI blocks specs with inline type redefinitions

## Consequences

### Positive

- Single source of truth eliminates drift
- Type changes propagate automatically to all specs
- Machine-parseable schemas enable tooling (validation, mocking)

### Negative

- Initial migration effort to extract existing inline types
- Requires discipline to maintain schema-first workflow

### Neutral

- JSON Schema is industry standard with broad tooling support

## References

- `docs/type-inventory-ebatt.json` (403 extracted types)
- `docs/type-inventory-shared.json` (405 extracted types)
- PRD constraint: "Schema-first development methodology"
