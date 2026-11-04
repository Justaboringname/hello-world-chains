"use client";

import { useActionState } from "react";
import { deleteRun, saveExample } from "@/app/(tool)/runs/actions";
import { ActionMessage } from "@/components/action-message";
import { dangerButtonClass } from "@/components/form-styles";
import { IDLE } from "@/lib/action-state";

// "★ Save as example" next to one caption. Already-saved ones say so.
export function SaveExampleButton({ runId, index, saved }: { runId: number; index: number; saved: boolean }) {
  const [state, action, pending] = useActionState(async () => saveExample(runId, index), IDLE);
  const done = saved || state.status === "success";

  return (
    <form action={action} className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="submit"
        disabled={pending || done}
        className={`rounded-full px-3 py-1 text-xs font-medium transition ${
          done
            ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
            : "border border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        } disabled:cursor-default`}
      >
        {pending ? "Saving…" : done ? "★ Example" : "☆ Save as example"}
      </button>
      {state.status === "error" && <ActionMessage state={state} className="text-xs" />}
    </form>
  );
}

export function DeleteRunButton({ runId }: { runId: number }) {
  const [state, action, pending] = useActionState(async () => deleteRun(runId), IDLE);

  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm("Delete this run and what each step answered? Saved examples stay.")) event.preventDefault();
      }}
      className="flex flex-wrap items-center gap-3"
    >
      <button type="submit" disabled={pending} className={`${dangerButtonClass} text-sm font-medium`}>
        {pending ? "Deleting…" : "Delete this run"}
      </button>
      <ActionMessage state={state} />
    </form>
  );
}
