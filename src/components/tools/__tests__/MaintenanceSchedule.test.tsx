/**
 * Tests for MaintenanceSchedule PDF component (EBATT-054 Sprint 1).
 * Validates React.createElement construction with various props.
 * Full visual verification requires browser — these tests verify structure only.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import MaintenanceSchedule from '../MaintenanceSchedule';
import type { MaintenanceScheduleProps } from '../MaintenanceSchedule';
import type { SharedReportMetadata } from '@/lib/reports/types';
import type { MaintenanceContent } from '@/lib/deliverables/installation-content';
import { renderText, RENDER_TIMEOUT_MS } from '../../../__tests__/reports/pdf-render-harness';

const metadata: SharedReportMetadata = {
  title: 'Preventive Maintenance Schedule',
  reportType: 'maintenance_schedule',
  generatedAt: '2026-03-16T00:00:00Z',
  projectName: 'Test Project',
  reportId: 'test-002',
};

const projectSummary: MaintenanceScheduleProps['projectSummary'] = {
  batteryModel: 'PowerSafe SBS 190F',
  chemistry: 'VRLA (Valve-Regulated Lead-Acid)',
  quantity: 60,
  systemVoltage: 125,
  capacity: 190,
};

function makeContent(overrides?: Partial<MaintenanceContent>): MaintenanceContent {
  return {
    calendar: [
      {
        task: 'Visual inspection',
        frequency: 'Monthly',
        procedure: 'Check for corrosion, leaks, swelling',
        acceptanceCriteria: 'No visible defects',
      },
      {
        task: 'Impedance test',
        frequency: 'Quarterly',
        procedure: 'Measure internal impedance per IEEE 1188',
        acceptanceCriteria: '< 20% deviation from baseline',
      },
    ],
    visualInspection: [
      { item: 'Check terminal corrosion' },
      { item: 'Inspect for electrolyte leaks', critical: true },
    ],
    electricalTesting: [
      { item: 'Measure float voltage per cell' },
      { item: 'Record ambient and pilot cell temperature' },
    ],
    replacementCriteria: [
      'Cell impedance > 150% of baseline',
      'Float current > 2x rated value',
    ],
    spareParts: [
      'Replacement cells (10% of string)',
      'Terminal hardware and torque wrench',
    ],
    emergencyProcedures: [
      'Acid spill: neutralize with sodium bicarbonate',
      'Thermal runaway: disconnect string, ventilate room',
    ],
    ...overrides,
  };
}

describe('MaintenanceSchedule', () => {
  it('creates element with VRLA content', () => {
    const element = React.createElement(MaintenanceSchedule, {
      metadata,
      projectSummary,
      content: makeContent(),
    });
    expect(element).toBeDefined();
    expect(element.type).toBe(MaintenanceSchedule);
    expect(element.props.content.calendar).toHaveLength(2);
  });

  it('creates element with LiFePO4 content', () => {
    const element = React.createElement(MaintenanceSchedule, {
      metadata,
      projectSummary: { ...projectSummary, chemistry: 'LiFePO4' },
      content: makeContent({
        calendar: [
          {
            task: 'BMS health check',
            frequency: 'Monthly',
            procedure: 'Verify BMS communication and cell balancing',
            acceptanceCriteria: 'All cells within 50mV',
          },
        ],
      }),
    });
    expect(element.props.content.calendar[0].task).toBe('BMS health check');
  });

  it('includes replacement criteria as strings', () => {
    const content = makeContent();
    const element = React.createElement(MaintenanceSchedule, {
      metadata,
      projectSummary,
      content,
    });
    expect(element.props.content.replacementCriteria).toHaveLength(2);
    expect(typeof element.props.content.replacementCriteria[0]).toBe('string');
  });

  it('includes emergency procedures', () => {
    const content = makeContent();
    const element = React.createElement(MaintenanceSchedule, {
      metadata,
      projectSummary,
      content,
    });
    expect(element.props.content.emergencyProcedures).toHaveLength(2);
  });

  it('handles empty calendar', () => {
    const content = makeContent({ calendar: [] });
    const element = React.createElement(MaintenanceSchedule, {
      metadata,
      projectSummary,
      content,
    });
    expect(element.props.content.calendar).toHaveLength(0);
  });

  it('handles empty spare parts list', () => {
    const content = makeContent({ spareParts: [] });
    const element = React.createElement(MaintenanceSchedule, {
      metadata,
      projectSummary,
      content,
    });
    expect(element.props.content.spareParts).toHaveLength(0);
  });

  it('passes metadata with report ID', () => {
    const element = React.createElement(MaintenanceSchedule, {
      metadata: { ...metadata, reportId: 'maint-xyz' },
      projectSummary,
      content: makeContent(),
    });
    expect(element.props.metadata.reportId).toBe('maint-xyz');
  });

  it('calendar tasks have all required fields', () => {
    const content = makeContent();
    const element = React.createElement(MaintenanceSchedule, {
      metadata,
      projectSummary,
      content,
    });
    const task = element.props.content.calendar[0];
    expect(task).toHaveProperty('task');
    expect(task).toHaveProperty('frequency');
    expect(task).toHaveProperty('procedure');
    expect(task).toHaveProperty('acceptanceCriteria');
  });
});

describe('MaintenanceSchedule — EBATT-719 battery review caveat', () => {
  it(
    'should print the caveat below the project summary for an unreviewed battery',
    async () => {
      const element = React.createElement(MaintenanceSchedule, {
        metadata,
        projectSummary: { ...projectSummary, batteryReviewStatus: 'unreviewed' },
        content: makeContent(),
      });
      const text = await renderText(element as never);
      expect(text).toContain('Battery data review status: unreviewed');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print no caveat for a verified battery',
    async () => {
      const element = React.createElement(MaintenanceSchedule, {
        metadata,
        projectSummary: { ...projectSummary, batteryReviewStatus: 'verified' },
        content: makeContent(),
      });
      const text = await renderText(element as never);
      expect(text).not.toContain('Battery data review status');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print no caveat when the caller supplies no status',
    async () => {
      const element = React.createElement(MaintenanceSchedule, {
        metadata,
        projectSummary,
        content: makeContent(),
      });
      const text = await renderText(element as never);
      expect(text).not.toContain('Battery data review status');
    },
    RENDER_TIMEOUT_MS,
  );
});
