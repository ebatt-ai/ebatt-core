# Runtime-acceptance E2E

This directory holds the `*.runtime.spec.ts` §8.A **Runtime Acceptance** checks —
Playwright probes that exercise a user-observable surface against a **real Workers
preview**, not a vitest mock (a route can pass every mock and still 500 on the live
edge — the Design Studio drawings-500, #304).

Any spec that exercises an **authenticated** flow needs a seeded identity, or its
real cases self-skip and the gate goes green without ever running the round-trip.
`scripts/seed-runtime-acceptance-e2e.ts` forges one canonical authenticated
identity plus an owned project directly into the local D1 the job migrates (the
`DB` binding — see Notes) and prints the standard env block below. This file plus
that seed script are the **foundation only** — the harness is wired into the CI job
by **P02** (EBATT-335), not by this item.

## Runtime-acceptance env convention

`scripts/seed-runtime-acceptance-e2e.ts` prints these exports (verified against the
printed block at the foot of its `main()`, `seed-runtime-acceptance-e2e.ts:415-427`
— re-measure rather than trusting this number, the block moves):

| Var | What it is |
|-----|------------|
| `E2E_SESSION_COOKIE` | raw `ebatt_session` value of the seeded session |
| `E2E_OWNER_SESSION`  | alias of `E2E_SESSION_COOKIE` — **same session id** |
| `E2E_PROJECT_ID`     | a `project_contexts` id the seeded session owns |
| `E2E_QUOTE_REQUEST_ID` | a `quote_requests` id owned by the session and linked to that project (EBATT-357). Operator-debug only — no runtime spec reads this name |
| `E2E_DOC_ID`         | a `doc_register` id (doc_type `FLOOR`, rev 1) in that project, with its R2 object seeded (EBATT-345) |
| `E2E_NONOWNER_SESSION` | a **second** session belonging to a different user in the same tenant, owning nothing (EBATT-345) |

`E2E_OWNER_SESSION` and `E2E_SESSION_COOKIE` are the same value under two names, so
specs written to either convention resolve to one seeded identity with no per-spec
edit.

### Five of these six names are asserted by CI (EBATT-430, #785)

The `§8.A seed shared runtime-acceptance identity + export env (EBATT-340)` step in
`e2e-runtime-acceptance.yml` and `e2e-runtime-browser.yml` now checks the seed's
printed block **by variable name** before forwarding anything to `$GITHUB_ENV`:

- Asserted: `E2E_SESSION_COOKIE`, `E2E_OWNER_SESSION`, `E2E_PROJECT_ID`,
  `E2E_DOC_ID`, `E2E_NONOWNER_SESSION`. If the seed stops printing one of them, the
  seed step exits 1 and the `ebatt-269-runtime` / `ebatt-269-browser` **jobs go
  red** — by design. Their absence used to leave the step green while every spec
  gated on those names self-skipped. (`ebatt-269-runtime` is treated as required by
  project convention; it is not enforced by server-side branch protection.)
- **Not** asserted: `E2E_QUOTE_REQUEST_ID`. It stays operator-debug only, matching
  the note in the table above. It is still forwarded to `$GITHUB_ENV` — only the
  missing-variable check ignores it.

If a future seed legitimately stops printing one of the five, update the step's
`for v in …` loop **and** `src/__tests__/scripts/seed-step-failloud-guard.test.ts`
in the same change. The step must remain byte-identical in both workflow files, and
must contain no `|| true` (EBATT-395 §8.A A3). Two offline checks cover this:
`npm run verify:seed-failloud` executes the real block under `bash -e`, and the
vitest guard above asserts its text; the former also runs in the `typecheck` job on
every PR.

### Run locally

```bash
npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
npx tsx scripts/seed-runtime-acceptance-e2e.ts      # prints the exports; eval them
npm run preview:local -- --port 8788                # routes-stripped (see #46)
E2E_PREVIEW_BASE_URL=http://localhost:8788 npm run test:e2e:runtime
```

`eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export ')"` is a
convenient way to load the vars into the current shell before the preview and test
steps.

The seed also writes one small object into **local** R2
(`ebatt-project-docs/objects/<sha256>`, always `--local`) and reads it back,
failing loudly if the readback does not match. Both the seed and the preview run
from the repo root with no `--persist-to`, so they share the default local store;
if a download case 404s while the seed's readback passed, the two stores have
diverged and both sides need a matching explicit `--persist-to`.

### Plug a new spec in

No new seed is needed for the session-only / owner-session shapes:

1. Read your session var — `process.env.E2E_SESSION_COOKIE` (or the
   `E2E_OWNER_SESSION` alias) and `process.env.E2E_PROJECT_ID`.
2. Set the request cookie with `SESSION_CONFIG.COOKIE_NAME` (`ebatt_session`,
   `src/lib/auth/types.ts`) — e.g. `ebatt_session=${process.env.E2E_SESSION_COOKIE}`.
3. Gate the real cases so they self-skip when no identity is seeded:
   `test.skip(!process.env.E2E_SESSION_COOKIE, "needs seeded session")`.

The seeded identity owns a `project_contexts` row, so an owner-scoped route such as
`GET /api/v1/projects/${E2E_PROJECT_ID}` returns **401** with no cookie, **404** for
a non-owner, and **200** `{ result: { project } }` for the seeded owner
(`src/app/api/v1/projects/[id]/route.ts:60-76`).

### Two-principal and seeded-document shapes (EBATT-345)

Two further shapes need no new seed either:

- **Ownership negatives.** Read `process.env.E2E_NONOWNER_SESSION` and send it as
  the `ebatt_session` cookie against a resource `E2E_PROJECT_ID` identifies. It is
  a *valid* session for a *different* user in the *same* tenant, so an
  ownership-gated route answers **403**, not the 401 a missing/garbage cookie would
  produce. That distinction is the whole point of the second principal: 401 would
  only prove the cookie was rejected, never that ownership was checked.
- **Document-backed routes.** Read `process.env.E2E_DOC_ID`. It is a `FLOOR`
  document at rev 1 in `E2E_PROJECT_ID`, and its bytes really are in local R2, so
  routes that stream or ZIP it return 2xx rather than 404.

Two cautions on the document fixture:

- A 403 is not self-identifying. `src/lib/api/auth-middleware.ts` also answers 403
  when a request carries a disallowed `Origin`. Playwright's `APIRequestContext`
  sends no `Origin` by default, so it should not fire — but treat a non-owner 403 as
  proof of ownership enforcement only when a *positive* owner case in the same file
  is also green. Alone, it can be right for the wrong reason.
- Package/ZIP routes assemble **every** document in the project and throw if any one
  is missing its R2 object (`src/lib/packages/assembler.ts`). Other §8.A gates in
  the same job write documents into this same fixture project; they currently upload
  real bytes, so the ZIP holds. A gate that ever wrote metadata-only documents would
  break those cases for reasons unrelated to the spec under test.

## Notes

- **Seeds target the `DB` *binding*, not a database name.** `wrangler d1 execute DB
  --local` resolves the `d1_databases[].binding` in `wrangler.jsonc` to the one
  local sqlite (keyed by `database_id`) that the preview Worker also reads, which is
  what makes seed and preview share state. The `database_name` behind that binding
  has drifted over time (`ebatt-users-v4`→`v5`→`v6`) and naming it directly is how
  seeds silently wrote to a database the preview never opened — the failure EBATT-344
  fixed. Target `DB`, and always pass `--local`, which is why no seed can reach a
  deployed database. Folding the remaining older, name-targeted seeds onto this
  shared identity is separate work (P05), out of scope here.
- **Use `preview:local`, not `wrangler dev`.** `scripts/preview-local.mjs` writes a
  routes-stripped `wrangler.dev.jsonc` so in-browser session-authenticated POSTs are
  not 403'd by the `ebatt.ai` route-host simulation (#46).
- **Sessions are opaque DB rows.** No Cloudflare credential is needed: a valid
  session is any `user_sessions` row that is active with a far-future expiry and
  whose id is presented as the `ebatt_session` cookie. That is why a direct-INSERT
  forge works — the same mechanism `scripts/seed-design-studio-e2e.ts` already uses.
