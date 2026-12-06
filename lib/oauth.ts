/**
 * The cryozen.ai OAuth 2.0 authorization server, and the bearer check its
 * protected resources (/mcp, /a2a, /.well-known/search) run.
 *
 * cryozen.ai has no accounts. Everything an agent can read with a token it can
 * read without one, so a token identifies the agent (an anonymous registration
 * or a registered client) rather than unlocking anything. What this provides is
 * the standard machinery agents expect, working end to end:
 *
 * - RFC 8414 metadata, RFC 9728 protected resource metadata, and a JWKS.
 * - RFC 7591 dynamic client registration, for public clients only.
 * - The authorization code grant with PKCE (S256 only) and RFC 9207 `iss`.
 * - The auth.md profile (https://github.com/workos/auth.md): anonymous agent
 *   registration at /agent/identity, then the RFC 7523 JWT-bearer grant.
 *
 * It is stateless: client ids, authorization codes, identity assertions and
 * access tokens are all ES256 JWTs signed with one key (OAUTH_SIGNING_JWK),
 * each with its own `typ` so none can stand in for another. The consequences,
 * accepted because a token grants only public read access:
 *
 * - An authorization code can be redeemed more than once within its five
 *   minutes (RFC 6749 4.1.2 says it must not). PKCE still binds it to the
 *   client that started the flow.
 * - Nothing can be revoked before it expires, so no revocation endpoint is
 *   advertised; access tokens live one hour, identity assertions one day.
 * - Rotating the key invalidates every client id, so clients register again.
 *
 * There is no claim ceremony: with no accounts, there is nobody to claim an
 * anonymous registration.
 */
import { createHash, randomUUID } from "node:crypto";
import { calculateJwkThumbprint, importJWK, jwtVerify, SignJWT, type JWK, type JWTPayload } from "jose";
import { A2A_PATH, abs, AUTH_MD_PATH, MCP_PATH } from "@/lib/agents";
import { site } from "@/lib/site";

export const ISSUER = site.url;
export const SCOPE = "site:read";

export const OAUTH_PATHS = {
  authorizationServerMetadata: "/.well-known/oauth-authorization-server",
  protectedResourceMetadata: "/.well-known/oauth-protected-resource",
  jwks: "/.well-known/jwks.json",
  register: "/oauth/register",
  authorize: "/oauth/authorize",
  token: "/oauth/token",
  identity: "/agent/identity",
} as const;

/**
 * The protected resources, by RFC 9728 identifier, each with the path of its
 * metadata. The origin covers everything, /.well-known/search included; /mcp
 * and /a2a also get their own, where MCP and A2A clients look first.
 */
export const RESOURCES = [
  { resource: ISSUER, metadataPath: OAUTH_PATHS.protectedResourceMetadata },
  { resource: abs(MCP_PATH), metadataPath: `${OAUTH_PATHS.protectedResourceMetadata}${MCP_PATH}` },
  { resource: abs(A2A_PATH), metadataPath: `${OAUTH_PATHS.protectedResourceMetadata}${A2A_PATH}` },
] as const;

const ACCESS_TOKEN_SECONDS = 3600;
const IDENTITY_ASSERTION_SECONDS = 86_400;
const CODE_SECONDS = 300;

const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";

/* ------------------------------- metadata -------------------------------- */

export function authorizationServerMetadata() {
  return {
    issuer: ISSUER,
    authorization_endpoint: abs(OAUTH_PATHS.authorize),
    token_endpoint: abs(OAUTH_PATHS.token),
    registration_endpoint: abs(OAUTH_PATHS.register),
    jwks_uri: abs(OAUTH_PATHS.jwks),
    scopes_supported: [SCOPE],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", JWT_BEARER],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    service_documentation: abs(AUTH_MD_PATH),
    // The auth.md profile restates the protected resource metadata here.
    resource: ISSUER,
    authorization_servers: [ISSUER],
    bearer_methods_supported: ["header"],
    agent_auth: {
      skill: abs(AUTH_MD_PATH),
      identity_endpoint: abs(OAUTH_PATHS.identity),
      // The auth.md v0.1 name for identity_endpoint, which some readers still use.
      register_uri: abs(OAUTH_PATHS.identity),
      identity_types_supported: ["anonymous"],
      anonymous: { credential_types_supported: ["access_token"], scopes: [SCOPE] },
    },
  };
}

