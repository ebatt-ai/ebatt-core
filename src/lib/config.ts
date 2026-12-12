/**
 * Application configuration module
 * Provides type-safe access to default values and configuration
 */

export const config = {
  ui: {
    calculator: {
      ieee485: {
        systemVoltage: "48" as string,
        temperature: "25" as string,
      },
    },
  },
};

export type AppConfig = typeof config;

/**
 * EBATT-255 Sprint 2 — legacy 2D-route sunset (activated by EBATT-326 Sprint 1).
 * Flipped to `true`: the §9 hard parity checklist is met (plan camera, Safety
 * panel, drawings, and interaction modes shipped via EBATT-309/310/311/314), so
 * /room-layout and /h2-zones now issue param-mapped 3xx redirects to
 * /design-studio (Next `redirect()` default status — not a hardcoded code).
 *
 * Named export (not nested in `config`) so it is independently `vi.mock`-able
 * per test branch without disturbing the `config` object the clients import.
 */
export const LEGACY_2D_REDIRECTS_ENABLED = true;
