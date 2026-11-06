import { Zip } from '@mobpilot/build-audit';
import { HttpError } from '../util';

/**
 * Upload checks: the file's content must match its extension (first bytes for
 * binary formats, valid UTF-8 for text), the MIME type is decided here rather
 * than taken from the client, and DOCX archives are checked for zip bombs before
 * text extraction.
 */

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.md': 'text/markdown; charset=utf-8', '.markdown': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
};

const starts = (d: Buffer, bytes: number[], at = 0): boolean => bytes.every((b, i) => d[at + i] === b);
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

const SIGNATURE: Record<string, (d: Buffer) => boolean> = {
  '.pdf': (d) => d.subarray(0, 1024).includes(Buffer.from('%PDF-')),
  '.docx': (d) => starts(d, [0x50, 0x4b, 0x03, 0x04]),
  '.png': (d) => starts(d, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  '.jpg': (d) => starts(d, [0xff, 0xd8, 0xff]),
  '.jpeg': (d) => starts(d, [0xff, 0xd8, 0xff]),
  '.webp': (d) => starts(d, ascii('RIFF')) && starts(d, ascii('WEBP'), 8),
};

/** Largest base64 string that can decode to `maxBytes` (checked before decoding). */
export const maxBase64Length = (maxBytes: number): number => Math.ceil(maxBytes / 3) * 4 + 4;

/** Returns the MIME type MobPilot will store and serve for this file, or throws if the content doesn't match. */
export function detectDocType(name: string, ext: string, data: Buffer): string {
  const mime = MIME[ext];
  if (!mime) throw new HttpError(400, `"${name}": unsupported file type.`);
  const sig = SIGNATURE[ext];
  if (sig) {
    if (!sig(data)) throw new HttpError(400, `"${name}" is not a valid ${ext.slice(1).toUpperCase()} file (its content doesn't match the extension).`);
    return mime;
  }
  // Text formats: valid UTF-8 without NUL bytes.
  if (data.includes(0)) throw new HttpError(400, `"${name}" contains binary data; ${ext} files must be text.`);
  try { new TextDecoder('utf-8', { fatal: true }).decode(data); } catch {
    throw new HttpError(400, `"${name}" is not valid UTF-8 text. Save it as UTF-8 and upload again.`);
  }
  return mime;
}

export const DOCX_LIMITS = { maxEntries: 5000, maxUncompressedBytes: 200 * 1024 * 1024, maxRatio: 200 };

/** Rejects DOCX archives that would expand to an unreasonable size when extracted. */
export function checkDocxArchive(name: string, data: Buffer, limits = DOCX_LIMITS): void {
  let zip: Zip;
  try { zip = new Zip(data); } catch { throw new HttpError(400, `"${name}" is not a valid DOCX file.`); }
  const entries = [...zip.entries.values()];
  if (!entries.some((e) => e.name === 'word/document.xml')) throw new HttpError(400, `"${name}" is not a Word document (no word/document.xml).`);
  if (entries.length > limits.maxEntries) throw new HttpError(400, `"${name}" has too many parts (${entries.length}).`);
  const total = entries.reduce((n, e) => n + e.size, 0);
  if (total > limits.maxUncompressedBytes || total > Math.max(data.length, 1) * limits.maxRatio) {
    throw new HttpError(400, `"${name}" expands to ${(total / 1048576).toFixed(0)} MB when unpacked, which is too large to process safely.`);
  }
}

/** Runs `work`, failing with a 400 if it takes longer than `ms` (the work itself can't be cancelled). */
export async function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new HttpError(400, `${what} took longer than ${Math.round(ms / 1000)} s.`)), ms); });
  try { return await Promise.race([work, timeout]); } finally { clearTimeout(timer); }
}

/** Headers for serving an uploaded document back: no sniffing, and active content never rendered inline. */
export function downloadHeaders(name: string, mime: string): Record<string, string> {
  const inline = /^(application\/pdf|image\/(png|jpeg|webp))$/.test(mime);
  return {
    'content-type': mime,
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(name)}"`,
    'x-content-type-options': 'nosniff',
    'content-security-policy': 'sandbox; default-src \'none\'',
  };
}
