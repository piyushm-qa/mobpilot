import type { LogLevel, LogLine } from '@mobpilot/shared';

/**
 * iPhone system log lines, as `ios syslog` prints them:
 *   Dec  8 13:27:19 iPhone SpringBoard(FrontBoard)[56] <Notice>: Application launched
 * mapped onto the same LogLine shape as Android's logcat, so the log panel and get_logs work unchanged.
 */

const LINE = /^(\w{3}\s+\d{1,2}\s\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+\S+\s+(.+?)\[(\d+)\]\s+<(\w+)>:\s?(.*)$/;

const LEVEL: Record<string, LogLevel> = {
  debug: 'D', info: 'I', notice: 'I', default: 'I', warning: 'W', error: 'E', fault: 'F', critical: 'F', alert: 'F', emergency: 'F',
};

export function parseSyslogLine(raw: string): LogLine | null {
  const line = raw.trim();
  if (!line) return null;
  if (line.startsWith('{')) {
    try {
      const j = JSON.parse(line) as Record<string, unknown>;
      const message = String(j['message'] ?? j['msg'] ?? j['text'] ?? '');
      if (!message) return null;
      return {
        timestamp: String(j['timestamp'] ?? j['time'] ?? ''),
        pid: Number(j['pid'] ?? 0) || 0,
        tid: 0,
        level: LEVEL[String(j['level'] ?? '').toLowerCase()] ?? 'I',
        tag: String(j['process'] ?? j['image'] ?? j['subsystem'] ?? ''),
        message,
      };
    } catch { return null; }
  }
  const m = LINE.exec(line);
  if (!m) return null;
  return { timestamp: m[1]!, pid: Number(m[3]), tid: 0, level: LEVEL[m[4]!.toLowerCase()] ?? 'I', tag: m[2]!, message: m[5]! };
}
