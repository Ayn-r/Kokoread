import type { Voice } from '../types';

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };

export class TTSClient {
  worker: Worker | null = null;
  pending = new Map<number, Pending>();
  seq = 0;
  private speakQueue: Promise<void> = Promise.resolve();
  private initPromise: Promise<Voice[]> | null = null;
  private initMode: 'auto'|'wasm-q8'|'wasm-fp32'|'webgpu-fp32' | null = null;
  onProgress?: (progress: number) => void;
  engineMode = 'auto';

  private start() {
    if (this.worker) return;
    const worker = new Worker(new URL('../workers/tts.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => {
      const message = event.data;
      if (message.type === 'progress') { this.onProgress?.(message.progress); return; }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.type === 'error') {
        pending.reject(new Error(message.error));
      } else if (message.type === 'cancelled') {
        const error = new Error('TTS request was cancelled.');
        error.name = 'AbortError';
        pending.reject(error);
      } else {
        pending.resolve(message);
      }
    };
    worker.onerror = (event) => {
      const error = new Error(event.message || 'The Kokoro worker stopped unexpectedly.');
      this.pending.forEach((pending) => pending.reject(error));
      this.pending.clear();
      worker.terminate();
      if (this.worker === worker) this.worker = null;
    };
    this.worker = worker;
  }

  private request(data: any) {
    this.start();
    const id = ++this.seq;
    return new Promise<any>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.worker!.postMessage({ ...data, id }); }
      catch (error) { this.pending.delete(id); reject(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  async init(onProgress?: (progress: number) => void, audioMode: 'auto'|'wasm-q8'|'wasm-fp32'|'webgpu-fp32' = 'auto'): Promise<Voice[]> {
    this.onProgress = onProgress;

    // Model initialization is expensive. Share an in-flight load for the same
    // mode, and serialize mode changes so two callers cannot replace each
    // other's engine while the worker is still downloading or warming up.
    while (this.initPromise) {
      const pending = this.initPromise;
      if (this.initMode === audioMode) return pending;
      await pending.catch(() => undefined);
    }

    const promise = this.request({ type: 'init', audioMode }).then((result) => {
      this.engineMode = result.engineMode || audioMode;
      return (result.voices || []).map((voice: any) => {
        const id = typeof voice === 'string' ? voice : voice.id || voice.name;
        return {
          id, name: typeof voice === 'string' ? id : voice.name || id,
          language: typeof voice === 'string' ? (id.startsWith('b') ? 'British English' : 'American English') : voice.language || 'English',
          gender: typeof voice === 'string' ? (id.startsWith('af_') || id.startsWith('bf_') ? 'Female' : 'Male') : voice.gender || 'Voice',
        };
      });
    });

    this.initMode = audioMode;
    this.initPromise = promise;
    try {
      return await promise;
    } finally {
      if (this.initPromise === promise) {
        this.initPromise = null;
        this.initMode = null;
      }
    }
  }

  setGeneration(generation: number) {
    this.start();
    this.worker!.postMessage({ type: 'generation', generation });
  }

  speak(text: string, voice: string, speed: number, generation: number): Promise<{ audio: Float32Array; sampleRate: number; rtf?: number }> {
    const task = this.speakQueue.then(async () => {
      const result = await this.request({ type: 'speak', text, voice, speed, generation });
      if (result.engineMode) this.engineMode = result.engineMode;
      return { audio: new Float32Array(result.audio), sampleRate: Number(result.sampleRate) || 24000, rtf: Number.isFinite(result.rtf) ? Number(result.rtf) : undefined };
    });
    this.speakQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.pending.forEach((pending) => pending.reject(new Error('Kokoro worker was stopped.')));
    this.pending.clear();
  }
}

export const tts = new TTSClient();
