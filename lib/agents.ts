/**
 * What the site serves to crawlers and AI agents: robots.txt with Content
 * Signals, llms.txt and llms-full.txt (https://llmstxt.org), and a Markdown
 * twin of every page whose words live in data rather than only in JSX.
 *
 * Nothing here restates a product claim. Every sentence comes from the same
 * sources the HTML pages render: `lib/product` for what each surface does,
 * `lib/home/copy` for the framing, `lib/pricing` for the tiers, and
 * `content/docs` for the documentation. A correction there reaches the HTML
 * and the Markdown together.
 *
 * Serving (next.config.ts): a page URL plus `.md` is rewritten to its twin
 * under /md, and so is the page URL itself when the request's Accept header
 * names text/markdown. HTML responses advertise the twin in a Link header.
 * The twins carry a canonical Link back to the HTML page, so search engines
 * fold the two into one result.
 */
import { getAllDocs, hrefForSlug, type DocEntry } from "@/lib/docs";
import { chapters, hero, inside, privacy } from "@/lib/home/copy";
import { tiers } from "@/lib/pricing";
import { surfaces } from "@/lib/product/surfaces";
import { docsHref, groupLabels, privacyLabels, type Surface, type SurfaceGroup } from "@/lib/product/types";
import { latestReleaseUrl, issuesUrl, site } from "@/lib/site";

/** Search, AI answers, and AI training are all permitted (https://contentsignals.org). */
export const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=yes";

/** Crawlers named so their groups are explicit; `*` already allows every one. */
const AI_SEARCH = ["OAI-SearchBot", "Claude-SearchBot", "PerplexityBot", "DuckAssistBot"];
const AI_USER = ["ChatGPT-User", "Claude-User", "Perplexity-User", "MistralAI-User"];
const AI_TRAINING = ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "CCBot", "Amazonbot", "Meta-ExternalAgent", "Bytespider"];

export function robotsTxt(): string {
  const group = (comment: string, agents: string[]) =>
    [`# ${comment}`, ...agents.map((a) => `User-agent: ${a}`), `Content-Signal: ${CONTENT_SIGNAL}`, "Allow: /", ""].join("\n");
  return [
    `# ${site.name} - ${site.url}`,
    "# Humans, search engines, and AI agents are welcome.",
    `# Start here: ${site.url}/llms.txt`,
    "# Content Signals (https://contentsignals.org): search=yes allows search indexing, ai-input=yes allows",
    "# use as input to AI answers, ai-train=yes allows use for AI model training.",
    "",
    group("Everyone", ["*"]),
    group("AI search and answer engines", AI_SEARCH),
    group("AI assistants fetching a page for a person", AI_USER),
    group("AI training crawlers", AI_TRAINING),
    `Sitemap: ${site.url}/sitemap.xml`,
    "",
  ].join("\n");
}

/* ------------------------------- the pages ------------------------------- */

/** A page with a Markdown twin, by its site path. */
export interface MarkdownPage {
  path: string;
  title: string;
  description: string;
  body: () => string;
}

const abs = (path: string) => new URL(path, site.url).href;

/** The twin's URL: the page URL plus .md, and /index.md for the home page. */
export function markdownPath(path: string): string {
  return path === "/" ? "/index.md" : `${path}.md`;
}

/** Root-relative Markdown links made absolute, so they work outside the page. */
function absolutize(markdown: string): string {
  return markdown.replace(/\]\(\/(?!\/)/g, `](${site.url}/`);
}

const byGroup = (group: SurfaceGroup) => surfaces.filter((s) => s.group === group);
const groups = Object.keys(groupLabels) as SurfaceGroup[];

function surfaceLine(s: Surface): string {
  return `- [${s.name}](${abs(markdownPath(`/features/${s.id}`))}): ${s.tagline}`;
}

function homeBody(): string {
  return [
    `# ${site.name}: ${site.tagline}`,
    "",
    `> ${site.description}`,
    "",
    hero.lede,
    "",
    "## What is inside",
    "",
    inside.intro,
    "",
    ...groups.flatMap((g) => [`### ${groupLabels[g]}: ${chapters[g].headline}`, "", ...byGroup(g).map(surfaceLine), ""]),
    `## ${privacy.label}`,
    "",
    privacy.intro,
    "",
    ...privacy.guarantees.map((g) => `- **${g.title}** (\`${g.key}\`): ${g.body}`),
    "",
    "## Get it",
    "",
    `- Download: ${abs("/download")}`,
    `- Latest release: ${latestReleaseUrl}`,
    `- Pricing: ${abs(markdownPath("/pricing"))}`,
    `- Documentation: ${abs(markdownPath("/docs"))}`,
    `- Contact: ${site.contactEmail}`,
  ].join("\n");
}

