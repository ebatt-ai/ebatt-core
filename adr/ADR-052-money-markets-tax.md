# ADR-052: Integer Money, Markets, and Date-Versioned Tax and Incentives

> **TL;DR** Integer minor-unit money with ISO currency; date-versioned market tax rows (AU 10 %, NZ 15 %); one currency per quote with an FX snapshot; incentive schemes as date-versioned rebate lines.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Pricing |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | [02 §5](../docs/multi-tenancy/02-DOMAIN-MODEL.md#5-money-markets-and-tax-p5), [01 K9, K10](../docs/multi-tenancy/01-TENANT-ARCHETYPES.md), `src/lib/logistics/hs-codes.ts`, `migrations/0009_quote-engine.sql`, `migrations/0040_vendor-listings.sql` |

## Context

Prices are `REAL` floats (`0009:129`, `0040:34`, `power_components.indicative_price`); currencies are a six-value CHECK on quote responses (`0009:130-131`); NZ is missing from the GST and duty tables (`src/lib/logistics/hs-codes.ts:36-62`). AU's Cheaper Home Batteries rebate changes every six months and is keyed to install date (K9). AU GST is 10 %, NZ 15 % (K10, secondary sources).

## Decision

1. All new money is `INTEGER` minor units + ISO 4217 currency. Legacy `REAL` values are converted at the boundary and never written by new code.
2. **Market** rows (country, currency, tax name, rate in basis points, B2C tax-inclusive or B2B exclusive display, `effective_from`) are date-versioned. Seed AU, NZ; Pacific countries as onboarded, Cook Islands and Niue first (OD-25). Pacific quotes are in NZD or AUD at the seller's choice; local currencies are display-only.
3. A quote has one currency, fixed at issue. Lines priced in another currency convert at an **FX snapshot** stored on the quote. FX is display-only elsewhere.
4. **Incentive schemes** are date-versioned tables applied as `rebate` lines (AU Cheaper Home Batteries first, when Phase 5 starts).
5. `importer_of_record` is recorded on cross-border quotes; duty and import GST are shown, not computed beyond the existing landed-cost estimate.

## Alternatives considered

- **Keep REAL and round on display.** Rejected: rounding drift on totals and tax is a Claim ↔ Effect risk on a firm price.
- **Third-party tax engine.** Deferred: AU and NZ GST each have a single standard rate; Pacific rates and structures are unverified (see open items); revisit for APAC.

## Consequences

- **Positive:** exact totals; NZ supported; rebate maths testable by date.
- **Negative:** conversions at old boundaries.
- **Risks:** stale tax rates. Mitigation: rates sourced from ATO and IRD pages before Phase 1A ships (secondary sources only today).

## Open detail (settled at spec authoring)

Rounding rule per line vs per total; Pacific rate sources; B2B vs B2C detection.
