import type { Metadata } from "next";
import { RunCard } from "@/components/runs/run-card";
import { EmptyState, LoadError, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { RUN_COLUMNS, type Run } from "@/lib/chains";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "All runs" };

const LIMIT = 60;

// The latest runs of every chain, newest first.
export default async function RunsPage() {
  await requireAdmin("/runs");
  const supabase = await createClient();
  const { data, error, count } = await supabase
    .from("prompt_chain_runs")
    .select(RUN_COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .limit(LIMIT);
  const runs = (data ?? []) as Run[];

  return (
    <>
      <PageHeader
        title="All runs"
        description={`Every chain's runs, newest first${count && count > LIMIT ? ` (the latest ${LIMIT} of ${count})` : ""}.`}
      />
      {error ? (
        <LoadError what="runs" error={error} setupFile="supabase/week8.sql" />
      ) : runs.length === 0 ? (
        <EmptyState>No runs yet. Open a chain and run it on a photo.</EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {runs.map((run) => (
            <li key={run.id}>
              <RunCard run={run} showChain />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
