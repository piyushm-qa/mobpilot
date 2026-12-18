import { type Db, sql } from "../lib/db.ts";
import { createError } from "../lib/http.ts";
import { FILE_KINDS, FILE_LINK_TTL_SEC, type FileKind, RECORD_KINDS, type RecordKind } from "../lib/constants.ts";
import { orgNotFound } from "./orgStore.ts";
import { signedViewUrl } from "./storage.ts";

/**
 * Reading the projects members' desktop apps synced: for the admin panel (any organization) and
 * the organization portal (its own). Every function takes the organization's internal id, which
 * the caller got from the URL (admin) or from the signed-in person's membership (portal), never
 * from anything else in the request; a project, record or file of another organization is
 * simply not found.
 */

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);
const fullName = (first: string | null, last: string | null) => [first, last].filter(Boolean).join(" ");

/** % and _ are wildcards in ILIKE; the search matches them as plain characters. */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (m) => `\\${m}`);

const page = (query: { page?: number; limit?: number }, max = 100) => {
  const p = Math.max(1, query.page ?? 1);
  const limit = Math.min(max, Math.max(1, query.limit ?? 25));
  return { page: p, limit, offset: (p - 1) * limit };
};
const pagination = (p: { page: number; limit: number }, total: number) => ({ ...p, total, pages: Math.max(1, Math.ceil(total / p.limit)) });

/** The organization's internal id, for the admin panel's /organizations/:uuid/... routes. */
export const organizationIdOf = async (uuid: string): Promise<string> => {
  const [row] = await sql`select id from organizations where uuid = ${uuid} and deleted_at is null`;
  if (!row) throw orgNotFound();
  return row.id;
};

const projectNotFound = () => createError("This project no longer exists. Refresh the list.", "PROJECT_NOT_FOUND", 404);

// deno-lint-ignore no-explicit-any
type Row = any;

export interface ProjectDto {
  uuid: string;
  local_id: string;
  name: string;
  platform: string | null;
  description: string | null;
  owner: { uuid: string; name: string; email: string } | null;
  test_cases: number;
  bugs: number;
  bugs_open: number;
  scripts: number;
  runs: number;
  files: number;
  file_bytes: number;
  local_created_at: string | null;
  local_updated_at: string | null;
  last_synced_at: string | null;
  deleted: boolean;
}

const projectDto = (row: Row): ProjectDto => ({
  uuid: row.uuid,
  local_id: row.local_id,
  name: row.name,
  platform: row.platform ?? null,
  description: row.description ?? null,
  owner: row.owner_uuid ? { uuid: row.owner_uuid, name: fullName(row.owner_first_name, row.owner_last_name), email: row.owner_email } : null,
  test_cases: Number(row.test_cases),
  bugs: Number(row.bugs),
  bugs_open: Number(row.bugs_open),
  scripts: Number(row.scripts),
  runs: Number(row.runs),
  files: Number(row.files),
  file_bytes: Number(row.file_bytes),
  local_created_at: iso(row.local_created_at),
  local_updated_at: iso(row.local_updated_at),
  last_synced_at: iso(row.last_synced_at),
  deleted: Boolean(row.deleted_at),
});

const selectProjects = (t: Db) => t`
  select p.id, p.uuid, p.local_id, p.name, p.platform, p.description, p.data, p.test_cases, p.bugs, p.bugs_open, p.scripts,
         p.runs, p.files, p.file_bytes, p.local_created_at, p.local_updated_at, p.last_synced_at, p.deleted_at,
         u.uuid as owner_uuid, u.first_name as owner_first_name, u.last_name as owner_last_name, u.email as owner_email
    from projects p
    left join users u on u.id = p.owner_user_id`;

/**
 * The organization's projects, most recently synced first. `owner` is a person's uuid; search
 * matches the name. Projects deleted on the desktop are left out unless `deleted` is set.
 */
export const listProjects = async (
  organizationId: string,
  query: { owner?: string; search?: string; deleted?: boolean; page?: number; limit?: number },
) => {
  const p = page(query);
  const search = (query.search ?? "").trim();
  const where = (t: Db) => {
    let clause = t`p.organization_id = ${organizationId}`;
    if (!query.deleted) clause = t`${clause} and p.deleted_at is null`;
    if (query.owner) clause = t`${clause} and u.uuid = ${query.owner}`;
    if (search) clause = t`${clause} and p.name ilike ${`%${escapeLike(search)}%`}`;
    return clause;
  };
  const rows = await sql`${selectProjects(sql)} where ${where(sql)} order by p.last_synced_at desc nulls last, p.id desc limit ${p.limit} offset ${p.offset}`;
  const [{ total }] = await sql`select count(*)::int as total from projects p left join users u on u.id = p.owner_user_id where ${where(sql)}`;
  return { projects: rows.map(projectDto), pagination: pagination(p, total) };
};

