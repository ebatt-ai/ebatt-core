// EBATT-247 Sprint 5: vent-ports patch stage behaviour; no stageStatuses (EBATT-550).
import { describe, it, expect } from 'vitest';
import { buildVentPortsPatch } from '@/lib/project-context/vent-ports-patch';
import type { VentilationPort } from '@/lib/h2-visualization/types';

const PORTS: VentilationPort[] = [
  { id: 'port-1', wall: 'south', offset: 5, type: 'inlet', heightM: 0.3 },
  { id: 'port-2', wall: 'north', offset: 5, type: 'outlet', heightM: 2.7 },
];

describe('buildVentPortsPatch', () => {
  it('writes the ventPorts payload verbatim and advances stage to max(9, prior)', () => {
    const low = buildVentPortsPatch({ ventPorts: PORTS, priorStage: 3 });
    expect(low.ventPorts).toEqual(PORTS);
    expect(low.stage).toBe(9);

    const high = buildVentPortsPatch({ ventPorts: PORTS, priorStage: 10 });
    expect(high.ventPorts).toEqual(PORTS);
    expect(high.stage).toBe(10);
  });

  it('should send no stageStatuses whatever the project held', () => {
    const withPorts = buildVentPortsPatch({ ventPorts: PORTS, priorStage: 9 });
    expect(withPorts.stage).toBe(9);
    expect(withPorts).not.toHaveProperty('stageStatuses');

    const withoutPorts = buildVentPortsPatch({ ventPorts: [], priorStage: 9 });
    expect(withoutPorts.stage).toBe(9);
    expect(withoutPorts).not.toHaveProperty('stageStatuses');
  });

  it('handles an empty port list: stage 9, no stageStatuses', () => {
    const patch = buildVentPortsPatch({ ventPorts: [], priorStage: 1 });
    expect(patch.ventPorts).toEqual([]);
    expect(patch.stage).toBe(9);
    expect(patch).not.toHaveProperty('stageStatuses');
  });
});
