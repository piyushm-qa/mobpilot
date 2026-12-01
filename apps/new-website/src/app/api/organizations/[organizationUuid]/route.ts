import { NextResponse, type NextRequest } from "next/server";
import { getOrganization } from "@/features/account/server/queries";
import { OrganizationUuid } from "@/features/account/schemas";
import { ApiError } from "@/lib/server/backend";

/**
 * GET /api/organizations/:organizationUuid
 *
 * The account page polls this while a new organization's workspace is being set up
 * (server-client-boundary.md:266-268). It is a read-only wrapper over the API's
 * GET /api/organizations/get/:uuid. Membership is checked by the API, which answers 404 to
 * non-members exactly as it does for an unknown id. Only the fields the setup status needs leave
 * this server.
 */
export async function GET(_request: NextRequest, context: RouteContext<"/api/organizations/[organizationUuid]">) {
  const { organizationUuid } = await context.params;
  if (!OrganizationUuid.safeParse(organizationUuid).success) {
    return NextResponse.json({ code: "NOT_FOUND", message: "Organization not found" }, { status: 404 });
  }
  try {
    const organization = await getOrganization(organizationUuid);
    return NextResponse.json(
      {
        organization: {
          uuid: organization.uuid,
          name: organization.name,
          status: organization.status,
          trialDaysLeft: organization.trialDaysLeft,
          provisioningStatus: organization.provisioningStatus,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (error instanceof ApiError) {
      const headers: Record<string, string> = { "Cache-Control": "no-store" };
      if (error.retryAfterSec) headers["Retry-After"] = String(error.retryAfterSec);
      return NextResponse.json({ code: error.code, message: error.message }, { status: error.status, headers });
    }
    throw error;
  }
}
