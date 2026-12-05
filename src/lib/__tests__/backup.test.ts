import { describe, expect, it } from 'vitest';
import { sanitizeBackupSettings, validateBackupManifest } from '../backup';

const validManifest = () => ({
  schemaVersion: 1,
  exportedAt: '2026-12-05T00:00:00.000Z',
  settings: {},
  books: [{ id: 'book-1', filePath: 'books/0.epub' }],
  progress: [],
  bookmarks: [],
});

describe('Kokoread backup validation', () => {
  it('accepts a well-formed manifest', () => {
    expect(() => validateBackupManifest(validManifest())).not.toThrow();
  });

  it('rejects paths that could escape the backup book directory', () => {
    const manifest = validManifest();
    manifest.books[0].filePath = 'books/../manifest.json';
    expect(() => validateBackupManifest(manifest)).toThrow(/invalid book metadata/i);
  });

  it('rejects duplicate book IDs and duplicate EPUB paths', () => {
    const duplicateId = validManifest();
    duplicateId.books.push({ id: 'book-1', filePath: 'books/1.epub' });
    expect(() => validateBackupManifest(duplicateId)).toThrow(/invalid book metadata/i);

    const duplicatePath = validManifest();
    duplicatePath.books.push({ id: 'book-2', filePath: 'books/0.epub' });
    expect(() => validateBackupManifest(duplicatePath)).toThrow(/invalid book metadata/i);
  });

  it('clamps out-of-range settings and replaces unknown enum values', () => {
    const settings = sanitizeBackupSettings({
      theme: 'neon',
      fontSize: 1000,
      lineHeight: 0.2,
      margin: -10,
      speed: 99,
      audioMode: 'unknown',
      autoScroll: false,
    });
    expect(settings.theme).toBe('light');
    expect(settings.fontSize).toBe(32);
    expect(settings.lineHeight).toBe(1.4);
    expect(settings.margin).toBe(4);
    expect(settings.speed).toBe(4);
    expect(settings.audioMode).toBe('auto');
    expect(settings.autoScroll).toBe(false);
  });
});
