import type { LogLine, LogLevel, LogFilter } from '@mobpilot/shared';
import { LOG_LEVEL_ORDER } from '@mobpilot/shared';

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

export function matchesFilter(line: LogLine, filter: LogFilter): boolean {
  if (filter.level && LOG_LEVEL_ORDER[line.level] < LOG_LEVEL_ORDER[filter.level]) {
    return false;
  }
  if (filter.tag && !line.tag.includes(filter.tag)) return false;
  if (filter.message && !line.message.includes(filter.message)) return false;
  if (filter.process !== undefined && line.pid !== filter.process) return false;
  return true;
}
