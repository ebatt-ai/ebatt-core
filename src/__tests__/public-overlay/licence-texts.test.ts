import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { OVERLAY } from "./overlay-path";

const REPO_ROOT = resolve(__dirname, "../../..");

const AGPL_SHA256 =
  "0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0";
const GPL_SHA256 =
  "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986";
const CENTAUR_SHA256 =
  "9c582ec60c9ab0348f157105efbe67e89700c2038ca349e50166570371eed587";

const sha256 = (file: string): string =>
  createHash("sha256").update(readFileSync(join(OVERLAY, file))).digest("hex");

const text = (file: string): string => readFileSync(join(OVERLAY, file), "utf8");

describe("EBATT-916 public overlay licence texts", () => {
  it("ships all four licence files, non-empty and newline-terminated", () => {
    const files = [
      "LICENSE",
      "LICENSES/AGPL-3.0.txt",
      "LICENSES/GPL-3.0.txt",
      "LICENSES/BSD-3-Clause-CENTAUR.txt",
    ];

    for (const file of files) {
      const bytes = readFileSync(join(OVERLAY, file));
      expect(bytes.length, `${file} is non-empty`).toBeGreaterThan(0);
      expect(bytes[bytes.length - 1], `${file} ends with a newline`).toBe(0x0a);
    }
  });

  it("LICENSE is the canonical AGPL-3.0 text", () => {
    expect(sha256("LICENSE")).toBe(AGPL_SHA256);

    const licence = text("LICENSE");
    expect(licence).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    expect(licence).toContain("Version 3, 19 November 2007");
    expect(licence).toContain("END OF TERMS AND CONDITIONS");
  });

  it("LICENSES/AGPL-3.0.txt is byte-identical to LICENSE", () => {
    expect(readFileSync(join(OVERLAY, "LICENSES/AGPL-3.0.txt"))).toEqual(
      readFileSync(join(OVERLAY, "LICENSE")),
    );
  });

  it("LICENSES/GPL-3.0.txt is the canonical GPL-3.0 text", () => {
    expect(sha256("LICENSES/GPL-3.0.txt")).toBe(GPL_SHA256);

    const gpl = text("LICENSES/GPL-3.0.txt");
    expect(gpl).toContain("GNU GENERAL PUBLIC LICENSE");
    expect(gpl).toContain("Version 3, 29 June 2007");
    expect(gpl).toContain("END OF TERMS AND CONDITIONS");
  });

  it("LICENSES/BSD-3-Clause-CENTAUR.txt is the committed CENTAUR text", () => {
    expect(sha256("LICENSES/BSD-3-Clause-CENTAUR.txt")).toBe(CENTAUR_SHA256);

    const bsd = text("LICENSES/BSD-3-Clause-CENTAUR.txt");
    expect(bsd).toContain("BSD 3-Clause License");
    expect(bsd).toContain("Copyright (c) 2017, Julius Susanto");
  });

  it("package.json declares the AGPL licence and keeps private", () => {
    const pkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "package.json"), "utf8"),
    ) as { license?: string; private?: boolean };

    expect(pkg.license).toBe("AGPL-3.0-or-later");
    expect(pkg.private).toBe(true);
  });
});