export function protectedResourceMetadata(resource: string) {
  return {
    resource,
    resource_name: site.name,
    resource_logo_uri: abs("/icon.svg"),
    resource_documentation: abs(AUTH_MD_PATH),
    authorization_servers: [ISSUER],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
  };
}

/* --------------------------------- keys ---------------------------------- */

interface SigningKey {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicJwk: JWK;
  kid: string;
}

let cachedKey: Promise<SigningKey | null> | null = null;
let cachedRaw: string | undefined;

/**
 * The ES256 key from OAUTH_SIGNING_JWK (a private P-256 JWK, as JSON), or null
 * when it is not set, in which case every endpoint that signs answers 503.
 */
export function signingKey(): Promise<SigningKey | null> {
  const raw = process.env.OAUTH_SIGNING_JWK;
  if (cachedKey && raw === cachedRaw) return cachedKey;
  cachedRaw = raw;
  cachedKey = (async () => {
    if (!raw) return null;
    const jwk = JSON.parse(raw) as JWK;
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.d || !jwk.x || !jwk.y) {
      throw new Error("OAUTH_SIGNING_JWK must be a private P-256 EC JWK");
    }
    const publicJwk: JWK = { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
    const kid = jwk.kid ?? (await calculateJwkThumbprint(publicJwk));
    const privateKey = (await importJWK(jwk, "ES256")) as CryptoKey;
    const publicKey = (await importJWK(publicJwk, "ES256")) as CryptoKey;
    return { privateKey, publicKey, publicJwk: { ...publicJwk, kid, alg: "ES256", use: "sig" }, kid };
  })();
  return cachedKey;
}

export class OAuthUnavailableError extends Error {}

async function requireKey(): Promise<SigningKey> {
  const key = await signingKey();
  if (!key) throw new OAuthUnavailableError("OAuth is not configured on this deployment.");
  return key;
}

export async function jwks() {
  const key = await requireKey();
  return { keys: [key.publicJwk] };
}

type TokenType = "oauth-client+jwt" | "oauth-code+jwt" | "agent-identity+jwt" | "at+jwt";

async function sign(typ: TokenType, claims: JWTPayload, audience: string, seconds: number | null): Promise<string> {
  const key = await requireKey();
  const jwt = new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "ES256", typ, kid: key.kid })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt()
    .setJti(randomUUID());
  if (seconds !== null) jwt.setExpirationTime(`${seconds}s`);
  return jwt.sign(key.privateKey);
}

/** The token's claims if it is ours, of this type, for this audience, and unexpired; else null. */
async function verify(typ: TokenType, token: string, audience: string | string[]): Promise<JWTPayload | null> {
  const key = await requireKey();
  try {
    const { payload } = await jwtVerify(token, key.publicKey, { issuer: ISSUER, audience, typ, algorithms: ["ES256"], clockTolerance: 30 });
    return payload;
  } catch {
    return null;
  }
}

/* ------------------------------ OAuth errors ----------------------------- */

/** An RFC 6749 section 5.2 error, or an RFC 7591 / auth.md one in the same envelope. */
export class OAuthError extends Error {
  readonly error: string;
  readonly description: string;
  readonly status: number;
  constructor(error: string, description: string, status = 400) {
    super(description);
    this.error = error;
    this.description = description;
    this.status = status;
  }
}

const sha256url = (value: string) => createHash("sha256").update(value).digest("base64url");

/* --------------------------- client registration ------------------------- */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);
const FORBIDDEN_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "blob:", "about:"]);

/**
 * A redirect URI this server will send codes to: https, http on a loopback
 * host (RFC 8252 7.3), or an app's private-use scheme (RFC 8252 7.1). No
 * fragment, as RFC 6749 3.1.2 requires.
 */
export function isAcceptableRedirectUri(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || value.includes("#")) return false;
  if (url.protocol === "https:") return url.hostname !== "";
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(url.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !FORBIDDEN_SCHEMES.has(url.protocol);
}

