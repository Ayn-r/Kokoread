export const MAX_EPUB_FILE_BYTES = 150 * 1024 * 1024;
export const MAX_EPUB_EXPANDED_BYTES = 500 * 1024 * 1024;
export const MAX_EPUB_ENTRY_BYTES = 50 * 1024 * 1024;
export const MAX_EPUB_ENTRIES = 15000;

export type EpubArchiveEntry = {
  name: string;
  uncompressedSize: number;
};

export function validateEpubArchiveLimits(fileSize: number, entries: EpubArchiveEntry[]): void {
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    throw new Error('The selected EPUB file is empty or unreadable.');
  }
  if (fileSize > MAX_EPUB_FILE_BYTES) {
    throw new Error('This EPUB is larger than the 150 MB import limit.');
  }
  if (entries.length === 0) {
    throw new Error('This EPUB archive contains no files.');
  }
  if (entries.length > MAX_EPUB_ENTRIES) {
    throw new Error('This EPUB contains too many archive entries to import safely.');
  }

  let expandedBytes = 0;
  for (const entry of entries) {
    const size = entry.uncompressedSize;
    if (!Number.isFinite(size) || size < 0) {
      throw new Error('This EPUB contains an invalid archive entry.');
    }
    if (size > MAX_EPUB_ENTRY_BYTES) {
      throw new Error(`The EPUB entry "${entry.name}" is larger than the 50 MB per-file limit.`);
    }
    expandedBytes += size;
    if (expandedBytes > MAX_EPUB_EXPANDED_BYTES) {
      throw new Error('This EPUB expands beyond the 500 MB safety limit.');
    }
  }
}
