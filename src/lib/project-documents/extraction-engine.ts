/**
 * Project document extraction engine (EBATT-052).
 * Two-pass Claude extraction:
 *   Pass 1: Classify project type (substation / data_center / telecom_ups / renewable / general)
 *   Pass 2: generateObject() with domain-specific Zod schema
 * Follows the proven EBATT-048 datasheet extraction pattern.
 */
import { generateObject } from 'ai';
import { createProvider, UTILITY_MODEL } from '@/lib/ai/provider';
import {
  projectTypeClassificationSchema,
  identifyGaps,
} from './extraction-schemas';
import { buildAnswerSchema, decodeAnswer, type DecodedAnswer } from './extraction-answer';
import { prepareContentPart, detectPdfEncryption, type FileContentPart } from './text-extractors';
import { normaliseExtractedParams } from './extraction-normalise';
import { extractionFailed, noteExtractionFailure, type ExtractionFailureCode } from './extraction-failure';
import { repairWrappedObject } from './extraction-repair';
import type { ProjectFileType, ProjectType, ExtractionResult } from './types';

const EXTRACTION_MODEL = UTILITY_MODEL;
const MAX_CLASSIFICATION_TOKENS = 512;
const MAX_EXTRACTION_TOKENS = 8192;

/** Filename patterns that indicate an equipment/battery datasheet (not a project spec). */
const DATASHEET_FILENAME_PATTERNS: RegExp[] = [
  /-DS-/i,
  /datasheet/i,
  /data[\s_-]?sheet/i,
  /technical[\s_-]?data/i,
  /product[\s_-]?spec/i,
  /disch(arge)?[\s_-]?data/i,
  /performance[\s_-]?data/i,
  /capacity[\s_-]?table/i,
  /\b(fnc|opzs|opzv|opzb|gel|vrla|agm)\b/i,
];

/**
 * Keep the classification call on tool-mode structured output. The #3338 repair
 * still applies there because native structured output has not been measured
 * for classification (EBATT-BUGFIX-3359).
 */
const CLASSIFICATION_PROVIDER_OPTIONS = {
  anthropic: { structuredOutputMode: 'jsonTool' as const },
};

/**
 * The answer is compiled to a grammar, so its shape cannot be wrong; the derived
 * answer schema has no optional property (EBATT-BUGFIX-3359).
 */
const EXTRACTION_PROVIDER_OPTIONS = {
  anthropic: {
    structuredOutputMode: 'outputFormat' as const,
    thinking: { type: 'disabled' as const },
  },
};

/**
 * Extract one project type with the optional-free answer schema, then decode it
 * back to the flat parameters the rest of the engine uses (EBATT-BUGFIX-3359).
 * A ZodError from decodeAnswer propagates so the caller's catch treats it like a
 * provider error.
 */
async function runExtraction(
  provider: ReturnType<typeof createProvider>,
  contentPart: FileContentPart,
  projectType: ProjectType,
  schemaDescription = `Structured parameter extraction for a ${projectType} battery project`,
): Promise<DecodedAnswer> {
  const result = await generateObject({
    model: provider(EXTRACTION_MODEL),
    schema: buildAnswerSchema(projectType),
    schemaName: 'ProjectParameterExtraction',
    schemaDescription,
    messages: [
      {
        role: 'user',
        content: [
          contentPart,
          { type: 'text', text: buildExtractionPrompt(projectType) },
        ],
      },
    ],
    maxOutputTokens: MAX_EXTRACTION_TOKENS,
    providerOptions: EXTRACTION_PROVIDER_OPTIONS,
  });

  return decodeAnswer(result.object as Record<string, unknown>, projectType);
}

/**
 * Check if a filename matches common datasheet naming conventions.
 * Returns true for filenames like 'BCT1201-BHAG-E-DS-0003.pdf' or 'Battery_Datasheet_X.pdf'.
 */
export function isLikelyDatasheet(filename: string): boolean {
  return DATASHEET_FILENAME_PATTERNS.some((pattern) => pattern.test(filename));
}

/**
 * Build the classification prompt for pass 1.
 * Instructs Claude to identify the project domain from the document.
 */
