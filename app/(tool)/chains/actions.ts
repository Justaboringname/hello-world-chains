"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { requireAdmin } from "@/lib/auth";
import {
  DESCRIPTION_MAX,
  MAX_STEPS,
  NAME_MAX,
  OUTPUT_FORMAT_MAX,
  PROMPT_MAX,
  SLUG_PATTERN,
} from "@/lib/chains";
import { databaseError, fail, invalid, isId, multiLine, oneLine, optionalId, tooLong, type Parsed } from "@/lib/records";
import { PHOTO_BUCKET, isRunPhoto } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

// Every action here is a public POST endpoint. requireAdmin() decides who may
// call it; RLS, the column grants and the step functions in week8.sql decide
// what it can touch. Ids come from the browser, so they're checked again.

function revalidateChain(chainId: number | null) {
  revalidatePath("/");
  if (chainId) {
    revalidatePath(`/chains/${chainId}`);
    revalidatePath(`/chains/${chainId}/run`);
  }
}

// Postgres errors the step functions raise on purpose carry a sentence meant
// for people: P0002 (not found) and 22023 (not allowed right now).
function stepError(action: "save" | "delete", error: { code?: string; message: string }) {
  if (error.code === "P0002" || error.code === "22023") return fail(error.message);
  if (error.code === "PGRST202") return fail("The step functions are missing. Run supabase/week8.sql first.");
  return databaseError(action, error, { what: "step" });
}

// CHAINS -----------------------------------------------------------------------

type ChainFields = { name: string; description: string | null };

function readChain(formData: FormData): Parsed<ChainFields> {
  const name = oneLine(formData, "name");
  const description = oneLine(formData, "description") || null;
  if (!name) return invalid("Give the chain a name.");
  const error = tooLong("name", name, NAME_MAX) ?? (description && tooLong("description", description, DESCRIPTION_MAX));
  if (error) return invalid(error);
  return { ok: true, row: { name, description } };
}

export async function createChain(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = readChain(formData);
  if (!parsed.ok) return fail(parsed.error);
  const slug = oneLine(formData, "slug").toLowerCase();
  if (!SLUG_PATTERN.test(slug)) {
    return fail("The slug can only use lowercase letters, digits and dashes (up to 40).");
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("prompt_chains")
    .insert({ slug, ...parsed.row })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return fail("A chain with that slug already exists. Pick another one.");
    return databaseError("save", error, { what: "chain" });
  }

  revalidateChain(null);
  redirect(`/chains/${(data as { id: number }).id}?created=1`);
}

export async function updateChain(chainId: number, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  if (!isId(chainId)) return fail("That chain doesn't exist.");
  const parsed = readChain(formData);
  if (!parsed.ok) return fail(parsed.error);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("prompt_chains")
    .update(parsed.row)
    .eq("id", chainId)
    .select("id");
  if (error) return databaseError("save", error, { what: "chain" });
  // RLS hides rows it won't let you change instead of raising an error.
  if (!data?.length) return fail("That chain was not found. It may have been deleted.");

  revalidateChain(chainId);
  return { status: "success", message: "Saved." };
}

// Its steps, runs and mix row go with it (on delete cascade), and so do its
// saved examples: left behind with no chain, {examples} would feed them to
// every other chain. Test photos uploaded for its runs go too, unless another
// chain's run still shows them; photos from the app always stay.
export async function deleteChain(chainId: number): Promise<ActionState> {
  await requireAdmin();
  if (!isId(chainId)) return fail("That chain doesn't exist.");

  const supabase = await createClient();
  const { data: runs } = await supabase
    .from("prompt_chain_runs")
    .select("image_path")
    .eq("chain_id", chainId)
    .is("generation_id", null);
  const uploaded = [
    ...new Set(((runs ?? []) as { image_path: string }[]).map((r) => r.image_path).filter(isRunPhoto)),
  ];

  const { error: examplesError } = await supabase.from("ai_generation_examples").delete().eq("chain_id", chainId);
  if (examplesError) return fail(`Couldn't delete the chain's examples: ${examplesError.message}`);

  const { data, error } = await supabase.from("prompt_chains").delete().eq("id", chainId).select("id");
  if (error) return databaseError("delete", error, { what: "chain" });
  if (!data?.length) return fail("That chain was already deleted.");

  if (uploaded.length) {
    // What other runs still use, now that this chain's runs are gone.
    const { data: stillUsed, error: usedError } = await supabase
      .from("prompt_chain_runs")
      .select("image_path")
      .in("image_path", uploaded);
    if (!usedError) {
      const keep = new Set(((stillUsed ?? []) as { image_path: string }[]).map((r) => r.image_path));
      const orphans = uploaded.filter((path) => !keep.has(path));
      if (orphans.length) {
        const { error: removeError } = await supabase.storage.from(PHOTO_BUCKET).remove(orphans);
        if (removeError) console.warn(`Deleted chain ${chainId}, but not its test photos`, removeError);
      }
    }
  }

  revalidateChain(chainId);
  revalidatePath("/runs");
  redirect("/?deleted=1");
}

