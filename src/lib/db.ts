import Dexie, { type Table } from 'dexie';
import { DEFAULT_SETTINGS, type AppSettings, type Book, type ReadingProgress, type ReaderBookmark } from '../types';
class KokoreadDB extends Dexie {
  books!:Table<Book,string>; progress!:Table<ReadingProgress,string>; settings!:Table<{key:string;value:unknown},string>; bookmarks!:Table<ReaderBookmark,string>;
  constructor(){ super('kokoread'); this.version(1).stores({books:'id,title,author,addedAt,lastOpenedAt',progress:'bookId,updatedAt',settings:'key'}); this.version(2).stores({books:'id,title,author,addedAt,lastOpenedAt',progress:'bookId,updatedAt',settings:'key',bookmarks:'id,bookId,createdAt'}); }
}
export const db = new KokoreadDB();
export async function saveSettings(value:AppSettings){await db.settings.put({key:'app',value});}
export async function loadSettings():Promise<AppSettings>{const stored=(await db.settings.get('app'))?.value as Partial<AppSettings>|undefined;return {...DEFAULT_SETTINGS,...(stored??{})};}
