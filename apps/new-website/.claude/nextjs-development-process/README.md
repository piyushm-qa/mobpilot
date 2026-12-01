# Next.js development process

The source of truth for how AI sessions and human developers work on the team's Next.js
frontends. Everything an agent needs lives here: the process, the variants, the
server/client boundary, the caching model, the performance budget, security, the skills
and the agent definitions.

**Performance and the server/client split are the centre of this set.** Most of what goes
wrong in a Next.js app does not show up as a failing build. It shows up as a route that
ships 400 KB of JavaScript because one layout says `'use client'`, as one user's data
served to another from a cache, or as a page that waits on four sequential requests. Four
documents own those problems: `server-client-boundary.md`, `rendering-and-caching.md`,
`waterfalls-and-rendering.md` and `performance.md`. Read them before writing anything
non-trivial.

## How this set relates to its siblings

| Folder | Covers | Relationship |
| --- | --- | --- |
| `../frontend-development-process/` | React SPAs, extensions, CMS sites and admin panels (CRA, Vite, Gatsby) | Shared React lessons (auth shell, token rules, copy rules, truncation policy) live there. This set points to them rather than repeating them |
| `../backend-development-process/` | The in-house Express/Node API | In the MERN family the Next.js server usually acts as a BFF in front of this API. Contracts, sessions and error shapes come from there |
| this folder | Next.js App Router apps: rendering, caching, Server Components, Server Actions, performance | Use it whenever `next` is in `package.json` |

**A Next.js repo uses this folder, not the React folder's skill.** The React folder's
general React lessons still apply. Its build-tool, routing and state assumptions do not.

## Layout

```
docs/                             the shared documents (source of truth)
  development-process.md          the mandatory workflow — START HERE
  variants.md                     how Next.js repos differ + how to detect which you're in
  senior-developer-role.md        how an AI session should behave
  server-client-boundary.md       what runs where; 'use client' placement; splitting components; leaks
  rendering-and-caching.md        caching strategy + cache map, Cache Components, revalidation
  waterfalls-and-rendering.md     network waterfalls and unnecessary renders: find, fix, measure
  performance.md                  budgets, measurement, Web Vitals playbooks, images — MOST IMPORTANT
  data-fetching-and-mutations.md  data access layer, Server Actions, Route Handlers, client fetching
  routing-and-layouts.md          app/ file conventions, layouts, parallel/intercepting routes, proxy
  project-structure.md            folder layout, naming, colocation, import rules
  state-management.md             the state ladder: server → URL → local → shared store
  ui-and-styling.md               Tailwind v4, shadcn/ui, tokens, responsive, a11y, motion
  auth-and-security.md            where auth is checked, Server Action authz, secrets, headers, CVEs
  seo-and-metadata.md             Metadata API, sitemap, robots, OG images, structured data
  testing.md                      unit/component/E2E split, what "verified" means, perf in CI
  deployment-and-config.md        next.config baseline, env vars, standalone Docker, self-host cache
  nextjs-bugs.md                  the QA-readable bug catalogue
  mcp-servers.md                  next-devtools-mcp, browser automation, docs lookup
  skills-catalog.md               installed community Next.js/UI skills: when to load, which are stale

skills/                           Claude Code skill entry points
  nextjs-developer/SKILL.md          any change in a Next.js repo — the entry point
  nextjs-route-generator/SKILL.md    scaffold a route segment in dependency order
  nextjs-performance-audit/SKILL.md  measure → locate → fix → re-measure
  nextjs-ui-builder/SKILL.md         server-first UI with shadcn/ui + Tailwind, client islands
                                     (their references/ are GENERATED from docs/ — do not author)

agents/                           agent definitions (Claude Code spawnable)
  senior-nextjs-frontend.md       implementation, feasibility, R&D
  nextjs-performance-engineer.md  performance investigation and fixes, measured before and after
  nextjs-code-reviewer.md         read-only review: boundary, caching, security, perf, a11y
```

## Baseline this set is written against