/** The longest client_id verifyClient accepts, and so the longest registerClient may issue. */
const MAX_CLIENT_ID_LENGTH = 8000;

export interface RegisteredClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
}

/** RFC 7591: the client's metadata is signed into its client_id, so nothing is stored. */
export async function registerClient(body: unknown) {
  if (typeof body !== "object" || body === null) throw new OAuthError("invalid_client_metadata", "The body must be a JSON object.");
  const meta = body as Record<string, unknown>;
  const redirectUris = meta.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 10) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must list one to ten URIs.");
  }
  for (const uri of redirectUris) {
    if (!isAcceptableRedirectUri(uri)) {
      throw new OAuthError("invalid_redirect_uri", `Not an acceptable redirect URI: ${String(uri).slice(0, 200)}. Use https, http on a loopback host, or a private-use scheme, with no fragment.`);
    }
  }
  const method = meta.token_endpoint_auth_method ?? "none";
  if (method !== "none") throw new OAuthError("invalid_client_metadata", "Only public clients are supported: token_endpoint_auth_method must be \"none\".");
  const grantTypes = (meta.grant_types as unknown) ?? ["authorization_code"];
  if (!Array.isArray(grantTypes) || grantTypes.some((g) => g !== "authorization_code" && g !== "refresh_token")) {
    throw new OAuthError("invalid_client_metadata", "grant_types may contain only authorization_code.");
  }
  const responseTypes = (meta.response_types as unknown) ?? ["code"];
  if (!Array.isArray(responseTypes) || responseTypes.some((r) => r !== "code")) {
    throw new OAuthError("invalid_client_metadata", "response_types may contain only code.");
  }
  const clientName = typeof meta.client_name === "string" && meta.client_name.trim() ? meta.client_name.trim().slice(0, 100) : "An unnamed client";
  const clientId = await sign("oauth-client+jwt", { client_name: clientName, redirect_uris: redirectUris }, ISSUER, null);
  if (clientId.length > MAX_CLIENT_ID_LENGTH) {
    throw new OAuthError("invalid_client_metadata", "The registration is too large: shorten or remove some redirect_uris.");
  }
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: redirectUris as string[],
    // Refresh tokens are not issued; a client asking for them gets codes only.
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: SCOPE,
  };
}

export async function verifyClient(clientId: unknown): Promise<RegisteredClient | null> {
  if (typeof clientId !== "string" || clientId.length > MAX_CLIENT_ID_LENGTH) return null;
  const claims = await verify("oauth-client+jwt", clientId, ISSUER);
  if (!claims || !Array.isArray(claims.redirect_uris) || typeof claims.client_name !== "string") return null;
  return { clientId, clientName: claims.client_name, redirectUris: claims.redirect_uris as string[] };
}

/** Exact match, except that a loopback redirect may use any port (RFC 8252 7.3). */
export function redirectUriMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  try {
    const a = new URL(registered);
    const b = new URL(requested);
    if (a.protocol !== "http:" || !LOOPBACK_HOSTS.has(a.hostname)) return false;
    return a.protocol === b.protocol && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
  } catch {
    return false;
  }
}

/* ------------------------------- authorize ------------------------------- */

export type AuthorizeOutcome =
  /** Show the visitor an error page; never redirect (unknown client or redirect URI). */
  | { kind: "error"; message: string }
  /** Show the error, and let the visitor return it to the client's redirect URI. */
  | { kind: "redirect-error"; description: string; redirectHost: string; returnUrl: string }
  /** Ask the visitor to continue to the client, or cancel. */
  | { kind: "consent"; client: RegisteredClient; redirectHost: string; continueUrl: string; cancelUrl: string };

function hostOf(uri: string): string {
  const url = new URL(uri);
  if (url.protocol === "https:" || url.protocol === "http:") return url.host;
  return url.host ? `${url.protocol}//${url.host}` : url.protocol;
}

function withParams(uri: string, params: Record<string, string | undefined>): string {
  const url = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  return url.href;
}

