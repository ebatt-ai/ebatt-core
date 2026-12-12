import { describe, it, expect } from "vitest";
import {
  buttonClassName,
  choiceClassName,
  choiceControlClassName,
  fieldClassName,
  fileInputClassName,
  toneTextClassName,
} from "@/components/ui/control-classes";

describe("buttonClassName", () => {
  it("should_default_to_primary_md_with_base_and_cursor_classes", () => {
    const classes = buttonClassName();
    expect(classes).toContain("ui-button");
    expect(classes).toContain("bg-rim");
    expect(classes).toContain("text-surface-deep");
    expect(classes).toContain("min-h-[44px]");
    expect(classes).toContain("cursor-pointer");
    expect(classes).not.toContain("min-w-[44px]");
  });

  it("should_render_each_variant_background", () => {
    expect(buttonClassName({ variant: "primary" })).toContain("bg-rim");
    expect(buttonClassName({ variant: "secondary" })).toContain("bg-surface-raised");
    expect(buttonClassName({ variant: "ghost" })).toContain("bg-transparent");
    expect(buttonClassName({ variant: "danger" })).toContain("bg-fault");
    expect(buttonClassName({ variant: "danger" })).toContain("text-surface-deep");
  });

  it("should_render_each_size_padding_and_text", () => {
    expect(buttonClassName({ size: "sm" })).toContain("px-3 py-1.5 text-sm");
    expect(buttonClassName({ size: "md" })).toContain("px-4 py-2 text-base");
    expect(buttonClassName({ size: "lg" })).toContain("px-5 py-3 text-lg");
  });

  it("should_add_min_width_only_when_icon_only", () => {
    expect(buttonClassName({ iconOnly: true })).toContain("min-w-[44px]");
    expect(buttonClassName({ iconOnly: false })).not.toContain("min-w-[44px]");
  });

  it("should_apply_the_disabled_treatment_and_keep_cursor_not_allowed", () => {
    const classes = buttonClassName({ disabled: true });
    expect(classes).toContain("disabled:bg-surface-deep");
    expect(classes).toContain("disabled:text-ink-2");
    expect(classes).toContain("disabled:opacity-100");
    expect(classes).toContain("cursor-not-allowed");
    expect(classes).not.toContain("opacity-50");
    expect(classes).not.toContain("cursor-pointer");
  });

  it("should_style_a_disabled_element_from_its_attribute_without_the_flag", () => {
    const classes = buttonClassName({ variant: "danger" });
    expect(classes).toContain("disabled:bg-surface-deep");
    expect(classes).toContain("disabled:text-ink-2");
    expect(classes).toContain("disabled:opacity-100");
    expect(classes).toContain("cursor-pointer");
  });
});

describe("fileInputClassName", () => {
  it("should_mirror_the_secondary_button_on_the_file_selector", () => {
    const tokens = fileInputClassName().split(" ");
    const expected = [
      "mt-2", "text-base", "text-ink",
      "file:bg-surface-raised", "file:border", "file:border-solid", "file:border-rim-hair",
      "file:text-ink", "file:rounded-sm", "file:min-h-[44px]", "file:px-4", "file:py-2",
      "file:text-base",
    ];
    for (const token of expected) expect(tokens, `missing ${token}`).toContain(token);
  });
});

describe("fieldClassName", () => {
  it("should_use_rim_hair_border_by_default", () => {
    const classes = fieldClassName();
    expect(classes).toContain("border-rim-hair");
    expect(classes).not.toContain("border-fault");
  });

  it("should_use_fault_border_when_invalid", () => {
    const classes = fieldClassName({ invalid: true });
    expect(classes).toContain("border-fault");
    expect(classes).not.toContain("border-rim-hair");
  });
});

describe("choiceClassName", () => {
  it("should_provide_a_44px_choice_row", () => {
    expect(choiceClassName()).toContain("min-h-11");
  });
});

describe("choiceControlClassName", () => {
  it("should_size_the_choice_control_with_a_rim_accent", () => {
    const classes = choiceControlClassName();
    expect(classes).toContain("h-5 w-5");
    expect(classes).toContain("accent-rim");
  });
});

describe("toneTextClassName", () => {
  it("should_map_each_tone_to_its_text_class", () => {
    expect(toneTextClassName("muted")).toBe("text-ink-2");
    expect(toneTextClassName("error")).toBe("text-fault");
    expect(toneTextClassName("warn")).toBe("text-warn");
    expect(toneTextClassName("ok")).toBe("text-ok");
  });
});
