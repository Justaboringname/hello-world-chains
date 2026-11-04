// Placeholders a step's prompts can use. Shared by the step editor (to warn
// about typos as you type) and the runner (to fill them in). No secrets here.

export const PLACEHOLDERS = [
  { token: "{previous}", what: "The answer of the step right before this one." },
  { token: "{step_1}", what: "Step 1's answer. Any earlier step works: {step_2}, {step_3}, …" },
  {
    token: "{location_line}",
    what: "A sentence saying where the photo was taken, or that the poster didn't say.",
  },
  { token: "{location}", what: "Just the place the poster typed, or “unknown”." },
  {
    token: "{terms}",
    what: "The glossary: slang and campus words the AI might not know (the admin panel's Terms page).",
  },
  {
    token: "{examples}",
    what: "Funny captions saved for this chain, to show the voice (Save as example on a run, or the admin panel's Examples page).",
  },
] as const;

const TOKEN = /\{([a-z][a-z0-9_]*)\}/g;
const STEP_TOKEN = /^step_(\d{1,2})$/;
const FIXED = new Set(["previous", "location_line", "location", "terms", "examples"]);

// Words in braces that aren't placeholders, and step references that can't
// work in this position. Text like {"captions": …} isn't a placeholder
// (quotes don't match), so JSON in a prompt is left alone.
export function placeholderWarnings(text: string, stepOrder: number) {
  const warnings = new Set<string>();
  for (const [, name] of text.matchAll(TOKEN)) {
    const step = STEP_TOKEN.exec(name);
    if (step) {
      const n = Number(step[1]);
      if (n < 1 || n >= stepOrder) {
        warnings.add(
          stepOrder === 1
            ? `{${name}}: step 1 runs first, so there's no earlier answer to use.`
            : `{${name}}: only earlier steps (1–${stepOrder - 1}) have answered by then.`,
        );
      }
    } else if (name === "previous" && stepOrder === 1) {
      warnings.add("{previous}: step 1 runs first, so it has no previous answer.");
    } else if (!FIXED.has(name)) {
      warnings.add(`{${name}} isn't a placeholder, so it will be sent as written.`);
    }
  }
  return [...warnings];
}

export function usesPlaceholder(text: string, name: "terms" | "examples") {
  return text.includes(`{${name}}`);
}

export type PromptContext = {
  stepOrder: number;
  outputs: Map<number, string>; // earlier steps' answers, by step order
  location: string | null;
  terms: string;
  examples: string;
};

const NOTHING = "(nothing yet)";

export function locationLine(location: string | null) {
  return location
    ? `The poster says it was taken at: "${location}".`
    : "The poster didn't say where in New York it was taken.";
}

// Fill in the placeholders. Anything that isn't one stays as written.
export function renderPrompt(template: string, context: PromptContext) {
  return template.replace(TOKEN, (match, name: string) => {
    const step = STEP_TOKEN.exec(name);
    if (step) {
      const n = Number(step[1]);
      return n < context.stepOrder ? (context.outputs.get(n) ?? NOTHING) : match;
    }
    switch (name) {
      case "previous":
        return context.outputs.get(context.stepOrder - 1) ?? NOTHING;
      case "location_line":
        return locationLine(context.location);
      case "location":
        return context.location ?? "unknown";
      case "terms":
        return context.terms || NOTHING;
      case "examples":
        return context.examples || NOTHING;
      default:
        return match;
    }
  });
}

export type Term = { term: string; definition: string; example: string | null };
export type Example = { caption: string; image_description: string };

export function formatTerms(terms: Term[]) {
  return terms
    .map((t) => `- ${t.term}: ${t.definition}${t.example ? ` (e.g. "${t.example}")` : ""}`)
    .join("\n");
}

export function formatExamples(examples: Example[]) {
  return examples.map((e) => `- "${e.caption}" (photo: ${e.image_description})`).join("\n");
}
