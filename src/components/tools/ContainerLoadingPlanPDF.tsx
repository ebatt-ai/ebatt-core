/**
 * Container Loading Plan PDF — @react-pdf template for container/pallet layout.
 * Top-down container view with pallet positions, battery grid summary,
 * utilization metrics, and stacking cross-section.
 * EBATT-054 Sprint 3, Phase 2.
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import { ReportHeader, ReportFooter, ReportSection, ReportTable } from '@/lib/reports/components';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import { Watermark } from '@/lib/pdf/watermark';
import type { SharedReportMetadata } from '@/lib/reports/types';
import type { ContainerLayoutResult, PalletPosition } from '@/lib/deliverables/container-layout';
import type { ContainerLoadResult, BatteryDimensions } from '@/lib/logistics/types';

/* ─── Props ─── */

export interface ContainerLoadingPlanProps {
  metadata: SharedReportMetadata;
  /** Absent unless the stored step records battery dimensions, a pallet type and a complete containerization. */
  containerLayout?: ContainerLayoutResult;
  /** Absent only for a step that stored no complete containerization result. */
  containerizationData?: ContainerLoadResult;
  batteryInfo: {
    model?: string;
    chemistry?: string;
    dimensions?: BatteryDimensions;
    weightKg?: number;
    dimensionsEstimated?: boolean;
    weightEstimated?: boolean;
  };
  projectSummary: {
    projectName?: string;
    systemVoltage?: number;
    quantity?: number;
    quantityEstimated?: boolean;
  };
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
}

/* ─── Layout Constants ─── */

/** Max drawing area width in PDF points (A4 minus margins). */
const DRAW_WIDTH = 480;
/** Max drawing area height for top-down view. */
const DRAW_HEIGHT = 200;

/* ─── Helpers ─── */

function computeScale(containerWidthMm: number, containerLengthMm: number): number {
  const scaleX = DRAW_WIDTH / containerLengthMm;
  const scaleY = DRAW_HEIGHT / containerWidthMm;
  return Math.min(scaleX, scaleY);
}

/* Stored-value labels (EBATT-663). A6: the not-recorded strings are factual only. */
const MISSING_VALUE = '—';
const ESTIMATED = ' (estimated)';
const DIMENSIONS_NOT_RECORDED = 'Battery dimensions were not recorded for this logistics step.';
const CONTAINERIZATION_NOT_RECORDED = 'Container loading was not recorded for this logistics step.';

function valueOrDash(value: string | number | undefined): string { return value === undefined ? MISSING_VALUE : String(value); }
function estimatedSuffix(estimated: boolean | undefined): string { return estimated === true ? ESTIMATED : ''; }
function voltageValue(value: number | undefined): string { return value === undefined ? MISSING_VALUE : `${value} VDC`; }
function quantityValue(value: number | undefined, estimated: boolean | undefined): string { return value === undefined ? MISSING_VALUE : `${value}${estimatedSuffix(estimated)}`; }
function weightValue(value: number | undefined, estimated: boolean | undefined): string { return value === undefined ? MISSING_VALUE : `${value} kg${estimatedSuffix(estimated)}`; }
function dimensionsValue(dims: BatteryDimensions | undefined, estimated: boolean | undefined): string { return dims === undefined ? MISSING_VALUE : `${dims.lengthMm} × ${dims.widthMm} × ${dims.heightMm} mm${estimatedSuffix(estimated)}`; }

/* ─── Pallet Rectangle ─── */

