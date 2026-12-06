import { apiCatalog, jsonResponse } from "@/lib/agents";

export const dynamic = "force-static";

export function GET() {
  return jsonResponse(apiCatalog(), "application/linkset+json");
}
