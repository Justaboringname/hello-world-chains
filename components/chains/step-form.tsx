"use client";

import { startTransition, useActionState, useId, useState, type FormEvent } from "react";
import { ActionMessage } from "@/components/action-message";
import { inputClass, labelClass, primaryButtonClass, secondaryButtonClass, textareaClass } from "@/components/form-styles";
import type { ActionState } from "@/lib/action-state";
import { IDLE } from "@/lib/action-state";
import { NAME_MAX, OUTPUT_FORMAT_MAX, PROMPT_MAX, type Model, type Step } from "@/lib/chains";
import { PLACEHOLDERS, placeholderWarnings } from "@/lib/prompts";

type Action = (state: ActionState, formData: FormData) => Promise<ActionState>;

// Adds a step, or edits one. `stepOrder` is where it will run, for the
// placeholder warnings ({previous} means nothing in step 1). `isLast` says
// whether this step writes the captions.
export function StepForm({
  action,
  models,
  step,
  stepOrder,
  isLast,
  positions,
  onDone,
  onCancel,
  submitLabel,
}: {
  action: Action;
  models: Model[];
  step?: Step;
  stepOrder: number;
  isLast: boolean;
  // For a new step: where it can go (1..n+1). Omitted when editing.
  positions?: number;
  onDone?: () => void;
  onCancel?: () => void;
  submitLabel: string;
}) {
  const id = useId();
  const [state, formAction, pending] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (result.status === "success") onDone?.();
    return result;
  }, IDLE);
  const [systemPrompt, setSystemPrompt] = useState(step?.system_prompt ?? "");
  const [userPrompt, setUserPrompt] = useState(step?.user_prompt ?? "");
  const [modelId, setModelId] = useState(step?.model_id ? String(step.model_id) : "");
  // null: at the end, however many steps there are by the time it's saved.
  const [picked, setPicked] = useState<number | null>(null);
  const position = picked !== null && positions && picked <= positions ? picked : (positions ?? stepOrder);

  const order = positions ? position : stepOrder;
  const lastHere = positions ? position === positions : isLast;
  const warnings = [...new Set([...placeholderWarnings(systemPrompt, order), ...placeholderWarnings(userPrompt, order)])];
  const model = models.find((m) => String(m.id) === modelId);
  const takesTemperature = model?.supports_temperature ?? false;

  // By hand rather than <form action>, which resets the form after every
  // submit: a failed save should keep what was typed.
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={labelClass}>
          Step name
          <input
            name="name"
            required
            maxLength={NAME_MAX}
            defaultValue={step?.name}
            placeholder="e.g. Describe the photo"
            className={inputClass}
          />
        </label>
        <label className={labelClass}>
          Model
          <select
            name="model_id"
            value={modelId}
            onChange={(event) => setModelId(event.target.value)}
            className={inputClass}
          >
            <option value="">No model (Gemini Flash-Lite answers)</option>
            {models.map((m) => (
              <option key={m.id} value={m.id} disabled={!m.is_active && String(m.id) !== modelId}>
                {m.name} · {m.api_model_id}
                {m.is_active ? "" : " (inactive)"}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {positions ? (
          <label className={labelClass}>
            Position
            <select
              name="position"
              value={position}
              onChange={(event) => setPicked(Number(event.target.value))}
              className={inputClass}
            >
              {Array.from({ length: positions }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n === positions ? `Step ${n} (at the end)` : `Step ${n}`}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className={labelClass}>
          Temperature <span className="font-normal text-zinc-500 dark:text-zinc-400">(optional, 0–2)</span>
          <input
            name="temperature"
            inputMode="decimal"
            defaultValue={step?.temperature ?? ""}
            placeholder={takesTemperature ? "Model default" : "Not used by this model"}
            className={inputClass}
          />
          {!takesTemperature && (
            <span className="mt-1 block text-xs font-normal text-zinc-500 dark:text-zinc-400">
              {model ? "This model" : "The default model"} reasons before answering and doesn&apos;t take a
              temperature, so it&apos;s saved but not sent.
            </span>
          )}
        </label>
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          name="sends_image"
          defaultChecked={step?.sends_image ?? order === 1}
          className="mt-0.5 h-4 w-4 rounded border-zinc-300 dark:border-zinc-700"
        />
        <span>
          <span className="font-medium">Send the photo with this step</span>
          <span className="block text-zinc-500 dark:text-zinc-400">
            Usually only the first step looks at the photo; later steps work from its description.
          </span>
        </span>
      </label>

      <label className={labelClass}>
        System prompt <span className="font-normal text-zinc-500 dark:text-zinc-400">(optional: who the model is, the rules)</span>
        <textarea
          name="system_prompt"
          maxLength={PROMPT_MAX}
          value={systemPrompt}
          onChange={(event) => setSystemPrompt(event.target.value)}
          rows={5}
          className={textareaClass}
        />
      </label>
      <label className={labelClass}>
        User prompt <span className="font-normal text-zinc-500 dark:text-zinc-400">(what this step asks)</span>
        <textarea
          name="user_prompt"
          required
          maxLength={PROMPT_MAX}
          value={userPrompt}
          onChange={(event) => setUserPrompt(event.target.value)}
          rows={5}
          aria-describedby={`${id}-placeholders`}
          className={textareaClass}
        />
      </label>

      <details id={`${id}-placeholders`} className="rounded-xl bg-zinc-100 px-4 py-3 text-sm dark:bg-zinc-900">
        <summary className="cursor-pointer font-medium">Placeholders you can use</summary>
        <dl className="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-[auto_1fr]">
          {PLACEHOLDERS.map((p) => (
            <div key={p.token} className="contents">
              <dt className="font-mono text-xs leading-5">{p.token}</dt>
              <dd className="text-zinc-600 dark:text-zinc-400">{p.what}</dd>
            </div>
          ))}
        </dl>
      </details>

      {warnings.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {warnings.map((warning) => (
            <li key={warning}>⚠️ {warning}</li>
          ))}
        </ul>
      )}

      <label className={labelClass}>
        What it returns <span className="font-normal text-zinc-500 dark:text-zinc-400">(a note for people)</span>
        <input
          name="output_format"
          maxLength={OUTPUT_FORMAT_MAX}
          defaultValue={step?.output_format ?? ""}
          placeholder={lastHere ? 'JSON {"captions": [5 strings]}' : "Plain text: a description of the photo"}
          className={inputClass}
        />
        <span className="mt-1 block text-xs font-normal text-zinc-500 dark:text-zinc-400">
          {lastHere
            ? "This is the last step, so it's asked for JSON captions (up to 5 are kept)."
            : "Steps before the last answer in plain text; the next step gets it as {previous}."}
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "Saving…" : submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={pending} className={secondaryButtonClass}>
            Cancel
          </button>
        )}
        <ActionMessage state={state} />
      </div>
    </form>
  );
}
