# ADR-007: Token Storage and Management Strategy

**Status:** Accepted

## Context

Secure token storage is critical for MCP authentication and user sessions. Specifications reference multiple storage approaches (localStorage, cookies, memory) without consistent security guidance. Browser-based applications face XSS and CSRF attack vectors.

From decision candidates:

- 178 auth-related candidates
- Multiple token storage patterns identified
- No unified guidance on refresh token handling

## Decision

Implement a tiered token storage strategy based on token type and client environment:

**Storage Matrix:**

| Token Type    | Browser Client    | Mobile App      | Server/Worker   |
| ------------- | ----------------- | --------------- | --------------- |
| Access Token  | Memory only       | Secure Keychain | Environment var |
| Refresh Token | HttpOnly cookie   | Secure Keychain | Encrypted KV    |
| PKCE Verifier | SessionStorage    | Memory          | N/A             |
| API Keys      | Never client-side | Secure Keychain | Encrypted KV    |

**Browser Security Requirements:**

1. **Access Tokens**
   - Store in JavaScript variable (memory only)
   - Never localStorage (XSS vulnerable)
   - 15-minute expiry maximum

2. **Refresh Tokens**
   - HttpOnly, Secure, SameSite=Strict cookies
   - Path restricted to `/auth/refresh`
   - 7-day expiry with rotation on use

3. **CSRF Protection**
   - Double-submit cookie pattern
   - Custom header requirement (X-CSRF-Token)

**Cloudflare Worker Storage:**

```typescript
interface TokenStorage {
  // KV for encrypted refresh tokens
  REFRESH_TOKENS: KVNamespace;

  // D1 for token audit log
  TOKEN_AUDIT: D1Database;
}

// Encryption at rest using Workers Crypto
async function storeRefreshToken(userId: string, token: string): Promise<void> {
  const encrypted = await encrypt(token, env.TOKEN_ENCRYPTION_KEY);
  await env.REFRESH_TOKENS.put(`refresh:${userId}`, encrypted, {
    expirationTtl: 604800, // 7 days
  });
}
```

**Token Rotation Policy:**

- Refresh tokens: Rotate on every use
- Access tokens: No rotation (short-lived)
- Detect reuse of rotated tokens → revoke entire chain

## Consequences

### Positive

- XSS cannot access refresh tokens (HttpOnly)
- Token theft limited to access token lifespan
- Reuse detection catches token theft

### Negative

- Cookie-based storage requires CORS configuration
- Mobile apps need platform-specific Keychain integration

### Neutral

- Industry-standard approach (OAuth 2.0 BCP)

## References

- `UNIFIED-007-authentication-system-v3.0.md` (auth flows)
- `ebatt-spec-34-user-authentication-system` (implementation)
- OAuth 2.0 Browser BCP: https://datatracker.ietf.org/doc/html/draft-ietf-oauth-browser-based-apps
