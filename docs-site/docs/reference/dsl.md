---
sidebar_position: 2
---

# DSL Reference

The `.mob` DSL is the only way the agent can drive the UI. It's a JSON
script of typed action steps validated by zod (`packages/shared/src/dsl.ts`).

## Script shape

```json
{
  "version": 1,
  "name": "<short-step-name>",
  "steps": [ ... ]
}
```

Pass this object (not a JSON string!) as the `script` arg of
`mcp__mobpilot__execute_dsl`.

## Actions

Only these 11 actions are valid. Anything else returns HTTP 400 with
`Invalid discriminator value`.

### `open_app`
Launch an app by package.
```json
{ "action": "open_app", "package": "com.example.app" }
```

### `kill_app`
Force-stop an app.
```json
{ "action": "kill_app", "package": "com.example.app" }
```

### `tap`
Tap an element OR raw coordinates.
```json
{ "action": "tap", "predicate": { "text": "Next" } }
{ "action": "tap", "x": 540, "y": 1200 }
```

### `swipe`
Drag from one point to another.
```json
{
  "action": "swipe",
  "from": { "x": 500, "y": 1500 },
  "to": { "x": 500, "y": 500 },
  "durationMs": 300
}
```

### `type`
Type text into an element (or the focused field if no predicate).
```json
{ "action": "type", "predicate": { "id": "email" }, "text": "qa@example.com" }
```

### `press_key`
Hardware key event.
```json
{ "action": "press_key", "key": "BACK" }
{ "action": "press_key", "key": "HOME" }
{ "action": "press_key", "key": "ENTER" }
{ "action": "press_key", "key": "APP_SWITCH" }
```

### `wait_for`
Block until an element appears (or timeout).
```json
{
  "action": "wait_for",
  "predicate": { "text": "Welcome" },
  "timeoutMs": 5000
}
```

### `delay`
Pause N milliseconds.
```json
{ "action": "delay", "ms": 800 }
```

### `assert_exists`
Fail the script if the predicate doesn't match.
```json
{ "action": "assert_exists", "predicate": { "text": "Login" } }
```

### `assert_count`
Fail if the number of matches doesn't equal `count`.
```json
{ "action": "assert_count", "predicate": { "class": "android.widget.Button" }, "count": 3 }
```

### `assert_text`
Fail if the matched element's text doesn't equal `equals`.
```json
{ "action": "assert_text", "predicate": { "id": "title" }, "equals": "Welcome" }
```

## ❌ Actions that DO NOT exist

If the agent tries any of these, you'll get a `Invalid discriminator value`
error:

- **`observe`** — to inspect the screen, call `mcp__mobpilot__get_screenshot`
  (returns a PNG) instead.
- **`input_text`** — use `type` instead.
- **`scroll`** — use `swipe`.

## Predicates

Used by `tap`, `type`, `wait_for`, `assert_*`. Match elements in the UI
tree by any combination of:

```json
{
  "text": "Continue",                  // exact text match
  "id": "btn_login",                   // resource-id match
  "class": "android.widget.Button",    // class match
  "contentDescription": "Submit"       // a11y label match
}
```

All fields are optional — combine them for narrower matches.

## Common gotchas

1. **`script` must be an object, not a string.** Wrapping it in JSON.stringify
   then passing the string is a common mistake. The MCP server now auto-parses
   strings as a fallback, but the canonical way is object literal.
2. **Predicates are exact match, not substring.** "Save Property" ≠ "Save".
3. **Coordinates are screen pixels.** Same coords work across orientations
   only if the screen actually rotated.
4. **Timeouts default to 5000ms.** For slow networks, set `timeoutMs: 15000`.
