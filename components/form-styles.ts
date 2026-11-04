// Form styles shared by every editor in the tool.

export const inputClass =
  "mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base font-normal focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60 sm:text-sm dark:border-zinc-700 dark:bg-zinc-900";

export const textareaClass = `${inputClass} min-h-28 font-mono text-sm leading-relaxed sm:text-xs`;

export const labelClass = "block text-sm font-medium";

export const primaryButtonClass =
  "rounded-full bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-zinc-700 disabled:cursor-wait disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200";

export const secondaryButtonClass =
  "rounded-full border border-zinc-300 px-3 py-1.5 text-sm font-medium transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800";

export const dangerButtonClass =
  "rounded-full border border-red-300 px-4 py-2 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40";
