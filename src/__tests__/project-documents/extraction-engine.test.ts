/**
 * Tests for extraction engine resilience (BUG-FIX-11).
 * Validates classification fallback, extraction fallback, and error context.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the 'ai' module's generateObject
const mockGenerateObject = vi.fn();
vi.mock('ai', () => ({
  generateObject: (...args: unknown[]) => mockGenerateObject(...args),
}));

// Mock the provider factory only — the model-id constants (UTILITY_MODEL) come
// from the real module (EBATT-477), so this mock cannot pin a stale id.
vi.mock('@/lib/ai/provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/provider')>()),
  createProvider: () => () => 'mock-model',
}));

// Mock text extractors — return a valid content part
vi.mock('@/lib/project-documents/text-extractors', () => ({
  prepareContentPart: (buffer: ArrayBuffer, fileType: string) => {
    if (fileType === 'unsupported') return null;
    return { type: 'file', data: new Uint8Array(buffer), mimeType: 'application/pdf' };
  },
  detectPdfEncryption: () => ({ encrypted: false }),
}));

import {
  extractProjectParameters,
  isExtractionError,
  isDatasheetRouting,
} from '@/lib/project-documents/extraction-engine';
import { isLikelyDatasheet } from '@/lib/project-documents/extraction-engine';
import {
  extractionFailedMessage,
  extractionFailureCode,
} from '@/lib/project-documents/extraction-failure';
import {
  projectExtractionBaseSchema,
  extractionSchemasByType,
} from '@/lib/project-documents/extraction-schemas';
import { repairWrappedObject } from '@/lib/project-documents/extraction-repair';
import type { ProjectType } from '@/lib/project-documents/types';
import { z } from 'zod';

/**
 * Convert a flat extraction answer to the grouped answer shape the engine now
 * asks the model for (EBATT-BUGFIX-3359). Each field is classified by its
 * domain-schema type, not by the JavaScript value, so an enum scalar such as
 * `preferredChemistry` becomes its own `[value]` list rather than a `texts`
 * pair. `projectType` is dropped because the decoder sets it.
 */
function groupedAnswer(projectType: ProjectType, flat: Record<string, unknown>) {
  const shape = extractionSchemasByType[projectType].shape;
  const grouped: {
    numbers: Array<{ field: string; value: number }>;
    texts: Array<{ field: string; value: string }>;
    flags: Array<{ field: string; value: boolean }>;
  } & Record<string, unknown> = { numbers: [], texts: [], flags: [] };

  for (const [name, raw] of Object.entries(flat)) {
    if (name === 'projectType' || raw === undefined) continue;
    const field = shape[name];
    const inner = field instanceof z.ZodOptional ? field.unwrap() : field;
    if (inner instanceof z.ZodNumber) {
      grouped.numbers.push({ field: name, value: raw as number });
    } else if (inner instanceof z.ZodString) {
      grouped.texts.push({ field: name, value: raw as string });
    } else if (inner instanceof z.ZodBoolean) {
      grouped.flags.push({ field: name, value: raw as boolean });
    } else if (inner instanceof z.ZodArray) {
      grouped[name] = raw;
    } else if (inner !== undefined) {
      grouped[name] = [raw];
    } else {
      throw new Error(`groupedAnswer: unknown field ${name} for ${projectType}`);
    }
  }
  return grouped;
}

/** The names in one scalar group's `field` enum, read from the answer schema as JSON. */
function scalarGroupFields(schema: unknown, group: 'numbers' | 'texts' | 'flags'): string[] {
  const json = z.toJSONSchema(schema as z.ZodType) as Record<string, unknown>;
  const properties = json.properties as
    | Record<string, { items?: { properties?: { field?: { enum?: string[] } } } }>
    | undefined;
  return properties?.[group]?.items?.properties?.field?.enum ?? [];
}

