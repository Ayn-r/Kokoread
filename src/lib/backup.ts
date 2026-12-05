import JSZip from 'jszip';
import { db, loadSettings, saveSettings } from './db';
import { parseEpub } from './epub';
import { DEFAULT_SETTINGS, type AppSettings, type Book, type ReadingProgress, type ReaderBookmark } from '../types';

const BACKUP_VERSION = 1;
const MAX_BACKUP_BYTES = 1024 * 1024 * 1024;
const MAX_BACKUP_ENTRIES = 15000;
const MAX_BACKUP_EXPANDED_BYTES = 1024 * 1024 * 1024;

type BackupBook = {
  id: string;
  addedAt: number;
  lastOpenedAt: number;
  progress: number;
  preferredVoice?: string;
  preferredSpeed?: number;
  filePath: string;
};

type BackupManifest = {
  schemaVersion: number;
  exportedAt: string;
  settings: AppSettings;
  books: BackupBook[];
  progress: ReadingProgress[];
  bookmarks: ReaderBookmark[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function sanitizeBackupSettings(value: Record<string, unknown>): AppSettings {
  const merged = { ...DEFAULT_SETTINGS, ...value } as AppSettings;
  return {
    ...DEFAULT_SETTINGS,
    theme: ['light', 'dark', 'sepia', 'oled'].includes(String(merged.theme)) ? merged.theme : DEFAULT_SETTINGS.theme,
    fontSize: Number.isFinite(merged.fontSize) ? Math.max(14, Math.min(32, merged.fontSize)) : DEFAULT_SETTINGS.fontSize,
    lineHeight: Number.isFinite(merged.lineHeight) ? Math.max(1.4, Math.min(2.2, merged.lineHeight)) : DEFAULT_SETTINGS.lineHeight,
    fontFamily: ['serif', 'sans', 'dyslexic'].includes(merged.fontFamily) ? merged.fontFamily : DEFAULT_SETTINGS.fontFamily,
    margin: Number.isFinite(merged.margin) ? Math.max(4, Math.min(24, merged.margin)) : DEFAULT_SETTINGS.margin,
    voice: typeof merged.voice === 'string' && merged.voice.length <= 64 ? merged.voice : DEFAULT_SETTINGS.voice,
    speed: Number.isFinite(merged.speed) ? Math.max(0.5, Math.min(4, merged.speed)) : DEFAULT_SETTINGS.speed,
    backend: merged.backend === 'server' ? 'server' : 'local',
    serverUrl: typeof merged.serverUrl === 'string' ? merged.serverUrl.slice(0, 2048) : '',
    autoScroll: typeof merged.autoScroll === 'boolean' ? merged.autoScroll : DEFAULT_SETTINGS.autoScroll,
    audioMode: ['auto', 'wasm-q8', 'wasm-fp32', 'webgpu-fp32'].includes(String(merged.audioMode)) ? merged.audioMode : DEFAULT_SETTINGS.audioMode,
  };
}

export function validateBackupManifest(value: unknown): asserts value is BackupManifest {
  if (!isRecord(value) || value.schemaVersion !== BACKUP_VERSION
    || !Array.isArray(value.books) || !Array.isArray(value.progress)
    || !Array.isArray(value.bookmarks) || !isRecord(value.settings)) {
    throw new Error('This is not a supported Kokoread backup.');
  }
  if (value.books.length > 1000) throw new Error('This backup contains too many books.');
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const entry of value.books) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()
      || typeof entry.filePath !== 'string' || !/^books[/][0-9]+[.]epub$/.test(entry.filePath)
      || entry.id.length > 128 || ids.has(entry.id) || paths.has(entry.filePath)) {
      throw new Error('The backup contains invalid book metadata.');
    }
    ids.add(entry.id);
    paths.add(entry.filePath);
  }
  for (const entry of value.progress) {
    if (!isRecord(entry) || typeof entry.bookId !== 'string'
      || !Number.isFinite(entry.sentenceIndex) || !Number.isFinite(entry.wordIndex)
      || !Number.isFinite(entry.percent)) {
      throw new Error('The backup contains invalid reading progress.');
    }
  }
  for (const entry of value.bookmarks) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.bookId !== 'string'
      || !Number.isFinite(entry.sentenceIndex) || !Number.isFinite(entry.wordIndex)) {
      throw new Error('The backup contains invalid bookmarks.');
    }
  }
}

