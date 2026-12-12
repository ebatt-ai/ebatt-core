/**
 * Battery System Single-Line Diagram PDF using @react-pdf SVG primitives.
 * Renders the electrical topology: DC bus bar → disconnect → battery string →
 * circuit breaker → charger → ground, with voltage/capacity/current annotations.
 * Uses EBATT-043 S1P1 building blocks (ReportHeader, ReportFooter).
 * @react-pdf SVG Text types omit fontSize — SvgLabel wrapper adds it.
 * G uses `transform` for positioning (x/y not in GProps type).
 *
 * EBATT-045 Sprint 2.
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import { Svg, Line, G } from '@react-pdf/renderer';
import { ReportHeader, ReportFooter } from '@/lib/reports/components';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import { Watermark } from '@/lib/pdf/watermark';
import type { SharedReportMetadata } from '@/lib/reports/types';
import {
  IEEE485_ACCURACY_NOTICE,
  lfpAccuracyNotice,
} from '@/lib/calculations/shared/constants-public';
import { lfpMethodVersionOf } from '@/lib/calculations/shared/lithium-sizing-types';
import {
  computeSLDLayout,
  type SLDLayoutInput,
  type SLDLayout,
  type SLDElement,
  type SLDConnection,
} from '@/lib/drawings/sld-layout';
import {
  SvgLabel,
  SLD_COLORS,
  BusBar,
  BatteryCellBlock,
  BatteryString,
  DisconnectSwitch,
  CircuitBreaker,
  ChargerSymbol,
  GroundSymbol,
} from '@/lib/drawings/sld-symbols';

export interface SingleLineDiagramPDFProps {
  metadata: SharedReportMetadata;
  systemVoltage: number;
  batteryType: string;
  ieee485Result: {
    cellsInSeries: number;
    stringCapacity: number;
    requiredCellCapacity: number;
    peakCurrent: number;
    avgCurrent: number;
    /** EBATT-BUGFIX-3047: present only when the engine sized this result with LFP-1 (ADR-077). */
    lithiumSizing?: { methodVersion?: string } | null;
  };
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
}

/** Render a positioned SLD element using the appropriate symbol function. */
function renderElement(el: SLDElement): React.ReactElement {
  switch (el.type) {
    case 'busBar':
      return BusBar(el.x, el.y, el.width, el.label);
    case 'disconnectSwitch':
      return DisconnectSwitch(el.x, el.y, el.width, el.label);
    case 'batteryString': {
      // Use full BatteryString for cell stack representation
      const cellCount = parseInt(el.label, 10) || 1;
      return BatteryString(el.x, el.y, cellCount, el.width, 14);
    }
    case 'circuitBreaker':
      return CircuitBreaker(el.x, el.y, el.width, el.height, el.label);
    case 'charger':
      return ChargerSymbol(el.x, el.y, el.width, el.label);
    case 'ground':
      return GroundSymbol(el.x, el.y, el.width);
    default:
      return React.createElement(G, null);
  }
}

/** Render the SVG single-line diagram. */
function SLDDrawing({ layout }: { layout: SLDLayout }): React.ReactElement {
  return (
    <Svg width={layout.svgWidth} height={Math.min(layout.svgHeight, 520)} viewBox={`0 0 ${layout.svgWidth} ${Math.min(layout.svgHeight, 520)}`}>
      {/* Connecting wires between elements */}
      {layout.connections.map((conn: SLDConnection, i: number) => (
        <Line
          key={`conn-${i}`}
          x1={conn.x1}
          y1={conn.y1}
          x2={conn.x2}
          y2={conn.y2}
          stroke={SLD_COLORS.wire}
          strokeWidth={1.5}
        />
      ))}

      {/* Electrical elements */}
      {layout.elements.map((el: SLDElement, i: number) => (
        <G key={`el-${i}`}>
          {renderElement(el)}
        </G>
      ))}

      {/* Annotations (right side) */}
      {layout.annotations.map((ann, i: number) => (
        <G key={`ann-${i}`}>
          <SvgLabel
            x={ann.x}
            y={ann.y}
            fill={SLD_COLORS.annotation}
            fontSize={7}
            textAnchor="start"
          >
            {ann.label}:
          </SvgLabel>
          <SvgLabel
            x={ann.x + 90}
            y={ann.y}
            fill={SLD_COLORS.label}
            fontSize={7}
            textAnchor="start"
          >
            {ann.value}
          </SvgLabel>
        </G>
      ))}
    </Svg>
  );
}