const loadProject = async (organizationId: string, projectUuid: string): Promise<Row> => {
  const [row] = await sql`${selectProjects(sql)} where p.organization_id = ${organizationId} and p.uuid = ${projectUuid}`;
  if (!row) throw projectNotFound();
  return row;
};

/** One project with the app's own fields (modules, URLs, description; never its env values). */
export const getProject = async (organizationId: string, projectUuid: string) => {
  const row = await loadProject(organizationId, projectUuid);
  return { project: { ...projectDto(row), data: row.data ?? {} } };
};

// ------------------------------------------------------------------ records

export interface RecordDto {
  uuid: string;
  kind: RecordKind;
  local_id: string;
  code: string | null;
  title: string | null;
  status: string | null;
  severity: string | null;
  priority: string | null;
  module: string | null;
  truncated: boolean;
  local_updated_at: string | null;
  synced_at: string;
  synced_by: { uuid: string; name: string } | null;
  deleted: boolean;
}

const recordDto = (row: Row): RecordDto => ({
  uuid: row.uuid,
  kind: row.kind,
  local_id: row.local_id,
  code: row.code ?? null,
  title: row.title ?? null,
  status: row.status ?? null,
  severity: row.severity ?? null,
  priority: row.priority ?? null,
  module: row.module ?? null,
  truncated: Boolean(row.truncated),
  local_updated_at: iso(row.local_updated_at),
  synced_at: iso(row.synced_at)!,
  synced_by: row.synced_by_uuid ? { uuid: row.synced_by_uuid, name: fullName(row.synced_by_first_name, row.synced_by_last_name) } : null,
  deleted: Boolean(row.deleted_at),
});

const selectRecords = (t: Db, withData: boolean) => t`
  select r.id, r.uuid, r.kind, r.local_id, r.code, r.title, r.status, r.severity, r.priority, r.module, r.truncated,
         r.local_updated_at, r.synced_at, r.deleted_at, ${withData ? t`r.data,` : t``}
         u.uuid as synced_by_uuid, u.first_name as synced_by_first_name, u.last_name as synced_by_last_name
    from project_records r
    left join users u on u.id = r.synced_by`;

export interface RecordQuery {
  kind: RecordKind;
  search?: string;
  status?: string;
  severity?: string;
  priority?: string;
  module?: string;
  page?: number;
  limit?: number;
}

/**
 * A project's records of one kind. Test cases sort by their code (TC_LOGIN_001…), the rest newest
 * first. Search matches the code or title.
 */
export const listRecords = async (organizationId: string, projectUuid: string, query: RecordQuery) => {
  if (!(RECORD_KINDS as readonly string[]).includes(query.kind)) throw createError("Unknown kind", "VALIDATION_FAILED", 400);
  const project = await loadProject(organizationId, projectUuid);
  const p = page(query, 200);
  const search = (query.search ?? "").trim();
  const where = (t: Db) => {
    let clause = t`r.project_id = ${project.id} and r.organization_id = ${organizationId} and r.kind = ${query.kind} and r.deleted_at is null`;
    if (search) {
      const pattern = `%${escapeLike(search)}%`;
      clause = t`${clause} and (r.code ilike ${pattern} or r.title ilike ${pattern})`;
    }
    if (query.status) clause = t`${clause} and r.status = ${query.status}`;
    if (query.severity) clause = t`${clause} and r.severity = ${query.severity}`;
    if (query.priority) clause = t`${clause} and r.priority = ${query.priority}`;
    if (query.module) clause = t`${clause} and r.module = ${query.module}`;
    return clause;
  };
  const order = query.kind === "test_case" ? sql`r.code asc nulls last, r.id asc` : sql`r.local_updated_at desc nulls last, r.id desc`;
  const rows = await sql`${selectRecords(sql, false)} where ${where(sql)} order by ${order} limit ${p.limit} offset ${p.offset}`;
  const [{ total }] = await sql`select count(*)::int as total from project_records r where ${where(sql)}`;
  // What the filters can offer, from this project's records of this kind.
  const facets = await sql`
    select array_remove(array_agg(distinct status), null) as statuses,
           array_remove(array_agg(distinct severity), null) as severities,
           array_remove(array_agg(distinct priority), null) as priorities,
           array_remove(array_agg(distinct module), null) as modules
      from project_records where project_id = ${project.id} and kind = ${query.kind} and deleted_at is null`;
  const f = facets[0] ?? {};
  const sorted = (values: unknown) => (Array.isArray(values) ? [...values].map(String).sort() : []);
  return {
    records: rows.map(recordDto),
    filters: { statuses: sorted(f.statuses), severities: sorted(f.severities), priorities: sorted(f.priorities), modules: sorted(f.modules) },
    pagination: pagination(p, total),
  };
};

