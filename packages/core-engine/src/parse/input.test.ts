import { describe, it, expect } from 'vitest';
import { escapeInputText, KEYCODES } from './input';

describe('escapeInputText', () => {
  it('replaces spaces with %s for `adb shell input text`', () => {
    expect(escapeInputText('hello world')).toBe('hello%sworld');
  });

  it('backslash-escapes shell-significant characters', () => {
    expect(escapeInputText('a(b)c')).toBe('a\\(b\\)c');
  });
});

describe('KEYCODES', () => {
  it('maps named keys to Android key codes', () => {
    expect(KEYCODES.HOME).toBe(3);
    expect(KEYCODES.BACK).toBe(4);
    expect(KEYCODES.ENTER).toBe(66);
  });
});
