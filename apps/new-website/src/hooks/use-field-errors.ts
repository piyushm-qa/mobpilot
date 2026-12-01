"use client";

import { useState } from "react";

/**
 * Field errors from two sources: the shared zod schema checked in the browser before sending, and
 * the Server Action's answer. Editing a field clears its error until the next answer.
 */
export function useFieldErrors(serverErrors: Record<string, string> | undefined) {
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
  const [answer, setAnswer] = useState(serverErrors);

  // A new answer from the server: show all of its errors again (adjusting state during render).
  if (answer !== serverErrors) {
    setAnswer(serverErrors);
    setCleared(new Set());
  }

  return {
    errorOf: (field: string): string | undefined => clientErrors[field] ?? (cleared.has(field) ? undefined : serverErrors?.[field]),
    setClientErrors,
    clear: (field: string) => {
      setClientErrors((current) => {
        if (!(field in current)) return current;
        const next = { ...current };
        delete next[field];
        return next;
      });
      setCleared((current) => (current.has(field) ? current : new Set(current).add(field)));
    },
  };
}
