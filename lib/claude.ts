import "server-only";
import Anthropic from "@anthropic-ai/sdk";

// One Claude request for one chain step (lib/llm.ts picks the provider).
// When Claude can't answer (no ANTHROPIC_API_KEY, an error, a refusal or an
// answer that stopped early), lib/llm.ts hands the step to Gemini and says so
// in the run's trace.

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

function isImageType(value: string): value is ImageType {
  return (IMAGE_TYPES as readonly string[]).includes(value);
}

// Models that take the server-side refusal fallback ("default" routing). Haiku
// has none: a declined Haiku request simply stops.
const SERVER_FALLBACK_MODELS = new Set([
  "claude-fable-5-1",
  "claude-fable-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
]);

// Why a Claude call gave up without throwing an API error.
export class ClaudeCallError extends Error {
  constructor(readonly reason: "missing-key" | "unsupported-image" | "refused" | "incomplete") {
    super(`Claude call failed: ${reason}`);
  }
}

export type ClaudeAnswer = { text: string; model: string };

// Plain text, or JSON matching `schema`. Thinking is always on for these
// models; low effort keeps a step quick, since someone is watching the run.
// Sampling settings (temperature) aren't sent: the API rejects them now.
export async function claudeAnswer({
  model,
  image,
  system,
  prompt,
  schema,
  timeoutMs,
  signal,
}: {
  model: string;
  image: { data: Buffer; mimeType: string } | null;
  system: string;
  prompt: string;
  schema: Record<string, unknown> | null;
  timeoutMs: number;
  signal: AbortSignal;
}): Promise<ClaudeAnswer> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new ClaudeCallError("missing-key");
  if (image && !isImageType(image.mimeType)) throw new ClaudeCallError("unsupported-image");

  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (image) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: image.mimeType as ImageType, data: image.data.toString("base64") },
    });
  }
  content.push({ type: "text", text: prompt });

  // One quick retry for rate limits, overloads and dropped connections; the
  // signal caps the whole thing, retries included.
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: timeoutMs });
  const response = await client.beta.messages.create(
    {
      model,
      // Thinking counts toward this too.
      max_tokens: 8_000,
      output_config: {
        effort: "low",
        ...(schema ? { format: { type: "json_schema" as const, schema } } : {}),
      },
      ...(SERVER_FALLBACK_MODELS.has(model)
        ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
        : {}),
      ...(system.trim() ? { system } : {}),
      messages: [{ role: "user", content }],
    },
    { signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) },
  );

  if (response.stop_reason === "refusal") throw new ClaudeCallError("refused");
  if (response.stop_reason !== "end_turn") throw new ClaudeCallError("incomplete");

  // A fallback block marks where a declining model stopped: only the text
  // after the last one is the answer. Thinking blocks come back empty.
  const lastFallback = response.content.findLastIndex((block) => block.type === "fallback");
  const text = response.content
    .slice(lastFallback + 1)
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
  return { text, model: response.model };
}
