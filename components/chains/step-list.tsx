"use client";

import { useState, useTransition } from "react";
import { addStep, deleteStep, moveStep, updateStep } from "@/app/(tool)/chains/actions";
import { StepForm } from "@/components/chains/step-form";
import { primaryButtonClass, secondaryButtonClass } from "@/components/form-styles";
import { Badge } from "@/components/ui";
import { MAX_STEPS, type Model, type Step } from "@/lib/chains";
import { placeholderWarnings } from "@/lib/prompts";

function PromptText({ label, text }: { label: string; text: string }) {
  return (
    <details className="rounded-lg border border-zinc-200 dark:border-zinc-800">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{label}</summary>
      <pre className="mx-3 mb-3 overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-100 p-3 font-mono text-xs dark:bg-zinc-900">
        {text || "(empty)"}
      </pre>
    </details>
  );
}

const iconButtonClass =
  "flex h-8 w-8 items-center justify-center rounded-full border border-zinc-300 text-sm transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-30 dark:border-zinc-700 dark:hover:bg-zinc-800";

function StepCard({
  chainId,
  step,
  count,
  models,
}: {
  chainId: number;
  step: Step;
  count: number;
  models: Model[];
}) {
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const model = models.find((m) => m.id === step.model_id);
  const isLast = step.step_order === count;
  const warnings = [
    ...new Set([
      ...placeholderWarnings(step.system_prompt, step.step_order),
      ...placeholderWarnings(step.user_prompt, step.step_order),
    ]),
  ];

  function run(action: () => Promise<{ status: string; message?: string }>) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.status === "error") setError(result.message ?? "That didn't work.");
    });
  }

  return (
    <li className="rounded-2xl border border-zinc-200 bg-surface p-4 shadow-sm dark:border-zinc-800">
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-sm font-semibold tabular-nums text-white dark:bg-white dark:text-zinc-900"
        >
          {step.step_order}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">
            <span className="sr-only">Step {step.step_order}: </span>
            {step.name}
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            <Badge tone={model ? "blue" : "amber"}>{model ? model.name : "No model"}</Badge>
            {step.sends_image && <Badge tone="green">📷 Sees the photo</Badge>}
            {isLast && <Badge tone="violet">Writes the captions</Badge>}
            {step.temperature !== null && <Badge>Temperature {step.temperature}</Badge>}
          </div>
        </div>
        <div className="flex items-center gap-1.5" aria-label={`Reorder or change step ${step.step_order}`} role="group">
          <button
            type="button"
            title="Move up"
            aria-label={`Move step ${step.step_order} up`}
            disabled={pending || step.step_order === 1}
            onClick={() => run(() => moveStep(chainId, step.id, step.step_order - 1))}
            className={iconButtonClass}
          >
            ↑
          </button>
          <button
            type="button"
            title="Move down"
            aria-label={`Move step ${step.step_order} down`}
            disabled={pending || isLast}
            onClick={() => run(() => moveStep(chainId, step.id, step.step_order + 1))}
            className={iconButtonClass}
          >
            ↓
          </button>
          {count > 2 && (
            <select
              aria-label={`Move step ${step.step_order} to`}
              value=""
              disabled={pending}
              onChange={(event) => {
                const to = Number(event.target.value);
                if (to) run(() => moveStep(chainId, step.id, to));
              }}
              className="h-8 rounded-full border border-zinc-300 bg-white px-2 text-xs dark:border-zinc-700 dark:bg-zinc-900"
            >
              <option value="">Move to…</option>
              {Array.from({ length: count }, (_, i) => i + 1)
                .filter((n) => n !== step.step_order)
                .map((n) => (
                  <option key={n} value={n}>
                    Step {n}
                  </option>
                ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setEditing((open) => !open)}
            disabled={pending}
            className={secondaryButtonClass}
            aria-expanded={editing}
          >
            {editing ? "Close" : "Edit"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (window.confirm(`Delete step ${step.step_order}, “${step.name}”? The steps after it move up.`)) {
                run(() => deleteStep(chainId, step.id));
              }
            }}
            className="rounded-full px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-950/40"
          >
            Delete
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {editing ? (
        <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <StepForm
            action={updateStep.bind(null, chainId, step.id)}
            models={models}
            step={step}
            stepOrder={step.step_order}
            isLast={isLast}
            onDone={() => setEditing(false)}
            onCancel={() => setEditing(false)}
            submitLabel="Save step"
          />
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {warnings.length > 0 && (
            <ul className="space-y-1 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              {warnings.map((warning) => (
                <li key={warning}>⚠️ {warning}</li>
              ))}
            </ul>
          )}
          <PromptText label="System prompt" text={step.system_prompt} />
          <PromptText label="User prompt" text={step.user_prompt} />
          {step.output_format && (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">Returns: {step.output_format}</p>
          )}
        </div>
      )}
    </li>
  );
}

// The chain's steps in order, each with move, edit and delete, and a form to
// add one anywhere in the chain.
export function StepList({ chainId, steps, models }: { chainId: number; steps: Step[]; models: Model[] }) {
  const [adding, setAdding] = useState(steps.length === 0);
  // Bumped after each step is added, for a fresh form. Not the step count:
  // deleting another step mustn't wipe a half-written one.
  const [formKey, setFormKey] = useState(0);
  const full = steps.length >= MAX_STEPS;

  return (
    <div className="space-y-4">
      {steps.length > 0 && (
        <ol className="space-y-3">
          {steps.map((step) => (
            <StepCard key={step.id} chainId={chainId} step={step} count={steps.length} models={models} />
          ))}
        </ol>
      )}

      {adding && !full ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-surface p-4 dark:border-zinc-700">
          <h3 className="mb-4 font-semibold">New step</h3>
          <StepForm
            key={formKey}
            action={addStep.bind(null, chainId)}
            models={models}
            stepOrder={steps.length + 1}
            isLast
            positions={steps.length + 1}
            onDone={() => {
              setFormKey((key) => key + 1);
              if (steps.length > 0) setAdding(false);
            }}
            onCancel={steps.length > 0 ? () => setAdding(false) : undefined}
            submitLabel="Add step"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          disabled={full}
          className={primaryButtonClass}
          title={full ? `A chain can have at most ${MAX_STEPS} steps.` : undefined}
        >
          + Add a step
        </button>
      )}
    </div>
  );
}
