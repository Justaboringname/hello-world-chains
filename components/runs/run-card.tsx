import Link from "next/link";
import { Badge } from "@/components/ui";
import { When } from "@/components/when";
import type { Run, RunStatus } from "@/lib/chains";
import { photoUrl } from "@/lib/storage";

const STATUS: Record<RunStatus, { label: string; tone: "green" | "red" | "amber" }> = {
  succeeded: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "red" },
  running: { label: "Unfinished", tone: "amber" },
};

export function RunStatusBadge({ status }: { status: RunStatus }) {
  return <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>;
}

// One run as a tile: the photo, its captions (or why it failed) and when.
export function RunCard({ run, compact = false, showChain = false }: { run: Run; compact?: boolean; showChain?: boolean }) {
  const captions = compact ? run.captions.slice(0, 1) : run.captions;
  return (
    <Link
      href={`/runs/${run.id}`}
      className="flex h-full flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-surface shadow-sm transition hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photoUrl(run.image_path)}
        alt=""
        loading="lazy"
        className="aspect-[4/3] w-full bg-zinc-200 object-cover dark:bg-zinc-800"
      />
      <div className={`flex flex-1 flex-col gap-2 ${compact ? "p-2.5" : "p-4"}`}>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <RunStatusBadge status={run.status} />
          <span className="text-zinc-500 dark:text-zinc-400">
            #{run.id} · <When iso={run.created_at} show="ago" />
          </span>
        </div>
        {showChain && <p className="text-sm font-medium">{run.chain_name}</p>}
        {run.status === "succeeded" ? (
          <ul className={`space-y-1 ${compact ? "text-xs" : "text-sm"}`}>
            {captions.map((caption, index) => (
              <li key={index} className={compact ? "line-clamp-2" : undefined}>
                “{caption}”
              </li>
            ))}
            {compact && run.captions.length > 1 && (
              <li className="text-zinc-500 dark:text-zinc-400">+{run.captions.length - 1} more</li>
            )}
          </ul>
        ) : run.status === "failed" ? (
          <p className={`text-red-700 dark:text-red-400 ${compact ? "line-clamp-2 text-xs" : "text-sm"}`}>{run.error}</p>
        ) : (
          <p className={`text-zinc-500 dark:text-zinc-400 ${compact ? "text-xs" : "text-sm"}`}>Stopped partway.</p>
        )}
      </div>
    </Link>
  );
}
