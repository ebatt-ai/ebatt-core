// Image geometry for 2000x936 globe PNG (proportionally scaled from prototype)
const IMG = { w: 2000, h: 936, cx: 1000, cy: 1730, r: 1345 };

// Colour palette (unchanged from prototype)
const C = {
  warm: [212, 145, 90] as const,
  glow: [200, 170, 155] as const,
  cool: [106, 170, 212] as const,
  ice: [140, 180, 220] as const,
  white: [240, 235, 225] as const,
};

interface Orbit {
  a: number;
  spd: number;
  rOff: number;
  sz: number;
  br: number;
  ph: number;
}

interface Ion {
  a: number;
  d: number;
  maxD: number;
  spd: number;
  drift: number;
  sz: number;
  br: number;
  wPh: number;
  wAmp: number;
}

interface GridNode {
  a: number;
  r: number;
  ph: number;
  ps: number;
}

interface Star {
  x: number;
  y: number;
  sz: number;
  ph: number;
  tw: number;
  br: number;
}

interface EffectsState {
  globe: { cx: number; cy: number; r: number };
  orbits: Orbit[];
  ions: Ion[];
  stars: Star[];
  gridNodes: GridNode[];
  fc: number;
  pulseAngle: number;
  pulseActive: boolean;
  pulseTimer: number;
}

export interface EnergyParams {
  orbitN: number;
  ionN: number;
  gridN: number;
  starN: number;
  opacity: number;
  glow: number;
}

