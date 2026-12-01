# SEO and metadata

How a route declares its title, description, canonical URL, social cards, structured data,
sitemap and robots rules. Read this when adding a public route, a CMS-driven route, or any
route that a search engine or a link preview should see. Authenticated app routes need less of
it — a title and `noindex` — but they still need that.

Rendering mode matters to SEO more than any tag does: a public page that is fully dynamic,
slow to first byte, or empty until client JS runs is penalized regardless of its metadata.
That is owned by `rendering-and-caching.md` and `performance.md`; this file assumes the page
already renders its content on the server.

---

## The Metadata API is the only way to write head tags

**Never hand-write `<title>`, `<meta>` or `<link rel="canonical">` in JSX, and never use
`next/head`** (Pages Router only). In the App Router, export `metadata` (static) or
`generateMetadata` (dynamic) from a `layout.tsx` or `page.tsx`. Next merges them down the
segment tree and dedupes tags, which hand-written tags break.

```ts
// app/layout.tsx — the root sets the base, the template and the defaults
import type { Metadata } from 'next';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL!),   // makes every relative URL absolute
  title: { default: 'Product', template: '%s | Product' },
  description: 'One sentence that is true of every page without its own description.',
  openGraph: { siteName: 'Product', type: 'website' },
  robots: process.env.DEPLOY_ENV === 'production' ? undefined : { index: false, follow: false },
};
```

**Set `metadataBase` once, at the root.** Without it, relative Open Graph image and canonical
URLs either error at build or resolve against the wrong host. Read it from a server env var,
not a hard-coded production URL, so preview deployments point at themselves.

**Child segments override only what they own.** A page sets `title` (the template adds the
suffix), `description`, `alternates.canonical`, and its own `openGraph` fields. Note that
`openGraph` is **replaced**, not deep-merged — a page that sets `openGraph.title` and nothing
else loses the root's `siteName`. Spread a shared base object if you need the fields kept.

---

## `generateMetadata` for data-driven pages

```ts
// app/blog/[slug]/page.tsx
import { cache } from 'react';

const getPost = cache((slug: string) => posts.bySlug(slug)); // DAL call, deduped per request

export async function generateMetadata(
  { params }: { params: Promise<{ slug: string }> },
): Promise<Metadata> {
  const { slug } = await params;
  const post = await getPost(slug);
  if (!post) return {};                       // page itself calls notFound()
  return {
    title: post.title,
    description: post.excerpt,
    alternates: { canonical: `/blog/${slug}` },
    openGraph: { title: post.title, images: [{ url: post.coverUrl, width: 1200, height: 630 }] },
  };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const post = await getPost((await params).slug);
  if (!post) notFound();
  // ...
}
```

**Fetch once, read twice.** `generateMetadata` and the page both need the record. Wrap the
DAL function in `React.cache` (or rely on `fetch` memoization) so the request is made once.
Calling an uncached function from both doubles backend load on every render.

**`params` is a Promise** (v15 async, v16 sync access removed). Await it.

**Metadata that depends on request data makes the route dynamic.** Reading `cookies()` or
`searchParams` inside `generateMetadata` has the same rendering cost as reading it in the page
(`rendering-and-caching.md`). Public pages should derive metadata from `params` and cached data
only.

> **Trap:** a `generateMetadata` that throws (backend down, record missing) fails the whole
> route, not just the tags. Return `{}` or a safe default for missing data and let the page
> component own `notFound()`.

---

## Canonical, duplicates and indexing

**Every indexable page declares `alternates.canonical`.** Filter, sort, pagination and tracking
parameters create duplicate URLs; the canonical tells the crawler which one is the page. A
filtered list page canonicalizes to the unfiltered URL unless the filtered view is a
deliberate landing page.

**Non-production deployments are `noindex`.** Preview and staging URLs get indexed when they
are public and linked from anywhere. Set `robots` from an environment variable at the root
layout and in `robots.ts` — not by remembering to remove a tag before launch.

**Authenticated routes are `noindex` too.** A crawler that hits them gets a redirect to sign-in;
explicit `noindex` keeps the sign-in page from being indexed under a hundred URLs.

**`notFound()` must produce a real 404.** Call it before any content streams — at the top of
the page, after the lookup — so the response carries a 404 status. Once streaming has started
the status is already sent as 200 (Next then adds a `noindex` tag instead). Rendering a "not
found" message inside a 200 page creates soft-404s that search engines index as thin content.

---

## `sitemap.ts` and `robots.ts`

Both are route files in `app/` that return typed objects; Next serves them at `/sitemap.xml`
and `/robots.txt`.

