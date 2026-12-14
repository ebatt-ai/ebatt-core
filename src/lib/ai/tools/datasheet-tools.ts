/**
 * AI Datasheet Extraction Engine (EBATT-038).
 * Uses generateObject() to extract structured battery specs from PDF datasheets.
 * Model: UTILITY_MODEL (src/lib/ai/provider.ts) — accuracy + cost balance for
 * document extraction. Named, not versioned, so the comment cannot outlive the code.
 */
import { generateObject } from "ai";
import { createProvider, UTILITY_MODEL } from "@/lib/ai/provider";
import { extractedDatasheetSchema, type ExtractedDatasheet } from "@/lib/import-export/extraction-schemas";
import { noteModelToolFailure } from "@/lib/ai/tool-failure";
import type { ExtractionFailureCode } from "@/lib/project-documents/extraction-failure";

/** Hints provided by the admin to improve extraction accuracy. */
export interface ExtractionHints {
  manufacturer_name: string;
  manufacturer_country?: string;
  chemistry_hint?: "VRLA" | "VLA" | "LiFePO4" | "NiCd";
  product_range_hint?: string;
}

/** Result of an extraction attempt. */
export interface ExtractionResult {
  success: true;
  data: ExtractedDatasheet;
}

/** Error from an extraction attempt. EBATT-983: `error` is eBatt's sentence, never the provider's. */
export interface ExtractionError {
  success: false;
  /** The provider code the failure was logged with. */
  code: ExtractionFailureCode;
  /** eBatt's sentence for `code`; the provider's own text is in the Worker log only. */
  error: string;
}

const EXTRACTION_MODEL = UTILITY_MODEL;
const MAX_OUTPUT_TOKENS = 8192;

/**
 * Build the extraction prompt with admin-provided hints.
 * Enumerates all target fields, chemistry enum values, and unit expectations.
 */
export function buildExtractionPrompt(hints: ExtractionHints): string {
  const lines: string[] = [
    "You are a battery engineering data extraction specialist.",
    "Extract ALL battery specifications and discharge rate tables from this manufacturer datasheet PDF.",
    "",
    `Manufacturer: ${hints.manufacturer_name}`,
  ];

  if (hints.manufacturer_country) {
    lines.push(`Country: ${hints.manufacturer_country}`);
  }
  if (hints.chemistry_hint) {
    lines.push(`Expected chemistry: ${hints.chemistry_hint}`);
  }
  if (hints.product_range_hint) {
    lines.push(`Product range: ${hints.product_range_hint}`);
  }

  lines.push(
    "",
    "## Extraction Rules",
    "",
    "### Battery Specifications",
    "For EACH battery model in the datasheet, extract:",
    "- model_name: Exact model designation (e.g., 'EV 12V100' or 'PowerSafe VE 2V 200')",
    "- product_range: Product family/series name if stated (optional)",
    "- chemistry: One of VRLA, VLA, LiFePO4, NiCd (exactly as listed)",
    "- nominal_voltage: Battery voltage in volts (V)",
    "- cell_count: Number of cells — calculate from voltage if not explicit (2V/cell for lead-acid, 3.2V/cell for LiFePO4, 1.2V/cell for NiCd)",
    "- nominal_capacity_ah: Capacity in amp-hours (Ah) — use C10 rate if multiple rates given",
    "- weight_kg: Weight in kilograms (convert from lbs if needed: lbs × 0.4536)",
    "- length_mm: Length in millimeters (convert from inches if needed: in × 25.4)",
    "- width_mm: Width in millimeters",
    "- height_mm: Height in millimeters (total height including terminals)",
    "- design_life_years: Design life in years if stated (optional)",
    "- source_page: Page number where this data was found (optional)",
    "- extraction_notes: Any notes about ambiguous values, unit conversions, or assumptions (optional)",
    "",
    "### Discharge Rate Tables",
    "For EACH discharge rate data point, extract:",
    "- model_name: Must match a battery model_name from above",
    // EBATT-443: ingest-side transcription, not a default. These are catalogue columns —
    // whatever the datasheet publishes is the correct value.
    "- end_voltage_vpc: End voltage per cell in volts, transcribed exactly as the datasheet labels the column (commonly 1.75, 1.80, 1.85 for lead-acid). Never assume a default — if the datasheet does not label the column, omit the row rather than guessing.",
    "- duration_minutes: Discharge duration in minutes (convert hours to minutes: h × 60)",
    "- amps: Discharge current in amperes (A) — NOT watts",
    "- source_page: Page number where this data was found (optional)",
    "",
    "### Data Quality",
    "- Set confidence between 0 and 1 based on how clearly the PDF presents the data",
    "- Add warnings for: ambiguous tables, partially cut-off data, assumed unit conversions, illegible sections",
    "- Include pageCount if determinable from the PDF",
    "- If a table uses watts (W) instead of amps, do NOT extract those values — note in warnings",
    "- If dimensions are in inches, convert to mm and note in extraction_notes",
  );

  return lines.join("\n");
}

/**
 * Generate the R2 storage key for a datasheet PDF.
 * Format: datasheets/{YYYY-MM}/{manufacturer-slug}/{filename}
 */
export function generateR2Key(
  manufacturerName: string,
  filename: string,
): string {
  const now = new Date();
  const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const slug = manufacturerName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `datasheets/${yearMonth}/${slug}/${safeName}`;
}

/**
 * Extract battery specifications from a PDF datasheet using Claude.
 * Primary path: generateObject() with PDF as file content part.
 */
export async function extractBatterySpecs(
  apiKey: string,
  pdfBuffer: ArrayBuffer,
  hints: ExtractionHints,
): Promise<ExtractionResult | ExtractionError> {
  const provider = createProvider(apiKey);
  const prompt = buildExtractionPrompt(hints);

  try {
    const result = await generateObject({
      model: provider(EXTRACTION_MODEL),
      schema: extractedDatasheetSchema,
      schemaName: "BatteryDatasheetExtraction",
      schemaDescription:
        "Structured battery specifications and discharge rates extracted from a manufacturer PDF datasheet",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "file",
              data: pdfBuffer,
              mediaType: "application/pdf",
            },
            {
              type: "text",
              text: prompt,
            },
          ],
        },
      ],
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });

    return { success: true, data: result.object };
  } catch (err) {
    const failure = noteModelToolFailure("extractBatterySpecs", err);
    return { success: false, code: failure.code, error: failure.sentence };
  }
}
