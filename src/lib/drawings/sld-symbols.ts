/**
 * @react-pdf SVG symbol functions for battery system single-line diagrams.
 * Each function returns a positioned <G> group containing geometric elements.
 * Uses SvgLabel pattern from FloorPlanPDF.tsx for text labels.
 * Simplified representations recognizable to engineers — not full IEC 60617.
 *
 * EBATT-045 Sprint 2.
 */
import React from 'react';
import { Rect, Line, G, Circle, Text as SvgTextBase } from '@react-pdf/renderer';

/** SVG Text wrapper — @react-pdf SVGTextProps omits fontSize but renderer supports it. */
interface SvgLabelProps {
  x: number;
  y: number;
  fill: string;
  fontSize: number;
  textAnchor?: 'start' | 'middle' | 'end';
  children?: React.ReactNode;
}

export function SvgLabel({ x, y, fill, fontSize, textAnchor, children }: SvgLabelProps): React.ReactElement {
  const extraProps = { fontSize } as Record<string, number>;
  return React.createElement(SvgTextBase, { x, y, fill, textAnchor, ...extraProps }, children);
}

/** Color constants for SLD elements. */
export const SLD_COLORS = {
  busBar: '#1e40af',
  busBarFill: '#3b82f6',
  battery: '#16a34a',
  batteryFill: '#22c55e',
  switch: '#dc2626',
  breaker: '#9333ea',
  breakerFill: '#a855f7',
  charger: '#ea580c',
  chargerFill: '#f97316',
  ground: '#475569',
  wire: '#334155',
  label: '#1e293b',
  annotation: '#64748b',
  terminal: '#0f172a',
} as const;

/** DC bus bar — thick horizontal line with voltage label. */
export function BusBar(
  x: number, y: number, length: number, label: string
): React.ReactElement {
  return React.createElement(G, { transform: `translate(${x}, ${y})` },
    React.createElement(Rect, {
      x: 0, y: -4, width: length, height: 8,
      fill: SLD_COLORS.busBarFill, stroke: SLD_COLORS.busBar, strokeWidth: 1.5,
    }),
    React.createElement(SvgLabel, {
      x: length / 2, y: -10, fill: SLD_COLORS.busBar, fontSize: 9, textAnchor: 'middle' as const,
    }, label),
  );
}

/** Battery cell block — rectangle with +/- terminal indicators. */
export function BatteryCellBlock(
  x: number, y: number, width: number, height: number, label?: string
): React.ReactElement {
  return React.createElement(G, { transform: `translate(${x}, ${y})` },
    React.createElement(Rect, {
      x: 0, y: 0, width, height,
      fill: SLD_COLORS.batteryFill, stroke: SLD_COLORS.battery, strokeWidth: 1,
      opacity: 0.85,
    }),
    // + terminal indicator (top)
    React.createElement(SvgLabel, {
      x: width / 2, y: 8, fill: '#ffffff', fontSize: 7, textAnchor: 'middle' as const,
    }, '+'),
    // - terminal indicator (bottom)
    React.createElement(SvgLabel, {
      x: width / 2, y: height - 2, fill: '#ffffff', fontSize: 7, textAnchor: 'middle' as const,
    }, '-'),
    // Optional label
    label ? React.createElement(SvgLabel, {
      x: width + 6, y: height / 2 + 3, fill: SLD_COLORS.annotation, fontSize: 7, textAnchor: 'start' as const,
    }, label) : null,
  );
}

