import type { Config } from "tailwindcss";

export default {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        // Cosmic backdrop tokens
        bg: {
          deep: "var(--bg-deep)",
          mid: "var(--bg-mid)",
          near: "var(--bg-near)",
          panel: "var(--bg-panel)",
        },
        // Atmospheric rim tokens
        rim: {
          DEFAULT: "var(--rim)",
          deep: "var(--rim-deep)",
          glow: "var(--rim-glow)",
          soft: "var(--rim-soft)",
          hair: "var(--rim-hair)",
          "hair-low": "var(--rim-hair-low)",
        },
        // Warm accent tokens
        warm: {
          DEFAULT: "var(--warm)",
          deep: "var(--warm-deep)",
          soft: "var(--warm-soft)",
        },
        // Ink scale tokens
        ink: {
          DEFAULT: "var(--ink)",
          bright: "var(--ink-bright)",
          2: "var(--ink-2)",
          3: "var(--ink-3)",
          4: "var(--ink-4)",
        },
        // Glass surface tokens
        surface: {
          DEFAULT: "var(--surface)",
          deep: "var(--surface-deep)",
          raised: "var(--surface-raised)",
        },
        // Status tokens
        ok: "var(--ok)",
        warn: "var(--warn)",
        fault: "var(--fault)",
        idle: "var(--idle)",
      },
      fontFamily: {
        display: ["var(--font-display)", "Georgia", "serif"],
        sans: [
          "var(--font-sans)",
          '"Helvetica Neue"',
          "Helvetica",
          "Arial",
          "sans-serif",
        ],
        mono: ["var(--font-mono)", '"JetBrains Mono"', "monospace"],
      },
      boxShadow: {
        rim: "0 0 14px var(--rim-soft)",
        "rim-glow": "0 0 22px var(--rim), 0 0 44px var(--rim-soft)",
      },
      borderRadius: {
        none: "0",
        sm: "2px",
        pill: "9999px",
      },
      keyframes: {
        "subtle-pulse": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.7" },
        },
        shimmer: {
          "0%": { transform: "translateX(-100%)" },
          "100%": { transform: "translateX(400%)" },
        },
      },
      animation: {
        "subtle-pulse": "subtle-pulse 3s ease-in-out infinite",
        shimmer: "shimmer 1.5s ease-in-out infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;
