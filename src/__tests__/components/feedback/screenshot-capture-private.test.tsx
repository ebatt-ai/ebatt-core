// @vitest-environment jsdom
/**
 * EBATT-723 Sprint 5 (SPEC A3; plan §57.2): the feedback screenshot hides the survey's private
 * surfaces the same way it hides the panel and its backdrop, and restores every one of them on the
 * success path and on the error path.
 *
 * `modern-screenshot` is mocked at module scope so the mock intercepts the component's
 * `await import("modern-screenshot")`; the mock records what each element's inline `display` was
 * during the capture call, which is A3's actual guarantee.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import ScreenshotCapture from "@/components/feedback/ScreenshotCapture";

const seen = vi.hoisted(() => ({ during: [] as Record<string, string>[] }));
const behaviour = vi.hoisted(() => ({ reject: false }));

vi.mock("modern-screenshot", () => ({
  domToPng: vi.fn(async () => {
    seen.during.push({
      private: document.querySelector<HTMLElement>("[data-interview-private]")?.style.display ?? "absent",
      panel: document.querySelector<HTMLElement>("[data-feedback-panel]")?.style.display ?? "absent",
      backdrop: document.querySelector<HTMLElement>("[data-feedback-backdrop]")?.style.display ?? "absent",
    });
    if (behaviour.reject) throw new Error("capture failed");
    return "data:image/png;base64,AAAA";
  }),
}));

const DATA_URL = "data:image/png;base64,AAAA";
const CAPTURE = "Capture Screenshot";

let privateElement: HTMLElement;
let panel: HTMLElement;
let backdrop: HTMLElement;

/** One element carrying a selector the capture must hide, plainly synthetic content (A6). */
function surface(attribute: string, text: string): HTMLElement {
  const element = document.createElement("div");
  element.setAttribute(attribute, "");
  element.textContent = text;
  document.body.appendChild(element);
  return element;
}

beforeEach(() => {
  seen.during.length = 0;
  behaviour.reject = false;
  privateElement = surface("data-interview-private", "RA synthetic answer 1");
  panel = surface("data-feedback-panel", "feedback panel");
  backdrop = surface("data-feedback-backdrop", "feedback backdrop");
});

afterEach(() => {
  cleanup();
  for (const element of [privateElement, panel, backdrop]) {
    if (element?.isConnected) element.remove();
  }
});

function renderCapture(): { onCapture: ReturnType<typeof vi.fn> } {
  const onCapture = vi.fn();
  render(<ScreenshotCapture screenshot={null} onCapture={onCapture} onClear={vi.fn()} />);
  return { onCapture };
}

describe("EBATT-723 Sprint 5 — A3: private survey surfaces in a feedback screenshot", () => {
  it("hides a private element during the capture and restores it afterwards", async () => {
    const user = userEvent.setup();
    const { onCapture } = renderCapture();
    await user.click(screen.getByRole("button", { name: CAPTURE }));
    await waitFor(() => expect(onCapture).toHaveBeenCalledTimes(1));

    expect(seen.during).toHaveLength(1);
    expect(seen.during[0].private).toBe("none");
    expect(privateElement.style.display).toBe("");
    expect(onCapture).toHaveBeenCalledWith(DATA_URL);
  });

  it("still hides the panel and the backdrop, and restores both", async () => {
    const user = userEvent.setup();
    const { onCapture } = renderCapture();
    await user.click(screen.getByRole("button", { name: CAPTURE }));
    await waitFor(() => expect(onCapture).toHaveBeenCalledTimes(1));

    expect(seen.during[0].panel).toBe("none");
    expect(seen.during[0].backdrop).toBe("none");
    expect(panel.style.display).toBe("");
    expect(backdrop.style.display).toBe("");
  });

  it("restores everything and reports nothing when the capture throws", async () => {
    behaviour.reject = true;
    const user = userEvent.setup();
    const { onCapture } = renderCapture();
    await user.click(screen.getByRole("button", { name: CAPTURE }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: CAPTURE })).toBeEnabled();
    });

    expect(seen.during[0].private).toBe("none");
    expect(privateElement.style.display).toBe("");
    expect(panel.style.display).toBe("");
    expect(backdrop.style.display).toBe("");
    expect(onCapture).not.toHaveBeenCalled();
  });

  it("captures with no private element on the page", async () => {
    privateElement.remove();
    const user = userEvent.setup();
    const { onCapture } = renderCapture();
    await user.click(screen.getByRole("button", { name: CAPTURE }));
    await waitFor(() => expect(onCapture).toHaveBeenCalledTimes(1));
    expect(seen.during[0].private).toBe("absent");
  });
});
