import { aiCatalog } from "@/lib/ai-catalog";
import { jsonResponse } from "@/lib/agents";

// The AI Catalog (lib/ai-catalog.ts): plain JSON, readable from any origin.
export const dynamic = "force-static";

export function GET() {
  return jsonResponse(aiCatalog(), "application/json");
}
