/// <reference lib="webworker" />
import { KokoroTTS } from 'kokoro-js';
import { AutoTokenizer, StyleTextToSpeech2Model, env } from '@huggingface/transformers';
import { chunkText } from '../lib/text-chunking';
import { getAudioModelConfig } from '../lib/audio-model';

let engine: Awaited<ReturnType<typeof KokoroTTS.from_pretrained>> | null = null;

// kokoro-js list_voices() currently logs a table but does not return the list.
// Keep the UI in sync with the model's supported built-in voice IDs.
const VOICES = [
  ['af_heart', 'Heart', 'American English', 'Female'],
  ['af_alloy', 'Alloy', 'American English', 'Female'],
  ['af_aoede', 'Aoede', 'American English', 'Female'],
  ['af_bella', 'Bella', 'American English', 'Female'],
  ['af_jessica', 'Jessica', 'American English', 'Female'],
  ['af_kore', 'Kore', 'American English', 'Female'],
  ['af_nicole', 'Nicole', 'American English', 'Female'],
  ['af_nova', 'Nova', 'American English', 'Female'],
  ['af_river', 'River', 'American English', 'Female'],
  ['af_sarah', 'Sarah', 'American English', 'Female'],
  ['af_sky', 'Sky', 'American English', 'Female'],
  ['am_adam', 'Adam', 'American English', 'Male'],
  ['am_echo', 'Echo', 'American English', 'Male'],
  ['am_eric', 'Eric', 'American English', 'Male'],
  ['am_fenrir', 'Fenrir', 'American English', 'Male'],
  ['am_liam', 'Liam', 'American English', 'Male'],
  ['am_michael', 'Michael', 'American English', 'Male'],
  ['am_onyx', 'Onyx', 'American English', 'Male'],
  ['am_puck', 'Puck', 'American English', 'Male'],
  ['am_santa', 'Santa', 'American English', 'Male'],
  ['bf_alice', 'Alice', 'British English', 'Female'],
  ['bf_emma', 'Emma', 'British English', 'Female'],
  ['bf_isabella', 'Isabella', 'British English', 'Female'],
  ['bf_lily', 'Lily', 'British English', 'Female'],
  ['bm_daniel', 'Daniel', 'British English', 'Male'],
  ['bm_fable', 'Fable', 'British English', 'Male'],
  ['bm_george', 'George', 'British English', 'Male'],
  ['bm_lewis', 'Lewis', 'British English', 'Male'],
].map(([id, name, language, gender]) => ({ id, name, language, gender }));

type AudioMode = 'auto'|'wasm-q8'|'wasm-fp32'|'webgpu-fp32';
let activeEngineMode: AudioMode | null = null;
let requestedEngineMode: AudioMode = 'auto';
let activeGeneration = 0;
let wasmThreadsConfigured = false;

function configureWasmThreads(): void {
  if (wasmThreadsConfigured) return;
  const isolated = globalThis.crossOriginIsolated === true;
  const hardwareThreads = Number(navigator.hardwareConcurrency) || 1;
  const numThreads = isolated ? Math.max(1, Math.min(4, hardwareThreads)) : 1;
  (env.backends.onnx.wasm as any).numThreads = numThreads;
  wasmThreadsConfigured = true;
  console.info('[Kokoread audio] WASM threading configuration', {
    crossOriginIsolated: isolated, hardwareConcurrency: hardwareThreads, numThreads,
  });
}

