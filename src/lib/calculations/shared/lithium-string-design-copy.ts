import type { LfpStringDesign } from "./lithium-sizing-types";

/** One sentence for every surface; never null, so the block always explains itself. */
export function stringDesignAdvisory(design: LfpStringDesign): string {
  const anyChecked = design.checks.some((check) => check.status !== "not-checked");
  if (!anyChecked) {
    return "Advisory: no cell limits entered; the string check is not checked.";
  }
  if (design.recommendedCells === null) {
    return "Advisory: no cell count fits every entered limit; the rated Ah is unchanged.";
  }
  return (
    `Advisory: ${design.recommendedCells} cells in series fits every entered limit; ` +
    "the rated Ah is unchanged."
  );
}
