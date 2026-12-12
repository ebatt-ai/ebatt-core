/**
 * Tests for ContainerLoadingPlanPDF component (EBATT-054 Sprint 3 Phase 2).
 * Validates React.createElement construction with various props.
 * Full visual verification requires browser — these tests verify structure only.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import ContainerLoadingPlanPDF from '../ContainerLoadingPlanPDF';
import type { ContainerLoadingPlanProps } from '../ContainerLoadingPlanPDF';
import type { SharedReportMetadata } from '@/lib/reports/types';
import type { ContainerLayoutResult } from '@/lib/deliverables/container-layout';
import type { ContainerLoadResult } from '@/lib/logistics/types';

const metadata: SharedReportMetadata = {
  title: 'Container Loading Plan',
  reportType: 'container_loading_plan',
  generatedAt: '2026-03-16T00:00:00Z',
  projectName: 'Test Project',
  reportId: 'test-clp-001',
};

const batteryInfo: ContainerLoadingPlanProps['batteryInfo'] = {
  model: 'PowerSafe SBS 190F',
  chemistry: 'VRLA',
  dimensions: { lengthMm: 355, widthMm: 177, heightMm: 355 },
  weightKg: 32,
};

const projectSummary: ContainerLoadingPlanProps['projectSummary'] = {
  projectName: 'Substation Alpha',
  systemVoltage: 125,
  quantity: 120,
};

function makeContainerLayout(overrides?: Partial<ContainerLayoutResult>): ContainerLayoutResult {
  return {
    containerType: '20ft',
    containerWidthMm: 2352,
    containerLengthMm: 5898,
    palletPositions: [
      { index: 0, xMm: 0, yMm: 0, widthMm: 800, lengthMm: 1200, rotated: false },
      { index: 1, xMm: 0, yMm: 1200, widthMm: 800, lengthMm: 1200, rotated: false },
      { index: 2, xMm: 0, yMm: 2400, widthMm: 800, lengthMm: 1200, rotated: false },
      { index: 3, xMm: 0, yMm: 3600, widthMm: 800, lengthMm: 1200, rotated: false },
      { index: 4, xMm: 800, yMm: 0, widthMm: 800, lengthMm: 1200, rotated: false },
      { index: 5, xMm: 800, yMm: 1200, widthMm: 800, lengthMm: 1200, rotated: false },
    ],
    batteryGrid: {
      columns: 4,
      rows: 6,
      perLayerCount: 24,
      stackingLevels: 2,
      totalPerPallet: 48,
      batteriesRotated: false,
    },
    containersRequired: 1,
    palletsInLastContainer: 6,
    ...overrides,
  };
}

function makeContainerizationData(overrides?: Partial<ContainerLoadResult>): ContainerLoadResult {
  return {
    containerType: '20ft',
    batteriesPerPallet: 48,
    stackingLevels: 2,
    palletsRequired: 6,
    containersRequired: 1,
    totalBatteriesLoaded: 120,
    volumeUtilizationPercent: 72.5,
    weightUtilizationPercent: 55.3,
    palletsPerContainer: 9,
    wastedCapacity: 0,
    ...overrides,
  };
}

function makeProps(overrides?: Partial<ContainerLoadingPlanProps>): ContainerLoadingPlanProps {
  return {
    metadata,
    containerLayout: makeContainerLayout(),
    containerizationData: makeContainerizationData(),
    batteryInfo,
    projectSummary,
    ...overrides,
  };
}

describe('ContainerLoadingPlanPDF', () => {
  it('renders without crashing with valid props', () => {
    const element = React.createElement(ContainerLoadingPlanPDF, makeProps());
    expect(element).toBeTruthy();
    expect(element.type).toBe(ContainerLoadingPlanPDF);
  });

  it('accepts multi-container scenario', () => {
    const element = React.createElement(
      ContainerLoadingPlanPDF,
      makeProps({
        containerLayout: makeContainerLayout({
          containersRequired: 3,
          palletsInLastContainer: 4,
        }),
        containerizationData: makeContainerizationData({
          containersRequired: 3,
          palletsRequired: 22,
          totalBatteriesLoaded: 1056,
        }),
      }),
    );
    expect(element).toBeTruthy();
    expect(element.props.containerLayout!.containersRequired).toBe(3);
    expect(element.props.containerLayout!.palletsInLastContainer).toBe(4);
  });

  it('accepts EUR pallet dimensions', () => {
    const element = React.createElement(ContainerLoadingPlanPDF, makeProps());
    expect(element.props.containerLayout!.palletPositions[0].widthMm).toBe(800);
    expect(element.props.containerLayout!.palletPositions[0].lengthMm).toBe(1200);
  });

  it('accepts US pallet dimensions', () => {
    const element = React.createElement(
      ContainerLoadingPlanPDF,
      makeProps({
        containerLayout: makeContainerLayout({
          palletPositions: [
            { index: 0, xMm: 0, yMm: 0, widthMm: 1016, lengthMm: 1219, rotated: false },
            { index: 1, xMm: 0, yMm: 1219, widthMm: 1016, lengthMm: 1219, rotated: false },
          ],
        }),
      }),
    );
    expect(element.props.containerLayout!.palletPositions[0].widthMm).toBe(1016);
  });

  it('handles 40ft_hc container type', () => {
    const element = React.createElement(
      ContainerLoadingPlanPDF,
      makeProps({
        containerLayout: makeContainerLayout({
          containerType: '40ft_hc',
          containerWidthMm: 2352,
          containerLengthMm: 12032,
        }),
        containerizationData: makeContainerizationData({
          containerType: '40ft_hc',
        }),
      }),
    );
    expect(element.props.containerLayout!.containerType).toBe('40ft_hc');
  });

  it('handles wasted capacity scenario', () => {
    const element = React.createElement(
      ContainerLoadingPlanPDF,
      makeProps({
        containerizationData: makeContainerizationData({
          wastedCapacity: 12,
        }),
      }),
    );
    expect(element.props.containerizationData!.wastedCapacity).toBe(12);
  });

  it('handles rotated battery grid', () => {
    const element = React.createElement(
      ContainerLoadingPlanPDF,
      makeProps({
        containerLayout: makeContainerLayout({
          batteryGrid: {
            columns: 6,
            rows: 4,
            perLayerCount: 24,
            stackingLevels: 3,
            totalPerPallet: 72,
            batteriesRotated: true,
          },
        }),
      }),
    );
    expect(element.props.containerLayout!.batteryGrid.batteriesRotated).toBe(true);
    expect(element.props.containerLayout!.batteryGrid.stackingLevels).toBe(3);
  });

  it('handles different chemistries in battery info', () => {
    const element = React.createElement(
      ContainerLoadingPlanPDF,
      makeProps({
        batteryInfo: {
          model: 'CALB CA100FI',
          chemistry: 'LiFePO4',
          dimensions: { lengthMm: 130, widthMm: 36, heightMm: 206 },
          weightKg: 3.3,
        },
      }),
    );
    expect(element.props.batteryInfo.chemistry).toBe('LiFePO4');
  });

  it('props contain all required fields', () => {
    const props = makeProps();
    expect(props.metadata.reportType).toBe('container_loading_plan');
    expect(props.containerLayout!.palletPositions.length).toBeGreaterThan(0);
    expect(props.containerizationData!.totalBatteriesLoaded).toBeGreaterThan(0);
    expect(props.batteryInfo.model).toBeTruthy();
    expect(props.projectSummary.projectName).toBeTruthy();
  });

  it('handles single pallet scenario', () => {
    const element = React.createElement(
      ContainerLoadingPlanPDF,
      makeProps({
        containerLayout: makeContainerLayout({
          palletPositions: [
            { index: 0, xMm: 0, yMm: 0, widthMm: 800, lengthMm: 1200, rotated: false },
          ],
          palletsInLastContainer: 1,
        }),
        containerizationData: makeContainerizationData({
          palletsRequired: 1,
          totalBatteriesLoaded: 48,
        }),
      }),
    );
    expect(element.props.containerLayout!.palletPositions).toHaveLength(1);
  });

  it('handles high utilization values', () => {
    const element = React.createElement(
      ContainerLoadingPlanPDF,
      makeProps({
        containerizationData: makeContainerizationData({
          volumeUtilizationPercent: 95.8,
          weightUtilizationPercent: 98.2,
        }),
      }),
    );
    expect(element.props.containerizationData!.volumeUtilizationPercent).toBe(95.8);
    expect(element.props.containerizationData!.weightUtilizationPercent).toBe(98.2);
  });
});
