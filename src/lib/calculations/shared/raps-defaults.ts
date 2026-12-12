/**
 * ADR-078 CYC-1 cycling defaults, client-safe (EBATT-941, spec §6.1).
 *
 * `schema/config.json` `$defs.rapsSizing` is the documented source of truth;
 * the frozen constant below mirrors it so the Worker never imports the config
 * document (the `lithium-defaults.ts` pattern). `raps-defaults-parity.test.ts`
 * fails if the two disagree, so an edit to either side lands in one commit.
 *
 * Only these two values are RAPS defaults; spec §2.5 forbids any other
 * invented default. `endOfLifeFraction`/`continuousC` are read from
 * `LITHIUM_DEFAULTS` in Sprint 4 and are not re-declared here.
 */

/** Mirrors schema/config.json $defs.rapsSizing; parity test fails on drift. */
export const RAPS_DEFAULTS = Object.freeze({
  designMargin: 0,
  lithiumUsableFraction: 0.8,
} as const);
