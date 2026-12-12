// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { ComponentProps } from "react";

import VentPortPanel from "../VentPortPanel";
import type { VentilationPort } from "@/lib/h2-visualization/types";

type Props = ComponentProps<typeof VentPortPanel>;

const PORTS: VentilationPort[] = [
  { id: "port-1", wall: "south", offset: 2, type: "inlet", heightM: 0.3 },
  { id: "port-2", wall: "north", offset: 4.5, type: "outlet" },
];

function makeProps(overrides: Partial<Props> = {}): Props {
  return {
    ports: PORTS,
    placementMode: null,
    onArm: vi.fn(),
    onAutoPlace: vi.fn(),
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    ...overrides,
  };
}

afterEach(cleanup);

describe("VentPortPanel", () => {
  it("renders one row per port with V-tag, badge text, and wall", () => {
    render(<VentPortPanel {...makeProps()} />);
    expect(screen.getByText("V1")).toBeInTheDocument();
    expect(screen.getByText("V2")).toBeInTheDocument();
    expect(screen.getByText("Inlet")).toBeInTheDocument();
    expect(screen.getByText("Outlet")).toBeInTheDocument();
    expect(screen.getByText("south")).toBeInTheDocument();
    expect(screen.getByText("north")).toBeInTheDocument();
  });

  it("shows the empty state when there are no ports", () => {
    render(<VentPortPanel {...makeProps({ ports: [] })} />);
    expect(screen.getByText(/no ports placed/i)).toBeInTheDocument();
  });

  it("Add inlet calls onArm('inlet') and the armed button gets aria-pressed", () => {
    const onArm = vi.fn();
    render(<VentPortPanel {...makeProps({ onArm, placementMode: "inlet" })} />);
    const inletButton = screen.getByRole("button", { name: /add inlet/i });
    fireEvent.click(inletButton);
    expect(onArm).toHaveBeenCalledWith("inlet");
    expect(inletButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /add outlet/i })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("offset and height inputs call onUpdate with numeric payloads", () => {
    const onUpdate = vi.fn();
    render(<VentPortPanel {...makeProps({ onUpdate })} />);
    fireEvent.change(screen.getByLabelText("V1 offset (m)"), {
      target: { value: "2.5" },
    });
    expect(onUpdate).toHaveBeenCalledWith("port-1", { offset: 2.5 });
    fireEvent.change(screen.getByLabelText("V2 height (m)"), {
      target: { value: "2.7" },
    });
    expect(onUpdate).toHaveBeenCalledWith("port-2", { heightM: 2.7 });
  });

  it("does not commit non-finite or negative input values", () => {
    const onUpdate = vi.fn();
    render(<VentPortPanel {...makeProps({ onUpdate })} />);
    fireEvent.change(screen.getByLabelText("V1 offset (m)"), {
      target: { value: "-1" },
    });
    fireEvent.change(screen.getByLabelText("V2 height (m)"), {
      target: { value: "" },
    });
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("delete calls onDelete and Auto-place calls onAutoPlace", () => {
    const onDelete = vi.fn();
    const onAutoPlace = vi.fn();
    render(<VentPortPanel {...makeProps({ onDelete, onAutoPlace })} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete V1" }));
    expect(onDelete).toHaveBeenCalledWith("port-1");
    fireEvent.click(screen.getByRole("button", { name: /auto-place/i }));
    expect(onAutoPlace).toHaveBeenCalledTimes(1);
  });

  // EBATT-818 (L(b)): per-port Airflow select — case 6
  it("renders an Airflow select per port and commits the chosen airflow", () => {
    const onUpdate = vi.fn();
    render(<VentPortPanel {...makeProps({ onUpdate })} />);

    const select = screen.getByLabelText("V1 airflow");
    expect(select).toHaveValue("");

    fireEvent.change(select, { target: { value: "fan" } });
    expect(onUpdate).toHaveBeenCalledWith("port-1", { airflow: "fan" });

    fireEvent.change(select, { target: { value: "" } });
    expect(onUpdate).toHaveBeenCalledWith("port-1", { airflow: undefined });
  });

  it("shows the stored airflow in the select", () => {
    const ports: VentilationPort[] = [
      { ...PORTS[0], airflow: "natural" },
      PORTS[1],
    ];
    render(<VentPortPanel {...makeProps({ ports })} />);
    expect(screen.getByLabelText("V1 airflow")).toHaveValue("natural");
    expect(screen.getByLabelText("V2 airflow")).toHaveValue("");
  });

  // EBATT-818 (L(b)): per-port flow labels — case 9
  it("renders the derived flow label per port when the stored Q is passed", () => {
    const ports: VentilationPort[] = [
      { ...PORTS[0], airflow: "natural" },
      { ...PORTS[1], airflow: "fan" },
    ];
    render(<VentPortPanel {...makeProps({ ports, ventilationFlowM3h: 1000 })} />);
    expect(screen.getByTestId("vent-port-label-port-1")).toHaveTextContent("A ≥ 28·Q = 28000 cm²");
    expect(screen.getByTestId("vent-port-label-port-2")).toHaveTextContent("Forced 1000 m³/h");
  });

  // EBATT-818 (L(b)): same-wall separation warning — case 10
  it("warns once for a same-wall inlet/outlet pair under 2 m, and never at 2.1 m", () => {
    const close: VentilationPort[] = [
      { id: "port-1", wall: "south", offset: 2.0, type: "inlet" },
      { id: "port-2", wall: "south", offset: 3.9, type: "outlet" },
    ];
    const { unmount } = render(<VentPortPanel {...makeProps({ ports: close })} />);
    const warnings = screen.getAllByTestId("vent-separation-warning");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toHaveTextContent("1.90 m");
    unmount();

    const clear: VentilationPort[] = [
      { id: "port-1", wall: "south", offset: 2.0, type: "inlet" },
      { id: "port-2", wall: "south", offset: 4.1, type: "outlet" },
    ];
    render(<VentPortPanel {...makeProps({ ports: clear })} />);
    expect(screen.queryByTestId("vent-separation-warning")).toBeNull();
  });

  it("shows the warning without any stored Q, while the flow labels stay absent", () => {
    const ports: VentilationPort[] = [
      { id: "port-1", wall: "south", offset: 2.0, type: "inlet", airflow: "natural" },
      { id: "port-2", wall: "south", offset: 3.9, type: "outlet", airflow: "fan" },
    ];
    render(<VentPortPanel {...makeProps({ ports })} />);
    expect(screen.queryByTestId("vent-port-label-port-1")).toBeNull();
    expect(screen.queryByTestId("vent-port-label-port-2")).toBeNull();
    expect(screen.getByTestId("vent-separation-warning")).toHaveTextContent("1.90 m");
  });
});