describe('extractProjectParameters', () => {
  const fakeBuffer = new ArrayBuffer(10);
  const fakeApiKey = 'test-key';

  beforeEach(() => {
    mockGenerateObject.mockReset();
  });

  it('should return ExtractionError for unsupported file type', async () => {
    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'unsupported' as any);
    expect(isExtractionError(result)).toBe(true);
    if (isExtractionError(result)) {
      expect(result.phase).toBe('content_prep');
      expect(result.code).toBe('document_unreadable');
    }
  });

  it('should succeed when both passes work (happy path)', async () => {
    // Pass 1: classification
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    // Pass 2: extraction
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 125, backupDuration: 4 }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(false);
    if (!isExtractionError(result) && !isDatasheetRouting(result)) {
      expect(result.projectType).toBe('substation');
      expect(result.confidence).toBe(0.9);
      expect(result.params.systemVoltage).toBe(125);
    }
  });

  it('should fall back to general when classification fails', async () => {
    // Pass 1: classification throws
    mockGenerateObject.mockRejectedValueOnce(new Error('API timeout'));
    // Pass 2: extraction with general schema succeeds
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 48 }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(false);
    if (!isExtractionError(result) && !isDatasheetRouting(result)) {
      expect(result.projectType).toBe('general');
      expect(result.confidence).toBe(0);
      expect(result.warnings).toEqual(
        expect.arrayContaining([expect.stringContaining('Classification failed')]),
      );
      expect(result.params.systemVoltage).toBe(48);
    }
  });

  it('should retry with general schema when domain extraction fails', async () => {
    // Pass 1: classification succeeds with substation
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.85, reasoning: 'test' },
    });
    // Pass 2: domain schema fails
    mockGenerateObject.mockRejectedValueOnce(new Error('Schema validation failed'));
    // Pass 2 retry: general schema succeeds
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 110 }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(false);
    if (!isExtractionError(result) && !isDatasheetRouting(result)) {
      expect(result.projectType).toBe('general');
      expect(result.warnings).toEqual(
        expect.arrayContaining([expect.stringContaining('Domain schema (substation) failed')]),
      );
      expect(result.params.systemVoltage).toBe(110);
    }
  });

  it('should wire repairWrappedObject into the classification call only', async () => {
    // Pass 1: classification succeeds
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.85, reasoning: 'test' },
    });
    // Pass 2: domain schema fails
    mockGenerateObject.mockRejectedValueOnce(new Error('Schema validation failed'));
    // Pass 2 fallback: general schema succeeds
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 110 }),
    });

    await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');

    expect(mockGenerateObject).toHaveBeenCalledTimes(3);
    const classificationArgs = mockGenerateObject.mock.calls[0][0] as {
      experimental_repairText?: unknown;
    };
    expect(classificationArgs.experimental_repairText).toBe(repairWrappedObject);
    for (const index of [1, 2]) {
      const extractionArgs = mockGenerateObject.mock.calls[index][0] as {
        experimental_repairText?: unknown;
      };
      expect(extractionArgs).not.toHaveProperty('experimental_repairText');
    }

    // The SDK would call the classification hook with the wrapped answer; it must unwrap it.
    const classificationHook = classificationArgs.experimental_repairText as (options: {
      text: string;
      error: Error;
    }) => Promise<string | null>;
    const wrapped = JSON.stringify({
      acceptableChemistries: JSON.stringify({ projectType: 'substation', systemVoltage: 108 }),
    });
    await expect(
      classificationHook({ text: wrapped, error: new Error('schema') }),
    ).resolves.toBe('{"projectType":"substation","systemVoltage":108}');
  });

  it('should return ExtractionError when both domain and general extraction fail', async () => {
    // Pass 1: classification succeeds
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'data_center', confidence: 0.8, reasoning: 'test' },
    });
    // Pass 2: domain fails
    mockGenerateObject.mockRejectedValueOnce(new Error('Domain failed'));
    // Pass 2 retry: general also fails
    mockGenerateObject.mockRejectedValueOnce(new Error('General also failed'));

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(true);
    if (isExtractionError(result)) {
      expect(result.phase).toBe('extraction');
      // EBATT-544 (#1125): neutral message and code only, never the thrown text or class tag
      expect(result.message).toBe(extractionFailedMessage('unknown'));
      expect(result.code).toBe('unknown');
      expect(result.message).not.toContain('General also failed');
      expect(result.message).not.toContain('[Error]');
    }
  });

  it('should return the neutral ExtractionError when general schema fails directly', async () => {
    // Pass 1: classification fails → falls back to general
    mockGenerateObject.mockRejectedValueOnce(new Error('Classification timeout'));
    // Pass 2: general schema also fails (no fallback available)
    mockGenerateObject.mockRejectedValueOnce(new TypeError('Invalid response'));

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(true);
    if (isExtractionError(result)) {
      expect(result.phase).toBe('extraction');
      expect(result.message).toBe(extractionFailedMessage('unknown'));
      expect(result.message).not.toContain('[TypeError]');
      expect(result.message).not.toContain('Invalid response');
    }
  });

  it('should include low confidence warning when confidence < 0.7', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'general', confidence: 0.3, reasoning: 'uncertain' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 48 }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(false);
    if (!isExtractionError(result) && !isDatasheetRouting(result)) {
      expect(result.warnings).toEqual(
        expect.arrayContaining([expect.stringContaining('Low classification confidence')]),
      );
    }
  });

  it('should include missing fields warning when many gaps exist', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'general', confidence: 0.9, reasoning: 'test' },
    });
    // Return params with no critical fields
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { projectName: "Test Project" }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(false);
    if (!isExtractionError(result) && !isDatasheetRouting(result)) {
      expect(result.warnings).toEqual(
        expect.arrayContaining([expect.stringContaining('critical fields missing')]),
      );
    }
  });

  it('should handle classification fallback + domain extraction fallback together', async () => {
    // Both classification AND domain extraction fail — general extraction succeeds
    mockGenerateObject.mockRejectedValueOnce(new Error('Classification error'));
    // With general fallback from classification, extraction uses general schema
    // Since projectType is already 'general', there's no domain→general fallback
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 220 }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(false);
    if (!isExtractionError(result) && !isDatasheetRouting(result)) {
      expect(result.projectType).toBe('general');
      expect(result.confidence).toBe(0);
      expect(result.warnings.length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('isLikelyDatasheet', () => {
  it('should detect -DS- pattern (engineering doc numbering)', () => {
    expect(isLikelyDatasheet('BCT1201-BHAG-E-DS-0003.pdf')).toBe(true);
  });

  it('should detect "datasheet" in filename', () => {
    expect(isLikelyDatasheet('Battery_Datasheet_Model_X.pdf')).toBe(true);
  });

  it('should detect "data-sheet" with separator', () => {
    expect(isLikelyDatasheet('product-data-sheet-2026.pdf')).toBe(true);
  });

  it('should detect "technical data" pattern', () => {
    expect(isLikelyDatasheet('Technical_Data_EverExceed.pdf')).toBe(true);
  });

  it('should detect "product spec" pattern', () => {
    expect(isLikelyDatasheet('product-spec-battery-12v.pdf')).toBe(true);
  });

  it('should NOT match project specification files', () => {
    expect(isLikelyDatasheet('project-battery-spec.pdf')).toBe(false);
  });

  it('should NOT match drawing files', () => {
    expect(isLikelyDatasheet('site-layout-drawing.pdf')).toBe(false);
  });

  it('should NOT match generic project documents', () => {
    expect(isLikelyDatasheet('substation-dc-system-requirements.pdf')).toBe(false);
  });

  it('should be case-insensitive', () => {
    expect(isLikelyDatasheet('BATTERY-DS-001.PDF')).toBe(true);
    expect(isLikelyDatasheet('DataSheet_v2.pdf')).toBe(true);
  });

  // BUG-FIX-27: expanded datasheet filename patterns
  it('should detect "disch_data" pattern (standby discharge data)', () => {
    expect(isLikelyDatasheet('1-fnc_standby_disch_data_english_r006_L.pdf')).toBe(true);
  });

  it('should detect "discharge-data" pattern', () => {
    expect(isLikelyDatasheet('battery-discharge-data-2026.pdf')).toBe(true);
  });

  it('should detect "performance data" pattern', () => {
    expect(isLikelyDatasheet('OPzS-performance-data-2026.pdf')).toBe(true);
  });

  it('should detect "capacity table" pattern', () => {
    expect(isLikelyDatasheet('vrla-capacity-table-12v.pdf')).toBe(true);
  });

  it('should detect battery chemistry abbreviations in filenames', () => {
    expect(isLikelyDatasheet('fnc-series-catalog.pdf')).toBe(true);
    expect(isLikelyDatasheet('OPzS-420-specs.pdf')).toBe(true);
    expect(isLikelyDatasheet('OPzV-range-overview.pdf')).toBe(true);
    expect(isLikelyDatasheet('VRLA-front-terminal.pdf')).toBe(true);
    expect(isLikelyDatasheet('AGM-deep-cycle.pdf')).toBe(true);
  });

  it('should NOT match general project documents with expanded patterns', () => {
    expect(isLikelyDatasheet('substation-design-report.pdf')).toBe(false);
    expect(isLikelyDatasheet('site-layout-drawing.pdf')).toBe(false);
    expect(isLikelyDatasheet('dc-system-requirements.pdf')).toBe(false);
  });
});

describe('datasheet routing in extractProjectParameters', () => {
  const fakeBuffer = new ArrayBuffer(10);
  const fakeApiKey = 'test-key';

  it('should return DatasheetRoutingResult when filename matches datasheet pattern', async () => {
    const result = await extractProjectParameters(
      fakeApiKey,
      fakeBuffer,
      'pdf',
      'BCT1201-BHAG-E-DS-0003.pdf',
    );
    expect(isDatasheetRouting(result)).toBe(true);
    if (isDatasheetRouting(result)) {
      expect(result.routedTo).toBe('battery_extraction');
      expect(result.reason).toContain('DS');
    }
  });

  it('should proceed with normal extraction when filename is not a datasheet', async () => {
    // Pass 1: classification
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    // Pass 2: extraction
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 125 }),
    });

    const result = await extractProjectParameters(
      fakeApiKey,
      fakeBuffer,
      'pdf',
      'substation-dc-requirements.pdf',
    );
    expect(isDatasheetRouting(result)).toBe(false);
    expect(isExtractionError(result)).toBe(false);
  });

  it('should proceed with normal extraction when no filename provided', async () => {
    // Pass 1: classification
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'general', confidence: 0.8, reasoning: 'test' },
    });
    // Pass 2: extraction
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 48 }),
    });

    const result = await extractProjectParameters(
      fakeApiKey,
      fakeBuffer,
      'pdf',
    );
    expect(isDatasheetRouting(result)).toBe(false);
    expect(isExtractionError(result)).toBe(false);
  });
});

