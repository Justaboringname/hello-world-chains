"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { deleteChain, updateChain } from "@/app/(tool)/chains/actions";
import { ActionMessage } from "@/components/action-message";
import { dangerButtonClass, inputClass, labelClass, primaryButtonClass } from "@/components/form-styles";
import { IDLE } from "@/lib/action-state";
import { DESCRIPTION_MAX, NAME_MAX, type Chain } from "@/lib/chains";

export function ChainDetailsForm({ chain }: { chain: Chain }) {
  const [state, formAction, pending] = useActionState(updateChain.bind(null, chain.id), IDLE);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <label className={labelClass}>
        Name
        <input name="name" required maxLength={NAME_MAX} defaultValue={chain.name} className={inputClass} />
      </label>
      <label className={labelClass}>
        Description
        <input
          name="description"
          maxLength={DESCRIPTION_MAX}
          defaultValue={chain.description ?? ""}
          className={inputClass}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "Saving…" : "Save"}
        </button>
        <ActionMessage state={state} />
      </div>
    </form>
  );
}

export function DeleteChainButton({ chain, runs }: { chain: Chain; runs: number }) {
  const [state, action, pending] = useActionState(async () => deleteChain(chain.id), IDLE);

  return (
    <form
      action={action}
      onSubmit={(event) => {
        const message = `Delete “${chain.name}”, its steps, ${runs === 1 ? "its run" : `its ${runs} runs`}, and the examples saved for it? This can't be undone.`;
        if (!window.confirm(message)) event.preventDefault();
      }}
      className="flex flex-wrap items-center gap-3"
    >
      <button type="submit" disabled={pending} className={`${dangerButtonClass} text-sm font-medium`}>
        {pending ? "Deleting…" : "Delete this chain"}
      </button>
      <ActionMessage state={state} />
    </form>
  );
}
