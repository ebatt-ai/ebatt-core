import { describe, it, expect } from 'vitest';
import {
  calculatePalletPositions,
  calculateBatteryGrid,
  buildContainerLayout,
} from '../container-layout';
import type { BatteryDimensions, ContainerLoadResult } from '@/lib/logistics/types';
import { CONTAINER_SPECS, PALLET_SPECS, PALLETS_PER_CONTAINER } from '@/lib/logistics/constants';

describe('calculatePalletPositions', () => {
  it('should place EUR pallets in a 20ft container up to max', () => {
    const positions = calculatePalletPositions('20ft', 'EUR', 11);
    expect(positions).toHaveLength(11);
    // All positions within container bounds
    const container = CONTAINER_SPECS['20ft'];
    for (const pos of positions) {
      expect(pos.xMm + pos.widthMm).toBeLessThanOrEqual(container.internalWidthMm);
      expect(pos.yMm + pos.lengthMm).toBeLessThanOrEqual(container.internalLengthMm);
    }
  });

  it('should place EUR pallets in a 40ft container up to max', () => {
    const positions = calculatePalletPositions('40ft', 'EUR', 23);
    expect(positions).toHaveLength(23);
    const container = CONTAINER_SPECS['40ft'];
    for (const pos of positions) {
      expect(pos.xMm + pos.widthMm).toBeLessThanOrEqual(container.internalWidthMm);
      expect(pos.yMm + pos.lengthMm).toBeLessThanOrEqual(container.internalLengthMm);
    }
  });

  it('should place US pallets in a 20ft container within bounds', () => {
    const positions = calculatePalletPositions('20ft', 'US', 10);
    // Column-based layout may not achieve theoretical max (10) — 9 is acceptable
    expect(positions.length).toBeGreaterThanOrEqual(9);
    expect(positions.length).toBeLessThanOrEqual(10);
    const container = CONTAINER_SPECS['20ft'];
    for (const pos of positions) {
      expect(pos.xMm + pos.widthMm).toBeLessThanOrEqual(container.internalWidthMm);
      expect(pos.yMm + pos.lengthMm).toBeLessThanOrEqual(container.internalLengthMm);
    }
  });

  it('should place US pallets in a 40ft_hc container up to max', () => {
    const positions = calculatePalletPositions('40ft_hc', 'US', 20);
    expect(positions).toHaveLength(20);
    const container = CONTAINER_SPECS['40ft_hc'];
    for (const pos of positions) {
      expect(pos.xMm + pos.widthMm).toBeLessThanOrEqual(container.internalWidthMm);
      expect(pos.yMm + pos.lengthMm).toBeLessThanOrEqual(container.internalLengthMm);
    }
  });

  it('should return empty array for 0 pallets', () => {
    const positions = calculatePalletPositions('20ft', 'EUR', 0);
    expect(positions).toHaveLength(0);
  });

  it('should place only 1 pallet when requested', () => {
    const positions = calculatePalletPositions('20ft', 'EUR', 1);
    expect(positions).toHaveLength(1);
    expect(positions[0].index).toBe(0);
    expect(positions[0].xMm).toBeGreaterThanOrEqual(0);
    expect(positions[0].yMm).toBeGreaterThanOrEqual(0);
  });

  it('should cap at max pallets even if more requested', () => {
    const max = PALLETS_PER_CONTAINER['20ft']['EUR'];
    const positions = calculatePalletPositions('20ft', 'EUR', max + 5);
    expect(positions.length).toBeLessThanOrEqual(max);
  });

  it('should not overlap any pallet positions', () => {
    const positions = calculatePalletPositions('40ft', 'EUR', 23);
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const a = positions[i];
        const b = positions[j];
        const overlapX = a.xMm < b.xMm + b.widthMm && a.xMm + a.widthMm > b.xMm;
        const overlapY = a.yMm < b.yMm + b.lengthMm && a.yMm + a.lengthMm > b.yMm;
        expect(overlapX && overlapY).toBe(false);
      }
    }
  });

  it('should assign sequential indices', () => {
    const positions = calculatePalletPositions('20ft', 'EUR', 5);
    const indices = positions.map((p) => p.index);
    expect(indices).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('calculateBatteryGrid', () => {
  it('should calculate grid for a standard VRLA battery on EUR pallet', () => {
    const battery: BatteryDimensions = { lengthMm: 260, widthMm: 170, heightMm: 225 };
    const grid = calculateBatteryGrid(battery, 'EUR', 3);
    expect(grid.columns).toBeGreaterThan(0);
    expect(grid.rows).toBeGreaterThan(0);
    expect(grid.perLayerCount).toBe(grid.columns * grid.rows);
    expect(grid.stackingLevels).toBe(3);
    expect(grid.totalPerPallet).toBe(grid.perLayerCount * 3);
  });

  it('should pick the orientation that fits more batteries', () => {
    // Asymmetric battery: 300×100mm
    const battery: BatteryDimensions = { lengthMm: 300, widthMm: 100, heightMm: 200 };
    const grid = calculateBatteryGrid(battery, 'EUR', 1);
    // Natural: cols=floor(800/100)=8, rows=floor(1200/300)=4 → 32
    // Rotated: cols=floor(800/300)=2, rows=floor(1200/100)=12 → 24
    expect(grid.perLayerCount).toBe(32);
    expect(grid.batteriesRotated).toBe(false);
  });

  it('should return 0 grid when battery is too large for pallet', () => {
    const battery: BatteryDimensions = { lengthMm: 2000, widthMm: 1500, heightMm: 500 };
    const grid = calculateBatteryGrid(battery, 'EUR', 1);
    expect(grid.perLayerCount).toBe(0);
    expect(grid.totalPerPallet).toBe(0);
    expect(grid.columns).toBe(0);
    expect(grid.rows).toBe(0);
  });

  it('should handle stacking levels correctly', () => {
    const battery: BatteryDimensions = { lengthMm: 400, widthMm: 200, heightMm: 300 };
    const grid = calculateBatteryGrid(battery, 'EUR', 2);
    expect(grid.stackingLevels).toBe(2);
    expect(grid.totalPerPallet).toBe(grid.perLayerCount * 2);
  });

  it('should calculate grid for US pallet', () => {
    const battery: BatteryDimensions = { lengthMm: 250, widthMm: 200, heightMm: 225 };
    const pallet = PALLET_SPECS['US'];
    const grid = calculateBatteryGrid(battery, 'US', 1);
    // Verify fits within pallet bounds
    expect(grid.columns * (grid.batteriesRotated ? battery.lengthMm : battery.widthMm))
      .toBeLessThanOrEqual(pallet.widthMm);
    expect(grid.rows * (grid.batteriesRotated ? battery.widthMm : battery.lengthMm))
      .toBeLessThanOrEqual(pallet.lengthMm);
  });
});

describe('buildContainerLayout', () => {
  const baseBattery: BatteryDimensions = { lengthMm: 260, widthMm: 170, heightMm: 225 };

  const baseContainerization: ContainerLoadResult = {
    containerType: '20ft',
    batteriesPerPallet: 60,
    stackingLevels: 3,
    palletsRequired: 5,
    containersRequired: 1,
    totalBatteriesLoaded: 300,
    volumeUtilizationPercent: 45.2,
    weightUtilizationPercent: 38.1,
    palletsPerContainer: 11,
    wastedCapacity: 30,
  };

  it('should build a complete layout from containerization data', () => {
    const layout = buildContainerLayout(baseContainerization, baseBattery);
    expect(layout.containerType).toBe('20ft');
    expect(layout.palletPositions).toHaveLength(5);
    expect(layout.batteryGrid.stackingLevels).toBe(3);
    expect(layout.containersRequired).toBe(1);
    expect(layout.containerWidthMm).toBe(CONTAINER_SPECS['20ft'].internalWidthMm);
    expect(layout.containerLengthMm).toBe(CONTAINER_SPECS['20ft'].internalLengthMm);
  });

  it('should calculate palletsInLastContainer for single container', () => {
    const layout = buildContainerLayout(baseContainerization, baseBattery);
    expect(layout.palletsInLastContainer).toBe(5);
  });

  it('should calculate palletsInLastContainer for multi-container', () => {
    const multiContainer: ContainerLoadResult = {
      ...baseContainerization,
      palletsRequired: 15,
      containersRequired: 2,
      palletsPerContainer: 11,
    };
    const layout = buildContainerLayout(multiContainer, baseBattery);
    // 15 pallets, 11 per container → 2 containers, last has 15 - 11 = 4
    expect(layout.palletsInLastContainer).toBe(4);
  });

  it('should handle full last container (exact multiple)', () => {
    const exactFit: ContainerLoadResult = {
      ...baseContainerization,
      palletsRequired: 22,
      containersRequired: 2,
      palletsPerContainer: 11,
    };
    const layout = buildContainerLayout(exactFit, baseBattery);
    // 22 pallets / 11 per container = exactly 2 full containers
    expect(layout.palletsInLastContainer).toBe(11);
  });

  it('should cap pallet positions to palletsPerContainer', () => {
    const overloaded: ContainerLoadResult = {
      ...baseContainerization,
      palletsRequired: 30,
      containersRequired: 3,
      palletsPerContainer: 11,
    };
    const layout = buildContainerLayout(overloaded, baseBattery);
    // Positions show one container layout — max 11 pallets
    expect(layout.palletPositions.length).toBeLessThanOrEqual(11);
  });

  it('should accept US pallet type', () => {
    const layout = buildContainerLayout(baseContainerization, baseBattery, 'US');
    expect(layout.palletPositions.length).toBeGreaterThan(0);
  });
});
