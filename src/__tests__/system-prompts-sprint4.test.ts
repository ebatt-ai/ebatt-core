/**
 * EBATT-215 Sprint 4 — system-prompt adds Save-to-Project + package-upgrade
 * guidance without removing the EBATT-213 Sprint 2 quote-vs-deliverable block.
 */
import { describe, it, expect } from 'vitest';
import { BATTERY_ASSISTANT_PROMPT } from '@/lib/ai/system-prompts';

describe('EBATT-215 Sprint 4: system-prompt additions', () => {
  it('contains shouldSuggestSave Save-to-Project guidance', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('shouldSuggestSave');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('saveDeliverableToRegister');
  });

  it('preserves the EBATT-213 intent-disambiguation block and save-as-deliverable phrasing', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('Intent disambiguation — deliverable vs quote');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('save as deliverable');
  });

  it('advertises the flat 3-credit package upgrade with 30-day regeneration window', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('3 credits');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('30-day');
  });
});
