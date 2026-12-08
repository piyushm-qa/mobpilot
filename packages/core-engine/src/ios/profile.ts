import { XMLParser } from 'fast-xml-parser';

/**
 * A provisioning profile (.mobileprovision): an XML property list wrapped in a CMS signature. MobPilot
 * reads it before installing WebDriverAgent to say plainly when the iPhone isn't in it or it has expired.
 */
export interface ProvisioningProfile {
  name: string;
  teamName?: string;
  teamId?: string;
  /** The app ID the profile signs, without the team prefix: "com.company.app" or "*" (wildcard). */
  appId: string;
  /** ISO date. */
  expires?: string;
  /** UDIDs it may be installed on; empty with `allDevices` (enterprise) or for App Store profiles. */
  devices: string[];
  allDevices: boolean;
  /** get-task-allow: a development profile, the kind WebDriverAgent needs. */
  development: boolean;
}

type PlistValue = string | number | boolean | Date | PlistValue[] | { [k: string]: PlistValue };
interface Ordered { [tag: string]: Ordered[] | string | undefined }

const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: true, parseTagValue: false, trimValues: true });

const tag = (o: Ordered): string => Object.keys(o).find((k) => k !== ':@') ?? '';
const text = (o: Ordered): string => {
  const kids = o[tag(o)] as Ordered[] | undefined;
  return String((kids?.[0]?.['#text'] as string | undefined) ?? '');
};

function value(o: Ordered, depth = 0): PlistValue {
  if (depth > 32) throw new Error('Property list nested too deeply');
  const t = tag(o);
  const kids = (o[t] as Ordered[] | undefined) ?? [];
  switch (t) {
    case 'string': case 'data': return text(o);
    case 'integer': case 'real': return Number(text(o));
    case 'true': return true;
    case 'false': return false;
    case 'date': return new Date(text(o));
    case 'array': return kids.map((k) => value(k, depth + 1));
    case 'dict': {
      const out: Record<string, PlistValue> = {};
      for (let i = 0; i + 1 < kids.length; i += 2) {
        // defineProperty: a "__proto__" key stays plain data instead of changing the object's prototype.
        if (tag(kids[i]!) === 'key') Object.defineProperty(out, text(kids[i]!), { value: value(kids[i + 1]!, depth + 1), enumerable: true, writable: true, configurable: true });
      }
      return out;
    }
    default: return '';
  }
}

/** Parses an XML property list; null when there is none. */
export function parseXmlPlist(xml: string): Record<string, PlistValue> | null {
  const doc = parser.parse(xml) as Ordered[];
  const plist = doc.find((o) => tag(o) === 'plist');
  const root = (plist?.['plist'] as Ordered[] | undefined)?.find((o) => tag(o) === 'dict');
  return root ? (value(root) as Record<string, PlistValue>) : null;
}

export function parseProvisioningProfile(data: Buffer): ProvisioningProfile {
  const raw = data.toString('latin1');
  const start = raw.indexOf('<?xml');
  const end = raw.indexOf('</plist>', start);
  if (start < 0 || end < 0) throw new Error('This is not a provisioning profile (.mobileprovision).');
  const p = parseXmlPlist(Buffer.from(raw.slice(start, end + 8), 'latin1').toString('utf8'));
  if (!p) throw new Error('This is not a provisioning profile (.mobileprovision).');
  const ent = (p['Entitlements'] ?? {}) as Record<string, PlistValue>;
  const appIdFull = String(ent['application-identifier'] ?? '');
  const teams = p['TeamIdentifier'];
  const teamId = Array.isArray(teams) ? String(teams[0] ?? '') : undefined;
  const expires = p['ExpirationDate'] instanceof Date && !Number.isNaN(p['ExpirationDate'].getTime()) ? p['ExpirationDate'].toISOString() : undefined;
  return {
    name: String(p['Name'] ?? ''),
    teamName: p['TeamName'] ? String(p['TeamName']) : undefined,
    teamId: teamId || undefined,
    appId: appIdFull.includes('.') ? appIdFull.slice(appIdFull.indexOf('.') + 1) : appIdFull,
    expires,
    devices: Array.isArray(p['ProvisionedDevices']) ? p['ProvisionedDevices'].map(String) : [],
    allDevices: p['ProvisionsAllDevices'] === true,
    development: ent['get-task-allow'] === true,
  };
}

/** Why this profile can't sign WebDriverAgent for this iPhone, or null when it can. */
export function profileProblem(p: ProvisioningProfile, udid: string, now = new Date()): string | null {
  if (p.expires && new Date(p.expires) <= now) return `The profile "${p.name}" expired on ${p.expires.slice(0, 10)}. Ask the developer for a new one.`;
  if (!p.development) return `The profile "${p.name}" is not a development profile. WebDriverAgent needs a development profile (get-task-allow).`;
  if (!p.allDevices && !p.devices.some((d) => d.toLowerCase() === udid.toLowerCase())) {
    return `The profile "${p.name}" does not include this iPhone (UDID ${udid}). Ask the developer to register the UDID and send a new profile.`;
  }
  return null;
}

/**
 * WebDriverAgent's bundle ID under this profile: Appium's default for a "*" profile, the team's
 * prefix plus WebDriverAgentRunner.xctrunner for "com.company.*", else the profile's own app ID.
 */
export function wdaBundleIdFor(p: ProvisioningProfile, fallback: string): string {
  if (!p.appId || p.appId === '*') return fallback;
  if (p.appId.endsWith('.*')) return `${p.appId.slice(0, -1)}WebDriverAgentRunner.xctrunner`;
  return p.appId;
}
