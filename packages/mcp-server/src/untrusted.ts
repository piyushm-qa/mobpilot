/**
 * Marks content that came from outside MobPilot (app screens, web pages, logs, build
 * metadata) before the agent sees it. Twin of packages/shared/src/untrusted.ts — this
 * server is bundled separately and cannot import that package. Tests check both match.
 */
export function wrapUntrusted(source: string, content: string, attrs: Record<string, string> = {}): string {
  const attr = (v: string): string => v.replace(/[\r\n"<>]/g, ' ').slice(0, 200);
  const extra = Object.entries(attrs).map(([k, v]) => ` ${k.replace(/[^a-zA-Z_-]/g, '')}="${attr(v)}"`).join('');
  // Content must not be able to close the wrapper and continue "outside" it.
  const body = content.replace(/<\/?\s*untrusted\b/gi, (m) => m.replace(/untrusted/i, 'untrusted_'));
  return `<untrusted source="${attr(source)}"${extra}>\n${body}\n</untrusted>`;
}
