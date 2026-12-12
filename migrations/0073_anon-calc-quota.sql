-- Migration 0073: anon_calc_quota — durable, server-side free-use quota for
-- anonymous calculator computes (EBATT-363 / P13).
--
-- The product markets the IEEE 485 calculator as "Free for 3 uses."
-- (src/app/tools/ieee-485-battery-sizing/page.tsx:12), but the only thing
-- implementing that promise is src/lib/calc-gate.ts — a localStorage counter any
-- visitor can reset from devtools and which the server never sees. This table is
-- the server-side enforcement point: one row per (anon session, scope), keyed on
-- the HttpOnly `ebatt_anon_sid` cookie (src/lib/auth/anon-session.ts:14).
--
-- NO FOREIGN KEY, deliberately. anon_id is cookie-borne and has no users row, so
-- an FK here would fail every insert on the exact path it is meant to meter.
--
-- calc_count is deliberately MONOTONE — it keeps climbing past the limit on
-- rejected calls. The writer is a single-statement atomic UPSERT ... RETURNING,
-- which has no check-then-write race; a `WHERE calc_count < 3` guard would make
-- "no row returned" ambiguous between insert-happened and limit-reached. The
-- allowance is a pure comparison in the app layer (consumeAnonCalcQuota,
-- src/lib/quota/anon-calc-quota.ts) and never flips back to true.
--
-- scope is part of the PK so a future h2-venting rollout does not share IEEE
-- 485's budget. Only 'ieee485' is written today.
--
-- Keyed on the anon session ONLY, never on IP: the runtime-acceptance suite
-- drives >=9 anonymous computes from a single GitHub runner IP, so an IP key
-- would 429 the very registry rows this program is fixing.
--
-- Bound honestly: this meters an anon SESSION, not a human. Discarding the
-- cookie yields a fresh budget. It is a strict improvement over a
-- devtools-resettable localStorage integer, not an abuse-prevention control.

CREATE TABLE anon_calc_quota (
  anon_id       TEXT    NOT NULL,
  scope         TEXT    NOT NULL,
  calc_count    INTEGER NOT NULL DEFAULT 0,
  first_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_seen_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (anon_id, scope)
) STRICT;

-- Supports a future pruning job. No pruning job is in this spec's scope.
CREATE INDEX idx_anon_calc_quota_last_seen ON anon_calc_quota(last_seen_at);
