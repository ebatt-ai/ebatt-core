/**
 * EBATT-245 Sprint 2: Zod boundary validation for the Design Studio
 * ProjectContext schema delta (ventPorts, ventilationResult, sectorPreset,
 * drawingSet). The patch schema IS the PATCH route allowlist.
 */
import { describe, it, expect } from 'vitest';
import { ProjectContextPatchSchema } from '@/lib/project-context/schemas';

const VALID_PORT = { id: 'port-1', wall: 'north', offset: 0.5, type: 'inlet' };

const VALID_DRAWING_SET = {
  floorDocId: 'doc-floor-1',
  elevationDocId: 'doc-elev-1',
  floor3dDocId: null,
  generatedAt: '2026-06-12T00:00:00Z',
  inputsHash: 'abc123',
};

describe('ProjectContextPatchSchema — EBATT-245 schema delta', () => {
  // Case 1: valid ventPorts array (with and without heightM) parses
  it('should accept a valid ventPorts array without heightM', () => {
    const result = ProjectContextPatchSchema.safeParse({
      ventPorts: [VALID_PORT],
    });
    expect(result.success).toBe(true);
  });

  it('should accept a valid ventPorts array with heightM', () => {
    const result = ProjectContextPatchSchema.safeParse({
      ventPorts: [
        { ...VALID_PORT, heightM: 0.3 },
        { id: 'port-2', wall: 'south', offset: 2, type: 'outlet', heightM: 2.4 },
      ],
    });
    expect(result.success).toBe(true);
  });

  // Case 2: bad wall value rejected; negative offset rejected
  it('should reject a vent port with an invalid wall value', () => {
    const result = ProjectContextPatchSchema.safeParse({
      ventPorts: [{ ...VALID_PORT, wall: 'ceiling' }],
    });
    expect(result.success).toBe(false);
  });

  it('should reject a vent port with a negative offset', () => {
    const result = ProjectContextPatchSchema.safeParse({
      ventPorts: [{ ...VALID_PORT, offset: -1 }],
    });
    expect(result.success).toBe(false);
  });

  // Case 3: drawingSet with all fields parses; missing inputsHash rejected
  it('should accept a drawingSet with all fields', () => {
    const result = ProjectContextPatchSchema.safeParse({
      drawingSet: VALID_DRAWING_SET,
    });
    expect(result.success).toBe(true);
  });

  it('should reject a drawingSet missing inputsHash', () => {
    const { inputsHash: _omitted, ...withoutHash } = VALID_DRAWING_SET;
    const result = ProjectContextPatchSchema.safeParse({
      drawingSet: withoutHash,
    });
    expect(result.success).toBe(false);
  });

  // Case 4: unknown extra key in a vent port rejected (.strict())
  it('should reject a vent port with an unknown extra key', () => {
    const result = ProjectContextPatchSchema.safeParse({
      ventPorts: [{ ...VALID_PORT, diameterM: 0.2 }],
    });
    expect(result.success).toBe(false);
  });

  // Case 5: sectorPreset accepts a string and null; rejects >40 chars
  it('should accept sectorPreset as a string and as null', () => {
    expect(
      ProjectContextPatchSchema.safeParse({ sectorPreset: 'telecom' }).success,
    ).toBe(true);
    expect(
      ProjectContextPatchSchema.safeParse({ sectorPreset: null }).success,
    ).toBe(true);
  });

  it('should reject a sectorPreset longer than 40 characters', () => {
    const result = ProjectContextPatchSchema.safeParse({
      sectorPreset: 'x'.repeat(41),
    });
    expect(result.success).toBe(false);
  });

  // Case 6: ventilationResult accepts arbitrary object and null
  it('should accept ventilationResult as an arbitrary object and as null', () => {
    expect(
      ProjectContextPatchSchema.safeParse({
        ventilationResult: { airflowM3h: 42, method: 'EN-50272-2' },
      }).success,
    ).toBe(true);
    expect(
      ProjectContextPatchSchema.safeParse({ ventilationResult: null }).success,
    ).toBe(true);
  });
});
