# Runtime and dependencies

The build toolchain, the UI libraries, and how a web app moves to new majors without a white page in
production. The baseline is a snapshot checked on 2026-11-24 against the npm registry; check it again
before starting a project (`npm view <package> version`) and read the target version's migration guide
through the library-docs server (Context7, `mcp-servers.md`). Versions here assume a Vite SPA; a
Next.js app has its own folder. The rules come from two web apps that moved to Node 26, Vite 8 and
ESLint 10 in November 2026 (one of them also to React Router 8 and jsdom 31), and a third that has
not moved yet.

---

## The baseline for a new web app

| Area | Use | Why, and what to watch |
| --- | --- | --- |
| Build runtime | **Node 26.13.1**, exact, in `.nvmrc` and the build image | Only the build runs Node; still one version everywhere |
| Module type | `"type": "module"` | Affects how CommonJS packages import (trap below) |
| UI runtime | React 19.3 | |
| Build | **Vite 8.3** with `@vitejs/plugin-react` 6 | Rolldown and Oxc replace Rollup and esbuild. One app's build fell from about 7 s to 1.2 s, with the same first-load JavaScript split into 37 cacheable files |
| Tests | Vitest 5.1 with `maxWorkers` capped, jsdom 31, Testing Library | Vitest 5 needs Node ≥ 22.12 and Vite ≥ 6.4; jsdom 31 needs Node 22.22+, 24.15+ or 26. Cap the workers as in the backend folder's file |
| Lint | **ESLint 10**, flat config, `eslint-plugin-react-hooks` 7, `eslint-plugin-react-refresh` 0.5 | `eslint-plugin-react` is no longer needed for `jsx-uses-vars` |
| Components | antd 6.7 with `@ant-design/icons` 6 | Icons 6 does not work with antd 5; upgrade both together |
| CSS | Tailwind 4.3 through `@tailwindcss/vite` | Configuration lives in CSS |
| State | `@reduxjs/toolkit` 2.15, `react-redux` 9.3 | |
| Routing | **`react-router` 8.5** | `react-router-dom` no longer exists in 8 (below). Needs Node ≥ 22.22 and React ≥ 19.2.7 |
| Push | `firebase` 13 | The service worker pins its own copy (below) |
| Microsoft sign-in | `@azure/msal-browser` 5.30, `@azure/msal-react` 5.8 | |
| Serving | nginx 1.30 (alpine) | Cache and security headers below |

---

## Build runtime and installs

The install policy is the same as the backend folder's `runtime-and-dependencies.md` ("One Node
version" and "Reproducible installs"): one Node version in every place, held equal by a test; commit
the lockfile and install with `npm ci`; raise `^` floors after an audit fix; scope `overrides` and
record why; review install scripts with `allowScripts`; do not trust `npm audit` alone. What is
specific to a web app:

> **Live bug — do not copy this:** one web app kept `package-lock.json` in `.gitignore`. Every uncached
> build took the newest release in range, and on one day its four environments and developers' laptops
> ran four different versions of the component library. Another web app still ignores its lockfile,
> builds on an older Node with `npm install`, and has no test runner.

- **Docker build stage.** `FROM node:26.13.1-alpine AS build`, `COPY package.json package-lock.json ./`,
  `RUN npm ci`, then the source. The runtime stage is nginx, so Node never reaches production; it still
  decides what gets built.
- **`allowScripts` entries a web app usually denies:** `@parcel/watcher`, `protobufjs`,
  `@firebase/util`. Approve `esbuild` only if a plugin still calls `transformWithEsbuild` (below).
- **A browser bundle can carry advisories it never ships.** The Firebase web SDK pinned a vulnerable
  `@grpc/grpc-js` for Firestore, which neither app imported. A scoped override cleared the audit:
  `"@firebase/firestore": { "@grpc/grpc-js": "^1.14.7" }`. Note that it can be dropped once Firestore
  stops pinning the old version.

---

## The upgrade order for a web app

