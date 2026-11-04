// Light, dark, or whatever the device is set to. The choice lives in a cookie
// so the server renders <html> with the right class and nothing flashes;
// "system" is resolved by CSS (prefers-color-scheme), so it also follows the
// device when that changes at sunset, without any script.
export const THEMES = ["light", "system", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_COOKIE = "theme";
export const THEME_MAX_AGE = 60 * 60 * 24 * 365;

export function parseTheme(value: unknown): Theme {
  return THEMES.includes(value as Theme) ? (value as Theme) : "system";
}
