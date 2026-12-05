import JSZip from 'jszip';
import type { Block, Book, Chapter } from '../types';
import { validateEpubArchiveLimits } from './epub-limits';

const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const localName = (el: Element) => (el.localName || el.nodeName.split(':').pop() || '').toLowerCase();
const descendants = (root: ParentNode, name: string): Element[] => {
  const all = Array.from((root as Document).getElementsByTagNameNS?.('*', name) ?? []);
  if (all.length) return all;
  return Array.from((root as Document).getElementsByTagName?.(name) ?? []).filter((el) => localName(el) === name.toLowerCase());
};
const first = (root: ParentNode, name: string) => descendants(root, name)[0] ?? null;
const directChildren = (root: Element | null, name: string) => root ? Array.from(root.children).filter((el) => localName(el) === name.toLowerCase()) : [];
const attr = (el: Element | null | undefined, name: string) => el?.getAttribute(name) ?? '';

function parseXml(source: string, label: string): Document {
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (descendants(doc, 'parsererror').length || doc.documentElement?.localName === 'parsererror') {
    throw new Error(`${label} contains invalid XML.`);
  }
  return doc;
}

function normalizeArchivePath(path: string): string {
  const parts: string[] = [];
  for (const raw of path.replace(/^\/+/, '').split('/')) {
    if (!raw || raw === '.') continue;
    if (raw === '..') { parts.pop(); continue; }
    try { parts.push(decodeURIComponent(raw)); } catch { parts.push(raw); }
  }
  return parts.join('/');
}

export function archivePath(packagePath: string, href: string): string {
  // EPUB hrefs are URI references relative to the OPF document. Resolve them
  // as URLs (with a directory-style base) so OEBPS/ is never discarded and
  // percent-encoded filenames resolve to the decoded ZIP entry names.
  const packageDirectory = packagePath.split('/').slice(0, -1).join('/');
  const base = `https://epub.invalid/${packageDirectory ? `${packageDirectory}/` : ''}`;
  const resolved = new URL(href, base);
  if (resolved.origin !== 'https://epub.invalid') return '';
  return normalizeArchivePath(resolved.pathname);
}

async function readZipText(zip: JSZip, path: string): Promise<string | null> {
  const file = zip.file(path) ?? zip.file(encodeURI(path));
  return file ? file.async('text') : null;
}

