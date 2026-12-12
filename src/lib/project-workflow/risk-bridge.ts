/**
 * Pure mapping functions: workflow state → risk assessment engine params.
 * EBATT-051 Sprint 5.
 *
 * Maps stored workflow requirements/sizing results to the parameter shape
 * expected by the risk assessment tool (assessDesignRisk in risk-tools.ts).
 */
import type { ProjectWorkflow } from './schemas';

/** Risk assessment input parameters extracted from workflow state. */
export interface RiskInput {
  chemistry?: string;
  systemVoltage?: number;
  capacityAh?: number;
  application?: string;
  numberOfCells?: number;
  designMargin?: number;
  roomVolume?: number;
  ieee485Result?: {
    recommendedCapacityAh?: number;
    minimumCells?: number;
    designMargin?: number;
  };
}

/** Application type mapping from project types to risk engine APPLICATIONS enum. */
const APPLICATION_MAP: Record<string, string> = {
  substation: 'substation',
  telecom: 'telecom',
  ups: 'ups',
  industrial: 'industrial',
  renewable: 'renewable',
  data_center: 'data_center',
  datacenter: 'data_center',
  solar: 'renewable',
  wind: 'renewable',
  backup: 'ups',
  emergency: 'ups',
};

/**
 * Map a project workflow to risk assessment input parameters.
 * Extracts all available context from requirements and sizing result.
 * Returns null if no usable data exists.
 */
export function mapWorkflowToRiskInput(workflow: ProjectWorkflow): RiskInput | null {
  const reqs = workflow.requirements;
  const sizing = workflow.sizingResult;

  if (!reqs && !sizing) return null;

  const chemistry = typeof reqs?.chemistry === 'string' ? reqs.chemistry : undefined;
  const systemVoltage = reqs?.systemVoltage != null ? Number(reqs.systemVoltage) : undefined;
  const capacityAh = reqs?.capacityAh != null ? Number(reqs.capacityAh) : undefined;
  const designMargin = reqs?.designMargin != null ? Number(reqs.designMargin) : undefined;

  // Map project type to risk engine application enum
  const projectType = typeof reqs?.projectType === 'string' ? reqs.projectType.toLowerCase() : '';
  const application = APPLICATION_MAP[projectType] ?? undefined;

  // Extract sizing result fields
  const recommendedCapacityAh = sizing?.recommendedCapacityAh != null
    ? Number(sizing.recommendedCapacityAh) : undefined;
  const minimumCells = sizing?.minimumCells != null
    ? Number(sizing.minimumCells) : undefined;
  const sizingDesignMargin = sizing?.designMargin != null
    ? Number(sizing.designMargin) : undefined;
  const numberOfCells = sizing?.numberOfCells != null
    ? Number(sizing.numberOfCells)
    : minimumCells;

  // Room volume from requirements
  const roomDims = reqs?.roomDimensions as Record<string, unknown> | undefined;
  let roomVolume: number | undefined;
  if (roomDims?.length != null && roomDims?.width != null && roomDims?.height != null) {
    const vol = Number(roomDims.length) * Number(roomDims.width) * Number(roomDims.height);
    if (vol > 0) roomVolume = vol;
  }

  // Need at least one usable field
  if (!chemistry && systemVoltage == null && capacityAh == null && !sizing) {
    return null;
  }

  const ieee485Result = (recommendedCapacityAh != null || minimumCells != null || sizingDesignMargin != null)
    ? { recommendedCapacityAh, minimumCells, designMargin: sizingDesignMargin }
    : undefined;

  return {
    chemistry,
    systemVoltage,
    capacityAh,
    application,
    numberOfCells,
    designMargin,
    roomVolume,
    ieee485Result,
  };
}

/**
 * Format a risk assessment result into a human-readable summary string
 * for step-result reporting via reportResult().
 */
export function formatRiskResultSummary(
  result: Record<string, unknown>,
): string {
  const overallLevel = result.overallRiskLevel as string | undefined;
  const riskScore = result.riskScore as number | undefined;
  const risks = result.risks as Array<Record<string, unknown>> | undefined;
  const complianceChecks = result.complianceChecks as Array<Record<string, unknown>> | undefined;

  const parts: string[] = [];

  if (overallLevel) {
    parts.push(`risk: ${overallLevel}`);
  }
  if (riskScore != null) {
    parts.push(`score: ${riskScore}/100`);
  }
  if (Array.isArray(risks) && risks.length > 0) {
    const critical = risks.filter(r => r.severity === 'critical').length;
    const high = risks.filter(r => r.severity === 'high').length;
    if (critical > 0) parts.push(`${critical} critical`);
    if (high > 0) parts.push(`${high} high`);
    parts.push(`${risks.length} risks identified`);
  }
  if (Array.isArray(complianceChecks) && complianceChecks.length > 0) {
    const compliant = complianceChecks.filter(c => c.status === 'compliant').length;
    parts.push(`${compliant}/${complianceChecks.length} compliant`);
  }

  return parts.length > 0 ? parts.join(', ') : 'Risk assessment completed';
}
