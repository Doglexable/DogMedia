import { describe, expect, it } from "vitest";
import { fitVideo, mobileCueBottom } from "./subtitle-layout";

describe("mobile subtitle layout", () => {
  it("centers 16:9, 4:3, and portrait images inside the player", () => {
    expect(fitVideo(360, 640, 1920, 1080)).toEqual({ left: 0, top: 218.75, width: 360, height: 202.5 });
    expect(fitVideo(360, 640, 1440, 1080)).toEqual({ left: 0, top: 185, width: 360, height: 270 });
    expect(fitVideo(1200, 720, 1080, 1920)).toEqual({ left: 397.5, top: 0, width: 405, height: 720 });
  });

  it("moves cues above native controls without leaving the picture", () => {
    expect(mobileCueBottom(202.5)).toBe(90);
    expect(mobileCueBottom(720, "higher")).toBe(115.2);
  });
});
