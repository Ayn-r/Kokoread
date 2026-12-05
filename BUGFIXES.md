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

## Audio diagnostics and PWA build follow-up

- Raised Workbox's `maximumFileSizeToCacheInBytes` to 30 MiB. The large TTS worker and ONNX WASM assets remain excluded from precache and are cached on demand through runtime caching, so the larger ceiling does not force them into the initial PWA install.
- Added a persisted audio-engine selector under Settings → Audio diagnostics: Automatic, WASM q8, WASM fp32, and forced WebGPU fp32. Changing the selection invalidates the current loaded-model flag; the next playback initializes the selected engine. The Reload selected engine button can also reload immediately.
- Automatic mode prefers WebGPU fp32 when available and falls back to WASM q8 if initialization or generation fails, or if generated samples contain non-finite values or an extreme peak. Forced modes do not silently switch backends.
- Each generated chunk logs the selected runtime, dtype, user agent/platform, sample rate, voice, speed, text length, min/max, peak, RMS, sample count, and non-finite sample count under the `[Kokoread audio]` console prefix.
- Added a one-click reset of playback speed to 1.00× for troubleshooting.

### Audio troubleshooting

1. Open Settings → Audio diagnostics.
2. Set speed to 1.00×.
3. Select `WASM · q8`, click `Reload selected engine`, then play the same short English sentence.
4. Repeat with `WASM · fp32`, then `WebGPU · fp32` if the device supports it.
5. Open Developer Tools → Console and filter for `Kokoread audio`. Compare backend, dtype, sample rate, peak, RMS, and non-finite sample count.

The logs help distinguish invalid GPU output from ordinary quantization artifacts. A normal finite waveform does not by itself prove that the voice sounds correct; listening comparisons on the target device are still required.


## Sentence latency and prefetch pipeline

- Moved audio scheduling and playback state into `src/player/SentencePlayer.ts`; `App.tsx` now delegates playback, pause, and seek to the player module.
- The player synthesizes upcoming sentences sequentially while maintaining up to 24 seconds of scheduled audio ahead. It schedules each decoded buffer on the shared `AudioContext.currentTime` timeline rather than starting synthesis from an `onended` callback.
- Sentence transitions use a deliberate 160 ms pause; block/paragraph transitions use 500 ms. Leading/trailing samples below 0.005 are trimmed while retaining up to 30 ms of edge audio.
- Added an in-memory LRU cache capped at 24 entries / 48 MiB, keyed by sentence text, voice, speed, and the active runtime/dtype.
- Playback generations are sent to the worker. A seek, pause, voice/speed change, or backend change invalidates stale work; an in-flight model call is allowed to finish, then the worker drops the stale request before processing another chunk. TTS requests are serialized to avoid concurrent `engine.generate()` calls.
- If synthesis falls behind and the scheduled queue empties, the player enters a buffering state and waits for two sentences (or the end of the book/chapter) before resuming.
- Word highlighting reads from the same AudioContext timeline as the scheduled sentence buffers. The worker logs per-chunk synthesis time, audio duration, and RTF (`synthMs / 1000 / audioSeconds`).
- Added Vitest coverage for silence trimming, scheduled sentence/paragraph intervals, prefetching, and stale-generation cancellation. Also ran focused TypeScript checks and a mocked AudioContext runtime check for the scheduling timeline. The full Vitest suite/build could not be run here because project dependencies are not installed; real-device RTF and audible gaplessness still require target-device testing.


## WASM threading, warm-up and adaptive pre-roll

- Added COOP `same-origin` and COEP `require-corp` headers for Vite dev/preview and Cloudflare Pages (`public/_headers`). Cross-origin assets must permit CORS or provide an appropriate CORP header.
- Added a direct Transformers.js 3.5.x dependency and configured ONNX WASM `numThreads` before model initialization: up to four hardware threads only when `crossOriginIsolated` is true, otherwise one. The worker logs isolation, hardware concurrency and the selected thread count.
- The worker runs a best-effort hidden `Hello.` generation after model loading to warm phonemization and inference sessions.
- Model loading is started in the background after the library opens; Play still awaits readiness if the user starts first.
- Each TTS request returns aggregate RTF. The player starts immediately when RTF is at or below 0.9; above 0.9 it accumulates 20 seconds before initial playback and 15 seconds after an underrun.
- Confirm deployment headers in the actual response and verify `[Kokoread audio] WASM threading configuration` reports `crossOriginIsolated: true` on the device.