// STEPS ------------------------------------------------------------------------

type StepFields = {
  name: string;
  model_id: number | null;
  temperature: number | null;
  system_prompt: string;
  user_prompt: string;
  output_format: string | null;
  sends_image: boolean;
};

function readStep(formData: FormData): Parsed<StepFields> {
  const name = oneLine(formData, "name");
  const systemPrompt = multiLine(formData, "system_prompt");
  const userPrompt = multiLine(formData, "user_prompt");
  const outputFormat = oneLine(formData, "output_format") || null;
  const modelId = optionalId(formData, "model_id");
  const temperatureText = oneLine(formData, "temperature");

  if (!name) return invalid("Give the step a name.");
  if (!userPrompt) return invalid("Write the user prompt: it's what the step asks the model.");
  if (modelId === undefined) return invalid("That model doesn't exist. Reload the page and try again.");
  const error =
    tooLong("name", name, NAME_MAX) ??
    tooLong("system prompt", systemPrompt, PROMPT_MAX) ??
    tooLong("user prompt", userPrompt, PROMPT_MAX) ??
    (outputFormat && tooLong("output note", outputFormat, OUTPUT_FORMAT_MAX));
  if (error) return invalid(error);

  let temperature: number | null = null;
  if (temperatureText) {
    // numeric(3, 2) from 0 to 2, so at most two decimals.
    if (!/^\d(\.\d{1,2})?$/.test(temperatureText) || Number(temperatureText) > 2) {
      return invalid("Temperature is a number from 0 to 2, like 0.7. Leave it empty for the model's default.");
    }
    temperature = Number(temperatureText);
  }

  return {
    ok: true,
    row: {
      name,
      model_id: modelId,
      temperature,
      system_prompt: systemPrompt,
      user_prompt: userPrompt,
      output_format: outputFormat,
      sends_image: formData.get("sends_image") === "on",
    },
  };
}

export async function addStep(chainId: number, _prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  if (!isId(chainId)) return fail("That chain doesn't exist.");
  const parsed = readStep(formData);
  if (!parsed.ok) return fail(parsed.error);
  const positionText = oneLine(formData, "position");
  const position = positionText ? Number(positionText) : null;
  if (position !== null && (!Number.isInteger(position) || position < 1 || position > MAX_STEPS)) {
    return fail("Pick where the step goes.");
  }

  const step = parsed.row;
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_prompt_chain_step", {
    p_chain_id: chainId,
    p_name: step.name,
    p_model_id: step.model_id,
    p_temperature: step.temperature,
    p_system_prompt: step.system_prompt,
    p_user_prompt: step.user_prompt,
    p_output_format: step.output_format,
    p_sends_image: step.sends_image,
    p_position: position,
  });
  if (error) return stepError("save", error);

  revalidateChain(chainId);
  return { status: "success", message: "Step added." };
}

export async function updateStep(
  chainId: number,
  stepId: number,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  if (!isId(chainId) || !isId(stepId)) return fail("That step doesn't exist.");
  const parsed = readStep(formData);
  if (!parsed.ok) return fail(parsed.error);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("prompt_chain_steps")
    .update(parsed.row)
    .eq("id", stepId)
    .eq("chain_id", chainId)
    .select("id");
  if (error) return stepError("save", error);
  if (!data?.length) return fail("That step was not found. It may have been deleted.");

  revalidateChain(chainId);
  return { status: "success", message: "Saved." };
}

// Move a step to a new position; the ones in between shift by one.
export async function moveStep(chainId: number, stepId: number, position: number): Promise<ActionState> {
  await requireAdmin();
  if (!isId(chainId) || !isId(stepId)) return fail("That step doesn't exist.");
  if (!Number.isInteger(position) || position < 1 || position > MAX_STEPS) return fail("That isn't a position.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("move_prompt_chain_step", { p_step_id: stepId, p_position: position });
  if (error) return stepError("save", error);

  revalidateChain(chainId);
  return { status: "success", message: "Moved." };
}

export async function deleteStep(chainId: number, stepId: number): Promise<ActionState> {
  await requireAdmin();
  if (!isId(chainId) || !isId(stepId)) return fail("That step doesn't exist.");

  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_prompt_chain_step", { p_step_id: stepId });
  if (error) return stepError("delete", error);

  revalidateChain(chainId);
  return { status: "success", message: "Step deleted." };
}
