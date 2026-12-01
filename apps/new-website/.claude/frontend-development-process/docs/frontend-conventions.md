# Frontend conventions

How these React frontends are actually structured, at the folder level and the component
level — not a style guide for React in general. **Check `variants.md` first**: which
folder convention and which prop-typing habit a given repo actually uses is a detected
fact, not something to assume from the last repo you were in.

Shapes below are illustrative — a generalized description of what the real files look
like, not a verbatim quote of any single one of them. Copy the structure; take the exact
names from the sibling file you are actually working next to.

---

## Folder layout: strict per-module vs. flat

This family of frontends uses one of two structural conventions. Confirm which one a repo
uses (`variants.md` has the detection command) before adding a file, and hold to it for the
whole change — a page built half in one convention and half in the other is now two
things to learn instead of one, for every developer after you.

### Strict per-module

```
src/
├── pages/
│   └── <Module>/
│       ├── shared/          # helpers, hooks, small components used only inside this module
│       └── <Module>.tsx     # the page itself
├── components/
│   └── UI/                  # generic, reusable primitives — a page never leaks into here
├── services/
│   ├── Apis/                  # thin wrapper functions, one per endpoint or endpoint group
│   └── Store/
│       └── <Slice>/
│           ├── action.js      # action creators / thunks
│           └── slice.js       # reducer + selectors
├── hooks/                     # cross-module hooks
├── utils/                     # cross-module pure helpers
└── constants/                  # cross-module constants
```

**`pages/<Module>/` owns everything local to that module**, including its own filter state
and local UI state. `shared/` inside it holds anything reused by more than one file in the
module but not generic enough for `components/UI/` and not global enough for the store — a
module-specific hook, a small subcomponent two of the module's own screens both render.
Nothing outside the module imports from another module's `shared/`; the moment two modules
want the same helper, that helper has outgrown being module-local — promote it to `utils/`
or `hooks/` instead of reaching across.

**`components/UI/` is for primitives, not features.** A button, a modal shell, a table —
never a component that imports a service, dispatches an action, or knows which page it is
rendered on. If a file under `components/UI/` starts importing from `services/`, it has
stopped being a primitive and belongs under a module's own `shared/` instead.

**`services/Apis/` functions are thin wrappers, nothing else.** One function per endpoint,
or a small related group, doing exactly the request and the response-shape mapping — no
caching, no derived state, no decision-making about what the result means. A wrapper that
also decides what to do with the result has taken on a service's job inside what is meant
to be a dial tone.

**`services/Store/<Slice>/` splits `action.js` from `slice.js`, one folder per slice.**
`action.js` holds the thunks and action creators — anything that talks to `Apis/` or does
async work. `slice.js` holds the reducer and the slice's own selectors. Splitting them
means a reviewer can read what a slice *does* without reading through what it *contains*,
and the reverse.

**A module page that has grown past a few hundred lines is a foldering problem, not a
state problem.** The fix is the same shape backend uses for a god service: extract into
`shared/` — a hook per concern the page currently inlines, a subcomponent per section of
the render tree — rather than adding yet another `useState` and `useEffect` to the one
file. See `design-patterns.md`'s anti-patterns section for what this looks like left
unfixed: a single file mixing every field's state, two inline API calls, and inline
navigation logic, all in one component.

> **Trap:** Adding a new top-level folder (`helpers/`, `lib/`, a second `shared/` at the
> root) the first time something doesn't obviously fit one of the folders above. Almost
> everything that looks placeless is actually a `utils/` function, a `hooks/` hook, or
> belongs inside the one module that uses it — a new root folder is usually a sign the real
> question ("is this cross-module, or does it belong to one module?") wasn't asked yet, not
> a sign the structure is missing a bucket.

### Flat

```
src/
└── components/
    ├── Header.tsx
    ├── LoginForm.tsx
    ├── DataTable.tsx
    └── SettingsPanel.tsx
```

One component per file, no nesting by feature or module, no dedicated state-slice
folders. This convention shows up on repos with a small surface area — a browser-extension
popup, a single-purpose admin panel — where the per-module ceremony above would cost more
than it buys. State that would be a slice under the strict convention is typically local
state or a single shared context here.

