import type { ReactNode } from "react";
import { IconCheck, IconCircleAlert } from "@/components/icons";
import { cn } from "@/lib/utils";
import s from "./form-field.module.css";

/**
 * A labelled field: label, required marker or "(optional)", the control, a hint and an error.
 *
 * - The required marker is drawn here and only here, as the label's last child
 *   (forms-and-copy.md, "The required marker is drawn in ONE place").
 * - The control gets its ARIA wiring from `fieldAria()`.
 */
export type FieldProps = {
  id: string;
  label: ReactNode;
  required?: boolean;
  optional?: boolean;
  hint?: ReactNode;
  /** The hint shows as met (a check mark, in green), for live rules like "at least 8 characters". */
  hintMet?: boolean;
  error?: string;
  children: ReactNode;
  className?: string;
};

export function RequiredMark() {
  return (
    <span className={s.required} aria-hidden="true">
      *
    </span>
  );
}

export function FormField({ id, label, required, optional, hint, hintMet, error, children, className }: FieldProps) {
  return (
    <div className={cn(s.field, className)}>
      <label htmlFor={id} className={s.label}>
        {label}
        {optional && <span className={s.optional}>(optional)</span>}
        {required && <RequiredMark />}
      </label>
      {children}
      {hint && (
        <span id={`${id}-hint`} className={cn(s.hint, hintMet && s.met)}>
          <IconCheck />
          <span>{hint}</span>
        </span>
      )}
      <span id={`${id}-error`} className={s.error} aria-live="polite">
        {error ? (
          <>
            <IconCircleAlert />
            {error}
          </>
        ) : null}
      </span>
    </div>
  );
}

/** ARIA for the control inside a FormField with the same id. */
export function fieldAria(id: string, { error, hint, required }: { error?: string; hint?: boolean; required?: boolean }) {
  return {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-required": required ? true : undefined,
    "aria-describedby": [hint ? `${id}-hint` : null, `${id}-error`].filter(Boolean).join(" "),
    status: error ? ("error" as const) : undefined,
  };
}

export const fieldStyles = s;