/** Battery string — vertical stack of cell blocks with series connections. */
export function BatteryString(
  x: number, y: number, cellCount: number, cellWidth: number, cellHeight: number
): React.ReactElement {
  const maxVisibleCells = 12;
  const showEllipsis = cellCount > maxVisibleCells;
  const visibleCells = showEllipsis ? 6 : Math.min(cellCount, maxVisibleCells);
  const gap = 2;
  const elements: React.ReactElement[] = [];

  // Top cells
  const topCells = showEllipsis ? 3 : visibleCells;
  for (let i = 0; i < topCells; i++) {
    elements.push(
      React.createElement(Rect, {
        key: `cell-top-${i}`,
        x: 0, y: i * (cellHeight + gap), width: cellWidth, height: cellHeight,
        fill: SLD_COLORS.batteryFill, stroke: SLD_COLORS.battery, strokeWidth: 0.8,
        opacity: 0.85,
      })
    );
  }

  if (showEllipsis) {
    // Ellipsis gap
    const ellipsisY = topCells * (cellHeight + gap) + 4;
    elements.push(
      React.createElement(SvgLabel, {
        key: 'ellipsis',
        x: cellWidth / 2, y: ellipsisY + 10, fill: SLD_COLORS.label, fontSize: 10, textAnchor: 'middle' as const,
      }, ':')
    );
    elements.push(
      React.createElement(SvgLabel, {
        key: 'cell-count',
        x: cellWidth + 6, y: ellipsisY + 10, fill: SLD_COLORS.annotation, fontSize: 7, textAnchor: 'start' as const,
      }, `${cellCount} cells`)
    );

    // Bottom cells (after ellipsis)
    const bottomStartY = ellipsisY + 22;
    for (let i = 0; i < 3; i++) {
      elements.push(
        React.createElement(Rect, {
          key: `cell-bot-${i}`,
          x: 0, y: bottomStartY + i * (cellHeight + gap), width: cellWidth, height: cellHeight,
          fill: SLD_COLORS.batteryFill, stroke: SLD_COLORS.battery, strokeWidth: 0.8,
          opacity: 0.85,
        })
      );
    }
  }

  // + terminal at top
  elements.push(
    React.createElement(SvgLabel, {
      key: 'terminal-plus',
      x: -8, y: 8, fill: SLD_COLORS.terminal, fontSize: 10, textAnchor: 'end' as const,
    }, '+')
  );

  // - terminal at bottom
  const totalHeight = getBatteryStringHeight(cellCount, cellHeight, gap);
  elements.push(
    React.createElement(SvgLabel, {
      key: 'terminal-minus',
      x: -8, y: totalHeight - 2, fill: SLD_COLORS.terminal, fontSize: 10, textAnchor: 'end' as const,
    }, '-')
  );

  return React.createElement(G, { transform: `translate(${x}, ${y})` }, ...elements);
}

/** Calculate the total height of a battery string rendering. */
export function getBatteryStringHeight(cellCount: number, cellHeight: number, gap: number): number {
  const maxVisibleCells = 12;
  if (cellCount > maxVisibleCells) {
    // 3 top cells + ellipsis gap (26pt) + 3 bottom cells
    return 3 * (cellHeight + gap) + 26 + 3 * (cellHeight + gap);
  }
  return Math.min(cellCount, maxVisibleCells) * (cellHeight + gap) - gap;
}

/** Disconnect switch — angled line with gap (open switch symbol). */
export function DisconnectSwitch(
  x: number, y: number, size: number, label?: string
): React.ReactElement {
  return React.createElement(G, { transform: `translate(${x}, ${y})` },
    // Fixed contact (bottom)
    React.createElement(Circle, {
      cx: size / 2, cy: size, r: 3,
      fill: SLD_COLORS.switch, stroke: SLD_COLORS.switch, strokeWidth: 1,
    }),
    // Moving contact (angled line from bottom circle to top-right)
    React.createElement(Line, {
      x1: size / 2, y1: size - 3,
      x2: size / 2 + size * 0.35, y2: 2,
      stroke: SLD_COLORS.switch, strokeWidth: 2,
    }),
    // Fixed contact (top)
    React.createElement(Circle, {
      cx: size / 2, cy: 0, r: 3,
      fill: 'none', stroke: SLD_COLORS.switch, strokeWidth: 1,
    }),
    // Label
    label ? React.createElement(SvgLabel, {
      x: size + 6, y: size / 2 + 3, fill: SLD_COLORS.annotation, fontSize: 7, textAnchor: 'start' as const,
    }, label) : null,
  );
}

