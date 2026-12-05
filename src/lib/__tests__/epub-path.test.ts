import { describe, expect, it } from 'vitest';
import { archivePath } from '../epub';

describe('EPUB href resolution', () => {
  it('keeps the OPF directory when resolving a sibling chapter', () => {
    expect(archivePath('OEBPS/content.opf', 'chapter1.xhtml')).toBe('OEBPS/chapter1.xhtml');
  });

  it('decodes percent-encoded archive filenames', () => {
    expect(archivePath('OEBPS/content.opf', 'Text/my%20chapter.xhtml')).toBe('OEBPS/Text/my chapter.xhtml');
  });

  it('resolves parent-directory references without escaping the archive root', () => {
    expect(archivePath('OEBPS/package/content.opf', '../Text/chapter.xhtml')).toBe('OEBPS/Text/chapter.xhtml');
  });

  it('handles root-relative hrefs and strips fragments', () => {
    expect(archivePath('OEBPS/content.opf', '/OPS/chapter.xhtml#section-2')).toBe('OPS/chapter.xhtml');
  });
});
