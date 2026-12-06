/*
 * The agent discovery surface: the MCP server at /mcp and its server card, the
 * Agent Skills index, and the AI Catalog. Each test calls the route handler the
 * site serves, so what is checked is the bytes an agent receives, and checks
 * it against the published format rather than against the code under test.
 */
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The `@/` alias and extensionless TypeScript imports, as the bundler resolves them. */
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

const mcpRoute = await import("../app/mcp/route.ts");
const cardRoute = await import("../app/mcp/server-card/route.ts");
const wellKnownCardRoute = await import("../app/.well-known/mcp/server-card.json/route.ts");
const skillsIndexRoute = await import("../app/.well-known/agent-skills/index.json/route.ts");
const skillRoute = await import("../app/.well-known/agent-skills/[skill]/SKILL.md/route.ts");
const catalogRoute = await import("../app/.well-known/ai-catalog.json/route.ts");
const { pagePathFromId } = await import("../lib/mcp.ts");
const { markdownPages, apiCatalog, llmsTxt } = await import("../lib/agents.ts");
const { authMd } = await import("../lib/auth-md.ts");
const { siteTools } = await import("../lib/site-tools.ts");

const SITE = "https://cryozen.ai";

/* ------------------------------ helpers ------------------------------ */

async function rpc(message, headers = {}) {
  const response = await mcpRoute.POST(
    new Request(`${SITE}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: typeof message === "string" ? message : JSON.stringify(message),
    }),
  );
  const text = await response.text();
  return { response, body: text ? JSON.parse(text) : null };
}

let nextId = 1;
const call = (name, args) => rpc({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } });

async function json(route) {
  const response = await route.GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  return { response, body: await response.json() };
}

async function skillText(name) {
  const response = await skillRoute.GET(new Request(`${SITE}/x`), { params: Promise.resolve({ skill: name }) });
  assert.equal(response.status, 200, `SKILL.md for ${name}`);
  return response.text();
}

/** The site paths these documents may point at, so a link to nothing fails here. */
function servedPaths() {
  return new Set([
    ...markdownPages().flatMap((p) => [p.path, p.path === "/" ? "/index.md" : `${p.path}.md`]),
    "/mcp", "/mcp/server-card", "/.well-known/mcp/server-card.json", "/.well-known/agent-skills/index.json",
    "/.well-known/ai-catalog.json", "/.well-known/api-catalog", "/auth.md", "/llms.txt", "/llms-full.txt",
    "/icon.svg", "/sitemap.xml", "/download", "/tour", "/teams", "/security", "/changelog",
    "/.well-known/agent-skills/install-cryozen/SKILL.md", "/.well-known/agent-skills/cryozen-api/SKILL.md",
    "/.well-known/agent-skills/cryozen-website/SKILL.md",
    "/a2a", "/.well-known/agent-card.json", "/.well-known/search", "/.well-known/poppy.json", "/.well-known/jwks.json",
    "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource/a2a",
    "/oauth/register", "/oauth/authorize", "/oauth/token", "/agent/identity", "/webmcp.js",
  ]);
}

function assertSiteUrl(url, where) {
  const parsed = new URL(url.replace("{query}", "x"));
  if (parsed.origin !== SITE) return;
  assert.ok(servedPaths().has(parsed.pathname), `${where} links ${parsed.pathname}, which the site does not serve`);
}

/* ---------------------------- MCP protocol --------------------------- */

test("initialize negotiates a supported version and names the server", async () => {
  const { response, body } = await rpc({
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("mcp-session-id"), null, "stateless: no session");
  assert.equal(body.result.protocolVersion, "2025-06-18");
  assert.equal(body.result.serverInfo.name, "ai.cryozen/site");
  assert.deepEqual(body.result.capabilities.tools, { listChanged: false });
  assert.match(body.result.instructions, /read-only/i);
});

test("a notification is accepted with no body", async () => {
  const { response, body } = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(response.status, 202);
  assert.equal(body, null);
});

test("tools/list offers the shared definitions, all read-only", async () => {
  const { body } = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const tools = body.result.tools;
  assert.deepEqual(tools.map((t) => t.name), ["search", "fetch", "list_pages", "get_downloads"]);
  for (const t of tools) {
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.annotations.readOnlyHint, true);
    assert.equal(t.annotations.destructiveHint, false);
  }
  assert.deepEqual(tools.map((t) => t.inputSchema), siteTools.map((t) => t.inputSchema));
});

test("search ranks the page about the query first and returns fetchable ids", async () => {
  const { body } = await call("search", { query: "reverse proxy", limit: 3 });
  const { results } = body.result.structuredContent;
  assert.ok(results.length > 0 && results.length <= 3);
  assert.equal(results[0].id, "/docs/operations/deployment");
  for (const r of results) {
    assert.equal(r.url, `${SITE}${r.id === "/" ? "/" : r.id}`);
    assert.ok(r.snippet.length > 0);
    const fetched = await call("fetch", { id: r.id });
    assert.equal(fetched.body.result.isError, undefined);
  }
});

test("search with nothing to match returns no results, not an error", async () => {
  const { body } = await call("search", { query: "zzqxv" });
  assert.deepEqual(body.result.structuredContent.results, []);
});

test("fetch reads every listed page, by path, URL, or Markdown URL", async () => {
  const { body } = await call("list_pages", {});
  const pages = body.result.structuredContent.pages;
  assert.equal(pages.length, markdownPages().length);
  for (const p of pages) {
    const { body: fetched } = await call("fetch", { id: p.id });
    assert.equal(fetched.result.structuredContent.id, p.id);
    assert.match(fetched.result.structuredContent.text, /^---\ntitle: /);
  }
  const byUrl = await call("fetch", { id: `${SITE}/docs/reference/api.md` });
  assert.equal(byUrl.body.result.structuredContent.id, "/docs/reference/api");
});

test("pagePathFromId accepts this site's addresses only", () => {
  assert.equal(pagePathFromId("/"), "/");
  assert.equal(pagePathFromId("/index.md"), "/");
  assert.equal(pagePathFromId("/docs/"), "/docs");
  assert.equal(pagePathFromId("https://www.cryozen.ai/pricing.md"), "/pricing");
  assert.equal(pagePathFromId("docs/reference/cli"), "/docs/reference/cli");
  assert.equal(pagePathFromId("https://example.com/docs"), null);
  assert.equal(pagePathFromId("//example.com/docs"), null);
});

test("bad arguments come back as tool errors the model can read", async () => {
  for (const [name, args, pattern] of [
    ["fetch", { id: "https://example.com/" }, /No readable page/],
    ["fetch", { id: "/not-a-page" }, /No readable page/],
    ["search", { query: "x", limit: 50 }, /limit/],
    ["search", { query: "!" }, /at least one word/],
    ["search", {}, /needs "query"/],
    ["list_pages", { extra: 1 }, /takes no argument "extra"/],
    ["list_pages", { toString: 1 }, /takes no argument "toString"/],
  ]) {
    const { body } = await call(name, args);
    assert.equal(body.result?.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.match(body.result.content[0].text, pattern);
  }
});

test("an unknown tool is a protocol error", async () => {
  for (const name of ["nope", "constructor"]) {
    const { body } = await call(name, {});
    assert.equal(body.error.code, -32602, name);
  }
});

test("get_downloads links every platform's file from the newest release", async () => {
  const { body } = await call("get_downloads", {});
  const d = body.result.structuredContent;
  assert.deepEqual(d.platforms.map((p) => p.id), ["macos", "windows", "linux", "docker"]);
  for (const p of d.platforms.filter((x) => x.id !== "docker")) {
    assert.match(p.download, /^https:\/\/github\.com\/cryozenai\/cryozen-releases\/releases\/latest\/download\//);
  }
  assert.equal(d.platforms.find((p) => p.id === "docker").download, null);
});

test("GET and DELETE are declined; OPTIONS answers CORS", async () => {
  for (const handler of [mcpRoute.GET, mcpRoute.DELETE]) {
    const response = handler();
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "POST, OPTIONS");
  }
  const preflight = mcpRoute.OPTIONS();
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /Mcp-Protocol-Version/);
});

test("malformed requests get JSON-RPC errors", async () => {
  assert.equal((await rpc("{bad")).response.status, 400);
  const noAccept = await mcpRoute.POST(
    new Request(`${SITE}/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
  );
  assert.equal(noAccept.status, 406);
});

