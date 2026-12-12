/**
 * Floor Plan PDF using @react-pdf View/Text components.
 * Renders battery room layout with walls, cabinet positions, clearance zones,
 * and dimension annotations using absolute positioning.
 * Uses EBATT-043 S1P1 building blocks (ReportHeader, ReportFooter).
 * EBATT-045 Sprint 1 + BV-BUGFIXES bv-013 + BV-BUGFIXES-P3.
 *
 * Compatibility notes (BV-BUGFIXES-P3):
 * - No `gap` property (not reliable in @react-pdf)
 * - No `opacity` on Views (use semi-transparent colors instead)
 * - No `borderStyle: 'dashed'` (use thin solid borders with lighter colors)
 * - All absolute-positioned children are direct children of the positioned container
 *   (no unstyled wrapper Views — yoga layout engine computes them as 0x0)
 * - All position/dimension values guarded with Math.max(0, ...)
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import { ReportHeader, ReportFooter } from '@/lib/reports/components';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import { Watermark } from '@/lib/pdf/watermark';
import type { SharedReportMetadata } from '@/lib/reports/types';
import {
  computeFloorPlanLayout,
  type FloorPlanInput,
  type FloorPlanLayout,
} from '@/lib/drawings/floor-plan-layout';

export interface FloorPlanPDFProps {
  metadata: SharedReportMetadata;
  floorPlanInput: FloorPlanInput;
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
}

/** Drawing container dimensions in points. */
const DRAWING_WIDTH = 722;
const DRAWING_HEIGHT = 420;

/** Color constants for drawing elements. */
const COLORS = {
  wall: '#1e293b',
  wallFill: '#f8fafc',
  cabinetCompliant: '#16a34a',
  cabinetViolation: '#dc2626',
  /** Lighter clearance zone color (replaces opacity: 0.6 on amber). */
  clearanceZone: '#fbbf24',
  clearanceZoneBorder: '#d97706',
  dimension: '#3b82f6',
  dimensionText: '#1e40af',
  scaleBar: '#475569',
} as const;

/** Clamp a value to be non-negative. */
function clamp0(v: number): number {
  return Number.isFinite(v) ? Math.max(0, v) : 0;
}

/** Render the floor plan drawing using View/Text with absolute positioning. */
function FloorPlanDrawing({ layout }: { layout: FloorPlanLayout }): React.ReactElement {
  const { roomRect, cabinets, clearanceZones, dimensions, scaleBar, offsetX, offsetY } = layout;

  // Offset to center room in drawing area
  const ox = offsetX - 60;
  const oy = offsetY - 120;

  // Precompute scale bar position
  const sbLeft = ox + roomRect.width - scaleBar.lengthPt;
  const sbTop = oy + roomRect.height + 25;

  return (
    <View style={{ width: DRAWING_WIDTH, height: DRAWING_HEIGHT, position: 'relative' }}>
      {/* Room outline — thick border */}
      <View
        style={{
          position: 'absolute',
          left: clamp0(ox + roomRect.x),
          top: clamp0(oy + roomRect.y),
          width: clamp0(roomRect.width),
          height: clamp0(roomRect.height),
          backgroundColor: COLORS.wallFill,
          borderWidth: 2,
          borderColor: COLORS.wall,
        }}
      />

      {/* Clearance zones — light fill with thin solid border (no dashed, no opacity) */}
      {clearanceZones.map((zone) => (
        <View
          key={`cz-${zone.rackId}`}
          style={{
            position: 'absolute',
            left: clamp0(ox + zone.x),
            top: clamp0(oy + zone.y),
            width: clamp0(zone.width),
            height: clamp0(zone.height),
            borderWidth: 1,
            borderColor: COLORS.clearanceZoneBorder,
            backgroundColor: '#fef3c7',
          }}
        />
      ))}

      {/* Cabinet rectangles with labels */}
      {cabinets.map((cab) => (
        <View
          key={`cab-${cab.rackId}`}
          style={{
            position: 'absolute',
            left: clamp0(ox + cab.x),
            top: clamp0(oy + cab.y),
            width: clamp0(cab.width),
            height: clamp0(cab.height),
            backgroundColor: cab.isCompliant ? COLORS.cabinetCompliant : COLORS.cabinetViolation,
          }}
        >
          <Text style={{
            color: 'white',
            fontSize: Math.max(4, Math.min(cab.width * 0.4, cab.height * 0.4, 10)),
            textAlign: 'center',
            paddingTop: Math.max(0, cab.height * 0.3),
          }}>
            {cab.rackIndex + 1}
          </Text>
        </View>
      ))}

      {/* Dimension annotations — all elements are direct children (no wrapper Views) */}
      {dimensions.flatMap((dim, i) => {
        const isTop = dim.side === 'top';
        const lineLength = isTop ? (dim.x2 - dim.x1) : (dim.y2 - dim.y1);

        return [
          /* Main dimension line */
          <View
            key={`dim-line-${i}`}
            style={{
              position: 'absolute',
              left: clamp0(ox + dim.x1),
              top: clamp0(oy + dim.y1),
              width: clamp0(isTop ? lineLength : 1),
              height: clamp0(isTop ? 1 : lineLength),
              backgroundColor: COLORS.dimension,
            }}
          />,
          /* End tick 1 */
          <View
            key={`dim-t1-${i}`}
            style={{
              position: 'absolute',
              left: clamp0(ox + (isTop ? dim.x1 : dim.x1 - 4)),
              top: clamp0(oy + (isTop ? dim.y1 - 4 : dim.y1)),
              width: clamp0(isTop ? 1 : 8),
              height: clamp0(isTop ? 8 : 1),
              backgroundColor: COLORS.dimension,
            }}
          />,
          /* End tick 2 */
          <View
            key={`dim-t2-${i}`}
            style={{
              position: 'absolute',
              left: clamp0(ox + (isTop ? dim.x2 : dim.x2 - 4)),
              top: clamp0(oy + (isTop ? dim.y2 - 4 : dim.y2)),
              width: clamp0(isTop ? 1 : 8),
              height: clamp0(isTop ? 8 : 1),
              backgroundColor: COLORS.dimension,
            }}
          />,
          /* Dimension label */
          <View
            key={`dim-lbl-${i}`}
            style={{
              position: 'absolute',
              left: clamp0(ox + (isTop ? (dim.x1 + dim.x2) / 2 - 20 : dim.x1 - 40)),
              top: clamp0(oy + (isTop ? dim.y1 - 16 : (dim.y1 + dim.y2) / 2 - 5)),
              width: 40,
            }}
          >
            <Text style={{
              fontSize: 8,
              color: COLORS.dimensionText,
              textAlign: isTop ? 'center' : 'right',
            }}>
              {dim.label}
            </Text>
          </View>,
        ];
      })}

      {/* Scale bar — bottom-right of room (all direct children, no wrapper View) */}
      <View
        key="sb-line"
        style={{
          position: 'absolute',
          left: clamp0(sbLeft),
          top: clamp0(sbTop),
          width: clamp0(scaleBar.lengthPt),
          height: 2,
          backgroundColor: COLORS.scaleBar,
        }}
      />
      <View
        key="sb-tick-l"
        style={{
          position: 'absolute',
          left: clamp0(sbLeft),
          top: clamp0(sbTop - 3),
          width: 1,
          height: 6,
          backgroundColor: COLORS.scaleBar,
        }}
      />
      <View
        key="sb-tick-r"
        style={{
          position: 'absolute',
          left: clamp0(sbLeft + scaleBar.lengthPt),
          top: clamp0(sbTop - 3),
          width: 1,
          height: 6,
          backgroundColor: COLORS.scaleBar,
        }}
      />
      <View
        key="sb-label"
        style={{
          position: 'absolute',
          left: clamp0(sbLeft),
          top: clamp0(sbTop + 4),
          width: clamp0(scaleBar.lengthPt),
        }}
      >
        <Text style={{
          fontSize: 7,
          color: COLORS.scaleBar,
          textAlign: 'center',
        }}>
          {`${scaleBar.lengthM}m`}
        </Text>
      </View>
    </View>
  );
}

