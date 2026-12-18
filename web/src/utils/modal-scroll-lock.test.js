import { describe, expect, it, vi } from "vitest";
import { acquireModalScrollLock } from "./modal-scroll-lock";

function fakePage() {
  const doc = {
    documentElement: { style: { overflow: "auto" } },
    body: { style: { overflow: "scroll", position: "relative", top: "2px", left: "4px", right: "", width: "80%" } },
  };
  const win = { scrollX: 12, scrollY: 340, scrollTo: vi.fn() };
  return { doc, win };
}

describe("modal scroll lock", () => {
  it("freezes the page and restores its original styles and scroll position", () => {
    const { doc, win } = fakePage();
    const originalRoot = { ...doc.documentElement.style };
    const originalBody = { ...doc.body.style };
    const unlock = acquireModalScrollLock(doc, win);
    expect(doc.documentElement.style.overflow).toBe("hidden");
    expect(doc.body.style).toMatchObject({ overflow: "hidden", position: "fixed", top: "-340px", width: "100%" });
    unlock();
    expect(doc.documentElement.style).toEqual(originalRoot);
    expect(doc.body.style).toEqual(originalBody);
    expect(win.scrollTo).toHaveBeenCalledWith(12, 340);
    unlock();
    expect(win.scrollTo).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])("keeps the page locked until both stacked modals close (first closes first: %s)", (firstClosesFirst) => {
    const { doc, win } = fakePage();
    const unlockFirst = acquireModalScrollLock(doc, win);
    const unlockSecond = acquireModalScrollLock(doc, win);
    (firstClosesFirst ? unlockFirst : unlockSecond)();
    expect(doc.body.style.position).toBe("fixed");
    expect(win.scrollTo).not.toHaveBeenCalled();
    (firstClosesFirst ? unlockSecond : unlockFirst)();
    expect(doc.body.style.position).toBe("relative");
    expect(win.scrollTo).toHaveBeenCalledTimes(1);
  });
});
