// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import DrawingsCard from "../DrawingsCard";
import type { DrawingSetRef } from "@/lib/project-context/types";

const PROJECT_ID = "proj-322-xyz";
const CTA_HREF = `/design-studio?projectId=${encodeURIComponent(PROJECT_ID)}&panel=drawings`;

/**
 * Minimal DrawingSetRef fixture — `generatedAt`/`inputsHash` are required by the
 * type; give them fixed literals (deterministic: no time, no random data).
 */
function makeDrawingSet(overrides: Partial<DrawingSetRef>): DrawingSetRef {
  return {
    floorDocId: null,
    elevationDocId: null,
    floor3dDocId: null,
    generatedAt: "2026-07-17T00:00:00Z",
    inputsHash: "hash-fixed",
    ...overrides,
  };
}

afterEach(cleanup);

describe("DrawingsCard", () => {
  it("renders two muted rows + CTA, no 3D row and no Preview links when drawingSet is null", () => {
    const { container, queryByText } = render(
      <DrawingsCard projectId={PROJECT_ID} drawingSet={null} />,
    );
    const empties = container.querySelectorAll('[data-empty="true"]');
    expect(empties).toHaveLength(2);
    expect(queryByText("3D Snapshot")).toBeNull();
    empties.forEach((el) => expect(el.textContent).toBe("Not generated"));
    expect(
      container.querySelectorAll('[data-testid^="drawing-preview-"]'),
    ).toHaveLength(0);
    const cta = container.querySelector(
      '[data-testid="drawings-generate-cta"]',
    );
    expect(cta?.getAttribute("href")).toBe(CTA_HREF);
  });

  it("makes only Layout Plan a Preview link when only floorDocId is set", () => {
    const { container, queryByText } = render(
      <DrawingsCard
        projectId={PROJECT_ID}
        drawingSet={makeDrawingSet({ floorDocId: "doc-floor-1" })}
      />,
    );
    const floor = container.querySelector(
      '[data-testid="drawing-preview-floorDocId"]',
    );
    expect(floor?.getAttribute("href")).toBe(
      `/api/v1/doc-register/doc-floor-1/download?projectId=${PROJECT_ID}`,
    );
    // Elevations renders the muted "Not generated" state; the empty 3D slot is not listed (EBATT-758).
    expect(
      container.querySelector('[data-testid="drawing-preview-elevationDocId"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="drawing-preview-floor3dDocId"]'),
    ).toBeNull();
    expect(container.querySelectorAll('[data-empty="true"]')).toHaveLength(1);
    expect(queryByText("3D Snapshot")).toBeNull();
  });

  it("lists no 3D row when floor3dDocId is an empty string", () => {
    const { container, queryByText } = render(
      <DrawingsCard
        projectId={PROJECT_ID}
        drawingSet={makeDrawingSet({
          floorDocId: "doc-floor-1",
          elevationDocId: "doc-elev-2",
          floor3dDocId: "",
        })}
      />,
    );
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(queryByText("3D Snapshot")).toBeNull();
    expect(container.querySelectorAll('[data-empty="true"]')).toHaveLength(0);
  });

  it("renders three Preview links with correct hrefs when all three ids present", () => {
    const { container } = render(
      <DrawingsCard
        projectId={PROJECT_ID}
        drawingSet={makeDrawingSet({
          floorDocId: "doc-floor-1",
          elevationDocId: "doc-elev-2",
          floor3dDocId: "doc-3d-3",
        })}
      />,
    );
    expect(
      container
        .querySelector('[data-testid="drawing-preview-floorDocId"]')
        ?.getAttribute("href"),
    ).toBe(`/api/v1/doc-register/doc-floor-1/download?projectId=${PROJECT_ID}`);
    expect(
      container
        .querySelector('[data-testid="drawing-preview-elevationDocId"]')
        ?.getAttribute("href"),
    ).toBe(`/api/v1/doc-register/doc-elev-2/download?projectId=${PROJECT_ID}`);
    expect(
      container
        .querySelector('[data-testid="drawing-preview-floor3dDocId"]')
        ?.getAttribute("href"),
    ).toBe(`/api/v1/doc-register/doc-3d-3/download?projectId=${PROJECT_ID}`);
    expect(container.querySelectorAll('[data-empty="true"]')).toHaveLength(0);
  });

  it("always links the CTA to the project's studio drawings panel", () => {
    const nullCase = render(
      <DrawingsCard projectId={PROJECT_ID} drawingSet={null} />,
    );
    expect(
      nullCase.container
        .querySelector('[data-testid="drawings-generate-cta"]')
        ?.getAttribute("href"),
    ).toBe(CTA_HREF);
    cleanup();

    const fullCase = render(
      <DrawingsCard
        projectId={PROJECT_ID}
        drawingSet={makeDrawingSet({
          floorDocId: "doc-floor-1",
          elevationDocId: "doc-elev-2",
          floor3dDocId: "doc-3d-3",
        })}
      />,
    );
    expect(
      fullCase.container
        .querySelector('[data-testid="drawings-generate-cta"]')
        ?.getAttribute("href"),
    ).toBe(CTA_HREF);
  });
});
