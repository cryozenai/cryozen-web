import type { NextConfig } from "next";

/*
 * Content Security Policy.
 *
 * `'unsafe-inline'` on script-src is deliberate. Next.js inlines its bootstrap
 * and streaming payload into the document, so the alternative is a per-request
 * nonce, which requires middleware and turns every page dynamic - trading the
 * static prerendering this site is built on for a guarantee it barely needs.
 * The injection surface here is a marketing site with no forms, no login and
 * no cookies. Two pieces of third-party content reach a page: GitHub
 * release-note markdown on /changelog, which react-markdown escapes rather than
 * renders as HTML and whose URLs it filters, so `javascript:` links never reach
 * the DOM; and on /oauth/authorize, an OAuth client's self-registered name
 * (rendered as escaped text by React) and redirect URI (lib/oauth.ts refuses
 * javascript:, data: and similar schemes). The OAuth server is cookieless and
 * the browser never holds a token for this origin, so a script injected there
 * would find nothing to steal.
 *
 * Revisit this the moment the site grows a form, a login session, or raw HTML
 * rendering: at that point nonces are worth the dynamic rendering.
 *
 * `'unsafe-inline'` on style-src is not optional - Tailwind and the decorative
 * gradients set inline styles, and CSP has no nonce-free way around it.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  /*
   * img-src is widened past 'self' for exactly one reason: /changelog renders
   * GitHub release notes, and a release author can embed a screenshot hosted on
   * GitHub's own attachment origins (github.com/user-attachments/... , which
   * redirects to *.githubusercontent.com). Those are the only third-party
   * origins this site ever loads, and the privacy cost is real: opening
   * /changelog reveals the visitor's IP and user agent to GitHub. Every other
   * page stays entirely same-origin. Keep this origin-specific - never widen it
   * to a wildcard or to bare https:.
   *
   * No data: or blob: - nothing here emits either. The generated OG image is
   * served same-origin from /opengraph-image, app/icon.svg is a real file, and
   * there is no next/image usage.
   */
  "img-src 'self' https://github.com https://*.githubusercontent.com",
  // next/font self-hosts Geist at build time, so no external font origin.
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: contentSecurityPolicy,
  },
  {
    /*
     * Two years, subdomains included. No `preload`: that directive is a
     * request to be baked into browsers' preload lists, which is slow to
     * reverse, and it should be a deliberate submission rather than a side
     * effect of a header. includeSubDomains does commit every future
     * *.cryozen.ai host to HTTPS.
     */
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Redundant with frame-ancestors for modern browsers, kept for old ones.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    // The site uses none of these; deny them rather than leave them open.
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  { key: "X-DNS-Prefetch-Control", value: "on" },
];

/** An Accept header naming text/markdown anywhere, e.g. "text/markdown, text/html;q=0.9". */
const ACCEPTS_MARKDOWN = { type: "header" as const, key: "accept", value: ".*text/markdown.*" };

/*
 * The pages with a Markdown twin (lib/agents.ts markdownPages), as patterns:
 * the page, its .md URL, and where the twin is served. Unknown slugs reach the
 * /md route and get a Markdown 404 listing the real pages.
 */
const SLUG = "[a-z0-9-]+";
const MARKDOWN_PAGES = [
  { page: "/", twin: "/index.md", target: "/md" },
  { page: "/features", twin: "/features.md", target: "/md/features" },
  { page: `/features/:surface(${SLUG})`, twin: `/features/:surface(${SLUG}).md`, target: "/md/features/:surface" },
  { page: "/pricing", twin: "/pricing.md", target: "/md/pricing" },
  { page: "/docs", twin: "/docs.md", target: "/md/docs" },
  {
    page: `/docs/:section(${SLUG})/:doc(${SLUG})`,
    twin: `/docs/:section(${SLUG})/:doc(${SLUG}).md`,
    target: "/md/docs/:section/:doc",
  },
];

const nextConfig: NextConfig = {
  reactCompiler: true,

  /*
   * The MCP server, the A2A agent and agent search are the dynamic routes that
   * read the docs at request time; lib/docs builds their paths at runtime,
   * which the file tracer cannot follow, so name them here.
   */
  outputFileTracingIncludes: {
    "/mcp": ["./content/docs/**/*.md"],
    "/a2a": ["./content/docs/**/*.md"],
    "/.well-known/search": ["./content/docs/**/*.md"],
  },

  /*
   * Unconditional, so `next dev` serves the same policy as `next start`. That
   * was checked rather than assumed: with this policy in force, the home and
   * changelog pages load in Chrome with an empty console and Fast Refresh
   * still applies edits, so Turbopack's dev pipeline needs no 'unsafe-eval'
   * and no HMR origin beyond 'self'. Keeping dev and production identical is
   * the point - a policy only enforced in production is discovered broken by
   * visitors. If a future Next version does break dev under this policy, gate
   * these headers behind NODE_ENV rather than loosening production.
   */
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // HTML pages name their Markdown twin and the reading guide for agents.
      ...MARKDOWN_PAGES.map(({ page, twin }) => ({
        source: page,
        missing: [ACCEPTS_MARKDOWN],
        headers: [
          {
            key: "Link",
            value: `<${twin.replace(/\([^)]*\)/g, "")}>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"; type="text/markdown", </.well-known/api-catalog>; rel="api-catalog", </auth.md>; rel="help"; type="text/markdown", </.well-known/ai-catalog.json>; rel="ai-catalog"; type="application/json"`,
          },
        ],
      })),
      // The twins' internal address is not a page of its own.
      { source: "/md/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex" }] },
    ];
  },

  /*
   * Markdown for agents (lib/agents.ts). beforeFiles, so they run before the
   * filesystem and the pages: a page URL plus .md, or a page URL whose Accept
   * header names text/markdown, is served the twin under /md. Browsers never
   * send text/markdown, so they always get the page.
   */
  async rewrites() {
    return {
      beforeFiles: MARKDOWN_PAGES.flatMap(({ page, twin, target }) => [
        { source: twin, destination: target },
        { source: page, destination: target, has: [ACCEPTS_MARKDOWN] },
      ]),
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
