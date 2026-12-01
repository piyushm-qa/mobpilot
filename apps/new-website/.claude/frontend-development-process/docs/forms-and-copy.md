# Forms and copy

The words inside a form field are a contract with the person filling it in, not
decoration. This file covers placeholder text, hint text, the required marker, length
limits, and the copy embedded in inputs — distinct from `frontend-conventions.md`'s
rules for how a form component is structured. Every rule below is about what a person reads before they've typed
anything, and what happens to that information the instant they start.

---

## Placeholders are instructions, never sample values

**A placeholder tells the person what to type, pick, or search for, in plain words —
it never shows what a real answer would look like.** "Enter the record's display name"
is an instruction. "Ada Lovelace" is a sample. The moment a placeholder looks like a
real value, it reads as a value already filled in, not as guidance — and on any screen
that involves money, that misreading is one someone will act on.

> **Live bug — do not copy this:** a numeric field's placeholder was styled to look
> like a live balance once the browser's own input-styling had darkened the grey
> placeholder text toward the entered-text color. The field held nothing. The person
> read the sample as their real number, paused before submitting because it looked
> wrong for them, and only continued after re-checking elsewhere that the field was in
> fact empty. The fix was not a color change — it was removing the fake value and
> replacing it with an instruction.

---

## The verb names the action and matches the control

**Use the verb that matches what the control actually does**, not a generic verb
copied from a different field type:

- Free typing → an entry verb ("Enter…").
- Any dropdown or picker, filters included → a selection verb ("Choose…", "Select…").
- A search box → a search verb ("Search…").
- Free-form long text → a description verb ("Describe…").

A filter is a picker, not a special case: its resting, unselected state is communicated
by the control itself being empty, never by a label standing in for "everything" — see
the filter row below.

> **Trap:** copying a placeholder's verb from a different control type carries the
> wrong affordance with it. "Enter a category" phrased for a free-text field, glued
> onto a dropdown, tells someone to type an answer the control will silently reject —
> only a value already in its list is a legal one.

---

## Name the field precisely

**The placeholder names the specific field, not a generic stand-in.** "Enter the
record's reference number" tells the person exactly what belongs there. "Enter a
value" tells them nothing they didn't already know from the label being present at
all — and on a form with several similar fields side by side, a generic placeholder is
the reason two of them get filled in backwards.

---

## A search box promises only what the backend actually searches

**Name only the fields the query looks at — never more.** If the search only matches
against a name, the placeholder says "Search by name," not "Search by name, email, or
reference number" with two of those three silently ignored.

> **The failure this prevents:** a search box whose placeholder promises a field the
> query doesn't touch. Someone searches by that field for a record they know exists,
> gets nothing back, and concludes the record isn't there. The placeholder lied, and
> the person pays for it in trust — the next search, on a field that does work, starts
> from the assumption the tool is broken.

---

## "(optional)" belongs on the label, never in the placeholder

**A required-field marker on the label already states which fields are required — its
absence already means a field is optional.** Don't restate that inside the placeholder
text. And never suppress the required-marker on a form that has required fields to
avoid the inconsistency of marking some but not others; an unmarked form with mixed
requirements just means every field looks optional until the person submits and finds
out otherwise.

> **Trap:** a required-marker left off because "the form only has one required field
> so it's obvious" stops being obvious the moment a second required field is added
> later, by someone who never saw the original reasoning.

---

## The required marker is drawn in ONE place