/** Legend explaining SLD symbols. */
function SLDLegend(): React.ReactElement {
  const items = [
    { color: SLD_COLORS.busBarFill, label: 'DC Bus Bar' },
    { color: SLD_COLORS.batteryFill, label: 'Battery Cell' },
    { color: SLD_COLORS.switch, label: 'Disconnect Switch' },
    { color: SLD_COLORS.breakerFill, label: 'Circuit Breaker' },
    { color: SLD_COLORS.chargerFill, label: 'Battery Charger' },
    { color: SLD_COLORS.ground, label: 'Ground' },
  ];

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 }}>
      {items.map((item) => (
        <View key={item.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <View
            style={{
              width: 12,
              height: 8,
              backgroundColor: item.color,
              opacity: 0.8,
            }}
          />
          <Text style={{ fontSize: 7, color: REPORT_COLORS.muted }}>{item.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Specifications summary table below the diagram. */
function SLDSpecsTable({
  input,
  batteryTypeLabel,
}: {
  input: SLDLayoutInput;
  batteryTypeLabel: string;
}): React.ReactElement {
  const specs = [
    { label: 'System Voltage', value: `${input.systemVoltage}V DC` },
    { label: 'Battery Type', value: batteryTypeLabel },
    { label: 'Cells in Series', value: String(input.cellsInSeries) },
    { label: 'String Capacity', value: `${input.stringCapacity.toFixed(0)} Ah` },
    { label: 'Required Cell Capacity', value: `${input.requiredCellCapacity.toFixed(0)} Ah` },
    { label: 'Peak Current', value: `${input.peakCurrent.toFixed(1)} A` },
    { label: 'Average Current', value: `${input.avgCurrent.toFixed(1)} A` },
    { label: 'Strings', value: '1 (additional parallel strings per capacity requirements)' },
  ];

  return (
    <View style={{ marginTop: 12 }}>
      {specs.map((item) => (
        <View
          key={item.label}
          style={{
            flexDirection: 'row',
            borderBottomWidth: 1,
            borderBottomColor: REPORT_COLORS.borderLight,
            paddingVertical: 3,
          }}
        >
          <Text style={{ flex: 1, fontSize: 9, color: REPORT_COLORS.muted }}>{item.label}</Text>
          <Text style={{ flex: 1, fontSize: 9, color: REPORT_COLORS.heading, fontWeight: 'bold' }}>{item.value}</Text>
        </View>
      ))}
    </View>
  );
}

/** SingleLineDiagramPDF — complete @react-pdf Document for battery system SLD. */
export default function SingleLineDiagramPDF({
  metadata,
  systemVoltage,
  batteryType,
  ieee485Result,
  pro = false,
}: SingleLineDiagramPDFProps): React.ReactElement {
  const isLithium = ieee485Result.lithiumSizing != null;
  const notice = lfpAccuracyNotice(lfpMethodVersionOf(ieee485Result.lithiumSizing?.methodVersion));

  const layoutInput: SLDLayoutInput = {
    systemVoltage,
    batteryType,
    cellsInSeries: ieee485Result.cellsInSeries,
    stringCapacity: ieee485Result.stringCapacity,
    requiredCellCapacity: ieee485Result.requiredCellCapacity,
    peakCurrent: ieee485Result.peakCurrent,
    avgCurrent: ieee485Result.avgCurrent,
  };

  const layout = computeSLDLayout(layoutInput);

  return (
    <Document>
      <Page size="A4" style={reportStyles.page}>
        {!pro && <Watermark status="S0" />}
        <ReportHeader metadata={metadata} />

        {/* Accuracy notice — same shared constant as the calculator page and the
            IEEE 485 PDF report, so exported artefacts cannot drift from the screen.
            Above the diagram and the specs table deliberately: this file is a
            detached deliverable and both surfaces print a capacity in Ah
            (SLDSpecsTable, :168-169). Issues #697, #700.
            EBATT-BUGFIX-3047: when the result carries a `lithiumSizing` block
            (LFP-1, ADR-077) the notice switches to the LFP-1 caveat from the same
            shared module; presence of the block, never the chemistry string,
            decides. The LFP body is shorter, so the page budget below still holds.

            SIZING IS MEASURED, NOT CHOSEN. This document paginates: on the
            fixture in ieee485-sld-accuracy-notice.test.tsx it renders 2 physical
            pages BEFORE this block exists (the single `<Page>` element at :217 is
            an element-tree fact, not a page-count one). Measured page counts with
            this block added, all other things equal:
              padding 8 / 10pt / 8pt / marginBottom 12 -> 3 pages
              padding 8 / 10pt / 8pt / marginBottom  8 -> 3 pages
              padding 6 / 10pt / 8pt / marginBottom  8 -> 2 pages
              padding 6 /  9pt / 7pt / marginBottom  8 -> 2 pages  <- as built
            `padding` is the decisive dimension. At the sizes below the notice
            costs the document ZERO extra pages and still lands whole on page 1,
            above the diagram, the legend and every Ah figure. 9pt/7pt also match
            this document's own scale (specs table 9pt, legend and note 7pt)
            rather than IEEE485PDFReport's larger 11pt/9pt. Do not enlarge this
            block without re-running the page-count case. */}
        <View
          style={{
            borderWidth: 1,
            borderColor: REPORT_COLORS.warning, // '#d97706' — same amber as IEEE485PDFReport
            backgroundColor: '#fffbeb',
            borderRadius: 4,
            padding: 6,
            marginBottom: 8,
          }}
          wrap={false}
        >
          <Text style={{ fontSize: 9, fontWeight: 'bold', color: '#92400e' }}>
            {isLithium ? notice.heading : IEEE485_ACCURACY_NOTICE.heading}
          </Text>
          <Text style={{ fontSize: 7, color: '#92400e', marginTop: 3, lineHeight: 1.4 }}>
            {isLithium ? notice.body : IEEE485_ACCURACY_NOTICE.body}
          </Text>
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.sectionTitle}>Battery System Single-Line Diagram</Text>
          <SLDDrawing layout={layout} />
          <SLDLegend />
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.sectionTitle}>System Specifications</Text>
          <SLDSpecsTable input={layoutInput} batteryTypeLabel={layout.batteryTypeLabel} />
        </View>

        <View style={reportStyles.section}>
          <Text style={{ fontSize: 7, color: REPORT_COLORS.muted, marginTop: 4 }}>
            Note: Diagram shows a single battery string per IEEE 485-2020 sizing methodology.
            For parallel string configurations, duplicate the battery string path from the bus bar.
          </Text>
        </View>

        <ReportFooter
          disclaimer="Simplified single-line diagram — verify against detailed engineering drawings. Generated by eBatt.ai per IEEE 485-2020."
          reportId={metadata.reportId}
        />
      </Page>
    </Document>
  );
}
