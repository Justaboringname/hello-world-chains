import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FlashBanner } from "@/components/flash-banner";
import { primaryButtonClass } from "@/components/form-styles";
import { RunCard } from "@/components/runs/run-card";
import { BackLink, EmptyState, FilterTabs, LoadError, PageHeader, hrefWith } from "@/components/ui";
import { When } from "@/components/when";
import { requireAdmin } from "@/lib/auth";
import { MAIN_APP_VIBES, RUN_COLUMNS, type Chain, type Run, type RunStatus } from "@/lib/chains";
import { parseId, plural } from "@/lib/format";
import { mainAppUrl } from "@/lib/links";
import { firstParam } from "@/lib/redirect";
import { photoUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Media" };

const PAGE_SIZE = 60;
const STATUSES: RunStatus[] = ["succeeded", "failed", "running"];
const STATUS_LABELS: Record<RunStatus, string> = { succeeded: "Done", failed: "Failed", running: "Unfinished" };

type Post = {
  id: number;
  image_path: string;
  location: string | null;
  model: string;
  created_at: string;
  captions: { position: number; text: string; score: number }[] | null;
};

// Everything a chain has made: its runs here (photo + captions), and for the
// main app's four vibes, the photos people posted with that vibe.
export default async function ChainMediaPage({ params, searchParams }: PageProps<"/chains/[id]/media">) {
  const { id } = await params;
  const chainId = parseId(id);
  await requireAdmin(`/chains/${id}/media`);
  if (!chainId) notFound();
  const query = await searchParams;
  const status = STATUSES.find((s) => s === firstParam(query.status));

  const supabase = await createClient();
  const { data: chainData, error: chainError } = await supabase
    .from("prompt_chains")
    .select("id, slug, name, description, created_at")
    .eq("id", chainId)
    .maybeSingle();
  if (chainError) throw new Error(`Couldn't load the chain: ${chainError.message}`);
  const chain = chainData as Chain | null;
  if (!chain) notFound();
  const isVibe = MAIN_APP_VIBES.includes(chain.slug);

  let runsQuery = supabase
    .from("prompt_chain_runs")
    .select(RUN_COLUMNS, { count: "exact" })
    .eq("chain_id", chainId)
    .order("created_at", { ascending: false })
    .limit(PAGE_SIZE);
  if (status) runsQuery = runsQuery.eq("status", status);

  const [runsResult, postsResult] = await Promise.all([
    runsQuery,
    isVibe
      ? supabase
          .from("generations")
          .select("id, image_path, location, model, created_at, captions(position, text, score)")
          .eq("vibe", chain.slug)
          .neq("model", "manual")
          .order("created_at", { ascending: false })
          .limit(24)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const runs = (runsResult.data ?? []) as Run[];
  const posts = (postsResult.data ?? []) as unknown as Post[];

  return (
    <div>
      {firstParam(query.deleted) === "1" && <FlashBanner param="deleted" title="Run deleted." />}
      <BackLink href={`/chains/${chain.id}`}>{chain.name}</BackLink>
      <div className="mt-3">
        <PageHeader
          title="Media"
          description={`Every photo ${chain.name} has captioned in this tool${isVibe ? ", and the photos posted with this vibe in the app" : ""}.`}
          actions={
            <Link href={`/chains/${chain.id}/run`} className={primaryButtonClass}>
              ▶ Run on a photo
            </Link>
          }
        />
      </div>

      <section aria-labelledby="runs-heading">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="runs-heading" className="text-lg font-semibold">
            Runs <span className="font-normal text-zinc-500 dark:text-zinc-400">({runsResult.count ?? runs.length})</span>
          </h2>
          <FilterTabs
            label="Filter runs"
            items={[
              { href: `/chains/${chain.id}/media`, label: "All", active: !status },
              ...STATUSES.map((s) => ({
                href: hrefWith(`/chains/${chain.id}/media`, { status: s }),
                label: STATUS_LABELS[s],
                active: status === s,
              })),
            ]}
          />
        </div>
        {runsResult.error ? (
          <LoadError what="runs" error={runsResult.error} setupFile="supabase/week8.sql" />
        ) : runs.length === 0 ? (
          <EmptyState>{status ? "No runs like that." : "No runs yet. Run the chain on a photo."}</EmptyState>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {runs.map((run) => (
              <li key={run.id}>
                <RunCard run={run} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {isVibe && (
        <section aria-labelledby="posts-heading" className="mt-10">
          <h2 id="posts-heading" className="text-lg font-semibold">
            In the app <span className="font-normal text-zinc-500 dark:text-zinc-400">({plural(posts.length, "photo")})</span>
          </h2>
          <p className="mb-4 mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Posted by people who picked this vibe. The main app still runs this vibe&apos;s prompt from its own
            code, the one step seeded here in Week 7.
          </p>
          {posts.length === 0 ? (
            <EmptyState>Nobody has posted with this vibe yet.</EmptyState>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {posts.map((post) => {
                const link = mainAppUrl(`/p/${post.id}`);
                const captions = [...(post.captions ?? [])].sort((a, b) => a.position - b.position);
                return (
                  <li key={post.id} className="overflow-hidden rounded-2xl border border-zinc-200 bg-surface shadow-sm dark:border-zinc-800">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photoUrl(post.image_path)} alt="" loading="lazy" className="aspect-[4/3] w-full bg-zinc-200 object-cover dark:bg-zinc-800" />
                    <div className="space-y-2 p-4">
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {post.location ?? "No location"} · <When iso={post.created_at} show="ago" /> · {post.model}
                      </p>
                      <ul className="space-y-1 text-sm">
                        {captions.map((caption) => (
                          <li key={caption.position}>
                            “{caption.text}”{" "}
                            <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
                              ({caption.score > 0 ? "+" : ""}
                              {caption.score})
                            </span>
                          </li>
                        ))}
                      </ul>
                      {link && (
                        <a href={link} target="_blank" rel="noreferrer" className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400">
                          View in app ↗
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
