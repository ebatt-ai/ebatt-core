import { describe, it, expect } from 'vitest';
import {
  hydrateSummary,
  normaliseSqliteUtc,
  type ProjectContextSummaryRow,
} from '@/lib/project-context/hydrate';

function summaryRow(overrides: Partial<ProjectContextSummaryRow> = {}): ProjectContextSummaryRow {
  return {
    id: 'ctx-1',
    name: 'My First Battery Project',
    project_code: null,
    application: null,
    project_type: 'battery',
    stage: 1,
    updated_at: '2026-12-10 23:30:00',
    archived_at: null,
    ...overrides,
  };
}

describe('normaliseSqliteUtc (EBATT-958)', () => {
  it('turns a SQLite datetime into an unambiguous UTC instant', () => {
    const value = normaliseSqliteUtc('2026-12-10 23:30:00');

    expect(value).toBe('2026-12-10T23:30:00Z');
    expect(Date.parse(value)).toBe(Date.parse('2026-12-10T23:30:00Z'));
    // UTC date is 10 Dec; Tokyo (UTC+9) is already 11 Dec at this instant.
    expect(
      new Date(value).toLocaleDateString('en-US', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }),
    ).toBe('Dec 11, 2026');
  });

  it('preserves fractional seconds', () => {
    expect(normaliseSqliteUtc('2026-12-10 23:30:00.250')).toBe('2026-12-10T23:30:00.250Z');
  });

  it('passes ISO and date-only strings through unchanged', () => {
    expect(normaliseSqliteUtc('2026-12-10T23:30:00.000Z')).toBe('2026-12-10T23:30:00.000Z');
    expect(normaliseSqliteUtc('2026-12-10')).toBe('2026-12-10');
  });
});

describe('hydrateSummary (EBATT-958)', () => {
  it('maps the derived is_draft flag and the default marker', () => {
    const summary = hydrateSummary(summaryRow({ is_default: 1, is_draft: 1 }));

    expect(summary.isDefault).toBe(true);
    expect(summary.isDraft).toBe(true);
  });

  it('treats 0 and an absent is_draft as false', () => {
    expect(hydrateSummary(summaryRow({ is_default: 1, is_draft: 0 })).isDraft).toBe(false);
    expect(hydrateSummary(summaryRow()).isDraft).toBe(false);
  });

  it('normalises updated_at on the summary', () => {
    const summary = hydrateSummary(summaryRow());

    expect(summary.updatedAt).toBe('2026-12-10T23:30:00Z');
  });
});
