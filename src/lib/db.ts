import Dexie, { type Table } from 'dexie';
import { DEFAULT_SETTINGS, type AppSettings, type Book, type ReadingProgress, type ReaderBookmark } from '../types';

class KokoreadDB extends Dexie {
  books!: Table<Book, string>;
  progress!: Table<ReadingProgress, string>;
  settings!: Table<{ key: string; value: unknown }, string>;
  bookmarks!: Table<ReaderBookmark, string>;

  constructor() {
    super('kokoread');
    this.version(1).stores({
      books: 'id,title,author,addedAt,lastOpenedAt',
      progress: 'bookId,updatedAt',
      settings: 'key',
    });
    this.version(2).stores({
      books: 'id,title,author,addedAt,lastOpenedAt',
      progress: 'bookId,updatedAt',
      settings: 'key',
      bookmarks: 'id,bookId,createdAt',
    });
  }
}

function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

export function normalizeSettings(value: unknown): AppSettings {
  const stored = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<AppSettings>
    : {};
  const themes: AppSettings['theme'][] = ['light', 'dark', 'sepia', 'oled'];
  const audioModes: AppSettings['audioMode'][] = ['auto', 'wasm-q8', 'wasm-fp32', 'webgpu-fp32'];
  const fontFamilies = ['serif', 'sans', 'dyslexic'];

  return {
    theme: themes.includes(stored.theme as AppSettings['theme']) ? stored.theme as AppSettings['theme'] : DEFAULT_SETTINGS.theme,
    audioMode: audioModes.includes(stored.audioMode as AppSettings['audioMode']) ? stored.audioMode as AppSettings['audioMode'] : DEFAULT_SETTINGS.audioMode,
    fontFamily: fontFamilies.includes(stored.fontFamily ?? '') ? stored.fontFamily as string : DEFAULT_SETTINGS.fontFamily,
    fontSize: boundedNumber(stored.fontSize, 14, 32, DEFAULT_SETTINGS.fontSize),
    lineHeight: boundedNumber(stored.lineHeight, 1.4, 2.2, DEFAULT_SETTINGS.lineHeight),
    margin: boundedNumber(stored.margin, 4, 24, DEFAULT_SETTINGS.margin),
    speed: Math.round(boundedNumber(stored.speed, 0.5, 4, DEFAULT_SETTINGS.speed) * 4) / 4,
    voice: typeof stored.voice === 'string' && stored.voice.length > 0 && stored.voice.length <= 128
      ? stored.voice
      : DEFAULT_SETTINGS.voice,
    backend: stored.backend === 'server' ? 'server' : 'local',
    serverUrl: typeof stored.serverUrl === 'string' ? stored.serverUrl.slice(0, 2048) : '',
    autoScroll: typeof stored.autoScroll === 'boolean' ? stored.autoScroll : DEFAULT_SETTINGS.autoScroll,
  };
}

export const db = new KokoreadDB();

export async function saveSettings(value: AppSettings): Promise<void> {
  await db.settings.put({ key: 'app', value: normalizeSettings(value) });
}

export async function loadSettings(): Promise<AppSettings> {
  const stored = (await db.settings.get('app'))?.value;
  return normalizeSettings(stored);
}