async function warmUpEngine(): Promise<void> {
  if (!engine) return;
  const started = performance.now();
  try {
    // Discard the short output; this primes phonemization, ONNX sessions and GPU shaders.
    const warmupResult: any = await engine.generate('Hello.', { voice: 'af_heart', speed: 1 });
    const warmupSamples = warmupResult.audio instanceof Float32Array ? warmupResult.audio : new Float32Array(warmupResult.audio);
    const warmupStats = audioStats(warmupSamples);
    if (warmupStats.nonFinite > 0 || warmupStats.peak > 8) throw new Error(`Warm-up produced invalid audio (non-finite: ${warmupStats.nonFinite}, peak: ${warmupStats.peak}).`);
    console.info('[Kokoread audio] Model warm-up complete', { warmupMs: Math.round(performance.now() - started), mode: activeEngineMode });
  } catch (error) {
    // In automatic mode, treat a WebGPU warm-up failure like a generation failure
    // and move to the known-compatible WASM backend before the first user sentence.
    if (requestedEngineMode === 'auto' && activeEngineMode === 'webgpu-fp32') {
      console.warn('[Kokoread audio] WebGPU warm-up failed; switching to WASM q8.', error);
      try {
        engine = await loadEngine((progress) => self.postMessage({ type: 'progress', progress }), 'wasm-q8');
        const fallbackStarted = performance.now();
        const fallbackWarmup: any = await engine.generate('Hello.', { voice: 'af_heart', speed: 1 });
        const fallbackSamples = fallbackWarmup.audio instanceof Float32Array ? fallbackWarmup.audio : new Float32Array(fallbackWarmup.audio);
        const fallbackStats = audioStats(fallbackSamples);
        if (fallbackStats.nonFinite > 0 || fallbackStats.peak > 8) throw new Error(`WASM warm-up produced invalid audio (non-finite: ${fallbackStats.nonFinite}, peak: ${fallbackStats.peak}).`);
        console.info('[Kokoread audio] WASM q8 warm-up complete', { warmupMs: Math.round(performance.now() - fallbackStarted) });
        return;
      } catch (fallbackError) {
        console.warn('[Kokoread audio] WASM warm-up failed after WebGPU fallback.', fallbackError);
        if (fallbackError instanceof Error && /produced invalid audio/i.test(fallbackError.message)) {
          throw new Error(`Automatic audio initialization failed validation on both WebGPU and WASM. Playback was stopped to prevent corrupted audio. Details: ${fallbackError.message}`);
        }
        return;
      }
    }
    // A forced WebGPU selection must never proceed with a model that failed
    // waveform validation. Automatic mode has its own WASM fallback above.
    if (requestedEngineMode === 'webgpu-fp32' && activeEngineMode === 'webgpu-fp32') {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`WebGPU fp32 failed audio validation during model warm-up. Playback was stopped to prevent corrupted audio. Try Automatic or WASM q8. Details: ${detail}`);
    }

    // A runtime that returns numerically invalid samples must not be marked ready,
    // even when it is not the WebGPU path. Other transient warm-up errors remain best-effort.
    if (error instanceof Error && /produced invalid audio/i.test(error.message)) {
      throw new Error(`The selected audio engine failed waveform validation during warm-up. Playback was stopped to prevent corrupted audio. Details: ${error.message}`);
    }
    console.warn('[Kokoread audio] Model warm-up failed; continuing without warm cache.', error);
  }
}

