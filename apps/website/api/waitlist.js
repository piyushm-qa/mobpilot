/* POST /api/waitlist: the macOS waitlist on the download page (a Vercel Function).
 *
 * Saves { email, platform, joined_at } as one private file per address in the Blob store
 * "mobpilot-waitlist" (WAITLIST_STORE_ID; Vercel's OIDC identity, no stored token). The file name is a
 * hash of the address, so signing up twice keeps one entry. Nothing else about the visitor is kept.
 * Read the list with `npm run waitlist` (scripts/waitlist.mjs).
 *
 * Only this site's own pages may post (Origin check), the body is small JSON, a hidden field catches
 * simple bots, and errors never echo the address. Every save is a Blob "advanced operation" (2,000 a month
 * on the Hobby plan), so a flood could use them up; see docs/SAAS.md.
 */
import { createHash } from 'node:crypto';
import { put } from '@vercel/blob';

export const PLATFORMS = ['macos'];
const MAX_BODY = 2048;
// Local part and domain as browsers' type=email accepts them, with a dot in the domain.
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });

/** The cleaned sign-up, or { error } naming the field that is wrong. */
export function parseSignup(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'body' };
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL.test(email)) return { error: 'email' };
  const platform = body.platform === undefined ? 'macos' : body.platform;
  if (!PLATFORMS.includes(platform)) return { error: 'platform' };
  // The hidden "website" field: people never see it, simple bots fill it in.
  const bot = typeof body.website === 'string' && body.website.trim() !== '';
  return { email, platform, bot };
}

/** Where an address is kept: the same file for the same address, and the address isn't in the name. */
export const entryPath = (platform, email) =>
  `waitlist/${platform}/${createHash('sha256').update(email).digest('hex').slice(0, 32)}.json`;

/** The handler, with saving passed in so tests need no Blob store. */
export function createHandler({ save, now = () => new Date() }) {
  return async function handle(request) {
    const origin = request.headers.get('origin');
    const site = new URL(request.url).origin;
    if (!origin || origin !== site) return json(403, { error: 'origin' });
    const fetchSite = request.headers.get('sec-fetch-site');
    if (fetchSite && fetchSite !== 'same-origin') return json(403, { error: 'origin' });
    if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) return json(415, { error: 'type' });
    if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return json(413, { error: 'size' });

    const text = await request.text();
    if (text.length > MAX_BODY) return json(413, { error: 'size' });
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json(400, { error: 'body' });
    }
    const signup = parseSignup(body);
    if (signup.error) return json(400, { error: signup.error });
    if (signup.bot) return json(200, { ok: true });

    try {
      await save(entryPath(signup.platform, signup.email), JSON.stringify({ email: signup.email, platform: signup.platform, joined_at: now().toISOString() }));
    } catch (error) {
      console.error('waitlist: could not save an entry:', error && error.name, error && error.message);
      return json(503, { error: 'save' });
    }
    return json(200, { ok: true });
  };
}

const handle = createHandler({
  save: (pathname, body) =>
    put(pathname, body, {
      access: 'private',
      storeId: process.env.WAITLIST_STORE_ID,
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/json',
    }),
});

export function POST(request) {
  return handle(request);
}