function buildClassificationPrompt(): string {
  return [
    'You are a battery engineering project analyst.',
    'Examine this document and classify the project type.',
    '',
    'Project types:',
    '- substation: Power substations (transmission, distribution, generation) with DC battery systems, switchgear, protection relays, circuit breakers',
    '- data_center: Data centers with UPS battery backup, tier levels, rack loads, redundancy requirements',
    '- telecom_ups: Telecom sites (cell towers, central offices) with DC power systems, rectifiers, -48V equipment',
    '- renewable: Solar/wind/hybrid energy storage, off-grid or grid-connected battery systems, cycling applications',
    '- general: Any battery project that does not clearly fit the above categories',
    '',
    'Classify based on the dominant project context. If the document mentions multiple domains, pick the primary one.',
    'Set confidence between 0 and 1 based on how clearly the document indicates the project type.',
  ].join('\n');
}

/**
 * Build the extraction prompt for pass 2.
 * Instructs Claude to extract structured parameters using the domain schema.
 */
function buildExtractionPrompt(projectType: ProjectType): string {
  const domainHints: Record<ProjectType, string> = {
    substation: 'Focus on: DC system voltage, load schedule (continuous + momentary loads with durations), battery autonomy, switchgear type, protection relay counts, circuit breaker tripping requirements.',
    data_center: 'Focus on: UPS topology, tier level, total IT load (kW), rack count, redundancy (N/N+1/2N), backup duration, cooling requirements.',
    telecom_ups: 'Focus on: site type, -48V DC loads, rectifier rating, equipment loads, outdoor enclosure needs, autonomy hours.',
    renewable: 'Focus on: solar/wind capacity, grid connection status, daily cycling, depth of discharge, storage capacity requirements.',
    general: 'Extract all battery-related parameters you can identify: voltage, capacity, loads, room dimensions, environmental conditions.',
  };

  return [
    'You are a battery engineering data extraction specialist.',
    `This is a ${projectType.replace('_', ' ')} project document.`,
    '',
    `${domainHints[projectType]}`,
    '',
    '## Extraction Rules',
    '',
    '### Electrical Parameters',
    '- systemVoltage: DC system voltage in volts (common: 24, 48, 110, 125, 220)',
    '- backupDuration: Required battery autonomy in hours',
    '- totalContinuousLoad: Total continuous DC load in amps, and only when the document states the load in amps; leave it undefined when the document states the load in watts or kW (the extractor converts watts to amps)',
    '- totalContinuousLoadWatts: The continuous load as the document states it, in watts (a kW figure × 1000); leave it undefined when the load is stated in amps',
    '- loadSummary: Semicolon-separated load list. Write every entry exactly as: name, continuous|momentary, rating with unit (A, W or kW), duration with unit (min or h). A continuous load\'s duration is the duty-cycle or autonomy length the document states (e.g. 8 h). Example: "Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min"',
    '- totalLoadAmps: Total continuous load in amps',
    '- peakLoadAmps: Peak momentary load in amps',
    '',
    '### Spatial Parameters',
    '- roomLength, roomWidth, roomHeight: Battery room dimensions in metres',
    '',
    '### Environmental',
    '- ambientTemperatureMin, ambientTemperatureMax: the ambient temperature range stated for the battery location, in °C (e.g. "15°C to 30°C" → 15 and 30)',
    '- ambientTemperature: the temperature the document names as the sizing / temperature-correction basis, in °C; a single stated design temperature when there is no range; leave undefined when only a range is stated',
    '- seismicZone: Seismic zone if specified',
    '- altitude: Site altitude in metres if specified',
    '',
    '### Compliance & Preferences',
    '- complianceStandards: Required standards (IEEE 485, IEC 62485-2, EN 50272-2, etc.)',
    '- preferredChemistry: VRLA, VLA, LiFePO4, or NiCd; set it only when the document names exactly one chemistry as required or preferred. acceptableChemistries: every chemistry the document permits, when it permits more than one (e.g. "VRLA, VLA or NiCd are acceptable" → ["VRLA", "VLA", "NiCd"] with preferredChemistry undefined; "VRLA preferred, VLA acceptable" → preferredChemistry "VRLA" and ["VRLA", "VLA"])',
    '- designLifeYears: Required design life in years',
    '- designMarginPercent: Design margin percentage if specified (a factor written as 1.15 → 15)',
    '- agingFactor: Aging factor if specified (typically 1.25)',
    '- temperatureCompensation: true when the document requires temperature-compensated charging or float voltage (e.g. "temperature-compensated", "temperature compensation"), whether it says so of the charger or the battery; false only when it says compensation is not required; undefined when it does not mention it.',
    '- endOfDischargeVpc: End-of-discharge voltage per cell if specified (e.g. 1.85), never a per-string or per-block voltage',
    ...(projectType === 'substation' ? [
      '',
      '### Substation Fields',
      '- stationType: set it only when the document states the substation role in those words (a transmission, distribution or generation substation). A DC distribution board, panel or system is not a station type. Otherwise leave it undefined.',
      '- protectionRelays: set it only when the document states a number of protection relays. Never derive it from breaker, feeder or bay counts. Otherwise leave it undefined.',
      '- switchgearType: set it only to a switchgear technology the document names (for example AIS, GIS or metal-clad). Never use a description of a DC switch or a bus-tie. Otherwise leave it undefined.',
      '- circuitBreakerTripping: the breaker trip-coil requirement as the document states it: trip-coil current, voltage, count or duration (for example "10 breakers × 5 A trip, 1 min"). Pole count, interrupting capacity, coordination and breaker ratings are not tripping requirements. One sentence of at most 150 characters; leave it undefined when the document states no trip-coil requirement.',
    ] : []),
    '',
    '### Data Quality',
    '- Only extract values you can identify with reasonable confidence',
    '- Leave fields undefined rather than guessing',
    '- Extract only what the document states: do not infer a value from a typical project or an earlier run. The conversions the field rules name are not inference: a design-margin factor such as 1.15 → 15. Do not convert a watt-stated load to amps yourself; record it in totalContinuousLoadWatts and leave totalContinuousLoad undefined.',
    '- For each momentary load the document states, record its stated start minute as the 5th loadSummary field (name, type, rating, duration, startMinute) or as a loadScheduleSummary period; never infer or invent a start minute.',
    '- Set an optional flag or preference only when the document states it explicitly; do not vary it between runs',
    '- If units are ambiguous, prefer metric (metres, °C, amps)',
    '- Convert imperial units to metric where possible',
  ].join('\n');
}

