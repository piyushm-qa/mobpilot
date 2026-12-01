"use client";

import { useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";

/**
 * A field that stops at its limit (forms-and-copy.md, "A length limit stops at the limit").
 *
 * The native `maxLength` refuses the extra character. The over-limit message appears only on an
 * *attempt*: a key pressed in a full field, or a paste that did not fit. It clears once the text is
 * shorter than the limit again. Every limited field spreads `inputProps` onto its input: one place,
 * never handlers written per field. Text is never cut.
 */
export function useLengthLimit(max: number) {
  const [overLimit, setOverLimit] = useState(false);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const field = event.currentTarget;
    const typesCharacter = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    const replacesSelection = (field.selectionEnd ?? 0) > (field.selectionStart ?? 0);
    if (typesCharacter && !replacesSelection && field.value.length >= max) setOverLimit(true);
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const field = event.currentTarget;
    const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
    const pasted = event.clipboardData.getData("text").length;
    if (field.value.length - selected + pasted > max) setOverLimit(true);
  };

  const onInput = (event: FormEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.currentTarget.value.length < max) setOverLimit(false);
  };

  return {
    inputProps: { maxLength: max, onKeyDown, onPaste, onInput },
    overLimit,
    message: `You can use up to ${max} characters.`,
  };
}
