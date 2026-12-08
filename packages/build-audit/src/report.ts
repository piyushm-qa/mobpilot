import type { AuditFinding, BuildAudit, IosBuildInfo } from '@mobpilot/shared';

const SEV = { blocker: '⛔ Blocker', high: '🔴 High', medium: '🟠 Medium', low: '🟡 Low', info: 'ℹ️ Info' } as const;
const AREA = { 'google-play': 'Google Play', apple: 'Apple App Store', security: 'Security', privacy: 'Privacy', permissions: 'Permissions', quality: 'Quality' } as const;
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function finding(f: AuditFinding): string {
  const lines = [`### ${SEV[f.severity]} · ${AREA[f.area]} — ${f.title}`, '', f.detail, ''];
  if (f.affects?.length) lines.push(`**Affects:** ${f.affects.map((a) => `\`${a}\``).join(', ')}`, '');
  lines.push(`**Recommendation:** ${f.recommendation}`, '');
  if (f.clarify) lines.push(`**Needs clarification:** ${f.clarify}`, '');
  if (f.status && f.status !== 'open') lines.push(`**Decision:** ${f.status}${f.note ? ` — ${f.note}` : ''}`, '');
  if (f.policy?.length) lines.push(...f.policy.map((p) => `- ${p.source}: [${p.name}](${p.url})`), '');
  return lines.join('\n');
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** App Transport Security in one line. */
function atsSummary(ats: IosBuildInfo['ats']): string {
  const parts: string[] = [];
  if (ats.arbitraryLoads) parts.push('arbitrary loads ALLOWED');
  if (ats.arbitraryLoadsInWebContent) parts.push('web views: any content');
  if (ats.localNetworking) parts.push('local network allowed');
  if (ats.insecureDomains.length) parts.push(`plain HTTP or old TLS for: ${ats.insecureDomains.slice(0, 10).join(', ')}`);
  if (ats.pinnedDomains.length) parts.push(`pinned: ${ats.pinnedDomains.slice(0, 10).join(', ')}`);
  return parts.join(' · ') || 'on (HTTPS only)';
}

function profileSummary(ios: IosBuildInfo, withTeamName: boolean): string {
  const p = ios.profile;
  if (!p) return 'none';
  const team = withTeamName && p.teamName ? ` · ${p.teamName}${p.teamId ? ` (${p.teamId})` : ''}` : p.teamId ? ` (${p.teamId})` : '';
  const devices = ios.distribution === 'enterprise' ? 'all devices' : plural(p.devices.length, 'device');
  return withTeamName ? `${p.name}${team} · expires ${p.expires?.slice(0, 10) ?? '?'} · ${devices}` : `${p.name}${team} expires ${p.expires?.slice(0, 10) ?? '?'}, ${devices}`;
}

function iosBuildRows(a: BuildAudit, ios: IosBuildInfo): string[] {
  const app = a.app;
  return [
    `| Framework | ${app.framework} |`,
    `| Bundle ID | ${esc(app.packageName)} |`,
    `| Version (build) | ${esc(app.versionName ?? '?')} (${esc(ios.build ?? '?')}) |`,
    `| Minimum iOS · devices | ${esc(ios.minimumOS ?? '?')} · ${ios.deviceFamily.join(', ') || '?'} |`,
    `| Distribution | ${ios.distribution}${app.debuggable ? ' · debuggable (get-task-allow)' : ''} |`,
    `| Encrypted | ${ios.encrypted === null ? 'unknown (executable not readable)' : ios.encrypted ? 'yes (App Store / TestFlight): code strings were not scanned' : 'no'} |`,
    `| Provisioning profile | ${esc(profileSummary(ios, true))} |`,
    `| Push environment | ${esc(ios.pushEnvironment ?? 'none')} |`,
    `| App Transport Security | ${esc(atsSummary(ios.ats))} |`,
    `| URL schemes | ${esc(ios.urlSchemes.join(', ')) || 'none'} |`,
    `| Associated domains | ${esc(ios.associatedDomains.join(', ')) || 'none'} |`,
    `| Privacy manifest | ${ios.privacyManifest ? 'present' : 'MISSING'} |`,
    `| Background modes | ${esc(ios.backgroundModes.join(', ')) || 'none'} |`,
    `| File sharing (Files app) | ${ios.fileSharing ? 'on' : 'off'} |`,
    `| Architectures | ${app.abis.join(', ') || '?'} · ${plural(ios.frameworks.length, 'embedded framework')} |`,
    `| Size | ${(app.sizeBytes / 1048576).toFixed(1)} MB IPA |`,
  ];
}

/** A shareable Markdown report of a build audit. */
export function auditMarkdown(a: BuildAudit): string {
  const app = a.app;
  const c = a.counts;
  const ios = a.platform === 'ios' ? a.ios : undefined;
  const out = [
    `# Build audit — ${app.packageName} ${app.versionName ?? ''}${ios ? (ios.build ? ` (${ios.build})` : '') : app.versionCode ? ` (${app.versionCode})` : ''}`,
    '',
    `Audited ${new Date(a.createdAt).toLocaleString('en')} from ${a.source.kind === 'device' ? `device ${a.source.deviceId}` : a.source.path ?? 'file'} · store rules as of ${a.rulesAsOf}`,
    '',
    `**${c.blocker} blockers · ${c.high} high · ${c.medium} medium · ${c.low} low · ${c.info} info · ${c.clarify} questions**`,
    '',
    '## Build',
    '',
    '| | |', '|---|---|',
    ...(ios ? iosBuildRows(a, ios) : [
      `| Framework | ${app.framework} |`,
      `| min / target / compile SDK | ${app.minSdk ?? '?'} / ${app.targetSdk ?? '?'} / ${app.compileSdk ?? '?'} |`,
      `| Debuggable / testOnly | ${app.debuggable ? 'yes' : 'no'} / ${app.testOnly ? 'yes' : 'no'} |`,
      `| Signing | ${[app.signing.v1 && 'v1', app.signing.v2plus && 'v2+'].filter(Boolean).join(', ') || 'unsigned'}${app.signing.debugCert ? ' (debug certificate)' : ''} |`,
      `| Native ABIs | ${app.abis.join(', ') || 'none'} · 16 KB pages: ${app.pageSize16k === null ? 'n/a' : app.pageSize16k ? 'ok' : 'NOT compatible'} |`,
      `| Size | ${(app.sizeBytes / 1048576).toFixed(1)} MB in ${a.source.files.length} APK${a.source.files.length === 1 ? '' : 's'} |`,
    ]),
    '',
    '## Findings',
    '',
    ...a.findings.map(finding),
    '## Permissions',
    '',
    '| Permission | Type | Status | Note |', '|---|---|---|---|',
    ...a.permissions.map((p) => `| ${esc(p.label)} \`${p.name}\` | ${p.protection} | ${p.status}${p.granted !== undefined ? (p.granted ? ' · granted' : ' · not granted') : ''} | ${esc(p.note ?? p.purpose)} |`),
    '',
    '## SDKs & packages',
    '',
    '| SDK | Category | Data it typically collects |', '|---|---|---|',
    ...a.sdks.map((s) => `| ${esc(s.name)} | ${s.category} | ${esc(s.collects ?? s.note ?? '')} |`),
    '',
    '## APIs & endpoints',
    '',
    '| Host | Kind | Schemes | Example |', '|---|---|---|---|',
    ...a.endpoints.map((e) => `| ${e.host} | ${e.kind}${e.owner ? ` (${e.owner})` : ''} | ${e.schemes.join(', ')} | ${esc(e.urls[0] ?? '')} |`),
    '',
    ...(a.apiPaths.length ? ['### API routes in code', '', ...a.apiPaths.map((p) => `- \`${p}\``), ''] : []),
    '## Credentials found',
    '',
    ...(a.secrets.length ? ['| Kind | Value (masked) | File |', '|---|---|---|', ...a.secrets.map((s) => `| ${s.kind} | \`${s.value}\` | ${s.file} |`)] : ['None detected.']),
    '',
    '---',
    'Static analysis of the build. Store policies change: re-check the linked pages before submission.',
  ];
  return out.join('\n');
}