/* ----------------------------- server card --------------------------- */

test("the server card meets the SEP-2127 schema and is served at both paths", async () => {
  const { response, body: card } = await json(cardRoute);
  assert.match(response.headers.get("content-type"), /^application\/mcp-server-card\+json/);
  const { response: wk, body: same } = await json(wellKnownCardRoute);
  assert.match(wk.headers.get("content-type"), /^application\/json/);
  assert.deepEqual(same, card);

  assert.equal(card.$schema, "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json");
  assert.match(card.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
  assert.ok(card.description.length >= 1 && card.description.length <= 100);
  assert.ok(card.title.length <= 100);
  assert.match(card.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(card.remotes.map((r) => [r.type, r.url]), [["streamable-http", `${SITE}/mcp`]]);
  // SEP-1649 draft fields, which must agree with the normative ones.
  assert.deepEqual(card.serverInfo, { name: card.name, title: card.title, version: card.version });
  assert.deepEqual(card.transport, { type: "streamable-http", endpoint: `${SITE}/mcp` });
  assert.ok(card.capabilities.tools);
  for (const icon of card.icons) assertSiteUrl(icon.src, "server card");
});

/* ---------------------------- agent skills --------------------------- */

test("the skills index matches the discovery RFC and every digest matches the served bytes", async () => {
  const { body: index } = await json(skillsIndexRoute);
  assert.equal(index.$schema, "https://schemas.agentskills.io/discovery/0.2.0/schema.json");
  assert.ok(index.skills.length >= 1);
  for (const skill of index.skills) {
    assert.deepEqual(Object.keys(skill).sort(), ["description", "digest", "name", "type", "url"]);
    assert.match(skill.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(skill.name.length <= 64);
    assert.equal(skill.type, "skill-md");
    assert.ok(skill.description.length > 0 && skill.description.length <= 1024);
    assert.equal(skill.url, `${SITE}/.well-known/agent-skills/${skill.name}/SKILL.md`);

    const text = await skillText(skill.name);
    assert.equal(skill.digest, `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`);
    const front = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text);
    assert.ok(front, `${skill.name} has frontmatter`);
    assert.equal(front[1], skill.name);
    assert.equal(JSON.parse(front[2]), skill.description);
    for (const [url] of text.matchAll(/https:\/\/cryozen\.ai[^\s)`,;]*/g)) assertSiteUrl(url.replace(/[.:]$/, ""), skill.name);
  }
});

test("an unpublished skill name is not served", () => {
  assert.equal(skillRoute.dynamicParams, false);
  assert.deepEqual(skillRoute.generateStaticParams().map((p) => p.skill), ["install-cryozen", "cryozen-api", "cryozen-website"]);
});

/* ----------------------------- AI Catalog ---------------------------- */

test("the AI Catalog is well formed and every entry points at a served document", async () => {
  const { response, body: catalog } = await json(catalogRoute);
  assert.match(response.headers.get("content-type"), /^application\/json/);
  assert.equal(typeof catalog.specVersion, "string");
  assert.ok(catalog.specVersion.length > 0);
  assert.equal(catalog.host.displayName, "CryoZen");
  assert.ok(catalog.host.identifier);
  assert.ok(catalog.entries.length > 0);

  const { body: index } = await json(skillsIndexRoute);
  const digests = new Map(index.skills.map((s) => [s.url, s.digest]));
  const ids = new Set();
  for (const entry of catalog.entries) {
    assert.match(entry.identifier, /^urn:air:cryozen\.ai:[a-z0-9-]+:[a-z0-9-]+$/);
    assert.ok(!ids.has(entry.identifier), `duplicate ${entry.identifier}`);
    ids.add(entry.identifier);
    assert.ok(entry.displayName);
    assert.match(entry.type, /^[a-z]+\/[a-z0-9.+-]+$/);
    assert.equal(("url" in entry) + ("data" in entry), 1, "exactly one of url or data");
    assert.ok(entry.representativeQueries.length >= 2 && entry.representativeQueries.length <= 5);
    assertSiteUrl(entry.url, entry.identifier);
    if (entry.type === "application/agent-skills+md") assert.equal(entry.digest, digests.get(entry.url));
  }
  assert.ok(catalog.entries.some((e) => e.type === "application/mcp-server-card+json" && e.url === `${SITE}/mcp/server-card`));
  assert.ok(catalog.entries.some((e) => e.type === "application/a2a-agent-card+json" && e.url === `${SITE}/.well-known/agent-card.json`));
});

/* -------------------- links from the existing documents --------------- */

test("llms.txt, auth.md and the API catalog link only what the site serves", () => {
  for (const [name, text] of [["llms.txt", llmsTxt()], ["auth.md", authMd()]]) {
    for (const [url] of text.matchAll(/https:\/\/cryozen\.ai[^\s)`,;]*/g)) assertSiteUrl(url.replace(/[.:]$/, ""), name);
  }
  for (const set of apiCatalog().linkset) {
    assertSiteUrl(set.anchor, "api-catalog");
    for (const rel of ["service-desc", "service-doc"]) for (const l of set[rel] ?? []) assertSiteUrl(l.href, "api-catalog");
  }
});
