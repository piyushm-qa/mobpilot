// api/waitlist.js with saving stubbed: no Blob store, no network. Run: npm test (in apps/website).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, entryPath, parseSignup } from '../api/waitlist.js';

const SITE = 'https://mobpilot-website.vercel.app';
let saved;
let handle;

beforeEach(() => {
  saved = [];
  handle = createHandler({
    save: async (pathname, body) => {
      saved.push({ pathname, body: JSON.parse(body) });
    },
    now: () => new Date('2026-12-16T12:00:00Z'),
  });
});

const post = (body, headers = {}) =>
  handle(new Request(`${SITE}/api/waitlist`, {
    method: 'POST',
    headers: { Origin: SITE, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));

test('should save one entry with the cleaned address, the platform and the time', async () => {
  const res = await post({ email: '  Riya.Tester@Example.com ', platform: 'macos', website: '' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(saved, [{
    pathname: entryPath('macos', 'riya.tester@example.com'),
    body: { email: 'riya.tester@example.com', platform: 'macos', joined_at: '2026-12-16T12:00:00.000Z' },
  }]);
});

test('should keep one file per address and keep the address out of the file name', async () => {
  await post({ email: 'a@example.com' });
  await post({ email: 'A@Example.com' });
  assert.equal(saved[0].pathname, saved[1].pathname);
  assert.match(saved[0].pathname, /^waitlist\/macos\/[0-9a-f]{32}\.json$/);
  assert.ok(!saved[0].pathname.includes('example'));
});

test('should refuse a post from another site, or without an origin', async () => {
  for (const headers of [{ Origin: 'https://evil.example' }, { Origin: '' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    const res = await post({ email: 'a@example.com' }, headers);
    assert.equal(res.status, 403, JSON.stringify(headers));
  }
  assert.equal(saved.length, 0);
});

test('should refuse a body that is not JSON, or too large', async () => {
  assert.equal((await post('email=a@example.com', { 'Content-Type': 'application/x-www-form-urlencoded' })).status, 415);
  assert.equal((await post('{not json')).status, 400);
  assert.equal((await post({ email: 'a@example.com', pad: 'x'.repeat(3000) })).status, 413);
  assert.equal(saved.length, 0);
});

test('should refuse an address that is not an email, and say which field', async () => {
  for (const email of ['', 'riya', 'riya@', '@example.com', 'riya@example', 'a b@example.com', '<a>@example.com', `${'a'.repeat(250)}@example.com`, 42]) {
    const res = await post({ email });
    assert.equal(res.status, 400, String(email));
    assert.deepEqual(await res.json(), { error: 'email' });
  }
  assert.equal(saved.length, 0);
});

test('should refuse an unknown platform', async () => {
  const res = await post({ email: 'a@example.com', platform: 'windows' });
  assert.equal(res.status, 400);
  assert.equal(saved.length, 0);
});

test('should answer a filled-in hidden field as if it worked, without saving', async () => {
  const res = await post({ email: 'bot@example.com', website: 'http://spam.example' });
  assert.equal(res.status, 200);
  assert.equal(saved.length, 0);
});

test('should say the save failed without the address in the answer', async () => {
  handle = createHandler({ save: async () => { throw new Error('store suspended'); } });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const res = await post({ email: 'riya@example.com' });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'save' });
  } finally {
    console.error = original;
  }
  assert.ok(errors.length === 1 && !errors[0].includes('riya@example.com'));
});

test('parseSignup should treat a missing platform as macOS', () => {
  assert.deepEqual(parseSignup({ email: 'a@example.com' }), { email: 'a@example.com', platform: 'macos', bot: false });
  assert.deepEqual(parseSignup(null), { error: 'body' });
  assert.deepEqual(parseSignup([]), { error: 'body' });
});
