"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { createChain } from "@/app/(tool)/chains/actions";
import { ActionMessage } from "@/components/action-message";
import { IDLE } from "@/lib/action-state";
import { DESCRIPTION_MAX, NAME_MAX, slugify } from "@/lib/chains";
import { inputClass, labelClass, primaryButtonClass } from "@/components/form-styles";

// Name, slug and description. The slug follows the name until it's edited by
// hand; it can't change later, since the main app's photos point at their
// chain by it.
export function NewChainForm() {
  const [state, formAction, pending] = useActionState(createChain, IDLE);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);

  // By hand rather than <form action>, which resets the form after every
  // submit: a taken slug shouldn't wipe the description.
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <label className={labelClass}>
        Name
        <input
          name="name"
          required
          maxLength={NAME_MAX}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (!slugEdited) setSlug(slugify(event.target.value));
          }}
          placeholder="e.g. 🍕 Dollar-slice philosopher"
          className={inputClass}
        />
      </label>
      <label className={labelClass}>
        Slug <span className="font-normal text-zinc-500 dark:text-zinc-400">(can&apos;t be changed later)</span>
        <input
          name="slug"
          required
          pattern="[a-z0-9\-]{1,40}"
          maxLength={40}
          value={slug}
          onChange={(event) => {
            setSlug(event.target.value);
            setSlugEdited(true);
          }}
          placeholder="dollar-slice"
          className={`${inputClass} font-mono`}
        />
        <span className="mt-1 block text-xs font-normal text-zinc-500 dark:text-zinc-400">
          Lowercase letters, digits and dashes.
        </span>
      </label>
      <label className={labelClass}>
        Description <span className="font-normal text-zinc-500 dark:text-zinc-400">(optional)</span>
        <input
          name="description"
          maxLength={DESCRIPTION_MAX}
          placeholder="What makes this chain's captions different"
          className={inputClass}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "Creating…" : "Create chain"}
        </button>
        <ActionMessage state={state} />
      </div>
    </form>
  );
}
