/**
 * EBATT-755 (DL-3, OD-4): the drawing issue date is the generating user's calendar date YYYY-MM-DD.
 * Cases 1-9 are spec §5 Sprint 1. Every case passes an explicit IANA zone and a fixed instant instead of
 * reading the runner's clock or mutating process.env.TZ (process-global, unreliable inside vitest workers).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isIssueDate, localIssueDate } from '../issue-date';

/** The value every live title block printed: 08:07 NZDT on 2026-11-21 (PRD §DL-3). */
const LIVE_INSTANT = new Date('2026-11-20T19:07:14.462Z');

describe('localIssueDate', () => {
  it('should return 2026-11-21 for the live instant in Pacific/Auckland', () => {
    expect(localIssueDate(LIVE_INSTANT, 'Pacific/Auckland')).toBe('2026-11-21');
  });

  it('should return 2026-11-20 for the same instant in UTC and in America/Los_Angeles', () => {
    expect(localIssueDate(LIVE_INSTANT, 'UTC')).toBe('2026-11-20');
    expect(localIssueDate(LIVE_INSTANT, 'America/Los_Angeles')).toBe('2026-11-20');
  });

  it('should turn the date at local midnight in Pacific/Auckland', () => {
    expect(localIssueDate(new Date('2026-11-20T10:59:59Z'), 'Pacific/Auckland')).toBe('2026-11-20');
    expect(localIssueDate(new Date('2026-11-20T11:00:00Z'), 'Pacific/Auckland')).toBe('2026-11-21');
  });

  it('should zero-pad the month and the day', () => {
    expect(localIssueDate(new Date('2026-03-05T12:00:00Z'), 'UTC')).toBe('2026-03-05');
  });

  it("should use the runtime's zone when timeZone is omitted", () => {
    const runtimeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(localIssueDate(LIVE_INSTANT)).toBe(localIssueDate(LIVE_INSTANT, runtimeZone));
  });
});

describe('isIssueDate', () => {
  it.each(['2026-11-21', '2000-02-29', '2028-02-29'])('should accept %j', (value) => {
    expect(isIssueDate(value)).toBe(true);
  });

  it.each([
    '2026-02-29',
    '1900-02-29',
    '2026-02-30',
    '2026-11-31',
    '2026-13-01',
    '2026-00-10',
    '2026-11-00',
    '2026-11-20T19:07:14.462Z',
    '2026-11-21 ',
    '2026-11-21\n',
    ' 2026-11-21',
    '2026-1-1',
    '20261121',
    '',
  ])('should reject %j', (value) => {
    expect(isIssueDate(value)).toBe(false);
  });

  const instants = ['2026-01-01T00:00:00Z', '2026-06-30T23:59:59Z', '2028-02-29T12:00:00Z', '2026-11-20T19:07:14.462Z'];
  const zones = ['UTC', 'Pacific/Auckland', 'America/Los_Angeles', 'Asia/Kolkata'];
  it.each(instants.flatMap((instant) => zones.map((zone) => [instant, zone] as const)))(
    'should accept localIssueDate(%s, %s)',
    (instant, zone) => {
      expect(isIssueDate(localIssueDate(new Date(instant), zone))).toBe(true);
    },
  );
});

describe('Design Studio page wiring', () => {
  it('should pass localIssueDate(new Date()) as the issue date, never an ISO instant', () => {
    const source = readFileSync(join(process.cwd(), 'src/app/room-layout-3d/RoomLayout3DClient.tsx'), 'utf8');
    expect(source).toContain('issueDate={localIssueDate(new Date())}');
    expect(source).not.toMatch(/issueDate=\{new Date\(\)\.toISOString\(\)\}/);
  });
});
