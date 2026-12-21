import { describe, expect, it } from "vitest";
import { getMediaGridLayout } from "./media-grid-layout";

describe("media browse grid layout", () => {
  it("keeps video thumbnails readable and photos in a gallery on phone, tablet, and desktop widths", () => {
    expect(getMediaGridLayout(350, "video").columns).toBe(1);
    expect(getMediaGridLayout(350, "photo").columns).toBe(2);
    expect(getMediaGridLayout(728, "video").columns).toBe(2);
    expect(getMediaGridLayout(728, "photo").columns).toBe(4);
    expect(getMediaGridLayout(1240, "video").columns).toBe(4);
    expect(getMediaGridLayout(1240, "photo").columns).toBe(7);
  });

  it("keeps the music list to one column", () => {
    expect(getMediaGridLayout(1240, "audio").columns).toBe(1);
  });
});
