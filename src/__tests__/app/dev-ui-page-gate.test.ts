/**
 * EBATT-566 Sprint 2 (#1291) — build gate for the `/dev/ui` component gallery
 * (`src/app/dev/ui/page.tsx`).
 *
 * The page is a server component that calls `notFound()` when
 * `NODE_ENV === "production"` (every `next build`, including the opennext
 * preview) and renders the client gallery otherwise. It is invoked directly, as
 * in `src/__tests__/expert/reply-page-gate.test.ts`: with `esbuild.jsx:
 * "automatic"` the return value is a plain React element, so `.type` is
 * asserted with nothing rendered.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";

/**
 * The real `notFound()` NEVER returns — it throws an error the framework turns
 * into a 404. A stub that only recorded the call would let the page fall
 * through to the client render, and the production case would pass vacuously.
 */
vi.mock("next/navigation", () => ({
  notFound: (): never => {
    const err = new Error(NOT_FOUND_DIGEST) as Error & { digest?: string };
    err.digest = NOT_FOUND_DIGEST;
    throw err;
  },
}));

/** Sentinel for the client wrapper, so `.type` identifies the rendered branch. */
vi.mock("@/app/dev/ui/DevUiClient", () => ({
  default: function DevUiClientMock(): null {
    return null;
  },
}));

import DevUiClientMock from "@/app/dev/ui/DevUiClient";
import DevUiPage, { dynamic } from "@/app/dev/ui/page";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("EBATT-566 /dev/ui page — production builds answer 404", () => {
  it("should answer 404 when NODE_ENV is production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => DevUiPage()).toThrow(NOT_FOUND_DIGEST);
  });

  it("should render the gallery client when NODE_ENV is development", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(DevUiPage().type).toBe(DevUiClientMock);
  });

  it("should render the gallery client under the vitest default NODE_ENV (only production gates)", () => {
    expect(process.env.NODE_ENV).toBe("test");
    expect(DevUiPage().type).toBe(DevUiClientMock);
  });

  it("should export dynamic = force-dynamic", () => {
    expect(dynamic).toBe("force-dynamic");
  });
});