/** Legend items for the floor plan. */
function FloorPlanLegend(): React.ReactElement {
  const items = [
    { color: COLORS.cabinetCompliant, label: 'Compliant cabinet' },
    { color: COLORS.cabinetViolation, label: 'Violation cabinet' },
    { color: COLORS.clearanceZoneBorder, label: 'IEEE 484 clearance zone' },
    { color: COLORS.dimension, label: 'Dimension annotation' },
  ];

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
      {items.map((item, idx) => (
        <View key={item.label} style={{
          flexDirection: 'row',
          alignItems: 'center',
          marginRight: idx < items.length - 1 ? 12 : 0,
          marginBottom: 4,
        }}>
          <View
            style={{
              width: 12,
              height: 8,
              backgroundColor: item.color,
              marginRight: 4,
            }}
          />
          <Text style={{ fontSize: 7, color: REPORT_COLORS.muted }}>{item.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Summary table below the drawing. */
function FloorPlanSummary({ layout }: { layout: FloorPlanLayout }): React.ReactElement {
  const compliantCount = layout.cabinets.filter((c) => c.isCompliant).length;
  const violationCount = layout.cabinets.length - compliantCount;

  const summaryItems = [
    { label: 'Room Size', value: `${layout.roomLengthM.toFixed(1)}m x ${layout.roomWidthM.toFixed(1)}m` },
    { label: 'Cabinet Size', value: `${(layout.rackWidthM * 1000).toFixed(0)}mm x ${(layout.rackDepthM * 1000).toFixed(0)}mm` },
    { label: 'Total Cabinets', value: String(layout.cabinets.length) },
    { label: 'Compliant', value: String(compliantCount) },
    { label: 'Violations', value: String(violationCount) },
    { label: 'Working Space (front)', value: '914mm (IEEE 484)' },
    { label: 'Maintenance Access (sides)', value: '610mm (IEEE 484)' },
  ];

  return (
    <View style={{ marginTop: 12 }}>
      {summaryItems.map((item) => (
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

/** FloorPlanPDF — complete @react-pdf Document for battery room floor plan. */
export default function FloorPlanPDF({
  metadata,
  floorPlanInput,
  pro = false,
}: FloorPlanPDFProps): React.ReactElement {
  const layout = computeFloorPlanLayout(floorPlanInput);

  return (
    <Document>
      <Page size="A4" orientation="landscape" style={reportStyles.page}>
        {!pro && <Watermark status="S0" />}
        <ReportHeader metadata={metadata} />

        <View style={reportStyles.section}>
          <Text style={reportStyles.sectionTitle}>Battery Room Floor Plan</Text>
          <FloorPlanDrawing layout={layout} />
          <FloorPlanLegend />
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.sectionTitle}>Layout Summary</Text>
          <FloorPlanSummary layout={layout} />
        </View>

        <ReportFooter
          disclaimer="For reference only — verify dimensions on site. Generated by eBatt.ai per IEEE 484-2020."
          reportId={metadata.reportId}
        />
      </Page>
    </Document>
  );
}
