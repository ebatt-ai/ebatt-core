"use client";
/**
 * DISTSWEDIT (EBATT-633): the topology's SLD as SVG, mapped one to one from sldPreviewModel. No text beyond the
 * layout's labels and no transform, so labels are never mirrored. Renders nothing for a topology that fails the
 * schema; DISTSWUI passes its last valid topology. Unmounted until DISTSWUI.
 */
import { SLD_TEST_ID, sldPreviewModel } from "@/lib/distribution/sld-preview-model";
import type { DistributionTopology } from "@/lib/distribution/topology-schema";

export const SLD_PREVIEW_FONT_MM = 14;        // (judgement J9) model mm, about 10 px at the preview scale
export const SLD_PREVIEW_PX_PER_MM = 0.75;    // (judgement J9) drawn size; the box scrolls horizontally

/** The SLD preview of `topology`, or null when it fails the schema. Keys are indices: label text repeats. */
export function DistributionSldPreview({ topology }: { topology: DistributionTopology }): React.ReactElement | null {
  const m = sldPreviewModel(topology);
  if (!m) return null;
  return (
    <div className="overflow-x-auto">
      <svg data-testid={SLD_TEST_ID.svg} role="img" aria-label="DC distribution single-line diagram" viewBox={m.viewBox}
        width={m.widthMm * SLD_PREVIEW_PX_PER_MM} height={m.heightMm * SLD_PREVIEW_PX_PER_MM}>
        {m.rects.map((r, i) => (
          <rect key={i} x={r.x} y={r.y} width={r.width} height={r.height} fill="none" stroke="currentColor" strokeWidth={r.stroke} />
        ))}
        {m.polylines.map((p, i) => (
          <polyline key={i} points={p.points} fill="none" stroke="currentColor" strokeWidth={p.stroke} />
        ))}
        {m.labels.map((l, i) => (
          <text key={i} x={l.x} y={l.y} textAnchor={l.anchor} dominantBaseline="middle" fontSize={SLD_PREVIEW_FONT_MM}
            data-testid={l.testId}>{l.text}</text>
        ))}
      </svg>
    </div>
  );
}