function safeBlocks(doc: Document): Block[] {
  // Navigation and contents chrome is not part of the spoken chapter text.
  doc.querySelectorAll('nav, [role="doc-toc"], .toc, #toc').forEach((node) => node.remove());
  doc.querySelectorAll('script,style,iframe,object,embed,form,video,audio,svg,math,canvas').forEach((node) => node.remove());
  doc.querySelectorAll('*').forEach((el) => {
    Array.from(el.attributes).forEach((a) => {
      if (/^on/i.test(a.name) || (['src', 'href', 'xlink:href'].includes(a.name.toLowerCase()) && /^\s*(javascript:|https?:|\/\/|data:)/i.test(a.value))) {
        el.removeAttribute(a.name);
      }
    });
  });

  const selector = 'h1,h2,h3,h4,h5,h6,p,blockquote,li,dt,dd,pre,figcaption,caption,td,th,address,summary';
  const candidates = Array.from(doc.body?.querySelectorAll(selector) ?? []);
  // Some exporters put readable text directly in div/section/article containers.
  const containers = Array.from(doc.body?.querySelectorAll('div,section,article') ?? [])
    .filter((el) => !el.querySelector(selector) && !!el.textContent?.trim());
  candidates.push(...containers);
  const candidateSet = new Set(candidates);
  const out: Block[] = [];
  candidates.forEach((el) => {
    // Avoid duplicate text only when an ancestor is itself a selected content block.
    let parent = el.parentElement;
    while (parent && !candidateSet.has(parent)) parent = parent.parentElement;
    if (parent) return;
    const text = (el.textContent ?? '').replace(/[\t\r\n\u00a0]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (!text) return;
    const tag = el.tagName.toLowerCase();
    const type: Block['type'] = /^h[1-6]$/.test(tag) ? 'heading' : tag === 'blockquote' ? 'quote' : tag === 'li' ? 'list' : 'paragraph';
    out.push({ type, text, html: el.innerHTML });
  });

  if (!out.length) {
    const text = (doc.body?.textContent ?? '').replace(/[\t\r\n\u00a0]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (text) out.push({ type: 'paragraph', text });
  }
  return out;
}

function detectDrm(encryptionDoc: Document): boolean {
  const encryptedData = descendants(encryptionDoc, 'EncryptedData');
  return encryptedData.some((entry) => {
    const method = first(entry, 'EncryptionMethod');
    const algorithm = attr(method, 'Algorithm').toLowerCase();
    // IDPF and Adobe font obfuscation are not book DRM and are safe to ignore for text extraction.
    const isFontObfuscation = algorithm.includes('idpf.org/2008/embedding') || algorithm.includes('adobe.com/pdf/enc#rc');
    return !isFontObfuscation;
  });
}

export async function parseEpub(file: File): Promise<Book> {
  if (!/\.epub$/i.test(file.name)) throw new Error('Choose an EPUB file.');
  // Reject oversized source files before JSZip reads the archive into memory.
  validateEpubArchiveLimits(file.size, [{ name: file.name, uncompressedSize: 0 }]);
  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter((entry) => !entry.dir).map((entry) => ({
    name: entry.name,
    uncompressedSize: Number((entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0),
  }));
  validateEpubArchiveLimits(file.size, entries);
  const containerText = await readZipText(zip, 'META-INF/container.xml');
  if (!containerText) throw new Error('This EPUB is missing META-INF/container.xml.');
  const container = parseXml(containerText, 'EPUB container metadata');
  const rootfile = first(container, 'rootfile');
  const packagePathRaw = attr(rootfile, 'full-path');
  if (!packagePathRaw) throw new Error('Could not locate the EPUB package document.');
  const packagePath = normalizeArchivePath(packagePathRaw);

  const opfText = await readZipText(zip, packagePath);
  if (!opfText) throw new Error(`The EPUB package document could not be read (${packagePath}).`);
  const opf = parseXml(opfText, 'EPUB package document');

  const encryptionText = await readZipText(zip, 'META-INF/encryption.xml');
  if (encryptionText) {
    const encryption = parseXml(encryptionText, 'EPUB encryption metadata');
    if (detectDrm(encryption)) throw new Error('This book appears to use DRM encryption. DRM-protected books are not supported.');
  }

  const metadata = first(opf, 'metadata');
  const metadataValue = (name: string) => textOf(first(metadata ?? opf, name));
  const title = metadataValue('title') || file.name.replace(/\.epub$/i, '');
  const author = metadataValue('creator') || metadataValue('author') || 'Unknown author';
  const language = metadataValue('language') || 'en';

  const manifestElement = first(opf, 'manifest');
  if (!manifestElement) throw new Error('The EPUB package has no manifest.');
  const manifest = new Map<string, { href: string; type: string; properties: string }>();
  directChildren(manifestElement, 'item').forEach((item) => {
    const id = attr(item, 'id');
    const href = attr(item, 'href');
    if (!id || !href) return;
    manifest.set(id, {
      href: archivePath(packagePath, href),
      type: attr(item, 'media-type').toLowerCase(),
      properties: attr(item, 'properties').toLowerCase(),
    });
  });

  const coverMeta = descendants(metadata ?? opf, 'meta').find((el) => attr(el, 'name').toLowerCase() === 'cover');
  const coverId = attr(coverMeta, 'content') || [...manifest.entries()].find(([, item]) => item.properties.split(/\s+/).includes('cover-image'))?.[0];
  let cover: Blob | undefined;
  const coverItem = coverId ? manifest.get(coverId) : undefined;
  if (coverItem) {
    const coverFile = zip.file(coverItem.href);
    if (coverFile) cover = await coverFile.async('blob');
  }

  const spineElement = first(opf, 'spine');
  if (!spineElement) throw new Error('The EPUB package has no reading order (spine).');
  const spine = directChildren(spineElement, 'itemref')
    .map((itemref) => manifest.get(attr(itemref, 'idref')))
    // Only reading documents belong in the spoken spine. EPUB navigation
    // documents and the legacy NCX table of contents are not chapters.
    .filter((item): item is NonNullable<typeof item> => !!item
      && !item.properties.split(/\s+/).includes('nav')
      && /^(application\/xhtml\+xml|text\/html)$/i.test(item.type));
  if (!spine.length) throw new Error('No readable HTML/XHTML chapters were found in this EPUB.');

  const chapters: Chapter[] = [];
  for (const item of spine) {
    const source = await readZipText(zip, item.href);
    if (!source) continue;
    // HTML parsing gives us a body element even for EPUB XHTML documents with XML namespaces.
    // It also tolerates the imperfect markup found in some real-world EPUB exports.
    const doc = new DOMParser().parseFromString(source, 'text/html');
    const blocks = safeBlocks(doc);
    if (!blocks.length) continue;
    const heading = blocks.find((block) => block.type === 'heading')?.text;
    const chapterTitle = heading || textOf(first(doc, 'title')) || `Chapter ${chapters.length + 1}`;
    const wordCount = blocks.reduce((count, block) => count + block.text.split(/\s+/).filter(Boolean).length, 0);
    chapters.push({
      id: `chapter-${chapters.length}`,
      title: chapterTitle,
      index: chapters.length,
      blocks,
      wordCount,
      estimatedSeconds: Math.round(wordCount / 2.4 * 60),
    });
  }
  if (!chapters.length) throw new Error('The EPUB contains no readable text.');

  return {
    id: crypto.randomUUID(), title, author, language, addedAt: Date.now(), lastOpenedAt: Date.now(),
    cover, file, chapters, progress: 0,
  };
}
