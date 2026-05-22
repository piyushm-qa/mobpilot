import { describe, it, expect } from 'vitest';
import { mobScriptSchema } from './dsl';

describe('mobScriptSchema', () => {
  it('accepts a valid script', () => {
    const script = {
      version: 1,
      name: 'login',
      params: { user: 'demo' },
      steps: [
        { action: 'open_app', package: 'com.example' },
        { action: 'tap', predicate: { text: 'Sign in' } },
        { action: 'type', predicate: { resourceId: 'user' }, text: '${user}' },
        { action: 'assert_exists', predicate: { textContains: 'Dashboard' },
          onFailure: { strategy: 'retry', max: 3, backoffMs: 200 } },
      ],
    };
    expect(() => mobScriptSchema.parse(script)).not.toThrow();
  });

  it('rejects an unknown action', () => {
    const bad = { version: 1, name: 'x', steps: [{ action: 'fly' }] };
    expect(() => mobScriptSchema.parse(bad)).toThrow();
  });

  it('rejects a script with the wrong version', () => {
    const bad = { version: 2, name: 'x', steps: [] };
    expect(() => mobScriptSchema.parse(bad)).toThrow();
  });

  it('accepts a bare tap step — predicate/coordinates are validated by the engine at run time', () => {
    expect(() => mobScriptSchema.parse({
      version: 1, name: 'x', steps: [{ action: 'tap' }],
    })).not.toThrow();
  });

  it('rejects an invalid textRegex pattern', () => {
    expect(() => mobScriptSchema.parse({
      version: 1, name: 'x',
      steps: [{ action: 'assert_exists', predicate: { textRegex: '[unclosed' } }],
    })).toThrow();
  });

  it('rejects an empty script name', () => {
    expect(() => mobScriptSchema.parse({ version: 1, name: '', steps: [] })).toThrow();
  });
});
