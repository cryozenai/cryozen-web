# cryozen-web

The marketing and download site for CryoZen, served at **[cryozen.ai](https://cryozen.ai)**.

It is a Next.js App Router site on Vercel.
Every download button uses GitHub's floating `/releases/latest/download/<asset>` link, so it serves the newest build the moment a release publishes, without waiting for the site to revalidate.
It falls back to the releases page only when the API positively reports that the asset is not downloadable: a channel with no published release, or a release that does not carry that asset.
Metadata is fetched from the GitHub API and revalidated hourly, so a new product release appears on the site without a redeploy.
Only the link floats: the version and size shown beside a button come from that cached metadata, so within a revalidation window after a release the page can name the previous tag next to a button that downloads the new build.

## Stack

- Next.js 16 (App Router, TypeScript, React Compiler)
- Tailwind CSS v4, configured entirely in `app/globals.css`
- `react-markdown` + `remark-gfm` for rendering release notes on the changelog and the synced docs under `/docs`
- Deployed on Vercel

## Local development

Node 24, pinned in three places that name one major and move in one commit.
`.nvmrc` pins local development and CI, which reads it through `actions/setup-node`'s `node-version-file`.
`engines.node` is pinned to `24.x` in `package.json` and is what Vercel resolves the build and function runtime from; Vercel never reads `.nvmrc`.
`@types/node` is pinned to `^24` in `package.json` and is the runtime the build type-checks against: its major *is* the Node major it describes, not an independent version.
No pin is redundant, so do not drop one for the others; whichever one drifts leaves the project running on one Node major and validated against another.
`npm run check:node-pins` enforces that, in CI after `npm ci` and locally on demand, and names the offending file and value when they disagree.
CI is the enforcement point on purpose: the check is not a `prebuild` hook, because the drift affects type-checking only and failing a production deploy over it would trade a small correctness win for an outage risk.
Its failing branch is covered by `npm test`, since a guard that only ever passes is not known to work.
Dependabot is separately configured never to raise `@types/node` past a major on its own, so the drift is refused before it reaches a pull request.

```bash
npm install
npm run dev
```

The site runs on `http://localhost:3000`.

```bash
npm run build            # production build, also type-checks the project
npm run lint             # eslint
npm test                 # node --test, the tests under scripts/
npm run check:node-pins  # .nvmrc, engines.node, and @types/node agree on one major
npm run check:deck-print # printed pitch decks lost no copy (needs a running server)
npm run check:links -- http://localhost:3000  # every link on a running site works anonymously
npm run check:production # the commit live on cryozen.ai equals main
```

## Continuous integration

`.github/workflows/ci.yml` runs `npm ci`, `npm run check:node-pins`, `npm test`, `npm run lint`, `npm run build`, and `npm run check:links` against that build on every pull request and on every push to `main`.
The build step type-checks the whole project, so there is no separate `tsc` job.
`npm test` is `node --test` over `scripts/`, with no test dependency of its own; it covers the repository's own checks, the download-link contract (see "Keeping downloads correct"), the deck-data invariants, the product-claim contract, the docs sync guards (see "User docs"), the Atom feed and JSON-LD, and the agent surfaces (see "Agents").
`scripts/pages.test.mjs` parses the feed with the Python standard library, so `npm test` needs `python3` on `PATH`.

CI deliberately runs **without** a `GITHUB_TOKEN`.
That keeps the degradation paths in `lib/releases.ts` under test: if an unreachable GitHub API ever started failing the build instead of degrading, CI would catch it.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `GITHUB_TOKEN` | No | Optional. Lifts the anonymous GitHub API rate limit (60 requests/hour per IP) during builds and revalidation. |
| `OAUTH_SIGNING_JWK` | In production | The ES256 private key (a P-256 JWK as JSON) the OAuth server signs with. Without it, the OAuth and `/agent/identity` endpoints answer 503 and everything else works anonymously. `.env.example` has the command that generates one. |

The `cryozenai` organization owns the private product repository `cryozenai/cryozen` and the public release channel `cryozenai/cryozen-releases`.
The site reads releases anonymously from the public channel.
A token therefore needs no scopes and only serves to raise the rate limit.

To set one, copy `.env.example` to `.env.local` and fill in the token.
Without a token the site still builds and resolves releases; if the API is unreachable or rate limited, the version labels degrade to being omitted, the changelog falls back to its empty state, and the download buttons still link straight to the latest release.

## Theme

The palette lives in one place, the `@theme` block in `app/globals.css`.
It is an ice-fire scheme: a near-black blue ground, a glacial cyan primary, and a white-hot core reserved for headlines and emphasis.

| Token | Value | Used for |
| --- | --- | --- |
| `--color-ground` | `#05080F` | Page ground |
| `--color-surface` | `#0B1119` | Panels |
| `--color-elevated` | `#101A24` | Inputs, code blocks |
| `--color-hairline` | `#1A2836` | Borders |
| `--color-primary` | `#4FE3E8` | Links, CTAs |
| `--color-primary-strong` | `#2CCFD6` | Pressed state of primary CTAs |
| `--color-glow` | `#7FF2FF` | Hover, flame edge |
| `--color-core` | `#EAFCFF` | Headings, emphasis |
| `--color-deep` | `#1E5F8C` | Cold ember shadow |
| `--color-ink` | `#C9D6E3` | Body text |
| `--color-muted` | `#7C8DA1` | Secondary text |
| `--color-warn` | `#E0A94A` | The one warm colour, spent only on the pitch decks' unbenchmarked market assumptions |

Two custom utilities carry the look: `text-flame` (the headline gradient) and `panel` (the hairline card with a cold inner light).

Links inside prose use the exported `textLink` style from `components/ui.tsx`, which underlines them.
That underline is a WCAG 1.4.1 requirement rather than a stylistic preference; the comment on `textLink` records why this palette cannot be exempted from it, and Lighthouse flags a regression as `link-in-text-block`.

Colour tokens must not reuse a name from Tailwind's default font-size scale (`xs`, `sm`, `base`, `lg`, `xl`, and the `Nxl` steps).
`text-<name>` resolves font sizes before colours, so a `--color-base` token would make `text-base` a font size everywhere and silently drop the colour.
That is why the page ground is `--color-ground`.

## Structure

```
app/
  page.tsx            home: the promise, the product window, the activation steps, the surfaces, the egress ledger
  tour/               the "how to use CryoZen" walkthrough: one chapter per surface, linked as /tour#<surface>
  features/           the features index, and [surface]: one statically generated page per surface
  download/           per-platform installers and the Docker path
  pricing/            tiers and FAQ
  changelog/          GitHub releases, rendered as markdown, and the Atom feed at feed.xml
  docs/               the synced user docs, one route for every page under content/docs
  teams/              per-account versus shared data on a multi-user instance
  security/           what binds where, what is encrypted, what leaves, how to report
  privacy/ terms/     legal
  pitch/              the seed decks: index, [deck] route, and their print stylesheet
  version.json/       the commit this build came from, read by check-production
  opengraph-image.tsx generated social card
  sitemap.ts          the sitemap
  robots.txt/         robots.txt with Content Signals (a route, since the metadata API cannot write them)
  llms.txt/ llms-full.txt/ md/  the reading guide, all pages' Markdown in one file, and each page's Markdown twin
  auth.md/            what needs authentication, here and on a self-hosted instance
  mcp/                the read-only MCP server (Streamable HTTP, stateless) and its server card at mcp/server-card
  a2a/                the A2A agent (JSON-RPC, protocol 1.0 and 0.3)
  oauth/ agent/       the OAuth server: register, authorize (the consent page), token; and auth.md anonymous registration at agent/identity
  webmcp.js/          the WebMCP registration script every page loads
  .well-known/        api-catalog, ai-catalog.json, agent-card.json, agent-skills/, mcp/server-card.json, oauth-authorization-server, oauth-protected-resource (+ /mcp, /a2a), jwks.json, search, poppy.json
components/           header, footer, CTAs, primitives
  home/               sections and client islands for the home page, the tour, and the feature pages
  deck/               slide and block renderers, presenting chrome, title-slide mark
  docs/               docs markdown renderer, code blocks, sidebar, table of contents
  media/              app-frame (window chrome around a capture), product-video (the client player: poster first, video only in view, play/pause, captions), synced-recording (the player beside its timed step list and transcript, shared by the tour, home, and feature pages), and shortened-note
  tour/               chapter: a capture beside its synced step list, prerequisites, privacy note, docs link, and transcript
content/
  docs/               generated by scripts/sync-docs.mjs; do not hand-edit
lib/
  site.ts             names, URLs, nav
  agents.ts           robots.txt, llms.txt, the Markdown twins, the API catalog, and the agent discovery paths
  site-tools.ts       the agent tools as plain JSON Schema, shared by the MCP server and WebMCP
  mcp.ts              the MCP server's tools, transport handling, and server card
  agent-skills.ts     the published SKILL.md files and their discovery index, with digests of the served bytes
  ai-catalog.ts       the AI Catalog of every agent-facing resource
  a2a.ts              the A2A agent: its card, what it answers, and the JSON-RPC dispatch
  oauth.ts            the stateless OAuth server, its metadata, and the bearer check every protected resource runs
  auth-md.ts          /auth.md, written to the auth.md profile from the values oauth.ts serves
  webmcp-script.ts    the WebMCP registration script
  platforms.ts        per-platform asset names, requirements, install steps
  releases.ts         GitHub Releases client with graceful fallbacks
  release-notes.ts    unlinks release-note links into the private source repo, which 404 for visitors
  pricing.ts          tiers and FAQ copy
  seo.ts              typed JSON-LD helpers
  docs/               docs page order, sidebar groups, frontmatter, heading slugs
  facts.ts            measured product facts the decks quote
  release-facts.json  exact snapshot of the public release facts
  release-compose.yml exact snapshot of the public release channel's docker-compose.yml
  release-channel-files.json list of every file the public release channel ships
  decks/              deck copy as typed data, one file per positioning
  home/               section copy for the home, tour, and feature pages as typed data, and the pure logic that arranges the surfaces on them
  product/            what the site claims CryoZen does, as typed data: one surface per capability, in tour order
  media/              the capture manifest, its loader and validator, and the step-sync logic the tour uses
scripts/
  check-node-pins.mjs Node pin lockstep check, with its test alongside
  check-deck-print.mjs print-fidelity check for the decks; needs Chrome and poppler
  releases.test.mjs   download-link contract test: every asset resolves to a floating latest-release download, never the fetched tag, with the releases-page fallback wherever GitHub reports absence
  sync-release-facts.mjs refreshes the vendored facts, compose file, and channel file list from the public channel
  sync-docs.mjs       regenerates content/docs from a pinned product ref; docs.test.mjs covers it
  pages.test.mjs      Atom feed and JSON-LD contract test
  release-facts.test.mjs checks the facts contract and scans for banned strings
  release-channel.test.mjs  release-channel contract test: releases and downloads land in the public repo, docs links stay on-site, support links land in the public repo
  decks.test.mjs      deck-data invariants: slide numbering, emphasis markers, sourced market assumptions, measured facts
  product.test.mjs    product-claim contract test: the surfaces are exactly the claimable set and claim nothing the release does not ship, plus the capture manifest and step-sync logic
  home.test.mjs       page-arrangement test: chapter order and numbering, related surfaces, the egress ledger, which hero tabs and tour chapters have a recording, and the page copy's own claims
  oauth.test.mjs      OAuth flows end to end (registration, PKCE, JWT-bearer, audience and type checks), the A2A agent, agent search, the WebMCP script, and the DNS-AID plan
  dns-aid.mjs         the DNS-AID records as code: plan, --apply (Cloudflare API), --check (resolves them as the scanner does)
  agents.test.mjs     agent discovery contract test: the MCP protocol end to end, the server card, the skills index and its digests, the AI Catalog, and that every link they carry is served
  check-links.mjs     crawls a running site and fetches every external link anonymously, with its test alongside
  check-production.mjs compares the commit production reports at /version.json with main, with its test alongside
```

## Agents

Everything an AI agent reads here is generated from the same data the pages render, so a correction reaches people and agents together.

- **Markdown**: `/llms.txt`, `/llms-full.txt`, and a Markdown twin of each content page at its URL plus `.md`, or at the page URL with `Accept: text/markdown` (`lib/agents.ts`).
- **MCP server**: `/mcp` answers Streamable HTTP statelessly, with four read-only tools: `search`, `fetch`, `list_pages`, and `get_downloads` (`lib/mcp.ts`).
  It is dynamic, like `/a2a`, search, the JWKS, `/oauth/*` and `/agent/identity`; `outputFileTracingIncludes` in `next.config.ts` ships `content/docs` with it, `/a2a` and search, because `lib/docs` builds those paths at runtime.
  Bump `MCP_SERVER_VERSION` when a tool is added, removed, or changes shape.
- **Server card**: `/mcp/server-card` (SEP-2127) and the same document at `/.well-known/mcp/server-card.json`, the earlier draft's path, which carries that draft's `serverInfo`, `transport`, and `capabilities` fields too.
- **WebMCP**: `/webmcp.js`, a deferred script on every page (`lib/webmcp-script.ts`), registers the same tools, plus `open_page`, with `document.modelContext` before `DOMContentLoaded`; the four site tools call `/mcp`, so both surfaces give the same answers.
  It is a plain script rather than a React effect so the tools exist before hydration, which is when scanners look.
  To try it, run Chrome with `--enable-features=WebMCPTesting,WebMCP` and call `document.modelContext.getTools()`.
- **A2A agent**: `/a2a` speaks A2A 1.0 (`SendMessage`) and 0.3 (`message/send`) over JSON-RPC; its card is `/.well-known/agent-card.json` (`lib/a2a.ts`).
  It is not a language model: it answers from the same search and pages as the MCP tools, always with a Message, and keeps no tasks.
- **Search**: `GET /.well-known/search?q=` answers in Markdown, advertised in every page's `<meta name="agent:*">` tags and every Markdown twin's front matter.
- **OAuth** (`lib/oauth.ts`): RFC 8414 and RFC 9728 metadata, a JWKS, dynamic client registration, the authorization code flow with PKCE and a consent page at `/oauth/authorize`, and the auth.md profile's anonymous registration at `/agent/identity` with the JWT-bearer grant.
  The site has no accounts, so a token identifies an agent and unlocks nothing extra: `/mcp`, `/a2a` and search work without one, and reject only an invalid one, with `401` and `WWW-Authenticate: Bearer resource_metadata=...`.
  It is stateless, everything an ES256 JWT signed with `OAUTH_SIGNING_JWK`: nothing is revocable (so no revocation endpoint is advertised), an authorization code is not single-use within its five minutes, and rotating the key makes every client register again.
- **Poppy**: `/.well-known/poppy.json` declares the organization only.
- **Agent skills**: `/.well-known/agent-skills/index.json` lists each `SKILL.md` with the SHA-256 of the exact bytes served (`lib/agent-skills.ts`).
- **AI Catalog**: `/.well-known/ai-catalog.json` lists the MCP server, the A2A agent and every skill (`lib/ai-catalog.ts`); pages link it from `<head>` and their `Link` header.
  Entry identifiers are `urn:air:cryozen.ai:<namespace>:<name>`; registries key on them, so never rename one.

DNS-AID records (`_index`, `_mcp` and `_a2a` under `_agents.cryozen.ai`) and DNSSEC live in the Cloudflare zone; `scripts/dns-aid.mjs` holds them as code.
Run it with no argument to see the plan, `--apply` to make the changes (needs a Cloudflare API token with Zone:DNS:Edit and Zone:Zone Settings:Edit), and `--check` to resolve them the way the agent-readiness scanner does.

Web Bot Auth and the commerce protocols (ACP, AP2, MPP, UCP, x402) are deliberately absent: the site sends no signed bot traffic and sells nothing, and the scanner marks both as not applicable.

## Product pages and recordings

The home page, `/tour`, `/features`, and `/features/<surface>` are all rendered from `lib/product/surfaces.ts`.
A surface's name, tagline, how-to, prerequisites, and what leaves the machine are written there once; `lib/home/copy.ts` holds only the framing around them, such as section headings and the four activation steps.
To add, remove, or correct a product claim, edit the surface and update the oracle lists in `scripts/product.test.mjs` in the same change.

Recordings are real captures of the pinned release, produced in the product repository by `scripts/marketing-captures`.
Each one is five files in `public/media/<version>/` (`.webm`, `.mp4`, `.avif`, `.webp`, `.vtt`) and one entry in `lib/media/manifest.json`.
A surface plays the recording whose id is the surface id, and a page shows a static frame for any recording that is not there, so adding or replacing a recording is a file copy and a manifest entry with no code change.
`chapters` in `lib/home/copy.ts` lists, for each kind of work on the home page, the recordings its frame may show in order of preference; each hero tab plays its own surface's recording.
A recording whose waiting time was sped up carries `realDuration` in the manifest, and every player prints "Shortened: real run ..." beside it.
`npm test` fails if the manifest names a file that is not on disk.

A surface is passed to a client component only through `publicSurface` in `lib/home/derive.ts`, which empties `evidence`: those are file paths in the private product repository, and anything a client component receives is serialized into the page.

## Keeping downloads correct

`lib/platforms.ts` hardcodes the release asset filenames:

| Platform | Asset |
| --- | --- |
| macOS (Apple Silicon) | `CryoZen.dmg` |
| macOS (Intel) | `CryoZen-Intel.dmg` |
| Windows (primary) | `CryoZen-Setup-x64.exe` |
| Windows (alternate) | `CryoZen-Windows-Portable.zip` |
| Linux (primary) | `CryoZen-x86_64.AppImage` |
| Linux (alternates) | `cryozen_amd64.deb`, `cryozen.x86_64.rpm`, `CryoZen-Linux-Portable.tar.gz` |

The public release channel publishes installers, release notes, and SHA-256 checksums in `SHA256SUMS.txt`.
`lib/release-facts.json` is a byte-for-byte copy of the release channel's [facts.json](https://github.com/cryozenai/cryozen-releases/blob/main/facts.json).
The site derives the release channel, organization, Docker image, install commands, ports, and desktop data directories from that snapshot.
`lib/release-compose.yml` is a byte-for-byte copy of the channel's `docker-compose.yml`; the docs sync reads it to check which variables Compose forwards from `.env`.
`lib/release-channel-files.json` lists every file in the channel; the docs sync reads it to reject Compose files and host-run scripts the channel does not ship.
Run `npm run sync:facts` to refresh all three snapshots and review the resulting diff before committing it.
If an installer filename changes upstream, update `lib/platforms.ts` in the same change.
`scripts/release-facts.test.mjs` checks that the site agrees with the snapshot and rejects any banned string in the site source or README.

`scripts/releases.test.mjs` covers the site side of the contract against a stubbed GitHub API: every primary and alternate name resolves to a direct download URL, an asset missing from the latest release and a channel with nothing published both fall back to the releases page rather than a link that 404s, and a failed API call still yields a direct download.

## Docker installation

The download page (`app/download/page.tsx`, served at `/download`) lists the Docker commands, image, and port, all derived from `lib/release-facts.json`.
It also covers the `APP_PORT` override for when macOS AirPlay holds the default Docker port (`install.docker_port`).

## User docs

`/docs` renders `content/docs/*.md`, which `scripts/sync-docs.mjs` generates from an allowlist of user-facing pages in the private product repository, pinned to a git ref (default `v1.2.0`).
The generated files are committed, so the Vercel build never needs access to the private repository.
Do not edit them by hand; change the sync script's link rewrites or transform table and re-run it:

```bash
node scripts/sync-docs.mjs --product /path/to/cryozen --ref v1.2.0
```

The script prints every transform it applied and fails if a transform matches nothing, if a banned string from `lib/release-facts.json`, a private-repo URL, a `docker compose ... --build` command, or source-checkout-only content survives, if the docs reference a Compose file or host-run script that `lib/release-channel-files.json` does not list, or if the docs tell Compose users to set a variable in `.env` that `lib/release-compose.yml` never reads.
The comment at the top of the script and `scripts/docs.test.mjs` are the detailed reference.
Page order and sidebar groups live in `lib/docs/index.ts`; a newly synced page also needs an entry there.

## Pitch decks

`/pitch` lists the two seed decks and `/pitch/enterprise` and `/pitch/developer` present them.
They are the same two positionings as `cryozen/pitch/*.html`, rebuilt as routes so they use the site's own palette, fonts, logo, and card treatment rather than a second design system that has to be kept in step by hand.

Copy lives in `lib/decks/*.ts` as typed data, not markup.
A slide is a title plus an ordered list of blocks, and each block kind has exactly one renderer in `components/deck/blocks.tsx`, so changing the raise or a market input never touches a class name.
Two inline markers work inside any string: `**strong**` and `==accent==`.
`==` rather than a single `~`, because the decks use `~` for "approximately" (`~$16M ARR`) and one unpaired tilde would have swallowed the rest of a sentence.

Presenting: arrow keys, `PageUp`/`PageDown`, or space page between slides; the rail on the right jumps to one.
`Notes` (or `n`) reveals each slide's 30-second spoken track, which is hidden by default and never printed.
`PDF` prints, and each slide becomes one 1280x720 landscape page with the site chrome dropped.
The print type scale and the layout overrides live in `app/pitch/deck.css`; the `@page` box itself is rendered from `components/deck/deck-shell.tsx`, and the comments in both files record why it cannot live in the stylesheet.

**Run `npm run check:deck-print` after changing deck copy or the print scale.**
A printed slide is a fixed-height box with `overflow: hidden`, which is what puts one slide on one page and what makes an over-full slide fail silently: the page count still comes out right and the bottom of the slide is simply gone.
The check renders both decks through headless Chrome and asserts every word of the deck data reached the page it belongs to.
It needs a server already running (`npm run dev`), Google Chrome, and poppler (`brew install poppler`).
It is not part of `npm test` or CI for that reason.

The decks are `noindex, nofollow` (set once in `app/pitch/layout.tsx`), absent from `app/sitemap.ts`, and not linked from the nav or footer.
They carry a "confidential" mark and a live URL is what gets pasted into an investor email, so they are unlisted rather than secret.
Deleting the `metadata` export in that layout makes them public.

## Before launch

Open items are marked `TODO(cryozen)` in the source:

- `lib/pricing.ts` - set real prices on the Team and Enterprise tiers. They currently render as "Pricing on request" rather than an invented number.
- `app/privacy/page.tsx`, `app/terms/page.tsx` - have counsel review.
- `lib/decks/*.ts` - the decks state pre-launch, pre-revenue traction on purpose. Replace the velocity metrics with real adoption numbers once there are any, and re-run `npm run check:deck-print` afterwards.

## Security headers

`next.config.ts` sets a Content Security Policy, HSTS, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and `X-DNS-Prefetch-Control` on every route.
The reasoning for each non-obvious choice is in the comments there rather than repeated here, but three are worth knowing before you touch them:

- `script-src` allows `'unsafe-inline'`. Next inlines its bootstrap and streaming payload, so the alternative is per-request nonces, which require middleware and make every page dynamic. This site has no forms, no login session, and no cookies; its OAuth server (`lib/oauth.ts`) issues bearer tokens to agents and never sets one in a browser. The third-party content is release-note markdown that `react-markdown` escapes, and an OAuth client's registered name and redirect URI on `/oauth/authorize`, escaped by React and scheme-checked. Add nonces when any of that stops being true.
- `Strict-Transport-Security` includes `includeSubDomains`, which commits every future `*.cryozen.ai` host to HTTPS. It deliberately omits `preload`, since being baked into browsers is slow to reverse and should be an explicit submission.
- `img-src` allows `github.com` and `*.githubusercontent.com` so screenshots embedded in GitHub release notes render on `/changelog`. Those are the only third-party origins the site can load, and it means viewing a changelog entry with an embedded screenshot reveals the visitor to GitHub.

The policy is verified by loading every page in a real browser and confirming zero console messages, and by checking that every request the site makes of its own accord is same-origin, with release-note images the sole exception.
That is what makes the strict `font-src` and `connect-src` correct: `next/font` self-hosts Geist at build time, so there is no font CDN to allow.

## Dependencies

`.github/dependabot.yml` opens weekly npm updates, with minor and patch bumps grouped into one pull request so review attention goes to majors, and monthly updates for the pinned GitHub Actions.
It also carries `ignore` rules for `@types/node` majors (explained under Local development), ESLint majors, and TypeScript >=6.1; each rule's comment in `dependabot.yml` names the compatibility blocker and the condition for removing it.

## Deploying

Import the repository into Vercel and set the production domain to `cryozen.ai`.
`GITHUB_TOKEN` is optional; see "Environment" for what it does.
The framework preset, build command, and output are all detected automatically.

`.github/workflows/production.yml` runs daily: it fails if the commit production reports at `/version.json` is not main (30 minutes' grace after a merge), or if any link on the live site fails anonymously.
The project's git link must name `cryozenai/cryozen-web`; read it with `vercel api /v9/projects/cryozen-web` and fix it with `vercel git connect https://github.com/cryozenai/cryozen-web`.

### When the Vercel check fails with "Account is blocked"

That status comes from the Vercel team, not from this repository: Vercel refuses to create a deployment at all, so no build log exists for the commit.
Inspect the reason with `vercel api /v2/teams/<team-id>` and read `softBlock.reason` (for example `FAIR_USE_LIMITS_EXCEEDED` with `blockedDueToOverageType`).
Every route here is prerendered and revalidated hourly, so this site is not the source of function CPU usage; the overage comes from another project on the same Hobby team.
Lift the block on the Vercel side (upgrade the team or wait for the fair-use window to reset), then re-run the check; no change to this repository can clear it.
