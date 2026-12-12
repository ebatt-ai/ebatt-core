# ADR-002: MCP OAuth 2.0 Authentication with PKCE

**Status:** Accepted

## Context

MCP (Model Context Protocol) servers require secure authentication for API access. The specifications reference OAuth 2.0 and PKCE but lack consistent implementation guidance. Security audits in 2025 identified unauthenticated MCP servers as a vulnerability vector.

From decision candidates analysis:

- 178 references to auth patterns across specs
- Multiple specs mention OAuth without specifying flow details
- Inconsistent handling of token refresh and storage

## Decision

Implement OAuth 2.0 Authorization Code Flow with PKCE (RFC 7636) and Resource Indicators (RFC 8707) for all MCP integrations:

**Required Components:**

1. **PKCE (Proof Key for Code Exchange)**
   - Generate high-entropy `code_verifier` (43-128 chars)
   - Derive `code_challenge` using S256 method
   - Include in all authorization requests

2. **Resource Indicators (RFC 8707)**
   - Include `resource` parameter to bind tokens to specific MCP servers
   - Prevents token misuse across different API endpoints
   - Format: `resource=https://api.ebatt.ai/mcp/{service}`

3. **Token Management**
   - Access tokens: 15-minute expiry, stored in memory only
   - Refresh tokens: 7-day expiry, stored in secure HttpOnly cookies
   - Rotate refresh tokens on each use

4. **DPoP (Optional Enhancement)**
   - Bind tokens to client-specific keys where supported
   - Recommended for high-security MCP operations

## Consequences

### Positive

- Protection against authorization code interception attacks
- Token audience restriction prevents cross-API misuse
- Stateless verification via JWT signatures

### Negative

- Increased implementation complexity vs. simple API keys
- Requires PKCE support in all MCP clients

### Neutral

- Aligns with OAuth 2.1 direction (PKCE mandatory)

## References

- `UNIFIED-007-authentication-system-v3.0.md` (OAuth patterns)
- `unified-mcp-spec.md` lines 417+ (MCP auth)
- RFC 7636 (PKCE): https://datatracker.ietf.org/doc/html/rfc7636
- RFC 8707 (Resource Indicators): https://datatracker.ietf.org/doc/html/rfc8707