/** Validates an authorization request (RFC 6749 4.1.1, RFC 7636, RFC 8707) and mints the code. */
export async function authorize(params: URLSearchParams): Promise<AuthorizeOutcome> {
  const client = await verifyClient(params.get("client_id"));
  if (!client) return { kind: "error", message: "This application is not registered with cryozen.ai, or its registration has expired. It should register again." };
  const requested = params.get("redirect_uri");
  const redirectUri = requested ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : null);
  if (!redirectUri || !client.redirectUris.some((r) => redirectUriMatches(r, redirectUri))) {
    return { kind: "error", message: "The redirect address does not match the application's registration." };
  }
  const state = params.get("state") ?? undefined;
  const fail = (error: string, description: string): AuthorizeOutcome => ({
    kind: "redirect-error",
    description,
    redirectHost: hostOf(redirectUri),
    returnUrl: withParams(redirectUri, { error, error_description: description, state, iss: ISSUER }),
  });
  if (params.get("response_type") !== "code") return fail("unsupported_response_type", "Only response_type=code is supported.");
  const challenge = params.get("code_challenge");
  if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return fail("invalid_request", "A PKCE code_challenge (S256) is required.");
  if ((params.get("code_challenge_method") ?? "plain") !== "S256") return fail("invalid_request", "code_challenge_method must be S256.");
  const scope = params.get("scope");
  if (scope && scope.split(" ").some((s) => s !== "" && s !== SCOPE)) return fail("invalid_scope", `The only scope is ${SCOPE}.`);
  const resource = params.get("resource");
  if (resource && !RESOURCES.some((r) => r.resource === resource)) return fail("invalid_target", "Unknown resource.");

  const code = await sign(
    "oauth-code+jwt",
    { cid: sha256url(client.clientId), redirect_uri: redirectUri, code_challenge: challenge, scope: SCOPE, resource: resource ?? ISSUER, sub: `client_${sha256url(client.clientId).slice(0, 16)}` },
    ISSUER,
    CODE_SECONDS,
  );
  return {
    kind: "consent",
    client,
    redirectHost: hostOf(redirectUri),
    continueUrl: withParams(redirectUri, { code, state, iss: ISSUER }),
    cancelUrl: withParams(redirectUri, { error: "access_denied", error_description: "The request was cancelled.", state, iss: ISSUER }),
  };
}

/* --------------------------------- token --------------------------------- */

async function issueAccessToken(sub: string, resource: string, clientId?: string) {
  const accessToken = await sign("at+jwt", { sub, scope: SCOPE, ...(clientId ? { client_id: sha256url(clientId) } : {}) }, resource, ACCESS_TOKEN_SECONDS);
  return { access_token: accessToken, token_type: "Bearer", expires_in: ACCESS_TOKEN_SECONDS, scope: SCOPE };
}

function resourceParam(form: URLSearchParams, fallback: string): string {
  const resource = form.get("resource");
  if (resource === null) return fallback;
  if (!RESOURCES.some((r) => r.resource === resource)) throw new OAuthError("invalid_target", "Unknown resource.");
  return resource;
}

/** The token endpoint (RFC 6749 3.2): authorization_code with PKCE, or the RFC 7523 JWT-bearer grant. */
export async function token(form: URLSearchParams) {
  const grant = form.get("grant_type");
  if (grant === "authorization_code") {
    const code = form.get("code");
    const clientId = form.get("client_id");
    const verifier = form.get("code_verifier");
    if (!code || !clientId || !verifier) throw new OAuthError("invalid_request", "code, client_id and code_verifier are required.");
    if (!(await verifyClient(clientId))) throw new OAuthError("invalid_client", "Unknown client_id; register again.", 401);
    const claims = await verify("oauth-code+jwt", code, ISSUER);
    if (!claims) throw new OAuthError("invalid_grant", "The authorization code is invalid or expired.");
    if (claims.cid !== sha256url(clientId)) throw new OAuthError("invalid_grant", "The code was issued to another client.");
    if (form.get("redirect_uri") !== null && form.get("redirect_uri") !== claims.redirect_uri) throw new OAuthError("invalid_grant", "redirect_uri does not match the authorization request.");
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || sha256url(verifier) !== claims.code_challenge) throw new OAuthError("invalid_grant", "PKCE verification failed.");
    return issueAccessToken(String(claims.sub), resourceParam(form, String(claims.resource)), clientId);
  }
  if (grant === JWT_BEARER) {
    const assertion = form.get("assertion");
    if (!assertion) throw new OAuthError("invalid_request", "assertion is required.");
    const claims = await verify("agent-identity+jwt", assertion, ISSUER);
    if (!claims?.sub) throw new OAuthError("invalid_grant", "The identity assertion is invalid or expired; register again at /agent/identity.");
    return issueAccessToken(claims.sub, resourceParam(form, ISSUER));
  }
  throw new OAuthError("unsupported_grant_type", `Supported grant types: authorization_code, ${JWT_BEARER}.`);
}

