import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Aurora } from "@/components/aurora";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { AGENT_SEARCH, AI_CATALOG_PATH } from "@/lib/agents";
import { site } from "@/lib/site";
import { WEBMCP_SCRIPT_PATH } from "@/lib/webmcp-script";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: `${site.name} - ${site.tagline}`,
    template: `%s - ${site.name}`,
  },
  description: site.description,
  applicationName: site.name,
  keywords: [
    "self-hosted AI",
    "local AI workspace",
    "private AI assistant",
    "Ollama",
    "AI agents",
    "deep research",
    "CryoZen",
  ],
  openGraph: {
    type: "website",
    url: site.url,
    siteName: site.name,
    title: `${site.name} - ${site.tagline}`,
    description: site.description,
  },
  twitter: {
    card: "summary_large_image",
    title: `${site.name} - ${site.tagline}`,
    description: site.description,
  },
  robots: { index: true, follow: true },
  // Search for Agents: where an agent can search the site instead of crawling it.
  other: {
    "agent:instructions": AGENT_SEARCH.instructions,
    "agent:endpoint": AGENT_SEARCH.endpoint,
    "agent:method": AGENT_SEARCH.method,
    "agent:documentation": AGENT_SEARCH.documentation,
  },
};

export const viewport: Viewport = {
  themeColor: "#05080f",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        {/* React hoists this into <head>: where agents look for the AI Catalog. */}
        <link rel="ai-catalog" href={AI_CATALOG_PATH} type="application/json" />
        {/* WebMCP tools, registered before DOMContentLoaded (lib/webmcp-script.ts). */}
        <script src={WEBMCP_SCRIPT_PATH} defer />
        <Aurora />
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
