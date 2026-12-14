/**
 * AI tool for battery recommendation based on project requirements.
 * Factory pattern: createRecommendationTools(env, ctx: AuthedToolActor) returns tool set.
 *
 * Wraps the selection engine (EBATT-006A) with user battery scoring
 * and AI-generated rationale per recommendation.
 */
import { tool, generateObject } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import type { AuthedToolActor } from './tool-actor';
import { createProvider, UTILITY_MODEL } from '../provider';
import { noteDataToolFailure } from '@/lib/ai/tool-failure';
import type { BatteryChemistry } from '@/lib/batteries/schemas';
import { BATTERY_CHEMISTRIES } from '@/lib/batteries/schemas';
import { mapProjectTypeToApplication } from '@/lib/batteries/application-mapping';
import type { SelectionInput } from '@/lib/batteries/selection-schemas';
import { selectBatteries, computeConfiguration, calculateCapacityFitScore } from '@/lib/batteries/selection-engine';
import { lazyBatteryVisibility } from '@/lib/batteries/visibility';
import { getUserBatteries } from '@/lib/user-batteries/queries';
import type { UserBatteryRow } from '@/lib/user-batteries/schemas';
import { finiteNumber } from '@/lib/ai/project-record';
import { getProjectContext } from '@/lib/project-context/queries';
import type { ProjectContext } from '@/lib/project-context/types';
import { recommendationRefusal, selectionReadiness } from '@/lib/ai/readiness/recommendation';
import { toExcludedSummary } from './battery-tools';

export { mapProjectTypeToApplication };

/** Optional inputs for {@link createRecommendationTools}; every field defaults to "not supplied". */
export interface RecommendationOptions {
  /** The project chat passes its id; the operator dry-run passes the loaded context. */
  projectId?: string | null;
  /** A pre-loaded project, so the tool does not read it a second time. */
  project?: ProjectContext | null;
  /** The operator dry-run sets false: execute must make no model call. */
  generateRationales?: boolean;
}

const RATIONALE_MODEL = UTILITY_MODEL;
const MAX_OUTPUT_TOKENS = 2048;

/**
 * Map free-text chemistry strings to BatteryChemistry enum.
 * Returns null if no reliable mapping found.
 */
export function mapChemistryToEnum(chemistry: string): BatteryChemistry | null {
  const normalized = chemistry.trim().toLowerCase();
  const mappings: Record<string, BatteryChemistry> = {
    'vrla': 'VRLA',
    'agm': 'VRLA',
    'gel': 'VRLA',
    'sealed lead acid': 'VRLA',
    'sealed lead-acid': 'VRLA',
    'valve regulated': 'VRLA',
    'valve-regulated': 'VRLA',
    'vla': 'VLA',
    'flooded': 'VLA',
    'vented lead acid': 'VLA',
    'vented lead-acid': 'VLA',
    'lifepo4': 'LiFePO4',
    'lfp': 'LiFePO4',
    'lithium iron phosphate': 'LiFePO4',
    'lithium': 'LiFePO4',
    'li-ion': 'LiFePO4',
    'nicd': 'NiCd',
    'nickel cadmium': 'NiCd',
    'nickel-cadmium': 'NiCd',
    'nicad': 'NiCd',
  };
  return mappings[normalized] ?? null;
}

/** Score a single user battery against project requirements. */
export function scoreUserBattery(
  battery: UserBatteryRow,
  systemVoltage: number,
  requiredCapacityAh: number,
): { score: number; config: { cellsInSeries: number; stringsInParallel: number; totalUnits: number } } {
  const config = computeConfiguration(
    systemVoltage,
    battery.nominal_voltage,
    requiredCapacityAh,
    battery.nominal_capacity_ah,
    battery.weight_kg,
  );

  const capacityFit = calculateCapacityFitScore(
    requiredCapacityAh,
    config.providedCapacityAh,
    config.stringsInParallel,
  );

  // Check voltage compatibility
  const ratio = systemVoltage / battery.nominal_voltage;
  const voltageMatch = Math.abs(ratio - Math.round(ratio)) < 0.01 ? 100 : 0;

  // Composite: capacity 60%, voltage 40% (simplified for user batteries without discharge data)
  const composite = Math.round((capacityFit * 0.6 + voltageMatch * 0.4) * 100) / 100;

  return {
    score: composite,
    config: {
      cellsInSeries: config.cellsInSeries,
      stringsInParallel: config.stringsInParallel,
      totalUnits: config.totalUnits,
    },
  };
}

