/**
 * vent-port-labels.ts — EBATT-818 (L(b)). The single source for the port flow figures, the screen
 * labels, the same-wall separation warning, the inlet/outlet pairing and the seed value equality;
 * pure: no React, no I/O, no Date.now()/Math.random(), so every figure is a rounded function of the
 * stored numbers and the drawings stay deterministic.
 */
import type { VentilationPort } from "@/lib/h2-visualization/types";
import { portTag } from "@/lib/3d/vent-port-geometry";

/** Free opening area per m³/h of ventilation flow (cm²): 28·Q — Hoppecke §5.2.1.2; AS 2676 cl. 3.3.4.2
 *  states A = 100·qv agrees within 1 %. */
export const NATURAL_APERTURE_FACTOR_CM2_PER_M3H = 28;
/** Same-wall inlet/outlet separation the warning checks (m). Owner ruling 2026-11-23. */
export const MIN_SAME_WALL_SEPARATION_M = 2;

export type PortFlow = { kind: "fan"; volumeM3h: number } | { kind: "natural"; apertureCm2: number };

/** The stored VentilationDesignResult's corrected flow (m³/h), or null. The stored value is
 *  z.unknown() (schemas.ts:306); a shape mismatch yields null — never an invented number. */
export function ventilationFlowM3h(value: unknown): number | null {
  if (typeof value !== "object" || value === null) return null;
  const flow = (value as { correctedVentilationFlow?: unknown }).correctedVentilationFlow;
  return typeof flow === "number" && Number.isFinite(flow) && flow > 0 ? flow : null;
}

/** The flow one port carries. Fan ports of one type share Q; every natural port needs the full 28·Q.
 *  Unspecified airflow or unknown Q ⇒ null. */
export function portFlow(
  port: Pick<VentilationPort, "type" | "airflow">,
  allPorts: readonly Pick<VentilationPort, "type" | "airflow">[],
  q: number | null,
): PortFlow | null {
  if (port.airflow === undefined || q === null) return null;
  if (port.airflow === "natural") {
    return { kind: "natural", apertureCm2: Math.round(NATURAL_APERTURE_FACTOR_CM2_PER_M3H * q) };
  }
  const fans = allPorts.filter((p) => p.airflow === "fan" && p.type === port.type).length;
  return fans === 0 ? null : { kind: "fan", volumeM3h: Math.round(q / fans) };
}

/** Screen label per port, aligned by index; null where there is nothing to say. */
export function ventPortLabels(
  ports: readonly Pick<VentilationPort, "type" | "airflow">[],
  q: number | null,
): (string | null)[] {
  return ports.map((p) => {
    const flow = portFlow(p, ports, q);
    if (flow === null) return null;
    return flow.kind === "fan"
      ? `Forced ${flow.volumeM3h} m³/h`
      : `A ≥ 28·Q = ${flow.apertureCm2} cm²`;
  });
}

/** ASCII form for the GA plan: R12 DXF TEXT is raw bytes, so the drawing never carries ³ or ≥. */
export function ventPortDrawingText(
  port: Pick<VentilationPort, "type" | "airflow">,
  allPorts: readonly Pick<VentilationPort, "type" | "airflow">[],
  q: number | null,
): string | null {
  const flow = portFlow(port, allPorts, q);
  if (flow === null) return null;
  return flow.kind === "fan" ? `fan ${flow.volumeM3h}m3/h` : `natural A>=28Q ${flow.apertureCm2}cm2`;
}

/** |offsetA − offsetB| when both ports are on the same wall; null otherwise (same-wall rule only). */
export function sameWallSeparationM(a: VentilationPort, b: VentilationPort): number | null {
  return a.wall === b.wall ? Math.abs(a.offset - b.offset) : null;
}

/** One sentence per same-wall inlet/outlet pair closer than 2 m. */
export function ventSeparationWarnings(ports: readonly VentilationPort[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < ports.length; i += 1) {
    for (let j = i + 1; j < ports.length; j += 1) {
      const a = ports[i];
      const b = ports[j];
      if (a.type === b.type) continue;
      const d = sameWallSeparationM(a, b);
      if (d === null || d >= MIN_SAME_WALL_SEPARATION_M) continue;
      out.push(
        `${portTag(i)} and ${portTag(j)} on the ${a.wall} wall are ${d.toFixed(2)} m apart; ` +
          `openings on the same wall should be at least ${MIN_SAME_WALL_SEPARATION_M} m apart ` +
          `(Hoppecke installation instructions §5.2.1.2).`,
      );
    }
  }
  return out;
}

export interface VentDimensionPair { inletIndex: number; outletIndex: number; distance: number }

/** One pair per inlet: its nearest outlet by the caller's point distance (ties: lower outlet index).
 *  `distance` is in the point getter's units (Stage: metres; the GA plan: mm). */
export function ventDimensionPairs<P extends Pick<VentilationPort, "type">>(
  ports: readonly P[],
  pointOf: (p: P) => { x: number; y: number },
): VentDimensionPair[] {
  const outletIndices = ports.map((p, i) => ({ p, i })).filter(({ p }) => p.type === "outlet").map(({ i }) => i);
  const pairs: VentDimensionPair[] = [];
  ports.forEach((inlet, i) => {
    if (inlet.type !== "inlet" || outletIndices.length === 0) return;
    const a = pointOf(inlet);
    let best: VentDimensionPair | null = null;
    for (const j of outletIndices) {
      const b = pointOf(ports[j]);
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (best === null || distance < best.distance) best = { inletIndex: i, outletIndex: j, distance };
    }
    if (best !== null) pairs.push(best);
  });
  return pairs;
}

/** EBATT-813 (D1), moved here (amendment 4): value equality for the default seed, so a re-render
 *  does not restart the seed effect. */
export function sameVentPorts(a: readonly VentilationPort[], b: readonly VentilationPort[]): boolean {
  return a.length === b.length && a.every((p, i) =>
    p.id === b[i].id && p.wall === b[i].wall && p.offset === b[i].offset &&
    p.type === b[i].type && p.heightM === b[i].heightM && p.airflow === b[i].airflow);
}
