// @vitest-environment jsdom
/**
 * The first thing typed into the feedback title must survive.
 *
 * FeedbackIssueForm mounts once the panel's sign-in check resolves. Seeding the title from an
 * effect ran just after the form was painted, so an early keystroke was overwritten by the default.
 * This test types in that gap: a MutationObserver callback runs after React commits the form and
 * before it runs effects. It renders without `act`, because `act` would run the effects first and
 * hide the gap.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import FeedbackIssueForm from "@/components/feedback/FeedbackIssueForm";

const TYPED = "Broken widget";
const SETTLE_MS = 50;

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const actGlobal = globalThis as ActGlobal;

let host: HTMLDivElement;
let root: Root;
let previousActEnvironment: boolean | undefined;

function titleInput(): HTMLInputElement | null {
  return host.querySelector<HTMLInputElement>('input[placeholder="What went wrong?"]');
}

/** Types the way a browser does: the native setter, then a bubbling input event. */
function type(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

function renderForm(defaultTitle: string): void {
  root.render(
    <FeedbackIssueForm type="bug" defaultTitle={defaultTitle} onSuccessChange={vi.fn()} />,
  );
}

beforeEach(() => {
  previousActEnvironment = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = false;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  root.unmount();
  await settle();
  host.remove();
  actGlobal.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
});

describe("feedback title — seeding", () => {
  it("should keep text typed as soon as the form appears", async () => {
    const typed = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        const input = titleInput();
        if (!input) return;
        observer.disconnect();
        type(input, TYPED);
        resolve();
      });
      observer.observe(host, { childList: true, subtree: true });
    });

    renderForm("");
    await typed;
    await settle();

    expect(titleInput()?.value).toBe(TYPED);
  });

  it("should start with the default title and re-seed when the default changes", async () => {
    renderForm("First default");
    await settle();
    expect(titleInput()?.value).toBe("First default");

    renderForm("Second default");
    await settle();
    expect(titleInput()?.value).toBe("Second default");
  });
});
