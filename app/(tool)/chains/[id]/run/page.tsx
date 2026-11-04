import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Runner, type PhotoOption } from "@/components/runs/runner";
import { BackLink, EmptyState, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { STEP_COLUMNS, type Chain, type Model, type Step } from "@/lib/chains";
import { parseId } from "@/lib/format";
import { photoUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Run a chain" };

// Each step is its own Server Action request: up to 50 s on the model, then
// saving. One request never runs more than one step.
export const maxDuration = 60;

const PHOTO_CHOICES = 24;

type Generation = { id: number; image_path: string; location: string | null; vibe: string };

export default async function RunChainPage({ params }: PageProps<"/chains/[id]/run">) {
  const { id } = await params;
  const chainId = parseId(id);
  await requireAdmin(`/chains/${id}/run`);
  if (!chainId) notFound();

  const supabase = await createClient();
  const [chainResult, stepsResult, modelsResult, photosResult] = await Promise.all([
    supabase.from("prompt_chains").select("id, slug, name, description, created_at").eq("id", chainId).maybeSingle(),
    supabase.from("prompt_chain_steps").select(STEP_COLUMNS).eq("chain_id", chainId).order("step_order"),
    supabase.from("llm_models").select("id, name, api_model_id, supports_temperature, is_active"),
    supabase
      .from("generations")
      .select("id, image_path, location, vibe")
      .order("created_at", { ascending: false })
      .limit(PHOTO_CHOICES),
  ]);
  if (chainResult.error) throw new Error(`Couldn't load the chain: ${chainResult.error.message}`);
  const chain = chainResult.data as Chain | null;
  if (!chain) notFound();
  const steps = (stepsResult.data ?? []) as Step[];
  const models = new Map(((modelsResult.data ?? []) as Model[]).map((m) => [m.id, m]));
  const photos: PhotoOption[] = ((photosResult.data ?? []) as Generation[]).map((g) => ({
    id: g.id,
    url: photoUrl(g.image_path),
    label: g.location ?? `Photo #${g.id}`,
  }));

  return (
    <div>
      <BackLink href={`/chains/${chain.id}`}>{chain.name}</BackLink>
      <div className="mt-3">
        <PageHeader
          title="Run on a photo"
          description="Pick a photo from the app or upload one. The steps run in order, and you can watch each answer come in. Every run is saved with exactly what each step was sent."
        />
      </div>
      {steps.length === 0 ? (
        <EmptyState>This chain has no steps yet. Add one first.</EmptyState>
      ) : (
        <Runner
          chainId={chain.id}
          steps={steps.map((s) => ({
            order: s.step_order,
            name: s.name,
            model: s.model_id ? (models.get(s.model_id)?.name ?? null) : null,
            sendsImage: s.sends_image,
          }))}
          photos={photos}
        />
      )}
    </div>
  );
}
