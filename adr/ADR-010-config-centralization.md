# ADR-010: Configuration Centralization Strategy

**Status:** Accepted

## Context

The config inventory audit identified 819 hardcoded configuration values across 61 specs. These include endpoints, rate limits, embedding dimensions, and collection names scattered throughout prose and code blocks. Changes require manual search-and-replace across multiple files.

From config inventory:

- 446 endpoint URLs
- 230 collection/table names
- 105 environment variables
- 21 API key patterns

## Decision

Centralize all configuration in a hierarchical config system with environment-specific overrides:

**Configuration Hierarchy:**

```
schema/config.json (defaults)
  └── overrides by environment
      ├── config.development.json
      ├── config.staging.json
      └── config.production.json
```

**Config Schema Structure:**

```typescript
interface PlatformConfig {
  platform: "ebatt" | "coachgrow" | "onesong";

  endpoints: {
    api: string;
    auth: string;
    mcp: Record<string, string>;
  };

  storage: {
    kvNamespaces: Record<string, string>;
    d1Databases: Record<string, string>;
    r2Buckets: Record<string, string>;
  };

  limits: {
    rateLimit: { requestsPerMinute: number };
    timeout: { apiMs: number; workerMs: number };
  };

  embedding: {
    model: string;
    dimensions: number;
  };

  features: Record<string, boolean>;
}
```

**Access Pattern in Specs:**

```typescript
// Reference config, never hardcode
import { config } from "../schema/config";

const endpoint = config.endpoints.mcp.ieee485;
const dimensions = config.embedding.dimensions;
```

**Environment Variable Mapping:**
| Config Path | Environment Variable |
|-------------|---------------------|
| `endpoints.api` | `API_ENDPOINT` |
| `endpoints.auth` | `AUTH_ENDPOINT` |
| `limits.rateLimit.requestsPerMinute` | `RATE_LIMIT_RPM` |
| `embedding.dimensions` | `EMBEDDING_DIMENSIONS` |

**Validation:**

- JSON Schema validates config structure
- CI fails on missing required fields
- Spectral rule checks specs don't hardcode config values

## Consequences

### Positive

- Single source of truth for all configuration
- Environment-specific overrides without code changes
- Enables config-driven deployments

### Negative

- Initial migration of 819 hardcoded values
- Config schema evolution requires versioning

### Neutral

- Industry-standard 12-factor app approach

## References

- `docs/config-inventory.json` (819 extracted values)
- `docs/config-overrides.json` (manual categorization)
- 12-Factor App Config: https://12factor.net/config