/** Backup duration → hours when both operands are finite and the total is positive. */
const backupHours = (value: unknown): number | null => {
  if (typeof value !== 'object' || value === null) return null;
  const hours = finiteNumber((value as { hours?: unknown }).hours);
  const minutes = finiteNumber((value as { minutes?: unknown }).minutes);
  if (hours == null || minutes == null) return null;
  const total = hours + minutes / 60;
  return total > 0 ? total : null;
};

/** A finite number only when positive; anything else is "not supplied". */
const positiveNumber = (value: unknown): number | null => {
  const n = finiteNumber(value);
  return n != null && n > 0 ? n : null;
};

/** Rationale schema for AI-generated per-battery explanations. */
const rationaleSchema = z.object({
  rationales: z.array(z.object({
    index: z.number(),
    text: z.string(),
    warnings: z.array(z.string()),
  })),
});

/**
 * Create recommendation tools with injected env bindings and userId.
 * Requires userId to query user batteries — NOT wired through createAllTools.
 */
export function createRecommendationTools(
  env: AIEnv,
  ctx: AuthedToolActor,
  options: RecommendationOptions = {},
) {
  const { userId, tenantId } = ctx;
  // EBATT-BUGFIX-1531: catalogue reads honour the tenant's catalog_scope; resolved once, on first use.
  const visibility = lazyBatteryVisibility(tenantId, env);
  const loadProject = async (): Promise<ProjectContext | null> => {
    if (options.project !== undefined) return options.project;
    if (options.projectId) return getProjectContext(env.DB, options.projectId, userId);
    return null;
  };
  return {
    recommendProjectBatteries: tool({
      description:
        'Recommend batteries for a project based on extracted requirements. Takes the project requirements from analyzeProjectSpec and optional clarifying answers, then returns ranked battery recommendations from the catalog and optionally the user\'s uploaded batteries. Use after the project spec is analyzed and clarifying questions are answered. When `requirements.requiredCapacityAh` is present (a project chat fills it from the saved IEEE 485 result), it is the required capacity.',
      inputSchema: z.object({
        requirements: z.record(z.string(), z.unknown())
          .describe('Project requirements object from analyzeProjectSpec output'),
        includeUserBatteries: z.boolean().default(true)
          .describe('Whether to include user-uploaded batteries in recommendations'),
        maxResults: z.number().int().default(5)
          .describe('Maximum number of recommendations to return'),
      }),
      execute: async (params) => {
        try {
          const req = params.requirements as Record<string, unknown>;
          const durationHours = backupHours(req.backupDuration);
          const loadAmps = finiteNumber((req.continuousLoad as { amps?: unknown } | null)?.amps);
          // EBATT-542 (#1137): a project chat passes the saved IEEE 485 requirement
          // (project-held-inputs.ts). It already carries aging, temperature and margin,
          // so it replaces the load × duration estimate.
          const savedRequired = positiveNumber(req.requiredCapacityAh);
          const requestedCapacityAh =
            savedRequired ?? (loadAmps != null && durationHours != null ? loadAmps * durationHours : null);
          const chemistryText =
            typeof req.chemistryPreference === 'string' ? req.chemistryPreference : null;

          // EBATT-936: no silent engineering default. Without all four selection values
          // (from the request or the project record) the tool refuses with the readiness
          // list instead of inventing 125 V / 4 h / 100 A / VRLA.
          const readiness = selectionReadiness(
            {
              systemVoltage: finiteNumber(req.dcVoltage) ?? finiteNumber(req.systemVoltage),
              chemistry: chemistryText ? mapChemistryToEnum(chemistryText) : null,
              requiredCapacityAh: requestedCapacityAh,
              dischargeTimeMinutes: durationHours == null ? null : durationHours * 60,
            },
            await loadProject(),
          );
          if (!readiness.ready) return recommendationRefusal(readiness);
          const {
            systemVoltage,
            chemistry,
            requiredCapacityAh,
            dischargeTimeMinutes,
          } = readiness.input;

          // Build selection input for catalog
          const selectionInput: SelectionInput = {
            systemVoltage,
            requiredCapacityAh,
            chemistry,
            dischargeTimeMinutes,
            applicationType: mapProjectTypeToApplication(
              (req.projectType as string) ?? 'other',
            ) as SelectionInput['applicationType'],
            maxResults: params.maxResults,
          };

          // Query catalog batteries
          const catalogResult = await selectBatteries(env.DB, await visibility(), selectionInput);
          const catalogBatteries = [
            ...(catalogResult.recommendation ? [catalogResult.recommendation] : []),
            ...catalogResult.alternatives,
          ];

          // Build recommendations from catalog results
          interface Recommendation {
            batteryId: string | number;
            source: 'catalog' | 'user';
            modelName: string;
            manufacturer: string | null;
            chemistry: string;
            nominalVoltage: number;
            capacityAh: number;
            score: { composite: number; capacityFit: number; voltageMatch: number };
            configuration: { cellsInSeries: number; stringsInParallel: number; totalUnits: number };
            rationale: string;
            warnings: string[];
            rank: number;
          }

          const recommendations: Recommendation[] = catalogBatteries.map((rb) => ({
            batteryId: rb.battery.id,
            source: 'catalog' as const,
            modelName: rb.battery.model_name,
            manufacturer: rb.battery.manufacturer,
            chemistry: rb.battery.chemistry,
            nominalVoltage: rb.battery.nominal_voltage,
            capacityAh: rb.battery.nominal_capacity_ah,
            score: {
              composite: rb.score.composite,
              capacityFit: rb.score.capacityFit,
              voltageMatch: 100,
            },
            configuration: {
              cellsInSeries: rb.configuration.cellsInSeries,
              stringsInParallel: rb.configuration.stringsInParallel,
              totalUnits: rb.configuration.totalUnits,
            },
            rationale: rb.reasoning.join(' '),
            warnings: [] as string[],
            rank: 0,
          }));

          let totalUserEvaluated = 0;

          // Score user batteries if requested
          if (params.includeUserBatteries) {
            const userBatteries = await getUserBatteries(env.DB, userId);
            totalUserEvaluated = userBatteries.length;

            for (const ub of userBatteries) {
              // Check voltage compatibility
              const voltRatio = systemVoltage / ub.nominal_voltage;
              if (Math.abs(voltRatio - Math.round(voltRatio)) >= 0.01) continue;

              const { score, config } = scoreUserBattery(ub, systemVoltage, requiredCapacityAh);

              const ubChemistry = mapChemistryToEnum(ub.chemistry);
              const chemistryWarnings: string[] = [];
              if (!ubChemistry) {
                chemistryWarnings.push(`Unknown chemistry "${ub.chemistry}" — scoring may be inaccurate`);
              } else if (ubChemistry !== chemistry) {
                chemistryWarnings.push(`Chemistry mismatch: project prefers ${chemistry}, battery is ${ubChemistry}`);
              }

              recommendations.push({
                batteryId: ub.id,
                source: 'user',
                modelName: ub.model_name,
                manufacturer: ub.manufacturer,
                chemistry: ub.chemistry,
                nominalVoltage: ub.nominal_voltage,
                capacityAh: ub.nominal_capacity_ah,
                score: {
                  composite: score,
                  capacityFit: calculateCapacityFitScore(
                    requiredCapacityAh,
                    ub.nominal_capacity_ah * config.stringsInParallel,
                    config.stringsInParallel,
                  ),
                  voltageMatch: 100,
                },
                configuration: config,
                rationale: '',
                warnings: chemistryWarnings,
                rank: 0,
              });
            }
          }

          // Sort by composite score descending, tiebreak by model name
          recommendations.sort((a, b) => {
            if (b.score.composite !== a.score.composite) {
              return b.score.composite - a.score.composite;
            }
            return a.modelName.localeCompare(b.modelName);
          });

          // Take top N and assign ranks
          const topN = recommendations.slice(0, params.maxResults);
          topN.forEach((r, i) => { r.rank = i + 1; });

          // Generate rationale for items missing it (user batteries)
          const needsRationale = topN.filter((r) => !r.rationale);
          const fillTemplateRationales = (): void => {
            for (const r of needsRationale) {
              const margin = ((r.capacityAh * r.configuration.stringsInParallel - requiredCapacityAh) / requiredCapacityAh * 100).toFixed(0);
              r.rationale = `${r.modelName}: ${r.configuration.cellsInSeries} cells in series, ${r.configuration.stringsInParallel} parallel string(s), ${margin}% capacity margin.`;
            }
          };
          if (needsRationale.length > 0) {
            // EBATT-936: the operator dry-run disables the model call and takes the
            // template rationale directly; the chat path (undefined → true) is unchanged.
            if (options.generateRationales === false) {
              fillTemplateRationales();
            } else {
              try {
                const provider = createProvider(env.ANTHROPIC_API_KEY);
                const result = await generateObject({
                  model: provider(RATIONALE_MODEL),
                  schema: rationaleSchema,
                  schemaName: 'BatteryRationale',
                  schemaDescription: 'Rationale text and warnings for each battery recommendation',
                  messages: [{
                    role: 'user',
                    content: `Generate brief rationale text for these battery recommendations for a ${systemVoltage}V DC system requiring ${requiredCapacityAh.toFixed(0)}Ah capacity with ${chemistry} chemistry preference:\n\n${needsRationale.map((r, i) => `${i}: ${r.modelName} (${r.chemistry}, ${r.capacityAh}Ah, ${r.nominalVoltage}V) — score ${r.score.composite}, config ${r.configuration.cellsInSeries}S${r.configuration.stringsInParallel}P`).join('\n')}\n\nFor each, provide a 1-2 sentence rationale explaining suitability and any warnings (undersized, oversized, chemistry mismatch). Be concise and technical.`,
                  }],
                  maxOutputTokens: MAX_OUTPUT_TOKENS,
                  // Sonnet 5 runs adaptive thinking when `thinking` is omitted, and thinking
                  // tokens share the maxOutputTokens ceiling. Keep it off so the ceiling
                  // stays sized for the JSON alone (Sonnet 4.6 behaviour).
                  providerOptions: { anthropic: { thinking: { type: 'disabled' } } },
                });

                for (const rat of result.object.rationales) {
                  const target = needsRationale[rat.index];
                  if (target) {
                    target.rationale = rat.text;
                    target.warnings = [...target.warnings, ...rat.warnings];
                  }
                }
              } catch {
                // Fallback B: template rationale if AI call fails
                fillTemplateRationales();
              }
            }
          }

          const message = topN.length > 0
            ? `Found ${topN.length} battery recommendation${topN.length > 1 ? 's' : ''} for your ${systemVoltage}V DC ${chemistry} system.`
            : `No suitable batteries found for ${systemVoltage}V DC ${chemistry} system with ${requiredCapacityAh.toFixed(0)}Ah requirement.`;

          return {
            recommendations: topN,
            totalCatalogEvaluated: catalogResult.metadata.candidatesEvaluated,
            totalUserEvaluated,
            message,
            // Source-neutral: any caller may supply requiredCapacityAh; projectBasis carries project provenance.
            capacityBasis: savedRequired != null ? 'supplied requirements.requiredCapacityAh' : 'continuous load × backup time',
            requiredCapacityAh, // EBATT-924: the check's below_requirement basis
            excluded: toExcludedSummary(catalogResult.excluded ?? []), // EBATT-924: the check's excluded set
          };
        } catch (err) {
          return { error: noteDataToolFailure('recommendProjectBatteries', err) };
        }
      },
    }),
  };
}
