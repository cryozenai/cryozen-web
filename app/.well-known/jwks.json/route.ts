import { jwks, oauthErrorResponse } from "@/lib/oauth";

/*
 * The public half of the OAuth signing key. Dynamic, because the key is a
 * runtime secret (OAUTH_SIGNING_JWK) that builds without it must not bake in.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await jwks(), {
      headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" },
    });
  } catch (error) {
    return oauthErrorResponse(error);
  }
}
