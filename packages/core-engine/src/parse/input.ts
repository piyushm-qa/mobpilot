import type { KeyCode } from '@mobpilot/shared';

export const KEYCODES: Record<KeyCode, number> = {
  HOME: 3,
  BACK: 4,
  MENU: 82,
  POWER: 26,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  ENTER: 66,
  APP_SWITCH: 187,
  DEL: 67,
  TAB: 61,
};

// Every character the device shell treats specially, including glob and comment characters.
const SPECIAL = /[()<>|;&*\\~"'`$?[\]{}#!]/g;

/** Escapes text for `adb shell input text`: spaces become %s, shell chars escaped. */
// Spaces become %s (the token `adb shell input text` uses for a space). A literal
// "%s" already present in the text is not distinguished from an encoded space —
// a known, low-severity limitation acceptable for test-automation input.
export function escapeInputText(text: string): string {
  // A newline would end the device-side command and start a new one; callers type lines separately.
  if (/[\r\n\0]/.test(text)) throw new Error('escapeInputText: newlines and NUL must be typed separately');
  return text.replace(SPECIAL, (c) => `\\${c}`).replace(/ /g, '%s');
}