**Decide once, in the app's theme or form config, how and where the required marker
is drawn (which side of the label, which colour). Every form then inherits it, and no
form passes its own marker setting except to turn the marker off.** In component
libraries where a form-level prop overrides the global config (antd's `requiredMark`
on `<Form>` over `ConfigProvider`'s `form.requiredMark` is one), that prop replaces
the app's renderer with the library default. The result is a marker on the other side
of the label in the library's own colour, on that one form only.

> **Live bug — do not copy this:** the app's theme drew the red `*` after each label.
> Two dialogs added later passed a bare `requiredMark` (meaning "true") on their form,
> believing it switched the markers on. They were already on. The prop swapped in the
> library's default, which puts the `*` *before* the label. QA filed "the stars are
> in the wrong place" against those two dialogs while every other form in the app
> looked right. The fix was deleting the prop, not adding styling.

- Allowed on a single form: turning the marker off (when the labels draw their own),
  or a custom render function that reuses the app's one marker component.
- ⛔ Never a bare or `true` marker prop. It looks like "enable" but it means
  "replace the app's renderer".
- **Gate:** a source-scan test that fails on a bare or `={true}` marker prop in any
  component file, plus one rendered test of a real dialog asserting the marker is
  the label's *last* child. A test that only checks "a marker exists" passes on the
  bug.

---

## A length limit stops at the limit

**When a field has a maximum length, the field refuses the character past it. It does
not accept the text and then show an error.** Set the input's native `maxLength` to
the same number the server enforces, so the extra keystroke never lands. QA's wording
of the rule: the user must not be able to type character 2,001 into a 2,000-character
field.

Where the field also shows a counter or a "too long" message, keep both, and drive
them from the **attempt**:

- A key pressed in a full field, or a paste that did not fit (the browser keeps the
  part that fits and drops the rest), shows the over-limit message and turns the
  counter red.
- The message clears once the text is shorter than the limit again.
- Put this in one shared hook or helper that every limited field spreads onto its
  input (`maxLength` plus the key and paste handlers). Never write the handlers per field.

**A value that is already too long is never cut.** Text loaded from storage or
prefilled from an older, looser limit shows its error. It may be shortened, but it is
never silently truncated, and saving refuses it until it fits. Cutting it on load
destroys data the person never chose to remove.

> **Trap:** a library option that formats or trims what exceeds the count (antd's
> `count.exceedFormatter` is one) cuts text on every render, prefilled values
> included. That breaks the rule above. Use the native `maxLength` for new input, and
> leave stored text alone.

> **History:** the earlier version of this rule let text run past the limit and
> showed a red counter. QA rejected it: a person typed a long note, saw red, and had
> to work out what to delete. Stopping at the limit removes that step, and the
> message on the attempt explains why the key did nothing.

---

## An example that helps goes in a hint, never in the placeholder

**If a worked example genuinely helps someone fill in a field, it belongs in a
dedicated hint or helper element attached to the field — not inside the placeholder.**
A placeholder disappears the instant the person starts typing. Any information stated
only there is lost exactly when it might have mattered — mid-entry, when the person is
second-guessing the format.

```
Field:
  label:        "Reference code"
  placeholder:  "Enter the reference code"
  hint:         "Format: three letters, then four digits"
```

The hint persists through typing; the placeholder never does. Anything load-bearing
goes in the part that stays on screen.

---

## The comparison, field by field

| Field type | ✅ Correct | ⛔ Never |
| --- | --- | --- |
| Plain text | "Enter the item's name" | "Blue Widget Pro" / "e.g. Blue Widget Pro" |
| Email / phone | "Enter an email address" | "name@example.com" |
| Numeric | "Enter the quantity" | "42" or "Enter the quantity (optional)" |
| Long free text | "Describe the issue" | "For example, describe what happened and when" |
| Select / picker | "Choose a category" | "Category" (no verb, no instruction) |
| Filter dropdown | *(empty — no placeholder text)* | "All categories" / "Any category" |
| Date picker (+ range) | "Select a date" / "Start date", "End date" | "01/01/2024" / "mm/dd/yyyy" |
| Search box | "Search by name" *(only if name is what's indexed)* | "Search by name, email, or ID" when only one of those is actually queried |

**Gate:** recommended check to add to the test suite — a lint or test step that scans
every placeholder string in the codebase for the banned patterns above: `e.g.`, `for
example`, a fake email/domain shape, a leading `All ` or `Any ` on a filter, and the
literal substring `(optional)`. This does not exist yet; it is a proposal, not a
guarantee already enforced.

---

## Closing checklist

- [ ] Every placeholder is an instruction, not a value that could be mistaken for one.
- [ ] The placeholder's verb matches the control (entry / selection / search / description).
- [ ] The placeholder names the specific field, not a generic stand-in.
- [ ] A search box's placeholder names only fields the backend actually searches.
- [ ] No placeholder contains "(optional)"; every required field still shows its marker.
- [ ] No form passes its own required-marker setting except "off" or the app's own renderer;
      the marker sits on the same side of the label on every form.
- [ ] A limited field stops at the server's limit (`maxLength`); an attempt past it shows the
      message; a stored value that is already too long is shown, never cut, and Save refuses it.
- [ ] Any genuinely helpful example lives in a hint element, not the placeholder.
- [ ] A filter's unselected state is an empty control, never an "All …"/"Any …" label.