## Repository audit follow-up

- Serialized concurrent TTS model initialization requests. Multiple callers requesting the same audio mode now share one worker initialization instead of starting duplicate model downloads or racing engine replacement.
- A caller requesting a different mode waits for the active initialization to settle before sending the mode change.
- Worker cancellation responses now reject the matching TTS promise with an `AbortError`, rather than resolving as if they contained audio. The player already ignores stale generations; this makes the client contract explicit and prevents accidental empty-audio handling by other callers.
- Added regression tests for concurrent initialization and cancellation responses.
- Added GitHub Actions CI to run `npm ci`, `npm test`, and `npm run build` on pushes to master/fix branches and pull requests targeting master.

## Reading completion progress

- Active playback progress is capped below 100%, so the final sentence does not make a book appear finished before its audio ends.
- When the player reports normal end-of-book completion, the final sentence position is persisted and the library progress is set to 100%.
- End-of-chapter sleep-timer completion remains distinct from end-of-book completion.
- Added unit tests for empty/invalid counts, clamped positions, and the completion boundary.


## WebGPU Kokoro vocoder correction

- The original Kokoro v1.0 ONNX graph can produce severely incorrect waveform values in the ONNX Runtime WebGPU `ConvTranspose` vocoder path on affected browser/GPU combinations, despite returning an output buffer of the expected length.
- WebGPU fp32 now loads a graph-rewritten Kokoro model that replaces the affected transposed-convolution upsampling operations with equivalent zero-insertion plus convolution operations. Its model revision is pinned to avoid silently changing the inference graph.
- WASM q8 and WASM fp32 continue using the official `onnx-community/Kokoro-82M-v1.0-ONNX` model. Voice embeddings continue loading from the official Kokoro model repository.
- Model and tokenizer are loaded directly through Transformers.js for WebGPU because kokoro-js 1.2.1's `from_pretrained` wrapper does not expose a revision option. The public `KokoroTTS` constructor is used for the same generation and voice pipeline.
- Audio validation remains in place. No sample clamping or gain normalization is applied to conceal invalid inference output.
- In forced WebGPU fp32 mode, an invalid warm-up now fails initialization with an actionable error instead of marking the engine ready and allowing corrupted playback. The failed engine is cleared so a later initialization can retry. Automatic mode retains its WASM q8 fallback.
- Device/browser verification is still required: compare WebGPU fp32 peak/RMS against WASM q8 and listen for clean speech after reloading the selected engine.


## Full repository audit and local-library safety

- Fixed overlapping EPUB imports so an older, slower parse cannot replace the reader selection made by a newer import. Successful imports still enter the library, and their initial position is written to IndexedDB in the same transaction as the book record.
- Serialized progress writes, including end-of-book completion, so a delayed autosave cannot overwrite the final completion state. Deleting the selected book now pauses playback, drains queued progress writes, and removes the book, progress, and bookmarks in one transaction, preventing orphaned progress records.
- Changed reader auto-scroll to move only when the active word leaves the central reading area, and to respect the system reduced-motion preference.
- Added local ZIP backup and restore for original EPUB files, book metadata, reading positions, bookmarks, and settings. Restore validates all EPUBs before a single IndexedDB transaction, merges by book ID, rejects unsafe/duplicate archive paths, and clamps imported settings.
- Backup creation waits for pending progress writes so a just-saved position is included.
- Added unit tests for backup manifest validation and settings sanitization.


## PWA build-toolchain security update

- Replaced the legacy `vite-plugin-pwa` / Workbox 7 toolchain with `@unplugin-pwa/vite` and Vite PWA Workbox 8. The app remains on Vite 7 and uses Rolldown 1.4 for the isolated service-worker build.
- Migrated the existing Workbox configuration to the new `generateSW` option. Kept the classic service-worker generation and automatic updates, the web app manifest, the 30 MiB precache ceiling, the worker/WASM exclusions, and the existing runtime caching rules for the TTS worker, ONNX WASM, and Hugging Face model assets.
- The new Workbox dependency graph removes the vulnerable `glob` and `minimatch` packages without transitive version overrides.
- CI verification: `npm ci`, dependency-tree check, npm audit (0 vulnerabilities), all 10 test files / 34 tests, TypeScript check, and production build passed. The generated PWA service worker precached 9 entries (421.80 KiB).
- CI now fails if a `glob` or `minimatch` advisory reappears in the dependency audit.
