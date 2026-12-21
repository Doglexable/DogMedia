import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { renderSubtitleCue } from "./subtitle-cue-content";

const text = (value) => ({ nodeType: 3, textContent: value });
const element = (name, ...children) => ({ nodeType: 1, nodeName: name.toUpperCase(), childNodes: children });

describe("subtitle cue content", () => {
  it("renders WebVTT inline formatting and decoded text", () => {
    const cue = { getCueAsHTML: () => ({ childNodes: [element("i", text("Hello & goodbye")), text(" "), element("b", text("again"))] }) };
    expect(renderToStaticMarkup(<span>{renderSubtitleCue(cue)}</span>)).toBe("<span><i>Hello &amp; goodbye</i> <b>again</b></span>");
  });

  it("drops unsafe elements and attributes while keeping spoken text", () => {
    const cue = { getCueAsHTML: () => ({ childNodes: [element("script", text("alert(1)")), element("i", text("Safe")), element("v", text(" voice"))] }) };
    expect(renderToStaticMarkup(<span>{renderSubtitleCue(cue)}</span>)).toBe("<span><i>Safe</i> voice</span>");
  });
});
