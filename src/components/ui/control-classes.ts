/**
 * Pure class-string helpers for the site kit's form controls.
 *
 * No React, no DOM, no imports: every function is a pure string builder, so the
 * module can be used from server or client components. The site kit (`Button`,
 * `Input`, `Select`, `Textarea`) consumes these helpers now; the interview
 * surfaces and the five sibling programme items consume them later.
 */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";
export type Tone = "muted" | "error" | "warn" | "ok";

export interface ButtonClassOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconOnly?: boolean;
  disabled?: boolean;
}

/**
 * The disabled treatment every kit button gets from its `disabled` attribute (not from the
 * `disabled` option alone): a muted `--surface-deep` fill, `--ink-2` label (8.34:1 on
 * `--surface-deep`), explicit opacity 1 and `:disabled:hover` overrides, so a hover style never
 * shows on a disabled button. `disabled:` carries one more pseudo-class than the variant's base
 * classes and `disabled:hover:` one more than its `hover:` classes, so the treatment wins by
 * specificity, not by stylesheet order.
 */
const BUTTON_DISABLED =
  "disabled:bg-surface-deep disabled:text-ink-2 disabled:border-rim-hair-low" +
  " disabled:opacity-100 disabled:hover:bg-surface-deep disabled:hover:opacity-100" +
  " disabled:cursor-not-allowed";

const BUTTON_BASE =
  "ui-button inline-flex items-center justify-center rounded-sm font-sans transition-colors min-h-[44px] focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2 " +
  BUTTON_DISABLED;

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-rim text-surface-deep hover:bg-rim-deep focus-visible:bg-rim-deep",
  secondary:
    "bg-surface-raised border border-rim-hair text-ink hover:bg-surface focus-visible:bg-surface",
  ghost: "bg-transparent text-ink hover:bg-surface focus-visible:bg-surface",
  danger: "bg-fault text-surface-deep hover:opacity-90 focus-visible:opacity-90",
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "px-3 py-1.5 text-sm",
  md: "px-4 py-2 text-base",
  lg: "px-5 py-3 text-lg",
};

export function buttonClassName(options: ButtonClassOptions = {}): string {
  const { variant = "primary", size = "md", iconOnly = false, disabled = false } = options;
  return [
    BUTTON_BASE,
    iconOnly ? "min-w-[44px]" : "",
    BUTTON_VARIANTS[variant],
    BUTTON_SIZES[size],
    disabled ? "cursor-not-allowed" : "cursor-pointer",
  ]
    .filter(Boolean)
    .join(" ");
}

export interface FieldClassOptions {
  invalid?: boolean;
}

export function fieldClassName(options: FieldClassOptions = {}): string {
  return [
    "w-full min-h-[44px] px-3 bg-surface border text-ink font-sans rounded-sm",
    "transition-colors placeholder:text-ink-4",
    "focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2 focus-visible:outline-none",
    options.invalid ? "border-fault" : "border-rim-hair",
  ].join(" ");
}

/** Native file inputs: the selector button mirrors `buttonClassName({variant:"secondary"})`. */
export function fileInputClassName(): string {
  return [
    "mt-2 text-base text-ink",
    "file:mr-3 file:cursor-pointer file:rounded-sm file:border file:border-solid file:border-rim-hair",
    "file:bg-surface-raised file:text-ink file:text-base file:px-4 file:py-2 file:min-h-[44px]",
  ].join(" ");
}

export function choiceClassName(): string {
  return "flex min-h-11 items-center gap-3 cursor-pointer";
}

export function choiceControlClassName(): string {
  return "h-5 w-5 shrink-0 accent-rim";
}

const TONE_CLASSES: Record<Tone, string> = {
  muted: "text-ink-2",
  error: "text-fault",
  warn: "text-warn",
  ok: "text-ok",
};

export function toneTextClassName(tone: Tone): string {
  return TONE_CLASSES[tone];
}
