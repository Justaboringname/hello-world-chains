import "server-only";
import { ApiError, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { ClaudeCallError, claudeAnswer } from "@/lib/claude";

// Runs one chain step on the model the step names. Claude models go to
// Anthropic, Gemini models to Google. When the chosen model can't answer,
// Gemini Flash-Lite does, and the run's trace says who answered and why, so a
// fallback is never mistaken for the model that was picked.

const GEMINI_DEFAULT = "gemini-3.5-flash-lite";
const GEMINI_BACKUP = "gemini-3.1-flash-lite";

// The model calls of one step finish by this; the page allows 60 s
// (maxDuration). runStep passes a deadline that also counts the time it spent
// loading the run and the photo, and leaves room to save the answer.
export const STEP_DEADLINE_MS = 50_000;
const CLAUDE_TIMEOUT_MS = 30_000;
// Flash-Lite usually answers in a few seconds, but under load it can take 20+.
const GEMINI_ATTEMPT_MS = 26_000;
const MIN_ATTEMPT_MS = 4_000;
const RETRY_STATUSES = [408, 429, 500, 502, 503, 504];

export class StepModelError extends Error {}

export type StepRequest = {
  apiModelId: string | null;
  system: string;
  prompt: string;
  image: { data: Buffer; mimeType: string } | null;
  temperature: number | null; // only set for models that take one
  // The last step returns the captions as JSON; every other step, plain text.
  wantCaptions: boolean;
};

export type StepAnswer = { text: string; answeredBy: string; note: string | null };

export const CAPTIONS_SCHEMA = {
  type: "object",
  properties: { captions: { type: "array", items: { type: "string" } } },
  required: ["captions"],
  additionalProperties: false,
};

function provider(apiModelId: string | null) {
  if (apiModelId?.startsWith("claude-")) return "anthropic";
  if (apiModelId?.startsWith("gemini-")) return "google";
  return null;
}

function claudeReason(error: unknown) {
  if (error instanceof ClaudeCallError) {
    return {
      "missing-key": "ANTHROPIC_API_KEY isn't set on this deployment",
      "unsupported-image": "Claude doesn't take this image type",
      refused: "Claude declined the request",
      incomplete: "Claude's answer stopped early",
    }[error.reason];
  }
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return "Claude timed out";
  }
  return "Claude returned an error";
}

export async function runModel(
  request: StepRequest,
  deadlineAt = Date.now() + STEP_DEADLINE_MS,
): Promise<StepAnswer> {
  const deadline = AbortSignal.timeout(Math.max(1, deadlineAt - Date.now()));
  const kind = provider(request.apiModelId);
  let note: string | null = null;

  if (kind === "anthropic") {
    try {
      const answer = await claudeAnswer({
        model: request.apiModelId!,
        image: request.image,
        system: request.system,
        prompt: request.prompt,
        schema: request.wantCaptions ? CAPTIONS_SCHEMA : null,
        // Leave Gemini at least one try if Claude stalls.
        timeoutMs: Math.max(MIN_ATTEMPT_MS, Math.min(CLAUDE_TIMEOUT_MS, deadlineAt - Date.now() - 12_000)),
        signal: deadline,
      });
      if (answer.text.trim()) {
        const switched = answer.model !== request.apiModelId;
        return {
          text: answer.text,
          answeredBy: answer.model,
          note: switched ? `${request.apiModelId} declined, so ${answer.model} answered.` : null,
        };
      }
      note = `${request.apiModelId} returned an empty answer, so ${GEMINI_DEFAULT} answered instead.`;
    } catch (error) {
      if (!(error instanceof ClaudeCallError && error.reason === "missing-key")) {
        console.error(`Claude step request to ${request.apiModelId} failed`, error);
      }
      note = `${claudeReason(error)}, so ${GEMINI_DEFAULT} answered instead.`;
    }
  } else if (kind === null) {
    note = request.apiModelId
      ? `${request.apiModelId} isn't a Claude or Gemini model, so ${GEMINI_DEFAULT} answered.`
      : `The step has no model, so ${GEMINI_DEFAULT} answered.`;
  }

  // Gemini: the chosen model first (when it is one), then the backup, which
  // has its own free quota, then the first one again if there's time left.
  // Under load one of them often answers when the other is busy.
  const chosen = kind === "google" ? request.apiModelId! : GEMINI_DEFAULT;
  const [first, second] = [...new Set([chosen, GEMINI_DEFAULT, GEMINI_BACKUP])];
  const temperature = kind === "google" ? request.temperature : null;
  const answer = await geminiAnswer({ ...request, temperature, models: [first, second, first], deadline, deadlineAt });
  if (answer.model !== chosen) {
    const why = `${chosen} couldn't answer, so ${answer.model} did.`;
    note = note ? `${note} Then ${why}` : why;
  }
  return { text: answer.text, answeredBy: answer.model, note };
}

