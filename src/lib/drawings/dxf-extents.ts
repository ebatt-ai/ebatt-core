// dxf-extents.ts — EBATT-803 (programme drawing-set4-fixes, PRD S4-4)
// The R12 header's model-space bounds, read back from the coordinates viewToDxf actually emits.
// An R12 DXF body is a flat stream of (group-code, value) pairs. Model-space x/y live only in groups 10/20
// (LINE start, TEXT insertion, POLYLINE VERTEX, ...) and 11/21 (LINE end, TEXT alignment point); 30/31 are z,
// 40 a text height and 50 a rotation. TEXT glyph reach is not an entity coordinate, so the header is tight to
// the coordinates (a long label's half-width is not padding; see the spec §2). Pure: no imports, no clock, no
// random; the caller's already-formatted values are read back unchanged.

/** Model-space extent of an emitted ENTITIES body. */
export interface DxfEntityBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Bounds of every group 10/20 and 11/21 value in an emitted ENTITIES body; `null` when it carries none. */
export function entityBoundsMm(entities: string): DxfEntityBounds | null {
  const lines = entities.split('\n');
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let seen = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    if (code !== '10' && code !== '11' && code !== '20' && code !== '21') continue;
    const value = Number(lines[i + 1].trim());
    if (!Number.isFinite(value)) continue;
    seen = true;
    if (code === '10' || code === '11') {
      minX = Math.min(minX, value);
      maxX = Math.max(maxX, value);
    } else {
      minY = Math.min(minY, value);
      maxY = Math.max(maxY, value);
    }
  }
  return seen ? { minX, minY, maxX, maxY } : null;
}
