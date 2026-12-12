/**
 * One adr/ADR-NNN-*.md body as sanitised HTML (EBATT-578). Pure: no fs. Used by
 * scripts/generate-adr-content.ts. Pipeline (devDependencies only): remark-parse → remark-gfm →
 * failOnRawHtml → remark-rehype → rehype-slug → rewriteLinks (spec D5) → scopeHeaderCells →
 * rehype-sanitize (GitHub default schema) → rehype-stringify.
 *
 * failOnRawHtml fails loud on raw HTML with ONE named exemption (APPENDIX-CORRECTIONS-2026-10-03
 * §6b): an mdast `html` node whose whole value is a single HTML comment (SINGLE_COMMENT) is removed
 * and its file line reported. A <div>, <script> or <img>, or a comment sharing its line with other
 * markup, still throws. Do not widen this. Comment text is never rendered, emitted or logged.
 */
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeSlug from "rehype-slug";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { AdrParseError } from "./adr-records";

/** Exactly one comment: opens the value, closes it, and has no `-->` in between. */
export const SINGLE_COMMENT = /^<!--(?:(?!-->)[\s\S])*-->$/;

export interface RenderedAdrBody {
  html: string;
  /** File line at which each removed HTML comment opens, ascending. */
  commentLines: number[];
}

/** Minimal mdast/hast shapes (@types/mdast and @types/hast are transitive only). */
interface MdNode { type: string; value?: string; children?: MdNode[]; position?: { start: { line: number } } }
interface HNode { type: string; tagName?: string; properties?: Record<string, unknown>; children?: HNode[] }

const KEEP_HREF = /^(https?:|mailto:)/i;
const SIBLING_RECORD = /^(ADR-\d{3}-[a-z0-9-]+)\.md(?:#(.*))?$/;
/** rehype-sanitize's clobber prefix for ids (hast-util-sanitize default schema). */
const ID_PREFIX = "user-content-";

/** Throws on raw HTML, except that a node which is exactly one comment is removed and recorded. */
function failOnRawHtml(file: string, node: MdNode, commentLines: number[]): void {
  if (!node.children) return;
  node.children = node.children.filter((child) => {
    if (child.type !== "html") return true;
    const line = child.position?.start.line;
    if (line === undefined || !SINGLE_COMMENT.test(child.value ?? "")) {
      throw new AdrParseError(file, `raw HTML at line ${line ?? "?"}`);
    }
    commentLines.push(line);
    return false;
  });
  for (const child of node.children) failOnRawHtml(file, child, commentLines);
}

function collectIds(node: HNode, ids: Set<string>): Set<string> {
  const id = node.properties?.id;
  if (typeof id === "string") ids.add(id);
  for (const child of node.children ?? []) collectIds(child, ids);
  return ids;
}

/** D5: the new href, or null to unwrap the link (keep its text, drop the anchor). */
function rewriteHref(href: string, ids: ReadonlySet<string>, rendered: ReadonlySet<string>): string | null {
  if (KEEP_HREF.test(href)) return href;
  if (href.startsWith("#")) return ids.has(href.slice(1)) ? `#${ID_PREFIX}${href.slice(1)}` : null;
  const sibling = SIBLING_RECORD.exec(href);
  if (sibling && rendered.has(sibling[1])) {
    return `/methodology/adr/${sibling[1]}${sibling[2] ? `#${ID_PREFIX}${sibling[2]}` : ""}`;
  }
  return null;
}

function rewriteLinks(node: HNode, ids: ReadonlySet<string>, rendered: ReadonlySet<string>): void {
  if (!node.children) return;
  node.children = node.children.flatMap((child) => {
    if (child.type !== "element" || child.tagName !== "a") return [child];
    const href = rewriteHref(String(child.properties?.href ?? ""), ids, rendered);
    if (href === null) return child.children ?? [];
    child.properties = { ...child.properties, href };
    return [child];
  });
  for (const child of node.children) rewriteLinks(child, ids, rendered);
}

/** mdast-util-to-hast emits no scope on header cells (spec §2.4): add scope="col" under <thead>. */
function scopeHeaderCells(node: HNode, inThead = false): void {
  const below = inThead || (node.type === "element" && node.tagName === "thead");
  if (below && node.type === "element" && node.tagName === "th") node.properties = { ...node.properties, scope: "col" };
  for (const child of node.children ?? []) scopeHeaderCells(child, below);
}

/** One record's body. The H1 is blanked, not removed, so mdast lines stay file lines (D17). */
export function renderAdrBody(file: string, markdown: string, rendered: ReadonlySet<string>): RenderedAdrBody {
  const lines = markdown.split("\n");
  const h1 = lines.findIndex((line) => line.startsWith("# "));
  if (h1 === -1) throw new AdrParseError(file, "no H1 line");
  lines[h1] = "";
  const commentLines: number[] = [];
  const html = String(
    unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(() => (tree): void => failOnRawHtml(file, tree as MdNode, commentLines))
      .use(remarkRehype)
      .use(rehypeSlug)
      .use(() => (tree): void => rewriteLinks(tree as HNode, collectIds(tree as HNode, new Set<string>()), rendered))
      .use(() => (tree): void => scopeHeaderCells(tree as HNode))
      .use(rehypeSanitize)
      .use(rehypeStringify)
      .processSync(lines.join("\n")),
  );
  return { html, commentLines: commentLines.sort((a, b) => a - b) };
}
