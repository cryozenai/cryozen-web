import { OAuthError, oauthErrorResponse, oauthJson, preflight, registerClient } from "@/lib/oauth";

// RFC 7591 dynamic client registration, public clients only (lib/oauth.ts).
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json().catch(() => {
      throw new OAuthError("invalid_client_metadata", "The body must be JSON.");
    });
    return oauthJson(await registerClient(body), 201);
  } catch (error) {
    return oauthErrorResponse(error);
  }
}

export const OPTIONS = preflight;