/** The desktop app's artifact and document ids (art_…, doc_…) a record refers to, anywhere in it. */
const ID_PATTERN = /^(art|doc)_[0-9a-z]{1,16}_[0-9a-f]{8}$/;
export const referencedFileIds = (data: unknown, limit = 300): string[] => {
  const found = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (found.size >= limit || depth > 12) return;
    if (typeof value === "string") {
      if (ID_PATTERN.test(value)) found.add(value);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
    } else if (value && typeof value === "object") {
      for (const item of Object.values(value)) walk(item, depth + 1);
    }
  };
  walk(data, 0);
  return [...found];
};

export interface FileDto {
  uuid: string;
  local_id: string;
  kind: FileKind;
  mime: string | null;
  file_name: string | null;
  label: string | null;
  size_bytes: number;
  /** False until the app has uploaded it; it can't be opened yet. */
  uploaded: boolean;
  local_created_at: string | null;
}

const fileDto = (row: Row): FileDto => ({
  uuid: row.uuid,
  local_id: row.local_id,
  kind: row.kind,
  mime: row.mime ?? null,
  file_name: row.file_name ?? null,
  label: row.label ?? null,
  size_bytes: Number(row.size_bytes),
  uploaded: row.status === "uploaded",
  local_created_at: iso(row.local_created_at),
});

/** One record with the app's full JSON and the files it refers to (bug attachments, run evidence). */
export const getRecord = async (organizationId: string, projectUuid: string, recordUuid: string) => {
  const project = await loadProject(organizationId, projectUuid);
  const [row] = await sql`
    ${selectRecords(sql, true)}
     where r.project_id = ${project.id} and r.organization_id = ${organizationId} and r.uuid = ${recordUuid}`;
  if (!row) throw createError("This item no longer exists. Refresh the list.", "RECORD_NOT_FOUND", 404);
  const ids = referencedFileIds(row.data);
  const files = ids.length
    ? await sql`
        select uuid, local_id, kind, mime, file_name, label, size_bytes, status, local_created_at
          from project_files
         where project_id = ${project.id} and organization_id = ${organizationId} and deleted_at is null and local_id in ${sql(ids)}`
    : [];
  // In the order the record names them (a bug's annotated screenshot comes first).
  const byId = new Map(files.map((f: Row) => [f.local_id, fileDto(f)]));
  return { record: { ...recordDto(row), data: row.data }, files: ids.map((id) => byId.get(id)).filter(Boolean) };
};

// ------------------------------------------------------------------ files

/** A project's files, newest first, of one kind or all. */
export const listFiles = async (organizationId: string, projectUuid: string, query: { kind?: FileKind; page?: number; limit?: number }) => {
  if (query.kind && !(FILE_KINDS as readonly string[]).includes(query.kind)) throw createError("Unknown kind", "VALIDATION_FAILED", 400);
  const project = await loadProject(organizationId, projectUuid);
  const p = page(query, 200);
  const where = (t: Db) => {
    let clause = t`project_id = ${project.id} and organization_id = ${organizationId} and deleted_at is null`;
    if (query.kind) clause = t`${clause} and kind = ${query.kind}`;
    return clause;
  };
  const rows = await sql`
    select uuid, local_id, kind, mime, file_name, label, size_bytes, status, local_created_at
      from project_files where ${where(sql)}
     order by local_created_at desc nulls last, id desc limit ${p.limit} offset ${p.offset}`;
  const [{ total }] = await sql`select count(*)::int as total from project_files where ${where(sql)}`;
  return { files: rows.map(fileDto), pagination: pagination(p, total) };
};

/** Characters a download name keeps; the rest become "_". */
const safeName = (name: string) => name.replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 120) || "file";

/**
 * A 15-minute link to one uploaded file of the organization. `download` makes the browser save it
 * (traces, logs, documents) instead of showing it.
 */
export const fileUrl = async (organizationId: string, fileUuid: string, download = false) => {
  const [row] = await sql`
    select f.storage_path, f.status, f.file_name, f.kind, f.mime
      from project_files f
      join projects p on p.id = f.project_id and p.organization_id = ${organizationId}
     where f.uuid = ${fileUuid} and f.organization_id = ${organizationId} and f.deleted_at is null`;
  if (!row) throw createError("This file no longer exists.", "FILE_NOT_FOUND", 404);
  if (row.status !== "uploaded") throw createError("This file hasn't been uploaded from the app yet.", "FILE_NOT_UPLOADED", 409);
  const url = await signedViewUrl(row.storage_path, download ? safeName(row.file_name ?? `${row.kind}`) : undefined);
  return { url, expires_in: FILE_LINK_TTL_SEC, mime: row.mime ?? null };
};
