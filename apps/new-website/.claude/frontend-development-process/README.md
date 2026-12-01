# Frontend development process

The source of truth for how AI sessions and human developers work on the team's React
frontends. Everything an agent needs — the process, the conventions, the security rules,
the design patterns, the skills and the agent definitions — lives here.

**The frontend repos are source material, not a destination.** These documents were
derived by reading their code; nothing is written back into them.

## Layout

```
docs/                         the shared documents (source of truth)
  development-process.md      the mandatory workflow — START HERE
  variants.md                 how these repos differ + how to detect which you're in
  security.md                 the checklist, applied to every change
  design-patterns.md          which pattern to reach for, and the anti-patterns to avoid
  frontend-conventions.md     folder layout, component rules, state rules, the CMS block registry
  senior-developer-role.md    how an AI session should behave
  state-management.md         state-layer rules and the bugs that recur there
  auth-and-flows.md           sign-up/sign-in/OTP/forgot-password edge cases and session bugs
  auth-integration-role.md    how to build or debug an auth flow
  forms-and-copy.md           placeholder and field-copy rules, required marker, length limits
  client-contract.md          what a web client must send and handle so backend guarantees hold
  runtime-and-dependencies.md Node pin, installs, Vite/ESLint/router/antd/Tailwind upgrades, nginx headers
  frontend-bugs.md            the QA-readable bug catalogue
  mcp-servers.md              which MCP servers to connect, and which are deprecated

skills/                       Claude Code skill entry points
  react-frontend-developer/SKILL.md
  frontend-module-generator/SKILL.md
                              (their references/ are GENERATED from docs/ — do not author)

agents/                       agent definitions (Claude Code spawnable)
  senior-react-frontend.md
  auth-flow-integration.md

```

## This folder is standalone

**Nothing is written into the frontend repos.** They are read-only source material: the
conventions here were derived by reading their code, and they stay clean.

The only copies outside this folder are the Claude Code install, because the tools only
load from there:

| Destination | What | Why |
| --- | --- | --- |
| `~/.claude/skills/react-frontend-developer/SKILL.md` | from `skills/react-frontend-developer/SKILL.md` | Claude Code only loads skills from here |
| `~/.claude/skills/react-frontend-developer/references/*.md` | from `docs/` | so the skill can open them on demand |
| `~/.claude/skills/frontend-module-generator/SKILL.md` | from `skills/frontend-module-generator/SKILL.md` | Claude Code only loads skills from here |
| `~/.claude/skills/frontend-module-generator/references/*.md` | from `docs/` | so the generator skill can open them on demand |
| `~/.claude/agents/*.md` | from `agents/` | Claude Code only loads agents from here |

After editing `docs/`, `skills/` or `agents/`, refresh those:

```bash
cd <this folder>
cp docs/*.md  ~/.claude/skills/react-frontend-developer/references/
cp docs/*.md  ~/.claude/skills/frontend-module-generator/references/
cp skills/react-frontend-developer/SKILL.md   ~/.claude/skills/react-frontend-developer/
cp skills/frontend-module-generator/SKILL.md  ~/.claude/skills/frontend-module-generator/
cp agents/*.md ~/.claude/agents/
```

Check for drift:

```bash
diff -rq docs ~/.claude/skills/react-frontend-developer/references
diff -rq docs ~/.claude/skills/frontend-module-generator/references
```

For Codex, Gemini CLI, Cursor or Copilot — which read files from inside a repo — point
them at this folder explicitly, or paste the relevant document into their context. There
are deliberately no instruction files of any kind inside the frontend repos.

## For ChatGPT and Gemini web

They have no repo access. Paste `docs/development-process.md` and `docs/variants.md`,
plus whichever other document is relevant, into a Project or custom instructions. That is
why these are a handful of consolidated files rather than a dozen small ones.

## Conventions of this folder

**No project names.** The documents describe patterns and the axes these repos diverge
on, never which repo is which. Repo-specific facts belong in that repo's own code. The
only place real machine paths appear is the destination list above.

**When a document and a repo disagree, the repo is right.** Follow the code and flag the
document. Frontend stacks are more heterogeneous here than the backend's — a rule that
holds in one repo can be false in the next, so `variants.md` is the scoping anchor: read
it, and detect, before applying anything as universal.

**Propose, don't edit.** An AI session owns the accuracy of this documentation, but it
does not rewrite these files mid-task. Write the proposed change — exact wording, which
document, why — and surface it for a human to approve before it propagates. See
`senior-developer-role.md`.

**Accuracy.** Claims here should hold up against adversarial review — code blocks checked
against source, counts recounted, claims checked for counterexamples — before they are
trusted as current. A block that has not been re-verified is a liability, not a shortcut.
