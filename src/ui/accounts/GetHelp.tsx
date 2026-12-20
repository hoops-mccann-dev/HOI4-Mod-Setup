// "Get help in Discord", shown on a failed or stuck step and on the Ready
// screen. It opens the Discord invite and offers to link Discord, so ChaosX Bot
// already knows where the setup stopped. Signed in, Link Discord starts the
// link; signed out, it opens the account page on hoi4factory.app.
//
// It sits in the middle of a setup (an error, the Ready screen), so every page
// it opens goes to a new tab on the web (the system browser on the desktop):
// replacing the page would throw away the setup the person is asking about.
// Signed out, Link Discord is a plain link to the account page.

import { useState } from "react";
import type { ApiError } from "../../accounts/client";
import { useAccountServices, useAuthState, useMaybeAccountServices } from "./AccountsContext";
import { ACCOUNT_COPY } from "./copy";
import { ACCOUNT_PAGE, DISCORD_INVITE, openInBrowser } from "./openUrl";
import { discordProblem, startDiscordLink } from "./DiscordRow";

export const GET_HELP = {
  button: "Get help in Discord",
  line: "Link your Discord account so ChaosX Bot knows where you got stuck.",
  link: "Link Discord",
} as const;

type Open = (url: string, sameTab?: boolean) => void;

/** The entry for a page that may or may not have the accounts services (a test, or a build with no account server). */
export function GetHelp({ open = openInBrowser, inviteLabel = GET_HELP.button }: { open?: Open; inviteLabel?: string }) {
  return useMaybeAccountServices() ? <GetHelpWithAccount open={open} inviteLabel={inviteLabel} /> : <HelpView open={open} inviteLabel={inviteLabel} signedIn={false} linkedName={null} onLink={async () => null} />;
}

function GetHelpWithAccount({ open, inviteLabel }: { open: Open; inviteLabel: string }) {
  const { controller } = useAccountServices();
  const auth = useAuthState();
  const signedIn = auth.status === "signed-in";
  const linkedName = auth.status === "signed-in" ? auth.account.discord?.username ?? null : null;
  const onLink = () => startDiscordLink(controller.client, (url) => open(url));
  return <HelpView open={open} inviteLabel={inviteLabel} signedIn={signedIn} linkedName={linkedName} onLink={onLink} />;
}

/** A real link that opens in a new tab, through the app's opener so the desktop app uses the system browser. */
function NewTabLink({ href, open, children }: { href: string; open: Open; children: string }) {
  return <a className="button secondary" href={href} target="_blank" rel="noreferrer noopener" onClick={(event) => { event.preventDefault(); open(href); }}>{children}<span className="visually-hidden"> (opens in your browser)</span></a>;
}

function HelpView({ open, inviteLabel, signedIn, linkedName, onLink }: { open: Open; inviteLabel: string; signedIn: boolean; linkedName: string | null; onLink: () => Promise<ApiError | null> }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const link = async () => {
    setProblem(null);
    setBusy(true);
    const error = await onLink();
    setBusy(false);
    if (error) setProblem(discordProblem(error));
  };
  return <div className="discord-help" role="group" aria-label={GET_HELP.button}>
    <div className="button-row discord-help-row">
      <NewTabLink href={DISCORD_INVITE} open={open}>{inviteLabel}</NewTabLink>
      {/* Signed out, Link Discord is the account page, where the person signs in and links. */}
      {!signedIn && <NewTabLink href={ACCOUNT_PAGE} open={open}>{GET_HELP.link}</NewTabLink>}
      {signedIn && linkedName === null && <button type="button" className="button secondary" disabled={busy} onClick={() => void link()}>{busy ? ACCOUNT_COPY.account.discordLinking : GET_HELP.link}</button>}
    </div>
    {linkedName === null ? <p className="muted">{GET_HELP.line}</p> : <p className="muted">{ACCOUNT_COPY.account.discordLinked(linkedName)}</p>}
    {problem && <p className="account-field-error" role="alert">{problem}</p>}
  </div>;
}
