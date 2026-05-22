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
};

const SPECIAL = /[()<>|;&*\\~"'`$]/g;

/** Escapes text for `adb shell input text`: spaces become %s, shell chars escaped. */
export function escapeInputText(text: string): string {
  return text.replace(SPECIAL, (c) => `\\${c}`).replace(/ /g, '%s');
}
