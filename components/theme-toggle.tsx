"use client";

import { useState } from "react";
import { THEMES, THEME_COOKIE, THEME_MAX_AGE, type Theme } from "@/lib/theme";

const LABELS: Record<Theme, { icon: string; label: string }> = {
  light: { icon: "☀️", label: "Light" },
  system: { icon: "🖥️", label: "System" },
  dark: { icon: "🌙", label: "Dark" },
};

// Outside the component: it changes the page itself, not React state.
function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.remove(...THEMES);
  root.classList.add(theme);
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${THEME_MAX_AGE}; samesite=lax`;
}

// Three-way switch: Light, System (follow the device) and Dark. It swaps the
// class on <html> right away and remembers the choice in a cookie, which the
// root layout reads on the next page load.
export function ThemeToggle({ initial, className = "" }: { initial: Theme; className?: string }) {
  const [theme, setTheme] = useState<Theme>(initial);

  function choose(next: Theme) {
    setTheme(next);
    applyTheme(next);
  }

  return (
    <div
      role="radiogroup"
      aria-label="Color theme"
      className={`inline-flex rounded-full bg-zinc-900/[0.05] p-0.5 dark:bg-white/[0.07] ${className}`}
    >
      {THEMES.map((option) => {
        const selected = option === theme;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={selected}
            title={LABELS[option].label}
            onClick={() => choose(option)}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition ${
              selected
                ? "bg-surface text-zinc-900 shadow-sm dark:text-white"
                : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
            }`}
          >
            <span aria-hidden>{LABELS[option].icon}</span>
            <span>{LABELS[option].label}</span>
          </button>
        );
      })}
    </div>
  );
}
