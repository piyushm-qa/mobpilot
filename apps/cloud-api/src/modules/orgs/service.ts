import type { Config } from '../../config.js';
import { setOrgScope, withTx, type Db } from '../../db/pool.js';
import { writeAudit } from '../../lib/audit.js';
import { ApiError, Errors } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import type { OrgDto } from '../../contracts.js';
import type { RequestMeta } from '../auth/service.js';

interface OrgRow {
  id: string;
  name: string;
  slug: string;
  time_zone: string;
  status: OrgDto['status'];
  trial_ends_at: Date | null;
  created_at: Date;
  role: OrgDto['role'];
}

export function slugify(name: string): string {
  const s = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  return s || 'org';
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export class OrgService {
  constructor(private readonly db: Db, private readonly cfg: Config, private readonly now: () => Date = () => new Date()) {}

  /** BR-13: a trial past its end is read-only on every request, even before the hourly job runs. */
  toDto(r: OrgRow): OrgDto {
    const now = this.now();
    let status = r.status;
    let daysLeft: number | null = null;
    if (r.status === 'trial' && r.trial_ends_at) {
      if (r.trial_ends_at <= now) status = 'read_only';
      else daysLeft = Math.ceil((r.trial_ends_at.getTime() - now.getTime()) / 86_400_000);
    }
    return {
      id: r.id, name: r.name, slug: r.slug, timeZone: r.time_zone, status,
      trialEndsAt: r.trial_ends_at?.toISOString() ?? null, trialDaysLeft: daysLeft, role: r.role,
      createdAt: r.created_at.toISOString(),
    };
  }

  /**
   * Creates an organization with the caller as Owner (workflow 01).
   * BR-06 verified email, BR-07 name/slug, BR-08 one trial per user, BR-09 3 per day, BR-10 14-day trial.
   */
  async create(userId: string, emailVerified: boolean, input: { name: string; timeZone?: string }, meta: RequestMeta): Promise<OrgDto> {
    if (!emailVerified) throw new ApiError(403, 'email_not_verified', 'Verify your email before creating an organization.');
    const timeZone = input.timeZone ?? 'UTC';
    if (!isValidTimeZone(timeZone)) {
      throw new ApiError(400, 'validation_error', 'Check the highlighted fields.', { issues: [{ path: 'timeZone', message: 'Unknown time zone' }] });
    }
    const id = newId('org');
    return withTx(this.db, { userId, orgId: id }, async (tx) => {
      const now = this.now();
      // Lock the user row so concurrent creates cannot both take the free trial or exceed the daily limit.
      const u = await tx.query<{ trial_used_at: Date | null }>('SELECT trial_used_at FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const recent = await tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM organizations WHERE created_by = $1 AND created_at > $2`,
        [userId, new Date(now.getTime() - 86_400_000)]);
      if (Number(recent.rows[0]!.n) >= this.cfg.auth.orgsPerUserPerDay) {
        throw new ApiError(429, 'org_limit_reached', `You can create up to ${this.cfg.auth.orgsPerUserPerDay} organizations a day. Try again tomorrow.`);
      }
      const firstTrial = !u.rows[0]?.trial_used_at;
      const status = firstTrial ? 'trial' : 'read_only';
      const trialEndsAt = firstTrial ? new Date(now.getTime() + this.cfg.auth.trialDays * 86_400_000) : null;
      const reason = firstTrial ? 'trial_started' : 'trial_already_used';

      // Slug is unique platform-wide. Other organizations are hidden by RLS, so rely on the unique
      // index and retry with a random suffix instead of looking them up.
      const base = slugify(input.name);
      let slug = base;
      for (let attempt = 0; ; attempt++) {
        await tx.query('SAVEPOINT slug_try');
        try {
          await tx.query(
            `INSERT INTO organizations (id, name, slug, time_zone, status, status_reason, status_changed_at, trial_ends_at, created_by, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $7, $7)`,
            [id, input.name.trim(), slug, timeZone, status, reason, now, trialEndsAt, userId]);
          await tx.query('RELEASE SAVEPOINT slug_try');
          break;
        } catch (err) {
          await tx.query('ROLLBACK TO SAVEPOINT slug_try');
          const pgErr = err as { code?: string; constraint?: string };
          if (pgErr.code === '23505' && pgErr.constraint === 'organizations_slug_key' && attempt < 5) {
            slug = `${base.slice(0, 33)}-${Math.random().toString(36).slice(2, 8)}`;
            continue;
          }
          throw err;
        }
      }
      await setOrgScope(tx, id);
      await tx.query(`INSERT INTO memberships (id, org_id, user_id, role, created_at) VALUES ($1, $2, $3, 'owner', $4)`, [newId('mem'), id, userId, now]);
      if (firstTrial) await tx.query('UPDATE users SET trial_used_at = $2 WHERE id = $1', [userId, now]);
      await tx.query('UPDATE users SET last_org_id = $2, updated_at = $3 WHERE id = $1', [userId, id, now]);
      await writeAudit(tx, { scope: 'org', orgId: id, actorUserId: userId, actorType: 'user', action: 'org.created', targetType: 'organization', targetId: id, ip: meta.ip, details: { status } });
      return this.toDto({ id, name: input.name.trim(), slug, time_zone: timeZone, status, trial_ends_at: trialEndsAt, created_at: now, role: 'owner' });
    });
  }

  /** Organizations where the user has an active membership (for the switcher). */
  async listForUser(userId: string): Promise<OrgDto[]> {
    return withTx(this.db, { userId }, async (tx) => {
      const { rows } = await tx.query<OrgRow>(
        `SELECT o.id, o.name, o.slug, o.time_zone, o.status, o.trial_ends_at, o.created_at, m.role
           FROM memberships m JOIN organizations o ON o.id = m.org_id
          WHERE m.user_id = $1 AND m.status = 'active' AND o.status <> 'deleted'
          ORDER BY lower(o.name)`, [userId]);
      return rows.map((r) => this.toDto(r));
    });
  }

  /** Any active member can read the organization. Everyone else gets the same 404 as a missing id. */
  async get(userId: string, orgId: string): Promise<OrgDto> {
    return withTx(this.db, { userId, orgId }, async (tx) => {
      const { rows } = await tx.query<OrgRow>(
        `SELECT o.id, o.name, o.slug, o.time_zone, o.status, o.trial_ends_at, o.created_at, m.role
           FROM organizations o JOIN memberships m ON m.org_id = o.id
          WHERE o.id = $1 AND m.user_id = $2 AND m.status = 'active' AND o.status <> 'deleted'`, [orgId, userId]);
      const row = rows[0];
      if (!row) throw Errors.notFound();
      return this.toDto(row);
    });
  }
}
