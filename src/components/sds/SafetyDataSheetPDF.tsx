/**
 * Safety Data Sheet (SDS) PDF — 16-section GHS template.
 * EBATT-226 Sprint 2. Consumes EBATT-054 content from
 * `@/lib/deliverables/sds-content` verbatim — no new domain logic.
 */
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import { Watermark } from '@/lib/pdf/watermark';
import { reportStyles, REPORT_COLORS } from '@/lib/reports/styles';
import { getSDSContent, type SDSSection } from '@/lib/deliverables/sds-content';

export interface SafetyDataSheetPDFProps {
  battery: {
    chemistry: string;
    model?: string;
  };
  project: { name: string; code: string; id: string };
  pro?: boolean;
}

const SDSHeader: React.FC<{
  battery: SafetyDataSheetPDFProps['battery'];
  project: SafetyDataSheetPDFProps['project'];
}> = ({ battery, project }) => (
  <View style={{ marginBottom: 14 }}>
    <Text
      style={{
        fontSize: 16,
        fontWeight: 'bold',
        color: REPORT_COLORS.heading,
      }}
    >
      Safety Data Sheet (SDS)
    </Text>
    <Text style={{ fontSize: 9, color: REPORT_COLORS.muted, marginTop: 2 }}>
      Project: {project.name} ({project.code}) · Battery: {battery.model ?? '—'} ·
      Chemistry: {battery.chemistry}
    </Text>
  </View>
);

const SDSSectionView: React.FC<{ section: SDSSection }> = ({ section }) => (
  <View style={reportStyles.section} wrap={false}>
    <Text style={reportStyles.sectionTitle}>
      Section {section.number}: {section.title}
    </Text>
    {section.content.map((line, idx) => (
      <Text key={idx} style={[reportStyles.text, { fontSize: 9 }]}>
        {line.length === 0 ? ' ' : line}
      </Text>
    ))}
  </View>
);

const SafetyDataSheetPDF: React.FC<SafetyDataSheetPDFProps> = ({
  battery,
  project,
  pro = false,
}) => {
  const { sections, disclaimer } = getSDSContent(battery.chemistry);

  return (
    <Document>
      <Page size="A4" style={reportStyles.page} wrap>
        {!pro && <Watermark status="S0" />}
        <SDSHeader battery={battery} project={project} />

        {sections.map((section) => (
          <SDSSectionView key={section.number} section={section} />
        ))}

        <View style={reportStyles.warningBox} wrap={false}>
          <Text style={[reportStyles.text, { fontSize: 9 }]}>{disclaimer}</Text>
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

export { SafetyDataSheetPDF };
export default SafetyDataSheetPDF;
