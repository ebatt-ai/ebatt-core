# ADR-009: TypeScript Interface Design Patterns

**Status:** Accepted

## Context

The type inventories show 808 TypeScript types across specs with inconsistent patterns. Interface design lacks standards for discriminated unions, generic constraints, and brand types. This leads to runtime errors and poor IDE experience.

From type inventory analysis:

- 351 interfaces in Shared specs
- 396 interfaces in eBatt specs
- Many lack proper type guards and validation

## Decision

Adopt standardized TypeScript interface patterns for all platform types:

**1. Discriminated Unions for Polymorphic Types:**

```typescript
// Good: Discriminated union with type guards
type APIResponse<T> =
  | { success: true; data: T; timestamp: string }
  | { success: false; error: PlatformError };

function isSuccess<T>(
  r: APIResponse<T>,
): r is { success: true; data: T; timestamp: string } {
  return r.success === true;
}
```

**2. Brand Types for ID Safety:**

```typescript
// Prevent accidental ID type mixing
type UserId = string & { readonly __brand: "UserId" };
type ProjectId = string & { readonly __brand: "ProjectId" };

function createUserId(id: string): UserId {
  return id as UserId;
}
```

**3. Strict Generic Constraints:**

```typescript
// Constrain generics to known types
interface Repository<T extends BaseEntity> {
  findById(id: T["id"]): Promise<T | null>;
  save(entity: T): Promise<T>;
}
```

**4. Required vs Optional Fields:**

```typescript
// Use `Required<>` and `Partial<>` explicitly
interface CreateUserInput {
  email: string; // Required
  name: string; // Required
  preferences?: UserPrefs; // Optional
}

type UpdateUserInput = Partial<Omit<CreateUserInput, "email">>;
```

**5. Readonly for Immutable Data:**

```typescript
interface CalculationResult {
  readonly id: string;
  readonly timestamp: string;
  readonly values: ReadonlyArray<number>;
}
```

**6. Type Guards Must Exist for Union Types:**

```typescript
// Every union type MUST have a type guard
type BatteryType = "lead-acid" | "lithium" | "nickel";

function isBatteryType(value: string): value is BatteryType {
  return ["lead-acid", "lithium", "nickel"].includes(value);
}
```

## Consequences

### Positive

- IDE autocompletion and error detection
- Runtime type safety via type guards
- Prevents ID type confusion (brand types)

### Negative

- More verbose type definitions
- Brand types require casting at boundaries

### Neutral

- Patterns align with TypeScript strict mode best practices

## References

- `docs/type-inventory-ebatt.json` (extracted types)
- `docs/type-inventory-shared.json` (extracted types)
- TypeScript Handbook: https://www.typescriptlang.org/docs/handbook/
