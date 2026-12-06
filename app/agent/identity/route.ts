import { OAuthError, oauthErrorResponse, oauthJson, preflight, registerAgentIdentity } from "@/lib/oauth";

// auth.md agent registration: anonymous only, since cryozen.ai has no accounts (lib/oauth.ts).
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json().catch(() => {
      throw new OAuthError("invalid_request", 'The body must be JSON: {"type": "anonymous"}.');
    });
    return oauthJson(await registerAgentIdentity(body));
  } catch (error) {
    return oauthErrorResponse(error);
  }
}

export const OPTIONS = preflight;