function featuresBody(): string {
  return [
    `# ${site.name} features`,
    "",
    `Every capability of ${site.name}, grouped the way the app groups them. Each links to its own page with how to use it and exactly what data leaves the machine.`,
    "",
    ...groups.flatMap((g) => [`## ${groupLabels[g]}`, "", ...byGroup(g).map(surfaceLine), ""]),
  ].join("\n");
}

function surfaceBody(s: Surface): string {
  return [
    `# ${s.name}`,
    "",
    `> ${s.tagline}`,
    "",
    s.summary,
    "",
    "## How to use it",
    "",
    ...s.howTo.map((step, i) => `${i + 1}. **${step.title}.** ${step.detail}`),
    "",
    ...(s.prerequisites.length ? ["## Before you start", "", ...s.prerequisites.map((p) => `- ${p}`), ""] : []),
    "## What leaves your machine",
    "",
    `**${privacyLabels[s.privacy.leaves]}.** ${s.privacy.detail}`,
    "",
    ...(s.teams ? ["## On a shared team instance", "", s.teams, ""] : []),
    ...(s.docs !== null ? [`Documentation: ${abs(markdownPath(docsHref(s.docs)))}`, ""] : []),
    `All features: ${abs(markdownPath("/features"))}`,
  ].join("\n");
}

function pricingBody(): string {
  return [
    `# ${site.name} pricing`,
    "",
    ...tiers.flatMap((t) => [
      `## ${t.name}: ${t.price ?? "Pricing on request"}${t.cadence ? ` ${t.cadence}` : ""}`,
      "",
      t.tagline,
      "",
      ...t.features.map((f) => `- ${f}`),
      "",
      `${t.cta.label}: ${t.cta.href.startsWith("/") ? abs(t.cta.href) : t.cta.href}`,
      "",
    ]),
  ].join("\n");
}

function docBody(doc: DocEntry): string {
  return absolutize([`# ${doc.title}`, "", doc.body.trim()].join("\n"));
}

export function markdownPages(): MarkdownPage[] {
  return [
    { path: "/", title: `${site.name}: ${site.tagline}`, description: site.description, body: homeBody },
    { path: "/features", title: `${site.name} features`, description: "Every capability of the self-hosted AI workspace.", body: featuresBody },
    ...surfaces.map((s) => ({ path: `/features/${s.id}`, title: `${s.name} - ${site.name}`, description: s.summary, body: () => surfaceBody(s) })),
    { path: "/pricing", title: `${site.name} pricing`, description: "Personal is free; Team and Enterprise are priced on request.", body: pricingBody },
    ...getAllDocs().map((d) => ({ path: hrefForSlug(d.slug), title: `${d.title} - ${site.name} docs`, description: d.description, body: () => docBody(d) })),
  ];
}

/** The twin's full text: YAML frontmatter naming the canonical page, then the body. */
export function renderMarkdown(page: MarkdownPage): string {
  const yaml = (v: string) => JSON.stringify(v);
  return ["---", `title: ${yaml(page.title)}`, `description: ${yaml(page.description)}`, `url: ${yaml(abs(page.path))}`, "---", "", page.body().trimEnd(), ""].join("\n");
}

export function findMarkdownPage(path: string): MarkdownPage | undefined {
  return markdownPages().find((p) => p.path === path);
}

/* -------------------------------- llms.txt ------------------------------- */

