import { useCallback, useEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleHalfStroke } from "@fortawesome/free-solid-svg-icons/faCircleHalfStroke";
import { faMoon } from "@fortawesome/free-solid-svg-icons/faMoon";
import { faSun } from "@fortawesome/free-solid-svg-icons/faSun";
import { runThemeViewTransition } from "../utils/view-transitions";

const THEME_MODES = ["system", "light", "dark"];

function getStoredThemeMode() {
  const mode = localStorage.getItem("theme") || document.documentElement.dataset.themeMode || "system";
  return THEME_MODES.includes(mode) ? mode : "system";
}

function resolveThemeMode(mode) {
  if (mode === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return mode;
}

function applyThemeMode(mode) {
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.dataset.theme = resolveThemeMode(mode);
  localStorage.setItem("theme", mode);
}

export function ThemeToggle({ style, className, showPrefix = true }) {
  const [mode, setMode] = useState(getStoredThemeMode);

  useEffect(() => {
    applyThemeMode(mode);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncSystemTheme = () => {
      if (getStoredThemeMode() === "system") {
        document.documentElement.dataset.theme = resolveThemeMode("system");
      }
    };

    media.addEventListener("change", syncSystemTheme);
    return () => media.removeEventListener("change", syncSystemTheme);
  }, []);

  const toggle = useCallback((event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const next = THEME_MODES[(THEME_MODES.indexOf(mode) + 1) % THEME_MODES.length];
    runThemeViewTransition(() => {
      applyThemeMode(next);
      setMode(next);
    }, {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
  }, [mode]);

  return (
    <button
      type="button"
      className={className}
      style={style}
      onClick={toggle}
      aria-label={`Theme: ${mode}. Switch theme`}
      title={`Theme: ${mode}`}
    >
      <FontAwesomeIcon icon={mode === "light" ? faSun : mode === "dark" ? faMoon : faCircleHalfStroke} aria-hidden="true" />
      <span>{showPrefix ? "Theme: " : ""}{mode[0].toUpperCase() + mode.slice(1)}</span>
    </button>
  );
}
