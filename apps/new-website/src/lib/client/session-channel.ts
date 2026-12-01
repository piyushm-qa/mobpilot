/**
 * Tells the site's other open tabs that this browser signed out, so they leave the signed-in pages
 * too (design-patterns.md:83). Only the event crosses the channel, never a token.
 */
const CHANNEL = "mobpilot-session";
const SIGNED_OUT = "signed-out";

export function announceSignOut(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(SIGNED_OUT);
  channel.close();
}

export function onSignOutElsewhere(handler: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event) => {
    if (event.data === SIGNED_OUT) handler();
  };
  return () => channel.close();
}
