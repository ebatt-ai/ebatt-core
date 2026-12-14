// @vitest-environment jsdom
/**
 * EBATT-683 Sprint 1 (T1-6, T1-7): the /ai-assistant heading and <title> come from the Site.
 *
 * The request brand is mocked (getRequestTenantBrand reads next/headers + KV/D1); persona.ts runs
 * for real, so the heading text is the one assistantHeading produces. Chat and auth hooks are
 * stubbed so only the wrapper and the client's <h1> are exercised.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { TenantBrand } from "@/lib/api/tenant";

vi.mock("server-only", () => ({}));

const KERERU_BRAND: TenantBrand = {
  tenantId: "kereru",
  displayName: "Kereru Power",
  productName: "Kereru Power Standby DC Power System Configurator",
  logoUrl: null,
  primaryColorHex: null,
};

const EBATT_BRAND: TenantBrand = {
  tenantId: "ebatt",
  displayName: "eBatt.ai",
  productName: null,
  logoUrl: null,
  primaryColorHex: null,
};

const mocks = vi.hoisted(() => ({
  brand: null as unknown as TenantBrand,
  cookiePresent: false,
}));

vi.mock("@/lib/tenant/brand", () => ({ getRequestTenantBrand: async () => mocks.brand }));
vi.mock("@/lib/flags/ui-flag", () => ({ readUiFlag: async () => "cosmic" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mocks.cookiePresent && name === "ebatt_session" ? { name, value: "session-1" } : undefined,
  }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({ state: "loading", user: null, isAuthenticated: false }),
}));
vi.mock("@/hooks/useProjectContext", () => ({ useActiveProject: () => null }));
vi.mock("@/components/ai/BatteryAssistant", () => ({
  default: () => React.createElement("div", { "data-testid": "battery-assistant-stub" }),
}));
vi.mock("@/components/ai/ResumeSurface", () => ({
  default: () => React.createElement("div", { "data-testid": "resume-surface-stub" }),
}));
vi.mock("@/components/workflow/WorkflowProgressBar", () => ({
  WorkflowProgressBar: () => null,
}));

import AiAssistantPage, { dynamic, generateMetadata } from "@/app/ai-assistant/page";

afterEach(() => {
  cleanup();
});

async function headingFor(brand: TenantBrand): Promise<string | null | undefined> {
  mocks.brand = brand;
  const { container } = render(await AiAssistantPage());
  return container.querySelector("h1")?.textContent;
}

describe("/ai-assistant page (EBATT-683 Sprint 1)", () => {
  it("should stay force-dynamic", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("should render the Site product heading in the <h1> for a branded tenant (T1-6)", async () => {
    expect(await headingFor(KERERU_BRAND)).toBe("Kereru Power Standby DC Power System Configurator Assistant");
  });

  it("should render the eBatt heading in the <h1> for the default tenant (T1-6)", async () => {
    expect(await headingFor(EBATT_BRAND)).toBe("AI Battery Assistant");
  });

  it("should title the page with the Site product and display name for a branded tenant (T1-7)", async () => {
    mocks.brand = KERERU_BRAND;
    const meta = await generateMetadata();
    expect(meta.title).toBe("Kereru Power Standby DC Power System Configurator Assistant | Kereru Power");
    expect(meta.description).toBe("Ask battery engineering questions and get AI-powered answers with real data.");
    expect(meta.alternates).toBeUndefined();
  });

  it("should keep today's title for the default tenant (T1-7)", async () => {
    mocks.brand = EBATT_BRAND;
    const meta = await generateMetadata();
    expect(meta.title).toBe("AI Battery Assistant | eBatt.ai");
    expect(meta.alternates?.canonical).toBe("https://ebatt.ai/ai-assistant");
  });

  it("should seed the anonymous state for a request without a session cookie so the chat shell is server-rendered (EBATT-864)", async () => {
    mocks.brand = EBATT_BRAND;
    mocks.cookiePresent = false;
    render(await AiAssistantPage());
    expect(screen.getByTestId("anonymous-chat-notice")).toBeInTheDocument();
    expect(screen.getByTestId("battery-assistant-stub")).toBeInTheDocument();
    expect(screen.queryByTestId("assistant-starting")).not.toBeInTheDocument();
  });

  it("should keep the loading gate for a request that carries a session cookie", async () => {
    mocks.brand = EBATT_BRAND;
    mocks.cookiePresent = true;
    render(await AiAssistantPage());
    expect(screen.getByTestId("assistant-starting")).toBeInTheDocument();
    expect(screen.queryByTestId("anonymous-chat-notice")).not.toBeInTheDocument();
  });
});
