/**
 * Hazmat Declaration PDF — GHS hazard table + UN/HS code labels.
 * EBATT-226 Sprint 2. Consumes EBATT-054 helpers from
 * `@/lib/deliverables/hazmat-content` verbatim — no new domain logic.
 *
 * UN/HS codes default from chemistry when not supplied by the caller; this is
 * a small in-template adapter per spec §11.6 (no changes to the content module).
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import { Watermark } from '@/lib/pdf/watermark';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import {
  getHazardStatements,
  getPrecautionaryStatements,
} from '@/lib/deliverables/hazmat-content';
import { mapChemistry } from '@/lib/deliverables/chemistry-helpers';

export interface HazmatDeclarationPDFProps {
  data: {
    chemistry: string;
    unNumber?: string;
    hsCode?: string;
    properShippingName?: string;
    hazardClass?: string;
  };
  project: { name: string; code: string; id: string };
  pro?: boolean;
}

function defaultUnNumber(mapped: string): string {
  switch (mapped) {
    case 'lithium':
      return 'UN3480';
    case 'nicad':
      return 'UN2795';
    case 'vla':
      return 'UN2794';
    default:
      return 'UN2800';
  }
}

function defaultHsCode(mapped: string): string {
  switch (mapped) {
    case 'lithium':
      return '8507.60';
    case 'nicad':
      return '8507.30';
    default:
      // VRLA, VLA — stationary lead-acid: HS 8507.20 "other lead-acid accumulators" (WCO HS 2022)
      return '8507.20';
  }
}

const HazmatDeclarationPDF: React.FC<HazmatDeclarationPDFProps> = ({
  data,
  project,
  pro = false,
}) => {
  const mapped = mapChemistry(data.chemistry);
  const hazardStatements = getHazardStatements(data.chemistry);
  const precautionary = getPrecautionaryStatements(data.chemistry);
  const unNumber = data.unNumber ?? defaultUnNumber(mapped);
  const hsCode = data.hsCode ?? defaultHsCode(mapped);

  return (
    <Document>
      <Page size="A4" style={reportStyles.page} wrap>
        {!pro && <Watermark status="S0" />}
        <Text style={[reportStyles.sectionTitle, { fontSize: 16 }]}>
          Hazardous Material Declaration
        </Text>
        <Text style={{ fontSize: 9, color: REPORT_COLORS.muted, marginBottom: 10 }}>
          Project: {project.name} ({project.code}) · Chemistry: {data.chemistry}
        </Text>

        <View style={reportStyles.infoBox} wrap={false}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            <View style={{ width: '50%', marginBottom: 4 }}>
              <Text style={reportStyles.label}>UN Number</Text>
              <Text style={reportStyles.value}>{unNumber}</Text>
            </View>
            <View style={{ width: '50%', marginBottom: 4 }}>
              <Text style={reportStyles.label}>HS Code</Text>
              <Text style={reportStyles.value}>{hsCode}</Text>
            </View>
            {data.properShippingName && (
              <View style={{ width: '100%', marginBottom: 4 }}>
                <Text style={reportStyles.label}>Proper Shipping Name</Text>
                <Text style={reportStyles.value}>{data.properShippingName}</Text>
              </View>
            )}
            {data.hazardClass && (
              <View style={{ width: '50%', marginBottom: 4 }}>
                <Text style={reportStyles.label}>Hazard Class</Text>
                <Text style={reportStyles.value}>{data.hazardClass}</Text>
              </View>
            )}
          </View>
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.sectionTitle}>GHS Hazard Statements</Text>
          {hazardStatements.map((h) => (
            <View
              key={h.code}
              style={{
                flexDirection: 'row',
                paddingVertical: 3,
                borderBottomWidth: 1,
                borderBottomColor: REPORT_COLORS.borderLight,
              }}
            >
              <Text
                style={{
                  width: 80,
                  fontSize: 9,
                  fontWeight: 'bold',
                  color: REPORT_COLORS.danger,
                }}
              >
                {h.code}
              </Text>
              <Text style={{ flex: 1, fontSize: 9, color: REPORT_COLORS.body }}>
                {h.text}
              </Text>
            </View>
          ))}
        </View>

        <View style={reportStyles.section}>
          <Text style={reportStyles.sectionTitle}>Precautionary Statements</Text>
          {precautionary.map((p) => (
            <View
              key={p.code}
              style={{
                flexDirection: 'row',
                paddingVertical: 3,
                borderBottomWidth: 1,
                borderBottomColor: REPORT_COLORS.borderLight,
              }}
            >
              <Text
                style={{
                  width: 100,
                  fontSize: 9,
                  fontWeight: 'bold',
                  color: REPORT_COLORS.warning,
                }}
              >
                {p.code}
              </Text>
              <Text style={{ flex: 1, fontSize: 9, color: REPORT_COLORS.body }}>
                {p.text}
              </Text>
            </View>
          ))}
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

export { HazmatDeclarationPDF };
export default HazmatDeclarationPDF;
