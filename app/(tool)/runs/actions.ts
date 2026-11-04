"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { requireAdmin } from "@/lib/auth";
import { RUN_COLUMNS, RUN_STEP_COLUMNS, type Run, type RunStep } from "@/lib/chains";
import { STEP_DEADLINE_MS, StepModelError, parseCaptions, runModel } from "@/lib/llm";
import { formatExamples, formatTerms, renderPrompt, usesPlaceholder, type Example, type Term } from "@/lib/prompts";
import { fail, isId } from "@/lib/records";
import { PHOTO_BUCKET, PHOTO_MAX_BYTES, PHOTO_TYPES, isRunPhoto, photoUrl, runPhotoPath } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

// A run goes one request per step: startRun copies the chain's steps into a
// new run, then the browser calls runStep for each one in order, and each
// answer is saved as it comes back. The server reads earlier answers from the
// database, never from the browser. Each request stays well inside the
// page's 60 s, however long the chain is.

export type StartedRun =
  | { status: "error"; message: string }
  | { status: "started"; runId: number; steps: { order: number; name: string }[] };

export type StepResult =
  | { status: "error"; message: string }
  | {
      status: "succeeded" | "failed";
      order: number;
      output: string | null;
      answeredBy: string | null;
      note: string | null;
      error: string | null;
      durationMs: number;
      captions: string[] | null; // after the last step
      done: boolean;
    };

const OUTPUT_MAX = 20_000;
const ERROR_MAX = 1_000;
const NOTE_MAX = 500;
const LOCATION_MAX = 60;
const EXAMPLES_IN_PROMPT = 20;
const TERMS_IN_PROMPT = 60;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

function startError(message: string): StartedRun {
  return { status: "error", message };
}

function stepFail(message: string): StepResult {
  return { status: "error", message };
}

async function stepsOf(runId: number) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("prompt_chain_run_steps")
    .select("step_order, name")
    .eq("run_id", runId)
    .order("step_order");
  return ((data ?? []) as { step_order: number; name: string }[]).map((s) => ({ order: s.step_order, name: s.name }));
}

// START ------------------------------------------------------------------------