**Do not introduce the strict convention's folders into a flat repo piecemeal.** A
`services/Store/` folder added next to a flat `components/` directory, for one feature,
because that's the shape you're used to, leaves the repo with two folder philosophies and
no rule for which new file goes where next. If a flat repo has genuinely outgrown it, that
is a deliberate restructuring decision — see `development-process.md` for how an R&D
decision like that gets raised — not something to back into one file at a time.

---

## State: only cross-route state goes in the store

**Only state that must survive a route change goes into the global store.** A page's own
filters, its local UI state — which row is expanded, whether a drawer is open, the draft
value of a field before it's submitted — stays inside that page: local state, or the
page's own `shared/` under the strict convention. It is not promoted to the store by
default, even when the store already has a slice that looks like a natural home for it.

The reasoning: promoting local state costs more than it looks like it does. Every
component that reads a shared slice now re-renders when a value changes it has nothing to
do with — another page's filter draft, mid-keystroke. And the behaviour local state gives
you for free — the filter resets the instant the page unmounts, because the state simply
stops existing — has to be hand-written as an explicit reset action once the same value
lives in the store; skip that and the next visit to the page opens with whatever the last
visit left behind.

> **The failure this prevents:** two unrelated pages sharing one "filters" slice because it
> was the easiest thing to reach for. Page A sets a filter and navigates away; Page B, which
> happens to read the same slice key for an unrelated list, opens already filtered, with no
> action on Page B that explains why. The bug report reads "the list is wrong," and the fix
> that actually holds is un-sharing the state — not patching whatever Page B renders when
> the filter is set.

Promote a value only once a second route genuinely needs to read or write it — the signed-in
user, feature flags, anything a header or a route guard has to check regardless of which
page is currently mounted. Once something is in the store, see `state-management.md` for
the rules that apply from there: race guards on superseded requests, storage authority in
apps with a persistent platform layer, and the rest.

---

## Component rules

**Components are PascalCase; everything else is kebab-case.** `UserCard.tsx` for a
component, `format-date.ts` for a utility, `use-debounced-value.ts` for a hook,
`card.types.ts` for a shared type file. The split is the fastest way to tell, from a file
listing alone, what exports a component versus a function.

**One responsibility per file.** A component that fetches its own data, owns a page's
worth of local state, *and* renders a large tree is three files pretending to be one.
Split the fetching into a hook, the state into whatever actually owns it, and keep the
component itself about rendering.

**Every component takes explicit, typed props — never an implicit shape.** Declare an
`interface` or `type` for the props and use it, even for a component with a single prop:

```tsx
interface UserCardProps {
  id: string;
  name: string;
  onSelect: (id: string) => void;
}

function UserCard({ id, name, onSelect }: UserCardProps) {
  return (
    <button onClick={() => onSelect(id)}>
      {name}
    </button>
  );
}
```

An inferred or `any`-typed prop object type-checks right up until the day a caller passes
the wrong shape, and the mismatch surfaces at runtime instead of at the point of use.

**Function components only.** No class components, no lifecycle methods, no
`this.setState`. A class component found in an older corner of a repo is legacy to route
around, not a pattern to extend — build new screens as function components with hooks, and
if you're already touching a class component's file for another reason, that's a fair
moment to convert it, not a reason to add a sibling class component next to it.

**Colors come from the theme or brand token set, never a one-off value.** Reach for the
token, not a hex or `rgb()` literal, even "just this once." An ad-hoc color type-checks and
lints clean, so nothing catches the first one — and a UI that has quietly grown a dozen
near-identical shades of the brand's primary color got there one one-off value at a time,
not in a single bad commit.

Before committing a new or changed component, confirm:

- [ ] Props are declared on an explicit `interface`/`type` — nothing implicit or `any`.
- [ ] Only theme/brand tokens are used for color — no ad-hoc hex/`rgb()` values.
- [ ] Strict type-checking passes clean.
- [ ] Lint passes clean.

---

## CMS-driven pages: the block registry

