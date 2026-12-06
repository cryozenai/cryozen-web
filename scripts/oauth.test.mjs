/*
 * The agent-facing services that take input: the OAuth authorization server
 * and the bearer check (lib/oauth.ts), the A2A agent (lib/a2a.ts), agent search,
 * the WebMCP script, and the DNS-AID plan. Each is driven through the handler
 * or function the site serves, with a throwaway signing key.
 */
import { strict as assert } from "node:assert";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { calculateJwkThumbprint, exportJWK, generateKeyPair } from "jose";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
registerHooks({
  resolve(specifier, context, nextResolve) {
    const parentIsTs = context.parentURL?.endsWith(".ts");
    let base = null;
    if (specifier.startsWith("@/")) base = join(root, specifier.slice(2));
    else if (parentIsTs && specifier.startsWith(".") && !/\.[a-z]+$/.test(specifier)) {
      base = join(dirname(fileURLToPath(context.parentURL)), specifier);
    }
    if (base !== null) {
      for (const candidate of [`${base}.ts`, join(base, "index.ts"), base]) {
        if (existsSync(candidate)) return nextResolve(pathToFileURL(candidate).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const { privateKey } = await generateKeyPair("ES256", { extractable: true });
const jwk = await exportJWK(privateKey);
jwk.kid = await calculateJwkThumbprint({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
const TEST_KEY = JSON.stringify(jwk);
process.env.OAUTH_SIGNING_JWK = TEST_KEY;

const oauth = await import("../lib/oauth.ts");
const a2aRoute = await import("../app/a2a/route.ts");
const searchRoute = await import("../app/.well-known/search/route.ts");
const tokenRoute = await import("../app/oauth/token/route.ts");
const registerRoute = await import("../app/oauth/register/route.ts");
const identityRoute = await import("../app/agent/identity/route.ts");
const jwksRoute = await import("../app/.well-known/jwks.json/route.ts");
const asRoute = await import("../app/.well-known/oauth-authorization-server/route.ts");
const prmRoutes = [
  await import("../app/.well-known/oauth-protected-resource/route.ts"),
  await import("../app/.well-known/oauth-protected-resource/mcp/route.ts"),
  await import("../app/.well-known/oauth-protected-resource/a2a/route.ts"),
];
const poppyRoute = await import("../app/.well-known/poppy.json/route.ts");
const cardRoute = await import("../app/.well-known/agent-card.json/route.ts");
const mcpRoute = await import("../app/mcp/route.ts");
const { authMd } = await import("../lib/auth-md.ts");
const { webMcpScript } = await import("../lib/webmcp-script.ts");
const { renderMarkdown, markdownPages } = await import("../lib/agents.ts");
const { planChanges, RECORDS } = await import("./dns-aid.mjs");

const SITE = "https://cryozen.ai";
const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const LOOPBACK = "http://127.0.0.1:33418/callback";

/* ------------------------------- helpers ------------------------------- */

const post = (handler, path, body, headers = {}) =>
  handler(new Request(`${SITE}${path}`, { method: "POST", headers, body }));
const postJson = (handler, path, value, headers = {}) =>
  post(handler, path, JSON.stringify(value), { "Content-Type": "application/json", ...headers });
const postForm = (path, fields) =>
  post(tokenRoute.POST, path, new URLSearchParams(fields).toString(), { "Content-Type": "application/x-www-form-urlencoded" });

async function register(redirectUris = [LOOPBACK], extra = {}) {
  const response = await postJson(registerRoute.POST, "/oauth/register", { redirect_uris: redirectUris, client_name: "Test client", ...extra });
  return { status: response.status, body: await response.json() };
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

function authorizeParams(clientId, challenge, overrides = {}) {
  return new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: LOOPBACK,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "xyz",
    ...overrides,
  });
}

async function anonymousToken(resource) {
  const id = await (await postJson(identityRoute.POST, "/agent/identity", { type: "anonymous" })).json();
  const response = await postForm("/oauth/token", { grant_type: JWT_BEARER, assertion: id.identity_assertion, ...(resource ? { resource } : {}) });
  return { id, token: await response.json() };
}

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

/* ------------------------------ metadata ------------------------------- */

test("authorization server metadata is complete and agrees with the protected resources", async () => {
  const as = await (await asRoute.GET()).json();
  assert.equal(as.issuer, SITE);
  for (const key of ["authorization_endpoint", "token_endpoint", "registration_endpoint", "jwks_uri"]) assert.match(as[key], /^https:\/\/cryozen\.ai\//);
  assert.deepEqual(as.response_types_supported, ["code"]);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.ok(as.grant_types_supported.includes("authorization_code") && as.grant_types_supported.includes(JWT_BEARER));
  assert.equal(as.revocation_endpoint, undefined, "nothing is revocable, so none is advertised");
  const agent = as.agent_auth;
  assert.equal(agent.skill, `${SITE}/auth.md`);
  assert.equal(agent.identity_endpoint, `${SITE}/agent/identity`);
  assert.equal(agent.register_uri, agent.identity_endpoint);
  assert.deepEqual(agent.identity_types_supported, ["anonymous"]);
  assert.ok(agent.anonymous.credential_types_supported.length > 0);

  for (const [i, route] of prmRoutes.entries()) {
    const prm = await (await route.GET()).json();
    const { resource, metadataPath } = oauth.RESOURCES[i];
    assert.equal(prm.resource, resource);
    // RFC 9728 3.1: the metadata URL is the resource's path under the well-known prefix.
    const path = new URL(resource).pathname.replace(/\/$/, "");
    assert.equal(metadataPath, `/.well-known/oauth-protected-resource${path}`);
    assert.deepEqual(prm.authorization_servers, [as.issuer]);
    assert.deepEqual(prm.bearer_methods_supported, ["header"]);
    assert.deepEqual(prm.scopes_supported, as.scopes_supported);
  }
});

test("the JWKS publishes the public key only", async () => {
  const body = await (await jwksRoute.GET()).json();
  assert.equal(body.keys.length, 1);
  assert.equal(body.keys[0].kid, jwk.kid);
  assert.equal(body.keys[0].d, undefined);
  assert.equal(body.keys[0].alg, "ES256");
});

/* ---------------------------- registration ----------------------------- */

test("dynamic registration accepts public clients with safe redirect URIs", async () => {
  for (const uris of [[LOOPBACK], ["https://claude.ai/api/mcp/auth_callback"], ["cursor://anysphere.cursor-mcp/oauth/callback"], ["http://localhost:6274/cb", "http://[::1]:1/cb"]]) {
    const { status, body } = await register(uris);
    assert.equal(status, 201, uris.join());
    assert.deepEqual(body.redirect_uris, uris);
    assert.equal(body.token_endpoint_auth_method, "none");
  }
  for (const [uris, extra, error] of [
    [["http://example.com/cb"], {}, "invalid_redirect_uri"],
    [["javascript:alert(1)"], {}, "invalid_redirect_uri"],
    [["JavaScript:alert(1)"], {}, "invalid_redirect_uri"],
    [["data:text/html,x"], {}, "invalid_redirect_uri"],
    [["https://example.com/cb#frag"], {}, "invalid_redirect_uri"],
    [[], {}, "invalid_redirect_uri"],
    [[LOOPBACK], { token_endpoint_auth_method: "client_secret_basic" }, "invalid_client_metadata"],
    [[LOOPBACK], { grant_types: ["client_credentials"] }, "invalid_client_metadata"],
    [Array.from({ length: 4 }, (_, i) => `https://app.example/${String(i).repeat(1500)}`), {}, "invalid_client_metadata"],
  ]) {
    const { status, body } = await register(uris, extra);
    assert.equal(status, 400, `${uris} ${JSON.stringify(extra)}`);
    assert.equal(body.error, error);
  }
});

/* ----------------------- authorization code + PKCE ---------------------- */

test("the authorization code flow issues a token only to the right client with the right verifier", async () => {
  const { body: client } = await register();
  const { body: other } = await register();
  const { verifier, challenge } = pkce();

  const outcome = await oauth.authorize(authorizeParams(client.client_id, challenge));
  assert.equal(outcome.kind, "consent");
  const back = new URL(outcome.continueUrl);
  assert.equal(back.origin + back.pathname, LOOPBACK);
  assert.equal(back.searchParams.get("state"), "xyz");
  assert.equal(back.searchParams.get("iss"), SITE);
  assert.equal(new URL(outcome.cancelUrl).searchParams.get("error"), "access_denied");
  const code = back.searchParams.get("code");

  const exchange = (fields) => postForm("/oauth/token", { grant_type: "authorization_code", code, client_id: client.client_id, redirect_uri: LOOPBACK, code_verifier: verifier, ...fields });
  const wrongVerifier = await exchange({ code_verifier: pkce().verifier });
  assert.equal((await wrongVerifier.json()).error, "invalid_grant");
  assert.equal((await (await exchange({ client_id: other.client_id })).json()).error, "invalid_grant");
  assert.equal((await (await exchange({ redirect_uri: "http://127.0.0.1:1/other" })).json()).error, "invalid_grant");
  assert.equal((await (await exchange({ client_id: "not-a-client" })).json()).error, "invalid_client");

  const response = await exchange({});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const token = await response.json();
  assert.equal(token.token_type, "Bearer");
  assert.equal(token.expires_in, 3600);

  const mcp = await mcpRoute.POST(new Request(`${SITE}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...bearer(token.access_token) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }));
  assert.equal(mcp.status, 200);
});

test("authorization errors are shown with a link back to the client, except for an unknown client or redirect URI", async () => {
  const { body: client } = await register([LOOPBACK, "https://app.example/cb"]);
  const { challenge } = pkce();
  for (const [overrides, error] of [
    [{ response_type: "token" }, "unsupported_response_type"],
    [{ code_challenge: "" }, "invalid_request"],
    [{ code_challenge_method: "plain" }, "invalid_request"],
    [{ scope: "admin" }, "invalid_scope"],
    [{ resource: "https://example.com/" }, "invalid_target"],
  ]) {
    const outcome = await oauth.authorize(authorizeParams(client.client_id, challenge, overrides));
    assert.equal(outcome.kind, "redirect-error", JSON.stringify(overrides));
    assert.equal(outcome.redirectHost, "127.0.0.1:33418");
    const location = new URL(outcome.returnUrl);
    assert.equal(location.origin + location.pathname, LOOPBACK);
    assert.equal(location.searchParams.get("error"), error);
    assert.equal(location.searchParams.get("error_description"), outcome.description);
    assert.equal(location.searchParams.get("state"), "xyz");
    assert.equal(location.searchParams.get("iss"), SITE);
  }
  assert.equal((await oauth.authorize(authorizeParams("bogus", challenge))).kind, "error");
  assert.equal((await oauth.authorize(authorizeParams(client.client_id, challenge, { redirect_uri: "https://evil.example/cb" }))).kind, "error");
  // Two registered URIs: the client must say which.
  const params = authorizeParams(client.client_id, challenge);
  params.delete("redirect_uri");
  assert.equal((await oauth.authorize(params)).kind, "error");
  // RFC 8252 7.3: a loopback redirect may use any port.
  assert.equal((await oauth.authorize(authorizeParams(client.client_id, challenge, { redirect_uri: "http://127.0.0.1:5555/callback" }))).kind, "consent");
  assert.equal((await oauth.authorize(authorizeParams(client.client_id, challenge, { redirect_uri: "http://127.0.0.1:5555/elsewhere" }))).kind, "error");
  // RFC 8252 7.1: the scheme, not the authority, picks the app a private-use redirect opens, so the page names it.
  const spoof = "evil-handler://cryozen.ai/ok";
  const bare = "com.example.app:/oauth2redirect";
  const { body: app } = await register([spoof, bare, "https://app.example/cb"]);
  for (const [uri, shown] of [[spoof, "evil-handler://cryozen.ai"], [bare, "com.example.app:"], ["https://app.example/cb", "app.example"]]) {
    for (const overrides of [{}, { response_type: "token" }]) {
      const outcome = await oauth.authorize(authorizeParams(app.client_id, challenge, { redirect_uri: uri, ...overrides }));
      assert.equal(outcome.redirectHost, shown, `${uri} ${outcome.kind}`);
    }
  }
});

/* ------------------------ auth.md registration ------------------------- */

test("anonymous registration exchanges for an access token; other methods are refused", async () => {
  const { id, token } = await anonymousToken();
  assert.equal(id.registration_type, "anonymous");
  assert.match(id.registration_id, /^reg_[0-9a-f]{32}$/);
  assert.ok(Date.parse(id.assertion_expires) > Date.now());
  assert.equal(token.token_type, "Bearer");

  for (const [body, error] of [
    [{ type: "service_auth", login_hint: "a@b.c" }, "service_auth_not_enabled"],
    [{ type: "identity_assertion", assertion: "x" }, "issuer_not_enabled"],
    [{ type: "nope" }, "invalid_request"],
  ]) {
    const response = await postJson(identityRoute.POST, "/agent/identity", body);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, error);
  }
  // An access token is not an identity assertion, nor the reverse.
  const swapped = await postForm("/oauth/token", { grant_type: JWT_BEARER, assertion: token.access_token });
  assert.equal((await swapped.json()).error, "invalid_grant");
  const unsupported = await postForm("/oauth/token", { grant_type: "client_credentials" });
  assert.equal((await unsupported.json()).error, "unsupported_grant_type");
  // RFC 6749 3.2: the token endpoint takes form-encoded bodies only.
  const json = await postJson(tokenRoute.POST, "/oauth/token", { grant_type: JWT_BEARER, assertion: id.identity_assertion });
  assert.equal(json.status, 400);
  assert.equal((await json.json()).error, "invalid_request");
});

test("auth.md follows the profile and names the endpoints it serves", () => {
  const text = authMd();
  assert.match(text.split("\n")[0], /^# .*auth\.md$/);
  for (const needle of ["/agent/identity", '"type": "anonymous"', JWT_BEARER, "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource", "/oauth/register"]) {
    assert.ok(text.includes(needle), needle);
  }
});

/* -------------------------- protected resources ------------------------ */

test("resources accept no token or a valid one, and answer a bad one with 401 and the metadata URL", async () => {
  const anonymous = await oauth.authenticate(new Request(`${SITE}/mcp`), oauth.RESOURCES[1]);
  assert.deepEqual(anonymous, { kind: "anonymous" });

  const { token: site } = await anonymousToken();
  assert.equal((await oauth.authenticate(new Request(`${SITE}/mcp`, { headers: bearer(site.access_token) }), oauth.RESOURCES[1])).kind, "token");

  const { token: forA2a } = await anonymousToken(`${SITE}/a2a`);
  for (const header of [bearer(forA2a.access_token), bearer("not.a.jwt"), { Authorization: "Basic abc" }]) {
    const result = await oauth.authenticate(new Request(`${SITE}/mcp`, { headers: header }), oauth.RESOURCES[1]);
    assert.ok(result instanceof Response, JSON.stringify(header));
    assert.equal(result.status, 401);
    assert.match(result.headers.get("www-authenticate"), /resource_metadata="https:\/\/cryozen\.ai\/\.well-known\/oauth-protected-resource\/mcp"/);
  }
});

test("without a signing key, signing endpoints answer 503 and resources stay open", async () => {
  process.env.OAUTH_SIGNING_JWK = "";
  try {
    const response = await postJson(identityRoute.POST, "/agent/identity", { type: "anonymous" });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, "temporarily_unavailable");
    assert.equal((await jwksRoute.GET()).status, 503);
    const caller = await oauth.authenticate(new Request(`${SITE}/mcp`, { headers: bearer("x.y.z") }), oauth.RESOURCES[1]);
    assert.deepEqual(caller, { kind: "anonymous" });
  } finally {
    process.env.OAUTH_SIGNING_JWK = TEST_KEY;
  }
});

/* --------------------------------- A2A --------------------------------- */

const a2a = async (body, headers = {}) => {
  const response = await postJson(a2aRoute.POST, "/a2a", body, headers);
  return { status: response.status, body: await response.json() };
};
const send = (method, text, extra = {}) => ({
  jsonrpc: "2.0",
  id: 1,
  method,
  params: { message: { messageId: "m1", role: method === "SendMessage" ? "ROLE_USER" : "user", parts: [method === "SendMessage" ? { text } : { kind: "text", text }], ...extra } },
});

test("the agent card has every field A2A 1.0 requires, and the 0.3 ones", async () => {
  const card = await (await cardRoute.GET()).json();
  for (const key of ["name", "description", "version", "supportedInterfaces", "capabilities", "defaultInputModes", "defaultOutputModes", "skills"]) assert.ok(card[key], key);
  assert.deepEqual(card.supportedInterfaces.map((i) => [i.url, i.protocolBinding, i.protocolVersion]), [[`${SITE}/a2a`, "JSONRPC", "1.0"], [`${SITE}/a2a`, "JSONRPC", "0.3"]]);
  for (const skill of card.skills) for (const key of ["id", "name", "description", "tags"]) assert.ok(skill[key], `${skill.id}.${key}`);
  assert.equal(card.capabilities.streaming, false);
  assert.equal(card.url, `${SITE}/a2a`);
  assert.equal(card.preferredTransport, "JSONRPC");
});

test("SendMessage (1.0) and message/send (0.3) answer searches, page reads and downloads", async () => {
  const v1 = await a2a(send("SendMessage", "reverse proxy"), { "A2A-Version": "1.0" });
  const m1 = v1.body.result.message;
  assert.equal(m1.role, "ROLE_AGENT");
  assert.match(m1.parts[0].text, /^# Results for "reverse proxy"/);
  assert.equal(m1.parts[1].data.results[0].id, "/docs/operations/deployment");

  const v03 = await a2a(send("message/send", "/docs/reference/cli"));
  assert.equal(v03.body.result.kind, "message");
  assert.equal(v03.body.result.role, "agent");
  assert.equal(v03.body.result.parts[1].data.id, "/docs/reference/cli");

  const dl = await a2a(send("SendMessage", "downloads"));
  assert.match(dl.body.result.message.parts[0].text, /^# CryoZen downloads/);
  const contextKept = await a2a(send("SendMessage", "docker", { contextId: "ctx-1" }));
  assert.equal(contextKept.body.result.message.contextId, "ctx-1");
});

test("A2A errors use the protocol's codes", async () => {
  const cases = [
    [send("SendMessage", "x", { taskId: "t1" }), -32001],
    [{ jsonrpc: "2.0", id: 1, method: "GetTask", params: { id: "t" } }, -32001],
    [{ jsonrpc: "2.0", id: 1, method: "tasks/get", params: { id: "t" } }, -32001],
    [{ jsonrpc: "2.0", id: 1, method: "SendStreamingMessage", params: {} }, -32004],
    [{ jsonrpc: "2.0", id: 1, method: "CreateTaskPushNotificationConfig", params: {} }, -32003],
    [{ jsonrpc: "2.0", id: 1, method: "GetExtendedAgentCard" }, -32004],
    [{ jsonrpc: "2.0", id: 1, method: "toString" }, -32601],
    [{ jsonrpc: "2.0", id: 1, method: "SendMessage", params: { message: { messageId: "m", role: "ROLE_USER", parts: [{ url: "https://x/y.pdf" }] } } }, -32005],
    [{ jsonrpc: "2.0", id: 1, method: "SendMessage", params: {} }, -32602],
    [{ id: 1, method: "SendMessage" }, -32600],
  ];
  for (const [body, code] of cases) assert.equal((await a2a(body)).body.error?.code, code, JSON.stringify(body));
  assert.equal((await a2a(send("SendMessage", "x"), { "A2A-Version": "2.0" })).body.error.code, -32009);
  assert.deepEqual((await a2a({ jsonrpc: "2.0", id: 1, method: "ListTasks", params: {} })).body.result.tasks, []);
  const parse = await post(a2aRoute.POST, "/a2a", "{bad", { "Content-Type": "application/json" });
  assert.equal((await parse.json()).error.code, -32700);
  assert.equal((await a2a(send("SendMessage", "x"), bearer("bad.token.here"))).status, 401);
});

/* ------------------------------ search etc ----------------------------- */

const search = (query) => searchRoute.GET(new Request(`${SITE}/.well-known/search${query}`));

test("agent search answers in Markdown, and refuses bad queries with an error status", async () => {
  const ok = await search("?q=docker%20compose&limit=2");
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type"), /^text\/markdown/);
  const body = await ok.text();
  assert.match(body, /^# Search results for: "docker compose"\n/);
  assert.equal((body.match(/^## \d+\. /gm) ?? []).length, 2);
  assert.match(await (await search("?q=zzqxv")).text(), /^# Search results for: "zzqxv"\n\nNo page/);
  for (const q of ["", "?q=", "?query=docker", "?q=docker&limit=0", "?q=docker&limit=x", "?q=!"]) assert.equal((await search(q)).status, 400, q);
});

test("every Markdown twin advertises agent search in its front matter", () => {
  for (const page of markdownPages()) {
    const text = renderMarkdown(page);
    assert.match(text, /\nagent:\n {2}instructions: ".+"\n {2}endpoint: "https:\/\/cryozen\.ai\/\.well-known\/search\?q=\{query\}"\n {2}method: "GET"\n/, page.path);
  }
});

test("Poppy discovery names this site's own domain and declares nothing it does not implement", async () => {
  const body = await (await poppyRoute.GET()).json();
  assert.deepEqual(body, { protocol_version: "0.1", organization: { name: "CryoZen", domain: "cryozen.ai" }, web: {} });
});

/* -------------------------------- WebMCP ------------------------------- */

function runWebMcp({ withApi = true, onFetch } = {}) {
  const registered = [];
  const location = { origin: SITE, assigned: null, assign(href) { this.assigned = href; } };
  const context = {
    document: withApi ? { modelContext: { registerTool: (tool) => { registered.push(tool); return Promise.resolve(); } } } : {},
    navigator: {},
    location,
    URL,
    console,
    Promise,
    Object,
    JSON,
    fetch: async (url, init) => onFetch(url, init),
  };
  vm.runInNewContext(webMcpScript(), context);
  return { registered, location };
}

test("the WebMCP script registers the site tools plus open_page, and does nothing without the API", async () => {
  assert.deepEqual(runWebMcp({ withApi: false }).registered, []);
  let sent;
  const { registered, location } = runWebMcp({
    onFetch: (url, init) => {
      sent = { url, body: JSON.parse(init.body) };
      return { ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "{}" }], structuredContent: { results: [] } } }) };
    },
  });
  assert.deepEqual(registered.map((t) => t.name), ["search", "fetch", "list_pages", "get_downloads", "open_page"]);
  for (const tool of registered) {
    assert.equal(typeof tool.execute, "function");
    assert.equal(tool.inputSchema.type, "object");
  }
  assert.deepEqual(await registered[0].execute({ query: "docker" }), { results: [] });
  assert.equal(sent.url, "/mcp");
  assert.deepEqual(sent.body.params, { name: "search", arguments: { query: "docker" } });

  const open = registered.find((t) => t.name === "open_page");
  // Created inside the script's own realm, so compare by value.
  assert.deepEqual(JSON.parse(JSON.stringify(await open.execute({ path: "/download" }))), { opened: `${SITE}/download` });
  assert.equal(location.assigned, `${SITE}/download`);
  for (const path of ["//evil.example", "/\\evil.example", "https://evil.example", 5]) {
    await assert.rejects(open.execute({ path }), /single \//, String(path));
  }
});

test("a WebMCP tool error rejects with the server's message", async () => {
  const { registered } = runWebMcp({
    onFetch: () => ({ ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "No readable page" }], isError: true } }) }),
  });
  await assert.rejects(registered[1].execute({ id: "/nope" }), /No readable page/);
});

/* -------------------------------- DNS-AID ------------------------------ */

test("the DNS-AID plan creates, keeps, updates, and refuses to guess between duplicates", () => {
  const [index, mcp, a2aRecord] = RECORDS;
  const plan = planChanges(RECORDS, [
    { id: "1", type: "SVCB", name: index.name, data: { ...index.data, target: "cryozen.ai" } },
    { id: "2", type: "SVCB", name: mcp.name, data: { ...mcp.data, value: 'alpn="h3" port="443"' } },
    { id: "3", type: "SVCB", name: a2aRecord.name, data: a2aRecord.data },
    { id: "4", type: "SVCB", name: a2aRecord.name, data: a2aRecord.data },
  ]);
  assert.deepEqual(plan.map((s) => s.action), ["keep", "update", "conflict"]);
  assert.equal(plan[1].id, "2");
  assert.deepEqual(planChanges(RECORDS, []).map((s) => s.action), ["create", "create", "create"]);
  for (const r of RECORDS) {
    assert.match(r.name, /^_(index|mcp|a2a)\._agents\.cryozen\.ai$/);
    assert.match(r.data.value, /alpn="h2"/);
  }
});
