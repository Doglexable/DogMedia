import { useEffect } from "react";

/**
 * Clamps a positioned dropup/popover horizontally inside the viewport using
 * `--panel-shift-x`, and bounds its `max-height` so it never clips off the top.
 */
export function usePopoverClamp(panelRef, active, { margin = 12, deps = [] } = {}) {
  useEffect(() => {
    if (!active) return;

    function clamp() {
      const panel = panelRef.current;
      if (!panel) return;
      panel.style.setProperty("--panel-shift-x", "0px");
      panel.style.removeProperty("max-height");

      const rect = panel.getBoundingClientRect();
      const rotatedRoot = panel.closest(".video-player-root");
      const isRotatedLandscape = Boolean(
        rotatedRoot &&
        window.matchMedia?.("(max-width: 767px) and (orientation: portrait)")?.matches
      );
      const isRotatedCcw = isRotatedLandscape && rotatedRoot.classList.contains("video-player-root--rotate-ccw");
      let shiftX = 0;

      if (isRotatedLandscape) {
        if (isRotatedCcw) {
          if (rect.bottom > window.innerHeight - margin) {
            shiftX = rect.bottom - (window.innerHeight - margin);
          } else if (rect.top < margin) {
            shiftX = rect.top - margin;
          }
        } else if (rect.top < margin) {
          shiftX = margin - rect.top;
        } else if (rect.bottom > window.innerHeight - margin) {
          shiftX = window.innerHeight - margin - rect.bottom;
        }
      } else if (rect.left < margin) {
        shiftX = margin - rect.left;
      } else if (rect.right > window.innerWidth - margin) {
        shiftX = window.innerWidth - margin - rect.right;
      }

      panel.style.setProperty("--panel-shift-x", `${Math.round(shiftX)}px`);

      if (isRotatedLandscape) {
        if (isRotatedCcw) {
          const available = Math.floor(rect.right - margin);
          if (available > 80 && rect.left < margin) {
            panel.style.maxHeight = `${available}px`;
          }
        } else {
          const available = Math.floor(window.innerWidth - margin - rect.left);
          if (available > 80 && rect.right > window.innerWidth - margin) {
            panel.style.maxHeight = `${available}px`;
          }
        }
      } else {
        const availableTop = Math.floor(rect.bottom - margin);
        if (availableTop > 80 && rect.top < margin) {
          panel.style.maxHeight = `${availableTop}px`;
        }
      }
    }

    const frame = requestAnimationFrame(clamp);
    window.addEventListener("resize", clamp);
    window.addEventListener("orientationchange", clamp);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", clamp);
      window.removeEventListener("orientationchange", clamp);
    };
  }, [active, margin, panelRef, ...deps]);
}