function lerpC(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function createEnergySketch(
  containerRef: React.RefObject<HTMLDivElement | null>,
  paramsRef: React.MutableRefObject<EnergyParams>,
  visibleRef: React.MutableRefObject<boolean>,
) {
  const S: EffectsState = {
    globe: { cx: 0, cy: 0, r: 100 },
    orbits: [],
    ions: [],
    stars: [],
    gridNodes: [],
    fc: 0,
    pulseAngle: 0,
    pulseActive: false,
    pulseTimer: 0,
  };

  return (p: any) => {
    function calcGlobe() {
      const g = S.globe;
      const bgH = p.height * 1.133; // bg div extends 13.3vh above viewport
      const sw = p.width / IMG.w;
      const sh = bgH / IMG.h;
      const s = Math.max(sw, sh);
      const rw = IMG.w * s;
      const rh = IMG.h * s;
      const ox = (p.width - rw) / 2;
      const oy = p.height - rh;
      g.cx = ox + IMG.cx * s;
      g.cy = oy + IMG.cy * s;
      g.r = IMG.r * s;
    }

    function buildOrbits() {
      const arr: Orbit[] = [];
      for (let i = 0; i < 60; i++) {
        arr.push({
          a: p.random(-p.PI * 0.85, -p.PI * 0.15),
          spd: p.random(0.0004, 0.0015) * (p.random() > 0.5 ? 1 : -1),
          rOff: p.random(-5, 35),
          sz: p.random(1.5, 3.5),
          br: p.random(0.4, 1.0),
          ph: p.random(p.TWO_PI),
        });
      }
      S.orbits = arr;
    }

    function freshIon(): Ion {
      const g = S.globe;
      const a = p.random(-p.PI * 0.85, -p.PI * 0.15);
      const sR = g.r + p.random(-3, 3);
      return {
        a,
        d: sR,
        maxD: sR + p.random(40, 200),
        spd: p.random(0.2, 0.8),
        drift: p.random(-0.0008, 0.0008),
        sz: p.random(1.0, 2.5),
        br: p.random(0.4, 1.0),
        wPh: p.random(p.TWO_PI),
        wAmp: p.random(0.3, 1.5),
      };
    }

    function buildIons() {
      const arr: Ion[] = [];
      for (let i = 0; i < 120; i++) arr.push(freshIon());
      S.ions = arr;
    }

    function buildGridNodes() {
      const arr: GridNode[] = [];
      for (let i = 0; i < 40; i++) {
        arr.push({
          a: p.random(-p.PI * 0.82, -p.PI * 0.18),
          r: S.globe.r - p.random(15, 90),
          ph: p.random(p.TWO_PI),
          ps: p.random(0.005, 0.02),
        });
      }
      S.gridNodes = arr;
    }

    function buildStars() {
      const arr: Star[] = [];
      for (let i = 0; i < 80; i++) {
        arr.push({
          x: p.random(p.width),
          y: p.random(p.height * 0.7),
          sz: p.random(0.6, 2.2),
          ph: p.random(p.TWO_PI),
          tw: p.random(0.008, 0.025),
          br: p.random(0.3, 0.8),
        });
      }
      S.stars = arr;
    }

    function buildAll() {
      buildOrbits();
      buildIons();
      buildStars();
      buildGridNodes();
    }

    function drawOrbits() {
      const g = S.globe;
      const params = paramsRef.current;
      for (let i = 0; i < params.orbitN && i < S.orbits.length; i++) {
        const o = S.orbits[i];
        o.a += o.spd;
        if (o.a < -p.PI) o.a += p.TWO_PI;
        if (o.a > 0) o.a -= p.TWO_PI;

        const r = g.r + o.rOff;
        const px = g.cx + p.cos(o.a) * r;
        const py = g.cy + p.sin(o.a) * r;
        if (py < -20 || py > p.height + 20 || px < -20 || px > p.width + 20) continue;

        const pulse = p.sin(S.fc * 0.02 + o.ph) * 0.3 + 0.7;
        const al = o.br * pulse * params.opacity * 255;
        const sz = o.sz * (0.8 + pulse * 0.4);

        p.fill(C.glow[0], C.glow[1], C.glow[2], al * 0.2);
        p.ellipse(px, py, sz * 5, sz * 5);
        p.fill(C.glow[0], C.glow[1], C.glow[2], al * 0.6);
        p.ellipse(px, py, sz * 2, sz * 2);
        p.fill(C.white[0], C.white[1], C.white[2], al * 0.9);
        p.ellipse(px, py, sz * 0.8, sz * 0.8);
      }
    }

    function drawIons() {
      const g = S.globe;
      const params = paramsRef.current;
      for (let i = 0; i < params.ionN && i < S.ions.length; i++) {
        const ion = S.ions[i];
        ion.d += ion.spd;
        ion.a += ion.drift;
        if (ion.d > ion.maxD) {
          S.ions[i] = freshIon();
          continue;
        }

        const wob = p.sin(S.fc * 0.015 + ion.wPh) * ion.wAmp;
        const px = g.cx + p.cos(ion.a + wob * 0.01) * ion.d;
        const py = g.cy + p.sin(ion.a) * ion.d;
        if (py < -10 || py > p.height + 10 || px < -10 || px > p.width + 10) continue;

        const age = p.constrain((ion.d - g.r) / (ion.maxD - g.r), 0, 1);
        const c = lerpC(C.warm, C.cool, age);
        const fade = age < 0.1 ? age / 0.1 : age > 0.7 ? (1 - age) / 0.3 : 1;
        const al = ion.br * fade * params.opacity * 220;
        const sz = ion.sz * (1.3 - age * 0.5);

        p.fill(c[0], c[1], c[2], al * 0.2);
        p.ellipse(px, py, sz * 4, sz * 4);
        p.fill(c[0], c[1], c[2], al * 0.7);
        p.ellipse(px, py, sz * 1.5, sz * 1.5);
        p.fill(C.white[0], C.white[1], C.white[2], al * 0.3);
        p.ellipse(px, py, sz * 0.4, sz * 0.4);
      }
    }

    function drawGrid() {
      const g = S.globe;
      const params = paramsRef.current;
      if (params.gridN <= 0) return;
      const al = params.opacity * params.glow * 35;

      for (let i = 0; i < params.gridN; i++) {
        const ba = -p.PI * 0.5 + (i / params.gridN) * p.PI * 0.6 - p.PI * 0.3;
        const wob = p.sin(S.fc * 0.005 + i * 1.7) * 0.02;
        const pulse = p.sin(S.fc * 0.008 + i * 2.3) * 0.4 + 0.6;

        p.stroke(C.cool[0], C.cool[1], C.cool[2], al * pulse);
        p.strokeWeight(0.6);
        p.noFill();
        p.beginShape();
        for (let s = 0; s <= 50; s++) {
          const t = s / 50;
          const a = ba - 0.5 + t * 1.0 + wob;
          const r = g.r - 10 - p.sin(t * p.PI) * (25 + i * 10);
          const px = g.cx + p.cos(a) * r;
          const py = g.cy + p.sin(a) * r;
          if (py > -10 && py < p.height + 20 && px > -20 && px < p.width + 20) {
            p.curveVertex(px, py);
          }
        }
        p.endShape();
      }
      p.noStroke();

      const nMax = Math.min(params.gridN * 3, S.gridNodes.length);
      for (let i = 0; i < nMax; i++) {
        const n = S.gridNodes[i];
        const px = g.cx + p.cos(n.a) * n.r;
        const py = g.cy + p.sin(n.a) * n.r;
        if (py > -5 && py < p.height + 5) {
          const np = p.sin(S.fc * n.ps + n.ph) * 0.5 + 0.5;
          p.fill(C.cool[0], C.cool[1], C.cool[2], al * np * 2.0);
          p.ellipse(px, py, 2.5, 2.5);
          p.fill(C.cool[0], C.cool[1], C.cool[2], al * np * 0.5);
          p.ellipse(px, py, 7, 7);
        }
      }
    }

    function drawStars() {
      const g = S.globe;
      const params = paramsRef.current;
      for (let i = 0; i < params.starN && i < S.stars.length; i++) {
        const s = S.stars[i];
        const d = p.dist(s.x, s.y, g.cx, g.cy);
        if (d < g.r + 30) continue;

        const tw = p.sin(S.fc * s.tw + s.ph) * 0.5 + 0.5;
        const al = s.br * tw * params.opacity * 200;

        p.fill(C.ice[0], C.ice[1], C.ice[2], al * 0.25);
        p.ellipse(s.x, s.y, s.sz * 4, s.sz * 4);
        p.fill(C.white[0], C.white[1], C.white[2], al);
        p.ellipse(s.x, s.y, s.sz, s.sz);
      }
    }

    function drawAtmGlow() {
      const g = S.globe;
      const params = paramsRef.current;
      if (params.glow <= 0) return;
      const al = params.glow * params.opacity * 18;
      const pulse = p.sin(S.fc * 0.006) * 0.15 + 0.85;

      p.noFill();
      for (let layer = 0; layer < 4; layer++) {
        const r = g.r + 6 + layer * 14;
        const la = al * pulse * (1 - layer * 0.22);
        p.stroke(C.glow[0], C.glow[1], C.glow[2], la);
        p.strokeWeight(2 + layer * 4);
        p.beginShape();
        for (let a = -p.PI * 0.84; a <= -p.PI * 0.16; a += 0.015) {
          const px = g.cx + p.cos(a) * r;
          const py = g.cy + p.sin(a) * r;
          if (py > -20 && py < p.height + 30) p.vertex(px, py);
        }
        p.endShape();
      }
      p.noStroke();
    }

    function drawPulse() {
      const g = S.globe;
      const params = paramsRef.current;

      if (!S.pulseActive) {
        S.pulseTimer++;
        if (S.pulseTimer > 240) {
          S.pulseActive = true;
          S.pulseAngle = -p.PI * 0.82;
          S.pulseTimer = 0;
        }
        return;
      }

      S.pulseAngle += 0.015;
      if (S.pulseAngle > -p.PI * 0.18) {
        S.pulseActive = false;
        return;
      }

      const r = g.r + 10;
      const px = g.cx + p.cos(S.pulseAngle) * r;
      const py = g.cy + p.sin(S.pulseAngle) * r;

      if (py > -10 && py < p.height + 10) {
        const al = params.opacity * params.glow * 255;
        p.fill(C.glow[0], C.glow[1], C.glow[2], al * 0.1);
        p.ellipse(px, py, 40, 40);
        p.fill(C.warm[0], C.warm[1], C.warm[2], al * 0.4);
        p.ellipse(px, py, 14, 14);
        p.fill(C.white[0], C.white[1], C.white[2], al * 0.9);
        p.ellipse(px, py, 4, 4);

        for (let t = 1; t <= 10; t++) {
          const ta = S.pulseAngle - t * 0.018;
          const tx = g.cx + p.cos(ta) * r;
          const ty = g.cy + p.sin(ta) * r;
          if (ty > -10 && ty < p.height + 10) {
            const tAlpha = al * (0.35 - t * 0.033);
            if (tAlpha > 0) {
              p.fill(C.warm[0], C.warm[1], C.warm[2], tAlpha);
              p.ellipse(tx, ty, Math.max(1, 4 - t * 0.3), Math.max(1, 4 - t * 0.3));
            }
          }
        }
      }
    }

    // --- p5 lifecycle ---

    p.setup = () => {
      const container = containerRef.current;
      if (!container) return;
      const canvas = p.createCanvas(container.offsetWidth, container.offsetHeight);
      canvas.parent(container);
      p.colorMode(p.RGB, 255, 255, 255, 255);
      p.noStroke();

      S.pulseAngle = -p.PI * 0.75;
      calcGlobe();
      buildAll();
    };

    p.windowResized = () => {
      const container = containerRef.current;
      if (!container) return;
      p.resizeCanvas(container.offsetWidth, container.offsetHeight);
      calcGlobe();
      buildAll();
    };

    p.draw = () => {
      p.clear();
      if (!visibleRef.current) return;
      S.fc++;
      drawGrid();
      drawAtmGlow();
      drawStars();
      drawIons();
      drawOrbits();
      drawPulse();
    };
  };
}
