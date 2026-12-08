/**
 * Static audit of an iOS build (IPA): Info.plist, the embedded provisioning profile, the main executable's
 * Mach-O headers, code-signature entitlements and strings, the privacy manifest and the bundled frameworks.
 * The IPA is untrusted: every read from the archive is size-capped, nothing from it is executed or written.
 */
import type { AuditFinding, AuditPermission, AuditSdk, IosBuildInfo, IosDistribution } from '@mobpilot/shared';
import type { AuditResult } from './audit';
import { IOS_NOISE_HOSTS, IOS_PROTECTED_FRAMEWORKS, IOS_SDKS, IOS_USAGE, IOS_VENDOR_HOSTS, PERMISSIONS, SDKS, type IosSdkRule } from './catalog';
import { printableStrings, readMachO } from './macho';
import { decodeText, dict, extractEmbeddedPlist, isDict, parseBplist, parsePlist, parseXmlPlist, plistStrings, str, strings, yes, type PlistDict } from './plist';
import { POLICY, RULES_AS_OF } from './policies';
import { MAX_TEXT_SCAN, TextCollector, findApiPaths, incompleteScanFinding, nonProdFinding, ownTokens, scanEndpointsAndSecrets, secretFindings, sortAndCount } from './scan';
import { Zip } from './zip';

export interface IpaInput {
  /** File name, used in messages. */
  name: string;
  data: Buffer;
  /** Audit time for the provisioning-profile expiry check (defaults to now). */
  now?: Date;
}

const MAX_PLIST = 8 * 1024 * 1024;
const MAX_PROFILE = 2 * 1024 * 1024;
const MAX_BINARY = 300 * 1024 * 1024;
const MAX_TEXT_FILE = 15 * 1024 * 1024;
/** Everything inflated from one IPA, so a zip bomb cannot keep the audit busy. */
const MAX_TOTAL_READ = 1024 * 1024 * 1024;
const MAX_LIST = 1000;
const EXPIRY_WARNING_DAYS = 30;
const OLD_IOS = 15;
/** Since 28 Apr 2026 App Store Connect only accepts builds made with Xcode 26 and the iOS 26 SDK. */
const STORE_XCODE = 26;
const DAY = 24 * 60 * 60 * 1000;
const DEVICE_FAMILY: Record<number, IosBuildInfo['deviceFamily'][number]> = { 1: 'iPhone', 2: 'iPad', 3: 'TV', 4: 'Watch', 7: 'Vision' };
const TEXT_FILE = /\.(plist|json|js|jsbundle|strings|html?|txt|xml|cfg|conf|env|properties|ya?ml|xcconfig)$/i;
const LOGIN_SDKS = ['google-signin-ios', 'facebook-login', 'auth0', 'msal'];
const GOOGLE_KEY_NOTE = 'Normal for Firebase/Maps, but make sure it is restricted to this bundle ID in Google Cloud.';

const affects = (xs: string[], max = 25): { affects?: string[] } => (xs.length ? { affects: xs.slice(0, max) } : {});
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const quote = (s: string) => `"${s.length > 60 ? `${s.slice(0, 57)}…` : s}"`;