describe('providerOptions (BUG-FIX-27)', () => {
  const fakeBuffer = new ArrayBuffer(10);
  const fakeApiKey = 'test-key';

  beforeEach(() => {
    mockGenerateObject.mockReset();
  });

  it('should pass jsonTool to classification and outputFormat to the domain extraction', async () => {
    // Pass 1: classification
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    // Pass 2: extraction
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 125 }),
    });

    await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');

    expect(mockGenerateObject).toHaveBeenCalledTimes(2);
    const classificationArgs = mockGenerateObject.mock.calls[0][0];
    expect(classificationArgs.providerOptions).toEqual({
      anthropic: { structuredOutputMode: 'jsonTool' },
    });
    const extractionArgs = mockGenerateObject.mock.calls[1][0];
    expect(extractionArgs.providerOptions).toEqual({
      anthropic: { structuredOutputMode: 'outputFormat', thinking: { type: 'disabled' } },
    });
  });

  it('should use outputFormat and no repair on the fallback generateObject call', async () => {
    // Pass 1: classification succeeds
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.85, reasoning: 'test' },
    });
    // Pass 2: domain fails
    mockGenerateObject.mockRejectedValueOnce(new Error('Domain failed'));
    // Pass 2 fallback: general succeeds
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 110 }),
    });

    await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');

    expect(mockGenerateObject).toHaveBeenCalledTimes(3);
    // Verify the fallback call (3rd) uses native output without the repair hook
    const fallbackArgs = mockGenerateObject.mock.calls[2][0];
    expect(fallbackArgs.providerOptions).toEqual({
      anthropic: { structuredOutputMode: 'outputFormat', thinking: { type: 'disabled' } },
    });
    expect(fallbackArgs).not.toHaveProperty('experimental_repairText');
  });

  it('should not send temperature, topP or topK on either call of a successful extraction', async () => {
    // Pass 1: classification
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    // Pass 2: extraction
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 125 }),
    });

    await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');

    expect(mockGenerateObject).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 2; i++) {
      const callArgs = mockGenerateObject.mock.calls[i][0] as Record<string, unknown>;
      expect(callArgs).not.toHaveProperty('temperature');
      expect(callArgs).not.toHaveProperty('topP');
      expect(callArgs).not.toHaveProperty('topK');
    }
  });

  it('should not send temperature, topP or topK on any of the three calls when the fallback runs', async () => {
    // Pass 1: classification succeeds
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.85, reasoning: 'test' },
    });
    // Pass 2: domain fails
    mockGenerateObject.mockRejectedValueOnce(new Error('Domain failed'));
    // Pass 2 fallback: general succeeds
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 110 }),
    });

    await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');

    expect(mockGenerateObject).toHaveBeenCalledTimes(3);
    for (let i = 0; i < 3; i++) {
      const callArgs = mockGenerateObject.mock.calls[i][0] as Record<string, unknown>;
      expect(callArgs).not.toHaveProperty('temperature');
      expect(callArgs).not.toHaveProperty('topP');
      expect(callArgs).not.toHaveProperty('topK');
    }
  });

  it('should state the extraction determinism rules in the prompt', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 125 }),
    });

    await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    const call = mockGenerateObject.mock.calls[1][0] as {
      messages: Array<{ content: Array<{ text?: string }> }>;
    };
    const prompt = call.messages[0].content[1].text ?? '';
    expect(prompt).toContain('Extract only what the document states');
    expect(prompt).toContain('do not infer a value from a typical project');
    expect(prompt).toContain('do not vary it between runs');
    expect(prompt).toContain('Leave fields undefined rather than guessing');
    // The determinism rule must not cancel the field conversions (EBATT-954 review B1).
    // EBATT-BUGFIX-3272: the model no longer divides watts by the voltage.
    expect(prompt).toContain('totalContinuousLoadWatts');
    expect(prompt).not.toContain('a load stated in watts: divide by the DC system voltage');
    expect(prompt).toContain('a factor written as 1.15 → 15');
  });
});

