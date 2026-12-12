import type { WorkflowStage } from '@/lib/project-context/types';
import type { DocTypeV2 } from '@/lib/doc-register/types';

/**
 * The six engineer-phases (E1–E6) shown on the project stage rail, in display
 * order. The display order intentionally reorders the numeric 10-stage model so
 * that E4 Mechanical (stage 9) precedes E5 RFQ (stages 7–8) — an engineer lays
 * out the room before pricing it (spec §2).
 */
export type EngineerPhase = 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6';

export const PHASE_ORDER: readonly EngineerPhase[] = [
  'E1',
  'E2',
  'E3',
  'E4',
  'E5',
  'E6',
] as const;

export interface PhaseMeta {
  key: EngineerPhase;
  /** Human-facing phase name, e.g. "Electrical". */
  label: string;
  /** Stages from the 10-stage model that roll up into this phase (spec §2). */
  stages: readonly WorkflowStage[];
  /** DocTypes surfaced as this phase's artifact slots (grouped in Sprint 4). */
  docTypes: readonly DocTypeV2[];
  primaryAction: { label: string; href: (projectId: string) => string };
}

/**
 * The id of the project page's Assemble button (AssemblePackageButton) and the URL fragment
 * that opens its dialog (EBATT-551, PRD D4). Plain data in this module, which has only type
 * imports, so server importers of PHASE_META (stage-backfill.ts) never import a client component.
 */
export const ASSEMBLE_PACKAGE_ANCHOR = 'assemble-project-package';

/** The project page with the Assemble dialog open: the target of every Assemble deep link. */
export function assemblePackageHref(projectId: string): string {
  return `/projects/${encodeURIComponent(projectId)}#${ASSEMBLE_PACKAGE_ANCHOR}`;
}

/**
 * The E1–E6 phase model. `stages` partitions all ten `WorkflowStage` values
 * exactly once ({1,2}∪{3,4}∪{5,6}∪{9}∪{7,8}∪{10}); each `docTypes` array is a
 * verified subset of `DOC_TYPES_V2`; each `primaryAction.href` targets a route
 * verified present, carrying `?projectId=` so the ProjectContextProvider
 * activates the project on arrival (spec §4). E6 targets the project page's own
 * Assemble action (EBATT-551); the page activates its project from the route, so it
 * carries no `?projectId=`.
 */
export const PHASE_META: Record<EngineerPhase, PhaseMeta> = {
  E1: {
    key: 'E1',
    label: 'Requirements',
    stages: [1, 2],
    // EBATT-539 (PRD D3): specifications — every Assistant upload made from the
    // project — and customer requirement documents.
    docTypes: ['SPECIFICATION', 'CUSTOMER_REQUIREMENTS'],
    primaryAction: {
      label: 'Open assistant',
      href: (projectId: string) => `/ai-assistant?projectId=${projectId}`,
    },
  },
  E2: {
    key: 'E2',
    label: 'Electrical',
    stages: [3, 4],
    docTypes: ['IEEE485', 'H2VENT'],
    primaryAction: {
      label: 'Open sizing calculator',
      href: (projectId: string) =>
        `/tools/ieee-485-battery-sizing?projectId=${projectId}`,
    },
  },
  E3: {
    key: 'E3',
    label: 'Selection',
    stages: [5, 6],
    docTypes: ['EXPERT_ADVICE'],
    primaryAction: {
      label: 'Select battery',
      href: (projectId: string) => `/battery-search?projectId=${projectId}`,
    },
  },
  E4: {
    key: 'E4',
    label: 'Mechanical',
    stages: [9],
    docTypes: ['FLOOR', 'ELEVATION_2D', 'FLOOR3D', 'SLD'],
    primaryAction: {
      label: 'Open Design Studio',
      href: (projectId: string) => `/design-studio?projectId=${projectId}`,
    },
  },
  E5: {
    key: 'E5',
    label: 'RFQ',
    stages: [7, 8],
    docTypes: ['QUOTE_RFQ', 'QUOTE_RESPONSE', 'VENDOR_CLARIFICATION'],
    primaryAction: {
      label: 'Create RFQ',
      href: (projectId: string) => `/quotes/new?projectId=${projectId}`,
    },
  },
  E6: {
    key: 'E6',
    label: 'Package',
    stages: [10],
    // EBATT-547 (D6): the assembled project package is filed under E6.
    docTypes: ['CERT485', 'CERT50272', 'INSTALL', 'MAINT', 'SDS', 'HYBRID', 'PO', 'PROJECT_PACKAGE'],
    // EBATT-551 (D4): opens the project page's Assemble dialog. The compile deep link
    // (/ai-assistant?…&intent=design-package) is withdrawn with compileDesignPackage.
    primaryAction: { label: 'Assemble package', href: assemblePackageHref },
  },
};
