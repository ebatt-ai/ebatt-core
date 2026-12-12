/**
 * EBATT-955 (#3192, #3186): plain user-facing words for model-authored text.
 *
 * The sanitiser table pins the exact #3192 label, the parameter words the product
 * already owns (held-input-model-facing.ts), and the clean labels that must pass
 * through byte-identical (operator amendment 2: no brand or unit may be rewritten).
 * The prompt block pins the three wording rules and the user-words extraction
 * offer on the imported runtime constant, never the source text.
 */
import { describe, it, expect } from 'vitest';
import {
  plainActionLabel,
  plainLanguageText,
  hasInternalIdentifier,
} from '@/lib/ai/tools/plain-language';
import { BATTERY_ASSISTANT_PROMPT } from '@/lib/ai/system-prompts';

const ISSUE_LABEL = 'Run analyzeProjectSpec with these extracted params';

describe('plainActionLabel', () => {
  it('rewrites the #3192 label into the user words for the action', () => {
    expect(plainActionLabel(ISSUE_LABEL)).toBe(
      'Analyse the project specification with these values',
    );
  });

  it('uses the existing parameter words, not a second vocabulary', () => {
    expect(plainActionLabel('Check momentaryLoadWatts')).toBe('Check momentary load');
    expect(plainLanguageText('Set momentaryDurationSeconds')).toBe('Set momentary load duration');
  });

  it('leaves clean labels byte-identical, including brands and units', () => {
    const clean = [
      'Assess design risk',
      'Request quote',
      'Download IEEE 485 sizing report',
      'Open the H2 zones card',
      'Check LiFePO4 cycle life',
      'View 3D room layout',
      'View the kW and kWh figures',
      'Run IEEE 485 sizing with EverExceed 6-GFM-100',
      'Compare EnerSys PowerSafe and NetSure',
      'Size the 33 kV substation battery',
    ];
    for (const label of clean) {
      expect(plainActionLabel(label)).toBe(label);
      expect(plainLanguageText(label)).toBe(label);
    }
  });

  it('is idempotent over every sanitised output above', () => {
    const outputs = [
      plainActionLabel(ISSUE_LABEL),
      plainActionLabel('Check momentaryLoadWatts'),
      plainLanguageText('Set momentaryDurationSeconds'),
      plainActionLabel('Download IEEE 485 sizing report'),
      plainActionLabel('Run IEEE 485 sizing with EverExceed 6-GFM-100'),
    ];
    for (const output of outputs) {
      expect(plainActionLabel(output)).toBe(output);
    }
  });

  it('detects an internal identifier and clears every sanitised output', () => {
    expect(hasInternalIdentifier(ISSUE_LABEL)).toBe(true);
    expect(hasInternalIdentifier('momentaryDurationSeconds')).toBe(true);
    for (const clean of [
      plainActionLabel(ISSUE_LABEL),
      plainActionLabel('Check momentaryLoadWatts'),
      plainLanguageText('Set momentaryDurationSeconds'),
      plainActionLabel('Compare EnerSys PowerSafe and NetSure'),
    ]) {
      expect(hasInternalIdentifier(clean)).toBe(false);
    }
  });

  it('keeps a context sentence lower-case; the label function capitalises it', () => {
    const context = 'analyzeProjectSpec extracted the design values';
    expect(plainLanguageText(context)).toBe(
      'the project specification analysis extracted the design values',
    );
    expect(plainActionLabel(context)).toBe(
      'The project specification analysis extracted the design values',
    );
  });
});

describe('BATTERY_ASSISTANT_PROMPT wording rules', () => {
  it('replaces the old tool-naming extraction offer with user words', () => {
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain('offer to proceed with `analyzeProjectSpec`');
    expect(BATTERY_ASSISTANT_PROMPT).toContain(
      'offer to analyse the project specification using these values',
    );
  });

  it('states the three rules against internal names, false claims and narrated corrections', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('never name a tool, parameter or code identifier');
    expect(BATTERY_ASSISTANT_PROMPT).toContain(
      'Say a result "already reflects" new inputs only when a tool result in this turn carries those inputs',
    );
    expect(BATTERY_ASSISTANT_PROMPT).toContain('Never narrate a correction');
  });

  it('keeps the model-facing tool guidance intact', () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain('calculateIEEE485');
    expect(BATTERY_ASSISTANT_PROMPT).toContain('suggestNextActions');
  });
});
