const PROP_RE = /^\[(.+?)]:\s*\[(.*)]$/;

export function parseGetprop(stdout: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const m = PROP_RE.exec(line.trim());
    if (m) map.set(m[1]!, m[2]!);
  }
  return map;
}

export function parseWmSize(stdout: string): { width: number; height: number } {
  const all = [...stdout.matchAll(/(\d+)x(\d+)/g)];
  const last = all.at(-1);
  if (!last) return { width: 0, height: 0 };
  return { width: Number(last[1]), height: Number(last[2]) };
}

export function parseWmDensity(stdout: string): number {
  const m = /(\d+)/.exec(stdout);
  return m ? Number(m[1]) : 0;
}