/** Extraction engine error with structured context. */
export interface ExtractionError {
  phase: 'content_prep' | 'classification' | 'extraction';
  /** EBATT-544 (#1125): stored and shown as is (extraction-bg.ts:124, :129), so never provider text. */
  message: string;
  /** EBATT-777 (A1): why, as the code the page maps to a sentence (extraction-failure.ts). */
  code: ExtractionFailureCode;
}

/** Signal that the document was detected as a datasheet and should be routed to battery extraction. */
export interface DatasheetRoutingResult {
  routedTo: 'battery_extraction';
  reason: string;
}

/** Type guard for DatasheetRoutingResult. */
export function isDatasheetRouting(
  result: ExtractionResult | ExtractionError | DatasheetRoutingResult,
): result is DatasheetRoutingResult {
  return 'routedTo' in result && result.routedTo === 'battery_extraction';
}

/**
 * Extract project parameters from an uploaded document.
 * Two-pass approach: classify project type, then extract with domain schema.
 * If the filename indicates a datasheet, returns a routing signal instead.
 *
 * @param apiKey - Anthropic API key
 * @param fileBuffer - Raw file bytes from R2
 * @param fileType - File type (pdf, docx, png, jpg, webp)
 * @param filename - Optional filename for datasheet detection heuristic
 * @returns ExtractionResult on success, ExtractionError on failure, DatasheetRoutingResult for datasheets
 */
