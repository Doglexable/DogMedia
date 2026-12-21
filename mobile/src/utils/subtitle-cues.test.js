import { describe, expect, it } from "vitest";
import { parseWebVtt } from "./subtitle-cues";

describe("WebVTT mobile cues", () => {
  it("parses timed dialogue without rendering markup", () => {
    expect(parseWebVtt("WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.250 align:center\n<i>Hello</i>\nWorld\n\n")).toEqual([
      { start: 1, end: 3.25, text: "Hello\nWorld" },
    ]);
  });
});