```ts
// app/sitemap.ts
import type { MetadataRoute } from 'next';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const published = await posts.listPublishedSlugs(); // cached DAL call
  return [
    { url: `${process.env.SITE_URL}/`, changeFrequency: 'weekly', priority: 1 },
    ...published.map((p) => ({ url: `${process.env.SITE_URL}/blog/${p.slug}`, lastModified: p.updatedAt })),
  ];
}
```

```ts
// app/robots.ts
import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  const isProd = process.env.DEPLOY_ENV === 'production';
  return {
    rules: isProd ? { userAgent: '*', allow: '/', disallow: ['/api/', '/app/'] } : { userAgent: '*', disallow: '/' },
    sitemap: isProd ? `${process.env.SITE_URL}/sitemap.xml` : undefined,
  };
}
```

- **The sitemap lists only canonical, indexable, 200-status URLs.** No redirects, no
  `noindex` pages, no parameter variants.
- **Over ~50,000 URLs**, split with `generateSitemaps` into multiple files.
- **`robots.txt` is not access control.** Disallowing `/admin` advertises it; the route is
  protected by auth (`auth-and-security.md`), not by robots.

---

## Social cards (Open Graph and Twitter)

**Every public page has an OG image of 1200×630.** Either a static `opengraph-image.png` file in
the segment, or a generated `opengraph-image.tsx` using `ImageResponse` from `next/og`.

- Generated images run on the server per request unless cached — keep them simple (text,
  brand mark, one image), and prefer static generation for known params.
- Image route `params` (and `id` when using `generateImageMetadata`) are Promises in v16 —
  await them.
- Fonts for `ImageResponse` are loaded explicitly; system fonts are not available.

Verify with an actual card validator or by pasting the URL into the target platform's preview,
not by reading the tag in source. A relative image URL with no `metadataBase` looks correct in
source and renders no image.

---

## Structured data (JSON-LD)

Render JSON-LD as a `<script type="application/ld+json">` in the page's Server Component. It
must describe content actually visible on the page.

```tsx
const jsonLd = { '@context': 'https://schema.org', '@type': 'Article', headline: post.title, datePublished: post.publishedAt };

<script
  type="application/ld+json"
  // escape '<' so CMS content cannot close the script tag
  dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
/>
```

The `<` escape is not optional: an unescaped CMS string containing `</script>` is a stored XSS
(`auth-and-security.md`). Validate with the Rich Results Test or Schema.org validator for any
new type. The `schema-markup` community skill covers type selection (`skills-catalog.md`).

---

## Internationalized routes

For a `[locale]` segment:

- `alternates.languages` lists every locale variant plus `x-default`, with absolute URLs, and
  every variant lists all the others (hreflang must be reciprocal).
- `<html lang>` is set from the locale in the root layout under `[locale]`.
- The canonical of each locale page points to itself, not to the default-locale page.
- Locale detection in `proxy.ts` redirects only from the bare path; it never redirects a crawler
  away from an explicit locale URL.

---

## Rendering and crawlability

- **Content that matters for search is in the server HTML.** Text fetched in a `useEffect` is
  invisible to most crawlers and all link-preview bots.
- **Streaming is fine.** Content inside `<Suspense>` boundaries streams into the same response;
  crawlers that render receive it. Metadata may stream for dynamic pages too — but for public
  pages, keep `generateMetadata` fast and cached so it does not hold back the shell.
- **Links are `<Link>` / `<a href>`.** A `<div onClick={router.push}>` is not a link to a
  crawler, and it is not a link to a keyboard or screen-reader user either.

---

## Checklist

- [ ] Root layout sets `metadataBase` from an env var, a title template and a default description.
- [ ] No hand-written `<title>`/`<meta>` tags and no `next/head` in App Router code.
- [ ] Data-driven pages use `generateMetadata`, sharing a `React.cache`d DAL call with the page.
- [ ] `generateMetadata` reads no `cookies()`/`searchParams` on public routes and never throws on missing data.
- [ ] Every indexable page sets `alternates.canonical`; parameter variants canonicalize correctly.
- [ ] Non-production deployments and authenticated routes are `noindex`.
- [ ] Missing records call `notFound()` and return a real 404, not a 200 with a message.
- [ ] `sitemap.ts` lists only canonical, indexable, 200 URLs; `robots.ts` points to it in production.
- [ ] Public pages have a 1200×630 OG image, verified in a real card preview.
- [ ] JSON-LD describes visible content and escapes `<`.
- [ ] Locale routes declare reciprocal `alternates.languages` with `x-default`.
- [ ] SEO-relevant content is in the server-rendered HTML, not fetched client-side.
