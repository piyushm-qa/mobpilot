/**
 * GET /api/health: this website's server is up. It does not call the API, so a load balancer does
 * not take the site down while the API restarts (deployment-and-config.md:144-146).
 */
export function GET() {
  return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
