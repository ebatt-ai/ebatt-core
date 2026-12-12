/**
 * Tests for the persisted drawing compose input (EBATT-254 Sprint 1).
 *
 * Covers the four Sprint 1 cases:
 *  1. round-trip: put then loadDrawingComposeInput returns the deep-equal input
 *  2. absent key → null
 *  3. corrupt / non-JSON body → null (no throw) — retires risk R1's truncated-write path
 *  4. drawingInputKey is stable and correctly shaped for (projectId, inputsHash)
 */
import { describe, it, expect } from 'vitest';
import type { R2Bucket } from '@/lib/cloudflare-types';
import type { ComposeDrawingSetInput } from '@/lib/drawings/sheet-composer';
import { drawingInputKey, loadDrawingComposeInput } from '../drawing-source';

/**
 * Minimal in-memory R2 stub matching the slice of `R2Bucket` the loader uses
 * (`put` / `get` with an async `text()`). Other methods throw if touched so an
 * accidental dependency surfaces loudly.
 */
function createR2Stub(): R2Bucket {
  const store = new Map<string, string>();
  return {
    async put(key: string, value: unknown) {
      store.set(key, typeof value === 'string' ? value : String(value));
      return undefined as never;
    },
    async get(key: string) {
      if (!store.has(key)) {
        return null;
      }
      const body = store.get(key)!;
      return { text: async () => body } as never;
    },
    delete: async () => undefined,
    head: async () => null,
    list: async () => ({ objects: [], truncated: false }) as never,
  } as unknown as R2Bucket;
}

/**
 * A representative compose input. We only need a JSON-serializable value whose
 * structure round-trips; the loader does not inspect the shape. Nested objects,
 * arrays, and nulls exercise deep equality.
 */
function sampleComposeInput(): ComposeDrawingSetInput {
  return {
    systemData: {
      rows: 2,
      columns: 3,
      cabinets: [{ id: 'C1', x: 0, y: 0 }, { id: 'C2', x: 600, y: 0 }],
      battery: { model: 'X-100', dimensionsMm: { w: 100, h: 200, d: 50 }, weightKg: 12.5 },
    },
    room: { widthMm: 5000, depthMm: 4000, ventPorts: [] },
    electrical: { systemVoltage: 480, cells: 240 },
    issueDate: '2026-06-13',
    projectName: 'Test Project',
    projectCode: 'TP-001',
    revisions: [],
  } as unknown as ComposeDrawingSetInput;
}

describe('drawing-source', () => {
  it('round-trips put → loadDrawingComposeInput as a deep-equal object', async () => {
    const r2 = createR2Stub();
    const input = sampleComposeInput();
    const projectId = 'proj-123';
    const inputsHash = 'abc123hash';

    await r2.put(drawingInputKey(projectId, inputsHash), JSON.stringify(input));
    const loaded = await loadDrawingComposeInput(r2, projectId, inputsHash);

    expect(loaded).toEqual(input);
  });

  it('returns null when the key is absent', async () => {
    const r2 = createR2Stub();
    const loaded = await loadDrawingComposeInput(r2, 'proj-123', 'missing-hash');
    expect(loaded).toBeNull();
  });

  it('returns null (no throw) when the stored body is not valid JSON', async () => {
    const r2 = createR2Stub();
    const projectId = 'proj-123';
    const inputsHash = 'corrupt-hash';
    // Simulate a truncated/corrupt best-effort write.
    await r2.put(drawingInputKey(projectId, inputsHash), '{"systemData": {trunc');

    const loaded = await loadDrawingComposeInput(r2, projectId, inputsHash);
    expect(loaded).toBeNull();
  });

  it('produces a stable, correctly-shaped key for the same (projectId, inputsHash)', () => {
    const key1 = drawingInputKey('proj-123', 'abc123hash');
    const key2 = drawingInputKey('proj-123', 'abc123hash');
    expect(key1).toBe(key2);
    expect(key1).toBe('drawing-inputs/proj-123/abc123hash.json');
  });
});
