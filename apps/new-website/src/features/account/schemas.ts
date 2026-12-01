import * as z from "zod/mini";

/**
 * Organization input, shared by the create form and its Server Action (mirrors new_api
 * organizations.ts). zod/mini: these ship to the browser (see features/auth/schemas.ts).
 */
export const ORGANIZATION_NAME = { min: 2, max: 80 } as const;

export const OrganizationUuid = z.uuid({ version: "v4", error: "Organization not found" });

export const CreateOrganization = z.object({
  name: z
    .string({ error: "Enter a name for the organization" })
    .check(
      z.trim(),
      z.minLength(ORGANIZATION_NAME.min, `Use at least ${ORGANIZATION_NAME.min} characters`),
      z.maxLength(ORGANIZATION_NAME.max, `Use at most ${ORGANIZATION_NAME.max} characters`)
    ),
  // The browser's time zone. Optional: the API defaults to UTC and validates the zone itself.
  time_zone: z.optional(z.string().check(z.maxLength(64))),
  // One key per form render, so a resubmission after a lost reply creates the organization once.
  idempotency_key: z.string().check(z.regex(/^[A-Za-z0-9_.:-]{1,100}$/, "Reload the page and try again")),
});

export const RetryProvisioning = z.object({ organization_uuid: OrganizationUuid });
