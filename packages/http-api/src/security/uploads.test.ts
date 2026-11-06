import { describe, expect, it } from 'vitest';
import { zip } from '@mobpilot/build-audit/src/testing';
import { checkDocxArchive, detectDocType, downloadHeaders, maxBase64Length, withTimeout } from './uploads';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

describe('detectDocType', () => {
  it('accepts content that matches the extension and decides the MIME type itself', () => {
    expect(detectDocType('SOW.pdf', '.pdf', PDF)).toBe('application/pdf');
    expect(detectDocType('a.png', '.png', PNG)).toBe('image/png');
    expect(detectDocType('notes.md', '.md', Buffer.from('# Scope — café'))).toBe('text/markdown; charset=utf-8');
    expect(detectDocType('spec.docx', '.docx', zip({ 'word/document.xml': '<w/>' }))).toContain('wordprocessingml');
  });

  it('rejects spoofed and malformed files', () => {
    expect(() => detectDocType('evil.pdf', '.pdf', Buffer.from('MZ\x90\x00 this is an exe'))).toThrow(/not a valid PDF/);
    expect(() => detectDocType('evil.png', '.png', PDF)).toThrow(/not a valid PNG/);
    expect(() => detectDocType('bin.txt', '.txt', Buffer.from([0x41, 0x00, 0x42]))).toThrow(/binary data/);
    expect(() => detectDocType('latin1.csv', '.csv', Buffer.from([0x63, 0x61, 0x66, 0xe9]))).toThrow(/UTF-8/);
    expect(() => detectDocType('x.exe', '.exe', PDF)).toThrow(/unsupported/);
  });
});

describe('checkDocxArchive', () => {
  it('accepts a normal Word document', () => {
    expect(() => checkDocxArchive('a.docx', zip({ 'word/document.xml': '<w:document/>', '[Content_Types].xml': '<Types/>' }))).not.toThrow();
  });

  it('rejects archives that are not Word documents or expand too far', () => {
    expect(() => checkDocxArchive('a.docx', zip({ 'other.xml': 'x' }))).toThrow(/not a Word document/);
    // 2 MB of zeros compresses to a few KB: a ratio far above the limit.
    const bomb = zip({ 'word/document.xml': Buffer.alloc(2 * 1024 * 1024) }, { deflate: true });
    expect(() => checkDocxArchive('bomb.docx', bomb, { maxEntries: 5000, maxUncompressedBytes: 200 * 1024 * 1024, maxRatio: 50 })).toThrow(/too large/);
    const many = zip(Object.fromEntries([['word/document.xml', 'x'], ...Array.from({ length: 20 }, (_, i) => [`p${i}.xml`, 'x'])]));
    expect(() => checkDocxArchive('many.docx', many, { maxEntries: 10, maxUncompressedBytes: 1e9, maxRatio: 1e9 })).toThrow(/too many parts/);
    expect(() => checkDocxArchive('junk.docx', Buffer.from('PK\x03\x04 not really'))).toThrow();
  });
});

describe('upload helpers', () => {
  it('bounds base64 length so oversized uploads are refused before decoding', () => {
    const max = 3 * 1024;
    expect(Buffer.from('a'.repeat(maxBase64Length(max)), 'base64').length).toBeGreaterThanOrEqual(max);
    expect(maxBase64Length(max)).toBeLessThan(max * 2);
  });

  it('serves documents without sniffing, and only PDFs/images inline', () => {
    expect(downloadHeaders('SOW.pdf', 'application/pdf')['content-disposition']).toMatch(/^inline/);
    const html = downloadHeaders('page.html', 'text/html; charset=utf-8');
    expect(html['content-disposition']).toMatch(/^attachment/);
    expect(html['x-content-type-options']).toBe('nosniff');
    expect(html['content-security-policy']).toContain('sandbox');
  });

  it('times out slow work', async () => {
    await expect(withTimeout(new Promise(() => {}), 20, 'Reading x')).rejects.toThrow(/longer than/);
    await expect(withTimeout(Promise.resolve(1), 1000, 'x')).resolves.toBe(1);
  });
});
