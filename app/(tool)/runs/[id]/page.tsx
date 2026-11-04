import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteRunButton, SaveExampleButton } from "@/components/runs/run-actions";
import { RunStatusBadge } from "@/components/runs/run-card";
import { Runner } from "@/components/runs/runner";
import { Badge, BackLink, Card, DangerZone, Detail, PageHeader, linkClass } from "@/components/ui";
import { When } from "@/components/when";
import { requireAdmin } from "@/lib/auth";
import { RUN_COLUMNS, RUN_STEP_COLUMNS, formatDuration, type Run, type RunStep } from "@/lib/chains";
import { formatDateTime, parseId } from "@/lib/format";
import { mainAppUrl } from "@/lib/links";
import { photoUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Run" };

// An unfinished run can be continued from here, one step per request.
export const maxDuration = 60;

function Pre({ children }: { children: string }) {
  return (
    <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-100 p-3 font-mono text-xs dark:bg-zinc-900">
      {children}
    </pre>
  );
}

function PromptDetails({ label, rendered, template }: { label: string; rendered: string | null; template: string }) {
  if (!rendered && !template) return null;
  return (
    <details className="rounded-lg border border-zinc-200 dark:border-zinc-800">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
        {label} {rendered && rendered !== template && <span className="font-normal text-zinc-500 dark:text-zinc-400">(as sent)</span>}
      </summary>
      <div className="space-y-2 px-3 pb-3">
        <Pre>{rendered ?? template}</Pre>
        {rendered && rendered !== template && (
          <details>
            <summary className="cursor-pointer text-xs text-zinc-500 dark:text-zinc-400">The template, with placeholders</summary>
            <div className="mt-2">
              <Pre>{template}</Pre>
            </div>
          </details>
        )}
      </div>
    </details>
  );
}

const STEP_TONE = { succeeded: "green", failed: "red", skipped: "neutral", pending: "amber" } as const;

// One run: the photo, the captions (each can be saved as an example for the
// chain), and every step with exactly what it was sent and answered.
export default async function RunPage({ params }: PageProps<"/runs/[id]">) {
  const { id } = await params;
  const runId = parseId(id);
  await requireAdmin(`/runs/${id}`);
  if (!runId) notFound();

  const supabase = await createClient();
  const [runResult, stepsResult] = await Promise.all([
    supabase.from("prompt_chain_runs").select(RUN_COLUMNS).eq("id", runId).maybeSingle(),
    supabase.from("prompt_chain_run_steps").select(RUN_STEP_COLUMNS).eq("run_id", runId).order("step_order"),
  ]);
  if (runResult.error) throw new Error(`Couldn't load the run: ${runResult.error.message}`);
  const run = runResult.data as Run | null;
  if (!run) notFound();
  const steps = (stepsResult.data ?? []) as RunStep[];

  const { data: savedRows } = run.captions.length
    ? await supabase
        .from("ai_generation_examples")
        .select("caption")
        .eq("chain_id", run.chain_id)
        .in("caption", run.captions)
    : { data: [] };
  const saved = new Set(((savedRows ?? []) as { caption: string }[]).map((row) => row.caption));
  const totalMs = steps.reduce((sum, s) => sum + (s.duration_ms ?? 0), 0);
  const appLink = run.generation_id ? mainAppUrl(`/p/${run.generation_id}`) : null;

  return (
    <div>
      <BackLink href={`/chains/${run.chain_id}/media`}>{run.chain_name}: media</BackLink>
      <div className="mt-3">
        <PageHeader
          title={`Run #${run.id}`}
          description={
            <>
              <Link href={`/chains/${run.chain_id}`} className={linkClass}>
                {run.chain_name}
              </Link>{" "}
              on a {run.generation_id ? "photo from the app" : "test photo"}, <When iso={run.created_at} show="ago" />.
            </>
          }
          actions={<RunStatusBadge status={run.status} />}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start">
        <div className="flex flex-col gap-6 lg:sticky lg:top-24">
          <Card>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photoUrl(run.image_path)}
              alt="The photo this run captioned"
              className="w-full rounded-xl bg-zinc-200 object-contain dark:bg-zinc-800"
            />
            <dl className="mt-3 divide-y divide-zinc-200 dark:divide-zinc-800">
              <Detail label="Location">{run.location ?? <span className="text-zinc-500 dark:text-zinc-400">Not given</span>}</Detail>
              <Detail label="Started">{formatDateTime(run.created_at)}</Detail>
              <Detail label="Steps took">{formatDuration(totalMs)}</Detail>
              {run.generation_id && (
                <Detail label="Photo">
                  {appLink ? (
                    <a href={appLink} target="_blank" rel="noreferrer" className={linkClass}>
                      #{run.generation_id} in the app ↗
                    </a>
                  ) : (
                    `#${run.generation_id} in the app`
                  )}
                </Detail>
              )}
            </dl>
          </Card>
          <DangerZone description="Deletes the run and its trace. A test photo uploaded for it goes too.">
            <DeleteRunButton runId={run.id} />
          </DangerZone>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {run.status === "succeeded" && (
            <Card
              title="Captions"
              description="Save the funny ones as examples: the chain's {examples} placeholder feeds them back into its prompt."
            >
              <ol className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {run.captions.map((caption, index) => (
                  <li key={index} className="flex items-start justify-between gap-4 py-3">
                    <span className="flex gap-3">
                      <span className="tabular-nums text-zinc-500 dark:text-zinc-400">{index + 1}.</span>
                      <span>{caption}</span>
                    </span>
                    <SaveExampleButton runId={run.id} index={index} saved={saved.has(caption)} />
                  </li>
                ))}
              </ol>
            </Card>
          )}

          {run.status === "failed" && (
            <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
              {run.error}
            </p>
          )}

          {run.status === "running" ? (
            <Card title="This run stopped partway" description="The page was probably closed before the last step. Continue it from the next step.">
              <Runner
                chainId={run.chain_id}
                steps={[]}
                photos={[]}
                resume={{
                  runId: run.id,
                  done: steps.map((s) => ({
                    order: s.step_order,
                    name: s.name,
                    status: s.status,
                    output: s.output,
                    answeredBy: s.answered_by,
                    note: s.note,
                    error: s.error,
                    durationMs: s.duration_ms ?? undefined,
                  })),
                }}
              />
            </Card>
          ) : (
            <section aria-labelledby="trace-heading">
              <h2 id="trace-heading" className="mb-3 text-lg font-semibold">
                Step by step
              </h2>
              <ol className="space-y-3">
                {steps.map((step) => (
                  <li key={step.step_order} className="rounded-2xl border border-zinc-200 bg-surface p-4 shadow-sm dark:border-zinc-800">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">
                        Step {step.step_order} · {step.name}
                      </span>
                      <Badge tone={STEP_TONE[step.status]}>{step.status}</Badge>
                      <span className="text-sm text-zinc-500 dark:text-zinc-400">{formatDuration(step.duration_ms)}</span>
                    </div>
                    <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                      <Detail label="Chosen model" layout="stacked">
                        {step.model_name ? (
                          <>
                            {step.model_name} <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{step.api_model_id}</span>
                          </>
                        ) : (
                          "None"
                        )}
                      </Detail>
                      <Detail label="Answered by" layout="stacked">
                        <span className="font-mono text-xs">{step.answered_by ?? "–"}</span>
                      </Detail>
                      <Detail label="Photo" layout="stacked">
                        {step.sends_image ? "Sent with this step" : "Not sent"}
                      </Detail>
                      <Detail label="Temperature" layout="stacked">
                        {step.temperature ?? "Model default"}
                      </Detail>
                    </dl>
                    {step.note && <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">↪ {step.note}</p>}
                    {step.error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{step.error}</p>}
                    <div className="mt-3 space-y-2">
                      <PromptDetails label="System prompt" rendered={step.rendered_system_prompt} template={step.system_prompt} />
                      <PromptDetails label="User prompt" rendered={step.rendered_user_prompt} template={step.user_prompt} />
                      {step.output && (
                        <div>
                          <p className="mb-1 text-xs uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Answer</p>
                          <Pre>{step.output}</Pre>
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
