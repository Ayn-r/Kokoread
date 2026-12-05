import JSZip from 'jszip';
import type { Book, ReaderBookmark, ReadingProgress } from '../types';

const BACKUP_FORMAT = 'kokoread-library-backup';
const BACKUP_VERSION = 1;
const MAX_BACKUP_BYTES = 600 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 1024 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 20_000;

type BookMetadata = Omit<Book, 'file' | 'cover'>;
type BackupManifest = {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: number;
  books: Array<{ metadata: BookMetadata; filePath: string; coverPath?: string }>;
  progress: ReadingProgress[];
  settings: Array<{ key: string; value: unknown }>;
  bookmarks: ReaderBookmark[];
};

export type BackupContents = {
  books: Book[];
  progress: ReadingProgress[];
  settings: Array<{ key: string; value: unknown }>;
  bookmarks: ReaderBookmark[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertBackupManifest(value: unknown): asserts value is BackupManifest {
  if (!isRecord(value) || value.format !== BACKUP_FORMAT || value.version !== BACKUP_VERSION) {
    throw new Error('This is not a supported Kokoread backup file.');
  }
  if (!Array.isArray(value.books) || !Array.isArray(value.progress)
    || !Array.isArray(value.settings) || !Array.isArray(value.bookmarks)) {
    throw new Error('The backup is incomplete or damaged.');
  }
  if (value.books.length > 2_000 || value.settings.length > 500
    || value.progress.length > 2_000 || value.bookmarks.length > 100_000) {
    throw new Error('The backup contains more records than Kokoread can safely restore.');
  }
  for (const entry of value.books) {
    if (!isRecord(entry) || !isRecord(entry.metadata)
      || typeof entry.metadata.id !== 'string' || !entry.metadata.id
      || typeof entry.metadata.title !== 'string'
      || typeof entry.metadata.author !== 'string'
      || typeof entry.metadata.language !== 'string'
      || !Array.isArray(entry.metadata.chapters)
      || typeof entry.metadata.file !== 'undefined'
      || typeof entry.filePath !== 'string' || !/^books\/\d+\.epub$/.test(entry.filePath)
      || (entry.coverPath !== undefined && (typeof entry.coverPath !== 'string' || !/^covers\/\d+\.bin$/.test(entry.coverPath)))) {
      throw new Error('The backup contains an invalid book record.');
    }
  }
  for (const entry of value.settings) {
    if (!isRecord(entry) || typeof entry.key !== 'string') throw new Error('The backup contains invalid settings.');
  }
  for (const entry of value.progress) {
    if (!isRecord(entry) || typeof entry.bookId !== 'string'
      || !Number.isFinite(entry.sentenceIndex) || !Number.isFinite(entry.wordIndex)
      || !Number.isFinite(entry.percent)) throw new Error('The backup contains invalid reading progress.');
  }
  for (const entry of value.bookmarks) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.bookId !== 'string'
      || !Number.isFinite(entry.sentenceIndex) || !Number.isFinite(entry.wordIndex)) {
      throw new Error('The backup contains an invalid bookmark.');
    }
  }
}

export async function createBackupArchive(contents: BackupContents): Promise<Blob> {
  const zip = new JSZip();
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: Date.now(),
    books: contents.books.map((book, index) => {
      const { file, cover, ...metadata } = book;
      const filePath = `books/${index}.epub`;
      zip.file(filePath, file);
      let coverPath: string | undefined;
      if (cover) {
        coverPath = `covers/${index}.bin`;
        zip.file(coverPath, cover);
      }
      return { metadata, filePath, ...(coverPath ? { coverPath } : {}) };
    }),
    progress: contents.progress,
    settings: contents.settings,
    bookmarks: contents.bookmarks,
  };
  zip.file('manifest.json', JSON.stringify(manifest));
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 1 },
  });
}

export async function readBackupArchive(file: Blob): Promise<BackupContents> {
  if (!file.size || file.size > MAX_BACKUP_BYTES) {
    throw new Error('The backup file is empty or exceeds the 600 MB restore limit.');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error('Kokoread could not open this backup. It may be damaged or not a ZIP file.');
  }

  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (entries.length > MAX_ARCHIVE_ENTRIES) throw new Error('The backup contains too many files.');
  let expandedBytes = 0;
  for (const entry of entries) {
    const size = Number((entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0);
    if (size > 0) expandedBytes += size;
    if (expandedBytes > MAX_EXPANDED_BYTES) throw new Error('The backup expands beyond the 1 GB safety limit.');
  }

  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) throw new Error('This backup is missing its manifest.');
  let manifest: unknown;
  try {
    manifest = JSON.parse(await manifestFile.async('string'));
  } catch {
    throw new Error('The backup manifest is unreadable.');
  }
  assertBackupManifest(manifest);

  const books: Book[] = [];
  let actualExpandedBytes = expandedBytes;
  for (const entry of manifest.books) {
    const fileEntry = zip.file(entry.filePath);
    if (!fileEntry) throw new Error(`The backup is missing the EPUB for “${entry.metadata.title}”.`);
    const epub = await fileEntry.async('blob');
    actualExpandedBytes += epub.size;
    if (actualExpandedBytes > MAX_EXPANDED_BYTES) throw new Error('The backup expands beyond the 1 GB safety limit.');
    let cover: Blob | undefined;
    if (entry.coverPath) {
      const coverEntry = zip.file(entry.coverPath);
      if (!coverEntry) throw new Error(`The backup is missing the cover for “${entry.metadata.title}”.`);
      cover = await coverEntry.async('blob');
      actualExpandedBytes += cover.size;
      if (actualExpandedBytes > MAX_EXPANDED_BYTES) throw new Error('The backup expands beyond the 1 GB safety limit.');
    }
    books.push({ ...entry.metadata, file: epub, ...(cover ? { cover } : {}) });
  }

  return {
    books,
    progress: manifest.progress,
    settings: manifest.settings,
    bookmarks: manifest.bookmarks,
  };
}
