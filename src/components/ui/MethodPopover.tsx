// R-S2-9 MITIGATION (option b): On mount, a <div data-ui="cosmic"> is appended to
// document.body and used as the FloatingPortal root. This clones the cosmic token scope
// from <html data-ui="cosmic"> so that [data-ui="cosmic"]-scoped CSS selectors resolve
// inside the portal, which FloatingPortal would otherwise mount directly into document.body.
import {
  useFloating,
  useInteractions,
  useClick,
  useDismiss,
  useRole,
  autoUpdate,
  flip,
  offset,
  shift,
  FloatingFocusManager,
  FloatingPortal,
} from "@floating-ui/react";
import React, { ReactNode, useState, useEffect } from "react";
import { Kicker } from "./Kicker";
import { Plate } from "./Plate";

type Props = {
  kicker: string;
  title: string;
  body: ReactNode;
  children: ReactNode;
  /** Accessible name for the trigger. Omitted → unchanged behaviour. */
  triggerLabel?: string;
  /** Classes for the trigger button (e.g. a minimum hit area). Omitted → unchanged behaviour. */
  triggerClassName?: string;
};

export function MethodPopover({
  kicker,
  title,
  body,
  children,
  triggerLabel,
  triggerClassName,
}: Props): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const el = document.createElement("div");
    el.setAttribute("data-ui", "cosmic");
    document.body.appendChild(el);
    setPortalRoot(el);
    return () => {
      if (document.body.contains(el)) document.body.removeChild(el);
    };
  }, []);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: "bottom-start",
    middleware: [offset(8), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });

  const click = useClick(context);
  const dismiss = useDismiss(context, { outsidePress: true, escapeKey: true });
  const role = useRole(context, { role: "dialog" });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    click,
    dismiss,
    role,
  ]);

  return (
    <>
      <button
        ref={refs.setReference}
        type="button"
        className={triggerClassName}
        aria-label={triggerLabel}
        {...getReferenceProps()}
      >
        {children}
      </button>
      {open && (
        <FloatingPortal root={portalRoot}>
          <FloatingFocusManager context={context} modal={false} initialFocus={-1}>
            <div
              ref={refs.setFloating}
              style={floatingStyles}
              data-testid="method-popover"
              {...getFloatingProps()}
            >
              <Plate level={1}>
                <div className="p-4">
                  <Kicker color="rim">{kicker}</Kicker>
                  <div className="font-display text-ink-bright mt-1">{title}</div>
                  <div className="text-ink mt-2 text-sm">{body}</div>
                </div>
              </Plate>
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}
