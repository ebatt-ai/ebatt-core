import { describe, it, expect, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  ACKNOWLEDGED_FILES,
  FORBIDDEN_RULES,
  countServerSurfaces,
  isServerSurface,
  scanWorkerConstraints,
} from "../../../scripts/worker-constraint-guard";

// The guard must actually catch what it claims to. We scan temp fixture trees
// with scanWorkerConstraints (the same function main() uses) so the test
// exercises the real detection path without spawning a process.

const tmpDirs: string[] = [];

function makeFixtureRoot(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "worker-guard-"));
  tmpDirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

afterEach(() => {
  while (tmpDirs.length) {
    const dir = tmpDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("worker-constraint-guard", () => {
  it("forbidden rules match server-side renderToBuffer and node builtins", () => {
    const match = (s: string) => FORBIDDEN_RULES.some((r) => r.pattern.test(s));
    expect(match("import { renderToBuffer } from '@react-pdf/renderer';")).toBe(true);
    expect(match("const buf = await renderToBuffer(element);")).toBe(true);
    expect(match("import * as fs from 'fs';")).toBe(true);
    expect(match("import path from 'node:path';")).toBe(true);
    expect(match("const cp = require('child_process');")).toBe(true);
    // Allowed on Workers — must NOT match.
    expect(match("import { PDFDownloadLink } from '@react-pdf/renderer';")).toBe(false);
    expect(match("import crypto from 'node:crypto';")).toBe(false);
    expect(match("const p = somePath;")).toBe(false);
  });

  it("forbidden rules match server-side React-PDF renders and producer imports", () => {
    const match = (s: string) => FORBIDDEN_RULES.some((r) => r.pattern.test(s));
    expect(match("const blob = await pdf(el).toBlob();")).toBe(true);
    expect(match("mod.pdf(x)")).toBe(true);
    expect(match("renderToStream(doc)")).toBe(true);
    expect(match("import { renderToStream } from '@react-pdf/renderer';")).toBe(true);
    expect(match('await import("@react-pdf/renderer")')).toBe(true);
    expect(match("import { producePDFForDocType } from '@/lib/packages/producer-dispatch';")).toBe(
      true,
    );
    // Non-render uses must NOT match.
    expect(match("generatePdf(x)")).toBe(false);
    expect(match("'application/pdf'")).toBe(false);
    expect(match("report.pdf")).toBe(false);
    expect(match("import { Document } from '@react-pdf/renderer';")).toBe(false);
  });

  it("classifies the server-side surface correctly", () => {
    expect(isServerSurface("src/app/api/x/route.ts", "")).toBe(true);
    expect(isServerSurface("src/middleware.ts", "")).toBe(true);
    expect(isServerSurface("src/lib/calc/server.ts", "import 'server-only';\n")).toBe(true);
    // A client component without server-only is out of scope.
    expect(isServerSurface("src/components/Foo.tsx", "export const Foo = 1;")).toBe(false);
    // Test files never count.
    expect(isServerSurface("src/app/api/x/__tests__/route.test.ts", "")).toBe(false);
  });

  it("flags a real pdf( call in a route file, and leaves a clean route alone", () => {
    const root = makeFixtureRoot({
      "src/app/api/bad-pdf/route.ts":
        "export async function POST() { const blob = await pdf(el).toBlob(); return blob; }\n",
      "src/app/api/clean-pdf/route.ts": "export async function GET() { return new Response('ok'); }\n",
    });

    const hits = scanWorkerConstraints(root);

    expect(
      hits.some(
        (h) => h.file.endsWith("bad-pdf/route.ts") && h.rule === "react-pdf-server-pdf-call",
      ),
    ).toBe(true);
    expect(hits.some((h) => h.file.endsWith("clean-pdf/route.ts"))).toBe(false);
  });

  it("flags a dynamic @react-pdf import in a server-only module", () => {
    const root = makeFixtureRoot({
      "src/lib/x/server-module.ts":
        'import "server-only";\nexport async function load() { return import("@react-pdf/renderer"); }\n',
    });

    const hits = scanWorkerConstraints(root);

    expect(
      hits.some(
        (h) => h.file.endsWith("server-module.ts") && h.rule === "react-pdf-dynamic-import",
      ),
    ).toBe(true);
  });

  it("does not flag a client component calling pdf(", () => {
    const root = makeFixtureRoot({
      "src/components/x/Client.tsx":
        "export async function f() { return pdf(el).toBlob(); }\n",
    });

    expect(scanWorkerConstraints(root)).toEqual([]);
  });

  it("passes on the shipped tree: no Worker-constraint violations", () => {
    // Scans the real src/ tree from the repo root; fails if a server surface
    // calls pdf( / renderToStream, dynamically imports @react-pdf, or imports
    // producer-dispatch (EBATT-672, #1834).
    expect(scanWorkerConstraints(process.cwd())).toEqual([]);
  });

  it("flags a real violation in a route file (exit 1 path)", () => {
    const root = makeFixtureRoot({
      "src/app/api/clean/route.ts": "export async function GET() { return new Response('ok'); }\n",
      "src/app/api/bad/route.ts":
        "import { renderToBuffer } from '@react-pdf/renderer';\nexport async function POST() { await renderToBuffer(x); }\n",
    });

    const hits = scanWorkerConstraints(root);

    expect(hits.some((h) => h.file.endsWith("bad/route.ts"))).toBe(true);
    expect(hits.some((h) => h.file.endsWith("clean/route.ts"))).toBe(false);
  });

  it("has a fully burned-down baseline — ACKNOWLEDGED_FILES is [] (EBATT-269)", () => {
    // The expert-queue reply route was the last acknowledged violation; its
    // server-side renderToBuffer moved to the browser, so no known debt remains.
    expect(ACKNOWLEDGED_FILES).toEqual([]);
  });

  it("does not flag comment-only mentions or client-side modules (exit 0 path)", () => {
    const root = makeFixtureRoot({
      // server surface, but only a comment mentions the API → not a violation
      "src/app/api/doc/route.ts":
        "// historically this used renderToBuffer server-side; now client-side\nexport async function GET() { return new Response('ok'); }\n",
      // client component genuinely using renderToBuffer is out of scope
      "src/components/Pdf.tsx":
        "import { renderToBuffer } from '@react-pdf/renderer';\nexport const x = 1;\n",
    });

    expect(scanWorkerConstraints(root)).toEqual([]);
  });

  it("flags a forbidden import in an App Router server page.tsx", () => {
    const root = makeFixtureRoot({
      "src/app/foo/page.tsx":
        'import * as fs from "fs";\nexport default function Page() { return null; }\n',
    });

    const hits = scanWorkerConstraints(root);

    expect(
      hits.some((h) => h.file.endsWith("foo/page.tsx") && h.rule === "node-builtin-import"),
    ).toBe(true);
  });

  it("does not flag a page.tsx whose first statement is \"use client\"", () => {
    const root = makeFixtureRoot({
      "src/app/foo/page.tsx":
        '"use client";\nimport * as fs from "fs";\nexport default function Page() { return null; }\n',
    });

    expect(scanWorkerConstraints(root)).toEqual([]);
  });

  it("flags a node:path import in a root-level layout.tsx", () => {
    const root = makeFixtureRoot({
      "src/app/layout.tsx":
        'import path from "node:path";\nexport default function Layout() { return null; }\n',
    });

    const hits = scanWorkerConstraints(root);

    expect(
      hits.some((h) => h.file.endsWith("src/app/layout.tsx") && h.rule === "node-builtin-import"),
    ).toBe(true);
  });

  it("flags a renderToBuffer call in an opengraph-image.tsx metadata route", () => {
    const root = makeFixtureRoot({
      "src/app/blog/opengraph-image.tsx":
        "export default async function Image() { return renderToBuffer(x); }\n",
    });

    const hits = scanWorkerConstraints(root);

    expect(
      hits.some(
        (h) =>
          h.file.endsWith("blog/opengraph-image.tsx") &&
          h.rule === "react-pdf-server-render-call",
      ),
    ).toBe(true);
  });

  it("never treats a page.test.tsx as a server surface", () => {
    expect(isServerSurface("src/app/foo/page.test.tsx", "import fs from 'fs';")).toBe(false);
  });

  it("only exempts a \"use client\" directive that is the first statement", () => {
    const page = "src/app/x/page.tsx";
    // Directive forms that exempt the file.
    expect(isServerSurface(page, "'use client'\nexport default 1;")).toBe(false);
    expect(isServerSurface(page, '// c\n\n/* block\n */\n"use client";\nexport default 1;')).toBe(
      false,
    );
    // Not the first statement, only inside a comment, or a plain string → still a surface.
    expect(isServerSurface(page, 'import x from "y";\n"use client";\n')).toBe(true);
    // A block comment ends at its first */ — it cannot span code to a later comment.
    expect(isServerSurface(page, '/* a */\nimport fs from "fs";\n/* b */\n"use client";\n')).toBe(true);
    expect(
      isServerSurface(page, '/**\n * Server component, no "use client".\n */\nexport default function P() {}'),
    ).toBe(true);
    expect(isServerSurface(page, 'const s = "use client";\n')).toBe(true);
    expect(isServerSurface(page, '"use client" + x;\n')).toBe(true);
    expect(isServerSurface(page, "\"use client';\n")).toBe(true);
    // A `//` comment runs to end of line, so an 80-col slash banner is one
    // comment — before that fix a non-matching banner backtracked ~2^40 steps.
    const banner = "/".repeat(80);
    expect(isServerSurface(page, `${banner}\nexport default function P() {}`)).toBe(true);
    expect(isServerSurface(page, `${banner}\n"use client";\nexport default 1;`)).toBe(false);
  });

  it("covers root-level convention files and excludes error / global-error", () => {
    expect(isServerSurface("src/app/page.tsx", "")).toBe(true);
    expect(isServerSurface("src/app/sitemap.ts", "")).toBe(true);
    expect(isServerSurface("src/app/robots.ts", "")).toBe(true);
    expect(isServerSurface("src/app/error.tsx", "")).toBe(false);
    expect(isServerSurface("src/app/x/global-error.tsx", "")).toBe(false);
  });

  it("requires an exact convention basename under src/app", () => {
    expect(isServerSurface("src/app/x/PageHeader.tsx", "")).toBe(false);
    expect(isServerSurface("src/components/page.tsx", "")).toBe(false);
  });

  it("counts legacy and App Router surfaces separately", () => {
    const root = makeFixtureRoot({
      "src/app/api/x/route.ts": "export async function GET() {}\n",
      "src/app/a/page.tsx": "export default function P() { return null; }\n",
      "src/app/b/page.tsx": '"use client";\nexport default function P() { return null; }\n',
    });

    expect(countServerSurfaces(root)).toEqual({ legacy: 1, appRouter: 1 });
  });
});
