// Prints the macOS waitlist as CSV (email,platform,joined_at), oldest first.
//
// It reads the private Blob store "mobpilot-waitlist" with Vercel's OIDC identity. First, in apps/website:
//   vercel env pull .env.local      (the token in it lasts about 12 hours; .env.local is never committed or deployed)
//   npm run waitlist > waitlist.csv
// Each file read counts as a Blob "simple operation" (10,000 a month on the Hobby plan).
import { get, list } from '@vercel/blob';

const storeId = process.env.WAITLIST_STORE_ID;
if (!storeId || !process.env.VERCEL_OIDC_TOKEN) {
  console.error('Run `vercel env pull .env.local` in apps/website first (it needs WAITLIST_STORE_ID and VERCEL_OIDC_TOKEN).');
  process.exit(1);
}

const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const rows = [];
let cursor;
do {
  const page = await list({ prefix: 'waitlist/', cursor, storeId });
  for (const blob of page.blobs) {
    const res = await get(blob.pathname, { access: 'private', storeId });
    if (!res || res.statusCode !== 200) continue;
    try {
      const entry = JSON.parse(await new Response(res.stream).text());
      rows.push([entry.email, entry.platform, entry.joined_at]);
    } catch {
      console.error(`Skipped ${blob.pathname}: not a waitlist entry`);
    }
  }
  cursor = page.hasMore ? page.cursor : undefined;
} while (cursor);

rows.sort((a, b) => String(a[2]).localeCompare(String(b[2])));
console.log('email,platform,joined_at');
for (const row of rows) console.log(row.map(cell).join(','));
console.error(`${rows.length} on the waitlist`);