export function auditIpa(input: IpaInput): AuditResult {
  const now = input.now ?? new Date();
  let zip: Zip;
  try { zip = new Zip(input.data); } catch { throw new Error(`${input.name} is not a ZIP/IPA file (end of central directory not found).`); }

  // ─── Bundle layout ───────────────────────────────────────────────────────
  const names = zip.names();
  const appDir = findAppDir(zip);
  if (!appDir) {
    if (zip.entries.size === 0 && hasZip64Locator(input.data)) throw new Error('This IPA uses ZIP64 (over 4 GB or 65,535 files), which the build audit cannot read yet.');
    throw new Error('No Payload/*.app found — is this an IPA?');
  }
  const appLabel = appDir.slice(0, -1);
  const files = names.filter((n) => n.startsWith(appDir) && n.length > appDir.length && !n.endsWith('/')).map((n) => n.slice(appDir.length));
  const fileSet = new Set(files);
  let budget = MAX_TOTAL_READ;
  const read = (rel: string, max: number): Buffer | undefined => {
    const e = zip.entries.get(appDir + rel);
    if (!e || e.size > max || budget <= 0) return undefined;
    const buf = zip.read(appDir + rel, Math.min(max, budget));
    if (buf) budget -= buf.length;
    return buf;
  };

  const frameworks = new Set<string>();
  const dylibFiles = new Set<string>();
  const bundles = new Set<string>();
  for (const f of files) {
    let m = /^Frameworks\/([^/]+)\.framework\//.exec(f);
    if (m) frameworks.add(m[1]!);
    m = /^Frameworks\/([^/]+\.dylib)$/.exec(f);
    if (m) dylibFiles.add(m[1]!);
    m = /(?:^|\/)([^/]+)\.bundle\//.exec(f);
    if (m) bundles.add(m[1]!);
  }

  // ─── Info.plist ──────────────────────────────────────────────────────────
  const infoBuf = read('Info.plist', MAX_PLIST);
  if (!infoBuf) throw new Error(`No readable Info.plist in ${appLabel} — is this an IPA?`);
  let info: PlistDict;
  try {
    const v = parsePlist(infoBuf);
    if (!isDict(v)) throw new Error('it is not a dictionary');
    info = v;
  } catch (e) {
    throw new Error(`Info.plist in ${appLabel} could not be read: ${(e as Error).message}`);
  }
  const bundleId = str(info.CFBundleIdentifier) ?? '';
  const version = str(info.CFBundleShortVersionString);
  const build = str(info.CFBundleVersion);
  const minimumOS = str(info.MinimumOSVersion);
  const displayName = str(info.CFBundleDisplayName) ?? str(info.CFBundleName);
  const familyRaw = info.UIDeviceFamily;
  const familyList = Array.isArray(familyRaw) ? familyRaw : familyRaw === undefined ? [] : [familyRaw];
  const deviceFamily = [...new Set(familyList.map((n) => DEVICE_FAMILY[typeof n === 'number' ? n : Number(str(n))]).filter((x): x is IosBuildInfo['deviceFamily'][number] => !!x))];

  const atsDict = dict(info.NSAppTransportSecurity);
  const exceptions = dict(atsDict?.NSExceptionDomains);
  const insecureDomains: string[] = [];
  const insecureNotes: string[] = [];
  for (const domain of Object.keys(exceptions ?? {}).slice(0, MAX_LIST)) {
    const cfg = dict(exceptions![domain]);
    if (!cfg) continue;
    const http = yes(cfg.NSExceptionAllowsInsecureHTTPLoads) || yes(cfg.NSTemporaryExceptionAllowsInsecureHTTPLoads);
    const tls = (str(cfg.NSExceptionMinimumTLSVersion) ?? str(cfg.NSTemporaryExceptionMinimumTLSVersion))?.trim();
    const weakTls = tls !== undefined && /^TLSv1(\.[01])?$/i.test(tls);
    if (!http && !weakTls) continue;
    insecureDomains.push(domain);
    insecureNotes.push(`${domain}${yes(cfg.NSIncludesSubdomains) ? ' (+ subdomains)' : ''}: ${[http ? 'plain HTTP' : '', weakTls ? tls : ''].filter(Boolean).join(', ')}`);
  }
  const ats: IosBuildInfo['ats'] = {
    arbitraryLoads: yes(atsDict?.NSAllowsArbitraryLoads),
    arbitraryLoadsInWebContent: yes(atsDict?.NSAllowsArbitraryLoadsInWebContent),
    localNetworking: yes(atsDict?.NSAllowsLocalNetworking),
    insecureDomains,
    pinnedDomains: Object.keys(dict(atsDict?.NSPinnedDomains) ?? {}).slice(0, MAX_LIST),
  };
  // iOS 10+ ignores NSAllowsArbitraryLoads when any of the narrower global ATS keys is present.
  const arbitraryIgnored = ats.arbitraryLoads && !!atsDict && ['NSAllowsArbitraryLoadsInWebContent', 'NSAllowsArbitraryLoadsForMedia', 'NSAllowsLocalNetworking'].some((k) => k in atsDict);

  const urlTypes = Array.isArray(info.CFBundleURLTypes) ? info.CFBundleURLTypes : [];
  const urlSchemes = [...new Set(urlTypes.flatMap((t) => strings(dict(t)?.CFBundleURLSchemes)))].slice(0, MAX_LIST);
  const usageDescriptions: Record<string, string> = {};
  for (const k of Object.keys(info)) {
    const v = info[k];
    if (/UsageDescription$/.test(k) && typeof v === 'string') usageDescriptions[k] = v;
  }
  const backgroundModes = strings(info.UIBackgroundModes).slice(0, MAX_LIST);
  const fileSharing = yes(info.UIFileSharingEnabled);
  const privacyManifest = fileSet.has('PrivacyInfo.xcprivacy');

  // ─── Provisioning profile, executable, entitlements ──────────────────────
  const hasProfileFile = fileSet.has('embedded.mobileprovision');
  let profileDict: PlistDict | undefined;
  const profileBuf = hasProfileFile ? read('embedded.mobileprovision', MAX_PROFILE) : undefined;
  if (profileBuf) { try { profileDict = dict(extractEmbeddedPlist(profileBuf)); } catch { /* unreadable profile */ } }

  const exeName = str(info.CFBundleExecutable) ?? appLabel.slice(appLabel.lastIndexOf('/') + 1).replace(/\.app$/, '');
  const exe = exeName ? read(exeName, MAX_BINARY) : undefined;
  const macho = exe ? readMachO(exe) : null;
  let signedEntitlements: PlistDict | undefined;
  if (macho?.entitlements) { try { signedEntitlements = dict(parseXmlPlist(macho.entitlements)); } catch { /* unreadable */ } }
  const entitlements: PlistDict = signedEntitlements ?? dict(profileDict?.Entitlements) ?? (Object.create(null) as PlistDict);
  const getTaskAllow = yes(entitlements['get-task-allow']);
  const encrypted = macho ? macho.encrypted : null;
  const devices = strings(profileDict?.ProvisionedDevices);
  const distribution: IosDistribution = getTaskAllow ? 'development'
    : profileDict && yes(profileDict.ProvisionsAllDevices) ? 'enterprise'
    : profileDict && devices.length ? 'ad-hoc'
    // No profile, an encrypted binary, or a profile without devices (an App Store distribution profile).
    : !hasProfileFile || encrypted === true || profileDict ? 'app-store'
    : 'unknown';
  const expires = profileDict?.ExpirationDate instanceof Date && !Number.isNaN(profileDict.ExpirationDate.getTime()) ? profileDict.ExpirationDate : undefined;
  const profile: IosBuildInfo['profile'] = profileDict ? {
    name: str(profileDict.Name) ?? '(unnamed profile)',
    ...(str(profileDict.TeamName) ? { teamName: str(profileDict.TeamName) } : {}),
    ...(strings(profileDict.TeamIdentifier)[0] ? { teamId: strings(profileDict.TeamIdentifier)[0] } : {}),
    ...(expires ? { expires: expires.toISOString() } : {}),
    devices: devices.slice(0, MAX_LIST),
  } : undefined;
  const entitlementKeys = Object.keys(entitlements).sort();
  const pushEnvironment = str(entitlements['aps-environment']);
  const associatedDomains = strings(entitlements['com.apple.developer.associated-domains']).filter((d) => d !== '*').slice(0, MAX_LIST);

  // ─── Code strings and bundle text (for endpoints and credentials) ────────
  const collector = new TextCollector();
  let exeStrings: string[] = [];
  if (exe && macho?.encrypted === false) {
    exeStrings = printableStrings(exe, macho.stringRanges, 6, MAX_TEXT_SCAN);
    collector.add(exeName, exeStrings.join('\n'));
  }
  if (frameworks.has('App')) {
    // Flutter's Dart code (AOT snapshot): string literals are plain bytes, as in Android's libapp.so.
    const dart = read('Frameworks/App.framework/App', MAX_BINARY);
    if (dart && readMachO(dart)?.encrypted === false) collector.add('Frameworks/App.framework/App', printableStrings(dart, undefined, 6, MAX_TEXT_SCAN).join('\n'));
  }
  for (const f of files) {
    if (collector.full) break;
    if (!TEXT_FILE.test(f) || /^(?:_CodeSignature|SC_Info)\//.test(f)) continue;
    const buf = f === 'Info.plist' ? infoBuf : read(f, MAX_TEXT_FILE);
    const text = buf ? bundleText(f, buf) : undefined;
    if (text) collector.add(f, text);
  }
  const scan = scanEndpointsAndSecrets(collector.texts, { ownTokens: ownTokens(bundleId, ['ios', 'iphone', 'ipad']), extraNoise: IOS_NOISE_HOSTS, extraVendors: IOS_VENDOR_HOSTS });
  const endpoints = scan.endpoints;
  const secrets = scan.secrets.map((s) => (s.kind === 'Google API key' ? { ...s, note: GOOGLE_KEY_NOTE } : s));
  const apiPaths = findApiPaths(exeStrings);

  // ─── Framework & SDKs ────────────────────────────────────────────────────
  const linked = macho?.dylibs ?? [];
  const linkedFrameworks = new Set(linked.map(linkedFramework).filter((x): x is string => !!x));
  const classNames = new Set(exeStrings);
  const bundleHas = (f: string) => [...bundles].some((b) => b === f || b.startsWith(`${f}_`) || b.endsWith(`_${f}`) || b === `${f}Resources`);
  const present = (f: string) => frameworks.has(f) || linkedFrameworks.has(f) || bundleHas(f);
  const fw = (f: string) => frameworks.has(f) || linkedFrameworks.has(f);

  const flutter = fw('Flutter') || frameworks.has('App');
  const reactNative = fileSet.has('main.jsbundle') || fw('hermes') || fw('hermesvm') || fw('React');
  const expo = fw('ExpoModulesCore') || fw('EXUpdates') || fileSet.has('Expo.plist') || bundleHas('EXConstants');
  const unity = fw('UnityFramework');
  const xamarin = files.some((f) => /(?:^|\/)(?:Xamarin\.iOS|Microsoft\.iOS|Microsoft\.Maui(?:\.\w+)*)\.dll$/i.test(f)) || fw('Mono') || [...dylibFiles].some((d) => /^lib(?:mono|xamarin)/i.test(d));
  const capacitor = fw('Capacitor') || fileSet.has('capacitor.config.json') || fileSet.has('public/index.html');
  const cordova = fw('Cordova') || fileSet.has('www/cordova.js') || fileSet.has('www/index.html');
  const swift = [...dylibFiles].some((d) => d.startsWith('libswift')) || linked.some((d) => /\/libswift\w*\.dylib$/.test(d));
  const framework = flutter ? 'Flutter'
    : reactNative ? (expo ? 'React Native (Expo)' : 'React Native')
    : unity ? 'Unity'
    : xamarin ? 'Xamarin / .NET MAUI'
    : capacitor ? 'Capacitor (web view)'
    : cordova ? 'Cordova (web view)'
    : swift ? 'Native (Swift)' : macho ? 'Native (Objective-C)' : 'Native (Swift/Objective-C)';

  const sdkRules = new Map(SDKS.map((r) => [r.id, r]));
  const sdks: AuditSdk[] = [];
  const addSdk = (id: string, own?: IosSdkRule) => {
    if (sdks.some((s) => s.id === id)) return;
    const base = sdkRules.get(id);
    const name = base?.name ?? own?.name;
    const category = base?.category ?? own?.category;
    if (!name || !category) return;
    sdks.push({ id, name, category, collects: base?.collects ?? own?.collects, note: base?.note ?? own?.note });
  };
  if (flutter) addSdk('flutter');
  if (reactNative) addSdk('react-native');
  if (expo) addSdk('expo');
  if (unity) addSdk('unity');
  if (xamarin) addSdk('xamarin');
  if (capacitor) addSdk('capacitor');
  if (cordova) addSdk('cordova');
  for (const rule of IOS_SDKS) if (rule.frameworks.some(present) || rule.classes?.some((c) => classNames.has(c))) addSdk(rule.id, rule);
  const has = (id: string) => sdks.some((s) => s.id === id);

  // ─── Permissions (purpose strings) ───────────────────────────────────────
  const missing = IOS_PROTECTED_FRAMEWORKS.filter((p) => linkedFrameworks.has(p.framework) && !p.keys.some((k) => (usageDescriptions[k] ?? '').trim()));
  const permissions: AuditPermission[] = Object.entries(usageDescriptions).map(([key, text]) => {
    const meta = usageMeta(key);
    const issue = usageIssue(text);
    return { name: key, label: meta.label, protection: meta.protection, purpose: text, status: issue ? 'review' : 'ok', note: issue };
  });
  for (const p of missing) {
    const key = p.keys[0]!;
    if (usageDescriptions[key] !== undefined || permissions.some((x) => x.name === key)) continue;
    const meta = usageMeta(key);
    permissions.push({ name: key, label: meta.label, protection: meta.protection, purpose: '', status: 'review', note: `Missing from Info.plist, but the app links ${p.framework}.framework.` });
  }

  // ─── Findings ────────────────────────────────────────────────────────────
  const findings: AuditFinding[] = [];
  const add = (f: AuditFinding) => findings.push(f);
  const httpHosts = endpoints.filter((e) => e.schemes.includes('http') && e.kind !== 'sdk').map((e) => e.host);

  // Build and signing
  if (getTaskAllow) add({ id: 'ios.build.development', area: 'quality', severity: 'info', title: 'Development build (get-task-allow)', affects: ['get-task-allow = true'], detail: 'Signed for development: a debugger can attach to it and it installs only on the devices in its profile. Fine for testing, but it must not be submitted: App Store Connect only takes distribution-signed builds.', recommendation: 'Before release, test the distribution build (ad-hoc or TestFlight) as well.', policy: [POLICY.appleDistribution] });
  if (profile && expires) {
    const days = Math.floor((expires.getTime() - now.getTime()) / DAY);
    const date = expires.toISOString().slice(0, 10);
    if (expires.getTime() <= now.getTime()) add({ id: 'ios.profile.expired', area: 'quality', severity: 'blocker', title: `Provisioning profile expired on ${date}`, affects: [profile.name], detail: 'iOS refuses to launch an app whose provisioning profile has expired, so this build cannot be tested on devices.', recommendation: 'Re-sign the build with a current profile, or make a new build.', policy: [POLICY.appleDistribution] });
    else if (days < EXPIRY_WARNING_DAYS) add({ id: 'ios.profile.expiring', area: 'quality', severity: 'medium', title: `Provisioning profile expires in ${days} ${plural(days, 'day', 'days')} (${date})`, affects: [profile.name], detail: 'After that date the app stops opening on test devices, in the middle of a test cycle if it runs long.', recommendation: 'Renew the profile and re-sign before the test cycle ends.', policy: [POLICY.appleDistribution] });
  }
  if (pushEnvironment === 'development') add({ id: 'ios.push.sandbox', area: 'quality', severity: distribution === 'development' ? 'info' : 'low', title: 'Push notifications use the APNs sandbox (aps-environment = development)', affects: ['aps-environment = development'], detail: `This build only receives pushes sent through Apple's development (sandbox) push service; pushes sent to production tokens will not arrive.${distribution === 'development' ? ' Expected for a development build.' : ` Unexpected for this ${distribution} build.`}`, recommendation: 'Test push with a sandbox device token on this build, and test again on a production-signed build (ad-hoc or TestFlight).', policy: [POLICY.appleApsEnvironment] });
  if (encrypted === true) add({ id: 'ios.binary.encrypted', area: 'quality', severity: 'info', title: 'Encrypted binary: the app code was not scanned', affects: [exeName], detail: 'The executable is encrypted by the App Store (FairPlay), so its strings cannot be read. Endpoints, API routes and credentials inside the code are not in this report; only Info.plist, entitlements, linked frameworks and the files in the bundle were checked.', recommendation: 'For a full audit, upload a development or ad-hoc IPA exported from Xcode.' });
  else if (!macho) add({ id: 'ios.binary.unreadable', area: 'quality', severity: 'info', title: 'The main executable could not be read', affects: [exeName || '(no CFBundleExecutable)'], detail: 'The executable named by CFBundleExecutable is missing, too large or not a Mach-O binary, so code strings, linked frameworks and signed entitlements were not checked.', recommendation: 'Check the IPA was exported completely from Xcode, then audit it again.' });

  // App Store requirements
  const xcodeRaw = str(info.DTXcode);
  const xcode = xcodeRaw && /^\d{3,4}$/.test(xcodeRaw) ? Math.floor(Number(xcodeRaw) / 100) : undefined;
  const sdkName = str(info.DTSDKName);
  // DTSDKName is short ("iphoneos26.1"); the length cap keeps this unanchored regex from backtracking on hostile values.
  const sdkMajor = sdkName && sdkName.length <= 64 ? Number(/(\d+)(?:\.\d+)*$/.exec(sdkName)?.[1]) : NaN;
  if ((xcode !== undefined && xcode < STORE_XCODE) || sdkMajor < STORE_XCODE) add({ id: 'ios.sdk.outdated', area: 'apple', severity: 'high', title: `Built with ${xcode !== undefined ? `Xcode ${xcode}` : 'an older Xcode'}: App Store uploads need Xcode ${STORE_XCODE}`, affects: [...(xcodeRaw ? [`DTXcode = ${xcodeRaw}`] : []), ...(sdkName ? [`DTSDKName = ${sdkName}`] : [])], detail: `Since 28 Apr 2026, App Store Connect (TestFlight included) only accepts builds made with Xcode ${STORE_XCODE} and the iOS ${STORE_XCODE} SDK or later. This build is fine for testing but cannot be uploaded.`, recommendation: `Build the release with Xcode ${STORE_XCODE} or later, then re-test it: the new SDK changes some behaviour.`, policy: [POLICY.appleRequirements] });
  if (!privacyManifest) add({ id: 'ios.privacy-manifest.missing', area: 'apple', severity: 'high', title: 'No privacy manifest (PrivacyInfo.xcprivacy) in the app', detail: 'Since 1 May 2024, App Store Connect does not accept apps that use required-reason APIs without declaring the reasons in a privacy manifest. Most apps use at least one of them: UserDefaults, file timestamps, system boot time and disk space are on the list.', recommendation: 'Add PrivacyInfo.xcprivacy to the app target with the required-reason API declarations (and any tracking domains and collected data), and use SDK versions that ship their own privacy manifests.', policy: [POLICY.applePrivacyManifest, POLICY.appleRequiredReasonApi] });
  const missingKeys = new Set(missing.flatMap((p) => p.keys));
  const weak = permissions.filter((p) => p.status === 'review' && usageDescriptions[p.name] !== undefined && !(missingKeys.has(p.name) && !usageDescriptions[p.name]!.trim()));
  if (weak.length) add({ id: 'ios.usage.weak', area: 'apple', severity: 'medium', title: `${weak.length} permission ${plural(weak.length, 'text needs', 'texts need')} rewriting`, affects: weak.map((p) => `${p.name}: ${quote(p.purpose)}`), detail: 'iOS shows these purpose strings in the permission pop-up. App Review rejects texts that are empty, vague or placeholders (Guideline 5.1.1): each must say what the app does with the data, for example "Scan the barcode on a receipt to add it to your expenses."', recommendation: 'Rewrite them as specific, user-facing reasons, then check each permission pop-up on a device.', policy: [POLICY.appleDataCollection, POLICY.appleProtectedResources] });
  if (missing.length) {
    const labels = [...new Set(missing.map((p) => usageMeta(p.keys[0]!).label))];
    add({ id: 'ios.usage.missing', area: 'apple', severity: 'medium', title: `${missing.length} linked ${plural(missing.length, 'framework has', 'frameworks have')} no permission text`, affects: missing.map((p) => `${p.framework}.framework → ${p.keys[0]}`), detail: 'The executable links frameworks that read protected data, but Info.plist has no purpose string (or an empty one) for them. If the app asks for access without one, iOS stops the app (for Face ID the request fails instead). App Store Connect also flags uploads whose code uses these APIs without the key (ITMS-90683), even when only an SDK uses them.', recommendation: 'Add a specific purpose string for each one, or remove the framework or SDK if the feature is not used.', policy: [POLICY.appleProtectedResources, POLICY.appleDataCollection], clarify: `Does the app, or an SDK in it, ask for access to ${labels.join(', ')}?` });
  }
  if (backgroundModes.includes('location')) add({ id: 'ios.background-location', area: 'apple', severity: 'medium', title: 'Tracks location in the background (UIBackgroundModes: location)', affects: ['UIBackgroundModes: location'], detail: 'App Review only accepts background location for features that clearly need it (Guideline 2.5.4), and the location purpose strings must explain it (5.1.1). Users also see when the app uses location in the background.', recommendation: 'Keep it only for a feature that needs it, explain that feature in the location purpose strings, and test battery use and the location prompts.', policy: [POLICY.appleBackground, POLICY.appleDataCollection, POLICY.appleBackgroundModes], clarify: 'Which feature uses location while the app is in the background?' });
  const loginSdks = sdks.filter((s) => LOGIN_SDKS.includes(s.id));
  if (loginSdks.length && !entitlementKeys.includes('com.apple.developer.applesignin')) add({ id: 'ios.login-services', area: 'apple', severity: 'medium', title: 'Third-party login without Sign in with Apple', affects: loginSdks.map((s) => s.name), detail: 'Apple 4.8: apps that use a third-party or social login must also offer a login option that limits data to name and email, lets users hide their email and does not track them (for example Sign in with Apple). This build is not signed with the Sign in with Apple entitlement.', recommendation: 'Offer Sign in with Apple or another option that meets 4.8, or confirm the app qualifies for an exception (e.g. it only uses your own account system).', policy: [POLICY.appleLogin], clarify: 'Which login options does the iOS app offer besides the third-party ones?' });
  const pay = sdks.filter((s) => s.category === 'payments' && s.id !== 'revenuecat');
  if (pay.length) add({ id: 'ios.payments', area: 'apple', severity: 'medium', title: 'Third-party payment SDK: check what is sold', affects: pay.map((s) => s.name), detail: 'Physical goods and real-world services may use any payment provider. Digital content, subscriptions and in-app features must use Apple In-App Purchase (Guideline 3.1.1), apart from the exceptions in 3.1.3.', recommendation: 'Confirm what the payment flow sells, and test it with sandbox or test credentials only.', policy: [POLICY.appleIap, POLICY.appleOtherPurchase], clarify: `What does the app sell through ${pay.map((s) => s.name).join(' / ')}: physical goods and services, or digital content and subscriptions?` });

  // Network security (App Transport Security)
  const atsOff = ats.arbitraryLoads && !arbitraryIgnored;
  if (ats.arbitraryLoads && arbitraryIgnored) add({ id: 'ios.ats.arbitrary-loads', area: 'security', severity: 'low', title: 'NSAllowsArbitraryLoads is set but ignored on iOS 10 and later', affects: ['NSAllowsArbitraryLoads'], detail: 'NSAppTransportSecurity also sets NSAllowsArbitraryLoadsInWebContent, NSAllowsArbitraryLoadsForMedia or NSAllowsLocalNetworking, so iOS 10 and later ignore NSAllowsArbitraryLoads and apply those narrower keys instead. It only takes effect on iOS 9.', recommendation: 'Remove NSAllowsArbitraryLoads unless the app still supports iOS 9.', policy: [POLICY.appleAts] });
  else if (atsOff) add({ id: 'ios.ats.arbitrary-loads', area: 'security', severity: 'high', title: 'App Transport Security is turned off (NSAllowsArbitraryLoads)', ...affects(httpHosts, 15), detail: 'NSAllowsArbitraryLoads = YES lets the app connect to any server over plain HTTP or weak TLS, so its traffic can be read or changed on public Wi-Fi.', recommendation: 'Remove NSAllowsArbitraryLoads. If one server still needs HTTP, add an NSExceptionDomains entry for that domain only, and move it to HTTPS.', policy: [POLICY.appleAts], clarify: 'Which servers still need plain HTTP, and does the release build need them?' });
  if (ats.arbitraryLoadsInWebContent) add({ id: 'ios.ats.web-content', area: 'security', severity: 'medium', title: 'Web views may load anything over plain HTTP (NSAllowsArbitraryLoadsInWebContent)', affects: ['NSAllowsArbitraryLoadsInWebContent'], detail: 'App Transport Security is off for content in web views, so pages shown inside the app can be read or changed by anyone on the same network.', recommendation: 'Remove it if the web views only show your own HTTPS pages; open other sites in SFSafariViewController instead.', policy: [POLICY.appleAts] });
  if (insecureNotes.length) add({ id: 'ios.ats.insecure-domains', area: 'security', severity: 'medium', title: `${insecureNotes.length} ${plural(insecureNotes.length, 'domain allows', 'domains allow')} plain HTTP or old TLS`, affects: insecureNotes, detail: 'NSExceptionDomains lets these domains use plain HTTP (NSExceptionAllowsInsecureHTTPLoads) or TLS below 1.2 (NSExceptionMinimumTLSVersion), so traffic to them can be read or changed on the network.', recommendation: 'Move these servers to HTTPS with TLS 1.2 or later and remove the exceptions before release.', policy: [POLICY.appleAts], clarify: 'Are these exception domains still needed in the release build?' });
  if (ats.localNetworking) add({ id: 'ios.ats.local-networking', area: 'security', severity: 'info', title: 'Plain HTTP allowed on the local network (NSAllowsLocalNetworking)', affects: ['NSAllowsLocalNetworking'], detail: 'Unqualified host names, .local domains and IP addresses may be loaded without App Transport Security. Normal for apps that talk to devices on the same network (printers, cameras, smart-home devices).', recommendation: 'Keep it only if the app connects to local devices, and test those flows on a real network.', policy: [POLICY.appleAts] });
  if (!atsOff) {
    const allowed = (h: string) => insecureDomains.some((d) => h === d.toLowerCase() || h.endsWith(`.${d.toLowerCase()}`))
      || (ats.localNetworking && (/^(?:localhost|[\d.]+)$/.test(h) || h.endsWith('.local')));
    const blocked = httpHosts.filter((h) => !allowed(h));
    if (blocked.length) add({ id: 'ios.http-urls', area: 'security', severity: 'low', title: `${blocked.length} http:// ${plural(blocked.length, 'endpoint', 'endpoints')} in the build`, affects: blocked.slice(0, 15), detail: 'App Transport Security blocks plain-HTTP requests to these hosts, so the features that call them fail at runtime (web views excepted if they allow it).', recommendation: 'Switch them to https, and check the features that call them.', policy: [POLICY.appleAts] });
  }
  if (urlSchemes.length) add({ id: 'ios.url-schemes', area: 'security', severity: 'low', title: `${urlSchemes.length} custom URL ${plural(urlSchemes.length, 'scheme', 'schemes')}`, affects: urlSchemes.slice(0, 25), detail: 'Any app can register the same scheme, and any website or app can open these links with whatever parameters it likes. If a scheme carries sign-in callbacks (OAuth codes, magic links), another app could receive them.', recommendation: 'Use universal links (associated domains) for sign-in and other sensitive callbacks, and validate every parameter that arrives through a URL scheme. MobPilot can test the schemes with crafted URLs.', policy: [POLICY.appleUrlScheme, POLICY.appleUniversalLinks] });
  const nonProd = nonProdFinding(endpoints, 'ios.non-prod');
  if (nonProd) add(nonProd);
  for (const f of secretFindings(secrets, 'IPA', 'Restrict the key in Google Cloud Console (iOS apps: bundle ID) and limit its APIs.', 'ios.secret')) add(f);
  const stopped = incompleteScanFinding(scan.incomplete, 'ios.scan-incomplete');
  if (stopped) add(stopped);

  // Privacy
  if (fileSharing) add({ id: 'ios.file-sharing', area: 'privacy', severity: 'medium', title: 'Documents folder is visible in Files and Finder (UIFileSharingEnabled)', affects: ['UIFileSharingEnabled'], detail: "Everything the app stores in its Documents folder can be read and replaced by anyone with the unlocked device, or a computer it trusts.", recommendation: 'Keep tokens, databases and caches out of Documents (use Application Support or the Keychain), and check what the app writes there during testing.', policy: [POLICY.appleFileSharing], clarify: "Should users see the app's Documents folder in the Files app? What does the app store there?" });
  const replay = sdks.filter((s) => s.category === 'session-replay');
  if (replay.length) add({ id: 'ios.session-replay', area: 'privacy', severity: 'medium', title: 'Session-replay SDK records user screens', affects: replay.map((s) => s.name), detail: 'Screen recordings can capture passwords, card numbers and personal data; Apple 5.1.2 requires disclosure and consent.', recommendation: 'Mask sensitive views, and declare the recordings in the privacy policy and App Privacy details.', policy: [POLICY.appleDataUse, POLICY.appleAppPrivacy], clarify: 'Are sensitive screens (login, payment, profile) masked in session recordings?' });
  const collecting = sdks.filter((s) => s.collects);
  const sensitive = permissions.filter((p) => p.protection === 'dangerous' && usageDescriptions[p.name] !== undefined);
  if (collecting.length || sensitive.length) add({ id: 'ios.app-privacy', area: 'privacy', severity: 'info', title: 'What to declare in App Privacy (App Store Connect)', affects: [...collecting.map((s) => `${s.name}: ${s.collects}`), ...sensitive.map((p) => `Permission: ${p.label}`)], detail: 'Detected SDKs and permissions imply the data types below. Every one that leaves the device must be declared in the App Privacy details, including data collected by SDKs.', recommendation: 'Check the App Privacy answers, the privacy manifest and the privacy policy cover each item.', policy: [POLICY.appleAppPrivacy, POLICY.appleDataCollection] });

  // Quality
  if (has('dynamic-links')) add({ id: 'ios.dynamic-links', area: 'quality', severity: 'high', title: 'Firebase Dynamic Links is shut down', affects: ['Firebase Dynamic Links'], detail: 'The service stopped on 25 Aug 2025: invite and deep links built on it no longer work.', recommendation: 'Move to universal links (and a deep-link provider if needed), then test every deep link.', policy: [POLICY.appleUniversalLinks] });
  const minMajor = minimumOS ? parseInt(minimumOS, 10) : NaN;
  if (minMajor < OLD_IOS) add({ id: 'ios.min-os', area: 'quality', severity: 'info', title: `Supports iOS ${minimumOS} and later`, affects: [`MinimumOSVersion = ${minimumOS}`], detail: `Versions older than iOS ${OLD_IOS} no longer get regular security updates and need extra test devices.`, recommendation: `Raise MinimumOSVersion if few users are on old versions, or add an iOS ${minMajor} device to the test matrix.`, policy: [POLICY.appleMinimumOS] });

  const counts = sortAndCount(findings);
  const permOrder = { restricted: 0, unnecessary: 1, review: 2, deprecated: 3, ok: 4 };
  const frameworkNames = [...frameworks].sort();
  return {
    app: {
      packageName: bundleId,
      versionName: version,
      framework,
      debuggable: getTaskAllow,
      testOnly: false,
      allowBackup: false,
      usesCleartextTraffic: ats.arbitraryLoads,
      networkSecurityConfig: { present: !!atsDict, cleartextDomains: insecureDomains, userCerts: false, pinning: ats.pinnedDomains.length > 0, baseCleartext: ats.arbitraryLoads },
      sizeBytes: input.data.length,
      abis: macho ? [...new Set(macho.archs)] : [],
      nativeLibs: frameworks.size + dylibFiles.size,
      pageSize16k: null,
      signing: { v1: false, v2plus: false, debugCert: distribution === 'development' },
    },
    permissions: permissions.sort((a, b) => permOrder[a.status] - permOrder[b.status] || a.name.localeCompare(b.name)),
    endpoints,
    apiPaths,
    secrets,
    sdks: sdks.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)),
    exported: [],
    findings,
    counts,
    rulesAsOf: RULES_AS_OF,
    platform: 'ios',
    ios: {
      ...(displayName ? { displayName } : {}),
      ...(build ? { build } : {}),
      ...(minimumOS ? { minimumOS } : {}),
      deviceFamily,
      distribution,
      encrypted,
      ...(profile ? { profile } : {}),
      entitlements: entitlementKeys,
      ...(pushEnvironment ? { pushEnvironment } : {}),
      ats,
      urlSchemes,
      associatedDomains,
      privacyManifest,
      usageDescriptions,
      backgroundModes,
      fileSharing,
      frameworks: frameworkNames,
    },
  };
}

