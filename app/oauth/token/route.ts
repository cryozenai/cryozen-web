import { oauthErrorResponse, oauthJson, preflight, readForm, token } from "@/lib/oauth";

// The token endpoint: authorization_code with PKCE, and the JWT-bearer grant (lib/oauth.ts).
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    return oauthJson(await token(await readForm(request)));
  } catch (error) {
    return oauthErrorResponse(error);
  }
}

export const OPTIONS = preflight;
