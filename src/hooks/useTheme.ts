import { useEffect, useState } from "react";

export type ThemeMode = "light" | "dark";

export function useTheme() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window === "undefined") return "light";
    try {
      const stored = window.localStorage.getItem("studio-theme");
      if (stored === "dark" || stored === "light") return stored;
    } catch {
      // Ignore storage access errors in restricted/sandboxed contexts
    }
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      // Installed PWA window title bar stays brand yellow in both themes.
      themeMeta.setAttribute("content", "#fbbf24");
    }
    try {
      window.localStorage.setItem("studio-theme", theme);
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"));

  return { theme, setTheme, toggleTheme };
}
