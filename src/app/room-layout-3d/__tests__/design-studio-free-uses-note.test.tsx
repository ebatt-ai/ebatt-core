// @vitest-environment jsdom
/**
 * EBATT-386 Sprint 3 — the Design Studio's anonymous free-layout note and the
 * error-box sign-in link (plan §Phase 6, cases 13–17).
 *
 * Mock boundary cloned from client-backcompat.test.tsx (the studio's heavy
 * hooks + the WebGL canvas are stubbed so the component mounts deterministically
 * in jsdom). `useAdminAuth` and `useLayoutGeneration` are mocked per-test via
 * mutable holders, because vi.mock is hoisted above the test bodies.
 */
import { describe, it, expect, vi, afterEach, beforeEach, type Mock } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

/** Mutable mock state — reassigned per test, read lazily by the factories. */
let authResult: { state: string; user: unknown; isAdmin: boolean };
let generationResult: Record<string, unknown>;

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(),
  }),
  useActiveProject: () => null,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));

vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => authResult,
}));

vi.mock("../useLayoutGeneration", () => ({
  useLayoutGeneration: () => generationResult,
}));

vi.mock("../use3DHydration", () => ({ use3DHydration: () => {} }));
vi.mock("@/components/3d/BatterySceneCanvas", () => ({ default: () => null }));
vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));

import RoomLayout3DClient from "../RoomLayout3DClient";
import { ANON_CALC_FREE_USES_BY_SCOPE } from "@/lib/quota/anon-calc-quota";
import { IN_CABINET_NOMINAL_V_ERROR } from "../equipment-mode";

/** The EBATT-255 back-compat shape: exactly the 7 keys the older mock returns. */
function backCompatGeneration(): Record<string, unknown> {
  return {
    result: null,
    selectedIndex: 0,
    loading: false,
    error: null,
    handleGenerate: vi.fn(),
    handleResyncTopology: vi.fn(),
    handleCandidateSwitch: vi.fn(),
  };
}

const ANON = { state: "unauthenticated", user: null, isAdmin: false };
const SIGNED_IN = {
  state: "forbidden", // authenticated, non-admin — the common signed-in visitor
  user: { id: "u-1", email: "a@b.co", role: "user" },
  isAdmin: false,
};

beforeEach(() => {
  authResult = { ...ANON };
  generationResult = backCompatGeneration();
});

afterEach(cleanup);

describe("Design Studio anon free-layout note (EBATT-386 Sprint 3)", () => {
  it("case 13: a signed-out visitor sees the pre-click allowance from the server constant", () => {
    render(<RoomLayout3DClient />);

    expect(
      screen.getByText(`Free for ${ANON_CALC_FREE_USES_BY_SCOPE.spatial} layouts.`),
    ).toBeInTheDocument();
  });

  it("case 14: a signed-in visitor sees no free-layout note at all", () => {
    authResult = { ...SIGNED_IN };
    const { container } = render(<RoomLayout3DClient />);

    expect(container.textContent).not.toContain("free layouts");
    expect(container.textContent).not.toContain("Free for");
  });

  it("case 15: once the server reports a live allowance, the note shows what is left", () => {
    generationResult = { ...backCompatGeneration(), anonQuota: { limit: 3, remaining: 1 } };
    const { container } = render(<RoomLayout3DClient />);

    expect(
      screen.getByText("1 of 3 free layouts left. Sign in for unlimited."),
    ).toBeInTheDocument();
    expect(container.textContent).not.toContain("Free for 3 layouts.");
  });

  it("case 16: an error carrying a CTA renders a link to /auth/login beside it", () => {
    generationResult = {
      ...backCompatGeneration(),
      error: "Sign in to generate a layout.",
      errorCta: { href: "/auth/login", label: "Sign in" },
    };
    render(<RoomLayout3DClient />);

    expect(screen.getByText("Sign in to generate a layout.")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Sign in" });
    expect(link).toHaveAttribute("href", "/auth/login");
  });

  it("case 17: the 7-key back-compat hook shape renders without throwing and shows no CTA link", () => {
    // errorCta / anonQuota arrive undefined here — the EBATT-255 contract that
    // client-backcompat.test.tsx locks in. Every new read must be falsy-tolerant.
    generationResult = { ...backCompatGeneration(), error: "Request failed (500)" };
    render(<RoomLayout3DClient />);

    expect(screen.getByText("Request failed (500)")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
  });
});

describe("Generate refusal is announced and scrolled into view (EBATT-BUGFIX-1582)", () => {
  const original = Element.prototype.scrollIntoView;
  let scroll: Mock<Element["scrollIntoView"]>;
  beforeEach(() => {
    scroll = vi.fn<Element["scrollIntoView"]>();
    Element.prototype.scrollIntoView = scroll;
  });
  afterEach(() => {
    if (original) Element.prototype.scrollIntoView = original;
    else delete (Element.prototype as Partial<Element>).scrollIntoView;
  });
  const alertWith = (text: string): HTMLElement | undefined =>
    screen.getAllByRole("alert").find((el) => el.textContent?.includes(text));

  it("case 18: the error panel is role=alert, carries the refusal text and scrolls itself into view", () => {
    generationResult = { ...backCompatGeneration(), error: IN_CABINET_NOMINAL_V_ERROR };
    render(<RoomLayout3DClient />);

    expect(alertWith(IN_CABINET_NOMINAL_V_ERROR)).toHaveTextContent(IN_CABINET_NOMINAL_V_ERROR);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("case 19: a different message remounts the panel (key={error}) and scrolls again", () => {
    generationResult = { ...backCompatGeneration(), error: IN_CABINET_NOMINAL_V_ERROR };
    const view = render(<RoomLayout3DClient />);
    generationResult = { ...backCompatGeneration(), error: "Request failed (500)" };
    view.rerender(<RoomLayout3DClient />);

    expect(alertWith("Request failed (500)")).toBeDefined();
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("case 20: renders without throwing where scrollIntoView is absent (jsdom default)", () => {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
    generationResult = { ...backCompatGeneration(), error: IN_CABINET_NOMINAL_V_ERROR };
    render(<RoomLayout3DClient />);

    expect(alertWith(IN_CABINET_NOMINAL_V_ERROR)).toBeDefined();
  });
});