export async function exportLibraryBackup(): Promise<Blob> {
  const [books, progress, bookmarks, settings] = await Promise.all([
    db.books.toArray(), db.progress.toArray(), db.bookmarks.toArray(), loadSettings(),
  ]);
  const zip = new JSZip();
  const manifest: BackupManifest = {
    schemaVersion: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    settings,
    books: books.map((book, index) => {
      if (!(book.file instanceof Blob)) throw new Error(`“${book.title}” is missing its original EPUB file.`);
      const filePath = `books/${index}.epub`;
      zip.file(filePath, book.file, { compression: 'STORE' });
      return {
        id: book.id, addedAt: book.addedAt, lastOpenedAt: book.lastOpenedAt,
        progress: book.progress, preferredVoice: book.preferredVoice,
        preferredSpeed: book.preferredSpeed, filePath,
      };
    }),
    progress,
    bookmarks,
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2), { compression: 'DEFLATE', compressionOptions: { level: 5 } });
  // EPUBs are already ZIP-compressed. Storing them avoids spending CPU and
  // memory trying to compress archives a second time.
  return zip.generateAsync({ type: 'blob' });
}

export async function importLibraryBackup(file: File): Promise<{ books: number; bookmarks: number }> {
  if (!file.name.toLowerCase().endsWith('.zip')) throw new Error('Choose a Kokoread backup ZIP file.');
  if (file.size <= 0 || file.size > MAX_BACKUP_BYTES) throw new Error('This backup is empty or larger than the 1 GB restore limit.');

  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (!entries.length || entries.length > MAX_BACKUP_ENTRIES) throw new Error('This backup has an invalid number of files.');
  let expandedBytes = 0;
  for (const entry of entries) {
    const size = Number((entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0);
    if (!Number.isFinite(size) || size < 0) throw new Error('The backup contains an invalid archive entry.');
    expandedBytes += size;
    if (expandedBytes > MAX_BACKUP_EXPANDED_BYTES) throw new Error('This backup expands beyond the 1 GB safety limit.');
  }

  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) throw new Error('The backup is missing its manifest.');
  const manifestText = await manifestFile.async('text');
  if (manifestText.length > 5 * 1024 * 1024) throw new Error('The backup manifest is too large.');
  let raw: unknown;
  try { raw = JSON.parse(manifestText); } catch { throw new Error('The backup manifest is not valid JSON.'); }
  validateBackupManifest(raw);

  const restoredBooks: Book[] = [];
  for (const metadata of raw.books) {
    const entry = zip.file(metadata.filePath);
    if (!entry) throw new Error(`The backup is missing an EPUB file for book ${metadata.id}.`);
    const bytes = await entry.async('uint8array');
    const safeName = `Kokoread-${metadata.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'book'}.epub`;
    const epubBlob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/epub+zip' });
    const epubFile = new File([epubBlob], safeName, { type: 'application/epub+zip' });
    const parsed = await parseEpub(epubFile);
    restoredBooks.push({
      ...parsed,
      id: metadata.id,
      addedAt: Number.isFinite(metadata.addedAt) ? metadata.addedAt : parsed.addedAt,
      lastOpenedAt: Number.isFinite(metadata.lastOpenedAt) ? metadata.lastOpenedAt : parsed.lastOpenedAt,
      progress: Number.isFinite(metadata.progress) ? Math.max(0, Math.min(100, metadata.progress)) : 0,
      ...(typeof metadata.preferredVoice === 'string' ? { preferredVoice: metadata.preferredVoice } : {}),
      ...(Number.isFinite(metadata.preferredSpeed) ? { preferredSpeed: Math.max(0.5, Math.min(4, Number(metadata.preferredSpeed))) } : {}),
    });
  }

  const bookIds = new Set(restoredBooks.map((book) => book.id));
  const progress = raw.progress.filter((item) => bookIds.has(item.bookId)).map((item) => ({
    ...item,
    chapterIndex: Math.max(0, Math.floor(Number(item.chapterIndex) || 0)),
    sentenceIndex: Math.max(0, Math.floor(Number(item.sentenceIndex) || 0)),
    wordIndex: Math.max(0, Math.floor(Number(item.wordIndex) || 0)),
    percent: Math.max(0, Math.min(100, Number(item.percent) || 0)),
    updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : Date.now(),
  }));
  const bookmarks = raw.bookmarks.filter((item) => bookIds.has(item.bookId)).map((item) => ({
    ...item,
    chapterIndex: Math.max(0, Math.floor(Number(item.chapterIndex) || 0)),
    sentenceIndex: Math.max(0, Math.floor(Number(item.sentenceIndex) || 0)),
    wordIndex: Math.max(0, Math.floor(Number(item.wordIndex) || 0)),
    label: typeof item.label === 'string' ? item.label.slice(0, 500) : 'Bookmark',
    createdAt: Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
  }));
  const settings = sanitizeBackupSettings(raw.settings as Record<string, unknown>);

  // Parse and validate every EPUB before opening the transaction. A malformed
  // backup therefore cannot leave the local library half-restored.
  await db.transaction('rw', db.books, db.progress, db.bookmarks, db.settings, async () => {
    await db.books.bulkPut(restoredBooks);
    if (progress.length) await db.progress.bulkPut(progress);
    if (bookmarks.length) await db.bookmarks.bulkPut(bookmarks);
    await saveSettings(settings);
  });
  return { books: restoredBooks.length, bookmarks: bookmarks.length };
}