| | Baseline | Older repos |
| --- | --- | --- |
| Next.js | 16.x, App Router, Turbopack | v14/v15 rules are flagged inline as "(v15)" where they differ. Detect first: `variants.md` |
| React | 19.2 | |
| Language | TypeScript, `strict: true` | |
| Node | ≥ 20.9 | |
| Styling | Tailwind CSS v4 + shadcn/ui (Radix) | Detect. A repo on another UI library keeps it |
| Validation | zod, shared by client and server | |
| Pages Router | Legacy: maintain it, don't extend it | New routes go in `app/` |

**Your training data is older than the framework.** Next.js changed its caching defaults
in v15 and its caching model again in v16. It also renamed `middleware` to `proxy`, made
`params` async and removed `next lint`. Before using an API from memory, check the
repo's installed version and its bundled docs (`node_modules/next/dist/docs/` on 16.2+),
or use the docs MCP in `mcp-servers.md`.

## This folder is standalone

**Nothing is written into the Next.js repos.** They are read-only source material. The only
copies outside this folder are the Claude Code install, because the tools only load from
there:

| Destination | What | Why |
| --- | --- | --- |
| `~/.claude/skills/<skill>/SKILL.md` | from `skills/<skill>/SKILL.md`, for each of the four skills | Claude Code only loads skills from here |
| `~/.claude/skills/<skill>/references/*.md` | from `docs/` | so the skill can open them on demand |
| `~/.claude/agents/*.md` | from `agents/` | Claude Code only loads agents from here |

After editing `docs/`, `skills/` or `agents/`, refresh those:

```bash
cd <this folder>
for s in nextjs-developer nextjs-route-generator nextjs-performance-audit nextjs-ui-builder; do
  mkdir -p ~/.claude/skills/$s/references
  cp skills/$s/SKILL.md ~/.claude/skills/$s/
  cp docs/*.md ~/.claude/skills/$s/references/
done
cp agents/*.md ~/.claude/agents/
```

Check for drift:

```bash
for s in nextjs-developer nextjs-route-generator nextjs-performance-audit nextjs-ui-builder; do
  diff -rq docs ~/.claude/skills/$s/references
  diff -q skills/$s/SKILL.md ~/.claude/skills/$s/SKILL.md
done
```

**Exception: the repo's own `AGENTS.md`.** `create-next-app` on 16.2+ can generate an
`AGENTS.md` that tells agents to read the bundled Next.js docs. That file belongs to the
framework, not to this set. Leave it in place and don't add this folder's content to it.

For Codex, Gemini CLI, Cursor or Copilot, which read files from inside a repo, point them
at this folder explicitly or paste the relevant document into their context.

## For ChatGPT and Gemini web

They have no repo access. Paste `docs/development-process.md`, `docs/variants.md` and
`docs/server-client-boundary.md` into a Project or custom instructions, plus
`docs/performance.md` for any UI work. Add whichever other document is relevant.

## Conventions of this folder

**No project names.** The documents describe patterns and the axes these repos diverge on,
never which repo is which.

**This set is prescriptive, not archaeological.** Unlike the React and backend folders, it
was not derived by auditing in-house Next.js repos line by line. It is built from the
framework's current documentation, the failure modes Next.js apps are known for, and the
lessons the sibling folders already paid for. So there are no "Live bug" callouts here,
only `Trap` and `The failure this prevents`. When an in-house repo shows a real instance,
propose adding it as a Live bug with the evidence.

**When a document and a repo disagree, the repo wins on shape and this set wins on rules.**
Take folder names, component shape and naming from the sibling file. The non-negotiables
are different: the server/client boundary, no personalised data in a shared cache, auth
checked at the data, and the performance budget. A repo that violates one of those has a
bug to flag, not a convention to copy.

**Propose, don't edit.** An AI session owns the accuracy of this documentation, but it does
not rewrite these files mid-task. Write the proposed change (the exact wording, which
document, and why) and surface it for a human to approve. See `senior-developer-role.md`.

**Accuracy.** Version-specific claims carry their version. Re-verify a claim against the
installed `next` version before you treat it as current. A code block that has not been
re-checked against the docs of the version in use is a liability, not a shortcut.