describe('isExtractionError', () => {
  it('should identify ExtractionError', () => {
    expect(isExtractionError({ phase: 'extraction', message: 'failed', code: 'unknown' })).toBe(true);
  });

  it('should identify ExtractionResult', () => {
    expect(isExtractionError({
      projectType: 'general',
      confidence: 0.9,
      params: {},
      gaps: [],
      warnings: [],
    })).toBe(false);
  });
});

describe('EBATT-544 neutral failures and new keys', () => {
  const fakeBuffer = new ArrayBuffer(10);
  const fakeApiKey = 'test-key';
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockGenerateObject.mockReset();
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  /** The JSON log lines the engine wrote through noteExtractionFailure. */
  function loggedFailures(): Array<Record<string, unknown>> {
    return errorSpy.mock.calls.map((args: unknown[]) => JSON.parse(String(args[0])) as Record<string, unknown>);
  }

  it('should store only provider_auth when the key is rejected, and log the provider text', async () => {
    const badKey = (): Error => Object.assign(new Error('invalid x-api-key'), { statusCode: 401 });
    mockGenerateObject.mockRejectedValueOnce(badKey());
    mockGenerateObject.mockRejectedValueOnce(badKey());

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(true);
    if (isExtractionError(result)) {
      expect(result.phase).toBe('extraction');
      expect(result.message).toContain('(provider_auth)');
    }
    expect(JSON.stringify(result)).not.toContain('x-api-key');
    expect(loggedFailures()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'project_extraction_provider_error',
          code: 'provider_auth',
          detail: expect.stringContaining('invalid x-api-key'),
        }),
      ]),
    );
  });

  it('should carry provider_auth as the code when the general schema is refused with 401 (EBATT-777)', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'general', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockRejectedValueOnce({ statusCode: 401 });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result)).toBe(true);
    if (!isExtractionError(result)) throw new Error('expected an ExtractionError');
    expect(result.phase).toBe('extraction');
    expect(result.code).toBe('provider_auth');
    expect(result.message).toBe(extractionFailedMessage('provider_auth'));
  });

  it('should warn with provider_unavailable when classification is overloaded', async () => {
    mockGenerateObject.mockRejectedValueOnce({ message: 'Overloaded', lastError: { statusCode: 529 } });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 48 }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    expect(isExtractionError(result) || isDatasheetRouting(result)).toBe(false);
    if (!isExtractionError(result) && !isDatasheetRouting(result)) {
      expect(result.warnings).toContain('Classification failed (provider_unavailable) — using general extraction');
      expect(result.warnings.some((w) => w.includes('Overloaded'))).toBe(false);
    }
  });

  it('should warn with provider_rate_limit when the domain schema is rate-limited', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockRejectedValueOnce(Object.assign(new Error('rate'), { statusCode: 429 }));
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 110 }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    if (isExtractionError(result) || isDatasheetRouting(result)) throw new Error('expected a result');
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Domain schema (substation) failed (provider_rate_limit)'),
      ]),
    );
  });

  it.each([
    [{ statusCode: 403 }, 'provider_auth'],
    [{ statusCode: 400 }, 'provider_rejected'],
    [{ statusCode: 500 }, 'provider_unavailable'],
    [{ lastError: { lastError: { statusCode: 401 } } }, 'provider_auth'],
    [new Error('x'), 'unknown'],
    [null, 'unknown'],
  ])('should map %o to %s', (err, code) => {
    expect(extractionFailureCode(err)).toBe(code);
  });

  it('should build the neutral message from the code alone', () => {
    expect(extractionFailedMessage('provider_auth')).toBe(
      'Parameters could not be extracted from this document (provider_auth).',
    );
  });

  it('should ask the extraction for the range, the sizing basis and EODV', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 108 }),
    });

    await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    const call = mockGenerateObject.mock.calls[1][0] as {
      messages: Array<{ content: Array<{ text?: string }> }>;
      schema: unknown;
    };
    const prompt = call.messages[0].content[1].text ?? '';
    const numberFields = scalarGroupFields(call.schema, 'numbers');
    for (const key of ['ambientTemperatureMin', 'ambientTemperatureMax', 'endOfDischargeVpc']) {
      expect(prompt).toContain(key);
      expect(numberFields).toContain(key);
    }
  });

  it('should describe ambientTemperature as the sizing basis and the continuous load in amps', () => {
    const { ambientTemperature, totalContinuousLoad } = projectExtractionBaseSchema.shape;
    expect(ambientTemperature.description).toContain('basis');
    expect(totalContinuousLoad.description).toContain('amps');
    expect(totalContinuousLoad.description).not.toContain('or watts');
  });

  it('should leave the content_prep message untouched', async () => {
    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'unsupported' as never);
    expect(result).toEqual({ phase: 'content_prep', code: 'document_unreadable', message: 'Unsupported file type: unsupported' });
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe('EBATT-BUGFIX-3272 deterministic normalisation and prompt rules', () => {
  const fakeBuffer = new ArrayBuffer(10);
  const fakeApiKey = 'test-key';

  beforeEach(() => {
    mockGenerateObject.mockReset();
  });

  function capturedExtractionCall() {
    return mockGenerateObject.mock.calls[1][0] as {
      messages: Array<{ content: Array<{ text?: string }> }>;
      schema: unknown;
    };
  }

  it('should state the temperatureCompensation and four-part loadSummary rules for substation', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 108 }),
    });

    await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    const call = capturedExtractionCall();
    const prompt = call.messages[0].content[1].text ?? '';
    expect(prompt).toContain('temperatureCompensation: true when the document requires temperature-compensated');
    expect(prompt).toContain(
      'name, continuous|momentary, rating with unit (A, W or kW), duration with unit (min or h)',
    );
    const numberFields = scalarGroupFields(call.schema, 'numbers');
    expect(numberFields).toContain('totalContinuousLoadWatts');
    const json = z.toJSONSchema(call.schema as z.ZodType) as {
      properties: Record<string, { description?: string }>;
    };
    expect(json.properties.numbers.description).toContain('totalContinuousLoadWatts');
    expect(json.properties.numbers.description).toContain('watts');
    expect(json.properties.numbers.description).toContain('kW');
  });

  it('should state the stated-start-minute Data Quality rule (EBATT-962)', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 108 }),
    });

    await extractProjectParameters('test-key', new ArrayBuffer(10), 'pdf');
    const call = mockGenerateObject.mock.calls[1][0] as {
      messages: Array<{ content: Array<{ text?: string }> }>;
    };
    const prompt = call.messages[0].content[1].text ?? '';
    expect(prompt).toContain('never infer or invent a start minute');
  });

  it('should normalise on the domain path: 2500 W at 108 V → 23.15 A and no singleton chemistry list', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 108, totalContinuousLoadWatts: 2500, totalContinuousLoad: 23.1, acceptableChemistries: ["VRLA"] }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    if (isExtractionError(result) || isDatasheetRouting(result)) throw new Error('expected a result');
    expect(result.params.totalContinuousLoad).toBe(23.15);
    expect(result.params).not.toHaveProperty('acceptableChemistries');
  });

  it('should fill a blank substation circuitBreakerTripping from loadSummary (#3317)', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 108, loadSummary: "Standing load, continuous, 2500W, 8h; Breaker trip (10 breakers), momentary, 5A, 1min" }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    if (isExtractionError(result) || isDatasheetRouting(result)) throw new Error('expected a result');
    expect(result.params.circuitBreakerTripping).toBe(
      'Breaker trip (10 breakers), momentary, 5A, 1min',
    );
  });

  it('should normalise on the fallback path too', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockRejectedValueOnce(new Error('Schema validation failed'));
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 108, totalContinuousLoadWatts: 2500, totalContinuousLoad: 23.1, acceptableChemistries: ["VRLA"] }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    if (isExtractionError(result) || isDatasheetRouting(result)) throw new Error('expected a result');
    expect(result.projectType).toBe('general');
    expect(result.params.totalContinuousLoad).toBe(23.15);
    expect(result.params).not.toHaveProperty('acceptableChemistries');
  });

  it('should fall back to the general schema when the decoded answer fails domain validation', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    // stationType is not one of the domain enum values, so decodeAnswer throws a ZodError.
    mockGenerateObject.mockResolvedValueOnce({
      object: {
        ...groupedAnswer('substation', { systemVoltage: 108 }),
        stationType: ['transformer'],
      },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 108 }),
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    if (isExtractionError(result) || isDatasheetRouting(result)) throw new Error('expected a result');
    expect(result.projectType).toBe('general');
    expect(result.params.systemVoltage).toBe(108);
    expect(result.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('Domain schema (substation) failed')]),
    );
    expect(mockGenerateObject).toHaveBeenCalledTimes(3);
  });

  it('should warn once with the first value when a field is answered with two values', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: {
        ...groupedAnswer('substation', { systemVoltage: 108 }),
        numbers: [
          { field: 'systemVoltage', value: 108 },
          { field: 'systemVoltage', value: 110 },
        ],
      },
    });

    const result = await extractProjectParameters(fakeApiKey, fakeBuffer, 'pdf');
    if (isExtractionError(result) || isDatasheetRouting(result)) throw new Error('expected a result');
    expect(result.params.systemVoltage).toBe(108);
    expect(result.warnings).toContain(
      'Conflicting values in the document for: systemVoltage — the first was used',
    );
  });
});

