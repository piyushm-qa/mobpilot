/**
 * Scanning helpers shared by the APK and IPA audits: text collection, endpoint classification, secret rules,
 * API routes, and the severity sort/counts every audit ends with.
 */
import type { AuditEndpoint, AuditFinding, AuditSecret, AuditSeverity, BuildAudit } from '@mobpilot/shared';
import { NON_PROD, NOISE_HOSTS, SDKS, SECRET_RULES } from './catalog';

/** Total characters of code strings and text files fed to the endpoint/secret scan. */
export const MAX_TEXT_SCAN = 40 * 1024 * 1024;
const SDK_HOSTS = ['googleapis.com', 'google.com', 'gstatic.com', 'android.com', 'googleusercontent.com', 'doubleclick.net', 'googlesyndication.com',
  'google-analytics.com', 'googletagmanager.com', 'youtube.com', 'gvt1.com', 'crashlytics.com', 'firebaseapp.com', 'app-measurement.com', 'facebook.net', 'fbcdn.net', 'instagram.com'];
/** Package-name / bundle-ID words too generic to mark a host as the app's own backend. */
const GENERIC_ID_WORDS = ['android', 'mobile', 'apps', 'application', 'debug', 'release', 'prod'];
const API_PATH = /^\/?(?:api|v[1-9]|rest|graphql|auth|oauth2?|users?|accounts?)(?:\/[\w{}.:-]+)+\/?$/i;
const URL_RE = /\b(https?|wss?):\/\/([a-zA-Z0-9][a-zA-Z0-9.-]*[a-zA-Z0-9])(:\d{2,5})?(\/[^\s"'<>\\^`|\x00-\x1f\x7f-\xff]*)?/g;
const SEV_ORDER: Record<AuditSeverity, number> = { blocker: 0, high: 1, medium: 2, low: 3, info: 4 };

/** Masks a credential: first and last characters only. */
export const mask = (s: string): string => (s.length <= 12 ? `${s.slice(0, 3)}…` : `${s.slice(0, 6)}…${s.slice(-4)}`);

export interface TextSource { file: string; text: string }

/** Collects text for the endpoint and secret scan; takes nothing more once MAX_TEXT_SCAN characters are in. */
export class TextCollector {
  readonly texts: TextSource[] = [];
  private scanned = 0;

  add(file: string, text: string): void {
    if (this.scanned > MAX_TEXT_SCAN) return;
    this.scanned += text.length;
    this.texts.push({ file, text });
  }

  get full(): boolean {
    return this.scanned > MAX_TEXT_SCAN;
  }
}

/** Words of a package name / bundle ID that, found in a host, mark it as the app's own backend. */
export function ownTokens(id: string, extraGeneric: string[] = []): string[] {
  return id.split('.').filter((t) => t.length >= 4 && !GENERIC_ID_WORDS.includes(t) && !extraGeneric.includes(t));
}

export interface ScanOptions {
  ownTokens: string[];
  /** Platform-specific hosts (or host + path prefixes) that are documentation, not endpoints. */
  extraNoise?: string[];
  /** Platform-specific vendor hosts, so they are not mistaken for the app's backend. */
  extraVendors?: { host: string; owner: string }[];
}

/**
 * All matches of a global regex, in order. V8 throws a RangeError when a quantifier runs over millions of
 * characters in one go; the matches found until then are kept and `stopped` says the rest was not searched.
 */
function matchesOf(re: RegExp, text: string): { list: RegExpMatchArray[]; stopped: boolean } {
  const list: RegExpMatchArray[] = [];
  try {
    for (const m of text.matchAll(re)) list.push(m);
    return { list, stopped: false };
  } catch (e) {
    if (e instanceof RangeError) return { list, stopped: true };
    throw e;
  }
}

/**
 * Finds endpoints (classified first-party / non-production / third-party / sdk) and credentials in the collected text.
 * `incomplete` lists the files whose scan stopped early (see matchesOf); an untouched build never has any.
 */
export function scanEndpointsAndSecrets(texts: TextSource[], opts: ScanOptions): { endpoints: AuditEndpoint[]; secrets: AuditSecret[]; incomplete: string[] } {
  const noise = opts.extraNoise?.length ? [...NOISE_HOSTS, ...opts.extraNoise] : NOISE_HOSTS;
  const sdkHostOwner = (host: string): string | undefined => {
    for (const r of SDKS) if (r.hosts?.some((h) => host === h || host.endsWith(`.${h}`))) return r.name;
    if (SDK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return host.includes('facebook') || host.includes('fbcdn') || host.includes('instagram') ? 'Meta' : 'Google';
    for (const v of opts.extraVendors ?? []) if (host === v.host || host.endsWith(`.${v.host}`)) return v.owner;
    return undefined;
  };
  const hostMap = new Map<string, AuditEndpoint>();
  const secrets: AuditSecret[] = [];
  const seenSecrets = new Set<string>();
  const incomplete: string[] = [];
  for (const src of texts) {
    const urls = matchesOf(URL_RE, src.text);
    let stopped = urls.stopped;
    for (const m of urls.list) {
      const host = m[2]!.toLowerCase();
      if (!host.includes('.') && host !== 'localhost') continue;
      if (/\.(png|jpe?g|gif|svg|webp|xml|html?|js|css|json|txt|java|kt|dart|so)$/.test(host)) continue;
      if (noise.some((h) => host === h || host.endsWith(`.${h}`) || `${host}${m[4] ?? ''}`.startsWith(h))) continue;
      const url = `${m[1]}://${host}${m[3] ?? ''}${(m[4] ?? '').slice(0, 160)}`;
      let ep = hostMap.get(host);
      if (!ep) {
        const owner = sdkHostOwner(host);
        const labels = host.split('.');
        const kind: AuditEndpoint['kind'] = NON_PROD.test(host) || labels.some((l) => NON_PROD.test(l)) ? 'non-production'
          : owner ? 'sdk' : opts.ownTokens.some((t) => host.includes(t)) ? 'first-party' : 'third-party';
        ep = { host, schemes: [], kind, owner, urls: [] };
        hostMap.set(host, ep);
      }
      if (!ep.schemes.includes(m[1]!)) ep.schemes.push(m[1]!);
      if (ep.urls.length < 12 && !ep.urls.includes(url)) ep.urls.push(url);
    }
    for (const rule of SECRET_RULES) {
      const found = matchesOf(rule.re, src.text);
      stopped ||= found.stopped;
      for (const m of found.list) {
        const value = m[0];
        const key = `${rule.kind}:${value}`;
        if (seenSecrets.has(key) || secrets.length >= 60) continue;
        seenSecrets.add(key);
        secrets.push({ kind: rule.kind, value: mask(value), file: src.file, severity: rule.severity, note: rule.note });
      }
    }
    if (stopped && !incomplete.includes(src.file)) incomplete.push(src.file);
  }
  const kindOrder = { 'first-party': 0, 'non-production': 1, 'third-party': 2, sdk: 3 };
  const endpoints = [...hostMap.values()].sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || a.host.localeCompare(b.host)).slice(0, 250);
  return { endpoints, secrets, incomplete };
}

/** Says which files the credential and endpoint scan could not search to the end. */
export function incompleteScanFinding(files: string[], id: string): AuditFinding | undefined {
  if (!files.length) return undefined;
  return { id, area: 'security', severity: 'info', title: `The credential and endpoint scan stopped early in ${files.length} ${files.length === 1 ? 'file' : 'files'}`, affects: files.slice(0, 10), detail: 'These files contain an unbroken run of millions of characters, which the scan cannot search to the end. Endpoints and credentials after that point are not in this report.', recommendation: 'Check these files by hand for keys and server addresses.' };
}

/** Relative API routes (e.g. Retrofit / URLSession paths) among code strings. */
export function findApiPaths(strings: string[]): string[] {
  return [...new Set(strings.filter((s) => s.length < 120 && API_PATH.test(s)))].sort().slice(0, 200);
}

/** One finding per kind of credential found (ids: `${idPrefix}.<kind>`). */
export function secretFindings(secrets: AuditSecret[], build: 'APK' | 'IPA', restrictGoogleKey: string, idPrefix = 'sec.secret'): AuditFinding[] {
  const byKind = new Map<string, AuditSecret[]>();
  for (const s of secrets) byKind.set(s.kind, [...(byKind.get(s.kind) ?? []), s]);
  const out: AuditFinding[] = [];
  for (const [kind, list] of byKind) {
    const first = list[0]!;
    out.push({ id: `${idPrefix}.${kind}`, area: 'security', severity: first.severity, title: `${kind}${list.length > 1 ? ` ×${list.length}` : ''} found in the build`, affects: list.slice(0, 10).map((s) => `${s.value} (${s.file})`), detail: `${first.note} Anything inside an ${build} can be extracted with free tools.`, recommendation: first.severity === 'low' ? restrictGoogleKey : 'Rotate it, move it to the backend, and remove it from the app.' });
  }
  return out;
}

/** Development / staging hosts compiled into the build. */
export function nonProdFinding(endpoints: AuditEndpoint[], id = 'sec.non-prod'): AuditFinding | undefined {
  const nonProd = endpoints.filter((e) => e.kind === 'non-production');
  if (!nonProd.length) return undefined;
  return { id, area: 'quality', severity: 'medium', title: 'Development / staging endpoints inside the build', affects: nonProd.map((e) => e.host).slice(0, 20), detail: 'Hosts that look like dev, staging, QA, localhost or private IPs are compiled into the app.', recommendation: 'Confirm which backend this build talks to; strip test endpoints from release builds.', clarify: `Which environment should this build use? I found: ${nonProd.slice(0, 5).map((e) => e.host).join(', ')}.` };
}

/** Sorts findings by severity (in place) and counts them, the same way for every platform. */
export function sortAndCount(findings: AuditFinding[]): BuildAudit['counts'] {
  findings.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  const counts = { blocker: 0, high: 0, medium: 0, low: 0, info: 0, clarify: 0 };
  for (const f of findings) { counts[f.severity]++; if (f.clarify) counts.clarify++; }
  return counts;
}
