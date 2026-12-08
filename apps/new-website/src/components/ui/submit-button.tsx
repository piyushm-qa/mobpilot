"use client";

import { Button, type ButtonProps } from "antd";
import { useFormStatus } from "react-dom";

/**
 * A form's submit button. While the form's Server Action runs it shows `pendingLabel` and cannot be
 * pressed again (no double submit). Pending ends on every outcome (frontend-bugs.md:97, 149).
 * `pending` comes from the form's useActionState. useFormStatus covers a form that posted natively.
 * Must be rendered inside the <form>.
 */
export function SubmitButton({
  children,
  pendingLabel,
  pending: pendingProp,
  ...props
}: Omit<ButtonProps, "loading" | "htmlType"> & { pendingLabel: string; pending?: boolean }) {
  const status = useFormStatus();
  const pending = Boolean(pendingProp) || status.pending;
  // Design system: a form's primary action is the 48px button; secondary ones keep the default size.
  const size = props.size ?? (props.type && props.type !== "primary" ? undefined : "large");
  return (
    <Button type="primary" htmlType="submit" block loading={pending} {...props} size={size}>
      {pending ? pendingLabel : children}
    </Button>
  );
}
