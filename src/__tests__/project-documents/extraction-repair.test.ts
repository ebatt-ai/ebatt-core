/**
 * Tests for the wrapped-object repair helper (EBATT-BUGFIX-3338).
 * The helper removes exactly one JSON-string wrapper around the whole answer
 * and returns null for every other shape.
 */
import { describe, it, expect } from 'vitest';
import { repairWrappedObject } from '@/lib/project-documents/extraction-repair';

/** The helper ignores the error argument; any value stands in for the SDK's. */
const anyError = new Error('schema') as never;

describe('repairWrappedObject', () => {
  it('should unwrap a whole answer stored as a JSON string in one property', async () => {
    const text = JSON.stringify({
      acceptableChemistries: JSON.stringify({ projectType: 'substation', systemVoltage: 108 }),
    });
    await expect(repairWrappedObject({ text, error: anyError })).resolves.toBe(
      '{"projectType":"substation","systemVoltage":108}',
    );
  });

  it('should return null for a normal two-property object', async () => {
    const text = JSON.stringify({ projectType: 'substation', systemVoltage: 108 });
    await expect(repairWrappedObject({ text, error: anyError })).resolves.toBeNull();
  });

  it('should return null when the single property value is not JSON', async () => {
    const text = JSON.stringify({ projectName: 'Remote Substation' });
    await expect(repairWrappedObject({ text, error: anyError })).resolves.toBeNull();
  });

  it('should return null when the inner JSON is an array', async () => {
    const text = JSON.stringify({ items: '[1,2]' });
    await expect(repairWrappedObject({ text, error: anyError })).resolves.toBeNull();
  });

  it('should return null when the inner JSON is a number', async () => {
    const text = JSON.stringify({ count: '42' });
    await expect(repairWrappedObject({ text, error: anyError })).resolves.toBeNull();
  });

  it('should return null when the text is not JSON', async () => {
    await expect(
      repairWrappedObject({ text: 'not json at all', error: anyError }),
    ).resolves.toBeNull();
  });

  it('should return null for a top-level array', async () => {
    await expect(
      repairWrappedObject({ text: '[{"projectType":"general"}]', error: anyError }),
    ).resolves.toBeNull();
  });

  it('should return null for a top-level null', async () => {
    await expect(repairWrappedObject({ text: 'null', error: anyError })).resolves.toBeNull();
  });

  it('should return null when the single property value is not a string', async () => {
    const text = JSON.stringify({ systemVoltage: 108 });
    await expect(repairWrappedObject({ text, error: anyError })).resolves.toBeNull();
  });

  it('should return null when the inner JSON is null', async () => {
    const text = JSON.stringify({ value: 'null' });
    await expect(repairWrappedObject({ text, error: anyError })).resolves.toBeNull();
  });
});
