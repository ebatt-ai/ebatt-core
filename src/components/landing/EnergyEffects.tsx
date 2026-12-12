"use client";

import { useEffect, useRef } from "react";
import EnergyEffectsPanel from "./EnergyEffectsPanel";
import { createEnergySketch, type EnergyParams } from "./energy-effects-sketch";

const P5_SRC = "https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.7.0/p5.min.js";

interface EnergyEffectsProps {
  initialParams?: Partial<EnergyParams>;
}

export default function EnergyEffects({ initialParams }: EnergyEffectsProps = {}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const p5Ref = useRef<unknown>(null);
  const visibleRef = useRef(true);
  const paramsRef = useRef<EnergyParams>({
    orbitN: 30,
    ionN: 55,
    gridN: 8,
    starN: 35,
    opacity: 0.8,
    glow: 0.7,
    ...initialParams,
  });

  useEffect(() => {
    let cancelled = false;

    const init = () => {
      if (cancelled || p5Ref.current || !containerRef.current) return;
      const p5Constructor = (window as unknown as { p5?: new (s: unknown) => unknown }).p5;
      if (!p5Constructor) return;
      const sketch = createEnergySketch(containerRef, paramsRef, visibleRef);
      p5Ref.current = new p5Constructor(sketch);
    };

    const cleanupP5 = () => {
      if (p5Ref.current) {
        (p5Ref.current as { remove?: () => void }).remove?.();
        p5Ref.current = null;
      }
    };

    if ((window as unknown as { p5?: unknown }).p5) {
      init();
      return () => {
        cancelled = true;
        cleanupP5();
      };
    }

    const existing = document.head.querySelector(
      `script[src="${P5_SRC}"]`,
    ) as HTMLScriptElement | null;
    const script = existing ?? document.createElement("script");
    if (!existing) {
      script.src = P5_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", init);

    return () => {
      cancelled = true;
      script.removeEventListener("load", init);
      cleanupP5();
    };
  }, []);

  useEffect(() => {
    const hero = document.getElementById("hero");
    if (!hero) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        visibleRef.current = entry.isIntersecting;
      },
      { threshold: 0 },
    );
    observer.observe(hero);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div
        ref={containerRef}
        className="absolute md:fixed inset-0 pointer-events-none"
        style={{ zIndex: 1 }}
      />
      <EnergyEffectsPanel params={paramsRef} />
    </>
  );
}
