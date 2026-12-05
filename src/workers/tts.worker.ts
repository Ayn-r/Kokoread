/// <reference lib="webworker" />
import { KokoroTTS } from 'kokoro-js';
import { chunkText } from '../lib/text-chunking';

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

async function loadEngine(progress: (value: number) => void) {
  const model = 'onnx-community/Kokoro-82M-v1.0-ONNX';
  const report = (event: any) => {
    const value = typeof event?.progress === 'number' ? event.progress : 0;
    progress(Math.max(0, Math.min(100, value)));
  };
  // Check that an adapter is actually available before selecting WebGPU.
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
  if (gpu) {
    try {
      const adapter = await gpu.requestAdapter();
      if (adapter) {
        return await KokoroTTS.from_pretrained(model, {
          dtype: 'fp32', device: 'webgpu', progress_callback: report,
        } as any);
      }
    } catch (error) {
      self.postMessage({ type: 'status', message: `WebGPU unavailable; switching to WASM (${error instanceof Error ? error.message : 'initialization failed'}).` });
    }
  }
  return await KokoroTTS.from_pretrained(model, { dtype: 'q8', device: 'wasm', progress_callback: report } as any);
}


self.onmessage = async (event: MessageEvent) => {
  const { id, type, text, voice, speed } = event.data;
  try {
    if (type === 'init') {
      if (!engine) engine = await loadEngine((progress) => self.postMessage({ type: 'progress', progress }));
      self.postMessage({ id, type: 'ready', voices: VOICES });
      return;
    }
    if (type === 'speak') {
      if (!engine) throw new Error('The voice model is not loaded yet.');
      const chunks = chunkText(String(text ?? ''));
      if (!chunks.length) throw new Error('There is no text to read.');
      const arrays: Float32Array[] = [];
      let sampleRate = 24000;
      for (const chunk of chunks) {
        const result: any = await engine.generate(chunk, {
          voice: voice || 'af_heart',
          speed: Math.min(4, Math.max(0.5, Number(speed) || 1)),
        });
        const samples = result.audio instanceof Float32Array ? result.audio : new Float32Array(result.audio);
        if (!samples.length) continue;
        sampleRate = Number(result.sampling_rate || result.sample_rate || result.sampleRate) || sampleRate;
        arrays.push(samples);
      }
      const totalLength = arrays.reduce((sum, samples) => sum + samples.length, 0);
      if (!totalLength) throw new Error('Kokoro returned an empty audio segment.');
      const combined = new Float32Array(totalLength);
      let offset = 0;
      for (const samples of arrays) { combined.set(samples, offset); offset += samples.length; }
      self.postMessage({ id, type: 'audio', audio: combined.buffer, sampleRate }, [combined.buffer]);
      return;
    }
  } catch (error) {
    self.postMessage({ id, type: 'error', error: error instanceof Error ? error.message : String(error) });
  }
};

export {};
