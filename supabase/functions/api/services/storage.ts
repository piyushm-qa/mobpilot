import { env } from "../lib/env.ts";
import { createError } from "../lib/http.ts";
import { FILE_LINK_TTL_SEC, FILES_BUCKET } from "../lib/constants.ts";

/**
 * Supabase Storage, for the evidence and documents desktop apps sync (the private bucket
 * project-files). Only this function holds the service role key; people get links signed for
 * 15 minutes, made after the API has checked that the file belongs to their organization.
 *
 * Paths are always made by the server: org/<organization uuid>/<project uuid>/<file uuid>.
 */

const base = () => env.STORAGE_API_URL || `${env.SUPABASE_URL}/storage/v1`;
/** Where browsers open the signed links: the same Storage, unless development says otherwise. */
const publicBase = () => env.STORAGE_PUBLIC_URL || base();

const authHeaders = () => ({ authorization: `Bearer ${env.SERVICE_ROLE_KEY}`, apikey: env.SERVICE_ROLE_KEY });

/** Each path segment encoded on its own, so the slashes stay. */
const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

const unavailable = () => createError("Files can't be opened right now. Try again in a minute.", "STORAGE_UNAVAILABLE", 503);

export const storagePath = (organizationUuid: string, projectUuid: string, fileUuid: string) =>
  `org/${organizationUuid}/${projectUuid}/${fileUuid}`;

/**
 * A link that shows the file for 15 minutes. With `downloadAs`, the browser saves it under that
 * name instead of showing it.
 */
export const signedViewUrl = async (path: string, downloadAs?: string): Promise<string> => {
  let response: Response;
  try {
    response = await fetch(`${base()}/object/sign/${FILES_BUCKET}/${encodePath(path)}`, {
      method: "POST",
      headers: { ...authHeaders(), "content-type": "application/json" },
      body: JSON.stringify({ expiresIn: FILE_LINK_TTL_SEC }),
    });
  } catch {
    throw unavailable();
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw unavailable();
  }
  const body = (await response.json().catch(() => null)) as { signedURL?: string } | null;
  const signed = body?.signedURL;
  // Storage answers with a path under its own API ("/object/sign/<bucket>/<path>?token=…").
  if (!signed || !signed.startsWith(`/object/sign/${FILES_BUCKET}/`)) throw unavailable();
  const url = new URL(`${publicBase()}${signed}`);
  if (downloadAs) url.searchParams.set("download", downloadAs);
  return url.toString();
};
