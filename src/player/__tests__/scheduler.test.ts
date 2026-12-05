import { afterEach, describe, expect, it } from 'vitest';
import { SentencePlayer, type PlayerConfig } from '../SentencePlayer';

class FakeSource {
  playbackRate = { value: 1 };
  onended: (() => void) | null = null;
  constructor(private context: FakeAudioContext) {}
  connect() {}
  disconnect() {}
  stop() {}
  start(when: number) { this.context.starts.push(when); }
}

class FakeAudioContext {
  currentTime = 0;
  state: AudioContextState = 'running';
  destination = {};
  starts: number[] = [];
  createBuffer(_channels: number, length: number, sampleRate: number) {
    return { duration: length / sampleRate, copyToChannel() {} };
  }
  createBufferSource() { return new FakeSource(this); }
  async resume() {}
}

const originalWindow = (globalThis as any).window;
afterEach(() => {
  if (originalWindow === undefined) delete (globalThis as any).window;
  else (globalThis as any).window = originalWindow;
});

function config(sentences: PlayerConfig['sentences'], onState = () => {}): PlayerConfig {
  return {
    sentences, voice: 'af_heart', speed: 1, audioMode: 'wasm-q8', stopAtChapterBoundary: false,
    onState, onSentence() {}, onWord() {}, onProgress() {}, onFinish() {}, onError(error) { throw error; },
  };
}

describe('SentencePlayer scheduler', () => {
  it('prefetches sentences and schedules deliberate sentence/paragraph pauses', async () => {
    (globalThis as any).window = {
      setTimeout, clearTimeout, setInterval, clearInterval,
      requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 16),
      cancelAnimationFrame: clearTimeout,
    };
    const context = new FakeAudioContext();
    const spoken: string[] = [];
    const tts = {
      engineMode: 'wasm-q8', setGeneration() {},
      async speak(text: string) { spoken.push(text); return { audio: new Float32Array(24000).fill(0.01), sampleRate: 24000 }; },
    };
    const player = new SentencePlayer(context as unknown as AudioContext, tts);
    const sentences = [
      { text: 'First.', chapter: 0, block: 0, index: 0 },
      { text: 'Second.', chapter: 0, block: 0, index: 1 },
      { text: 'Third.', chapter: 0, block: 1, index: 2 },
    ];
    await player.play(0, config(sentences));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(spoken).toEqual(['First.', 'Second.', 'Third.']);
    expect(context.starts).toHaveLength(3);
    expect(context.starts[1] - context.starts[0] - 1).toBeCloseTo(0.16, 2);
    expect(context.starts[2] - context.starts[1] - 1).toBeCloseTo(0.5, 2);
    player.pause();
  });

  it('drops a synthesis result when its generation is cancelled', async () => {
    (globalThis as any).window = {
      setTimeout, clearTimeout, setInterval, clearInterval,
      requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 16),
      cancelAnimationFrame: clearTimeout,
    };
    const context = new FakeAudioContext();
    let resolveSpeech!: (value: { audio: Float32Array; sampleRate: number }) => void;
    const tts = {
      engineMode: 'wasm-q8', setGeneration() {},
      speak: () => new Promise<{ audio: Float32Array; sampleRate: number }>((resolve) => { resolveSpeech = resolve; }),
    };
    const player = new SentencePlayer(context as unknown as AudioContext, tts);
    const pending = player.play(0, config([{ text: 'Cancelled.', chapter: 0, block: 0, index: 0 }]));
    player.pause();
    resolveSpeech({ audio: new Float32Array(24000).fill(0.01), sampleRate: 24000 });
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(context.starts).toHaveLength(0);
    player.dispose();
  });
  it('does not save the previous sentence when seeking away from active playback', async () => {
    (globalThis as any).window = {
      setTimeout, clearTimeout, setInterval, clearInterval,
      requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 16),
      cancelAnimationFrame: clearTimeout,
    };
    const context = new FakeAudioContext();
    const tts = {
      engineMode: 'wasm-q8', setGeneration() {},
      async speak() { return { audio: new Float32Array(24000).fill(0.01), sampleRate: 24000 }; },
    };
    const sentences = [
      { text: 'Old position.', chapter: 0, block: 0, index: 0 },
      { text: 'New position.', chapter: 0, block: 0, index: 1 },
    ];
    let progressWrites = 0;
    const playerConfig = config(sentences);
    playerConfig.onProgress = () => { progressWrites++; };
    const player = new SentencePlayer(context as unknown as AudioContext, tts);
    await player.play(0, playerConfig);
    player.seek(1, false, playerConfig);
    expect(progressWrites).toBe(0);
    player.dispose();
  });

});
