import { useState, useEffect } from "react";

export const SETTINGS_KEYS = {
  AUTOPLAY_NEXT: "pfs:setting-autoplay-next",
  SHOW_LYRICS_TRANSLATION: "pfs:setting-show-lyrics-translation",
  AUTOSCROLL_LYRICS: "pfs:setting-autoscroll-lyrics",
  ANIMATED_BARS: "pfs:setting-animated-bars",
  AUTO_RESUME: "pfs:setting-auto-resume",
  KEYBOARD_SHORTCUTS: "pfs:setting-keyboard-shortcuts",
  HIGH_QUALITY: "pfs:setting-high-quality",
  COMPACT_SIDEBAR: "pfs:setting-compact-sidebar",
};

export const DEFAULT_SETTINGS = {
  [SETTINGS_KEYS.AUTOPLAY_NEXT]: true,
  [SETTINGS_KEYS.SHOW_LYRICS_TRANSLATION]: true,
  [SETTINGS_KEYS.AUTOSCROLL_LYRICS]: true,
  [SETTINGS_KEYS.ANIMATED_BARS]: true,
  [SETTINGS_KEYS.AUTO_RESUME]: true,
  [SETTINGS_KEYS.KEYBOARD_SHORTCUTS]: true,
  [SETTINGS_KEYS.HIGH_QUALITY]: true,
  [SETTINGS_KEYS.COMPACT_SIDEBAR]: false,
};

export function getAppSetting(key) {
  if (typeof window === "undefined" || !window.localStorage) {
    return DEFAULT_SETTINGS[key] ?? true;
  }
  const val = window.localStorage.getItem(key);
  if (val === null) {
    if (key === SETTINGS_KEYS.HIGH_QUALITY) {
      return window.localStorage.getItem("pfs:media-quality") !== "med";
    }
    return DEFAULT_SETTINGS[key] ?? true;
  }
  return val === "true";
}

export function syncDocumentSettings() {
  if (typeof document === "undefined" || !document.documentElement) return;
  document.documentElement.dataset.animatedBars = String(getAppSetting(SETTINGS_KEYS.ANIMATED_BARS));
  document.documentElement.dataset.compactSidebar = String(getAppSetting(SETTINGS_KEYS.COMPACT_SIDEBAR));
}

if (typeof window !== "undefined") {
  syncDocumentSettings();
}

export function setAppSetting(key, value) {
  if (typeof window === "undefined" || !window.localStorage) return;
  const boolVal = Boolean(value);
  window.localStorage.setItem(key, String(boolVal));
  syncDocumentSettings();
  window.dispatchEvent(new CustomEvent("pfs:settings-updated", { detail: { key, value: boolVal } }));
}

export function getAllAppSettings() {
  const settings = {};
  for (const [prop, key] of Object.entries(SETTINGS_KEYS)) {
    settings[prop] = getAppSetting(key);
  }
  return settings;
}

export function useAppSetting(key) {
  const [val, setVal] = useState(() => getAppSetting(key));

  useEffect(() => {
    function handleUpdate(e) {
      if (!e.detail || e.detail.key === key) {
        setVal(getAppSetting(key));
      }
    }
    window.addEventListener("pfs:settings-updated", handleUpdate);
    return () => window.removeEventListener("pfs:settings-updated", handleUpdate);
  }, [key]);

  return [val, (newVal) => setAppSetting(key, newVal)];
}