async function loadEngine(progress: (value: number) => void, mode: AudioMode = 'auto') {
  configureWasmThreads();
  const report = (event: any) => {
    const value = typeof event?.progress === 'number' ? event.progress : 0;
    progress(Math.max(0, Math.min(100, value)));
  };
  const create = async (device: 'webgpu'|'wasm', dtype: 'fp32'|'q8') => {
    const { modelId, revision } = getAudioModelConfig(device);
    const modelOptions = {
      dtype,
      device,
      progress_callback: report,
      ...(revision ? { revision } : {}),
    } as any;
    const tokenizerOptions = {
      progress_callback: report,
      ...(revision ? { revision } : {}),
    } as any;

    console.info('[Kokoread audio] Initializing runtime', {
      device, dtype, modelId, revision: revision || 'default',
      userAgent: navigator.userAgent, platform: navigator.platform,
    });

    // kokoro-js 1.2.1 hardcodes the official model ID for voice embeddings,
    // but its from_pretrained helper does not forward a revision option.
    // Load the model/tokenizer directly from the patched repo and construct
    // KokoroTTS normally; getVoiceData() continues loading official voices.
    const [model, tokenizer] = await Promise.all([
      StyleTextToSpeech2Model.from_pretrained(modelId, modelOptions),
      AutoTokenizer.from_pretrained(modelId, tokenizerOptions),
    ]);
    return new KokoroTTS(model, tokenizer);
  };

  console.info('[Kokoread audio] Requested engine mode:', mode);
  if (mode === 'wasm-q8') {
    activeEngineMode = mode;
    console.info('[Kokoread audio] Loading WASM q8');
    return create('wasm', 'q8');
  }
  if (mode === 'wasm-fp32') {
    activeEngineMode = mode;
    console.info('[Kokoread audio] Loading WASM fp32');
    return create('wasm', 'fp32');
  }
  if (mode === 'webgpu-fp32') {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu || !(await gpu.requestAdapter())) throw new Error('WebGPU was selected, but no compatible adapter is available.');
    activeEngineMode = mode;
    console.info('[Kokoread audio] Loading WebGPU fp32');
    return create('webgpu', 'fp32');
  }

  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
  if (gpu) {
    try {
      const adapter = await gpu.requestAdapter();
      if (adapter) {
        try {
          const loaded = await create('webgpu', 'fp32');
          activeEngineMode = 'webgpu-fp32';
          console.info('[Kokoread audio] Loaded WebGPU fp32');
          return loaded;
        } catch (error) {
          console.warn('[Kokoread audio] WebGPU initialization failed; falling back to WASM q8.', error);
        }
      }
    } catch (error) {
      console.warn('[Kokoread audio] WebGPU adapter unavailable; falling back to WASM q8.', error);
    }
  }
  activeEngineMode = 'wasm-q8';
  console.info('[Kokoread audio] Loading WASM q8 fallback');
  return create('wasm', 'q8');
}

function audioStats(samples: Float32Array) {
  let min = Infinity, max = -Infinity, peak = 0, sumSquares = 0, nonFinite = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i];
    if (!Number.isFinite(value)) { nonFinite++; continue; }
    if (value < min) min = value;
    if (value > max) max = value;
    const absolute = Math.abs(value);
    if (absolute > peak) peak = absolute;
    sumSquares += value * value;
  }
  return { min: nonFinite === samples.length ? null : min, max: nonFinite === samples.length ? null : max,
    peak, rms: samples.length ? Math.sqrt(sumSquares / samples.length) : 0, nonFinite, length: samples.length };
}


