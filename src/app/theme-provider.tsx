"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";

type Theme = { primary: string; secondary?: string; background?: string };

export const defaultTheme: Theme = { primary: "#246456" };

const themeKey = "nexnote:theme-v1";
const darkModeKey = "nexnote:dark-mode";
const hexColor = /^#[\da-f]{6}$/i;

function readTheme(): Theme {
  const saved = localStorage.getItem(themeKey);
  const legacy = saved === null;
  const value: unknown = JSON.parse(saved ?? localStorage.getItem("notely:theme-v3") ?? localStorage.getItem("notely:theme-v2") ?? "null");
  if (!value || typeof value !== "object") return defaultTheme;

  const { primary, secondary, background } = value as Partial<Theme>;
  if (typeof primary !== "string" || !hexColor.test(primary)) return defaultTheme;

  const legacyDefault =
    (primary === "#70283f" && secondary === "#d3a0ad" && background === "#fffafb") ||
    (primary === "#9a5c1e" && secondary === "#e5bd7c" && background === "#fffdf8");
  if (legacy && legacyDefault) return defaultTheme;

  return {
    primary: primary.toLowerCase(),
    secondary: typeof secondary === "string" && hexColor.test(secondary) ? secondary : undefined,
    background: typeof background === "string" && hexColor.test(background) ? background : undefined,
  };
}

const ThemeContext = createContext<{
  theme: Theme;
  darkMode: boolean;
  setTheme: (theme: Theme) => boolean;
  setDarkMode: (darkMode: boolean) => boolean;
} | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, updateTheme] = useState(defaultTheme);
  const [darkMode, updateDarkMode] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        updateDarkMode(localStorage.getItem(darkModeKey) === "true");
        updateTheme(readTheme());
      } catch {
        // The default palette also works when settings cannot be read.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--theme-color", theme.primary);
    if (theme.secondary) root.style.setProperty("--theme-soft-override", theme.secondary);
    else root.style.removeProperty("--theme-soft-override");
    if (theme.background) root.style.setProperty("--theme-background-override", theme.background);
    else root.style.removeProperty("--theme-background-override");
    root.dataset.theme = darkMode ? "dark" : "light";
  }, [darkMode, theme]);

  function setTheme(nextTheme: Theme) {
    updateTheme(nextTheme);
    try {
      localStorage.setItem(themeKey, JSON.stringify(nextTheme));
      return true;
    } catch {
      return false;
    }
  }

  function setDarkMode(nextDarkMode: boolean) {
    updateDarkMode(nextDarkMode);
    try {
      localStorage.setItem(darkModeKey, String(nextDarkMode));
      return true;
    } catch {
      return false;
    }
  }

  return <ThemeContext.Provider value={{ theme, darkMode, setTheme, setDarkMode }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("useTheme requires a ThemeProvider");
  return theme;
}
