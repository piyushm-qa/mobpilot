import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Input } from "antd";
import { describe, expect, it } from "vitest";
import { FormField, fieldAria } from "@/components/ui/form-field";
import { PasswordInput } from "@/components/ui/password-input";
import { useLengthLimit } from "@/hooks/use-length-limit";
import { takeFragmentToken } from "@/lib/client/fragment-token";

describe("FormField", () => {
  it("draws the required marker as the label's last child, hidden from screen readers", () => {
    render(
      <FormField id="f-email" label="Email" required error="Enter a valid email address">
        <Input name="email" {...fieldAria("f-email", { required: true, error: "Enter a valid email address" })} />
      </FormField>
    );
    const label = screen.getByText("Email").closest("label")!;
    const marker = label.lastElementChild!;
    expect(marker.textContent).toBe("*");
    expect(marker).toHaveAttribute("aria-hidden", "true");
    const input = screen.getByRole("textbox", { name: "Email" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-required", "true");
    expect(input).toHaveAccessibleDescription("Enter a valid email address");
  });

  it("says (optional) on the label, never in the placeholder", () => {
    render(
      <FormField id="f-last" label="Last name" optional>
        <Input name="last_name" placeholder="Enter your last name" {...fieldAria("f-last", {})} />
      </FormField>
    );
    expect(screen.getByText("(optional)").closest("label")).not.toBeNull();
    expect(screen.getByRole("textbox", { name: /Last name/ })).toHaveAttribute("placeholder", "Enter your last name");
  });
});

function Limited() {
  const limit = useLengthLimit(5);
  return (
    <>
      <input aria-label="Code" {...limit.inputProps} />
      {limit.overLimit && <p role="status">{limit.message}</p>}
    </>
  );
}

describe("useLengthLimit", () => {
  it("stops at the limit and explains why only when a key is pressed in a full field", async () => {
    const user = userEvent.setup();
    render(<Limited />);
    const field = screen.getByRole("textbox", { name: "Code" });
    expect(field).toHaveAttribute("maxLength", "5");
    await user.type(field, "abcde");
    expect(screen.queryByRole("status")).toBeNull();
    await user.type(field, "f");
    expect(screen.getByRole("status")).toHaveTextContent("You can use up to 5 characters.");
    await user.type(field, "{Backspace}");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the message for a paste that did not fit", () => {
    render(<Limited />);
    const field = screen.getByRole("textbox", { name: "Code" });
    fireEvent.paste(field, { clipboardData: { getData: () => "123456789" } });
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});

describe("PasswordInput", () => {
  it("has a real button that shows and hides the password, with its state in aria-pressed", async () => {
    const user = userEvent.setup();
    render(<PasswordInput name="password" aria-label="Password" />);
    const input = screen.getByLabelText("Password", { selector: "input" });
    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(input).toHaveAttribute("type", "password");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    expect(input).toHaveAttribute("type", "text");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });
});

describe("takeFragmentToken", () => {
  it("reads the one-time token from #token= and removes it from the address bar", () => {
    window.history.replaceState(null, "", "/verify-email?x=1#token=qWBkkPhnGJ4wSCRkKa7Vm2tJmoQbSAbjdssdKy9xi-0");
    expect(takeFragmentToken()).toBe("qWBkkPhnGJ4wSCRkKa7Vm2tJmoQbSAbjdssdKy9xi-0");
    expect(window.location.hash).toBe("");
    expect(window.location.pathname + window.location.search).toBe("/verify-email?x=1");
  });

  it("returns null for a missing or malformed token, and still clears the fragment", () => {
    window.history.replaceState(null, "", "/reset-password#token=<script>");
    expect(takeFragmentToken()).toBeNull();
    expect(window.location.hash).toBe("");
  });
});