self.onmessage = async (event: MessageEvent) => {
  const { id, type, text, voice, speed, audioMode, generation } = event.data;
  try {
    if (type === 'generation') {
      activeGeneration = Number(generation) || 0;
      return;
    }
    if (type === 'init') {
      const requestedMode = (audioMode || 'auto') as AudioMode;
      if (!engine || requestedEngineMode !== requestedMode) {
        requestedEngineMode = requestedMode;
        engine = null;
        engine = await loadEngine((progress) => self.postMessage({ type: 'progress', progress }), requestedMode);
        try {
          await warmUpEngine();
        } catch (error) {
          // Do not retain a rejected engine: a later initialization must retry cleanly.
          engine = null;
          activeEngineMode = null;
          throw error;
        }
      }
      self.postMessage({ id, type: 'ready', voices: VOICES, engineMode: activeEngineMode });
      return;
    }
    if (type === 'speak') {
      if (!engine) throw new Error('The voice model is not loaded yet.');
      const chunks = chunkText(String(text ?? ''));
      if (!chunks.length) throw new Error('There is no text to read.');
      const arrays: Float32Array[] = [];
      let sampleRate = 24000;
      let totalSynthMs = 0;
      let totalAudioSeconds = 0;
      for (const chunk of chunks) {
        if (generation !== activeGeneration) { self.postMessage({ id, type: 'cancelled' }); return; }
        const synthStartedAt = performance.now();
        const generationOptions = { voice: voice || 'af_heart', speed: Math.min(4, Math.max(0.5, Number(speed) || 1)) };
        let result: any;
        try {
          result = await engine.generate(chunk, generationOptions);
        } catch (error) {
          if (generation !== activeGeneration) { self.postMessage({ id, type: 'cancelled' }); return; }
          if (requestedEngineMode === 'auto' && activeEngineMode === 'webgpu-fp32') {
            console.warn('[Kokoread audio] WebGPU generation failed; retrying this chunk with WASM q8.', error);
            engine = await loadEngine((progress) => self.postMessage({ type: 'progress', progress }), 'wasm-q8');
            result = await engine.generate(chunk, generationOptions);
          } else throw error;
        }
        if (generation !== activeGeneration) { self.postMessage({ id, type: 'cancelled' }); return; }
        let samples = result.audio instanceof Float32Array ? result.audio : new Float32Array(result.audio);
        if (!samples.length) continue;
        sampleRate = Number(result.sampling_rate || result.sample_rate || result.sampleRate) || sampleRate;
        let stats = audioStats(samples);
        if ((stats.nonFinite > 0 || stats.peak > 8) && requestedEngineMode === 'auto' && activeEngineMode === 'webgpu-fp32') {
          console.warn('[Kokoread audio] WebGPU returned invalid samples; retrying this chunk with WASM q8.', stats);
          engine = await loadEngine((progress) => self.postMessage({ type: 'progress', progress }), 'wasm-q8');
          result = await engine.generate(chunk, generationOptions);
          if (generation !== activeGeneration) { self.postMessage({ id, type: 'cancelled' }); return; }
          samples = result.audio instanceof Float32Array ? result.audio : new Float32Array(result.audio);
          sampleRate = Number(result.sampling_rate || result.sample_rate || result.sampleRate) || sampleRate;
          stats = audioStats(samples);
        }
        const synthMs = performance.now() - synthStartedAt;
        const audioSeconds = samples.length / sampleRate;
        totalSynthMs += synthMs;
        totalAudioSeconds += audioSeconds;
        const rtf = audioSeconds > 0 ? synthMs / 1000 / audioSeconds : Infinity;
        console.info('[Kokoread audio] Generated chunk', { mode: activeEngineMode, sampleRate, speed, voice: voice || 'af_heart', textLength: chunk.length, synthMs: Math.round(synthMs), audioSeconds: Number(audioSeconds.toFixed(3)), ...stats });
        console.log('[Kokoread audio] RTF', Number(rtf.toFixed(3)), { synthMs: Math.round(synthMs), audioSeconds: Number(audioSeconds.toFixed(3)), mode: activeEngineMode });
        if (stats.nonFinite > 0 || stats.peak > 8) {
          console.error('[Kokoread audio] Invalid audio values detected. Check backend/device compatibility.', stats);
          throw new Error(`Audio output contains invalid values (${stats.nonFinite} non-finite samples; peak ${stats.peak.toFixed(3)}). Try WASM q8 in Settings → Audio diagnostics.`);
        }
        arrays.push(samples);
      }
      if (generation !== activeGeneration) { self.postMessage({ id, type: 'cancelled' }); return; }
      const totalLength = arrays.reduce((sum, samples) => sum + samples.length, 0);
      if (!totalLength) throw new Error('Kokoro returned an empty audio segment.');
      const combined = new Float32Array(totalLength);
      let offset = 0;
      for (const samples of arrays) { combined.set(samples, offset); offset += samples.length; }
      const averageRtf = totalAudioSeconds > 0 ? totalSynthMs / 1000 / totalAudioSeconds : Infinity;
      self.postMessage({ id, type: 'audio', audio: combined.buffer, sampleRate, engineMode: activeEngineMode, rtf: averageRtf }, [combined.buffer]);
      return;
    }
  } catch (error) {
    self.postMessage({ id, type: 'error', error: error instanceof Error ? error.message : String(error) });
  }
};

export {};
