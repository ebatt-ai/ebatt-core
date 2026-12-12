/**
 * EXPERT_ADVICE PDF template (EBATT-225 Sprint 3).
 *
 * Single-page React-PDF Document carrying the consultant's reply. Layout:
 * project header, original question (verbatim), expert reply (markdown-
 * rendered), consultant identity + answered date, integrity-hash placeholder.
 *
 * Markdown subset (spec §11 Known Unknown #4): paragraphs split on a blank
 * line, leading hash for headings, dash or asterisk for unordered lists,
 * double-asterisk for bold and single-asterisk for italic emphasis, and
 * triple-backtick fences for monospace blocks. Tables NOT supported — any
 * line containing the pipe character falls back to plain text.
 */
import React from 'react';
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';
import { reportDateLabel } from '@/lib/reports/report-date';

const styles = StyleSheet.create({
  page: { padding: 36, fontSize: 11, fontFamily: 'Helvetica', lineHeight: 1.4 },
  header: { borderBottomWidth: 1, borderBottomColor: '#1a365d', paddingBottom: 8, marginBottom: 16 },
  projectName: { fontSize: 18, fontWeight: 'bold', color: '#1a365d' },
  projectMeta: { fontSize: 10, color: '#4a5568', marginTop: 4 },
  sectionTitle: { fontSize: 13, fontWeight: 'bold', marginTop: 14, marginBottom: 6, color: '#2c5282' },
  body: { fontSize: 11, color: '#1a202c' },
  question: { fontSize: 11, fontStyle: 'italic', color: '#2d3748', backgroundColor: '#f7fafc', padding: 8 },
  para: { marginBottom: 6 },
  heading1: { fontSize: 14, fontWeight: 'bold', marginTop: 8, marginBottom: 4, color: '#1a365d' },
  heading2: { fontSize: 12, fontWeight: 'bold', marginTop: 6, marginBottom: 3, color: '#2c5282' },
  bullet: { marginLeft: 12, marginBottom: 2 },
  code: { fontFamily: 'Courier', fontSize: 10, backgroundColor: '#edf2f7', padding: 6, marginBottom: 6 },
  bold: { fontWeight: 'bold' },
  italic: { fontStyle: 'italic' },
  footer: { marginTop: 24, borderTopWidth: 1, borderTopColor: '#cbd5e0', paddingTop: 8, fontSize: 9, color: '#4a5568' },
});

export interface ExpertAdvicePDFProps {
  question: string;
  reply: string;
  project: { name: string; code: string; stage: number };
  expert: { name: string; role: string };
  submittedAt: number;
  answeredAt: number;
}

function formatDate(unix: number): string {
  return reportDateLabel(unix * 1000);
}

/** Render a single line with **bold** / *italic* inline emphasis. */
function renderInline(line: string, keyPrefix: string): React.ReactNode {
  const parts: Array<{ text: string; bold?: boolean; italic?: boolean }> = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    if (match.index > lastIdx) {
      parts.push({ text: line.slice(lastIdx, match.index) });
    }
    const token = match[0];
    if (token.startsWith('**')) {
      parts.push({ text: token.slice(2, -2), bold: true });
    } else {
      parts.push({ text: token.slice(1, -1), italic: true });
    }
    lastIdx = match.index + token.length;
  }
  if (lastIdx < line.length) parts.push({ text: line.slice(lastIdx) });
  return parts.map((p, i) => (
    <Text
      key={`${keyPrefix}-${i}`}
      style={p.bold ? styles.bold : p.italic ? styles.italic : undefined}
    >
      {p.text}
    </Text>
  ));
}

function renderMarkdown(reply: string): React.ReactNode[] {
  const blocks: React.ReactNode[] = [];
  const paras = reply.split(/\n\n+/);
  paras.forEach((rawPara, paraIdx) => {
    const para = rawPara.trim();
    if (!para) return;
    const k = `b${paraIdx}`;

    // Triple-backtick fenced code block.
    if (para.startsWith('```')) {
      const code = para.replace(/^```[a-z0-9_-]*\n?/i, '').replace(/```$/, '');
      blocks.push(<Text key={k} style={styles.code}>{code}</Text>);
      return;
    }

    // Tables NOT supported — fall back to plain text if any line has `|`.
    if (para.split('\n').some((l) => l.includes('|'))) {
      blocks.push(<Text key={k} style={styles.para}>{para}</Text>);
      return;
    }

    // Heading lines occupy their own paragraph.
    if (para.startsWith('## ')) {
      blocks.push(<Text key={k} style={styles.heading2}>{para.slice(3)}</Text>);
      return;
    }
    if (para.startsWith('# ')) {
      blocks.push(<Text key={k} style={styles.heading1}>{para.slice(2)}</Text>);
      return;
    }

    // Unordered list block (every line starts with `- ` or `* `).
    const lines = para.split('\n');
    if (lines.every((l) => /^[-*]\s+/.test(l))) {
      lines.forEach((l, li) => {
        blocks.push(
          <Text key={`${k}-${li}`} style={styles.bullet}>• {renderInline(l.replace(/^[-*]\s+/, ''), `${k}-${li}`)}</Text>,
        );
      });
      return;
    }

    // Default paragraph with inline emphasis.
    blocks.push(
      <Text key={k} style={styles.para}>{renderInline(para, k)}</Text>,
    );
  });
  return blocks;
}

export default function ExpertAdvicePDF({
  question,
  reply,
  project,
  expert,
  submittedAt,
  answeredAt,
}: ExpertAdvicePDFProps): React.ReactElement {
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.projectName}>{project.name}</Text>
          <Text style={styles.projectMeta}>
            {project.code} · Stage {project.stage}
          </Text>
        </View>

        <Text style={styles.sectionTitle}>
          Question (submitted {formatDate(submittedAt)})
        </Text>
        <Text style={styles.question}>{question}</Text>

        <Text style={styles.sectionTitle}>Expert reply</Text>
        <View>{renderMarkdown(reply)}</View>

        <View style={styles.footer}>
          <Text>
            {expert.name} · {expert.role}
          </Text>
          <Text>Answered: {formatDate(answeredAt)}</Text>
          <Text>Hash: pending</Text>
        </View>
      </Page>
    </Document>
  );
}
