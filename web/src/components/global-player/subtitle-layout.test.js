import { describe, expect, it } from "vitest";
import { containedVideoRect, subtitleBottomInset } from "./subtitle-layout";

describe("subtitle placement", () => {
  it("fits landscape and portrait videos within a wide stage", () => {
    expect(containedVideoRect(1200, 720, 1920, 1080)).toEqual({ left: 0, top: 22.5, width: 1200, height: 675 });
    const portrait = containedVideoRect(1200, 720, 1080, 1920);
    expect(portrait).toEqual({ left: 397.5, top: 0, width: 405, height: 720 });
  });

  it("keeps captions clear of the image edge and visible controls", () => {
    expect(subtitleBottomInset(320, false)).toBeGreaterThanOrEqual(24);
    expect(subtitleBottomInset(675, true)).toBe(112);
    expect(subtitleBottomInset(675, false, true)).toBe(108);
    expect(subtitleBottomInset(675, true, true)).toBe(112);
  });
});
