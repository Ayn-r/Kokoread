import { describe, expect, it } from 'vitest';
import { createBackupArchive, readBackupArchive } from '../backup';
import type { Book } from '../../types';

const sampleBook = (): Book => ({
  id: 'book-1',
  title: 'The Test Book',
  author: 'A. Reader',
  language: 'en',
  addedAt: 100,
  lastOpenedAt: 200,
  file: new Blob(['epub bytes'], { type: 'application/epub+zip' }),
  cover: new Blob(['cover bytes'], { type: 'image/png' }),
  chapters: [{ id: 'chapter-0', title: 'Opening', index: 0, blocks: [{ type: 'paragraph', text: 'Hello world.' }], wordCount: 2, estimatedSeconds: 50 }],
  progress: 42,
  preferredVoice: 'af_heart',
  preferredSpeed: 1.25,
});

describe('library backup archive', () => {
  it('round-trips books, EPUB files, covers, progress, settings and bookmarks', async () => {
    const source = {
      books: [sampleBook()],
      progress: [{ bookId: 'book-1', chapterIndex: 0, sentenceIndex: 3, wordIndex: 1, percent: 42, updatedAt: 300 }],
      settings: [{ key: 'app', value: { theme: 'sepia', speed: 1.25 } }],
      bookmarks: [{ id: 'mark-1', bookId: 'book-1', chapterIndex: 0, sentenceIndex: 3, wordIndex: 1, label: 'A saved passage', createdAt: 250 }],
    };

    const archive = await createBackupArchive(source);
    const restored = await readBackupArchive(archive);

    expect(restored.books).toHaveLength(1);
    expect(restored.books[0].title).toBe('The Test Book');
    expect(await restored.books[0].file.text()).toBe('epub bytes');
    expect(await restored.books[0].cover?.text()).toBe('cover bytes');
    expect(restored.progress).toEqual(source.progress);
    expect(restored.settings).toEqual(source.settings);
    expect(restored.bookmarks).toEqual(source.bookmarks);
  });

  it('rejects non-ZIP input with a useful error', async () => {
    await expect(readBackupArchive(new Blob(['not a zip']))).rejects.toThrow(/could not open/i);
  });

  it('rejects an archive with an unsupported manifest', async () => {
    const JSZip = (await import('jszip')).default;
    const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ format: 'other', version: 1 }));
    const archive = await zip.generateAsync({ type: 'blob' });
    await expect(readBackupArchive(archive)).rejects.toThrow(/not a supported/i);
  });
});
