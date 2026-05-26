# MobPilot Docs

Docusaurus-powered documentation site for MobPilot.

## Run locally

```bash
cd docs-site
npm install
npm start
```

Opens at http://localhost:3000.

## Build static site

```bash
npm run build
```

Output lands in `docs-site/build/` — drop on any static host (Netlify, Vercel,
GitHub Pages, S3).

## Edit

Pages are plain Markdown in `docs/` with frontmatter that controls ordering:

```md
---
sidebar_position: 1
slug: /
---
```

The sidebar is auto-generated from the folder structure (see `sidebars.ts`).
