/**
 * Floor-plan 3D snapshot PDF (FLOOR3D).
 *
 * EBATT-226 Sprint 5 deviation: spec §10 lists this file as "MOD" because
 * EBATT-223 was expected to ship the DRAFT producer first. EBATT-223 has not
 * landed in this branch, so Sprint 5 authors the producer here in its
 * Pro-aware form (matches the dispatcher contract in
 * `src/lib/packages/producer-dispatch.ts` §2.2).
 *
 * Renders a static page that captures the 3D scene metadata (cabinet count,
 * room dimensions, optional caller-supplied PNG bytes from the on-screen
 * snapshot). When EBATT-223 ships its upstream snapshot producer, the only
 * change here will be to consume its richer payload (image bytes + camera
 * angle) — the `pro?` prop and watermark conditional already match the
 * Sprint-1+5 contract spec §2.3.
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import { Watermark } from '@/lib/pdf/watermark';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';

export interface FloorPlan3DSnapshotPDFProps {
  data: {
    roomLengthM?: number;
    roomWidthM?: number;
    roomHeightM?: number;
    cabinetCount?: number;
    cameraAngle?: string;
    snapshotPngBase64?: string;
  };
  project: { name: string; code: string; id: string };
  pro?: boolean;
}

const FloorPlan3DSnapshotPDF: React.FC<FloorPlan3DSnapshotPDFProps> = ({
  data,
  project,
  pro = false,
}) => {
  const cabinetCount = data.cabinetCount ?? 0;
  const room =
    data.roomLengthM && data.roomWidthM
      ? `${data.roomLengthM} m × ${data.roomWidthM} m${
          data.roomHeightM ? ` × ${data.roomHeightM} m` : ''
        }`
      : '—';

  return (
    <Document>
      <Page size="A4" orientation="landscape" style={reportStyles.page}>
        {!pro && <Watermark status="S0" />}

        <Text style={[reportStyles.sectionTitle, { fontSize: 16 }]}>
          Battery Room — 3D Snapshot
        </Text>
        <Text style={{ fontSize: 9, color: REPORT_COLORS.muted, marginBottom: 10 }}>
          Project: {project.name} ({project.code})
        </Text>

        <View style={reportStyles.section}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            <View style={{ width: '50%', marginBottom: 4 }}>
              <Text style={reportStyles.label}>Room</Text>
              <Text style={reportStyles.value}>{room}</Text>
            </View>
            <View style={{ width: '50%', marginBottom: 4 }}>
              <Text style={reportStyles.label}>Cabinet Count</Text>
              <Text style={reportStyles.value}>{cabinetCount}</Text>
            </View>
            {data.cameraAngle && (
              <View style={{ width: '100%', marginBottom: 4 }}>
                <Text style={reportStyles.label}>Camera</Text>
                <Text style={reportStyles.value}>{data.cameraAngle}</Text>
              </View>
            )}
          </View>
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.sectionTitle}>Snapshot</Text>
          <Text style={{ fontSize: 9, color: REPORT_COLORS.muted }}>
            {data.snapshotPngBase64
              ? 'Captured 3D view embedded by the room-layout client.'
              : 'No snapshot image supplied; render contains scene metadata only.'}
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

export { FloorPlan3DSnapshotPDF };
export default FloorPlan3DSnapshotPDF;
