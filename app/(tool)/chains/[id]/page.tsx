import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChainDetailsForm, DeleteChainButton } from "@/components/chains/chain-details-form";
import { StepList } from "@/components/chains/step-list";
import { FlashBanner } from "@/components/flash-banner";
import { primaryButtonClass } from "@/components/form-styles";
import { RunCard } from "@/components/runs/run-card";
import { Badge, BackLink, Card, DangerZone, EmptyState, LoadError, PageHeader, linkClass } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { MAIN_APP_VIBES, RUN_COLUMNS, STEP_COLUMNS, type Chain, type Model, type Run, type Step } from "@/lib/chains";
import { parseId, plural } from "@/lib/format";
import { firstParam } from "@/lib/redirect";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Chain" };

const RECENT_RUNS = 4;

export default async function ChainPage({ params, searchParams }: PageProps<"/chains/[id]">) {
  const { id } = await params;
  const chainId = parseId(id);
  await requireAdmin(`/chains/${id}`);
  if (!chainId) notFound();
  const query = await searchParams;

  const supabase = await createClient();
  const [chainResult, stepsResult, modelsResult, runsResult, runCountResult] = await Promise.all([
    supabase.from("prompt_chains").select("id, slug, name, description, created_at").eq("id", chainId).maybeSingle(),
    supabase.from("prompt_chain_steps").select(STEP_COLUMNS).eq("chain_id", chainId).order("step_order"),
    supabase
      .from("llm_models")
      .select("id, name, api_model_id, supports_temperature, is_active")
      .order("is_active", { ascending: false })
      .order("name"),
    supabase
      .from("prompt_chain_runs")
      .select(RUN_COLUMNS)
      .eq("chain_id", chainId)
      .order("created_at", { ascending: false })
      .limit(RECENT_RUNS),
    supabase.from("prompt_chain_runs").select("id", { count: "exact", head: true }).eq("chain_id", chainId),
  ]);
  if (chainResult.error) throw new Error(`Couldn't load the chain: ${chainResult.error.message}`);
  const chain = chainResult.data as Chain | null;
  if (!chain) notFound();

  const steps = (stepsResult.data ?? []) as Step[];
  const models = (modelsResult.data ?? []) as Model[];
  const runs = (runsResult.data ?? []) as Run[];
  const runCount = runCountResult.count ?? runs.length;

  return (
    <div>
      {firstParam(query.created) === "1" && (
        <FlashBanner param="created" title="Chain created.">
          Add its steps below, then run it on a photo.
        </FlashBanner>
      )}
      <BackLink href="/">All chains</BackLink>
      <div className="mt-3">
        <PageHeader
          title={chain.name}
          description={chain.description ?? undefined}
          actions={
            <>
              <Badge>
                <span className="font-mono">{chain.slug}</span>
              </Badge>
              {MAIN_APP_VIBES.includes(chain.slug) && <Badge tone="violet">Main app vibe</Badge>}
              {steps.length > 0 ? (
                <Link href={`/chains/${chain.id}/run`} className={primaryButtonClass}>
                  ▶ Run on a photo
                </Link>
              ) : null}
            </>
          }
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start">
        <section aria-labelledby="steps-heading" className="min-w-0">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="steps-heading" className="text-lg font-semibold">
              Steps <span className="font-normal text-zinc-500 dark:text-zinc-400">({steps.length})</span>
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              They run top to bottom. Each one can use the answers before it.
            </p>
          </div>
          {stepsResult.error ? (
            <LoadError what="the steps" error={stepsResult.error} setupFile="supabase/week8.sql" />
          ) : (
            <StepList chainId={chain.id} steps={steps} models={models} />
          )}
        </section>

        <div className="flex flex-col gap-6">
          <Card
            title="Media"
            description={`${plural(runCount, "run")} so far.`}
            actions={
              <Link href={`/chains/${chain.id}/media`} className={`${linkClass} text-sm`}>
                See all →
              </Link>
            }
          >
            {runs.length === 0 ? (
              <EmptyState>
                {steps.length ? (
                  <>
                    Nothing yet. <Link href={`/chains/${chain.id}/run`} className={linkClass}>Run it on a photo</Link>.
                  </>
                ) : (
                  "Add a step, then run the chain on a photo."
                )}
              </EmptyState>
            ) : (
              <ul className="grid grid-cols-2 gap-3">
                {runs.map((run) => (
                  <li key={run.id}>
                    <RunCard run={run} compact />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Details">
            <ChainDetailsForm chain={chain} />
          </Card>

          <DangerZone description="Deleting a chain deletes its steps and runs.">
            <DeleteChainButton chain={chain} runs={runCount} />
          </DangerZone>
        </div>
      </div>
    </div>
  );
}
