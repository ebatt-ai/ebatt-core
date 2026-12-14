/**
 * CHAT_TRANSCRIPT PDF template (EBATT-221 Sprint 5, §2.8 / FR-chat-1..5).
 *
 * Single React-PDF Document rendering an AI Assistant conversation for export
 * into the project doc-register. Layout:
 *   - Header: project name + code, date range, user, total turn count.
 *   - Body: alternating user/assistant turns with timestamps, one-line
 *     tool-call summaries, and one-line tool-result summaries.
 *   - Tail: "Decisions extracted by AI summariser" bullet list.
 *   - Per-page fixed <DocMetadataFooter> (shared block, src/components/pdf/).
 *
 * Self-contained StyleSheet (mirrors ExpertAdvicePDF.tsx — the closest comms
 * analog). Display formatting lives in `@/lib/ai/transcript-format` so the
 * unit suite and the §8.A probe exercise the same rules. Pure presentational —
 * the browser renders it via `pdf(element).toBlob()` (useSaveAiDeliverable);
 * no data access here.
 *
 * Footer note: the canonical doc_number is assigned by saveGeneratedDocument
 * AFTER this component renders, so the footer carries the export date + a
 * static "Chat Transcript" label + first-revision letter rather than the
 * post-save doc number (cosmetic; the doc number appears on the doc-register
 * row UI).
 */
import React from 'react';
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';
import { DocMetadataFooter } from '@/components/pdf/DocMetadataFooter';
import {
  inlineRuns,
  messageLines,
  printable,
  summariseToolResult,
} from '@/lib/ai/transcript-format';
import type { AiThreadRow, AiMessageRow } from '@/lib/ai/chat-store';
import { reportDateLabel, reportDateTimeLabel } from '@/lib/reports/report-date';

/** A first body line up to this long stays with its header; a longer one must be free to cross a page. */
const LEAD_MAX_CHARS = 1500;

const styles = StyleSheet.create({
  page: { paddingTop: 36, paddingBottom: 48, paddingHorizontal: 36, fontSize: 11, fontFamily: 'Helvetica', lineHeight: 1.4 },
  header: { borderBottomWidth: 1, borderBottomColor: '#1a365d', paddingBottom: 8, marginBottom: 16 },
  projectName: { fontSize: 18, fontWeight: 'bold', color: '#1a365d' },
  projectMeta: { fontSize: 10, color: '#4a5568', marginTop: 4 },
  sectionTitle: { fontSize: 13, fontWeight: 'bold', marginTop: 14, marginBottom: 6, color: '#2c5282' },
  turn: { marginBottom: 10 },
  turnHeader: { fontSize: 9, color: '#718096', marginBottom: 2 },
  roleUser: { fontSize: 9, fontWeight: 'bold', color: '#2b6cb0' },
  roleAssistant: { fontSize: 9, fontWeight: 'bold', color: '#2f855a' },
  roleTool: { fontSize: 9, fontWeight: 'bold', color: '#975a16' },
  body: { fontSize: 11, color: '#1a202c' },
  bold: { fontWeight: 'bold' },
  toolLine: { fontSize: 9, color: '#718096', fontFamily: 'Courier', marginTop: 2 },
  decision: { marginLeft: 12, marginBottom: 3, fontSize: 11, color: '#1a202c' },
  empty: { fontSize: 10, fontStyle: 'italic', color: '#718096' },
  footer: { position: 'absolute', bottom: 24, left: 36, right: 36 },
});

export interface ChatTranscriptPDFProps {
  thread: AiThreadRow;
  messages: AiMessageRow[];
  project: { name: string; code: string; stage?: number };
  decisionsExtracted: string[];
  /** Display name of the exporting user (falls back to email at the call site). */
  userName: string;
  /** Export date (unix seconds). */
  generatedAt: number;
}

function formatDate(unix: number): string {
  return reportDateLabel(unix * 1000);
}

function formatTimestamp(unix: number): string {
  return reportDateTimeLabel(unix * 1000);
}

function roleStyle(role: AiMessageRow['role']) {
  if (role === 'user') return styles.roleUser;
  if (role === 'assistant') return styles.roleAssistant;
  return styles.roleTool;
}

