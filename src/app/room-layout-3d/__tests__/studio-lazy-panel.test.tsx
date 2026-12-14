// @vitest-environment jsdom
/**
 * EBATT-989 Sprint 1 — the reusable lazy panel wrapper.
 *
 * `createLazyPanel` is called inside each case (not shared across cases) so the
 * module-level `current` component cache cannot leak between tests.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { createLazyPanel } from "../StudioLazyPanel";

interface WidgetProps {
  n?: number;
  text?: string;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("createLazyPanel — EBATT-989 Sprint 1", () => {
  it("case 1: shows a labelled loading status until the loader resolves", () => {
    const loader = (): Promise<{ default: React.ComponentType<WidgetProps> }> =>
      new Promise(() => undefined);
    const Panel = createLazyPanel(loader, "project picker");

    render(<Panel />);

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Loading project picker…");
    expect(screen.getByTestId("studio-lazy-loading")).toBe(status);
  });

  it("case 2: forwards props to the resolved component", async () => {
    const loader = async (): Promise<{ default: React.ComponentType<WidgetProps> }> => ({
      default: ({ n, text }: WidgetProps) => (
        <div data-testid="real" data-n={n}>
          {text}
        </div>
      ),
    });
    const Panel = createLazyPanel(loader, "widget");

    render(<Panel n={7} text="hello" />);

    const real = await screen.findByTestId("real");
    expect(real).toHaveAttribute("data-n", "7");
    expect(real).toHaveTextContent("hello");
    expect(screen.queryByTestId("studio-lazy-loading")).toBeNull();
  });

  it("case 3: a rejected import shows the alert and exactly one Retry button", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const loader = async (): Promise<{ default: React.ComponentType<WidgetProps> }> => {
      throw new Error("chunk failed");
    };
    const Panel = createLazyPanel(loader, "project picker");

    render(<Panel />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The project picker did not load.");
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
  });

  it("case 4: Retry after one rejection builds a fresh loader and mounts the component", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let calls = 0;
    const loader = async (): Promise<{ default: React.ComponentType<WidgetProps> }> => {
      calls += 1;
      if (calls === 1) throw new Error("transient chunk failure");
      return { default: ({ n }: WidgetProps) => <div data-testid="real">{n}</div> };
    };
    const Panel = createLazyPanel(loader, "widget");

    render(<Panel n={42} />);

    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("real")).toHaveTextContent("42");
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it("case 5: a panel that has loaded shows no loading line when remounted", async () => {
    const loader = vi.fn(
      async (): Promise<{ default: React.ComponentType<WidgetProps> }> => ({
        default: () => <div data-testid="real" />,
      }),
    );
    const Panel = createLazyPanel(loader, "widget");

    const first = render(<Panel />);
    await screen.findByTestId("real");
    first.unmount();

    render(<Panel />);

    expect(screen.queryByTestId("studio-lazy-loading")).toBeNull();
    expect(screen.getByTestId("real")).toBeInTheDocument();
  });

  it("case 6: Retry preserves the rest of the page (no reload)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let calls = 0;
    const loader = async (): Promise<{ default: React.ComponentType<WidgetProps> }> => {
      calls += 1;
      if (calls === 1) throw new Error("transient chunk failure");
      return { default: () => <div data-testid="real" /> };
    };
    const Panel = createLazyPanel(loader, "widget");

    render(
      <>
        <input data-testid="outside" defaultValue="" />
        <Panel />
      </>,
    );

    const outside = screen.getByTestId("outside") as HTMLInputElement;
    fireEvent.change(outside, { target: { value: "kept" } });

    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("real")).toBeInTheDocument();
    expect((screen.getByTestId("outside") as HTMLInputElement).value).toBe("kept");
  });

  it("case 7 (App Router): a resolved panel that throws on render hits the boundary; Retry builds a fresh dynamic component", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let calls = 0;
    const loader = async (): Promise<{ default: React.ComponentType<WidgetProps> }> => {
      calls += 1;
      if (calls === 1) {
        // The import resolves, but the component throws when the App Router
        // renders it — the path next/dynamic's error prop does not cover.
        return {
          default: (): React.ReactElement => {
            throw new Error("boom");
          },
        };
      }
      return { default: () => <div data-testid="real" /> };
    };
    const Panel = createLazyPanel(loader, "widget");

    render(<Panel />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The widget did not load.");
    expect(screen.getByTestId("studio-lazy-error")).toBe(alert);
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("real")).toBeInTheDocument();
    expect(calls).toBeGreaterThanOrEqual(2);
  });
});
