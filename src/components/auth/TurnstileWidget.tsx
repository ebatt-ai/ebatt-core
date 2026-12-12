"use client";

/**
 * Cloudflare Turnstile widget (EBATT-216 Sprint 3). Loads script once per
 * page and invokes onToken with the challenge token. When site key is
 * missing (Fallback F2), renders null; callers should skip the token gate
 * via isTurnstileConfigured().
 */
import { useEffect, useRef } from "react";

interface TurnstileAPI {
  render: (
    el: HTMLElement,
    opts: { sitekey: string; callback: (token: string) => void },
  ) => string;
  remove?: (id: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileAPI;
    __ebattTurnstileOnLoad?: () => void;
  }
}

const SCRIPT_BASE = "https://challenges.cloudflare.com/turnstile/v0/api.js";
const SCRIPT_SRC = `${SCRIPT_BASE}?render=explicit&onload=__ebattTurnstileOnLoad`;
const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

export function isTurnstileConfigured(): boolean {
  return SITE_KEY.length > 0;
}

export function TurnstileWidget({
  onToken,
}: {
  onToken: (token: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!SITE_KEY) return;

    const mount = () => {
      if (
        !containerRef.current ||
        widgetIdRef.current !== null ||
        !window.turnstile
      ) {
        return;
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: SITE_KEY,
        callback: (token) => onToken(token),
      });
    };

    if (window.turnstile) {
      mount();
    } else {
      window.__ebattTurnstileOnLoad = mount;
      const existing = document.querySelector(
        `script[src^="${SCRIPT_BASE}"]`,
      );
      if (!existing) {
        const script = document.createElement("script");
        script.src = SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
    }

    return () => {
      if (widgetIdRef.current && window.turnstile?.remove) {
        window.turnstile.remove(widgetIdRef.current);
      }
      widgetIdRef.current = null;
    };
  }, [onToken]);

  if (!SITE_KEY) return null;
  return <div ref={containerRef} className="my-2" />;
}
