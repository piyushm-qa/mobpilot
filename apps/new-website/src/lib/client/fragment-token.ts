/**
 * Email links carry their one-time token in the URL fragment (`#token=…`), which is never sent to any
 * server. This reads it once and removes it from the address bar and history, so it does not linger
 * in bookmarks, screenshots or a shared screen (client-contract.md:271-275).
 */
const TOKEN = /(?:^|[#&])token=([A-Za-z0-9_-]{20,200})(?:&|$)/;

export function takeFragmentToken(): string | null {
  if (typeof window === "undefined") return null;
  const match = TOKEN.exec(window.location.hash);
  if (window.location.hash) {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  }
  return match ? match[1] : null;
}
