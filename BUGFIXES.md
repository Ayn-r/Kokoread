# Kokoread bug-fix pass

This pass applies the supplied December 5, 2026 bug report to the current project snapshot.

## Fixed in this pass

- EPUB hrefs now resolve against a directory-style OPF URL. Relative OEBPS paths, parent references, root-relative references, fragments, and percent-encoded filenames are handled. External URLs are not treated as archive paths.
- EPUB navigation documents, NCX resources, and common in-document TOC/navigation elements are excluded from spoken content.
- Text extraction recognizes headings, quotations, list items, table cells, captions, and common semantic blocks. Nested selected blocks are de-duplicated. Headings and quotations now use the same highlight and tap-to-seek rendering as paragraphs.
- Long TTS input is split into bounded chunks before inference, and generated audio buffers are concatenated in order.
- The worker returns a concrete catalog of 28 built-in Kokoro voices rather than relying on `list_voices()` to return a value. Voice IDs and display names are kept separately.
- WebGPU is selected only when `requestAdapter()` returns an adapter. It uses `fp32`; initialization failure falls back to quantized WASM.
- AudioContext creation and resume are initiated before awaiting model initialization from the Play gesture.
- Fixed-duration sleep timers pause playback directly. End-of-chapter behavior reads a current ref rather than a stale render closure.
- Word-highlight state updates are throttled, sentence lists are indexed by chapter/block, and cover object URLs remain stable through progress updates.
- Saved settings are merged with current defaults so older IndexedDB records survive added settings.
- Model initialization progress is visible in the player. Dialogs expose dialog semantics, Escape closes the active panel, and close controls have accessible labels.
- Added an Apple touch icon. Removed the repeated library eyebrow label and changed the misleading “Dyslexia-friendly” typeface label to “Readable sans”.
- The PWA excludes the large worker and WASM assets from precache and caches them at runtime. This avoids Workbox's default 2 MiB precache limit without forcing a large first install.
- Added project npm configuration to skip unused native install scripts; this app runs inference in the browser through ONNX Runtime Web.

## Tests and verification

- Added Vitest unit tests for EPUB archive path resolution and TTS chunk boundaries/content preservation.
- Manually exercised the chunking helper against short text, long word sequences, and unbroken tokens.
- Checked all 32 XHTML spine references in the supplied `Around the World in 28 Languages.epub`; all resolve to entries in its ZIP archive.
- Parsed every TypeScript/TSX source file and the Vite config successfully.
- A full `npm run build` and Vitest run could not be completed in this environment: npm dependency installation timed out while the registry returned `EAI_AGAIN`. Re-run `npm install`, `npm test`, and `npm run build` locally before deploying.

## Still requires real-browser/device verification

- Audible playback and the audio unlock path on iOS Safari and Android Chrome.
- Full import/render testing against the supplied EPUB and a wider EPUB 2/3 corpus.
- Exact word timing, background/lock-screen audio, sentence prefetch, gapless transitions, and pitch-preserving playback-rate changes.
- Kokoro voice language coverage. The supplied book imports as an EPUB, but its multilingual content is not all supported by Kokoro's English voices.