export async function extractProjectParameters(
  apiKey: string,
  fileBuffer: ArrayBuffer,
  fileType: ProjectFileType,
  filename?: string,
): Promise<ExtractionResult | ExtractionError | DatasheetRoutingResult> {
  // Step 0: Datasheet detection — route to battery extraction if filename matches
  if (filename && isLikelyDatasheet(filename)) {
    return {
      routedTo: 'battery_extraction',
      reason: `Filename "${filename}" matches datasheet pattern`,
    };
  }
  // Step 1: Prepare file content for Claude
  const contentPart = prepareContentPart(fileBuffer, fileType);
  if (!contentPart) {
    return { phase: 'content_prep', code: 'document_unreadable', message: `Unsupported file type: ${fileType}` };
  }

  // Step 1b: PDF encryption check — short-circuit before Claude API calls
  if (fileType === 'pdf') {
    const encryption = detectPdfEncryption(fileBuffer);
    if (encryption.encrypted) {
      return {
        phase: 'content_prep',
        code: 'document_unreadable',
        message: 'This PDF appears to be password-protected or encrypted. Please remove the password protection and re-upload the document.',
      };
    }
  }

  const provider = createProvider(apiKey);

  // Step 2: Classify project type (pass 1) — falls back to 'general' on failure
  let projectType: ProjectType;
  let classificationConfidence: number;
  const warnings: string[] = [];

  try {
    const classification = await generateObject({
      model: provider(EXTRACTION_MODEL),
      schema: projectTypeClassificationSchema,
      schemaName: 'ProjectTypeClassification',
      schemaDescription: 'Classification of the project document type',
      messages: [
        {
          role: 'user',
          content: [
            contentPart,
            { type: 'text', text: buildClassificationPrompt() },
          ],
        },
      ],
      maxOutputTokens: MAX_CLASSIFICATION_TOKENS,
      providerOptions: CLASSIFICATION_PROVIDER_OPTIONS,
      experimental_repairText: repairWrappedObject,
    });

    projectType = classification.object.projectType as ProjectType;
    classificationConfidence = classification.object.confidence;
  } catch (err) {
    // Classification failed — fall back to 'general' instead of aborting
    projectType = 'general';
    classificationConfidence = 0;
    warnings.push(`Classification failed (${noteExtractionFailure(err, 'classification')}) — using general extraction`);
  }

  // Step 3: Extract parameters with domain-specific schema (pass 2)
  // If domain schema fails, retry with general schema as fallback
  const usesFallbackSchema = projectType !== 'general';

  let params: Record<string, unknown>;

  try {
    const extraction = await runExtraction(provider, contentPart, projectType);

    params = extraction.params;
    if (extraction.conflictingFields.length > 0) {
      warnings.push(
        `Conflicting values in the document for: ${extraction.conflictingFields.join(', ')} — the first was used`,
      );
    }
  } catch (domainErr) {
    // Domain schema failed — retry with general schema if applicable
    if (!usesFallbackSchema) {
      // Already using general schema — no fallback available
      return extractionFailed(noteExtractionFailure(domainErr, 'extraction'));
    }

    warnings.push(`Domain schema (${projectType}) failed (${noteExtractionFailure(domainErr, 'domain')}) — retrying with general schema`);

    try {
      const fallbackExtraction = await runExtraction(
        provider,
        contentPart,
        'general',
        'Structured parameter extraction for a general battery project',
      );

      params = fallbackExtraction.params;
      if (fallbackExtraction.conflictingFields.length > 0) {
        warnings.push(
          `Conflicting values in the document for: ${fallbackExtraction.conflictingFields.join(', ')} — the first was used`,
        );
      }
      // Override projectType to general since domain extraction failed
      projectType = 'general';
    } catch (fallbackErr) {
      return extractionFailed(noteExtractionFailure(fallbackErr, 'extraction'));
    }
  }

  // Step 4: Gap analysis
  // EBATT-BUGFIX-3272: deterministic normalisation on both the domain and fallback paths.
  params = normaliseExtractedParams(params, projectType);
  const gaps = identifyGaps(params);

  if (classificationConfidence < 0.7) {
    warnings.push(`Low classification confidence (${classificationConfidence.toFixed(2)}) — project type may be incorrect`);
  }
  if (gaps.length > 4) {
    warnings.push(`${gaps.length} critical fields missing — document may lack sufficient detail`);
  }

  return {
    projectType,
    confidence: classificationConfidence,
    params,
    gaps,
    warnings,
  };
}

/** Type guard to distinguish ExtractionError from ExtractionResult or DatasheetRoutingResult. */
export function isExtractionError(
  result: ExtractionResult | ExtractionError | DatasheetRoutingResult,
): result is ExtractionError {
  return 'phase' in result && 'message' in result;
}
