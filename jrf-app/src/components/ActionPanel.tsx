"use client";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { transition } from "@/app/actions";
import type { Action } from "@/lib/workflow";

function Confirm({ action }: { action: Action }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={action.tone === "go" ? "" : action.tone} disabled={pending} aria-busy={pending}>
      {pending ? "Working" : `Confirm: ${action.label}`}
    </button>
  );
}

// Pick an action, see where it goes, give a reason when one is required, confirm once.
export default function ActionPanel({ id, actions, scope, draft, lastAction }: {
  id: string; actions: Action[]; scope: string; draft?: string; lastAction?: string;
}) {
  const initial = actions.find((a) => a.key === lastAction) ?? null;
  const [chosen, setChosen] = useState<Action | null>(initial);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (chosen) reasonRef.current?.focus(); }, [chosen]);
  const reasonId = `${scope}-reason`;

  return (
    <div className="form">
      <div className="row" role="group" aria-label="Choose an action">
        {actions.map((a) => (
          <button key={a.key} type="button" className={a.tone === "go" ? "" : a.tone}
            aria-pressed={chosen?.key === a.key} onClick={() => setChosen(a)}>{a.label}</button>
        ))}
      </div>
      {chosen && (
        <form action={transition} className="confirm-sheet form">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="action" value={chosen.key} />
          <p style={{ margin: 0 }}><strong>{chosen.label}</strong>{chosen.to && <><br /><span className="muted">Goes to: </span>{chosen.to}</>}</p>
          <label htmlFor={reasonId}>{chosen.needsReason ? "Reason (required)" : "Comment (optional)"}
            <textarea id={reasonId} ref={reasonRef} name="comment" required={chosen.needsReason} minLength={chosen.needsReason ? 3 : undefined}
              defaultValue={draft ?? ""} maxLength={1000} rows={4}
              placeholder={chosen.needsReason ? "Write why. The next person sees this, and it stays in the history." : "Optional note for the next person"} />
          </label>
          <div className="row">
            <Confirm action={chosen} />
            <button type="button" className="back" onClick={() => setChosen(null)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