const PalletRect: React.FC<{
  pallet: PalletPosition;
  scale: number;
  batteryCount: number;
  isLastContainer: boolean;
  palletsInLast: number;
  totalPallets: number;
}> = ({ pallet, scale, batteryCount, isLastContainer, palletsInLast, totalPallets }) => {
  const isFilled = !isLastContainer || pallet.index < palletsInLast;
  const bgColor = isFilled ? '#dcfce7' : '#f1f5f9';
  const borderColor = isFilled ? REPORT_COLORS.success : REPORT_COLORS.border;
  const labelColor = isFilled ? REPORT_COLORS.heading : REPORT_COLORS.muted;

  // Map: x=lengthAxis, y=widthAxis (top-down, container length horizontal)
  const left = pallet.yMm * scale;
  const top = pallet.xMm * scale;
  const width = pallet.lengthMm * scale;
  const height = pallet.widthMm * scale;

  return (
    <View
      style={{
        position: 'absolute',
        left,
        top,
        width,
        height,
        backgroundColor: bgColor,
        borderWidth: 1,
        borderColor,
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <Text style={{ fontSize: 7, fontWeight: 'bold', color: labelColor }}>
        P{pallet.index + 1}
      </Text>
      {isFilled && (
        <Text style={{ fontSize: 6, color: REPORT_COLORS.muted }}>
          {batteryCount}
        </Text>
      )}
    </View>
  );
};

/* ─── Utilization Bar ─── */

const UtilizationBar: React.FC<{ label: string; percent: number }> = ({ label, percent }) => {
  const clamped = Math.min(100, Math.max(0, percent));
  const barColor = clamped > 85 ? REPORT_COLORS.success : clamped > 60 ? REPORT_COLORS.primaryLight : REPORT_COLORS.warning;

  return (
    <View style={{ marginBottom: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 }}>
        <Text style={{ fontSize: 9, color: REPORT_COLORS.body }}>{label}</Text>
        <Text style={{ fontSize: 9, fontWeight: 'bold', color: REPORT_COLORS.heading }}>
          {percent.toFixed(1)}%
        </Text>
      </View>
      <View style={{ height: 8, backgroundColor: '#f1f5f9', borderRadius: 4 }}>
        <View
          style={{
            height: 8,
            width: `${clamped}%`,
            backgroundColor: barColor,
            borderRadius: 4,
          }}
        />
      </View>
    </View>
  );
};

/* ─── Stacking Cross-Section ─── */

const StackingDiagram: React.FC<{
  stackingLevels: number;
  batteryHeight: number;
}> = ({ stackingLevels, batteryHeight }) => {
  const levelHeight = 20;
  const totalHeight = stackingLevels * levelHeight + 10;

  return (
    <View style={{ alignItems: 'center', marginTop: 8 }}>
      <Text style={{ fontSize: 9, color: REPORT_COLORS.muted, marginBottom: 4 }}>
        Side View — Stacking Cross-Section
      </Text>
      <View style={{ width: 120, height: totalHeight, position: 'relative' }}>
        {/* Pallet base */}
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            left: 10,
            width: 100,
            height: 8,
            backgroundColor: '#d4a574',
            borderWidth: 1,
            borderColor: '#b08050',
          }}
        />
        {/* Battery levels */}
        {Array.from({ length: stackingLevels }).map((_, i) => (
          <View
            key={i}
            style={{
              position: 'absolute',
              bottom: 10 + i * levelHeight,
              left: 20,
              width: 80,
              height: levelHeight - 2,
              backgroundColor: '#dcfce7',
              borderWidth: 1,
              borderColor: REPORT_COLORS.success,
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <Text style={{ fontSize: 6, color: REPORT_COLORS.body }}>
              Level {i + 1} ({batteryHeight}mm)
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
};

/* ─── Project Summary Box ─── */

const ProjectSummaryBox: React.FC<{
  projectSummary: ContainerLoadingPlanProps['projectSummary'];
  batteryInfo: ContainerLoadingPlanProps['batteryInfo'];
}> = ({ projectSummary, batteryInfo }) => (
  <View style={reportStyles.infoBox}>
    <Text style={{ fontSize: 11, fontWeight: 'bold', color: REPORT_COLORS.heading, marginBottom: 4 }}>
      Project Summary
    </Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      <SummaryField label="Project" value={valueOrDash(projectSummary.projectName)} />
      <SummaryField label="Battery Model" value={valueOrDash(batteryInfo.model)} />
      <SummaryField label="Chemistry" value={valueOrDash(batteryInfo.chemistry)} />
      <SummaryField label="System Voltage" value={voltageValue(projectSummary.systemVoltage)} />
      <SummaryField label="Quantity" value={quantityValue(projectSummary.quantity, projectSummary.quantityEstimated)} />
      <SummaryField label="Unit Weight" value={weightValue(batteryInfo.weightKg, batteryInfo.weightEstimated)} />
      <SummaryField label="Battery Dimensions" value={dimensionsValue(batteryInfo.dimensions, batteryInfo.dimensionsEstimated)} />
    </View>
  </View>
);

const SummaryField: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={{ width: '33%', marginBottom: 4 }}>
    <Text style={reportStyles.label}>{label}</Text>
    <Text style={reportStyles.value}>{value}</Text>
  </View>
);

/* ─── Container Label Map ─── */

const CONTAINER_LABELS: Record<string, string> = {
  '20ft': "20' Standard",
  '40ft': "40' Standard",
  '40ft_hc': "40' High Cube",
};

/* ─── Main Document ─── */

const DISCLAIMER =
  'Generated by eBatt.ai from logistics data. Verify pallet arrangement and weight distribution with your freight forwarder before shipping.';

const ContainerLoadingPlanPDF: React.FC<ContainerLoadingPlanProps> = ({
  metadata,
  containerLayout,
  containerizationData,
  batteryInfo,
  projectSummary,
  pro = false,
}) => {
  const scale = containerLayout ? computeScale(containerLayout.containerWidthMm, containerLayout.containerLengthMm) : 0;
  const dimensions = batteryInfo.dimensions;
  const batteryHeight = dimensions?.heightMm ?? 0;
  const containerDrawWidth = containerLayout ? containerLayout.containerLengthMm * scale : 0;
  const containerDrawHeight = containerLayout ? containerLayout.containerWidthMm * scale : 0;
  const batteryGrid = containerLayout?.batteryGrid;
  const palletPositions = containerLayout?.palletPositions ?? [];

  return (
    <Document>
      <Page size="A4" style={reportStyles.page}>
        {!pro && <Watermark status="S0" />}
        <ReportHeader metadata={metadata} />
        <ProjectSummaryBox projectSummary={projectSummary} batteryInfo={batteryInfo} />

        {containerLayout && (
          <>
            {/* Container Top-Down View */}
            <ReportSection title="Container Layout — Top-Down View">
              <View style={{ alignItems: 'center', marginBottom: 8 }}>
                <Text style={{ fontSize: 9, color: REPORT_COLORS.muted, marginBottom: 4 }}>
                  {CONTAINER_LABELS[containerLayout.containerType] ?? containerLayout.containerType}
                  {' — '}
                  {(containerLayout.containerLengthMm / 1000).toFixed(1)}m x{' '}
                  {(containerLayout.containerWidthMm / 1000).toFixed(1)}m
                  {containerLayout.containersRequired > 1
                    ? ` (showing container 1 of ${containerLayout.containersRequired})`
                    : ''}
                </Text>
                <View
                  style={{
                    width: containerDrawWidth,
                    height: containerDrawHeight,
                    borderWidth: 2,
                    borderColor: REPORT_COLORS.heading,
                    backgroundColor: '#fafafa',
                    position: 'relative',
                  }}
                >
                  {palletPositions.map((p) => (
                    <PalletRect
                      key={p.index}
                      pallet={p}
                      scale={scale}
                      batteryCount={batteryGrid?.totalPerPallet ?? 0}
                      isLastContainer={containerLayout.containersRequired > 1}
                      palletsInLast={containerLayout.palletsInLastContainer}
                      totalPallets={containerizationData?.palletsRequired ?? 0}
                    />
                  ))}
                </View>
              </View>

              {/* Legend */}
              <View style={{ flexDirection: 'row', gap: 16, justifyContent: 'center', marginTop: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ width: 12, height: 12, backgroundColor: '#dcfce7', borderWidth: 1, borderColor: REPORT_COLORS.success, marginRight: 4 }} />
                  <Text style={{ fontSize: 8, color: REPORT_COLORS.body }}>Loaded pallet</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ width: 12, height: 12, backgroundColor: '#f1f5f9', borderWidth: 1, borderColor: REPORT_COLORS.border, marginRight: 4 }} />
                  <Text style={{ fontSize: 8, color: REPORT_COLORS.body }}>Empty position</Text>
                </View>
              </View>
            </ReportSection>

            {/* Stacking Cross-Section */}
            <ReportSection title="Stacking Configuration">
              <StackingDiagram
                stackingLevels={containerizationData?.stackingLevels ?? 0}
                batteryHeight={batteryHeight}
              />
            </ReportSection>
          </>
        )}

        {!containerLayout && (
          <ReportSection title="Container Layout">
            <Text style={{ fontSize: 9, color: REPORT_COLORS.muted }}>
              {dimensions === undefined ? DIMENSIONS_NOT_RECORDED : CONTAINERIZATION_NOT_RECORDED}
            </Text>
          </ReportSection>
        )}

        {containerizationData && (
          <ReportSection title="Loading Summary">
            <ReportTable
              columns={[
                { key: 'param', header: 'Parameter', flex: 2 },
                { key: 'value', header: 'Value', flex: 1, align: 'right' },
              ]}
              rows={[
                { param: 'Container Type', value: CONTAINER_LABELS[containerizationData.containerType] ?? containerizationData.containerType },
                { param: 'Containers Required', value: String(containerizationData.containersRequired) },
                { param: 'Pallets per Container', value: String(containerizationData.palletsPerContainer) },
                { param: 'Total Pallets', value: String(containerizationData.palletsRequired) },
                { param: 'Batteries per Pallet', value: String(containerizationData.batteriesPerPallet) },
                { param: 'Stacking Levels', value: String(containerizationData.stackingLevels) },
                { param: 'Total Batteries Loaded', value: String(containerizationData.totalBatteriesLoaded) },
                ...(containerLayout ? [{ param: 'Battery Grid (per layer)', value: `${containerLayout.batteryGrid.columns} x ${containerLayout.batteryGrid.rows} = ${containerLayout.batteryGrid.perLayerCount}` }] : []),
              ]}
            />
          </ReportSection>
        )}

        {containerizationData && (
          <ReportSection title="Utilization">
            <UtilizationBar label="Volume Utilization" percent={containerizationData.volumeUtilizationPercent} />
            <UtilizationBar label="Weight Utilization" percent={containerizationData.weightUtilizationPercent} />
            {containerizationData.wastedCapacity > 0 && (
              <View style={reportStyles.warningBox}>
                <Text style={{ fontSize: 9, color: REPORT_COLORS.warning }}>
                  {containerizationData.wastedCapacity} battery position{containerizationData.wastedCapacity !== 1 ? 's' : ''} unused
                  due to container capacity constraints.
                </Text>
              </View>
            )}
          </ReportSection>
        )}

        <ReportFooter disclaimer={DISCLAIMER} reportId={metadata.reportId} />
      </Page>
    </Document>
  );
};

export default ContainerLoadingPlanPDF;
