"use client";

import { Input, type InputProps, type InputRef } from "antd";
import { useState, type Ref } from "react";
import { IconEye, IconEyeOff } from "@/components/icons";
import s from "./form-field.module.css";

/**
 * A password input with a real, keyboard-reachable show/hide button (antd's built-in eye is an icon,
 * not a button). The button keeps one label and reports its state with aria-pressed.
 */
export function PasswordInput(props: Omit<InputProps, "type" | "suffix"> & { ref?: Ref<InputRef> }) {
  const [visible, setVisible] = useState(false);
  return (
    <Input
      {...props}
      type={visible ? "text" : "password"}
      suffix={
        <button type="button" className={s.toggle} aria-label="Show password" aria-pressed={visible} onClick={() => setVisible((value) => !value)}>
          {visible ? <IconEyeOff /> : <IconEye />}
        </button>
      }
    />
  );
}