/** Circuit breaker — rectangle with X marking. */
export function CircuitBreaker(
  x: number, y: number, width: number, height: number, label?: string
): React.ReactElement {
  return React.createElement(G, { transform: `translate(${x}, ${y})` },
    React.createElement(Rect, {
      x: 0, y: 0, width, height,
      fill: SLD_COLORS.breakerFill, stroke: SLD_COLORS.breaker, strokeWidth: 1.5,
      opacity: 0.3,
    }),
    // X marking
    React.createElement(Line, {
      x1: 2, y1: 2, x2: width - 2, y2: height - 2,
      stroke: SLD_COLORS.breaker, strokeWidth: 1.5,
    }),
    React.createElement(Line, {
      x1: width - 2, y1: 2, x2: 2, y2: height - 2,
      stroke: SLD_COLORS.breaker, strokeWidth: 1.5,
    }),
    // Label
    label ? React.createElement(SvgLabel, {
      x: width + 6, y: height / 2 + 3, fill: SLD_COLORS.annotation, fontSize: 7, textAnchor: 'start' as const,
    }, label) : null,
  );
}

/** Charger symbol — rectangle with AC/DC label. */
export function ChargerSymbol(
  x: number, y: number, size: number, label?: string
): React.ReactElement {
  return React.createElement(G, { transform: `translate(${x}, ${y})` },
    React.createElement(Rect, {
      x: 0, y: 0, width: size, height: size * 0.75,
      fill: SLD_COLORS.chargerFill, stroke: SLD_COLORS.charger, strokeWidth: 1.5,
      opacity: 0.3,
    }),
    // AC input label (left)
    React.createElement(SvgLabel, {
      x: 4, y: size * 0.45, fill: SLD_COLORS.charger, fontSize: 7, textAnchor: 'start' as const,
    }, 'AC'),
    // DC output label (right)
    React.createElement(SvgLabel, {
      x: size - 4, y: size * 0.45, fill: SLD_COLORS.charger, fontSize: 7, textAnchor: 'end' as const,
    }, 'DC'),
    // Divider line
    React.createElement(Line, {
      x1: size / 2, y1: 2, x2: size / 2, y2: size * 0.75 - 2,
      stroke: SLD_COLORS.charger, strokeWidth: 1, strokeDasharray: '2,2',
    }),
    // Label
    label ? React.createElement(SvgLabel, {
      x: size + 6, y: size * 0.4, fill: SLD_COLORS.annotation, fontSize: 7, textAnchor: 'start' as const,
    }, label) : null,
  );
}

/** Ground symbol — 3 decreasing horizontal lines (IEC ground). */
export function GroundSymbol(
  x: number, y: number, size: number
): React.ReactElement {
  const lineSpacing = size * 0.2;
  return React.createElement(G, { transform: `translate(${x}, ${y})` },
    // Vertical stem
    React.createElement(Line, {
      x1: size / 2, y1: 0, x2: size / 2, y2: lineSpacing,
      stroke: SLD_COLORS.ground, strokeWidth: 1.5,
    }),
    // Top line (widest)
    React.createElement(Line, {
      x1: 0, y1: lineSpacing, x2: size, y2: lineSpacing,
      stroke: SLD_COLORS.ground, strokeWidth: 2,
    }),
    // Middle line
    React.createElement(Line, {
      x1: size * 0.2, y1: lineSpacing * 2, x2: size * 0.8, y2: lineSpacing * 2,
      stroke: SLD_COLORS.ground, strokeWidth: 2,
    }),
    // Bottom line (narrowest)
    React.createElement(Line, {
      x1: size * 0.35, y1: lineSpacing * 3, x2: size * 0.65, y2: lineSpacing * 3,
      stroke: SLD_COLORS.ground, strokeWidth: 2,
    }),
  );
}

/** Map battery type codes to display names. */
export function getBatteryTypeLabel(batteryType: string): string {
  const labels: Record<string, string> = {
    vrla: 'VRLA (Valve-Regulated Lead-Acid)',
    vla: 'VLA (Vented Lead-Acid)',
    lithium: 'LiFePO4 (Lithium Iron Phosphate)',
    nicad: 'NiCd (Nickel-Cadmium)',
  };
  return labels[batteryType] ?? batteryType.toUpperCase();
}
