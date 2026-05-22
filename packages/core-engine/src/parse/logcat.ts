import type { LogLine, LogLevel } from '@mobpilot/shared';

const LINE_RE =
  /^(\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEF])\s+(.*?):\s?(.*)$/;

export function parseLogLine(raw: string): LogLine | null {
  const m = LINE_RE.exec(raw);
  if (!m) return null;
  return {
    timestamp: m[1]!,
    pid: Number(m[2]),
    tid: Number(m[3]),
    level: m[4] as LogLevel,
    tag: m[5]!.trim(),
    message: m[6]!,
  };
}
