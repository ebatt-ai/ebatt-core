/**
 * Unit tests for hybrid simulation R2 storage (EBATT-101 Sprint 1).
 * Tests gzip round-trip and deletion.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  storeSimulationOutput,
  retrieveSimulationOutput,
  deleteSimulationOutput,
} from '@/lib/hybrid-calculator/storage';
import { gzipSync } from 'fflate';
import type { SimulationOutput } from '@/lib/hybrid-calculator/engine/types';

// ── R2 mock ───────────────────────────────────────────────────────────────

function createMockR2(): {
  r2: ReturnType<typeof createR2>;
  putMock: ReturnType<typeof vi.fn>;
  getMock: ReturnType<typeof vi.fn>;
  deleteMock: ReturnType<typeof vi.fn>;
} {
  const putMock = vi.fn().mockResolvedValue({ key: 'test-key' });
  const getMock = vi.fn();
  const deleteMock = vi.fn().mockResolvedValue(undefined);

  const r2 = {
    put: putMock,
    get: getMock,
    delete: deleteMock,
    head: vi.fn(),
    list: vi.fn(),
  };

  return { r2, putMock, getMock, deleteMock };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createR2(): any { return createMockR2().r2; }

const SAMPLE_OUTPUT: SimulationOutput = {
  topology: { id: 3, name: 'Solar PV-Battery' },
  hourlyLoad: new Array(8760).fill(1000),
  hourlyPV: new Array(8760).fill(500),
  hourlySoC: new Array(8761).fill(80),
  hourlyUnsupplied: new Array(8760).fill(0),
  summary: {
    totalEnergyDemand: 8760,
    energyUnsupplied: 0,
    unsuppliedPercent: 0,
    pvOutput: {
      totalGHI: 5000,
      totalIncident: 4500,
      totalPV: 4380,
      usefulPV: 4380,
      excessPV: 0,
    },
    batterySupplied: 4380,
  },
};

describe('hybrid-calculator storage', () => {
  describe('storeSimulationOutput', () => {
    it('should put gzipped JSON to R2 and return the key', async () => {
      const { r2, putMock } = createMockR2();

      const key = await storeSimulationOutput(r2, 'sim-001', SAMPLE_OUTPUT);

      expect(key).toBe('simulations/sim-001.json.gz');
      expect(putMock).toHaveBeenCalledOnce();
      const [putKey, putData, putOpts] = putMock.mock.calls[0];
      expect(putKey).toBe('simulations/sim-001.json.gz');
      expect(putData).toBeInstanceOf(ArrayBuffer);
      expect(putOpts.httpMetadata.contentType).toBe('application/gzip');
    });
  });

  describe('retrieveSimulationOutput', () => {
    it('should decompress and parse gzipped JSON from R2', async () => {
      const { r2, getMock } = createMockR2();

      // Prepare gzipped data matching what storeSimulationOutput would create
      const json = JSON.stringify(SAMPLE_OUTPUT);
      const encoder = new TextEncoder();
      const compressed = gzipSync(encoder.encode(json));

      getMock.mockResolvedValue({
        arrayBuffer: async () => compressed.buffer,
      });

      const result = await retrieveSimulationOutput(r2, 'simulations/sim-001.json.gz');

      expect(result).not.toBeNull();
      expect(result!.topology.id).toBe(3);
      expect(result!.hourlyLoad).toHaveLength(8760);
      expect(result!.summary.totalEnergyDemand).toBe(8760);
    });

    it('should return null when R2 object not found', async () => {
      const { r2, getMock } = createMockR2();
      getMock.mockResolvedValue(null);

      const result = await retrieveSimulationOutput(r2, 'simulations/nonexistent.json.gz');
      expect(result).toBeNull();
    });
  });

  describe('deleteSimulationOutput', () => {
    it('should call r2.delete with the key', async () => {
      const { r2, deleteMock } = createMockR2();

      await deleteSimulationOutput(r2, 'simulations/sim-001.json.gz');

      expect(deleteMock).toHaveBeenCalledWith('simulations/sim-001.json.gz');
    });

    it('should swallow R2 delete errors', async () => {
      const { r2, deleteMock } = createMockR2();
      deleteMock.mockRejectedValue(new Error('R2 network error'));

      // Should not throw
      await expect(deleteSimulationOutput(r2, 'simulations/sim-001.json.gz')).resolves.toBeUndefined();
    });
  });
});
