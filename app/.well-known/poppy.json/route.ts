import { jsonResponse } from "@/lib/agents";
import { site } from "@/lib/site";

/*
 * Personal Agent Protocol discovery, website only
 * (https://personalagentprotocol.org/docs/spec#3-discovery). It declares no
 * agent, API or browser-session interface: those need an issuer that offers
 * token revocation, which the stateless OAuth server here does not (lib/oauth.ts).
 */
export const dynamic = "force-static";

export function GET() {
  return jsonResponse({ protocol_version: "0.1", organization: { name: site.name, domain: site.domain }, web: {} }, "application/json");
}
