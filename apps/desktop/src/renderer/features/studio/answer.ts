/** The server no longer holds this question: already answered, or the run ended. */
export const isNotPending = (e: unknown): boolean => /not pending/i.test(e instanceof Error ? e.message : String(e));