/** The app folder: Payload/<Name>.app/ (the one with an Info.plist when there are several). */
function findAppDir(zip: Zip): string | undefined {
  const dirs = new Set<string>(); // keeps the order the folders were first seen
  for (const n of zip.entries.keys()) {
    const m = /^Payload\/([^/]+\.app)\//.exec(n);
    if (m) dirs.add(`Payload/${m[1]}/`);
  }
  const list = [...dirs];
  return list.find((d) => zip.entries.has(`${d}Info.plist`)) ?? list[0];
}

function hasZip64Locator(buf: Buffer): boolean {
  return buf.subarray(Math.max(0, buf.length - 65557 - 20)).includes(Buffer.from([0x50, 0x4b, 0x06, 0x07]));
}

/** "Contacts" for ".../Contacts.framework/Contacts": the framework folder must be the last folder of the path. */
function linkedFramework(dylib: string): string | undefined {
  // String operations instead of /([^/]+)\.framework\/[^/]+$/, which backtracks quadratically on long names.
  const last = dylib.lastIndexOf('/');
  if (last < 0 || last === dylib.length - 1) return undefined;
  const dir = dylib.slice(dylib.lastIndexOf('/', last - 1) + 1, last);
  return dir.length > '.framework'.length && dir.endsWith('.framework') ? dir.slice(0, -'.framework'.length) : undefined;
}