describe('EBATT-BUGFIX-3284 substation optional-field prompt rules', () => {
  beforeEach(() => {
    mockGenerateObject.mockReset();
  });

  it('should state the four substation optional-field rules in the extraction prompt', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'substation', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('substation', { systemVoltage: 108 }),
    });

    await extractProjectParameters('test-key', new ArrayBuffer(10), 'pdf');
    const call = mockGenerateObject.mock.calls[1][0] as {
      messages: Array<{ content: Array<{ text?: string }> }>;
    };
    const prompt = call.messages[0].content[1].text ?? '';
    expect(prompt).toContain('### Substation Fields');
    expect(prompt).toContain('A DC distribution board, panel or system is not a station type');
    expect(prompt).toContain('Never derive it from breaker, feeder or bay counts');
    expect(prompt).toContain('Never use a description of a DC switch or a bus-tie');
    expect(prompt).toContain('One sentence of at most 150 characters');
    expect(prompt).toContain('Pole count, interrupting capacity, coordination and breaker ratings are not tripping requirements');
    expect(prompt).toContain('trip-coil current, voltage, count or duration');
  });
});

describe('EBATT-778 acceptable chemistries prompt rule', () => {
  beforeEach(() => {
    mockGenerateObject.mockReset();
  });

  it('should give the extraction one preferredChemistry line that routes several chemistries to the list', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { projectType: 'general', confidence: 0.9, reasoning: 'test' },
    });
    mockGenerateObject.mockResolvedValueOnce({
      object: groupedAnswer('general', { systemVoltage: 125 }),
    });

    await extractProjectParameters('test-key', new ArrayBuffer(10), 'pdf');
    const call = mockGenerateObject.mock.calls[1][0] as {
      messages: Array<{ content: Array<{ text?: string }> }>;
      schema: unknown;
    };
    const prompt = call.messages[0].content[1].text ?? '';
    const lines = prompt.split('\n').filter((l) => l.includes('preferredChemistry:'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('exactly one');
    expect(lines[0]).toContain('acceptableChemistries');
    expect(lines[0]).toContain('["VRLA", "VLA", "NiCd"]');
    const answerJson = z.toJSONSchema(call.schema as z.ZodType) as {
      properties: Record<string, unknown>;
    };
    expect(Object.keys(answerJson.properties)).toContain('acceptableChemistries');
  });
});
