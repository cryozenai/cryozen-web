import type { Metadata } from "next";
import { Container, primaryButton, secondaryButton } from "@/components/ui";
import { authorize, OAuthUnavailableError } from "@/lib/oauth";

/*
 * The OAuth authorization endpoint (lib/oauth.ts). cryozen.ai has no accounts,
 * so there is nothing to sign in to and nothing of the visitor's to share: the
 * page exists so a person sees which application is asking and where they are
 * being sent before they go, since any client may register any redirect URI.
 * Every way back to the client, including an error, is a plain link the person
 * follows, so cryozen.ai never sends anyone to a redirect URI on its own.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Authorize an application",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function AuthorizePage({ searchParams }: PageProps<"/oauth/authorize">) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
  }

  let outcome: Awaited<ReturnType<typeof authorize>>;
  try {
    outcome = await authorize(params);
  } catch (error) {
    if (!(error instanceof OAuthUnavailableError)) throw error;
    outcome = { kind: "error", message: "Authorization is temporarily unavailable. Try again later." };
  }
  return (
    <Container className="flex flex-col items-center py-24 text-center sm:py-32">
      <p className="font-mono text-sm tracking-[0.2em] text-primary uppercase">Authorize</p>
      {outcome.kind === "error" ? (
        <>
          <h1 className="text-flame mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">This request cannot continue.</h1>
          <p className="mt-5 max-w-md text-base/7 text-muted text-pretty">{outcome.message}</p>
        </>
      ) : outcome.kind === "redirect-error" ? (
        <>
          <h1 className="text-flame mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">This request cannot continue.</h1>
          <p className="mt-5 max-w-md text-base/7 text-muted text-pretty">{outcome.description}</p>
          <p className="mt-4 max-w-lg text-sm/6 text-muted">
            Returning sends you, with this error, to{" "}
            <span className="font-mono text-ink break-all">{outcome.redirectHost}</span>. Only return if you started this
            from that application.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <a href={outcome.returnUrl} className={`inline-flex gap-2 px-5 py-3 ${secondaryButton}`}>
              Return to {outcome.redirectHost}
            </a>
          </div>
        </>
      ) : (
        <>
          <h1 className="text-flame mt-6 max-w-2xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
            {outcome.client.clientName} wants to read cryozen.ai.
          </h1>
          <p className="mt-5 max-w-lg text-base/7 text-muted text-pretty">
            It is asking for read access to the public CryoZen documentation and product pages, the same pages anyone
            can open. cryozen.ai has no accounts, so nothing about you is shared.
          </p>
          <p className="mt-4 max-w-lg text-sm/6 text-muted">
            Continuing sends you to <span className="font-mono text-ink break-all">{outcome.redirectHost}</span>. Only
            continue if you started this from that application.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <a href={outcome.continueUrl} className={`inline-flex gap-2 px-5 py-3 ${primaryButton}`}>
              Continue
            </a>
            <a href={outcome.cancelUrl} className={`inline-flex gap-2 px-5 py-3 ${secondaryButton}`}>
              Cancel
            </a>
          </div>
        </>
      )}
    </Container>
  );
}