/** Text of a bundle file for the endpoint/secret scan, or undefined when it is not text. */
function bundleText(file: string, buf: Buffer): string | undefined {
  if (buf.length >= 8 && buf.toString('latin1', 0, 8) === 'bplist00') {
    try { return plistStrings(parseBplist(buf)).join('\n'); } catch { return undefined; }
  }
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff) || buf.indexOf(0) === -1) return decodeText(buf);
  // Hermes bytecode (React Native): string literals are stored as plain bytes.
  if (/\.(?:jsbundle|js)$/i.test(file)) return printableStrings(buf, undefined, 6, MAX_TEXT_FILE).join('\n');
  return undefined;
}

function usageMeta(key: string): { label: string; protection: AuditPermission['protection'] } {
  const known = IOS_USAGE[key];
  if (known) return { label: known.label, protection: known.sensitive ? 'dangerous' : 'normal' };
  const android = Object.values(PERMISSIONS).find((r) => r.ios === key);
  if (android) return { label: android.label, protection: android.protection };
  const words = key.replace(/^NS/, '').replace(/UsageDescription$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return { label: words || key, protection: 'unknown' };
}

/** A run of words with no purpose clause ("to …", "so …", "for …", "when …"). */
const NO_PURPOSE = String.raw`(?:(?!\b(?:to|so|for|when|while|because|if|in order)\b)[a-z' -]){0,30}`;
const GENERIC_TEXT = [
  // "This app needs access to your camera", "We need permission to use the microphone"
  new RegExp(String.raw`^(?:(?:this |the )?(?:app|application)|we) (?:needs?|requires?|wants?|would like|uses?|will use|must have) (?:to )?(?:access|use|permission|your permission)(?: (?:to|for|of))?(?: (?:access|use))?(?: (?:to|of))?(?: (?:your|the|this device's|this device|device))?${NO_PURPOSE}$`),
  // "Allow access to your photos", "Requires permission for location"
  new RegExp(String.raw`^(?:allow|grant|need|needs|require|requires|request|requesting) (?:access|permission)(?: (?:to|for))?(?: (?:your|the))?${NO_PURPOSE}$`),
  // "Access to the camera"
  new RegExp(String.raw`^(?:access|permission) (?:to|for)${NO_PURPOSE}$`),
  // "Camera access is required", "Location permission needed"
  new RegExp(String.raw`^${NO_PURPOSE} (?:access|permission)(?: is)? (?:needed|required)$`),
  /^(?:needed|required|used) (?:for|by) (?:the |this )?app(?:lication)?$/,
  /^for (?:the |this )?app(?:lication)? to work$/,
];
/** Longer than any text the GENERIC_TEXT patterns can match (the longest is about 110 characters). */
const MAX_GENERIC_TEXT = 200;

/** Why a purpose string would not pass App Review, or undefined when it reads fine. */
export function usageIssue(text: string): string | undefined {
  const t = text.trim();
  if (!t) return 'Empty: the permission pop-up shows no reason.';
  if (/\$\(|\$\{/.test(t)) return 'Contains an unresolved build setting such as $(PRODUCT_NAME).';
  if (/\b(?:todo|tbd|fixme|lorem|ipsum|placeholder)\b|\bx{3,}\b/i.test(t)) return 'Looks like placeholder text.';
  if (t.length < 15) return 'Very short: say what the app does with it.';
  let s = t.toLowerCase().replace(/\s+/g, ' ');
  // Trailing "." and "!" are cut with a loop: a /[.!]+$/ regex backtracks quadratically on a long run of them.
  let end = s.length;
  while (end > 0 && (s[end - 1] === '.' || s[end - 1] === '!')) end--;
  s = s.slice(0, end);
  // No generic pattern matches more than about 110 characters, so longer texts skip the check.
  if (s.length <= MAX_GENERIC_TEXT && GENERIC_TEXT.some((re) => re.test(s))) return 'Generic: does not say why the app needs it.';
  return undefined;
}