/* -------------------------- auth.md registration ------------------------- */

/** POST /agent/identity: anonymous registration is the one method offered. */
export async function registerAgentIdentity(body: unknown) {
  const type = typeof body === "object" && body !== null ? (body as Record<string, unknown>).type : undefined;
  if (type === "identity_assertion") throw new OAuthError("issuer_not_enabled", "Identity assertions are not accepted; register as anonymous.");
  if (type === "service_auth") throw new OAuthError("service_auth_not_enabled", "cryozen.ai has no accounts; register as anonymous.");
  if (type !== "anonymous") throw new OAuthError("invalid_request", 'The body must be {"type": "anonymous"}.');
  const registrationId = `reg_${randomUUID().replaceAll("-", "")}`;
  const assertion = await sign("agent-identity+jwt", { sub: registrationId, registration_type: "anonymous", scope: SCOPE }, ISSUER, IDENTITY_ASSERTION_SECONDS);
  return {
    registration_id: registrationId,
    registration_type: "anonymous",
    identity_assertion: assertion,
    assertion_expires: new Date(Date.now() + IDENTITY_ASSERTION_SECONDS * 1000).toISOString(),
    pre_claim_scopes: [SCOPE],
  };
}

/* ------------------------- protected resource side ----------------------- */

export type Caller = { kind: "anonymous" } | { kind: "token"; sub: string };

/**
 * Who is calling a protected resource. No Authorization header: anonymous,
 * which every resource here allows. A bearer token: verified for this resource
 * (or the whole site), else a 401 telling the client where the metadata is.
 */
export async function authenticate(request: Request, resource: (typeof RESOURCES)[number]): Promise<Caller | Response> {
  const header = request.headers.get("authorization");
  if (!header) return { kind: "anonymous" };
  const match = /^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i.exec(header.trim());
  const unauthorized = (description: string) =>
    new Response(JSON.stringify({ error: "invalid_token", error_description: description }), {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "WWW-Authenticate",
        "WWW-Authenticate": `Bearer error="invalid_token", error_description="${description}", resource_metadata="${abs(resource.metadataPath)}"`,
      },
    });
  if (!match) return unauthorized("Send the token as Authorization: Bearer <token>.");
  let claims: JWTPayload | null;
  try {
    claims = await verify("at+jwt", match[1], [resource.resource, ISSUER]);
  } catch (error) {
    if (error instanceof OAuthUnavailableError) return { kind: "anonymous" };
    throw error;
  }
  if (!claims?.sub) return unauthorized("The access token is invalid or expired.");
  return { kind: "token", sub: claims.sub };
}

/* --------------------------------- HTTP ---------------------------------- */

export const OAUTH_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

export function oauthJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { ...OAUTH_CORS, ...NO_STORE } });
}

/** Maps a thrown error to its OAuth response; anything unexpected is rethrown. */
export function oauthErrorResponse(error: unknown): Response {
  if (error instanceof OAuthError) return oauthJson({ error: error.error, error_description: error.description }, error.status);
  if (error instanceof OAuthUnavailableError) return oauthJson({ error: "temporarily_unavailable", error_description: error.message }, 503);
  throw error;
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: OAUTH_CORS });
}

/** The token endpoint's body, which RFC 6749 3.2 requires to be form-encoded. */
export async function readForm(request: Request): Promise<URLSearchParams> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") {
    throw new OAuthError("invalid_request", "The body must be application/x-www-form-urlencoded.");
  }
  return new URLSearchParams(await request.text());
}
