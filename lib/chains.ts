// Chains, steps and runs as the pages read them, and the limits the
// database enforces (supabase/week7.sql and week8.sql). Shared by the browser
// and the server.

export const SLUG_PATTERN = /^[a-z0-9-]{1,40}$/;
export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 300;
export const PROMPT_MAX = 8000;
export const OUTPUT_FORMAT_MAX = 300;
export const MAX_STEPS = 10;

export type Chain = {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  created_at: string;
};

export type Model = {
  id: number;
  name: string;
  api_model_id: string;
  supports_temperature: boolean;
  is_active: boolean;
};

export type Step = {
  id: number;
  chain_id: number;
  step_order: number;
  name: string;
  model_id: number | null;
  temperature: number | null;
  system_prompt: string;
  user_prompt: string;
  output_format: string | null;
  sends_image: boolean;
};

export const STEP_COLUMNS =
  "id, chain_id, step_order, name, model_id, temperature, system_prompt, user_prompt, output_format, sends_image";

export type RunStatus = "running" | "succeeded" | "failed";
export type RunStepStatus = "pending" | "succeeded" | "failed" | "skipped";

export type Run = {
  id: number;
  chain_id: number;
  chain_name: string;
  generation_id: number | null;
  image_path: string;
  location: string | null;
  status: RunStatus;
  error: string | null;
  captions: string[];
  created_at: string;
  finished_at: string | null;
};

export const RUN_COLUMNS =
  "id, chain_id, chain_name, generation_id, image_path, location, status, error, captions, created_at, finished_at";

export type RunStep = {
  run_id: number;
  step_order: number;
  name: string;
  model_name: string | null;
  api_model_id: string | null;
  temperature: number | null;
  sends_image: boolean;
  system_prompt: string;
  user_prompt: string;
  output_format: string | null;
  status: RunStepStatus;
  rendered_system_prompt: string | null;
  rendered_user_prompt: string | null;
  answered_by: string | null;
  note: string | null;
  output: string | null;
  error: string | null;
  duration_ms: number | null;
  finished_at: string | null;
};

export const RUN_STEP_COLUMNS =
  "run_id, step_order, name, model_name, api_model_id, temperature, sends_image, system_prompt, user_prompt, output_format, status, rendered_system_prompt, rendered_user_prompt, answered_by, note, output, error, duration_ms, finished_at";

// "my-new-chain" from "My new chain!", for the slug box's suggestion.
export function slugify(name: string) {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

// The main app's four vibes are chains too: its photos point at them by slug.
export const MAIN_APP_VIBES = ["midwest", "online", "columbia", "newyorker"];

export function formatDuration(ms: number | null) {
  if (ms === null) return "–";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}
