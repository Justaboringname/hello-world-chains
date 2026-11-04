import type { Metadata } from "next";
import Link from "next/link";
import { NewChainForm } from "@/components/chains/new-chain-form";
import { FlashBanner } from "@/components/flash-banner";
import { Badge, Card, EmptyState, LoadError, PageHeader } from "@/components/ui";
import { When } from "@/components/when";
import { requireAdmin } from "@/lib/auth";
import { MAIN_APP_VIBES, type Chain } from "@/lib/chains";
import { plural } from "@/lib/format";
import { firstParam } from "@/lib/redirect";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: { absolute: "Prompt chains · Hello World" } };

type StepRow = { chain_id: number };
type RunRow = { chain_id: number; created_at: string };

// Every chain with its step and run counts, and a form for a new one.
export default async function ChainsPage({ searchParams }: PageProps<"/">) {
  await requireAdmin("/");
  const params = await searchParams;
  const supabase = await createClient();

  const [chainsResult, stepsResult, runsResult] = await Promise.all([
    supabase.from("prompt_chains").select("id, slug, name, description, created_at").order("id"),
    supabase.from("prompt_chain_steps").select("chain_id"),
    // Newest first, so the first one seen per chain is its last run.
    supabase.from("prompt_chain_runs").select("chain_id, created_at").order("created_at", { ascending: false }).limit(1000),
  ]);
  const chains = (chainsResult.data ?? []) as Chain[];
  const stepCounts = new Map<number, number>();
  for (const row of (stepsResult.data ?? []) as StepRow[]) {
    stepCounts.set(row.chain_id, (stepCounts.get(row.chain_id) ?? 0) + 1);
  }
  const runCounts = new Map<number, number>();
  const lastRun = new Map<number, string>();
  for (const row of (runsResult.data ?? []) as RunRow[]) {
    runCounts.set(row.chain_id, (runCounts.get(row.chain_id) ?? 0) + 1);
    if (!lastRun.has(row.chain_id)) lastRun.set(row.chain_id, row.created_at);
  }

  return (
    <>
      {firstParam(params.deleted) === "1" && <FlashBanner param="deleted" title="Chain deleted." />}
      <PageHeader
        title="Prompt chains"
        description="A chain is a list of steps. Each step sends a prompt to a model, and the next step can use its answer. The last step writes the captions."
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div>
          {chainsResult.error ? (
            <LoadError what="prompt chains" error={chainsResult.error} setupFile="supabase/week8.sql" />
          ) : chains.length === 0 ? (
            <EmptyState>No chains yet. Create the first one.</EmptyState>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {chains.map((chain) => {
                const steps = stepCounts.get(chain.id) ?? 0;
                const runs = runCounts.get(chain.id) ?? 0;
                return (
                  <li key={chain.id}>
                    <Link
                      href={`/chains/${chain.id}`}
                      className="flex h-full flex-col rounded-2xl border border-zinc-200 bg-surface p-5 shadow-sm transition hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge>
                          <span className="font-mono">{chain.slug}</span>
                        </Badge>
                        {MAIN_APP_VIBES.includes(chain.slug) && <Badge tone="violet">Main app vibe</Badge>}
                      </div>
                      <h2 className="mt-3 text-lg font-semibold">{chain.name}</h2>
                      {chain.description && (
                        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{chain.description}</p>
                      )}
                      <p className="mt-auto flex flex-wrap gap-x-2 pt-4 text-sm text-zinc-500 dark:text-zinc-400">
                        <span className={steps === 0 ? "text-amber-700 dark:text-amber-400" : undefined}>
                          {plural(steps, "step")}
                        </span>
                        <span aria-hidden>·</span>
                        <span>{plural(runs, "run")}</span>
                        {lastRun.has(chain.id) && (
                          <>
                            <span aria-hidden>·</span>
                            <span>
                              last <When iso={lastRun.get(chain.id)!} show="ago" />
                            </span>
                          </>
                        )}
                      </p>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Card title="New chain" description="Add its steps on the next page." className="lg:sticky lg:top-24">
          <NewChainForm />
        </Card>
      </div>
    </>
  );
}