export function llmsTxt(): string {
  const pages = markdownPages();
  const link = (p: MarkdownPage) => `- [${p.title}](${abs(markdownPath(p.path))}): ${p.description}`;
  const docs = pages.filter((p) => p.path.startsWith("/docs"));
  const features = pages.filter((p) => p.path.startsWith("/features/"));
  return [
    `# ${site.name}`,
    "",
    `> ${site.description}`,
    "",
    `${site.name} is software you download and run yourself (desktop app or Docker), not a hosted service. Every page below has a Markdown version at its URL plus .md, and any page also returns Markdown when requested with \`Accept: text/markdown\`. The full text of all of them is at ${abs("/llms-full.txt")}.`,
    "",
    "## Pages",
    "",
    ...pages.filter((p) => p.path === "/" || p.path === "/features" || p.path === "/pricing").map(link),
    "",
    "## Features",
    "",
    ...features.map(link),
    "",
    "## Documentation",
    "",
    ...docs.map(link),
    "",
    "## Optional",
    "",
    `- [Download](${abs("/download")}): Desktop installers and the Docker image`,
    `- [Tour](${abs("/tour")}): Every surface step by step, with recordings`,
    `- [Teams](${abs("/teams")}): Running one instance for a trusted team`,
    `- [Security](${abs("/security")}): What is stored, what connects where, and known limits`,
    `- [Changelog](${abs("/changelog")}): Every release`,
    `- [Issues](${issuesUrl}): Support and bug reports`,
    "",
  ].join("\n");
}

export function llmsFullTxt(): string {
  return markdownPages().map(renderMarkdown).join("\n\n");
}

/* --------------------------------- HTTP ---------------------------------- */

const CACHE = "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";

export function markdownResponse(body: string, canonicalPath: string | null, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": CACHE,
      "Content-Signal": CONTENT_SIGNAL,
      "Vary": "Accept",
      "X-Markdown-Tokens": String(Math.ceil(body.length / 4)),
      ...(canonicalPath ? { Link: `<${abs(canonicalPath)}>; rel="canonical"` } : {}),
    },
  });
}

export function textResponse(body: string): Response {
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": CACHE } });
}

/* --------------------------- discovery documents ------------------------- */

export const API_CATALOG_PATH = "/.well-known/api-catalog";
export const AUTH_MD_PATH = "/auth.md";

/**
 * RFC 9727 API catalog. cryozen.ai itself serves documents, not an API: its
 * one interface is the pages and their Markdown twins. The CryoZen HTTP API
 * runs on each person's own instance at an address only they know, so it is
 * described (service-doc) rather than given an anchor here.
 */
export function apiCatalog() {
  const llms = { href: abs("/llms.txt"), type: "text/markdown" };
  return {
    linkset: [
      {
        anchor: abs("/"),
        "service-desc": [{ href: abs("/sitemap.xml"), type: "application/xml" }],
        "service-doc": [llms, { href: abs(AUTH_MD_PATH), type: "text/markdown" }],
      },
      {
        // Every /api/v1 endpoint of a self-hosted instance, documented here.
        anchor: abs("/docs/reference/api"),
        "service-desc": [{ href: abs(markdownPath("/docs/reference/api")), type: "text/markdown" }],
        "service-doc": [{ href: abs(markdownPath("/docs/guides/api-access")), type: "text/markdown" }],
      },
    ],
  };
}

export function authMd(): string {
  return `# ${site.name} auth.md

## This website

No authentication is needed to read ${site.url}. It has no accounts, logins or API keys; every page and its Markdown version (page URL plus \`.md\`) is public and read-only. Content Signals: \`${CONTENT_SIGNAL}\`.

- Reading guide: ${abs("/llms.txt")}
- Full text: ${abs("/llms-full.txt")}
- API catalog (RFC 9727): ${abs(API_CATALOG_PATH)}

## A CryoZen instance

${site.name} is self-hosted, so its HTTP API (\`/api/v1\`) runs on the user's own instance, by default at \`http://localhost:7000\`, not on ${site.domain}. To act for a user there:

1. The user, signed in to their instance as an administrator, mints a bearer token: Settings, then Integrations, then add a Claude Agent or Codex Agent connection, or \`POST /api/tokens\`. The raw token is shown once.
2. They grant the token only the scopes the task needs; new tokens start with chat access alone.
3. Send it on every request as \`Authorization: Bearer <token>\`.

Agents cannot register themselves or obtain a token on their own: an administrator of the instance issues every API token.

- How to call the API: ${abs(markdownPath("/docs/guides/api-access"))}
- Every endpoint, scope and error: ${abs(markdownPath("/docs/reference/api"))}

## Contact

${site.contactEmail}
`;
}

export function jsonResponse(body: unknown, contentType: string): Response {
  return new Response(`${JSON.stringify(body, null, 2)}\n`, {
    headers: { "Content-Type": `${contentType}; charset=utf-8`, "Cache-Control": CACHE, "Access-Control-Allow-Origin": "*" },
  });
}