/** Compact plain-text brief for the agent (kept small for its context window). */
export function auditBrief(a: BuildAudit): string {
  const app = a.app;
  const c = a.counts;
  const ios = a.platform === 'ios' ? a.ios : undefined;
  const lines = [
    ios ? `Build audit ${a.id} — ${app.packageName} ${app.versionName ?? ''} (${ios.build ?? '?'}) · ${app.framework} · iOS ${ios.minimumOS ?? '?'}+ · ${ios.distribution}${ios.encrypted ? ' · ENCRYPTED (code not scanned)' : ''}${app.debuggable ? ' · DEBUGGABLE (get-task-allow)' : ''}` :
    `Build audit ${a.id} — ${app.packageName} ${app.versionName ?? ''} (${app.versionCode ?? '?'}) · ${app.framework} · min/target SDK ${app.minSdk ?? '?'}/${app.targetSdk ?? '?'}${app.debuggable ? ' · DEBUGGABLE' : ''}${app.signing.debugCert ? ' · debug-signed' : ''}`,
    `Audited ${a.createdAt} · rules as of ${a.rulesAsOf} · ${c.blocker} blocker, ${c.high} high, ${c.medium} medium, ${c.low} low, ${c.info} info · ${c.clarify} need clarification`,
    ...(ios ? [`IOS: profile ${profileSummary(ios, false)} · push ${ios.pushEnvironment ?? 'none'} · ATS ${atsSummary(ios.ats)} · URL schemes ${ios.urlSchemes.join(', ') || 'none'} · associated domains ${ios.associatedDomains.join(', ') || 'none'} · privacy manifest ${ios.privacyManifest ? 'present' : 'MISSING'} · background modes ${ios.backgroundModes.join(', ') || 'none'} · file sharing ${ios.fileSharing ? 'on' : 'off'}`] : []),
    '',
    'FINDINGS (id · severity · title · affects · question):',
    ...a.findings.map((f) => `- [${f.id}] ${f.severity.toUpperCase()} ${f.title}${f.affects?.length ? ` — ${f.affects.slice(0, 6).join(', ')}${f.affects.length > 6 ? '…' : ''}` : ''}${f.clarify ? `\n    ASK: ${f.clarify}` : ''}${f.status && f.status !== 'open' ? `\n    DECIDED: ${f.status}${f.note ? ` (${f.note})` : ''}` : ''}`),
    '',
    `PERMISSIONS: ${a.permissions.filter((p) => p.status !== 'ok').map((p) => `${p.label} [${p.status}${p.granted === false ? ', not granted' : ''}]`).join('; ') || 'nothing notable'}`,
    `SDKS: ${a.sdks.map((s) => s.name).join(', ') || 'none detected'}`,
    `BACKEND HOSTS: ${a.endpoints.filter((e) => e.kind === 'first-party').map((e) => e.host).slice(0, 25).join(', ') || 'none recognised'}`,
    `NON-PRODUCTION HOSTS: ${a.endpoints.filter((e) => e.kind === 'non-production').map((e) => e.host).slice(0, 15).join(', ') || 'none'}`,
    `API ROUTES: ${a.apiPaths.slice(0, 30).join(' ') || 'none found'}`,
  ];
  return lines.join('\n');
}
