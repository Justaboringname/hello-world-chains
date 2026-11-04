"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { runStep, startRun, startRunWithUpload, type StepResult } from "@/app/(tool)/runs/actions";
import { inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "@/components/form-styles";
import { formatDuration } from "@/lib/chains";
import { resizeImage } from "@/lib/resize-image";
import { PHOTO_MAX_BYTES, PHOTO_TYPES } from "@/lib/storage";

export type PhotoOption = { id: number; url: string; label: string };
export type RunnerStep = { order: number; name: string; model: string | null; sendsImage: boolean };

type StepState = {
  order: number;
  name: string;
  status: "pending" | "running" | "succeeded" | "failed" | "skipped";
  output?: string | null;
  answeredBy?: string | null;
  note?: string | null;
  error?: string | null;
  durationMs?: number;
};

const STATUS_ICON: Record<StepState["status"], string> = {
  pending: "⏳",
  running: "⚙️",
  succeeded: "✅",
  failed: "❌",
  skipped: "⏭️",
};

const STATUS_LABEL: Record<StepState["status"], string> = {
  pending: "Waiting",
  running: "Running…",
  succeeded: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

// Pick a photo, then watch the chain run one step at a time. Each step is its
// own request to the server, which saves its answer before the next starts.
// With `resume`, it picks up a run that was left halfway (a closed tab).
export function Runner({
  chainId,
  steps,
  photos,
  resume,
}: {
  chainId: number;
  steps: RunnerStep[];
  photos: PhotoOption[];
  resume?: { runId: number; done: StepState[] };
}) {
  const [source, setSource] = useState<"library" | "upload">(photos.length ? "library" : "upload");
  const [photoId, setPhotoId] = useState<number | null>(photos[0]?.id ?? null);
  const [upload, setUpload] = useState<File | null>(null);
  const [uploadUrl, setUploadUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [location, setLocation] = useState("");
  const [runId, setRunId] = useState<number | null>(resume?.runId ?? null);
  const [states, setStates] = useState<StepState[] | null>(resume ? resume.done : null);
  const [captions, setCaptions] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (uploadUrl) URL.revokeObjectURL(uploadUrl);
    };
  }, [uploadUrl]);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhotoError(null);
    if (!PHOTO_TYPES.includes(file.type)) {
      setPhotoError("Choose a JPEG, PNG or WebP photo.");
      return;
    }
    try {
      const resized = await resizeImage(file);
      if (resized.size > PHOTO_MAX_BYTES) {
        setPhotoError("That photo is still over 3 MB after shrinking. Try a smaller one.");
        return;
      }
      setUpload(resized);
      setUploadUrl(URL.createObjectURL(resized));
    } catch {
      setPhotoError("Couldn't read that photo. Try a JPEG or PNG.");
    }
  }

  function update(order: number, patch: Partial<StepState>) {
    setStates((current) => current?.map((s) => (s.order === order ? { ...s, ...patch } : s)) ?? current);
  }

  // Steps one at a time, from the first that hasn't run.
  async function runFrom(id: number, list: StepState[]) {
    for (const step of list) {
      if (step.status !== "pending") continue;
      update(step.order, { status: "running" });
      let result: StepResult;
      try {
        result = await runStep(id, step.order);
      } catch {
        result = { status: "error", message: "The request didn't come back. Check your connection, then resume the run from its page." };
      }
      if (result.status === "error") {
        update(step.order, { status: "pending" });
        setError(result.message);
        return;
      }
      update(step.order, {
        status: result.status,
        output: result.output,
        answeredBy: result.answeredBy,
        note: result.note,
        error: result.error,
        durationMs: result.durationMs,
      });
      if (result.status === "failed") {
        setStates((current) =>
          current?.map((s) => (s.order > step.order && s.status === "pending" ? { ...s, status: "skipped" } : s)) ?? current,
        );
        return;
      }
      if (result.captions) setCaptions(result.captions);
    }
  }

  async function start() {
    setError(null);
    setCaptions(null);
    setBusy(true);
    try {
      let started;
      if (source === "library") {
        if (!photoId) {
          setError("Pick a photo first.");
          return;
        }
        started = await startRun(chainId, photoId);
      } else {
        if (!upload) {
          setError("Choose a photo to upload first.");
          return;
        }
        const formData = new FormData();
        formData.set("photo", upload);
        formData.set("location", location);
        started = await startRunWithUpload(chainId, formData);
      }
      if (started.status === "error") {
        setError(started.message);
        return;
      }
      const list: StepState[] = started.steps.map((s) => ({ ...s, status: "pending" }));
      setRunId(started.runId);
      setStates(list);
      await runFrom(started.runId, list);
    } finally {
      setBusy(false);
    }
  }

  async function resumeRun() {
    if (!runId || !states) return;
    setError(null);
    setBusy(true);
    try {
      await runFrom(runId, states);
    } finally {
      setBusy(false);
    }
  }

  const finished = states?.every((s) => s.status !== "pending" && s.status !== "running") ?? false;
  const failed = states?.some((s) => s.status === "failed") ?? false;
  const selectedUrl = source === "library" ? photos.find((p) => p.id === photoId)?.url : uploadUrl;

  if (!states) {
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="min-w-0">
          <div role="tablist" aria-label="Photo source" className="mb-4 inline-flex rounded-full bg-zinc-900/[0.05] p-0.5 dark:bg-white/[0.07]">
            {(["library", "upload"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={source === option}
                onClick={() => setSource(option)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${
                  source === option
                    ? "bg-surface shadow-sm"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                }`}
              >
                {option === "library" ? "A photo from the app" : "Upload a photo"}
              </button>
            ))}
          </div>

          {source === "library" ? (
            photos.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">No photos in the app yet. Upload one instead.</p>
            ) : (
              <fieldset>
                <legend className="sr-only">Pick a photo</legend>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                  {photos.map((photo) => (
                    <label
                      key={photo.id}
                      className={`group relative block cursor-pointer overflow-hidden rounded-xl border-2 transition has-focus-visible:ring-2 has-focus-visible:ring-blue-500/40 ${
                        photoId === photo.id ? "border-blue-500" : "border-transparent hover:border-zinc-300 dark:hover:border-zinc-700"
                      }`}
                    >
                      <input
                        type="radio"
                        name="photo"
                        value={photo.id}
                        checked={photoId === photo.id}
                        onChange={() => setPhotoId(photo.id)}
                        className="sr-only"
                      />
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photo.url} alt="" loading="lazy" className="aspect-square w-full bg-zinc-200 object-cover dark:bg-zinc-800" />
                      <span className="block truncate px-2 py-1.5 text-xs text-zinc-600 dark:text-zinc-400">{photo.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )
          ) : (
            <div className="flex flex-col gap-4">
              <input ref={fileRef} type="file" accept={PHOTO_TYPES.join(",")} onChange={handleFile} className="hidden" />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex aspect-[4/3] w-full max-w-md items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-zinc-300 bg-surface text-zinc-500 transition hover:border-blue-500 hover:text-blue-600 dark:border-zinc-700 dark:text-zinc-400 dark:hover:text-blue-400"
              >
                {uploadUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={uploadUrl} alt="The photo you picked" className="h-full w-full object-contain" />
                ) : (
                  <span className="flex flex-col items-center gap-2">
                    <span className="text-4xl" aria-hidden>
                      📸
                    </span>
                    <span className="font-medium">Choose a photo</span>
                  </span>
                )}
              </button>
              {photoError && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {photoError}
                </p>
              )}
              <label className={`${labelClass} max-w-md`}>
                Where it was taken <span className="font-normal text-zinc-500 dark:text-zinc-400">(optional, fills {"{location}"})</span>
                <input
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                  maxLength={60}
                  placeholder="e.g. Washington Square Park"
                  className={inputClass}
                />
              </label>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Test photos are kept with the run, not posted to the app.
              </p>
            </div>
          )}
        </div>

        <aside className="rounded-2xl border border-zinc-200 bg-surface p-5 shadow-sm lg:sticky lg:top-24 dark:border-zinc-800">
          <h2 className="font-semibold">The chain</h2>
          <ol className="mt-3 space-y-2 text-sm">
            {steps.map((step) => (
              <li key={step.order} className="flex gap-2">
                <span className="tabular-nums text-zinc-500 dark:text-zinc-400">{step.order}.</span>
                <span>
                  {step.name}
                  <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                    {step.model ?? "No model"}
                    {step.sendsImage ? " · sees the photo" : ""}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          <button type="button" onClick={start} disabled={busy || !selectedUrl} className={`${primaryButtonClass} mt-5 w-full`}>
            {busy ? "Starting…" : `▶ Run ${steps.length} step${steps.length === 1 ? "" : "s"}`}
          </button>
          {error && (
            <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </aside>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ol className="space-y-3" aria-live="polite">
        {states.map((step) => (
          <li
            key={step.order}
            className={`rounded-2xl border bg-surface p-4 shadow-sm ${
              step.status === "running"
                ? "border-blue-400 dark:border-blue-600"
                : step.status === "failed"
                  ? "border-red-300 dark:border-red-900"
                  : "border-zinc-200 dark:border-zinc-800"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span aria-hidden className={step.status === "running" ? "animate-spin" : undefined}>
                {STATUS_ICON[step.status]}
              </span>
              <span className="font-semibold">
                Step {step.order} · {step.name}
              </span>
              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                {STATUS_LABEL[step.status]}
                {step.durationMs !== undefined && ` in ${formatDuration(step.durationMs)}`}
                {step.answeredBy && ` · ${step.answeredBy}`}
              </span>
            </div>
            {step.note && <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">↪ {step.note}</p>}
            {step.error && (
              <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
                {step.error}
              </p>
            )}
            {step.output && (
              <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-100 p-3 font-mono text-xs dark:bg-zinc-900">
                {step.output}
              </pre>
            )}
          </li>
        ))}
      </ol>

      {captions && (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-900/60 dark:bg-emerald-950/40">
          <h2 className="font-semibold text-emerald-950 dark:text-emerald-100">Captions</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-emerald-950 dark:text-emerald-100">
            {captions.map((caption) => (
              <li key={caption}>{caption}</li>
            ))}
          </ol>
        </section>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {/* Not while steps are running: leaving would orphan the loop below. */}
        {runId && !busy && (
          <Link href={`/runs/${runId}`} className={primaryButtonClass}>
            {finished ? "Open the run" : "Open the run page"}
          </Link>
        )}
        {!finished && !busy && runId && (
          <button type="button" onClick={resumeRun} className={secondaryButtonClass}>
            Continue the run
          </button>
        )}
        {finished && !resume && (
          <button
            type="button"
            onClick={() => {
              setStates(null);
              setRunId(null);
              setCaptions(null);
              setError(null);
            }}
            className={secondaryButtonClass}
          >
            {failed ? "Try again" : "Run again"}
          </button>
        )}
        {busy && <p className="text-sm text-zinc-500 dark:text-zinc-400">Keep this page open until the last step is done.</p>}
      </div>
    </div>
  );
}
