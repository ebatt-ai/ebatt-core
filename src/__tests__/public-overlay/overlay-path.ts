import * as fs from "node:fs";
import * as path from "node:path";

/**
 * EBATT-916 §4.10: one base directory for every public-overlay test.
 *
 * The overlay lives at `public-overlay/` in the private tree and at the root
 * after the operator export. Resolving once means the same test checks the
 * real public files in both trees.
 */
const REPO_ROOT = path.resolve(__dirname, "../../..");

export const OVERLAY = fs.existsSync(path.join(REPO_ROOT, "public-overlay"))
  ? path.join(REPO_ROOT, "public-overlay")
  : REPO_ROOT;
