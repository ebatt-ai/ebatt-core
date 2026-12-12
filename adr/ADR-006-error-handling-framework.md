# ADR-006: Unified Error Handling Framework

**Status:** Accepted

## Context

Error handling patterns are inconsistent across specifications. The UNIFIED-002-error-handling-v5.0.md spec defines a framework, but 163 decision candidates indicate many specs implement custom error handling that deviates from the standard.

From decision candidates analysis:

- 418 references to requirements/constraints
- Error handling spec has highest candidate count (163)
- Platform-specific error codes without unified taxonomy

## Decision

Implement a unified error handling framework with platform-aware extensions:

**Error Structure (RFC 7807 Problem Details):**

```typescript
interface PlatformError {
  type: string; // URI identifying error type
  title: string; // Human-readable summary
  status: number; // HTTP status code
  detail: string; // Specific explanation
  instance: string; // URI of failing request
  platform: Platform; // EBATT | COACHGROW | ONESONG
  code: ErrorCode; // Machine-readable code
  severity: ErrorSeverity;
  timestamp: string; // ISO8601
  traceId: string; // Distributed tracing ID
}
```

**Error Code Taxonomy:**
| Category | Code Range | Example |
|----------|------------|---------|
| AUTH | 1000-1999 | AUTH_1001_TOKEN_EXPIRED |
| VALIDATION | 2000-2999 | VAL_2001_INVALID_INPUT |
| BUSINESS | 3000-3999 | BIZ_3001_CALCULATION_FAILED |
| INFRASTRUCTURE | 4000-4999 | INFRA_4001_DB_UNAVAILABLE |
| SAFETY | 5000-5999 | SAFE_5001_IEEE485_VIOLATION |
| COMPLIANCE | 6000-6999 | COMP_6001_GDPR_VIOLATION |

**Severity Levels:**

- `CRITICAL`: System-wide impact, immediate PagerDuty alert
- `HIGH`: Service degradation, 15-minute response SLA
- `MEDIUM`: Isolated issue, next business day
- `LOW`: Informational, monitoring only

**Platform Extensions:**

- eBatt: SAFE_5xxx codes for IEEE 485 safety violations
- CoachGrow: COMP_6xxx for GDPR/privacy violations
- OneSong: PRIV_7xxx for faith community privacy

## Consequences

### Positive

- Consistent error contracts for all API consumers
- Distributed tracing via traceId for debugging
- Platform-specific codes without breaking unified structure

### Negative

- Requires migration of existing error handling in specs
- Code range allocation needs governance

### Neutral

- RFC 7807 is HTTP API standard (broad client support)

## References

- `UNIFIED-002-error-handling-v5.0.md` (core specification)
- `unified-api-gateway-spec.md` (gateway error mapping)
- RFC 7807: https://datatracker.ietf.org/doc/html/rfc7807
