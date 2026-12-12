/**
 * CHAT_TRANSCRIPT PDF template (EBATT-221 Sprint 5, §2.8 / FR-chat-1..5).
 *
 * Single React-PDF Document rendering an AI Assistant conversation for export
 * into the project doc-register. Layout:
 *   - Header: project name + code, date range, user, total turn count.
 *   - Body: alternating user/assistant turns with timestamps, one-line
 *     tool-call summaries, and truncated (>200 char) tool-result bodies.
 *   - Tail: "Decisions extracted by AI summariser" bullet list.
 *   - Per-page fixed <DocMetadataFooter> (shared block, src/components/pdf/).
 *
 * Self-contained StyleSheet (mirrors ExpertAdvicePDF.tsx — the closest comms
 * analog). Tolerant of malformed content_json: extractTextFromContent falls
 * back to the raw string. Pure presentational — renderToBuffer in the export
 * route drives it; no data access here.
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
import { extractTextFromContent } from '@/lib/ai/chat-store';
import type { AiThreadRow, AiMessageRow } from '@/lib/ai/chat-store';
import { reportDateLabel, reportDateTimeLabel } from '@/lib/reports/report-date';

const TOOL_RESULT_MAX_CHARS = 200;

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
  toolLine: { fontSize: 9, color: '#718096', fontFamily: 'Courier', marginTop: 2 },
  toolResult: { fontSize: 9, color: '#4a5568', fontFamily: 'Courier', marginTop: 2 },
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

/** Parse tool_calls_json into one-line "name(...)" summaries. Tolerant of shapes. */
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
        return `→ ${String(name)}()`;
      }
      return '';
    })
    .filter(Boolean);
}

/** Truncate a tool-result rendering to TOOL_RESULT_MAX_CHARS (§2.8). */
export function summariseToolResult(toolResultsJson: string | null): string | null {
  if (!toolResultsJson) return null;
  let text: string;
  try {
    text = extractTextFromContent(JSON.parse(toolResultsJson)) || toolResultsJson;
  } catch {
    text = toolResultsJson;
  }
  text = text.trim();
  if (!text) return null;
  return text.length > TOOL_RESULT_MAX_CHARS
    ? `${text.slice(0, TOOL_RESULT_MAX_CHARS)}…`
    : text;
}

function renderTurn(m: AiMessageRow): React.ReactElement {
  let bodyText: string;
  try {
    bodyText = extractTextFromContent(JSON.parse(m.content_json));
  } catch {
    bodyText = m.content_json;
  }
  const toolCalls = summariseToolCalls(m.tool_calls_json);
  const toolResult = summariseToolResult(m.tool_results_json);

  return (
    <View key={m.id} style={styles.turn} wrap={false}>
      <Text style={styles.turnHeader}>
        <Text style={roleStyle(m.role)}>{m.role.toUpperCase()}</Text>
        {`  ·  ${formatTimestamp(m.created_at)}`}
      </Text>
      {bodyText ? <Text style={styles.body}>{bodyText}</Text> : null}
      {toolCalls.map((t, i) => (
        <Text key={`${m.id}-tc-${i}`} style={styles.toolLine}>{t}</Text>
      ))}
      {toolResult ? <Text style={styles.toolResult}>{toolResult}</Text> : null}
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
          <Text style={styles.projectName}>{project.name}</Text>
          <Text style={styles.projectMeta}>
            {project.code}
            {project.stage != null ? ` · Stage ${project.stage}` : ''}
            {` · ${dateRange} · ${userName} · ${thread.total_turns} turns`}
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
            <Text key={`dec-${i}`} style={styles.decision}>• {d}</Text>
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