/** Parse tool_calls_json into one-line "-> name()" summaries. Tolerant of shapes. */
export function summariseToolCalls(toolCallsJson: string | null): string[] {
  if (!toolCallsJson) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(toolCallsJson);
  } catch {
    return [];
  }
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr
    .map((c) => {
      if (c && typeof c === 'object') {
        const o = c as Record<string, unknown>;
        const name = o.toolName ?? o.name ?? o.tool ?? 'tool';
        return `-> ${String(name)}()`;
      }
      return '';
    })
    .filter(Boolean);
}

function renderTurn(m: AiMessageRow): React.ReactElement {
  const isTool = m.role === 'tool';
  const toolCalls = summariseToolCalls(m.tool_calls_json);
  const toolResult = isTool ? summariseToolResult(m.tool_results_json) : null;
  const bodyLines = isTool ? [] : messageLines(m.content_json);
  const bodyNodes = bodyLines.map((line, i) => (
    <Text key={`${m.id}-body-${i}`} style={styles.body}>
      {inlineRuns(line).map((run, j) =>
        run.bold ? (
          <Text key={`${m.id}-bold-${i}-${j}`} style={styles.bold}>{run.text}</Text>
        ) : (
          <React.Fragment key={`${m.id}-plain-${i}-${j}`}>{run.text}</React.Fragment>
        ),
      )}
    </Text>
  ));

  const toolNode = toolResult ? (
    <Text style={styles.toolLine}>
      {printable(
        `${toolResult.toolName} · ${toolResult.status}${
          toolResult.excerpt ? ` · ${toolResult.excerpt}` : ''
        }`,
      )}
    </Text>
  ) : null;
  const leadCount = bodyLines.length > 0 && bodyLines[0].length <= LEAD_MAX_CHARS ? 1 : 0;

  return (
    <View key={m.id} style={styles.turn}>
      <View wrap={false}>
        <Text style={styles.turnHeader}>
          <Text style={roleStyle(m.role)}>{m.role.toUpperCase()}</Text>
          {`  ·  ${formatTimestamp(m.created_at)}`}
        </Text>
        {toolNode}
        {bodyNodes.slice(0, leadCount)}
      </View>
      {bodyNodes.slice(leadCount)}
      {toolCalls.map((t, i) => (
        <Text key={`${m.id}-tc-${i}`} style={styles.toolLine}>{printable(t)}</Text>
      ))}
    </View>
  );
}

export default function ChatTranscriptPDF({
  thread,
  messages,
  project,
  decisionsExtracted,
  userName,
  generatedAt,
}: ChatTranscriptPDFProps): React.ReactElement {
  const first = messages[0]?.created_at ?? thread.created_at;
  const last = messages[messages.length - 1]?.created_at ?? thread.last_message_at ?? thread.created_at;
  const dateRange =
    formatDate(first) === formatDate(last)
      ? formatDate(first)
      : `${formatDate(first)} → ${formatDate(last)}`;

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.projectName}>{printable(project.name)}</Text>
          <Text style={styles.projectMeta}>
            {printable(project.code)}
            {project.stage != null ? ` · Stage ${project.stage}` : ''}
            {` · ${printable(dateRange)} · ${printable(userName)} · ${thread.total_turns} turns`}
          </Text>
        </View>

        <Text style={styles.sectionTitle}>Conversation</Text>
        {messages.length > 0 ? (
          messages.map(renderTurn)
        ) : (
          <Text style={styles.empty}>No messages in this thread.</Text>
        )}

        <Text style={styles.sectionTitle}>Decisions extracted by AI summariser</Text>
        {decisionsExtracted.length > 0 ? (
          decisionsExtracted.map((d, i) => (
            <Text key={`dec-${i}`} style={styles.decision}>
              {inlineRuns(`• ${d}`).map((run, j) =>
                run.bold ? (
                  <Text key={`dec-${i}-bold-${j}`} style={styles.bold}>{run.text}</Text>
                ) : (
                  <React.Fragment key={`dec-${i}-plain-${j}`}>{run.text}</React.Fragment>
                ),
              )}
            </Text>
          ))
        ) : (
          <Text style={styles.empty}>No decisions were extracted from this conversation.</Text>
        )}

        <View style={styles.footer} fixed>
          <DocMetadataFooter revisionLetter="A" docNumber="Chat Transcript" date={formatDate(generatedAt)} />
        </View>
      </Page>
    </Document>
  );
}
