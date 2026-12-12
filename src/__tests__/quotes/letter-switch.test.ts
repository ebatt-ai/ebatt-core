/**
 * EBATT-870 Sprint 1 — the Letter of Intent switch is off unless the deployment variable is
 * exactly "true", and it is read at call time (SPEC §2, plan D8, OD-B4, amendment 5).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LETTER_OF_INTENT_ENABLED_ENV,
  isLetterOfIntentEnabled,
} from "@/lib/quotes/letter-switch";

const original = process.env[LETTER_OF_INTENT_ENABLED_ENV];

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env[LETTER_OF_INTENT_ENABLED_ENV];
  else process.env[LETTER_OF_INTENT_ENABLED_ENV] = value;
}

describe("isLetterOfIntentEnabled", () => {
  beforeEach(() => {
    setSwitch(undefined);
  });

  afterEach(() => {
    if (original === undefined) delete process.env[LETTER_OF_INTENT_ENABLED_ENV];
    else process.env[LETTER_OF_INTENT_ENABLED_ENV] = original;
  });

  it("should be off for an absent variable and every value other than the exact string true", () => {
    for (const value of [undefined, "", "false", "0", "1", "TRUE", "True", "true ", "yes"]) {
      setSwitch(value);
      expect(isLetterOfIntentEnabled(), String(value)).toBe(false);
    }
  });

  it("should be on only for the exact string true", () => {
    setSwitch("true");
    expect(isLetterOfIntentEnabled()).toBe(true);
  });

  it("should read the variable at call time, not once at import", () => {
    setSwitch("false");
    expect(isLetterOfIntentEnabled()).toBe(false);
    setSwitch("true");
    expect(isLetterOfIntentEnabled()).toBe(true);
    setSwitch("false");
    expect(isLetterOfIntentEnabled()).toBe(false);
  });

  it("should name the deployment variable LETTER_OF_INTENT_ENABLED", () => {
    expect(LETTER_OF_INTENT_ENABLED_ENV).toBe("LETTER_OF_INTENT_ENABLED");
  });
});
