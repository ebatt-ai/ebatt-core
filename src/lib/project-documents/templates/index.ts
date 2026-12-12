/**
 * Project template registry (EBATT-052 Sprint 3).
 * Provides typed template data for 5 project types and lookup functions.
 */
import type { ProjectType } from '../types';
import { substationTemplate } from './substation';
import { dataCenterTemplate } from './data-center';
import { telecomUpsTemplate } from './telecom-ups';
import { renewableTemplate } from './renewable';
import { generalTemplate } from './general';

/** Template metadata returned by the registry. */
export interface ProjectTemplateData {
  templateType: ProjectType;
  templateName: string;
  description: string;
  recommendedFor: string;
  defaults: Record<string, unknown>;
  editableFields: string[];
}

/** Template summary for listing (without full defaults). */
export interface ProjectTemplateSummary {
  templateType: ProjectType;
  templateName: string;
  description: string;
  recommendedFor: string;
}

const TEMPLATE_REGISTRY: Record<ProjectType, ProjectTemplateData> = {
  substation: substationTemplate,
  data_center: dataCenterTemplate,
  telecom_ups: telecomUpsTemplate,
  renewable: renewableTemplate,
  general: generalTemplate,
};

/** Get a template by project type. Returns the general template for unknown types. */
export function getTemplateByType(type: ProjectType): ProjectTemplateData {
  return TEMPLATE_REGISTRY[type] ?? TEMPLATE_REGISTRY.general;
}

/** Get all templates with full data. */
export function getAllTemplates(): ProjectTemplateData[] {
  return Object.values(TEMPLATE_REGISTRY);
}

/** Get template summaries (without defaults) for listing. */
export function getTemplateSummaries(): ProjectTemplateSummary[] {
  return getAllTemplates().map(({ templateType, templateName, description, recommendedFor }) => ({
    templateType,
    templateName,
    description,
    recommendedFor,
  }));
}

/**
 * Classify a project description to a template type using keyword matching.
 * Returns the best-matching ProjectType, defaulting to 'general'.
 */
export function classifyProjectType(description: string): ProjectType {
  const lower = description.toLowerCase();

  const KEYWORDS: Record<ProjectType, string[]> = {
    substation: [
      'substation', 'switchgear', 'breaker', 'protection relay',
      'transmission', 'distribution', 'utility', '125v', '125 v',
      '250v', '250 v', 'scada', 'circuit breaker',
    ],
    data_center: [
      'data center', 'data centre', 'datacenter', 'datacentre',
      'server room', 'colocation', 'colo', 'tier ',
      'rack', 'ups redundancy', 'it load',
    ],
    telecom_ups: [
      'telecom', 'cell tower', 'cell site', 'central office',
      'bts', 'base station', 'network node', 'ups',
      'rectifier', 'telecomm',
    ],
    renewable: [
      'solar', 'wind', 'renewable', 'photovoltaic', 'pv ',
      'microgrid', 'off-grid', 'offgrid', 'energy storage',
      'ess', 'bess', 'cycling', 'inverter',
    ],
    general: [],
  };

  let bestType: ProjectType = 'general';
  let bestScore = 0;

  for (const [type, keywords] of Object.entries(KEYWORDS) as [ProjectType, string[]][]) {
    if (type === 'general') continue;
    const score = keywords.filter((kw) => lower.includes(kw)).length;
    if (score > bestScore) {
      bestScore = score;
      bestType = type;
    }
  }

  return bestType;
}
