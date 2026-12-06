/**
 * /auth.md: how an agent authenticates, written to the auth.md profile
 * (https://github.com/workos/auth.md) so agents can follow it step by step.
 * Every endpoint and value comes from lib/oauth.ts, which serves them.
 */
import {
  A2A_PATH,
  abs,
  AGENT_SKILLS_INDEX_PATH,
  AI_CATALOG_PATH,
  API_CATALOG_PATH,
  CONTENT_SIGNAL,
  instanceApiAccess,
  MCP_PATH,
  SEARCH_PATH,
} from "@/lib/agents";
import { ISSUER, OAUTH_PATHS, RESOURCES, SCOPE } from "@/lib/oauth";
import { site } from "@/lib/site";

const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";

export function authMd(): string {
  const u = (path: string) => abs(path);
  return `# ${site.name} auth.md

How AI agents authenticate to ${site.domain}, and to a self-hosted ${site.name} instance.

## In short

Everything on ${site.url} is public and read-only: the pages, their Markdown, the MCP server, the A2A agent and search all answer without a token. ${site.domain} has no accounts. If you want a credential anyway (to identify yourself, or because your client always authenticates), register anonymously and exchange the assertion for an access token, as below. Content Signals: \`${CONTENT_SIGNAL}\`.

Protected resources (each accepts \`Authorization: Bearer <token>\` and also works without one):

- MCP server: ${u(MCP_PATH)}
- A2A agent: ${u(A2A_PATH)}
- Search: ${u(SEARCH_PATH)}?q={query}

## Step 1: Discover

- Protected Resource Metadata (RFC 9728): ${RESOURCES.map((r) => u(r.metadataPath)).join(", ")}
- Authorization Server metadata (RFC 8414), with the \`agent_auth\` block: ${u(OAUTH_PATHS.authorizationServerMetadata)}
- Issuer: \`${ISSUER}\`. Signing keys: ${u(OAUTH_PATHS.jwks)}

A request with an invalid or expired token gets \`401\` with \`WWW-Authenticate: Bearer error="invalid_token", resource_metadata="..."\`.

## Step 2: Pick a method

\`agent_auth.identity_types_supported\` is \`["anonymous"]\`. There are no user accounts, so there is no \`identity_assertion\` (ID-JAG) trust list and no \`service_auth\`: those return \`issuer_not_enabled\` and \`service_auth_not_enabled\`.

## Step 3: Register

\`\`\`http
POST ${u(OAUTH_PATHS.identity)}
Content-Type: application/json

{ "type": "anonymous" }
\`\`\`

Response (200):

\`\`\`json
{
  "registration_id": "reg_...",
  "registration_type": "anonymous",
  "identity_assertion": "<service-signed JWT>",
  "assertion_expires": "<ISO 8601 time, 24 hours ahead>",
  "pre_claim_scopes": ["${SCOPE}"]
}
\`\`\`

## Step 4: Claim ceremony

Not offered. With no accounts there is nobody to claim a registration, and \`pre_claim_scopes\` already covers everything (\`${SCOPE}\`).

## Step 5: Exchange the assertion

\`\`\`http
POST ${u(OAUTH_PATHS.token)}
Content-Type: application/x-www-form-urlencoded

grant_type=${JWT_BEARER}
&assertion=<identity_assertion>
&resource=${u(MCP_PATH)}
\`\`\`

\`resource\` is optional: one of ${RESOURCES.map((r) => `\`${r.resource}\``).join(", ")}; the default, \`${ISSUER}\`, works everywhere. Response (200):

\`\`\`json
{ "access_token": "<JWT>", "token_type": "Bearer", "expires_in": 3600, "scope": "${SCOPE}" }
\`\`\`

## Step 6: Use the access token

Send \`Authorization: Bearer <access_token>\`. When it expires, repeat Step 5 with the same assertion; when the assertion expires (24 hours) or Step 5 returns \`invalid_grant\`, restart at Step 3. There are no refresh tokens.

## OAuth clients

MCP clients and other OAuth 2.1 clients use the standard flow instead of Steps 3 to 5:

1. Register (RFC 7591): \`POST ${u(OAUTH_PATHS.register)}\` with \`{"redirect_uris": [...], "client_name": "..."}\`. Public clients only (\`token_endpoint_auth_method: "none"\`); redirect URIs must be https, http on a loopback host, or a private-use scheme.
2. Authorize: \`GET ${u(OAUTH_PATHS.authorize)}\` with \`response_type=code\`, \`client_id\`, \`redirect_uri\`, \`code_challenge\` and \`code_challenge_method=S256\` (required), \`state\`, and optionally \`scope=${SCOPE}\` and \`resource\`. The person is shown which application is asking and where they will be sent, then continues. The redirect carries \`code\`, \`state\` and \`iss\` (RFC 9207). An invalid request is shown to the person with a link back to the redirect URI carrying \`error\`, \`error_description\`, \`state\` and \`iss\`; nothing redirects without their click.
3. Token: \`POST ${u(OAUTH_PATHS.token)}\` with \`grant_type=authorization_code\`, \`code\`, \`client_id\`, \`redirect_uri\` and \`code_verifier\`.

## Errors

| Code | Where | What to do |
| --- | --- | --- |
| \`invalid_request\` | \`/agent/identity\`, token | Fix the request body. |
| \`issuer_not_enabled\` | \`/agent/identity\` | Register as \`anonymous\`. |
| \`service_auth_not_enabled\` | \`/agent/identity\` | Register as \`anonymous\`. |
| \`invalid_grant\` | token | The code, assertion or PKCE verifier failed; start the flow again. |
| \`invalid_client\` | token | Unknown \`client_id\`: register again. |
| \`invalid_target\` | authorize, token | Use one of the resources listed in Step 5. |
| \`unsupported_grant_type\` | token | Use \`authorization_code\` or \`${JWT_BEARER}\`. |
| \`temporarily_unavailable\` (503) | any | Retry later. |

## Revocation

Tokens are not revocable; they expire. Access tokens last one hour, identity assertions 24 hours, authorization codes five minutes.

## Discovery documents

- API catalog (RFC 9727): ${u(API_CATALOG_PATH)}
- AI Catalog: ${u(AI_CATALOG_PATH)}
- Agent skills: ${u(AGENT_SKILLS_INDEX_PATH)}
- Reading guide: ${u("/llms.txt")}

## A ${site.name} instance

${instanceApiAccess()}

## Contact

${site.contactEmail}
`;
}
