import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { ErrorResponse, OrgListResponse, OrgResponse } from '../src/contracts.js';
import { APP_URL, OWNER_URL, PASSWORD, bearer, hasDatabase, login, makeApp, resetDatabase, signupAndVerify, uniqueEmail, type TestApp } from './helpers.js';

const dbReady = await hasDatabase();

function parseOrg(body: unknown) {
  const r = OrgResponse.safeParse(body);
  if (!r.success) throw new Error(`org does not match contract: ${JSON.stringify(r.error.issues)} ${JSON.stringify(body)}`);
  return r.data;
}

describe.skipIf(!dbReady)('organizations', () => {
  let t: TestApp;
  beforeAll(async () => {
    await resetDatabase();
    t = await makeApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  async function verifiedUser() {
    const email = await signupAndVerify(t);
    return { email, ...(await login(t, email)) };
  }

  it('an unverified user cannot create an organization (BR-06)', async () => {
    const email = uniqueEmail();
    await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'N', email, password: PASSWORD, acceptTerms: true } });
    const { accessToken } = await login(t, email);
    const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(accessToken), payload: { name: 'Acme QA' } });
    expect(res.statusCode).toBe(403);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('email_not_verified');
  });

  it('first organization starts a 14-day trial with the creator as Owner (BR-08, BR-10)', async () => {
    const u = await verifiedUser();
    const before = Date.now();
    const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(u.accessToken), payload: { name: 'Acme QA', timeZone: 'Asia/Kolkata' } });
    expect(res.statusCode).toBe(201);
    const org = parseOrg(res.json());
    expect(org).toMatchObject({ name: 'Acme QA', status: 'trial', role: 'owner', timeZone: 'Asia/Kolkata', trialDaysLeft: 14 });
    expect(org.slug).toMatch(/^acme-qa(-[a-z0-9]+)?$/);
    const ends = Date.parse(org.trialEndsAt!);
    expect(ends - before).toBeGreaterThanOrEqual(14 * 86_400_000 - 5_000);
    expect(ends - before).toBeLessThanOrEqual(14 * 86_400_000 + 5_000);

    const me = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(u.accessToken) });
    expect(me.json().lastOrgId).toBe(org.id);
  });

  it('a second organization does not get another free trial (BR-08)', async () => {
    const u = await verifiedUser();
    await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(u.accessToken), payload: { name: 'First Org' } });
    const second = parseOrg((await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(u.accessToken), payload: { name: 'Second Org' } })).json());
    expect(second.status).toBe('read_only');
    expect(second.trialEndsAt).toBeNull();
  });

  it('limits organization creation to 3 per user per day (BR-09)', async () => {
    const u = await verifiedUser();
    for (let i = 1; i <= 3; i++) {
      const r = await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(u.accessToken), payload: { name: `Org number ${i}` } });
      expect(r.statusCode).toBe(201);
    }
    const fourth = await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(u.accessToken), payload: { name: 'Org number 4' } });
    expect(fourth.statusCode).toBe(429);
    expect(ErrorResponse.parse(fourth.json()).error.code).toBe('org_limit_reached');
  });

  it('gives each organization a unique slug even with the same name', async () => {
    const a = await verifiedUser();
    const b = await verifiedUser();
    const one = parseOrg((await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(a.accessToken), payload: { name: 'Same Name Ltd' } })).json());
    const two = parseOrg((await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(b.accessToken), payload: { name: 'Same Name Ltd' } })).json());
    expect(one.slug).not.toBe(two.slug);
  });

  it.each([
    ['too short name', { name: 'A' }],
    ['too long name', { name: 'x'.repeat(81) }],
    ['unknown time zone', { name: 'Valid Name', timeZone: 'Mars/Olympus' }],
    ['extra field', { name: 'Valid Name', status: 'active' }],
  ])('rejects %s with 400 (BR-07)', async (_label, payload) => {
    const u = await verifiedUser();
    const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(u.accessToken), payload });
    expect(res.statusCode).toBe(400);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('validation_error');
  });

  it('shows a trial that has ended as read_only on every request (BR-13)', async () => {
    const u = await verifiedUser();
    const org = parseOrg((await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(u.accessToken), payload: { name: 'Expiring Org' } })).json());
    t.clock.advance(14 * 86_400_000 + 60_000);
    try {
      // Sign in again: the old session is still valid, but sign in to be independent of token timing.
      const fresh = await login(t, u.email);
      const got = parseOrg((await t.app.inject({ method: 'GET', url: `/cloud/v1/orgs/${org.id}`, headers: bearer(fresh.accessToken) })).json());
      expect(got.status).toBe('read_only');
      expect(got.trialDaysLeft).toBeNull();
    } finally {
      t.clock.offsetMs = 0;
    }
  });

  // ------------------------------------------------------------------ isolation

  describe('cross-organization isolation', () => {
    it('a member of org A cannot read org B: same 404 as a missing id', async () => {
      const a = await verifiedUser();
      const b = await verifiedUser();
      const orgA = parseOrg((await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(a.accessToken), payload: { name: 'Alpha Corp' } })).json());
      const orgB = parseOrg((await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(b.accessToken), payload: { name: 'Beta Corp' } })).json());

      const own = await t.app.inject({ method: 'GET', url: `/cloud/v1/orgs/${orgA.id}`, headers: bearer(a.accessToken) });
      expect(own.statusCode).toBe(200);

      const foreign = await t.app.inject({ method: 'GET', url: `/cloud/v1/orgs/${orgB.id}`, headers: bearer(a.accessToken) });
      const missing = await t.app.inject({ method: 'GET', url: '/cloud/v1/orgs/org_doesnotexist_0000000000000000', headers: bearer(a.accessToken) });
      expect(foreign.statusCode).toBe(404);
      expect(missing.statusCode).toBe(404);
      expect(foreign.json().error.code).toBe(missing.json().error.code);
      expect(foreign.json().error.message).toBe(missing.json().error.message);
      expect(foreign.body).not.toContain('Beta Corp');

      const list = OrgListResponse.parse((await t.app.inject({ method: 'GET', url: '/cloud/v1/me/organizations', headers: bearer(a.accessToken) })).json());
      expect(list.organizations.map((o) => o.id)).toEqual([orgA.id]);
    });

    it('organization routes require sign-in', async () => {
      for (const req of [
        { method: 'POST' as const, url: '/cloud/v1/orgs', payload: { name: 'No Auth' } },
        { method: 'GET' as const, url: '/cloud/v1/me/organizations' },
        { method: 'GET' as const, url: '/cloud/v1/orgs/org_x_1' },
      ]) {
        const res = await t.app.inject(req);
        expect(res.statusCode, `${req.method} ${req.url}`).toBe(401);
      }
    });

    it('row-level security hides every organization from the API role when no scope is set', async () => {
      const a = await verifiedUser();
      await t.app.inject({ method: 'POST', url: '/cloud/v1/orgs', headers: bearer(a.accessToken), payload: { name: 'Hidden By RLS' } });
      const c = new pg.Client({ connectionString: APP_URL });
      await c.connect();
      try {
        const orgs = await c.query('SELECT count(*)::int AS n FROM organizations');
        const members = await c.query('SELECT count(*)::int AS n FROM memberships');
        expect(orgs.rows[0].n).toBe(0);
        expect(members.rows[0].n).toBe(0);
        // A forged scope for another user still sees only that user's own rows, never all rows.
        await c.query("SELECT set_config('app.user_id', 'usr_nobody', false)");
        expect((await c.query('SELECT count(*)::int AS n FROM organizations')).rows[0].n).toBe(0);
        // Naming another organization's id as the scope grants nothing without a membership.
        const owner = new pg.Client({ connectionString: OWNER_URL });
        await owner.connect();
        const victim = (await owner.query("SELECT id FROM organizations WHERE name = 'Hidden By RLS'")).rows[0].id as string;
        await owner.end();
        await c.query('BEGIN');
        await c.query("SELECT set_config('app.user_id', 'usr_attacker', true), set_config('app.org_id', $1, true)", [victim]);
        expect((await c.query('SELECT count(*)::int AS n FROM organizations')).rows[0].n).toBe(0);
        expect((await c.query('SELECT count(*)::int AS n FROM memberships')).rows[0].n).toBe(0);
        await expect(c.query("INSERT INTO memberships (id, org_id, user_id, role) VALUES ('mem_x', $1, 'usr_attacker', 'admin')", [victim]))
          .rejects.toThrow(/row-level security/);
        await c.query('ROLLBACK');
        // A Viewer of the organization cannot add members or edit it (only Owner and Admin can).
        const own = new pg.Client({ connectionString: OWNER_URL });
        await own.connect();
        await own.query("INSERT INTO users (id, email, email_normalized, name, terms_version, terms_accepted_at) VALUES ('usr_viewer_rls', 'v@rls.test', 'v@rls.test', 'Viewer', 't', now()) ON CONFLICT DO NOTHING");
        await own.query("INSERT INTO memberships (id, org_id, user_id, role) VALUES ('mem_viewer_rls', $1, 'usr_viewer_rls', 'viewer') ON CONFLICT DO NOTHING", [victim]);
        await own.end();
        await c.query('BEGIN');
        await c.query("SELECT set_config('app.user_id', 'usr_viewer_rls', true), set_config('app.org_id', $1, true)", [victim]);
        expect((await c.query('SELECT count(*)::int AS n FROM organizations')).rows[0].n).toBe(1);
        await expect(c.query("INSERT INTO memberships (id, org_id, user_id, role) VALUES ('mem_y', $1, 'usr_viewer_rls', 'admin')", [victim]))
          .rejects.toThrow(/row-level security/);
        await c.query('ROLLBACK');
        await c.query('BEGIN');
        await c.query("SELECT set_config('app.user_id', 'usr_viewer_rls', true), set_config('app.org_id', $1, true)", [victim]);
        const upd = await c.query("UPDATE organizations SET name = 'Renamed by viewer' WHERE id = $1", [victim]);
        expect(upd.rowCount).toBe(0);
        await c.query('ROLLBACK');
        // The API role cannot rewrite the audit trail.
        await expect(c.query('DELETE FROM audit_log')).rejects.toThrow(/permission denied/);
        await expect(c.query("UPDATE audit_log SET action = 'x'")).rejects.toThrow(/permission denied/);
      } finally {
        await c.end();
      }
    });
  });
});
