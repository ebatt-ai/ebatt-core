/**
 * EBATT-754 (DL-1, OD-1): guard against new string literals Helvetica (WinAnsi) cannot print.
 *
 * Literals are read through the TypeScript parser, never line by line, so comments are not read:
 * the drawing code carries arrows and minus signs in comments that never reach the PDF (SPEC §2).
 *
 * - **Routed** files print through `toWinAnsiText`, so a character `WINANSI_SUBSTITUTES` maps is
 *   allowed there (the stored profile names keep U+2033 and are mapped at render).
 * - **Strict** files print without it (the calculator SLD report, and the watermark and signature
 *   block's own `Text`s on the drawing sheet), so every literal character must be WinAnsi.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { isWinAnsiCodePoint, WINANSI_SUBSTITUTES } from '@/lib/drawings/winansi-text';

interface Finding { file: string; line: number; codePoint: string }
type Mode = 'routed' | 'strict';

/** Non-WinAnsi characters in string literals, template pieces and JSX text. `routed` files print through
 *  toWinAnsiText, so a mapped character is allowed there; `strict` files print without it. */
function nonWinAnsiLiterals(file: string, source: string, mode: Mode): Finding[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const out: Finding[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
      || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) {
      for (const ch of node.text) {
        const cp = ch.codePointAt(0) as number;
        if (isWinAnsiCodePoint(cp) || (mode === 'routed' && ch in WINANSI_SUBSTITUTES)) continue;
        out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, '0')}` });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

const ROOT = process.cwd();
const SCANNED_DIRS = ['src/lib/drawings', 'src/components/pdf/drawing'];
const ROUTED_NAMED = [
  'src/lib/calculations/shared/equipment-rack-profiles.ts',
  'src/lib/distribution/topology-bom.ts',
  'src/lib/distribution/topology-schema.ts',
  'src/lib/batteries/review-caveat.ts',
];
const STRICT = [
  'src/lib/drawings/sld-symbols.ts',
  'src/lib/drawings/sld-layout.ts',
  'src/lib/pdf/watermark.tsx',
  'src/components/pdf/SignatureBlock.tsx',
];
const PROFILES_FILE = 'src/lib/calculations/shared/equipment-rack-profiles.ts';
/** Measured at 4c7d06f4f: 24 routed files (25 with this sprint's winansi-text.ts); the floor keeps the
 *  scan from passing on a shrunk scope. */
const MIN_ROUTED_FILES = 20;

/** Every .ts/.tsx file under `dir` (repo-relative), `__tests__/` excluded. */
function walk(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .map((p) => `${dir}/${p}`)
    .filter((p) => /\.tsx?$/.test(p) && !p.includes('/__tests__/'))
    .sort();
}

function routedFiles(): string[] {
  return [...SCANNED_DIRS.flatMap(walk).filter((f) => !STRICT.includes(f)), ...ROUTED_NAMED];
}

function scan(files: string[], mode: Mode): Finding[] {
  return files.flatMap((f) => nonWinAnsiLiterals(f, readFileSync(join(ROOT, f), 'utf8'), mode));
}

const show = (fs: Finding[]): string => fs.map((f) => `${f.file}:${f.line} ${f.codePoint}`).join('\n');

describe('WinAnsi literal guard (EBATT-754)', () => {
  it('G1: should report literals, template pieces and JSX text but never comments', () => {
    const src = [
      "const a = 'x⋮y';",                     // line 1: string literal
      'const b = `${a} ⋮ ${a} z`;',           // line 2: template middle
      'const c = <Text>⋮</Text>;',            // line 3: JSX text
      '// ⋮ in a line comment',               // line 4
      '/* ⋮ in a block comment */',           // line 5
    ].join('\n');
    const found = nonWinAnsiLiterals('inline.tsx', src, 'strict');
    expect(found.map((f) => [f.line, f.codePoint])).toEqual([[1, 'U+22EE'], [2, 'U+22EE'], [3, 'U+22EE']]);
  });

  it('G2: should allow a mapped character in routed mode and report it in strict mode', () => {
    const src = "export const n = '19″ cabinet';";
    expect(nonWinAnsiLiterals('inline.ts', src, 'routed')).toEqual([]);
    expect(nonWinAnsiLiterals('inline.ts', src, 'strict'))
      .toEqual([{ file: 'inline.ts', line: 1, codePoint: 'U+2033' }]);
  });

  it('G3: should find no unprintable literal in the routed and strict drawing scopes', () => {
    for (const f of [...ROUTED_NAMED, ...STRICT]) expect(existsSync(join(ROOT, f)), f).toBe(true);
    const findings = [...scan(routedFiles(), 'routed'), ...scan(STRICT, 'strict')];
    expect(findings, show(findings)).toEqual([]);
  });

  it('G4: should read at least 20 routed files, the stored profile names among them', () => {
    const files = routedFiles();
    expect(files.length).toBeGreaterThanOrEqual(MIN_ROUTED_FILES);
    expect(files).toContain(PROFILES_FILE);
    expect(scan([PROFILES_FILE], 'routed')).toEqual([]);
    const strict = scan([PROFILES_FILE], 'strict');
    expect(strict.map((f) => [f.line, f.codePoint])).toEqual([[25, 'U+2033'], [28, 'U+2033'], [31, 'U+2033']]);
  });
});
