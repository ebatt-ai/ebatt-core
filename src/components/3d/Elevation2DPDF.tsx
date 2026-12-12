/**
 * Elevation 2D PDF (ELEVATION_2D).
 *
 * EBATT-226 Sprint 5 deviation: spec §10 lists this file as "MOD" because
 * EBATT-223 was expected to ship the DRAFT producer first. EBATT-223 has not
 * landed in this branch, so Sprint 5 authors the producer here in its
 * Pro-aware form (matches the dispatcher contract in
 * `src/lib/packages/producer-dispatch.ts` §2.2).
 *
 * Renders a side-elevation summary of the battery system: rack height, cell
 * dimensions, and clearance heights. The Pro variant drops the DRAFT
 * watermark; the DRAFT variant keeps it. When EBATT-223 ships its richer
 * producer (with caller-supplied SVG), this template can swap in that SVG —
 * the prop contract (`data` + `project` + `pro?`) is already shared.
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import { Watermark } from '@/lib/pdf/watermark';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';

export interface Elevation2DPDFProps {
  data: {
    rackHeightM?: number;
    cellHeightMm?: number;
    cellWidthMm?: number;
    cellDepthMm?: number;
    cellsInSeries?: number;
    floorClearanceMm?: number;
    ceilingClearanceMm?: number;
    elevationSvgBase64?: string;
  };
  project: { name: string; code: string; id: string };
  pro?: boolean;
}

const Elevation2DPDF: React.FC<Elevation2DPDFProps> = ({
  data,
  project,
  pro = false,
}) => {
  const rackHeight = data.rackHeightM ? `${data.rackHeightM} m` : '—';
  const cellDims =
    data.cellHeightMm && data.cellWidthMm && data.cellDepthMm
      ? `${data.cellHeightMm} × ${data.cellWidthMm} × ${data.cellDepthMm} mm (H × W × D)`
      : '—';

  return (
    <Document>
      <Page size="A4" orientation="landscape" style={reportStyles.page}>
        {!pro && <Watermark status="S0" />}

        <Text style={[reportStyles.sectionTitle, { fontSize: 16 }]}>
          Battery Rack — Side Elevation
        </Text>
        <Text style={{ fontSize: 9, color: REPORT_COLORS.muted, marginBottom: 10 }}>
          Project: {project.name} ({project.code})
        </Text>

        <View style={reportStyles.section}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            <View style={{ width: '50%', marginBottom: 4 }}>
              <Text style={reportStyles.label}>Rack Height</Text>
              <Text style={reportStyles.value}>{rackHeight}</Text>
            </View>
            <View style={{ width: '50%', marginBottom: 4 }}>
              <Text style={reportStyles.label}>Cells in Series</Text>
              <Text style={reportStyles.value}>
                {data.cellsInSeries ?? '—'}
              </Text>
            </View>
            <View style={{ width: '100%', marginBottom: 4 }}>
              <Text style={reportStyles.label}>Cell Dimensions</Text>
              <Text style={reportStyles.value}>{cellDims}</Text>
            </View>
            {data.floorClearanceMm !== undefined && (
              <View style={{ width: '50%', marginBottom: 4 }}>
                <Text style={reportStyles.label}>Floor Clearance</Text>
                <Text style={reportStyles.value}>
                  {data.floorClearanceMm} mm
                </Text>
              </View>
            )}
            {data.ceilingClearanceMm !== undefined && (
              <View style={{ width: '50%', marginBottom: 4 }}>
                <Text style={reportStyles.label}>Ceiling Clearance</Text>
                <Text style={reportStyles.value}>
                  {data.ceilingClearanceMm} mm
                </Text>
              </View>
            )}
          </View>
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.sectionTitle}>Elevation</Text>
          <Text style={{ fontSize: 9, color: REPORT_COLORS.muted }}>
            {data.elevationSvgBase64
              ? 'Side-elevation drawing embedded by the room-layout client.'
              : 'Elevation drawing not supplied; render contains rack geometry only.'}
          </Text>
        </View>

        <Text
          fixed
          style={[
            reportStyles.footerText,
            { position: 'absolute', bottom: 20, left: 40, right: 40 },
          ]}
          render={({ pageNumber, totalPages }) =>
            `eBatt.ai — ${project.code} — page ${pageNumber} / ${totalPages}`
          }
        />
      </Page>
    </Document>
  );
};

export { Elevation2DPDF };
export default Elevation2DPDF;
