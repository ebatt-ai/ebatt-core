/**
 * DISTSWMODEL (EBATT-627) Sprint 2, case 8: the IEEE 485 single-line diagram golden, pinned before any
 * SLD work (Sprints 3-4 add the N-string/N-bus layout beside it and must leave this one unchanged).
 * Digests captured on 86fa1cd7 (Sprint 1 merged; studio and drawing code unchanged). Method: ran this test
 * with a deliberately wrong expected value and copied each received sha256 of JSON.stringify(layout) from
 * the failure (the EBATT-599 precedent, project-equipment-rack.test.ts:88-90). Never re-capture: a changed
 * digest is a regression in computeSLDLayout.
 */
import { describe, expect, it } from 'vitest';

import { computeSLDLayout, type SLDLayoutInput } from '@/lib/drawings/sld-layout';

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const INPUTS: Record<string, SLDLayoutInput> = {
  /** single-line-diagram.test.ts makeInput() default. */
  vrla125: {
    systemVoltage: 125, batteryType: 'vrla', cellsInSeries: 60,
    stringCapacity: 1250, requiredCellCapacity: 1147, peakCurrent: 850, avgCurrent: 425,
  },
  lithium48: {
    systemVoltage: 48, batteryType: 'lithium', cellsInSeries: 24,
    stringCapacity: 200, requiredCellCapacity: 180, peakCurrent: 120, avgCurrent: 60,
  },
  vla250: {
    systemVoltage: 250, batteryType: 'vla', cellsInSeries: 120,
    stringCapacity: 2000, requiredCellCapacity: 1800, peakCurrent: 1500, avgCurrent: 700,
  },
  vrla12NoPeak: {
    systemVoltage: 12, batteryType: 'vrla', cellsInSeries: 6,
    stringCapacity: 100, requiredCellCapacity: 90, peakCurrent: 0, avgCurrent: 5,
  },
};

const GOLDEN_SHA256: Record<keyof typeof INPUTS, string> = {
  vrla125: "db4751236c338b8cf791facd7dbafa5ddd5d74c96c4d33cb924ae6fb58197df2",
  lithium48: "6824ba62702090d181047dfe0bbaa0eae00ae4bc2edc834da6137d0e7b3cba2b",
  vla250: "e6acb74f245071124ff0460782e7685b29f1013bd95485c5536c384a0d4c0124",
  vrla12NoPeak: "461d36f87c0e440c4af4ffcfea73ccca820ef6389b020567f19458f81de0b6e5",
};

describe("IEEE 485 SLD golden (EBATT-627 case 8)", () => {
  it.each(Object.keys(INPUTS))("should keep the computeSLDLayout bytes for %s", async (name) => {
    expect(await sha256Hex(JSON.stringify(computeSLDLayout(INPUTS[name])))).toBe(GOLDEN_SHA256[name]);
  });
});