// On a photo already in the app.
export async function startRun(chainId: number, generationId: number): Promise<StartedRun> {
  await requireAdmin();
  if (!isId(chainId)) return startError("That chain doesn't exist.");
  if (!isId(generationId)) return startError("Pick a photo first.");

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("start_prompt_chain_run", {
    p_chain_id: chainId,
    p_generation_id: generationId,
  });
  if (error) return startError(error.code === "P0002" || error.code === "22023" ? error.message : `Couldn't start: ${error.message}`);
  const runId = Number(data);
  revalidatePath("/runs");
  return { status: "started", runId, steps: await stepsOf(runId) };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// The declared type is only what the request claims; the first bytes say
// what the file really is, before it goes in a public bucket.
function sniffImageType(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "image/png";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

// On a photo uploaded for the test. It goes in the runner's own folder of the
// photos bucket, under chain-runs/, and never into the main app's feed.
export async function startRunWithUpload(chainId: number, formData: FormData): Promise<StartedRun> {
  const admin = await requireAdmin();
  if (!isId(chainId)) return startError("That chain doesn't exist.");
  const photo = formData.get("photo");
  const locationValue = formData.get("location");
  const location = typeof locationValue === "string" ? locationValue.replace(/\s+/g, " ").trim() : "";
  if (!(photo instanceof File) || photo.size === 0) return startError("Choose a photo first.");
  if (!PHOTO_TYPES.includes(photo.type) || photo.size > PHOTO_MAX_BYTES) {
    return startError("Choose a JPEG, PNG or WebP photo under 3 MB.");
  }
  if (location.length > LOCATION_MAX) return startError(`Keep the location to ${LOCATION_MAX} characters.`);
  const bytes = Buffer.from(await photo.arrayBuffer());
  if (sniffImageType(bytes) !== photo.type) return startError("That file isn't a JPEG, PNG or WebP photo.");

  const supabase = await createClient();
  const path = runPhotoPath(admin.userId, photo.type);
  const { error: uploadError } = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(path, bytes, { contentType: photo.type, cacheControl: "31536000" });
  if (uploadError) return startError(`Upload failed: ${uploadError.message}`);

  const { data, error } = await supabase.rpc("start_prompt_chain_run", {
    p_chain_id: chainId,
    p_image_path: path,
    p_location: location || null,
  });
  if (error) {
    // Don't leave a photo no run points to. Best effort.
    await supabase.storage.from(PHOTO_BUCKET).remove([path]);
    return startError(error.code === "P0002" || error.code === "22023" ? error.message : `Couldn't start: ${error.message}`);
  }
  const runId = Number(data);
  revalidatePath("/runs");
  return { status: "started", runId, steps: await stepsOf(runId) };
}

// RUN ONE STEP -------------------------------------------------------------------

async function loadImage(path: string) {
  const response = await fetch(photoUrl(path), { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new StepModelError("The photo couldn't be loaded. It may have been deleted.");
  const mimeType = (response.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!IMAGE_TYPES.includes(mimeType)) throw new StepModelError("The photo isn't a JPEG, PNG, WebP or GIF.");
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > 5 * 1024 * 1024) throw new StepModelError("The photo is too large to send.");
  return { data, mimeType };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

// After a step's answer is saved: a failed step skips the rest and fails the
// run; a successful last step finishes it with the captions. Guarded on the
// run still running, so doing it twice changes nothing. Returns false when a
// write didn't go through, and calling runStep again for the same step then
// finishes the job (see below).
async function finishRun(supabase: Supabase, runId: number, step: RunStep, isLast: boolean) {
  if (step.status === "failed") {
    const skipped = await supabase
      .from("prompt_chain_run_steps")
      .update({ status: "skipped" })
      .eq("run_id", runId)
      .gt("step_order", step.step_order)
      .eq("status", "pending");
    const failed = await supabase
      .from("prompt_chain_runs")
      .update({ status: "failed", error: `Step ${step.step_order} (${step.name}): ${step.error}`.slice(0, ERROR_MAX) })
      .eq("id", runId)
      .eq("status", "running");
    return !skipped.error && !failed.error;
  }
  if (step.status === "succeeded" && isLast) {
    const { error } = await supabase
      .from("prompt_chain_runs")
      .update({ status: "succeeded", captions: parseCaptions(step.output ?? "") })
      .eq("id", runId)
      .eq("status", "running");
    return !error;
  }
  return true;
}

function revalidateRun(runId: number, chainId: number) {
  revalidatePath("/");
  revalidatePath("/runs");
  revalidatePath(`/runs/${runId}`);
  revalidatePath(`/chains/${chainId}`);
  revalidatePath(`/chains/${chainId}/media`);
}

export async function runStep(runId: number, stepOrder: number): Promise<StepResult> {
  // Everything below, model calls included, has to fit in the page's 60 s.
  const deadlineAt = Date.now() + STEP_DEADLINE_MS;
  await requireAdmin();
  if (!isId(runId) || !Number.isInteger(stepOrder) || stepOrder < 1) return stepFail("That step doesn't exist.");

  const supabase = await createClient();
  const [runResult, stepsResult] = await Promise.all([
    supabase.from("prompt_chain_runs").select(RUN_COLUMNS).eq("id", runId).maybeSingle(),
    supabase.from("prompt_chain_run_steps").select(RUN_STEP_COLUMNS).eq("run_id", runId).order("step_order"),
  ]);
  if (runResult.error || stepsResult.error) return stepFail("Couldn't load the run. Please try again.");
  const run = runResult.data as Run | null;
  const steps = (stepsResult.data ?? []) as RunStep[];
  if (!run) return stepFail("That run was deleted.");
  const step = steps.find((s) => s.step_order === stepOrder);
  if (!step) return stepFail("That step doesn't exist.");
  const isLast = stepOrder === steps.length;

  // Asked again for a step that already answered (a lost response, a second
  // tab, a resumed page): hand back what was saved, and finish the run if
  // that didn't happen the first time.
  if (step.status === "succeeded" || step.status === "failed") {
    if (run.status === "running") {
      if (!(await finishRun(supabase, runId, step, isLast))) {
        return stepFail("The answer is saved, but the run couldn't be finished. Try again.");
      }
      if (step.status === "failed" || isLast) revalidateRun(runId, run.chain_id);
    }
    return {
      status: step.status,
      order: stepOrder,
      output: step.output,
      answeredBy: step.answered_by,
      note: step.note,
      error: step.error,
      durationMs: step.duration_ms ?? 0,
      captions: step.status === "succeeded" && isLast ? parseCaptions(step.output ?? "") : null,
      done: step.status === "failed" || isLast,
    };
  }
  if (run.status !== "running") return stepFail("This run has already finished.");
  if (step.status !== "pending") return stepFail("This step was skipped because an earlier one failed.");
  const earlier = steps.filter((s) => s.step_order < stepOrder);
  if (earlier.some((s) => s.status !== "succeeded")) return stepFail("The steps before this one have to finish first.");

  // The glossary and the saved examples, only when the prompts ask for them.
  const prompts = `${step.system_prompt}\n${step.user_prompt}`;
  const [termsResult, examplesResult] = await Promise.all([
    usesPlaceholder(prompts, "terms")
      ? supabase.from("terms").select("term, definition, example").order("term").limit(TERMS_IN_PROMPT)
      : Promise.resolve({ data: [] }),
    usesPlaceholder(prompts, "examples")
      ? supabase
          .from("ai_generation_examples")
          .select("caption, image_description")
          .or(`chain_id.eq.${run.chain_id},chain_id.is.null`)
          .order("created_at", { ascending: false })
          .limit(EXAMPLES_IN_PROMPT)
      : Promise.resolve({ data: [] }),
  ]);
  const context = {
    stepOrder,
    outputs: new Map(earlier.map((s) => [s.step_order, s.output ?? ""])),
    location: run.location,
    terms: formatTerms((termsResult.data ?? []) as Term[]),
    examples: formatExamples((examplesResult.data ?? []) as Example[]),
  };
  const renderedSystem = renderPrompt(step.system_prompt, context);
  const renderedUser = renderPrompt(step.user_prompt, context);

  const started = Date.now();
  let output: string | null = null;
  let answeredBy: string | null = null;
  let note: string | null = null;
  let error: string | null = null;
  let captions: string[] | null = null;
  try {
    const image = step.sends_image ? await loadImage(run.image_path) : null;
    const answer = await runModel({
      apiModelId: step.api_model_id,
      system: renderedSystem,
      prompt: renderedUser,
      image,
      temperature: step.temperature === null ? null : Number(step.temperature),
      wantCaptions: isLast,
    }, deadlineAt);
    output = answer.text.slice(0, OUTPUT_MAX);
    answeredBy = answer.answeredBy;
    note = answer.note?.slice(0, NOTE_MAX) ?? null;
    if (isLast) {
      captions = parseCaptions(answer.text);
      if (!captions.length) {
        error = 'The last step didn\'t return any captions. It has to answer with JSON like {"captions": ["…"]}.';
        captions = null;
      }
    }
  } catch (caught) {
    if (!(caught instanceof StepModelError)) console.error(`Run ${runId} step ${stepOrder} failed`, caught);
    error = caught instanceof StepModelError ? caught.message : "Something went wrong running this step.";
  }
  const durationMs = Date.now() - started;
  const succeeded = error === null;

  // Only a step still pending is saved, so a double click can't run it twice.
  const { data: saved, error: saveError } = await supabase
    .from("prompt_chain_run_steps")
    .update({
      status: succeeded ? "succeeded" : "failed",
      rendered_system_prompt: renderedSystem,
      rendered_user_prompt: renderedUser,
      answered_by: answeredBy,
      note,
      output,
      error: error?.slice(0, ERROR_MAX) ?? null,
      duration_ms: durationMs,
    })
    .eq("run_id", runId)
    .eq("step_order", stepOrder)
    .eq("status", "pending")
    .select("step_order");
  if (saveError) return stepFail(`Couldn't save the answer: ${saveError.message}`);
  // Another request answered this step first; ask again for what it saved.
  if (!saved?.length) return stepFail("This step is already running in another tab. Try again in a moment.");

  const done = !succeeded || isLast;
  const savedStep: RunStep = { ...step, status: succeeded ? "succeeded" : "failed", output, error };
  if (!(await finishRun(supabase, runId, savedStep, isLast))) {
    return stepFail("The answer is saved, but the run couldn't be finished. Try again.");
  }
  if (done) revalidateRun(runId, run.chain_id);

  return {
    status: succeeded ? "succeeded" : "failed",
    order: stepOrder,
    output,
    answeredBy,
    note,
    error,
    durationMs,
    captions,
    done,
  };
}

// EXAMPLES -----------------------------------------------------------------------

// The professor's idea: pick the funny ones out of a batch and feed them back
// in. Saves one of a run's captions to ai_generation_examples for its chain,
// where {examples} picks it up. The caption comes from the saved run, not the
// browser.
export async function saveExample(runId: number, index: number): Promise<ActionState> {
  await requireAdmin();
  if (!isId(runId) || !Number.isInteger(index) || index < 0) return fail("That caption doesn't exist.");

  const supabase = await createClient();
  const [runResult, firstStepResult] = await Promise.all([
    supabase.from("prompt_chain_runs").select("chain_id, captions, location").eq("id", runId).maybeSingle(),
    supabase
      .from("prompt_chain_run_steps")
      .select("sends_image, output, status")
      .eq("run_id", runId)
      .eq("step_order", 1)
      .maybeSingle(),
  ]);
  const run = runResult.data as { chain_id: number; captions: string[]; location: string | null } | null;
  if (!run) return fail("That run was deleted.");
  const caption = run.captions[index];
  if (!caption) return fail("That caption doesn't exist.");

  // What the photo shows, for the example: step 1's description when step 1
  // looked at the photo and didn't write the captions itself.
  const first = firstStepResult.data as { sends_image: boolean; output: string | null; status: string } | null;
  const described =
    first?.sends_image && first.status === "succeeded" && first.output && run.captions.length && !first.output.trim().startsWith("{")
      ? first.output.replace(/\s+/g, " ").trim()
      : null;
  const imageDescription = (described ?? (run.location ? `A photo taken at ${run.location}` : `The photo from run #${runId}`)).slice(0, 300);

  const { data: existing } = await supabase
    .from("ai_generation_examples")
    .select("id")
    .eq("chain_id", run.chain_id)
    .eq("caption", caption)
    .limit(1);
  if (existing?.length) return { status: "success", message: "Already saved." };

  const { error } = await supabase.from("ai_generation_examples").insert({
    chain_id: run.chain_id,
    image_description: imageDescription,
    caption,
    notes: `Saved from run #${runId} in the prompt chain tool`,
  });
  if (error) return fail(`Couldn't save: ${error.message}`);

  revalidatePath(`/runs/${runId}`);
  revalidatePath(`/chains/${run.chain_id}/media`);
  return { status: "success", message: "Saved. {examples} will include it." };
}

// DELETE -------------------------------------------------------------------------

// The run and its steps. A photo uploaded for it goes too, unless something
// else still shows it; a photo from the app always stays.
export async function deleteRun(runId: number): Promise<ActionState> {
  await requireAdmin();
  if (!isId(runId)) return fail("That run doesn't exist.");

  const supabase = await createClient();
  const { data: run } = await supabase
    .from("prompt_chain_runs")
    .select("chain_id, image_path, generation_id")
    .eq("id", runId)
    .maybeSingle();
  if (!run) return fail("That run was already deleted.");
  const { chain_id: chainId, image_path: imagePath, generation_id: generationId } = run as {
    chain_id: number;
    image_path: string;
    generation_id: number | null;
  };

  const { data, error } = await supabase.from("prompt_chain_runs").delete().eq("id", runId).select("id");
  if (error) return fail(`Couldn't delete: ${error.message}`);
  if (!data?.length) return fail("That run was not found, or you're not allowed to delete it.");

  if (generationId === null && isRunPhoto(imagePath)) {
    // HEAD requests carry no error body, so a missing count means the check
    // failed, and the file stays.
    const { count } = await supabase
      .from("prompt_chain_runs")
      .select("id", { count: "exact", head: true })
      .eq("image_path", imagePath);
    if (count === 0) {
      const { error: removeError } = await supabase.storage.from(PHOTO_BUCKET).remove([imagePath]);
      if (removeError) console.warn(`Deleted run ${runId}, but not its photo ${imagePath}`, removeError);
    }
  }

  revalidatePath("/");
  revalidatePath("/runs");
  revalidatePath(`/chains/${chainId}`);
  revalidatePath(`/chains/${chainId}/media`);
  redirect(`/chains/${chainId}/media?deleted=1`);
}