Some products serve pages whose content comes from a CMS or back office as structured
data, not from markup written into a page file. One dynamic route resolves the structured
content for the requested path, then walks its list of content blocks and, for each one,
maps the block's type identifier to a component through a single central registry object,
rendering the result in order.

**Never hardcode page content directly in a page file.** On a CMS-driven route, the page
component's job is to render whatever the registry resolves for it — it does not author
headings, copy, or a fixed section list itself. A hardcoded heading or feature list is
correct on the day it's written and silently wrong the day content changes, because
nothing about editing content in the CMS touches that file, and nothing signals that the
two have drifted apart.

```tsx
// illustrative shape — the structure to follow, not a literal file
const blockRegistry: Record<string, ComponentType<any>> = {
  hero: HeroBlock,
  richText: RichTextBlock,
  gallery: GalleryBlock,
  callToAction: CallToActionBlock,
};

function DynamicPage({ blocks }: DynamicPageProps) {
  return (
    <>
      {blocks.map((block) => {
        const Block = blockRegistry[block.type];
        return Block ? <Block key={block.id} {...block.props} /> : null;
      })}
    </>
  );
}
```

Adding a new block type is a new component plus one line in the registry — the same shape
used for every other swappable-implementation registry in this system. See
`design-patterns.md` for the named pattern this rule is built on: the rule for using the
registry lives here, and the pattern itself is named and walked through there.

> **Trap:** Destructuring a registry-mapped block component's props in its function
> signature — `function HeroBlock({ title, subtitle })` instead of
> `function HeroBlock(props)`. This is the one place in these conventions where
> destructuring in the signature is the thing to avoid, not the thing to reach for: a block
> component is called with one props object assembled by the registry, and a signature
> that names only the fields it currently expects silently drops anything else that object
> carries — a field an override or preview mechanism patches in after the fact, a key added
> to the block's schema that this one component hasn't caught up to yet. Take the object as
> a single parameter and read fields off it in the body, so a field the signature didn't
> anticipate is still reachable instead of silently discarded.

> **The failure this prevents:** a CMS editor changes a heading and publishes, and the live
> page doesn't change — because the heading was never actually wired to a block, it was
> typed straight into the page component the day the page shipped. Every future edit to
> that heading now needs a developer and a deploy, which is exactly the cost a CMS-driven
> route exists to remove.

---

## Adding a page or module

Under the strict convention:

1. Create `pages/<Module>/` with the page component, and a `shared/` folder once more than
   one file in the module needs something in common.
2. Add `services/Apis/` wrapper functions for any new endpoints the page needs — thin, one
   function per endpoint.
3. If the page's state must survive navigation to another route, add
   `services/Store/<Slice>/` with `action.js` and `slice.js`. If it doesn't, keep the state
   local to the page.
4. Pull anything genuinely cross-module into `hooks/`, `utils/`, or `constants/` — don't
   leave the same helper duplicated in two modules' `shared/` folders.
5. If the page is CMS-driven, register its block types in the block registry rather than
   writing content into the page component.

Under the flat convention:

1. Add one component file under `components/`, named for what it renders.
2. Keep its state local unless a second component genuinely needs to read or write the
   same value.
3. Fetch data inline or through whatever small helper the repo's existing components
   already use — this convention has no dedicated `Apis/` layer, so match what's already
   there rather than introducing one for a single component.

---

## Checklist

- [ ] Confirmed the repo's folder convention (strict per-module or flat) before adding a
      file, and matched it for the whole change.
- [ ] No page-local filter or UI state was promoted to the global store by default — only
      state a second route genuinely needs lives there.
- [ ] New component file is PascalCase; new non-component file is kebab-case.
- [ ] Each file has one responsibility; a page that has grown into several concerns has
      been foldered into `shared/`, not left to grow further.
- [ ] Every component has explicit, typed props — no implicit or `any` prop shapes.
- [ ] No new class components were added.
- [ ] Only theme/brand tokens were used for color.
- [ ] Strict type-checking and lint are both clean.
- [ ] CMS-driven page content is resolved through the block registry, not hardcoded in the
      page file.
- [ ] A registry-mapped block component takes its props as a single parameter and does not
      destructure them in its function signature.
