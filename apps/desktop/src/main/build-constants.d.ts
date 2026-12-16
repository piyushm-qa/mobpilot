/** Set when the app is built (electron.vite.config.ts), from MOBPILOT_SERVER_URL and MOBPILOT_PERMIT_KEYS. */
declare const __MOBPILOT_SERVER_URL__: string;
/** Base64 SPKI Ed25519 public keys, separated by commas: the permit must be signed with one of them. */
declare const __MOBPILOT_PERMIT_KEYS__: string;
/** Base64 SPKI Ed25519 public keys, separated by commas: an update must be signed with one of them (scripts/release-key.mjs). */
declare const __MOBPILOT_RELEASE_KEYS__: string;