1. **Lock first.**
2. **Node and the test runner, together** (Node 26's `localStorage`, below).
3. **Build tool, linter and DOM shim** (Vite, ESLint, jsdom).
4. **UI libraries** (component library, CSS, Firebase, MSAL, router).

Each batch is its own commit with lint, build and the full suite green. Each batch also needs a
production build opened in a real browser: `vite build && vite preview`, then click through the pages
the batch touched. The test runner's loader hides some breaks that only the production build shows
(the CommonJS trap below was invisible to 5,000 passing tests).

---

## Breaking changes already paid for

### Node 26 with Vitest 5

Node 26 has a global `localStorage`, which is `undefined` without a storage file. Under Vitest 3 it
shadowed jsdom's, and 640 tests failed at once. Vitest 5 keeps jsdom's. Move Node and the test runner
in the same batch.

### Vite 7 → 8

- **Rolldown and Oxc replace Rollup and esbuild.**
  - `build.rollupOptions` becomes `build.rolldownOptions`.
  - `esbuild` options are converted to `oxc` and deprecated. Options with no mapping are ignored
    without a warning; one app's `esbuild.logOverride` silently stopped doing anything. Delete them.
- **Vite no longer ships esbuild.**
  - Code that calls `transformWithEsbuild` needs `esbuild` as a dev dependency, or `transformWithOxc`.
  - One test compiled a backend file that way; it now imports the module directly.
- **`@vitejs/plugin-react` 6** requires Vite 8.

> **Trap:** a CommonJS-only package that sets `__esModule`, default-imported into a `"type": "module"`
> app, gives Vite 8 the whole `module.exports` object instead of `.default`. One app rendered a white
> page (React error #130) on every screen with a phone field, while the whole test suite passed: the
> test loader unwraps `.default`. Normalise such imports and guard them with a test that scans default
> imports of CommonJS packages:
>
> ```js
> import PhoneInputModule from "react-phone-input-2";
> const PhoneInput = PhoneInputModule.default ?? PhoneInputModule;
> ```

### ESLint 9 → 10

- **`.eslintrc` no longer loads.** Configuration is `eslint.config.js` only.
- **Config lookup now starts at each linted file's folder.** Pass `--config` if you relied on the
  working directory.
- **`eslint-plugin-react-refresh` 0.5** exports a named `reactRefresh`, and `configs.vite` is now a
  function.
- **`eslint-plugin-react`** was only kept for `react/jsx-uses-vars`, which ESLint 10 tracks itself.
- **New recommended rules:** `no-unassigned-vars`, `no-useless-assignment` and
  `preserve-caught-error`. Fix them, or set them to `warn` for one batch. Rethrow with
  `throw new Error(message, { cause: error })`.

```diff
-import react from "eslint-plugin-react";
-import reactRefresh from "eslint-plugin-react-refresh";
+import { reactRefresh } from "eslint-plugin-react-refresh";
 …
-  plugins: { react },
-  rules: { "react/jsx-uses-vars": "error" },
-  ...reactRefresh.configs.vite,
+  ...reactRefresh.configs.vite(),
```

### jsdom 29 → 30

Computed styles now follow the browser: a border with no style computes to `0px`. A test that sets
`borderBottomWidth: "1px"` must set `borderBottom: "1px solid"`.

### jsdom 30 → 31

**`:focus-visible` now matches whenever `:focus` does, however focus arrived.** jsdom 30 guessed from
the last pointer event; 31 does not model it. A test that checks "a click does not show the keyboard
treatment" can no longer tell a click from a Tab. In that one test, state the browser's answer and
say why; keep jsdom's own answer in the keyboard test, and confirm the click case in a real browser.

```js
// Only for the clicked element: a browser does not match :focus-visible after a pointer click.
const matches = Element.prototype.matches;
vi.spyOn(Element.prototype, "matches").mockImplementation(function (selector) {
  return selector === ":focus-visible" && this === trigger ? false : matches.call(this, selector);
});
```

### React Router 7 → 8

- **`react-router-dom` is removed.** v7 already collapsed it into `react-router` and kept the old
  package only so v6 imports still worked.
  - Import `RouterProvider` and `HydratedRouter` from `react-router/dom`.
  - Import everything else from `react-router`.
  - Change test mocks too: `vi.mock("react-router-dom", …)` becomes `vi.mock("react-router", …)`.
    One app changed 117 imports and two mocks.
  - Remove the package from `package.json`. `grep -rn "react-router-dom" src` must return nothing.
    An ESLint `no-restricted-imports` entry for it stops the old name coming back.
- **Requirements:** Node ≥ 22.22 (the package's `engines`); React and React DOM ≥ 19.2.7 (peer
  dependencies). The packages are ESM-only.
- **Declarative mode** (`<BrowserRouter>`, `<Routes>`, hooks) **needed no other change** in one app.
  8 removes the `v8_*` future flags, and makes middleware and the raw request in loaders the
  default: that is data-router and framework-mode work. Read those sections of the upgrade guide
  only if the app uses `createBrowserRouter` or framework mode.
- **Check in a browser,** on a production build: the public pages, a protected deep link that must
  redirect to sign-in, and an unknown path that must show the 404 page.

### antd 5 → 6, and 6.x → 6.7

- **v6 basics:**
  - React 18 or later.
  - `@ant-design/icons` 6 alongside.
  - Remove `@ant-design/v5-patch-for-react-19`.
  - Upgrade to the latest 5.x first and clear its deprecation warnings.
- **Props moved:**
  - `headStyle` / `bodyStyle` → `styles.header` / `styles.body`.
  - Popup class names and styles → `classNames.popup.root` and `styles.popup.root`.
  - CSS variables are on by default.
- **6.7 labels the Input clear button itself** (`allowClear.label`). A custom `clearIcon` with its own
  `aria-label` now competes with it. One helper keeps every list page consistent:
  ```jsx
  export const labelledClear = (label) => ({ clearIcon: <CloseCircleFilled aria-label={label} />, label });
  // <Input allowClear={labelledClear("Clear search")} />
  ```
- **6.7 hides Select's decorative arrow.** Pin the behaviour you rely on with a test.
- **`suffixIcon` is deprecated for `suffix`.** The rename itself changes nothing: 6.7 reads
  `suffix`, then `suffixIcon` (`select/index.js`). Under either name, an icon set unconditionally
  replaces the loading spinner, so pass `undefined` while loading. Rename it in the app-wide
  `ConfigProvider` `select` config and in props passed through wrapper components too; a
  type-aware scan does not see those.
- **Renames that still work in 6.7 but warn.** Do them after each minor; the old names are removed
  in a later major.
  - `notification.*({ message })` → `title`. The standalone `message.success(…)` API keeps its name.
    The type-aware scan finds only object literals passed straight in. It misses
    `notification[type]({ … })` and helpers whose returned object is passed or spread in
    (`notification.error({ ...refusalToast(msg) })`). One app's scan found 338 sites, and 8 more were
    in helpers and computed calls. List every `notification` call whose argument is not a plain
    object literal, fix what it builds, and confirm with a test run that prints no warning. Tests
    asserting `toHaveBeenCalledWith({ message })` on a mocked `notification` change with it.
  - Modal `maskClosable` → `mask={{ closable }}`.
  - Button `iconPosition` → `iconPlacement`.
  - `<Select.Option>` children → the `options` prop. Search then matches `label`, so
    `optionFilterProp="children"` becomes `"label"`.
- **Select's search props move into `showSearch`:** `optionFilterProp`, `filterOption`, `onSearch`
  and `searchValue` become `showSearch={{ optionFilterProp: "label" }}`.
  > **Trap:** an object in `showSearch` always turns search on. Moving these props into it on a
  > Select that does not search today (no `showSearch`, not `multiple` or `tags`) adds a search box.
  > Convert each site by hand.
- **React's `onKeyPress` is deprecated; `onKeyDown` is not a rename.** Keydown also fires for
  Backspace, Tab, the arrows and Ctrl/⌘ shortcuts. A "digits only" filter moved as-is blocks all of
  them: let keys whose `e.key` is longer than one character, and modified keys, through. Keypress
  also blocked Enter, and with it form submission from that field; keep or drop that on purpose.
- **`Input.OTP`'s `onChange` fires only when every box is filled.** The screen rule is in
  `auth-and-flows.md`.

### Tailwind 3 → 4

- **Imports.** `@import "tailwindcss";` replaces the three `@tailwind` directives.
- **Build.** Use the `@tailwindcss/vite` plugin instead of PostCSS.
- **Design tokens.** They live in an `@theme { … }` block in CSS, not in `tailwind.config.js`.
- **The upgrade tool.** `npx @tailwindcss/upgrade` (Node 20 or later) does most of the move.
- **Important modifier.** The `!` goes at the end: `bg-brand!`. The leading form (`!bg-brand`)
  still works but is deprecated.

### Firebase messaging service worker

`public/firebase-messaging-sw.js` loads the SDK from a CDN URL with a version in it, and that version
does not follow `package.json`. One app's worker stayed on 10.12 while the app ran 12.x. Bump both in
the same commit, and add a test that reads the version in the worker's `importScripts` URL and compares
it with `node_modules/firebase/package.json`.

---

## Serving the build

**Cache hashed files for a year, `index.html` never, and answer a missing hashed file with 404.**

> **Live bug — do not copy this:** during a rolling deploy, a request for a script that only the old
> build had reached a new pod. The pod's single-page-app fallback answered with `index.html` and a 200,
> the browser tried to run HTML as JavaScript, the page went white, and the edge cache kept that answer.

```nginx
location ^~ /assets/ {
  try_files $uri @missing_asset;
  add_header Cache-Control "public, max-age=31536000, immutable" always;
}
location @missing_asset {
  add_header Cache-Control "no-store" always;
  return 404;
}
location / {
  try_files $uri /index.html;
  add_header Cache-Control "no-cache" always;
}
```

**Send security headers from the app's own server, and check the real response.**
- **Which headers.** `Content-Security-Policy` (with `frame-ancestors`), `Referrer-Policy`
  (`strict-origin-when-cross-origin`, or `no-referrer` on pages that carry a token in the URL) and
  `X-Content-Type-Options: nosniff`.
- **Why.** One app's nginx sent only cache headers. Tokens kept in `localStorage` make CSP the main
  defence against an injected script reading them (`security.md`).
- **Check the response, not the file.** An ingress may add headers the repo does not show, or strip
  them: `curl -I`.

> **Trap:** nginx's `add_header` is not inherited into a `location` block that has its own
> `add_header`. Every location above sets `Cache-Control`, so server-level security headers vanish from
> exactly those responses. Repeat them in each location, or keep them in one `include` file that every
> location includes.

---

## Checklist

- [ ] `.nvmrc`, `engines` and the build image name the same Node, held equal by a test.
- [ ] The lockfile is committed; the build stage copies it by name and runs `npm ci`.
- [ ] `allowScripts`, raised floors and scoped overrides as in the backend folder's file.
- [ ] Node and the test runner moved together; Vite, ESLint and jsdom together; UI libraries last.
- [ ] Every batch was opened in a production build in a real browser, not only tested.
- [ ] After each batch, the code was moved onto the new version: deprecation warnings from the test
      run (`--reporter=default`) and the browser console fixed or recorded, old-version workarounds
      removed (the backend folder's upgrade procedure, step 7).
- [ ] The test runner's `maxWorkers` is capped in its config.
- [ ] React Router 8: no `react-router-dom` import or mock remains, and the package is gone.
- [ ] A test that depends on how focus arrived states the browser's answer (jsdom 31).
- [ ] CommonJS default imports are normalised (`.default ?? module`) and guarded by a test.
- [ ] Dead `esbuild` options are removed; `transformWithEsbuild` callers have a plan.
- [ ] antd and `@ant-design/icons` are on the same major; clear buttons use one labelling helper.
- [ ] The Firebase service worker's SDK version equals the installed package, held by a test.
- [ ] nginx: hashed assets immutable for a year, `index.html` `no-cache`, missing assets 404 `no-store`.
- [ ] CSP, `Referrer-Policy` and `nosniff` are on every response, checked with `curl -I`.
