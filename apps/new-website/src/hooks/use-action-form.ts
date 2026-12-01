"use client";

import { startTransition, useActionState, useEffect, useId, type FormEvent } from "react";
import type { $ZodType } from "zod/v4/core";
import { safeParse } from "zod/mini";
import { fieldErrorsOf, initialFormState, type FormState } from "@/lib/form-state";
import { useFieldErrors } from "./use-field-errors";

type Action<S> = (previous: S, formData: FormData) => Promise<S>;

function focusField(formId: string, field: string | undefined) {
  if (!field) return;
  document.getElementById(formId)?.querySelector<HTMLElement>(`[name="${CSS.escape(field)}"]`)?.focus();
}

/**
 * A form backed by a Server Action. Spread `formProps` onto the <form>.
 *
 * - Before hydration, `<form action={formAction}>` posts natively, so the form works without
 *   JavaScript (data-fetching-and-mutations.md:193-195).
 * - After hydration, `onSubmit` checks the shared zod schema first, then dispatches the action
 *   itself. Dispatching manually also skips React's automatic form reset, which would desync Ant
 *   Design's controlled inputs.
 * - Focus moves to the first field with an error, from the browser check or from the server.
 */
export function useActionForm<S extends FormState>(
  action: Action<S>,
  options: { schema?: $ZodType; prepare?: (formData: FormData) => Record<string, unknown> } = {}
) {
  // S is a plain object (never a promise), so Awaited<S> is S; TypeScript cannot see that for a generic.
  const [state, formAction, pending] = useActionState<S, FormData>(
    action as (previous: Awaited<S>, formData: FormData) => Promise<S>,
    initialFormState as Awaited<S>
  );
  const errors = useFieldErrors(state.fieldErrors);
  const formId = useId();

  useEffect(() => {
    if (state.status === "error" && state.fieldErrors) focusField(formId, Object.keys(state.fieldErrors)[0]);
  }, [state, formId]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const formData = new FormData(event.currentTarget);
    if (options.schema) {
      const input = options.prepare ? options.prepare(formData) : Object.fromEntries(formData);
      const parsed = safeParse(options.schema, input);
      if (!parsed.success) {
        const problems = fieldErrorsOf(parsed.error);
        errors.setClientErrors(problems);
        focusField(formId, Object.keys(problems)[0]);
        return;
      }
    }
    errors.setClientErrors({});
    startTransition(() => formAction(formData));
  };

  return {
    state,
    pending,
    errorOf: errors.errorOf,
    clear: errors.clear,
    formProps: { id: formId, action: formAction, onSubmit, noValidate: true },
    /**
     * A field id unique on the page. Next.js keeps the previous page mounted (hidden) for back and
     * forward navigation, so two forms can share the DOM: fixed ids like "password" would collide.
     */
    fieldId: (name: string) => `${formId}-${name}`,
  };
}
