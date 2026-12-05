import { describe, expect, it } from 'vitest';
import {
  MAX_EPUB_ENTRY_BYTES,
  MAX_EPUB_EXPANDED_BYTES,
  MAX_EPUB_FILE_BYTES,
  MAX_EPUB_ENTRIES,
  validateEpubArchiveLimits,
} from '../epub-limits';

describe('validateEpubArchiveLimits', () => {
  it('accepts a small valid archive', () => {
    expect(() => validateEpubArchiveLimits(1024, [
      { name: 'mimetype', uncompressedSize: 20 },
      { name: 'OEBPS/chapter.xhtml', uncompressedSize: 500 },
    ])).not.toThrow();
  });

  it('rejects empty and oversized source files', () => {
    expect(() => validateEpubArchiveLimits(0, [{ name: 'a', uncompressedSize: 1 }])).toThrow(/empty or unreadable/i);
    expect(() => validateEpubArchiveLimits(MAX_EPUB_FILE_BYTES + 1, [{ name: 'a', uncompressedSize: 1 }])).toThrow(/150 MB/i);
  });

  it('rejects archives with too many entries', () => {
    expect(() => validateEpubArchiveLimits(100, Array.from({ length: MAX_EPUB_ENTRIES + 1 }, (_, i) => ({
      name: String(i), uncompressedSize: 0,
    })))).toThrow(/too many archive entries/i);
  });

  it('rejects a single oversized expanded entry', () => {
    expect(() => validateEpubArchiveLimits(100, [{ name: 'chapter.xhtml', uncompressedSize: MAX_EPUB_ENTRY_BYTES + 1 }])).toThrow(/per-file limit/i);
  });

  it('rejects zip-bomb style expanded totals', () => {
    expect(() => validateEpubArchiveLimits(100, [
      { name: 'a', uncompressedSize: MAX_EPUB_EXPANDED_BYTES / 2 },
      { name: 'b', uncompressedSize: MAX_EPUB_EXPANDED_BYTES / 2 + 1 },
    ])).toThrow(/500 MB safety limit/i);
  });

  it('rejects invalid archive sizes', () => {
    expect(() => validateEpubArchiveLimits(100, [{ name: 'a', uncompressedSize: Number.NaN }])).toThrow(/invalid archive entry/i);
  });
});
