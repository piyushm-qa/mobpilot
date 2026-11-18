/** One permission an app asks for, as `dumpsys package <pkg>` reports it. */
export interface AppPermission {
  name: string;
  /** Runtime ("dangerous") permissions are the ones the user allows or denies; install-time ones are always granted. */
  runtime: boolean;
  /** Undefined when dumpsys doesn't list a grant state (e.g. not granted install-time permission). */
  granted?: boolean;
}

/**
 * Parses the permission sections of `dumpsys package <pkg>`:
 *   requested permissions:            (what the manifest asks for)
 *   install permissions:              (granted at install, `granted=true`)
 *   runtime permissions:              (per user, `granted=true|false`)
 */
export function parsePermissions(dumpsys: string): AppPermission[] {
  const requested = new Set<string>();
  const install = new Map<string, boolean>();
  const runtime = new Map<string, boolean>();
  let section: 'requested' | 'install' | 'runtime' | undefined;
  let sectionIndent = 0;
  for (const raw of dumpsys.split(/\r?\n/)) {
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (!line) continue;
    const header = /^(requested|install|runtime) permissions:$/.exec(line);
    if (header) { section = header[1] as typeof section; sectionIndent = indent; continue; }
    if (section && indent <= sectionIndent) section = undefined; // left the section
    if (!section) continue;
    const m = /^([A-Za-z][\w.]*)(?::\s*granted=(true|false))?/.exec(line);
    if (!m) continue;
    const name = m[1]!;
    if (section === 'requested') requested.add(name);
    else if (m[2]) (section === 'runtime' ? runtime : install).set(name, m[2] === 'true');
  }
  const names = new Set([...requested, ...install.keys(), ...runtime.keys()]);
  return [...names].sort().map((name) => ({
    name,
    runtime: runtime.has(name),
    granted: runtime.has(name) ? runtime.get(name) : install.get(name),
  }));
}