async function geminiAnswer({
  system,
  prompt,
  image,
  temperature,
  wantCaptions,
  models,
  deadline,
  deadlineAt,
}: StepRequest & { models: string[]; deadline: AbortSignal; deadlineAt: number }) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new StepModelError("GEMINI_API_KEY isn't set on this deployment.");
  const ai = new GoogleGenAI({ apiKey });

  let lastError: unknown;
  for (const [index, model] of models.entries()) {
    // One attempt per turn, capped so a slow model leaves the next one time
    // to answer. The last turn gets whatever is left.
    const left = deadlineAt - Date.now();
    if (deadline.aborted || left < MIN_ATTEMPT_MS) break;
    const timeout = index === models.length - 1 ? left : Math.min(GEMINI_ATTEMPT_MS, left);
    try {
      const response = await ai.models.generateContent({
        model,
        contents: image
          ? [{ inlineData: { data: image.data.toString("base64"), mimeType: image.mimeType } }, prompt]
          : prompt,
        config: {
          ...(system.trim() ? { systemInstruction: system } : {}),
          ...(wantCaptions
            ? { responseMimeType: "application/json", responseJsonSchema: CAPTIONS_SCHEMA }
            : {}),
          ...(temperature !== null ? { temperature } : {}),
          // Steps are short; someone is watching the run.
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          abortSignal: deadline,
          // Google enforces this timeout on its side too (a 504 when it runs out).
          httpOptions: { timeout, retryOptions: { attempts: 1 } },
        },
      });
      const text = response.text ?? "";
      if (text.trim()) return { text, model };
      lastError = new Error(`${model} returned an empty answer`);
    } catch (error) {
      console.error(`Gemini step request to ${model} failed`, error);
      lastError = error;
      if (error instanceof ApiError && error.message.includes("API_KEY_INVALID")) {
        throw new StepModelError("Gemini rejected its API key. Check GEMINI_API_KEY on Vercel.");
      }
    }
  }

  if (lastError instanceof ApiError && RETRY_STATUSES.includes(lastError.status)) {
    throw new StepModelError("Gemini is overloaded right now. Wait a minute and run it again.");
  }
  if (deadline.aborted) throw new StepModelError("The step took too long and was stopped.");
  throw new StepModelError("The model couldn't answer this step. Try running it again.");
}

// The last step's answer: {"captions": [...]}, tidied like the main app's.
export const CAPTION_MAX_LENGTH = 200;
export const MAX_CAPTIONS = 5;

export function parseCaptions(text: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const list = (parsed as { captions?: unknown })?.captions;
  if (!Array.isArray(list)) return [];

  const seen = new Set<string>();
  const captions: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const caption = item
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^["“](.*)["”]$/, "$1")
      .slice(0, CAPTION_MAX_LENGTH)
      .trim();
    const key = caption.toLowerCase();
    if (!caption || seen.has(key)) continue;
    seen.add(key);
    captions.push(caption);
  }
  return captions.slice(0, MAX_CAPTIONS);
}
