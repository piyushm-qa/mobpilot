// What the API returns for synced projects (supabase/functions/api/services/projectsRead.ts).

export type RecordKind = 'test_case' | 'bug' | 'script' | 'run' | 'pass';
export type FileKind = 'screenshot' | 'video' | 'trace' | 'log' | 'report' | 'document';

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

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

export interface ProjectDetail extends ProjectDto {
  /** The desktop app's own project fields (never its env values). */
  data: Record<string, unknown>;
}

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

export interface RecordDetail extends RecordDto {
  /** The desktop app's full JSON for this item. Text only: never rendered as HTML. */
  data: Record<string, unknown>;
}

export interface FileDto {
  uuid: string;
  local_id: string;
  kind: FileKind;
  mime: string | null;
  file_name: string | null;
  label: string | null;
  size_bytes: number;
  uploaded: boolean;
  local_created_at: string | null;
}

export interface ProjectList {
  projects: ProjectDto[];
  pagination: Pagination;
}

export interface RecordList {
  records: RecordDto[];
  filters: { statuses: string[]; severities: string[]; priorities: string[]; modules: string[] };
  pagination: Pagination;
}

export interface FileList {
  files: FileDto[];
  pagination: Pagination;
}

export interface FileLink {
  url: string;
  expires_in: number;
  mime: string | null;
}

/**
 * How the views reach the API. `base` is the organization's part of the URL: the admin panel's
 * /api/admin/organizations/<uuid> or the portal's /api/portal.
 */
export interface ViewerApi {
  base: string;
  get: <T>(path: string) => Promise<T>;
}
