import { useEffect } from "react";

const activeLocks = new WeakMap();

export function acquireModalScrollLock(doc = globalThis.document, win = globalThis.window) {
  if (!doc?.documentElement || !doc?.body || !win) return () => {};
  const existing = activeLocks.get(doc);
  if (existing) {
    existing.count += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release(doc, existing);
    };
  }

  const root = doc.documentElement.style;
  const body = doc.body.style;
  const saved = {
    rootOverflow: root.overflow,
    bodyOverflow: body.overflow,
    position: body.position,
    top: body.top,
    left: body.left,
    right: body.right,
    width: body.width,
    scrollX: win.scrollX || 0,
    scrollY: win.scrollY || 0,
  };
  const lock = { count: 1, saved, win };
  activeLocks.set(doc, lock);
  root.overflow = "hidden";
  body.overflow = "hidden";
  body.position = "fixed";
  body.top = `-${saved.scrollY}px`;
  body.left = "0";
  body.right = "0";
  body.width = "100%";

  let released = false;
  return () => {
    if (released) return;
    released = true;
    release(doc, lock);
  };
}

function release(doc, lock) {
  lock.count -= 1;
  if (lock.count > 0 || activeLocks.get(doc) !== lock) return;
  activeLocks.delete(doc);
  const root = doc.documentElement.style;
  const body = doc.body.style;
  root.overflow = lock.saved.rootOverflow;
  body.overflow = lock.saved.bodyOverflow;
  body.position = lock.saved.position;
  body.top = lock.saved.top;
  body.left = lock.saved.left;
  body.right = lock.saved.right;
  body.width = lock.saved.width;
  lock.win.scrollTo(lock.saved.scrollX, lock.saved.scrollY);
}

export function useModalScrollLock(active = true) {
  useEffect(() => {
    if (!active) return undefined;
    return acquireModalScrollLock();
  }, [active]);
}
